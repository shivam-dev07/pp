import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import type { SubmissionScope, TokenRecord } from './tokens.js';

/**
 * Submission storage for Guess the Colleague (P8).
 *
 * Follows the same shape as the room snapshot store: an interface, an in-memory implementation for
 * dev and tests, and a file-backed one so a submission survives a restart on a single box. P9
 * replaces the file implementation with Postgres; nothing above this interface needs to change when
 * it does.
 *
 * Every record carries `tenantId` and `eventId`, and **every read is scoped by both**. There is no
 * `getById` that skips the scope, on purpose: the acceptance test proves cross-tenant access is
 * impossible, and the cheapest way to keep that true is to leave no unscoped door open.
 */

export type SubmissionStatus = 'pending' | 'approved' | 'removed';

export type Submission = SubmissionScope & {
  id: string;
  name: string;
  facts: string[];
  /** Whether the submitter consented to their photo being shown in the game. */
  photoConsent: boolean;
  /** Storage key of the processed photo, or null when none was uploaded. */
  photoKey: string | null;
  status: SubmissionStatus;
  createdAt: number;
  /** Set when the submission was auto-purged or removed; used by the purge audit. */
  purgedAt: number | null;
};

export type NewSubmission = Omit<Submission, 'id' | 'status' | 'createdAt' | 'purgedAt'>;

export interface SubmissionStore {
  readonly kind: 'memory' | 'file';
  /** Inserts a submission, scoped to the caller's tenant + event. */
  create(input: NewSubmission, now: number): Promise<Submission>;
  /** All live (non-purged) submissions for one event. */
  list(scope: SubmissionScope): Promise<Submission[]>;
  /** One submission, but only if it belongs to the given scope. */
  get(scope: SubmissionScope, id: string): Promise<Submission | null>;
  update(
    scope: SubmissionScope,
    id: string,
    patch: Partial<Pick<Submission, 'status' | 'name' | 'facts' | 'photoKey' | 'photoConsent'>>,
  ): Promise<Submission | null>;
  /** Removes one submission outright, returning the keys whose blobs should be deleted. */
  delete(scope: SubmissionScope, id: string): Promise<string[]>;
  /**
   * Deletes every submission for an event that was created before `cutoff`, returning the photo keys
   * so the caller can remove the files too. This is the retention purge.
   */
  purgeBefore(scope: SubmissionScope, cutoff: number, now: number): Promise<string[]>;
  /** Token records, keyed by the scope they were issued for. */
  saveToken(record: TokenRecord): Promise<void>;
  getToken(scope: SubmissionScope): Promise<TokenRecord | null>;
  /**
   * Every token record. Used only by the verifier, which must look a token up without already knowing
   * its tenant — the scope comes *from* the matching record, not from the caller.
   */
  allTokens(): Promise<TokenRecord[]>;
  close(): Promise<void>;
}

/** Clone on the way out so a caller cannot mutate stored state by accident. */
function copy(sub: Submission): Submission {
  return { ...sub, facts: [...sub.facts] };
}

export class MemorySubmissionStore implements SubmissionStore {
  readonly kind = 'memory' as const;
  private items = new Map<string, Submission>();
  private tokens = new Map<string, TokenRecord>();

  /**
   * The memory store is synchronous internally; it returns promises only to satisfy the interface.
   * `settled` is what keeps this honest — every returned value goes through `Promise.resolve` here
   * rather than the methods being declared `async` with nothing to await.
   */
  private static settled<T>(value: T): Promise<T> {
    return Promise.resolve(value);
  }

  create(input: NewSubmission, now: number): Promise<Submission> {
    const sub: Submission = {
      ...input,
      facts: [...input.facts],
      id: randomUUID(),
      status: 'pending',
      createdAt: now,
      purgedAt: null,
    };
    this.items.set(sub.id, sub);
    return MemorySubmissionStore.settled(copy(sub));
  }

  list(scope: SubmissionScope): Promise<Submission[]> {
    return MemorySubmissionStore.settled(
      [...this.items.values()]
        .filter(
          (s) =>
            s.tenantId === scope.tenantId &&
            s.eventId === scope.eventId &&
            s.purgedAt === null &&
            s.status !== 'removed',
        )
        .sort((a, b) => a.createdAt - b.createdAt)
        .map(copy),
    );
  }

  get(scope: SubmissionScope, id: string): Promise<Submission | null> {
    const found = this.items.get(id);
    // `Map.get` returns `undefined` for a miss; an optional chain folds the miss and the purge check
    // into one condition, which is both shorter and impossible to get half-right.
    if (found?.purgedAt != null || found === undefined) {
      return MemorySubmissionStore.settled(null);
    }
    if (found.tenantId !== scope.tenantId || found.eventId !== scope.eventId) {
      return MemorySubmissionStore.settled(null);
    }
    return MemorySubmissionStore.settled(copy(found));
  }

  async update(
    scope: SubmissionScope,
    id: string,
    patch: Partial<Pick<Submission, 'status' | 'name' | 'facts' | 'photoKey' | 'photoConsent'>>,
  ): Promise<Submission | null> {
    const found = await this.get(scope, id);
    if (!found) return null;
    const next: Submission = { ...found, ...patch };
    if (patch.facts) next.facts = [...patch.facts];
    this.items.set(id, next);
    return copy(next);
  }

  async delete(scope: SubmissionScope, id: string): Promise<string[]> {
    const found = await this.get(scope, id);
    if (!found) return [];
    this.items.delete(id);
    return found.photoKey ? [found.photoKey] : [];
  }

  purgeBefore(scope: SubmissionScope, cutoff: number, now: number): Promise<string[]> {
    const keys: string[] = [];
    for (const item of [...this.items.values()]) {
      if (item.tenantId !== scope.tenantId || item.eventId !== scope.eventId) continue;
      if (item.purgedAt !== null) continue;
      if (item.createdAt >= cutoff) continue;
      if (item.photoKey) keys.push(item.photoKey);
      this.items.set(item.id, { ...item, purgedAt: now });
    }
    return MemorySubmissionStore.settled(keys);
  }

  saveToken(record: TokenRecord): Promise<void> {
    this.tokens.set(`${record.tenantId}:${record.eventId}`, { ...record });
    return Promise.resolve();
  }

  getToken(scope: SubmissionScope): Promise<TokenRecord | null> {
    const found = this.tokens.get(`${scope.tenantId}:${scope.eventId}`);
    return Promise.resolve(found ? { ...found } : null);
  }

  allTokens(): Promise<TokenRecord[]> {
    return Promise.resolve([...this.tokens.values()].map((t) => ({ ...t })));
  }

  close(): Promise<void> {
    this.items.clear();
    this.tokens.clear();
    return Promise.resolve();
  }
}

/**
 * File-backed store, one JSON document.
 *
 * Deliberately simple: it is the dev/single-box implementation, not a database. Writes go through a
 * temporary file and a rename so a crash mid-write cannot truncate the store, and every operation
 * awaits the previous one so two concurrent requests cannot interleave a read-modify-write.
 */
export class FileSubmissionStore implements SubmissionStore {
  readonly kind = 'file' as const;
  private readonly path: string;
  private chain: Promise<unknown> = Promise.resolve();
  private loaded: { items: Submission[]; tokens: TokenRecord[] } | null = null;

  constructor(path: string) {
    this.path = path;
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.chain.then(work, work);
    this.chain = next.catch(() => undefined);
    return next;
  }

  private async load(): Promise<{ items: Submission[]; tokens: TokenRecord[] }> {
    if (this.loaded) return this.loaded;
    try {
      const raw = await readFile(this.path, 'utf8');
      const parsed = JSON.parse(raw) as { items?: Submission[]; tokens?: TokenRecord[] };
      this.loaded = { items: parsed.items ?? [], tokens: parsed.tokens ?? [] };
    } catch {
      // A missing file is an empty store, not an error.
      this.loaded = { items: [], tokens: [] };
    }
    return this.loaded;
  }

  private async flush(): Promise<void> {
    const data = this.loaded ?? { items: [], tokens: [] };
    await mkdir(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.${process.pid.toString()}.tmp`;
    await writeFile(tmp, JSON.stringify(data), 'utf8');
    // Rename over the target: atomic on both POSIX and NTFS, so readers never see a partial file.
    const { rename } = await import('node:fs/promises');
    await rename(tmp, this.path);
  }

  create(input: NewSubmission, now: number): Promise<Submission> {
    return this.serial(async () => {
      const data = await this.load();
      const sub: Submission = {
        ...input,
        facts: [...input.facts],
        id: randomUUID(),
        status: 'pending',
        createdAt: now,
        purgedAt: null,
      };
      data.items.push(sub);
      await this.flush();
      return copy(sub);
    });
  }

  list(scope: SubmissionScope): Promise<Submission[]> {
    return this.serial(async () => {
      const data = await this.load();
      return data.items
        .filter(
          (s) =>
            s.tenantId === scope.tenantId &&
            s.eventId === scope.eventId &&
            s.purgedAt === null &&
            s.status !== 'removed',
        )
        .sort((a, b) => a.createdAt - b.createdAt)
        .map(copy);
    });
  }

  get(scope: SubmissionScope, id: string): Promise<Submission | null> {
    return this.serial(async () => {
      const data = await this.load();
      const found = data.items.find((s) => s.id === id && s.purgedAt === null);
      if (!found) return null;
      if (found.tenantId !== scope.tenantId || found.eventId !== scope.eventId) return null;
      return copy(found);
    });
  }

  update(
    scope: SubmissionScope,
    id: string,
    patch: Partial<Pick<Submission, 'status' | 'name' | 'facts' | 'photoKey' | 'photoConsent'>>,
  ): Promise<Submission | null> {
    return this.serial(async () => {
      const data = await this.load();
      const index = data.items.findIndex(
        (s) =>
          s.id === id &&
          s.purgedAt === null &&
          s.tenantId === scope.tenantId &&
          s.eventId === scope.eventId,
      );
      const found = data.items[index];
      if (index < 0 || !found) return null;
      const next: Submission = { ...found, ...patch };
      if (patch.facts) next.facts = [...patch.facts];
      data.items[index] = next;
      await this.flush();
      return copy(next);
    });
  }

  delete(scope: SubmissionScope, id: string): Promise<string[]> {
    return this.serial(async () => {
      const data = await this.load();
      const index = data.items.findIndex(
        (s) => s.id === id && s.tenantId === scope.tenantId && s.eventId === scope.eventId,
      );
      const found = data.items[index];
      if (index < 0 || !found) return [];
      data.items.splice(index, 1);
      await this.flush();
      return found.photoKey ? [found.photoKey] : [];
    });
  }

  purgeBefore(scope: SubmissionScope, cutoff: number, now: number): Promise<string[]> {
    return this.serial(async () => {
      const data = await this.load();
      const keys: string[] = [];
      for (const item of data.items) {
        if (item.tenantId !== scope.tenantId || item.eventId !== scope.eventId) continue;
        if (item.purgedAt !== null || item.createdAt >= cutoff) continue;
        if (item.photoKey) keys.push(item.photoKey);
        item.purgedAt = now;
      }
      await this.flush();
      return keys;
    });
  }

  saveToken(record: TokenRecord): Promise<void> {
    return this.serial(async () => {
      const data = await this.load();
      data.tokens = data.tokens.filter(
        (t) => !(t.tenantId === record.tenantId && t.eventId === record.eventId),
      );
      data.tokens.push({ ...record });
      await this.flush();
    });
  }

  getToken(scope: SubmissionScope): Promise<TokenRecord | null> {
    return this.serial(async () => {
      const data = await this.load();
      const found = data.tokens.find(
        (t) => t.tenantId === scope.tenantId && t.eventId === scope.eventId,
      );
      return found ? { ...found } : null;
    });
  }

  allTokens(): Promise<TokenRecord[]> {
    return this.serial(async () => {
      const data = await this.load();
      return data.tokens.map((t) => ({ ...t }));
    });
  }

  close(): Promise<void> {
    return this.serial(async () => {
      await this.flush();
    });
  }
}

/** Picks the implementation: a path means files, otherwise memory. */
export function createSubmissionStore(opts: { path?: string }): SubmissionStore {
  return opts.path ? new FileSubmissionStore(opts.path) : new MemorySubmissionStore();
}

/** Convenience for the default dev path next to the server's other state. */
export function defaultSubmissionPath(cwd = process.cwd()): string {
  return join(cwd, '.data', 'colleague-submissions.json');
}
