import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createSubmissionStore,
  defaultSubmissionPath,
  FileSubmissionStore,
  MemorySubmissionStore,
  type NewSubmission,
  type SubmissionStore,
} from '../src/colleague/submission-store.js';
import {
  DEFAULT_TOKEN_TTL_MS,
  hashToken,
  safeEqualHex,
  verifyToken,
  type TokenRecord,
} from '../src/colleague/tokens.js';

/**
 * Tokens and the submission store (P8).
 *
 * The store suite is written once and run against both implementations, so the file backend cannot
 * quietly drift from the memory one. Every scoping case is asserted twice-over: same tenant +
 * different event, and same event + different tenant.
 */

const NOW = 1_700_000_000_000;

const SCOPE = { tenantId: 'tenant-a', eventId: 'event-1' };
const OTHER_EVENT = { tenantId: 'tenant-a', eventId: 'event-2' };
const OTHER_TENANT = { tenantId: 'tenant-b', eventId: 'event-1' };

function newSubmission(overrides: Partial<NewSubmission> = {}): NewSubmission {
  return {
    ...SCOPE,
    name: 'Priya',
    facts: ['Runs marathons', 'Speaks four languages'],
    photoConsent: false,
    photoKey: null,
    ...overrides,
  };
}

function tokenFor(
  scope = SCOPE,
  token = 'tok-abc',
  expiresAt = NOW + DEFAULT_TOKEN_TTL_MS,
): TokenRecord {
  return { ...scope, tokenHash: hashToken(token), createdAt: NOW, expiresAt };
}

/* ------------------------------------------------------------------ tokens */

describe('hashToken', () => {
  it('is stable and does not contain the raw token', () => {
    const hash = hashToken('super-secret-token');
    expect(hash).toBe(hashToken('super-secret-token'));
    expect(hash).not.toContain('super-secret-token');
    expect(hash).toMatch(/^[0-9a-f]{64}$/u);
  });

  it('differs for different tokens', () => {
    expect(hashToken('a')).not.toBe(hashToken('b'));
  });
});

describe('safeEqualHex', () => {
  it('accepts equal digests', () => {
    expect(safeEqualHex(hashToken('x'), hashToken('x'))).toBe(true);
  });

  it('rejects different digests', () => {
    expect(safeEqualHex(hashToken('x'), hashToken('y'))).toBe(false);
  });

  it('rejects different lengths without throwing', () => {
    expect(safeEqualHex('aa', 'aabb')).toBe(false);
  });
});

describe('verifyToken', () => {
  it('accepts a matching token in scope before expiry', () => {
    expect(verifyToken('tok-abc', SCOPE, tokenFor(), NOW)).toEqual({ ok: true });
  });

  it('rejects a token that was never issued', () => {
    expect(verifyToken('guess', SCOPE, tokenFor(), NOW)).toEqual({ ok: false, reason: 'UNKNOWN' });
  });

  it('rejects a missing record', () => {
    expect(verifyToken('tok-abc', SCOPE, null, NOW)).toEqual({ ok: false, reason: 'UNKNOWN' });
  });

  it('rejects a valid token presented for a different event', () => {
    expect(verifyToken('tok-abc', OTHER_EVENT, tokenFor(), NOW)).toEqual({
      ok: false,
      reason: 'SCOPE',
    });
  });

  it('rejects a valid token presented for a different tenant', () => {
    // The same event id exists in another tenant: possession of one tenant's token must not open it.
    expect(verifyToken('tok-abc', OTHER_TENANT, tokenFor(), NOW)).toEqual({
      ok: false,
      reason: 'SCOPE',
    });
  });

  it('rejects an expired token', () => {
    const expired = tokenFor(SCOPE, 'tok-abc', NOW - 1);
    expect(verifyToken('tok-abc', SCOPE, expired, NOW)).toEqual({ ok: false, reason: 'EXPIRED' });
  });

  it('accepts a token one millisecond before expiry', () => {
    const almost = tokenFor(SCOPE, 'tok-abc', NOW + 1);
    expect(verifyToken('tok-abc', SCOPE, almost, NOW)).toEqual({ ok: true });
  });

  it('does not reveal scope to someone holding the wrong token', () => {
    // Wrong token *and* wrong tenant still reports UNKNOWN: the hash is checked first, so a
    // cross-tenant probe cannot distinguish "exists elsewhere" from "does not exist".
    expect(verifyToken('wrong', OTHER_TENANT, tokenFor(), NOW)).toEqual({
      ok: false,
      reason: 'UNKNOWN',
    });
  });
});

/* ------------------------------------------------------------------ store suite */

type Factory = () => Promise<{ store: SubmissionStore; cleanup: () => Promise<void> }>;

let tempDirs: string[] = [];

afterEach(async () => {
  for (const dir of tempDirs) await rm(dir, { recursive: true, force: true });
  tempDirs = [];
});

const factories: { name: string; make: Factory }[] = [
  {
    name: 'memory',
    make: () => {
      const store = new MemorySubmissionStore();
      return Promise.resolve({ store, cleanup: () => store.close() });
    },
  },
  {
    name: 'file',
    make: async () => {
      const dir = await mkdtemp(join(tmpdir(), 'colleague-store-'));
      tempDirs.push(dir);
      const store = new FileSubmissionStore(join(dir, 'submissions.json'));
      return { store, cleanup: () => store.close() };
    },
  },
];

for (const factory of factories) {
  describe(`SubmissionStore (${factory.name})`, () => {
    let store: SubmissionStore;
    let cleanup: () => Promise<void>;

    beforeEach(async () => {
      const made = await factory.make();
      store = made.store;
      cleanup = made.cleanup;
    });

    afterEach(async () => {
      await cleanup();
    });

    it('stores and returns a submission', async () => {
      const created = await store.create(newSubmission(), NOW);
      expect(created.id).toBeTruthy();
      expect(created.status).toBe('pending');
      const listed = await store.list(SCOPE);
      expect(listed).toHaveLength(1);
      expect(listed[0]?.name).toBe('Priya');
    });

    it('starts every submission pending, whatever the caller asked for', async () => {
      const created = await store.create(
        { ...newSubmission(), ...({ status: 'approved' } as object) },
        NOW,
      );
      expect(created.status).toBe('pending');
    });

    it('isolates submissions between events of the same tenant', async () => {
      await store.create(newSubmission(), NOW);
      expect(await store.list(OTHER_EVENT)).toEqual([]);
    });

    it('isolates submissions between tenants sharing an event id', async () => {
      await store.create(newSubmission(), NOW);
      expect(await store.list(OTHER_TENANT)).toEqual([]);
    });

    it('refuses to read another event\u2019s submission by id', async () => {
      const created = await store.create(newSubmission(), NOW);
      expect(await store.get(OTHER_EVENT, created.id)).toBeNull();
    });

    it('refuses to read another tenant\u2019s submission by id', async () => {
      const created = await store.create(newSubmission(), NOW);
      expect(await store.get(OTHER_TENANT, created.id)).toBeNull();
    });

    it('refuses to update across a tenant boundary', async () => {
      const created = await store.create(newSubmission(), NOW);
      expect(await store.update(OTHER_TENANT, created.id, { status: 'approved' })).toBeNull();
      const still = await store.get(SCOPE, created.id);
      expect(still?.status).toBe('pending');
    });

    it('refuses to delete across an event boundary', async () => {
      const created = await store.create(newSubmission(), NOW);
      expect(await store.delete(OTHER_EVENT, created.id)).toEqual([]);
      expect(await store.get(SCOPE, created.id)).not.toBeNull();
    });

    it('updates status within scope', async () => {
      const created = await store.create(newSubmission(), NOW);
      const updated = await store.update(SCOPE, created.id, { status: 'approved' });
      expect(updated?.status).toBe('approved');
      expect((await store.get(SCOPE, created.id))?.status).toBe('approved');
    });

    it('hides removed submissions from the list', async () => {
      const created = await store.create(newSubmission(), NOW);
      await store.update(SCOPE, created.id, { status: 'removed' });
      expect(await store.list(SCOPE)).toEqual([]);
    });

    it('returns the photo key when a submission is deleted', async () => {
      const created = await store.create(
        newSubmission({ photoConsent: true, photoKey: 'tenant-a/event-1/photo.jpg' }),
        NOW,
      );
      expect(await store.delete(SCOPE, created.id)).toEqual(['tenant-a/event-1/photo.jpg']);
      expect(await store.get(SCOPE, created.id)).toBeNull();
    });

    it('deletes a submission with no photo without claiming a key', async () => {
      const created = await store.create(newSubmission(), NOW);
      expect(await store.delete(SCOPE, created.id)).toEqual([]);
    });

    it('deleting a missing submission is a no-op', async () => {
      expect(await store.delete(SCOPE, 'nope')).toEqual([]);
    });

    it('purges only submissions older than the cutoff', async () => {
      await store.create(newSubmission({ name: 'Old' }), NOW - 100_000);
      const fresh = await store.create(newSubmission({ name: 'Fresh' }), NOW);
      await store.purgeBefore(SCOPE, NOW - 50_000, NOW);
      const remaining = await store.list(SCOPE);
      expect(remaining.map((s) => s.name)).toEqual(['Fresh']);
      expect(remaining.some((s) => s.id === fresh.id)).toBe(true);
    });

    it('returns the purged photo keys so the blobs can be removed', async () => {
      await store.create(
        newSubmission({ photoConsent: true, photoKey: 'k1', name: 'A' }),
        NOW - 100_000,
      );
      const keys = await store.purgeBefore(SCOPE, NOW - 50_000, NOW);
      expect(keys).toEqual(['k1']);
    });

    it('does not purge another tenant\u2019s submissions', async () => {
      await store.create(newSubmission({ ...OTHER_TENANT, name: 'Theirs' }), NOW - 100_000);
      await store.purgeBefore(SCOPE, NOW, NOW);
      expect(await store.list(OTHER_TENANT)).toHaveLength(1);
    });

    it('marks a purged submission as gone even by id', async () => {
      const created = await store.create(newSubmission(), NOW - 100_000);
      await store.purgeBefore(SCOPE, NOW, NOW);
      expect(await store.get(SCOPE, created.id)).toBeNull();
    });

    it('round-trips a token record', async () => {
      await store.saveToken(tokenFor());
      const found = await store.getToken(SCOPE);
      expect(found?.tokenHash).toBe(hashToken('tok-abc'));
    });

    it('replaces a token for the same scope', async () => {
      await store.saveToken(tokenFor(SCOPE, 'first'));
      await store.saveToken(tokenFor(SCOPE, 'second'));
      expect((await store.getToken(SCOPE))?.tokenHash).toBe(hashToken('second'));
    });

    it('keeps tokens for different scopes separate', async () => {
      await store.saveToken(tokenFor(SCOPE, 'one'));
      await store.saveToken(tokenFor(OTHER_TENANT, 'two'));
      expect((await store.getToken(SCOPE))?.tokenHash).toBe(hashToken('one'));
      expect((await store.getToken(OTHER_TENANT))?.tokenHash).toBe(hashToken('two'));
    });

    it('returns no token for an unknown scope', async () => {
      expect(await store.getToken(SCOPE)).toBeNull();
    });

    it('lists every token for the verifier', async () => {
      await store.saveToken(tokenFor(SCOPE, 'one'));
      await store.saveToken(tokenFor(OTHER_EVENT, 'two'));
      expect(await store.allTokens()).toHaveLength(2);
    });

    it('sorts the list oldest first', async () => {
      await store.create(newSubmission({ name: 'Second' }), NOW + 1_000);
      await store.create(newSubmission({ name: 'First' }), NOW);
      const names = (await store.list(SCOPE)).map((s) => s.name);
      expect(names).toEqual(['First', 'Second']);
    });

    it('does not let a caller mutate stored facts through the returned array', async () => {
      const created = await store.create(newSubmission(), NOW);
      created.facts.push('injected');
      const reloaded = await store.get(SCOPE, created.id);
      expect(reloaded?.facts).toHaveLength(2);
    });
  });
}

describe('loader', () => {
  it('returns a memory store when no path is given', () => {
    const store = createSubmissionStore({});
    expect(store.kind).toBe('memory');
  });

  it('returns a file store when a path is given', () => {
    const store = createSubmissionStore({ path: join(tmpdir(), 'x.json') });
    expect(store.kind).toBe('file');
  });

  it('builds the default path under .data', () => {
    expect(defaultSubmissionPath('/srv/app')).toContain('.data');
  });
});

describe('file store durability', () => {
  it('survives a new instance pointed at the same file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'colleague-durable-'));
    tempDirs.push(dir);
    const path = join(dir, 'submissions.json');

    const first = new FileSubmissionStore(path);
    const created = await first.create(newSubmission(), NOW);
    await first.saveToken(tokenFor());
    await first.close();

    const second = new FileSubmissionStore(path);
    expect((await second.get(SCOPE, created.id))?.name).toBe('Priya');
    expect(await second.getToken(SCOPE)).not.toBeNull();
    await second.close();
  });

  it('treats a missing file as an empty store', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'colleague-empty-'));
    tempDirs.push(dir);
    const store = new FileSubmissionStore(join(dir, 'does-not-exist', 'subs.json'));
    expect(await store.list(SCOPE)).toEqual([]);
    await store.close();
  });

  it('treats a corrupt file as an empty store rather than crashing the server', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'colleague-corrupt-'));
    tempDirs.push(dir);
    const path = join(dir, 'submissions.json');
    const { writeFile } = await import('node:fs/promises');
    await writeFile(path, '{ not json', 'utf8');
    const store = new FileSubmissionStore(path);
    expect(await store.list(SCOPE)).toEqual([]);
    await store.close();
  });

  it('serialises concurrent writes without losing either', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'colleague-concurrent-'));
    tempDirs.push(dir);
    const store = new FileSubmissionStore(join(dir, 'submissions.json'));
    await Promise.all([
      store.create(newSubmission({ name: 'A' }), NOW),
      store.create(newSubmission({ name: 'B' }), NOW + 1),
      store.create(newSubmission({ name: 'C' }), NOW + 2),
    ]);
    expect(await store.list(SCOPE)).toHaveLength(3);
    await store.close();
  });

  it('stores a token hash, never a raw token', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'colleague-hash-'));
    tempDirs.push(dir);
    const path = join(dir, 'submissions.json');
    const store = new FileSubmissionStore(path);
    const raw = randomBytes(32).toString('base64url');
    await store.saveToken(tokenFor(SCOPE, raw));
    await store.close();
    const { readFile } = await import('node:fs/promises');
    const onDisk = await readFile(path, 'utf8');
    expect(onDisk).not.toContain(raw);
  });
});
