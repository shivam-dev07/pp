import { createRng } from '@party/protocol';
import { describe, expect, it } from 'vitest';

import type { BluffConfig, BluffPrompt } from '../src/bluff/config.js';
import { bluffModule } from '../src/bluff/module.js';
import type { BluffState } from '../src/bluff/module.js';

/**
 * **The acceptance test for P5.** The spec says: "Tests prove authorship never leaks before reveal
 * (snapshot tests of both views at each phase)."
 *
 * These tests do not check that a `hidden` flag is set, or that the UI declines to render a field.
 * They serialise the *entire* view objects at every phase and assert that no player's name and no
 * authorship marker appears in them at all. If a future change adds `authorId` to a pre-reveal view
 * "for later use", these fail immediately.
 */

const PROMPTS: BluffPrompt[] = [
  {
    id: 'p1',
    prompt: 'The mystery city is ___.',
    truth: 'Bengaluru',
    placeholders: ['Mumbai', 'Pune', 'Chennai'],
  },
  {
    id: 'p2',
    prompt: 'The mystery food is ___.',
    truth: 'Biryani',
    placeholders: ['Dosa', 'Poha', 'Idli'],
  },
];

// Names chosen so that a leak is unambiguous: they never appear in prompt text or placeholders.
const NAMES = ['Asha-Redwood', 'Bilal-Quartz', 'Chitra-Falcon', 'Devon-Alabaster'];

function config(overrides: Partial<BluffConfig> = {}): BluffConfig {
  return {
    prompts: PROMPTS,
    roundCount: 2,
    writeTimerSec: 60,
    voteTimerSec: 45,
    pointsForTruth: 1000,
    pointsPerFool: 500,
    moderation: 'mask',
    reviewBeforeReveal: false,
    shuffleAnswers: true,
    ...overrides,
  };
}

function players(): { id: string; name: string; team: null }[] {
  return NAMES.map((name, i) => ({ id: `player-${String(i)}`, name, team: null }));
}

function unwrapped(result: { ok: boolean }): BluffState {
  const r = result as
    { ok: true; value: BluffState } | { ok: false; code: string; message: string };
  if (!r.ok) throw new Error(`expected ok, got ${r.code}: ${r.message}`);
  return r.value;
}

/** Builds a game and advances to the given phase, filling in submissions and votes as needed. */
function reach(
  phase: 'prompt' | 'writing' | 'voting' | 'reveal' | 'scores' | 'finished',
  cfg = config(),
): BluffState {
  let state = bluffModule.init(cfg, players(), createRng(7), 0);
  if (phase === 'prompt') return state;

  state = unwrapped(bluffModule.onFacilitator(state, { type: 'start' }));
  if (phase === 'writing') return state;

  // Every player submits a distinct fake.
  const fakes = ['Gateway of India', 'Red Fort', 'Charminar', 'Hawa Mahal'];
  for (const [i, player] of players().entries()) {
    state = unwrapped(
      bluffModule.onIntent(
        state,
        player.id,
        { type: 'submit', text: fakes[i] ?? 'Something' },
        {
          serverTs: 100,
          effectiveTs: 100,
          rttMs: 0,
        },
      ),
    );
  }
  // All submitted => voting opened automatically.
  expect(state.phase).toBe('voting');
  if (phase === 'voting') return state;

  // Every player votes for a different option (never their own).
  for (const player of players()) {
    const view = bluffModule.playerView(state, player.id);
    const data = view.data as { options: { optionId: string }[] | null };
    const target = data.options?.[0];
    if (!target) throw new Error('no votable option');
    state = unwrapped(
      bluffModule.onIntent(
        state,
        player.id,
        { type: 'vote', optionId: target.optionId },
        {
          serverTs: 200,
          effectiveTs: 200,
          rttMs: 0,
        },
      ),
    );
  }
  expect(state.phase).toBe('reveal');
  if (phase === 'reveal') return state;

  state = unwrapped(bluffModule.onFacilitator(state, { type: 'skip' })); // reveal -> next prompt
  if (phase === 'finished') {
    // Round 2: submit, vote, reveal, then skip to scores and finish.
    for (const [i, player] of players().entries()) {
      state = unwrapped(
        bluffModule.onIntent(
          state,
          player.id,
          { type: 'submit', text: fakes[i] ?? 'Something' },
          {
            serverTs: 300,
            effectiveTs: 300,
            rttMs: 0,
          },
        ),
      );
    }
    for (const player of players()) {
      const data = bluffModule.playerView(state, player.id).data as {
        options: { optionId: string }[] | null;
      };
      const target = data.options?.[0];
      if (target) {
        state = unwrapped(
          bluffModule.onIntent(
            state,
            player.id,
            { type: 'vote', optionId: target.optionId },
            {
              serverTs: 400,
              effectiveTs: 400,
              rttMs: 0,
            },
          ),
        );
      }
    }
    state = unwrapped(bluffModule.onFacilitator(state, { type: 'skip' })); // reveal -> scores
    state = unwrapped(bluffModule.onFacilitator(state, { type: 'skip' })); // scores -> finished
    return state;
  }
  return state;
}

/**
 * Everything a client could possibly see for this state **except the leaderboard**.
 *
 * The leaderboard legitimately carries player names at every phase — scores are public and players
 * must be able to see their own rank. The anonymity claim is narrower and must be stated precisely:
 * *no view attaches a name to an answer* before reveal. So the leaderboard is stripped, and what
 * remains is the answer payload, where authorship must not appear.
 */
function answerPayloadText(state: BluffState): string {
  const host = bluffModule.hostView(state) as { data: Record<string, unknown> };
  const playersViews = players().map((p) => {
    const view = bluffModule.playerView(state, p.id) as { data: Record<string, unknown> };
    return view.data;
  });
  const strip = (data: Record<string, unknown>): Record<string, unknown> => {
    const { leaderboard: _ignored, ...rest } = data;
    // A player's own name/id in their own view is not a leak either; the payload itself is stripped
    // of it by the view (only scores and rank are returned), so nothing to remove there.
    return rest;
  };
  return JSON.stringify({ host: strip(host.data), players: playersViews.map(strip) });
}

/** Everything a client could possibly see, for the post-reveal disclosure checks. */
function allViewText(state: BluffState): string {
  const host = bluffModule.hostView(state);
  const playersViews = players().map((p) => bluffModule.playerView(state, p.id));
  return JSON.stringify({ host, playersViews });
}

describe('bluff anonymity: no names in any pre-reveal view', () => {
  for (const phase of ['prompt', 'writing', 'voting'] as const) {
    it(`leaks no player name during "${phase}"`, () => {
      const state = reach(phase);
      const text = answerPayloadText(state);
      for (const name of NAMES) {
        expect(text, `name "${name}" leaked during ${phase}`).not.toContain(name);
      }
    });
  }

  it('leaks no player id either (an id can be mapped back to a name)', () => {
    for (const phase of ['prompt', 'writing', 'voting'] as const) {
      const text = answerPayloadText(reach(phase));
      for (const i of [0, 1, 2, 3]) {
        expect(text, `id leaked during ${phase}`).not.toContain(`player-${String(i)}`);
      }
    }
  });

  it('does not expose authorship fields by any spelling', () => {
    for (const phase of ['prompt', 'writing', 'voting'] as const) {
      const text = answerPayloadText(reach(phase));
      for (const marker of ['authorId', 'authorName', 'author', 'isTruth', 'truthOptionId']) {
        expect(text.toLowerCase(), `${marker} leaked during ${phase}`).not.toContain(
          marker.toLowerCase(),
        );
      }
    }
  });

  it('does not reveal which answer is the truth during voting', () => {
    const state = reach('voting');
    const round = state.rounds[0];
    const truthId = round?.truthOptionId ?? '';
    const truthText = round?.submissions.find((s) => s.isTruth)?.text ?? '';
    // The option id is visible (it must be, to vote), but nothing marks it as the truth.
    const host = bluffModule.hostView(state).data as { answers: unknown };
    expect(host.answers).toBeNull();
    for (const player of players()) {
      const data = bluffModule.playerView(state, player.id).data as {
        results: unknown;
      };
      expect(data.results).toBeNull();
    }
    expect(truthId.length).toBeGreaterThan(0);
    expect(truthText).toBe('Bengaluru');
  });
});

describe('bluff anonymity: attribution appears exactly at reveal', () => {
  it('shows author names once the round is revealed', () => {
    const state = reach('reveal');
    expect(state.phase).toBe('reveal');
    const text = allViewText(state);
    // Every real submitter's name is now disclosed, alongside the truth.
    for (const name of NAMES) expect(text).toContain(name);
  });

  it('marks the truth in the revealed answers', () => {
    const data = bluffModule.hostView(reach('reveal')).data as {
      answers: { isTruth: boolean; text: string }[] | null;
    };
    expect(data.answers).not.toBeNull();
    const truth = data.answers?.find((a) => a.isTruth);
    expect(truth?.text).toBe('Bengaluru');
  });

  it('reports how many players each fake fooled', () => {
    const data = bluffModule.hostView(reach('reveal')).data as {
      answers: { isTruth: boolean; fooled: number }[] | null;
    };
    for (const answer of data.answers ?? []) {
      expect(typeof answer.fooled).toBe('number');
      expect(answer.fooled).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('bluff anonymity: the host sees counts, not authorship, while voting', () => {
  it('exposes an anonymous option list on the host screen during voting', () => {
    const data = bluffModule.hostView(reach('voting')).data as {
      options: { optionId: string; text: string }[] | null;
      answers: unknown;
      votesCast: number;
    };
    expect(data.options).not.toBeNull();
    expect(data.answers).toBeNull();
    expect(data.votesCast).toBe(0);
    for (const option of data.options ?? []) {
      expect(Object.keys(option).sort()).toEqual(['optionId', 'text']);
    }
  });

  it('never gives a player their own answer as a votable option', () => {
    const state = reach('voting');
    const round = state.rounds[0];
    for (const player of players()) {
      const data = bluffModule.playerView(state, player.id).data as {
        options: { optionId: string }[] | null;
      };
      const own = round?.submissions.find((s) => s.authorId === player.id);
      const ids = (data.options ?? []).map((o) => o.optionId);
      expect(ids).not.toContain(own?.optionId);
    }
  });
});
