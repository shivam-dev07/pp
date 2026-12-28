import {
  Avatar,
  Badge,
  Button,
  Card,
  ConnectionBanner,
  ControllerShell,
  EmptyState,
  Input,
  Leaderboard,
  Spinner,
  WaitingScreen,
  cn,
  initialsOf,
} from '@party/ui';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';

import { GameController } from '../components/game-stage';
import { Tables } from '../components/tables';
import { errorKey } from '../net/error-messages';
import { loadName, saveName } from '../net/session';
import { useResumeOnMount, useSession } from '../net/session-provider';
import { toAckFailure } from '../net/socket-service';
import { useGameStore } from '../state/game-store';

const CODE_LENGTH = 4;

/**
 * Normalises typed codes to the canonical alphabet `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`.
 *
 * Neither `0`, `1` nor `I` occurs in that alphabet, so typing them is always a mistake and they are
 * dropped. `O` *is* valid and is kept — mapping it to `0` (the previous behaviour) silently turned
 * every valid code containing `O` into an invalid one.
 */
export function normaliseCode(raw: string): string {
  return (
    raw
      .toUpperCase()
      // `I` sits inside the A–Z range but not in the alphabet, so it is excluded explicitly.
      .replace(/[^A-HJ-Z2-9]/g, '')
      .slice(0, CODE_LENGTH)
  );
}

const AVATARS = ['🦊', '🐼', '🦁', '🐸', '🐙', '🦄', '🐝', '🦉'];

export function PlayPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const session = useSession();
  // A page load with a stored seat must resume it — otherwise a refresh drops the player back to
  // the join form even though their seat is still alive on the server.
  useResumeOnMount();
  const connection = useGameStore((s) => s.connection);
  const snapshot = useGameStore((s) => s.snapshot);
  const terminal = useGameStore((s) => s.terminal);
  const resyncing = useGameStore((s) => s.resyncing);
  const retryInMs = useGameStore((s) => s.retryInMs);

  const [code, setCode] = useState(() =>
    normaliseCode(params.get('code') ?? session.session?.roomCode ?? ''),
  );
  const [name, setName] = useState(() => loadName());
  const [avatar, setAvatar] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const wantPin = params.get('role') === 'facilitator';

  // Prefill from the URL so a scanned QR lands on a ready-to-tap screen.
  useEffect(() => {
    const fromQuery = params.get('code');
    if (fromQuery) setCode(normaliseCode(fromQuery));
  }, [params]);

  const seated = session.session !== null && snapshot?.self != null;
  const selfPlayer = useMemo(() => {
    const self = snapshot?.self;
    if (!snapshot || !self) return null;
    return snapshot.room.players.find((p) => p.id === self.playerId) ?? null;
  }, [snapshot]);

  async function handleJoin() {
    setError(null);
    setBusy(true);
    try {
      saveName(name.trim());
      await session.joinRoom({
        code,
        name: name.trim(),
        ...(wantPin && pin ? { role: 'facilitator' as const, facilitatorPin: pin } : {}),
      });
    } catch (err) {
      setError(errorKey(toAckFailure(err).code));
    } finally {
      setBusy(false);
    }
  }

  const canJoin = code.length === CODE_LENGTH && name.trim().length >= 1 && !busy;

  /* ---------- terminal screens ---------- */

  /*
   * The host ended the room.
   *
   * This has to be distinct from a dropped connection: the seat is gone for good, so falling back to
   * the join form would look like a network blip and invite the player to retype a code that no longer
   * exists. The same code also arrives when a player is removed, so the copy names the situation.
   */
  if (terminal?.code === 'ROOM_NOT_FOUND' && snapshot === null) {
    return (
      <ControllerShell>
        <EmptyState
          title={t('play.roomClosed')}
          description={t('play.roomEndedHint')}
          icon={<span className="text-4xl">🎬</span>}
          action={
            <Button
              variant="secondary"
              onClick={() => {
                useGameStore.getState().reset();
                useGameStore.getState().setTerminal(null);
              }}
            >
              {t('common.back')}
            </Button>
          }
        />
      </ControllerShell>
    );
  }

  if (terminal?.code === 'KICKED' || terminal?.code === 'BANNED') {
    return (
      <ControllerShell>
        <EmptyState
          title={t(terminal.code === 'BANNED' ? 'errors.banned' : 'errors.kicked')}
          description={t('play.kickedHint')}
          icon={<span className="text-4xl">👋</span>}
          action={
            <Button
              variant="secondary"
              onClick={() => {
                useGameStore.getState().reset();
                useGameStore.getState().setTerminal(null);
              }}
            >
              {t('common.back')}
            </Button>
          }
        />
      </ControllerShell>
    );
  }

  /* ---------- seated: controller ---------- */

  if (seated) {
    const players = snapshot.room.players;
    const game = snapshot.game;
    const standings = snapshot.room.gameResultsSummary;

    return (
      <ControllerShell
        safeArea
        header={
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="font-mono text-h2 text-brand-ink">{snapshot.room.code}</span>
              <Badge tone={snapshot.room.status === 'in_game' ? 'success' : 'neutral'} size="sm">
                {t(`status.${snapshot.room.status}`)}
              </Badge>
            </div>
            <div className="flex items-center gap-2">
              {selfPlayer ? <Avatar name={selfPlayer.name} size="sm" /> : null}
              <span className="max-w-[7rem] truncate text-label font-semibold">
                {snapshot.self?.name ?? name}
              </span>
            </div>
          </div>
        }
        actions={
          <Button variant="ghost" fullWidth onClick={() => void session.leaveRoom()}>
            {t('play.leaveRoom')}
          </Button>
        }
      >
        <div className="flex flex-col gap-4">
          <ConnectionBanner
            state={
              connection === 'connected'
                ? 'connected'
                : connection === 'offline'
                  ? 'offline'
                  : 'reconnecting'
            }
            retryInSeconds={retryInMs === null ? undefined : retryInMs / 1000}
          />

          {resyncing ? (
            <Card padding="sm" className="flex items-center gap-2">
              <Spinner label={t('common.loading')} />
              <span className="text-label text-text-muted">{t('connection.syncing')}</span>
            </Card>
          ) : null}

          {snapshot.room.status === 'lobby' && <Tables />}
          {snapshot.room.status === 'lobby' ? (
            <WaitingScreen title={t('lobby.title')} description={t('lobby.waitingForHost')}>
              <Badge tone="brand">{t('lobby.players', { count: players.length })}</Badge>
            </WaitingScreen>
          ) : null}

          {snapshot.room.status === 'between_games' || snapshot.room.status === 'ended' ? (
            <section className="flex flex-col gap-3">
              <h2 className="text-h2 font-bold">
                {snapshot.room.status === 'ended' ? t('game.finalResults') : t('game.leaderboard')}
              </h2>
              <Leaderboard
                entries={standings.flatMap((summary, i) =>
                  summary.top.slice(0, 10).map((p, idx) => ({
                    id: `${String(i)}-${p.playerId}`,
                    name: p.name,
                    score: p.score,
                    rank: idx + 1,
                    isSelf: p.playerId === snapshot.self?.playerId,
                  })),
                )}
                emptyLabel={t('game.noScoresYet')}
              />
            </section>
          ) : null}

          {game ? <GameController gameId={game.gameId} /> : null}

          <PlayerCountChip count={players.length} />
        </div>
      </ControllerShell>
    );
  }

  /* ---------- join screen ---------- */

  return (
    <ControllerShell>
      <div className="flex flex-col gap-4 py-2">
        <ConnectionBanner
          state={
            connection === 'connected'
              ? 'connected'
              : connection === 'offline'
                ? 'offline'
                : 'reconnecting'
          }
        />

        <header className="flex flex-col gap-1">
          <h1 className="text-h1 font-extrabold tracking-tight">{t('join.title')}</h1>
          <p className="text-body text-text-muted">{t('app.tagline')}</p>
        </header>

        <Card padding="md" className="flex flex-col gap-4">
          <Input
            label={t('join.codeLabel')}
            hint={t('join.codeHint')}
            value={code}
            onChange={(e) => {
              setCode(normaliseCode(e.target.value));
            }}
            autoComplete="off"
            autoCapitalize="characters"
            inputMode="text"
            maxLength={CODE_LENGTH}
            className="text-center font-mono text-code tracking-[0.3em]"
            size="lg"
            placeholder="ABCD"
          />

          <Input
            label={t('join.nameLabel')}
            placeholder={t('join.namePlaceholder')}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
            autoComplete="nickname"
            maxLength={24}
            size="lg"
            error={error ? t(error) : null}
          />

          <fieldset className="flex flex-col gap-2">
            <legend className="text-label font-semibold">{t('join.avatarLabel')}</legend>
            <div className="flex flex-wrap gap-2">
              {AVATARS.map((glyph) => (
                <button
                  key={glyph}
                  type="button"
                  aria-label={t('join.avatarOption', { avatar: glyph })}
                  aria-pressed={avatar === glyph}
                  onClick={() => {
                    setAvatar(avatar === glyph ? null : glyph);
                  }}
                  className={cn(
                    'grid size-11 place-items-center rounded-full border-2 text-xl transition-colors duration-fast',
                    avatar === glyph ? 'border-brand bg-brand-soft' : 'border-border bg-surface',
                  )}
                >
                  {glyph}
                </button>
              ))}
            </div>
          </fieldset>

          {wantPin ? (
            <Input
              label={t('join.facilitatorPin')}
              hint={t('join.facilitatorPinHint')}
              value={pin}
              onChange={(e) => {
                setPin(e.target.value.replace(/\D/g, '').slice(0, 4));
              }}
              inputMode="numeric"
              maxLength={4}
              className="text-center font-mono tracking-[0.3em]"
            />
          ) : null}
        </Card>
      </div>

      <div className="sticky bottom-0 -mx-4 mt-3 border-t border-border bg-surface/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
        <Button
          size="lg"
          fullWidth
          disabled={!canJoin}
          loading={busy}
          onClick={() => void handleJoin()}
        >
          {busy ? t('join.joining') : t('join.button')}
        </Button>
        {name.trim().length > 0 ? (
          <p className="mt-2 flex items-center justify-center gap-1.5 text-label text-text-muted">
            <Avatar name={name} size="sm" />
            {t('join.youWillAppearAs', { name: name.trim(), initials: initialsOf(name) })}
          </p>
        ) : null}
      </div>
    </ControllerShell>
  );
}

function PlayerCountChip({ count }: { count: number }) {
  const { t } = useTranslation();
  return <p className="text-center text-label text-text-muted">{t('lobby.players', { count })}</p>;
}
