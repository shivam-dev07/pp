import type { FacilitatorCommand } from '@party/protocol';
import { Badge, Button, Card, CountdownBar, EmptyState } from '@party/ui';
import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useMemo, useState } from 'react';

import { useSession } from '../net/session-provider';
import { useGameStore } from '../state/game-store';
import { useRemaining } from '../state/use-remaining';

/**
 * Survey Showdown — host board (P6).
 *
 * A classic Family-Feud board: the prompt, ranked answer rows that stay blank until revealed, an X
 * overlay for strikes, and the two team scores. The host is a public surface, so this view only ever
 * renders what the server already revealed — the answer text for hidden rows is not in the payload at
 * all, which is why there is no "hide the answers" flag here to get wrong (D-054).
 */

type SurveyPhase = 'question' | 'faceoff' | 'play' | 'steal' | 'reveal_all' | 'score' | 'finished';

type BoardAnswer = { id: string; text: string; points: number; revealed: boolean };

type TeamRow = { id: string; name: string; score: number; members: number };

type SurveyHostPayload = {
  phase: SurveyPhase;
  roundIndex: number;
  roundCount: number;
  prompt: string | null;
  answers: BoardAnswer[];
  teams: TeamRow[];
  strikes: number;
  strikesAllowed: number;
  buzzWinner: string | null;
  controllingTeam: string | null;
  multiplier: number;
  buzzed: string[];
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function asPhase(value: unknown): SurveyPhase {
  const phases: SurveyPhase[] = [
    'question',
    'faceoff',
    'play',
    'steal',
    'reveal_all',
    'score',
    'finished',
  ];
  return phases.find((p) => p === value) ?? 'question';
}

function readAnswers(value: unknown): BoardAnswer[] {
  if (!Array.isArray(value)) return [];
  const out: BoardAnswer[] = [];
  for (const item of value) {
    const r = asRecord(item);
    if (!r || typeof r.id !== 'string') continue;
    out.push({
      id: r.id,
      text: typeof r.text === 'string' ? r.text : '',
      points: typeof r.points === 'number' ? r.points : 0,
      revealed: r.revealed === true,
    });
  }
  return out;
}

function readTeams(value: unknown): TeamRow[] {
  if (!Array.isArray(value)) return [];
  const out: TeamRow[] = [];
  for (const item of value) {
    const r = asRecord(item);
    if (!r || typeof r.id !== 'string') continue;
    out.push({
      id: r.id,
      name: typeof r.name === 'string' ? r.name : 'Team',
      score: typeof r.score === 'number' ? r.score : 0,
      members: typeof r.members === 'number' ? r.members : 0,
    });
  }
  return out;
}

function asHostPayload(value: unknown): SurveyHostPayload | null {
  const p = asRecord(value);
  if (!p) return null;
  return {
    phase: asPhase(p.phase),
    roundIndex: typeof p.roundIndex === 'number' ? p.roundIndex : 0,
    roundCount: typeof p.roundCount === 'number' ? p.roundCount : 1,
    prompt: typeof p.prompt === 'string' ? p.prompt : null,
    answers: readAnswers(p.answers),
    teams: readTeams(p.teams),
    strikes: typeof p.strikes === 'number' ? p.strikes : 0,
    strikesAllowed: typeof p.strikesAllowed === 'number' ? p.strikesAllowed : 3,
    buzzWinner: typeof p.buzzWinner === 'string' ? p.buzzWinner : null,
    controllingTeam: typeof p.controllingTeam === 'string' ? p.controllingTeam : null,
    multiplier: typeof p.multiplier === 'number' ? p.multiplier : 1,
    buzzed: Array.isArray(p.buzzed)
      ? p.buzzed.filter((b): b is string => typeof b === 'string')
      : [],
  };
}

const PHASE_LABEL: Record<SurveyPhase, string> = {
  question: 'Read the question',
  faceoff: 'Captains: buzz in',
  play: 'Guessing',
  steal: 'Steal attempt',
  reveal_all: 'The answers',
  score: 'Round score',
  finished: 'Final score',
};

/** One board row: a flip animation from blank plate to the answer. */
function BoardRow({ answer, index }: { answer: BoardAnswer; index: number }) {
  return (
    <li
      className="relative flex min-h-14 items-center gap-3 rounded-lg border border-border bg-surface px-4 py-2"
      data-testid={`survey-row-${String(index)}`}
    >
      <span className="w-6 shrink-0 text-label font-semibold text-text-muted">{index + 1}</span>
      <AnimatePresence mode="wait" initial={false}>
        {answer.revealed ? (
          <motion.span
            key="text"
            initial={{ rotateX: -90, opacity: 0 }}
            animate={{ rotateX: 0, opacity: 1 }}
            exit={{ rotateX: 90, opacity: 0 }}
            transition={{ duration: 0.35 }}
            className="flex-1 text-body font-semibold"
          >
            {answer.text}
          </motion.span>
        ) : (
          <motion.span
            key="blank"
            initial={{ rotateX: 90, opacity: 0 }}
            animate={{ rotateX: 0, opacity: 1 }}
            exit={{ rotateX: -90, opacity: 0 }}
            transition={{ duration: 0.35 }}
            className="flex-1 text-body text-text-muted"
            aria-label="Hidden answer"
          >
            • • • • •
          </motion.span>
        )}
      </AnimatePresence>
      <span className="w-12 shrink-0 text-right text-body font-semibold tabular-nums">
        {answer.revealed ? answer.points : '—'}
      </span>
    </li>
  );
}

/** The strike overlay: one X per strike, in the board's own space. */
function StrikeOverlay({ strikes, allowed }: { strikes: number; allowed: number }) {
  if (strikes === 0) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={`${String(strikes)} of ${String(allowed)} strikes`}
      className="pointer-events-none absolute inset-0 flex items-center justify-center gap-4 bg-black/40"
    >
      {Array.from({ length: allowed }, (_, i) => (
        <motion.span
          key={i}
          initial={{ scale: 0.4, opacity: 0 }}
          animate={{ scale: i < strikes ? 1 : 0.8, opacity: i < strikes ? 1 : 0.2 }}
          transition={{ type: 'spring', stiffness: 300, damping: 18 }}
          className="text-7xl font-black text-danger"
          aria-hidden="true"
        >
          ✕
        </motion.span>
      ))}
    </div>
  );
}

export function SurveyHost() {
  const { sendFacilitator } = useSession();
  const snapshot = useGameStore((s) => s.snapshot);
  const game = snapshot?.game ?? null;
  const payload = asHostPayload(game?.payload);

  const [busy, setBusy] = useState(false);
  const remainingMs = useRemaining(game?.deadline ?? null);

  const phase = payload?.phase ?? 'question';
  const answers = payload?.answers ?? [];
  const teams = payload?.teams ?? [];
  const strikes = payload?.strikes ?? 0;
  const strikesAllowed = payload?.strikesAllowed ?? 3;

  const command = useCallback(
    (cmd: FacilitatorCommand) => {
      setBusy(true);
      void sendFacilitator(cmd).finally(() => {
        setBusy(false);
      });
    },
    [sendFacilitator],
  );

  // The host screen advances the phase list; the server is the authority for what happens next.
  const controls = useMemo(() => {
    const next = (): void => {
      command({ cmd: 'skip' });
    };
    switch (phase) {
      case 'question':
        return [{ label: 'Open the buzzer', onClick: next }];
      case 'faceoff':
        return [{ label: 'Skip to the reveal', onClick: next }];
      case 'play':
      case 'steal':
        return [{ label: 'Give up on this round', onClick: next }];
      case 'reveal_all':
        return [{ label: 'Show the score', onClick: next }];
      case 'score':
        return [
          {
            label: payload && payload.roundIndex + 1 < payload.roundCount ? 'Next round' : 'Finish',
            onClick: next,
          },
        ];
      default:
        return [];
    }
  }, [phase, command, payload]);

  if (!payload) {
    return (
      <EmptyState
        title="Waiting for the board"
        description="The game will appear as soon as the server sends the first snapshot."
      />
    );
  }

  const controllingName = teams.find((t) => t.id === payload.controllingTeam)?.name ?? null;

  return (
    <div className="flex min-h-full flex-col gap-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h1 className="text-title font-bold">Survey Showdown</h1>
          <Badge tone="neutral">
            Round {payload.roundIndex + 1} / {payload.roundCount}
          </Badge>
          {payload.multiplier > 1 ? (
            <Badge tone="accent">{payload.multiplier}&times; points</Badge>
          ) : null}
        </div>
        <p className="text-label text-text-muted" role="status" aria-live="polite">
          {PHASE_LABEL[phase]}
          {controllingName ? ` — ${controllingName}` : ''}
        </p>
      </header>

      <section className="relative" aria-label="The board">
        <Card className="flex flex-col gap-4 p-6">
          <p className="text-title font-semibold" data-testid="survey-prompt">
            {payload.prompt ?? 'Waiting for a question…'}
          </p>
          {answers.length === 0 ? (
            <p className="text-body text-text-muted">No answers on this board.</p>
          ) : (
            <ol className="flex flex-col gap-2">
              {answers.map((answer, index) => (
                <BoardRow key={answer.id} answer={answer} index={index} />
              ))}
            </ol>
          )}
        </Card>
        <StrikeOverlay strikes={strikes} allowed={strikesAllowed} />
      </section>

      <section aria-label="Team scores" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {teams.map((team) => {
          const controlling = team.id === payload.controllingTeam;
          return (
            <Card
              key={team.id}
              className={['flex flex-col gap-1 p-4', controlling ? 'ring-2 ring-accent' : ''].join(
                ' ',
              )}
            >
              <span className="text-label text-text-muted">{team.name}</span>
              <span className="text-title font-bold tabular-nums">{team.score}</span>
              <span className="text-label text-text-muted">
                {team.members} {team.members === 1 ? 'player' : 'players'}
                {controlling ? ' · guessing' : ''}
              </span>
            </Card>
          );
        })}
      </section>

      {payload.buzzed.length > 0 ? (
        <p className="text-label text-text-muted">
          Buzzed:{' '}
          {payload.buzzed.map((id) => teams.find((t) => t.id === id)?.name ?? id).join(', ')}
        </p>
      ) : null}

      {game?.deadline ? (
        <CountdownBar remaining={remainingMs} total={Math.max(remainingMs, 1)} label="Time left" />
      ) : null}

      {controls.length > 0 ? (
        <div className="flex flex-wrap gap-3">
          {controls.map((control) => (
            <Button key={control.label} onClick={control.onClick} disabled={busy} size="lg">
              {control.label}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
