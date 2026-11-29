import { createRng } from '@party/protocol';
import { describe, expect, it } from 'vitest';

import { ApprovedCache } from '../src/colleague/approved-cache.js';
import { scopeOfRoom } from '../src/colleague/routes.js';
import { MemorySubmissionStore } from '../src/colleague/submission-store.js';
import { buildColleagueConfig, createColleagueAdapter } from '../src/games/adapters/colleague.js';
import type { Seat } from '../src/games/types.js';

/**
 * Guess the Colleague adapter (P8).
 *
 * Two things are being protected:
 *  - the roster comes from approved submissions and nothing else, so a host frame cannot inject
 *    facts the server never vetted;
 *  - a game cannot be dealt with an empty roster, and says so plainly instead of crashing.
 */

const NOW = 1_700_000_000_000;

const ROOM = { code: 'ABCD', tenantSlug: 'acme', eventId: 'ev-1' };
const SCOPE = scopeOfRoom(ROOM);

const SEATS: Seat[] = [
  { id: 'p1', name: 'Ada', team: null },
  { id: 'p2', name: 'Bo', team: null },
  { id: 'p3', name: 'Cy', team: null },
];

function seeded(): { store: MemorySubmissionStore; cache: ApprovedCache } {
  const store = new MemorySubmissionStore();
  const cache = new ApprovedCache();
  return { store, cache };
}

/** Adds a submission and (optionally) approves it, keeping the cache current. */
async function add(
  store: MemorySubmissionStore,
  cache: ApprovedCache,
  name: string,
  opts: { facts?: string[]; approve?: boolean; consent?: boolean; photoKey?: string | null } = {},
): Promise<string> {
  const created = await store.create(
    {
      ...SCOPE,
      name,
      facts: opts.facts ?? [`fact about ${name}`],
      photoConsent: opts.consent ?? false,
      photoKey: opts.photoKey ?? null,
    },
    NOW,
  );
  if (opts.approve !== false) await store.update(SCOPE, created.id, { status: 'approved' });
  await cache.refresh(store, SCOPE);
  return created.id;
}

describe('approved roster', () => {
  it('deals only approved submissions', async () => {
    const { store, cache } = seeded();
    await add(store, cache, 'Priya');
    await add(store, cache, 'Pending', { approve: false });
    const adapter = createColleagueAdapter({ cache, room: ROOM });
    const state = adapter.create({}, SEATS, createRng(1), NOW).state as {
      rounds: { name: string }[];
    };
    const names = state.rounds.map((r) => r.name);
    expect(names).toContain('Priya');
    expect(names).not.toContain('Pending');
  });

  it('deals nothing for another event', async () => {
    const { store, cache } = seeded();
    await add(store, cache, 'Priya');
    const adapter = createColleagueAdapter({
      cache,
      room: { code: 'ZZZZ', tenantSlug: 'acme', eventId: 'other-event' },
    });
    expect(() => adapter.create({}, SEATS, createRng(1), NOW)).toThrow(/no approved submissions/iu);
  });

  it('refuses to deal an empty roster with a message the host can act on', () => {
    const { cache } = seeded();
    const adapter = createColleagueAdapter({ cache, room: ROOM });
    expect(() => adapter.create({}, SEATS, createRng(1), NOW)).toThrow(/approve/iu);
  });

  it('uses the fallback roster when nothing is approved', () => {
    const { cache } = seeded();
    const adapter = createColleagueAdapter({
      cache,
      room: ROOM,
      fallback: () => [
        {
          id: 'f1',
          name: 'Demo One',
          facts: ['a'],
          photoConsent: false,
          photoKey: null,
          excluded: false,
        },
        {
          id: 'f2',
          name: 'Demo Two',
          facts: ['b'],
          photoConsent: false,
          photoKey: null,
          excluded: false,
        },
      ],
    });
    const state = adapter.create({}, SEATS, createRng(1), NOW).state as { rounds: unknown[] };
    expect(state.rounds.length).toBeGreaterThan(0);
  });

  it('never deals more rounds than there are colleagues', async () => {
    const { store, cache } = seeded();
    await add(store, cache, 'Priya');
    await add(store, cache, 'Marco');
    const adapter = createColleagueAdapter({ cache, room: ROOM });
    const state = adapter.create({ roundCount: 50 }, SEATS, createRng(1), NOW).state as {
      rounds: unknown[];
      config: { roundCount: number };
    };
    expect(state.rounds).toHaveLength(2);
    expect(state.config.roundCount).toBe(2);
  });

  it('keeps every approved colleague when the count is below the roster size', async () => {
    const { store, cache } = seeded();
    await add(store, cache, 'A');
    await add(store, cache, 'B');
    await add(store, cache, 'C');
    const adapter = createColleagueAdapter({ cache, room: ROOM });
    const state = adapter.create({ roundCount: 2 }, SEATS, createRng(1), NOW).state as {
      rounds: unknown[];
    };
    expect(state.rounds).toHaveLength(2);
  });
});

describe('security boundary', () => {
  it('ignores entries supplied by the client', async () => {
    // A host frame that tries to seed its own questions. The face the exploit would take: a colleague
    // name and "facts" the server never vetted, or an answer key that gives a team the win.
    const { store, cache } = seeded();
    await add(store, cache, 'Priya');
    const adapter = createColleagueAdapter({ cache, room: ROOM });
    const state = adapter.create(
      {
        entries: [
          {
            id: 'evil',
            name: 'Injected',
            facts: ['not vetted'],
            photoConsent: true,
            photoKey: 'x',
          },
        ],
      },
      SEATS,
      createRng(1),
      NOW,
    ).state as { rounds: { name: string }[] };
    expect(state.rounds.map((r) => r.name)).not.toContain('Injected');
    expect(state.rounds.map((r) => r.name)).toEqual(['Priya']);
  });

  it('rejects an unknown setting rather than passing it through', () => {
    expect(() =>
      buildColleagueConfig({ surprise: true }, [
        {
          id: 'a',
          name: 'Priya',
          facts: ['x'],
          photoConsent: false,
          photoKey: null,
          excluded: false,
        },
      ]),
    ).toThrow();
  });

  it('rejects settings outside the allowed ranges', () => {
    const entries = [
      {
        id: 'a',
        name: 'Priya',
        facts: ['x'],
        photoConsent: false,
        photoKey: null,
        excluded: false,
      },
    ];
    expect(() => buildColleagueConfig({ revealMs: 1 }, entries)).toThrow();
    expect(() => buildColleagueConfig({ basePoints: 99_999 }, entries)).toThrow();
  });
});

describe('photo consent', () => {
  it('carries the photo key for a consenting colleague', async () => {
    const { store, cache } = seeded();
    await add(store, cache, 'Priya', { consent: true, photoKey: 'acme/ev-1/photo.jpg' });
    const adapter = createColleagueAdapter({ cache, room: ROOM });
    const state = adapter.create({}, SEATS, createRng(1), NOW).state as {
      rounds: { photoKey: string | null }[];
    };
    expect(state.rounds[0]?.photoKey).toBe('acme/ev-1/photo.jpg');
  });

  it('strips a photo key that arrived without consent', async () => {
    // The row should never have a photo key without consent, but a hand-edited row or an older
    // version might. The cache re-asserts consent rather than trusting the row.
    const { store, cache } = seeded();
    await add(store, cache, 'Priya', { consent: false, photoKey: 'acme/ev-1/leaked.jpg' });
    const adapter = createColleagueAdapter({ cache, room: ROOM });
    const state = adapter.create({}, SEATS, createRng(1), NOW).state as {
      rounds: { photoKey: string | null }[];
    };
    expect(state.rounds[0]?.photoKey).toBeNull();
  });
});

describe('cache freshness', () => {
  it('reflects an approval made after the adapter was constructed', async () => {
    const { store, cache } = seeded();
    // Adapter is built before anything is approved - the normal order, since the room exists first.
    const adapter = createColleagueAdapter({ cache, room: ROOM });
    await add(store, cache, 'After', { approve: false });
    expect(() => adapter.create({}, SEATS, createRng(1), NOW)).toThrow();

    await cache.refresh(store, SCOPE);
    const pending = await store.list(SCOPE);
    await store.update(SCOPE, pending[0]?.id ?? '', { status: 'approved' });
    await cache.refresh(store, SCOPE);

    const state = adapter.create({}, SEATS, createRng(1), NOW).state as {
      rounds: { name: string }[];
    };
    expect(state.rounds[0]?.name).toBe('After');
  });

  it('forgets a removed colleague', async () => {
    const { store, cache } = seeded();
    const id = await add(store, cache, 'Priya');
    await add(store, cache, 'Marco');
    const adapter = createColleagueAdapter({ cache, room: ROOM });
    expect(
      (adapter.create({}, SEATS, createRng(1), NOW).state as { rounds: unknown[] }).rounds,
    ).toHaveLength(2);

    await store.delete(SCOPE, id);
    await cache.refresh(store, SCOPE);
    expect(
      (adapter.create({}, SEATS, createRng(1), NOW).state as { rounds: unknown[] }).rounds,
    ).toHaveLength(1);
  });
});

describe('game identity', () => {
  it('is registered under the colleague id', () => {
    const { cache } = { cache: new ApprovedCache() };
    expect(createColleagueAdapter({ cache, room: ROOM }).id).toBe('colleague');
  });
});
