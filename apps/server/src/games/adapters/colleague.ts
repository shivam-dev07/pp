import { colleagueModule } from '@party/game-engine';
import {
  colleagueConfigSchema,
  type ColleagueConfig,
  type ColleagueEntry,
} from '@party/game-engine/colleague';
import type { Rng } from '@party/protocol';

import type { ApprovedCache } from '../../colleague/approved-cache.js';
import { scopeOfRoom } from '../../colleague/routes.js';
import type { ErasedModule, ModuleAdapter } from '../types.js';

/**
 * Guess the Colleague adapter (P8).
 *
 * The other adapters take their content from a shipped seed file, so they are pure. This one takes it
 * from the room's submissions, which change per event and live behind an asynchronous store. Rather
 * than make the runner async, the adapter reads a warm synchronous cache that the submission routes
 * keep current (see `ApprovedCache`); the cache is the only thing that knows about the store.
 *
 * Security boundary: `colleagueConfigSchema` lists every key a client may set. `entries` is supplied
 * here from the approved submissions and **always overwrites** whatever the client sent - a host
 * frame carrying its own entries would otherwise seed questions with facts nobody vetted.
 */

export type ColleagueAdapterOptions = {
  cache: ApprovedCache;
  /** The room this adapter deals for; supplies the tenant + event scope. */
  room: { code: string; tenantSlug: string | null; eventId: string | null };
  /**
   * Used when nothing has been approved yet. Lets a host run a demo game without collecting
   * submissions first; production passes nothing and the host gets a clear error instead.
   */
  fallback?: () => ColleagueEntry[];
};

/**
 * Settings the host may set, with the entries replaced by the event's.
 *
 * Exported so the rule-checking can be tested without a cache or a room.
 */
export function buildColleagueConfig(
  raw: Record<string, unknown>,
  entries: ColleagueEntry[],
): ColleagueConfig {
  return colleagueConfigSchema.parse({ ...raw, entries });
}

const erased = colleagueModule as unknown as ErasedModule;

export function createColleagueAdapter(opts: ColleagueAdapterOptions): ModuleAdapter {
  return {
    id: 'colleague',
    create(config, seats, rng: Rng, now) {
      const scope = scopeOfRoom(opts.room);
      let entries = opts.cache.entries(scope);
      if (entries.length === 0) entries = opts.fallback?.() ?? [];
      if (entries.length === 0) {
        // Turned into a 400 by the caller. A game with no approved colleagues cannot be dealt, and the
        // host needs to be told rather than handed an empty board.
        throw new Error(
          'No approved submissions yet. Collect fun facts from colleagues, then approve them first.',
        );
      }
      // Never deal more rounds than there are people. The engine clamps this too, but clamping in the
      // config keeps the round counter the host sees honest.
      const requested = Number(config.roundCount ?? entries.length);
      const full = buildColleagueConfig(
        { ...config, roundCount: Math.min(requested, entries.length) },
        entries,
      );
      const state = colleagueModule.init(full, seats, rng, now);
      return { module: erased, state };
    },
  };
}
