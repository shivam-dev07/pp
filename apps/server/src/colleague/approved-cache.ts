import type { ColleagueEntry } from '@party/game-engine/colleague';

import type { Submission, SubmissionStore } from './submission-store.js';
import type { SubmissionScope } from './tokens.js';

/**
 * A synchronous read-through cache of approved submissions (P8).
 *
 * Why this exists: the game runner's `create` is synchronous, because a game must be dealt inside the
 * turn that handles the start request, but the submission store is asynchronous (a file read, later a
 * Postgres query). Rather than make the whole runner async or reach into the store from a view
 * projection, the cache is kept warm by the routes: every mutation they perform updates it, and a
 * room's adapter reads it synchronously at deal time.
 *
 * Correctness rests on one rule, which the routes follow: **every write goes through `refresh`**. A
 * submission approved in this process is visible to the next game start; a submission approved by
 * another process is not, which is exactly the boundary that moves to Postgres in P9.
 */
export class ApprovedCache {
  private readonly byScope = new Map<string, Submission[]>();

  private static keyOf(scope: SubmissionScope): string {
    return `${scope.tenantId}\u0000${scope.eventId}`;
  }

  /** Re-reads one scope from the store. Called after every mutation the routes make. */
  async refresh(store: SubmissionStore, scope: SubmissionScope): Promise<void> {
    const all = await store.list(scope);
    this.byScope.set(
      ApprovedCache.keyOf(scope),
      all.filter((s) => s.status === 'approved'),
    );
  }

  /** The approved submissions for a scope, as of the last refresh. */
  get(scope: SubmissionScope): Submission[] {
    return this.byScope.get(ApprovedCache.keyOf(scope)) ?? [];
  }

  /** The entries a game can be dealt from, in submission order. */
  entries(scope: SubmissionScope): ColleagueEntry[] {
    return this.get(scope).map((s) => ({
      id: s.id,
      name: s.name,
      facts: s.facts,
      // Consent is re-asserted here rather than trusted from the row: a row written by an older
      // version, or edited by hand, must not surface a photo nobody agreed to show.
      photoConsent: s.photoConsent,
      photoKey: s.photoConsent ? s.photoKey : null,
      excluded: false,
    }));
  }

  clear(scope?: SubmissionScope): void {
    if (scope) this.byScope.delete(ApprovedCache.keyOf(scope));
    else this.byScope.clear();
  }
}
