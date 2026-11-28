import { Button, Card, CountdownBar, Input, Leaderboard, type LeaderboardEntry } from '@party/ui';
import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useSession } from '../net/session-provider';
import { useGameStore } from '../state/game-store';

/**
 * Bluff — controller (player) view, P5.
 *
 * Two jobs: write one fake answer within the counter, then pick the answer you believe is the truth.
 *
 * The server is authoritative throughout. This component never learns who wrote an option before the
 * reveal because that data is not in the payload at all (D-042); it sends a `submit` or a `vote` and
 * renders the resulting snapshot. That means a modified client gains nothing and a reconnect simply
 * re-renders.
 *
 * Character counting is done in **code points** (`Array.from`), matching the server's rule, so an
 * emoji or Devanagari cluster is counted the way the server counts it and the two never disagree at
 * the boundary.
 */

const MAX_ANSWER_LENGTH = 60;

type BluffPhase = 'prompt' | 'writing' | 'voting' | 'reveal' | 'scores' | 'finished';

type BluffOption = { optionId: string; text: string };

type BluffResult = {
  optionId: string;
  text: string;
  authorName: string | null;
  isTruth: boolean;
  fooled: number;
  autoFilled: boolean;
};

type BluffPlayerPayload = {
  phase: BluffPhase;
  paused: boolean;
  roundIndex: number;
  roundCount: number;
  prompt: string | null;
  submitted: boolean;
  myAnswer: string | null;
  options: BluffOption[] | null;
  myVote: string | null;
  score: number;
  rank: number;
  results: BluffResult[] | null;
  truthsFound: number;
  autoFilled: boolean;
};

/** Assumes nothing: the payload crossed the wire, so every field is re-checked. */
function asPlayerPayload(value: unknown): BluffPlayerPayload | null {
  if (typeof value !== 'object' || value === null) return null;
  const p = value as Record<string, unknown>;
  if (typeof p.phase !== 'string') return null;
  return {
    phase: p.phase as BluffPhase,
    paused: p.paused === true,
    roundIndex: typeof p.roundIndex === 'number' ? p.roundIndex : 0,
    roundCount: typeof p.roundCount === 'number' ? p.roundCount : 0,
    prompt: typeof p.prompt === 'string' ? p.prompt : null,
    submitted: p.submitted === true,
    myAnswer: typeof p.myAnswer === 'string' ? p.myAnswer : null,
    options: readOptions(p.options),
    myVote: typeof p.myVote === 'string' ? p.myVote : null,
    score: typeof p.score === 'number' ? p.score : 0,
    rank: typeof p.rank === 'number' ? p.rank : 0,
    results: readResults(p.results),
    truthsFound: typeof p.truthsFound === 'number' ? p.truthsFound : 0,
    autoFilled: p.autoFilled === true,
  };
}

function readOptions(value: unknown): BluffOption[] | null {
  if (!Array.isArray(value)) return null;
  const out: BluffOption[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue;
    const o = item as Record<string, unknown>;
    if (typeof o.optionId !== 'string' || typeof o.text !== 'string') continue;
    out.push({ optionId: o.optionId, text: o.text });
  }
  return out;
}

function readResults(value: unknown): BluffResult[] | null {
  if (!Array.isArray(value)) return null;
  const out: BluffResult[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue;
    const r = item as Record<string, unknown>;
    if (typeof r.optionId !== 'string') continue;
    out.push({
      optionId: r.optionId,
      text: typeof r.text === 'string' ? r.text : '',
      authorName: typeof r.authorName === 'string' ? r.authorName : null,
      isTruth: r.isTruth === true,
      fooled: typeof r.fooled === 'number' ? r.fooled : 0,
      autoFilled: r.autoFilled === true,
    });
  }
  return out;
}

/** Counts code points, so an emoji counts as one character exactly as the server counts it. */
function codePointLength(value: string): number {
  return Array.from(value).length;
}

export function BluffController() {
  const { sendGameIntent } = useSession();
  const snapshot = useGameStore((s) => s.snapshot);
  const game = snapshot?.game ?? null;
  const payload = asPlayerPayload(game?.payload);

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const roundIndex = payload?.roundIndex ?? 0;

  // A new round starts with a clean slate, including after a reconnect.
  useEffect(() => {
    setDraft('');
    setError(null);
    setSending(false);
  }, [roundIndex]);

  const remainingMs = useRemaining(game?.deadline ?? null);
  const used = codePointLength(draft);
  const over = used > MAX_ANSWER_LENGTH;

  const submit = useCallback(() => {
    if (payload?.phase !== 'writing' || sending) return;
    const text = draft.trim();
    if (text.length === 0 || over) return;
    setSending(true);
    setError(null);
    sendGameIntent('bluff', { type: 'submit', text }).catch((reason: unknown) => {
      // A rejected intent was not recorded; surface the server's reason and let the player retry.
      setError(messageOf(reason));
      setSending(false);
    });
  }, [draft, over, payload, sendGameIntent, sending]);

  const vote = useCallback(
    (optionId: string) => {
      if (payload?.phase !== 'voting' || payload.myVote !== null || sending) return;
      setSending(true);
      setError(null);
      sendGameIntent('bluff', { type: 'vote', optionId }).catch((reason: unknown) => {
        setError(messageOf(reason));
        setSending(false);
      });
    },
    [payload, sendGameIntent, sending],
  );

  if (!game || !payload) {
    return (
      <Card padding="md">
        <p className="text-body text-text-muted">Waiting for the game to start…</p>
      </Card>
    );
  }

  if (payload.phase === 'finished') {
    return (
      <Card padding="lg" className="flex flex-col items-center gap-2 text-center">
        <p className="text-label uppercase tracking-wider text-text-muted">Final score</p>
        <h2 className="text-display font-extrabold tabular-nums">
          {payload.score.toLocaleString()}
        </h2>
        <p className="text-body text-text-muted">
          {payload.truthsFound > 0
            ? `You spotted the truth ${String(payload.truthsFound)} time${payload.truthsFound === 1 ? '' : 's'}.`
            : 'Better luck next time!'}
        </p>
        {payload.rank > 0 ? (
          <p className="text-body font-semibold">You finished #{String(payload.rank)}</p>
        ) : null}
      </Card>
    );
  }

  if (payload.phase === 'scores') {
    const entries = leaderboardFor(game.payload, snapshot?.self?.playerId ?? null);
    return (
      <Card padding="md" className="flex flex-col gap-2">
        <h2 className="text-h3 font-bold">Leaderboard</h2>
        {entries.length > 0 ? (
          <Leaderboard entries={entries} />
        ) : (
          <p className="text-body text-text-muted">Waiting for scores…</p>
        )}
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <Card padding="sm" className="flex flex-col gap-1">
        <div className="flex items-center justify-between">
          <p className="text-label text-text-muted">
            Round {payload.roundIndex + 1} / {payload.roundCount}
          </p>
          <p className="text-label font-semibold tabular-nums">
            {payload.score.toLocaleString()} pts
          </p>
        </div>
        {payload.paused ? (
          <p className="text-label font-bold text-text-muted">Paused by the host</p>
        ) : payload.phase === 'writing' || payload.phase === 'voting' ? (
          <CountdownBar remaining={remainingMs} total={windowMs(payload.phase)} />
        ) : null}
      </Card>

      <AnimatePresence mode="wait">
        <motion.h2
          key={`${String(roundIndex)}-${payload.phase}`}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.18 }}
          className="text-h2 font-extrabold leading-tight"
        >
          {payload.prompt ?? '…'}
        </motion.h2>
      </AnimatePresence>

      {error ? (
        <p role="alert" className="text-label font-semibold text-danger">
          {error}
        </p>
      ) : null}

      {payload.phase === 'prompt' ? (
        <Card padding="md">
          <p className="text-body text-text-muted">Get ready — you will write a convincing lie.</p>
        </Card>
      ) : null}

      {payload.phase === 'writing' ? (
        <WritingPanel
          submitted={payload.submitted}
          myAnswer={payload.myAnswer}
          draft={draft}
          used={used}
          over={over}
          sending={sending}
          onChange={setDraft}
          onSubmit={submit}
        />
      ) : null}

      {(payload.phase === 'voting' || payload.phase === 'reveal') && payload.options ? (
        <VotingPanel
          options={payload.options}
          myVote={payload.myVote}
          revealed={payload.phase === 'reveal'}
          results={payload.results}
          disabled={sending || payload.paused}
          onVote={vote}
        />
      ) : null}
    </div>
  );
}

function WritingPanel(props: {
  submitted: boolean;
  myAnswer: string | null;
  draft: string;
  used: number;
  over: boolean;
  sending: boolean;
  onChange: (value: string) => void;
  onSubmit: () => void;
}) {
  const { submitted, myAnswer } = props;

  if (submitted) {
    return (
      <motion.div initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }}>
        <Card padding="md" className="flex flex-col gap-1">
          <p className="text-label font-bold text-success">Locked in</p>
          <p className="text-body italic">“{myAnswer ?? ''}”</p>
          <p className="text-label text-text-muted">
            You cannot change it now — wait for everyone else.
          </p>
        </Card>
      </motion.div>
    );
  }

  const remaining = MAX_ANSWER_LENGTH - props.used;
  const hint = props.over
    ? `${String(-remaining)} over the limit`
    : `${String(remaining)} characters left`;

  return (
    <Card padding="md" className="flex flex-col gap-3">
      <Input
        label="Your fake answer"
        hint={hint}
        error={props.over ? 'Too long — shorten it a little.' : null}
        value={props.draft}
        onChange={(e) => {
          props.onChange(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') props.onSubmit();
        }}
        maxLength={MAX_ANSWER_LENGTH * 3}
        autoComplete="off"
        placeholder="Write something believable…"
        size="lg"
        disabled={props.sending}
      />
      <p className="text-label text-text-muted">
        Fool the room. Your answer is anonymous until the reveal.
      </p>
      <Button
        size="lg"
        onClick={props.onSubmit}
        disabled={props.sending || props.over || props.draft.trim().length === 0}
      >
        {props.sending ? 'Sending…' : 'Submit lie'}
      </Button>
    </Card>
  );
}

function VotingPanel(props: {
  options: BluffOption[];
  myVote: string | null;
  revealed: boolean;
  results: BluffResult[] | null;
  disabled: boolean;
  onVote: (optionId: string) => void;
}) {
  const byId = useMemo(() => {
    const map = new Map<string, BluffResult>();
    for (const result of props.results ?? []) map.set(result.optionId, result);
    return map;
  }, [props.results]);

  return (
    <div className="flex flex-col gap-2" role="group" aria-label="Answers">
      {props.myVote !== null && !props.revealed ? (
        <p className="text-label font-semibold text-success">
          Vote locked in. The truth is coming…
        </p>
      ) : null}
      {props.options.map((option, index) => {
        const result = byId.get(option.optionId);
        const chosen = props.myVote === option.optionId;
        return (
          <motion.button
            key={option.optionId}
            type="button"
            layout
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: Math.min(index * 0.03, 0.25), duration: 0.18 }}
            onClick={() => {
              props.onVote(option.optionId);
            }}
            disabled={props.disabled || props.myVote !== null || props.revealed}
            aria-pressed={chosen}
            className={[
              'flex w-full items-center justify-between gap-3 rounded-lg border-2 px-4 py-3 text-left',
              'transition-colors duration-fast disabled:cursor-default',
              result?.isTruth
                ? 'border-success bg-success/10'
                : chosen
                  ? 'border-accent bg-accent/10'
                  : 'border-border bg-surface',
            ].join(' ')}
          >
            <span className="text-body font-semibold">{option.text}</span>
            {result ? (
              <span className="flex shrink-0 flex-col items-end gap-0.5">
                <span className="text-label font-bold">
                  {result.isTruth ? 'THE TRUTH' : `${String(result.fooled)} fooled`}
                </span>
                {result.autoFilled ? (
                  <span className="text-label text-text-muted">auto</span>
                ) : null}
              </span>
            ) : chosen ? (
              <span className="text-label font-bold text-accent">your vote</span>
            ) : null}
          </motion.button>
        );
      })}
    </div>
  );
}

function leaderboardFor(payload: unknown, selfId: string | null): LeaderboardEntry[] {
  if (typeof payload !== 'object' || payload === null) return [];
  const raw = (payload as Record<string, unknown>).leaderboard;
  if (!Array.isArray(raw)) return [];
  const out: LeaderboardEntry[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const r = item as Record<string, unknown>;
    if (typeof r.playerId !== 'string') continue;
    out.push({
      id: r.playerId,
      name: typeof r.name === 'string' ? r.name : 'Player',
      score: typeof r.score === 'number' ? r.score : 0,
      rank: typeof r.rank === 'number' ? r.rank : out.length + 1,
      isSelf: r.playerId === selfId,
    });
  }
  return out;
}

/** The server does not send the window, so the bar uses the configured default for its scale. */
function windowMs(phase: 'writing' | 'voting'): number {
  return phase === 'writing' ? 60_000 : 45_000;
}

function messageOf(reason: unknown): string {
  if (typeof reason === 'object' && reason !== null) {
    const r = reason as Record<string, unknown>;
    if (typeof r.message === 'string' && r.message.length > 0) return r.message;
  }
  return 'That did not go through. Try again.';
}

/** Milliseconds remaining, derived from the server's absolute deadline. */
function useRemaining(deadline: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (deadline === null) return;
    const id = setInterval(() => {
      setNow(Date.now());
    }, 100);
    return () => {
      clearInterval(id);
    };
  }, [deadline]);
  if (deadline === null) return 0;
  return Math.max(0, deadline - now);
}

export type { BluffPlayerPayload, BluffPhase };
