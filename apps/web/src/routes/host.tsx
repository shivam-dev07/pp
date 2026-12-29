import { GAME_IDS } from '@party/protocol/runtime';
import {
  Badge,
  Button,
  Card,
  ConnectionBanner,
  EmptyState,
  HostStage,
  Input,
  Leaderboard,
  Modal,
  QRCard,
  ScoreboardPanel,
  Spinner,
  cn,
} from '@party/ui';
import { QRCodeSVG } from 'qrcode.react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { arcadeGames } from '../components/arcade-catalogue';
import { ColleagueSubmissions } from '../components/colleague-submissions';
import { DegradationNotice } from '../components/degradation-notice';
import { GameStage } from '../components/game-stage';
import { PlayerList } from '../components/player-list';
import { Tables, openTable, tableNames } from '../components/tables';
import { HostLoginScreen } from '../host/host-login';
import { useHostAuth } from '../host/use-host-auth';
import { errorKey } from '../net/error-messages';
import { loadName } from '../net/session';
import { useResumeOnMount, useSession } from '../net/session-provider';
import { toAckFailure } from '../net/socket-service';
import { cumulativeStandings, useGameStore, type Snapshot } from '../state/game-store';

/**
 * Games with a server module behind them. P6–P8 grow this set as each module lands; keeping it here
 * means a game cannot be offered in the picker before it can actually be played.
 */
const PLAYABLE: ReadonlySet<string> = new Set([
  'trivia',
  'bluff',
  'survey',
  'draw',
  'colleague',
  'festive',
]);

/** Join URL for the QR. Uses the current origin so a venue deployment works unconfigured. */
export function joinUrl(roomCode: string): string {
  const origin = typeof window === 'undefined' ? 'https://party.local' : window.location.origin;
  return `${origin}/play?code=${roomCode}`;
}

export function HostPage() {
  const { user, signIn, signOut } = useHostAuth();

  // Nothing in the console - not even the create form - renders before sign-in. A host who reloads
  // keeps their session for the tab and goes straight through.
  if (!user) return <HostLoginScreen onSignedIn={signIn} />;

  return <HostConsole hostUser={user} onSignOut={signOut} />;
}

function HostConsole({ hostUser, onSignOut }: { hostUser: string; onSignOut: () => void }) {
  const { t } = useTranslation();
  const session = useSession();
  // Refresh on the host keeps the host seat (and the facilitator PIN) alive.
  useResumeOnMount();
  const snapshot = useGameStore((s) => s.snapshot);
  const connection = useGameStore((s) => s.connection);
  const retryInMs = useGameStore((s) => s.retryInMs);
  const resyncing = useGameStore((s) => s.resyncing);

  const [name, setName] = useState(() => loadName() || 'Host');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);

  async function handleCreate() {
    setError(null);
    setBusy(true);
    try {
      await session.createRoom({ name: name.trim() || 'Host' });
    } catch (err) {
      setError(errorKey(toAckFailure(err).code));
    } finally {
      setBusy(false);
    }
  }

  /*
   * An ended room returns the host to the create screen.
   *
   * The server sets `room.status` to 'ended' and broadcasts it, but this page only ever left the room
   * view when `snapshot` was null - which nothing did on an end - so the host kept seeing the dead
   * room, its code and an End room button that no longer did anything. Players already rendered a
   * final-results screen from the same field; the host had no equivalent. Treating 'ended' as "no
   * room" is the behaviour the button has always promised.
   */
  const roomEnded = snapshot?.room.status === 'ended';

  if (!snapshot || snapshot.self?.role !== 'host' || roomEnded) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6">
        <ConnectionBanner
          state={
            connection === 'connected'
              ? 'connected'
              : connection === 'offline'
                ? 'offline'
                : 'reconnecting'
          }
        />
        <DegradationNotice />
        <Card title={t('host.createTitle')} description={t('app.tagline')} padding="lg">
          <div className="flex flex-col gap-4">
            <Input
              label={t('host.yourName')}
              hint={t('host.yourNameHint')}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
              }}
              maxLength={40}
              size="lg"
              error={error ? t(error) : null}
            />
            <Button size="lg" fullWidth loading={busy} onClick={() => void handleCreate()}>
              {busy ? t('host.creating') : t('host.startButton')}
            </Button>
            {connection !== 'connected' ? (
              <p className="flex items-center gap-2 text-label text-text-muted">
                <Spinner label={t('common.loading')} />
                {t('connection.reconnecting')}
              </p>
            ) : null}
          </div>
        </Card>
        <p className="text-center text-label text-text-muted">
          Signed in as <span className="font-semibold text-text">{hostUser}</span> ·{' '}
          <button type="button" className="text-brand underline" onClick={onSignOut}>
            Sign out
          </button>
        </p>
      </main>
    );
  }

  return (
    <HostLobby
      snapshot={snapshot}
      retryInMs={retryInMs}
      resyncing={resyncing}
      connection={connection}
      onEndRoom={() => {
        setConfirmEnd(true);
      }}
      onBackToLobby={() => {
        void session.sendFacilitator({ cmd: 'closeGame' }).catch(() => undefined);
      }}
      confirmEnd={confirmEnd}
      onDismissEnd={() => {
        setConfirmEnd(false);
      }}
    />
  );
}

type HostLobbyProps = {
  snapshot: Snapshot;
  connection: string;
  retryInMs: number | null;
  resyncing: boolean;
  onEndRoom: () => void;
  /** Clears the finished game and returns the room to its lobby. */
  onBackToLobby: () => void;
  confirmEnd: boolean;
  onDismissEnd: () => void;
};

function HostLobby({
  snapshot,
  connection,
  retryInMs,
  resyncing,
  onEndRoom,
  onBackToLobby,
  confirmEnd,
  onDismissEnd,
}: HostLobbyProps) {
  const { t } = useTranslation();
  const session = useSession();
  // Read the game straight from the store: it changes on every tick, so a prop would re-render the
  // whole lobby tree on each timer update.
  const game = useGameStore((s) => s.snapshot?.game ?? null);
  const room = snapshot.room;
  const players = room.players;
  const standings = useMemo(
    () => cumulativeStandings(room.gameResultsSummary),
    [room.gameResultsSummary],
  );

  // An active game takes over the whole stage: the lobby chrome is not useful mid-question (P4).
  if (game) {
    return (
      <HostStage>
        <ConnectionBanner
          state={
            connection === 'connected'
              ? 'connected'
              : connection === 'offline'
                ? 'offline'
                : 'reconnecting'
          }
        />
        <GameStage gameId={game.gameId} />
        {/* Every game needed this and only Trivia had it: the stage replaces the lobby while a game is
            active, so a finished game left the host with no route back to the game queue. Keeping the
            control here means a new game cannot ship without one. */}
        <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
          <Button variant="ghost" size="md" data-testid="back-to-lobby" onClick={onBackToLobby}>
            Back to the lobby
          </Button>
          {/* Mid-game is exactly when a room needs ending: the projector is showing the wrong game, or
              the party is over and the room must not stay joinable. The lobby had End room and the game
              stage did not, so the only way out mid-question was to end whichever was running first. */}
          <Button variant="danger" size="md" onClick={onEndRoom}>
            {t('host.endRoom')}
          </Button>
        </div>
        <EndRoomDialog open={confirmEnd} onDismiss={onDismissEnd} playerCount={players.length} />
      </HostStage>
    );
  }

  return (
    <HostStage
      footer={
        /*
         * On a phone this used to wrap into a 319px column that pushed the join card to roughly
         * y=1000 on an 844px screen - the QR, the single thing a host has to show the room, was
         * below the fold and looked like it was colliding with whatever happened to be under it.
         *
         * Two changes fix it: the join card leads on every width, and the badge/PIN block - which is
         * secondary at setup time - sits beside it on wide screens and below it, compact, on narrow
         * ones. `items-stretch` on mobile stops the two blocks from being centre-aligned into each
         * other's space.
         *
         * From `lg` up the join card is the main event: it is centred, the QR is far larger (see
         * `.qr-code` in tokens.css), and the badge/PIN sit in a right-hand column rather than being
         * pushed against it. That is the screen people walk up to with a phone.
         */
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between sm:gap-4 lg:grid lg:grid-cols-[1fr_auto_1fr] lg:items-center lg:gap-8">
          {/* Left column is empty on desktop so the card is optically centred, not just flex-centred. */}
          <div aria-hidden className="hidden lg:block" />
          <QRCard
            roomCode={room.code}
            joinUrl={joinUrl(room.code)}
            label={t('host.scanToJoin')}
            className="order-first w-full sm:w-auto lg:order-none lg:w-auto"
            qr={
              <QRCodeSVG
                value={joinUrl(room.code)}
                size={104}
                className="qr-code"
                aria-label={t('host.scanToJoin')}
              />
            }
          />
          <div className="flex flex-row items-center justify-between gap-3 sm:flex-col sm:items-end sm:gap-2 lg:justify-self-end">
            <Badge tone={room.settings.locked ? 'warning' : 'success'}>
              {room.settings.locked
                ? t('host.locked')
                : t('lobby.players', { count: players.length })}
            </Badge>
            <p className="text-label text-text-muted">
              {t('host.pinLabel')}:{' '}
              <span className="font-mono text-body font-bold text-text">
                {room.settings.facilitatorPin ?? '••••'}
              </span>
            </p>
          </div>
        </div>
      }
    >
      <ConnectionBanner
        state={
          connection === 'connected'
            ? 'connected'
            : connection === 'offline'
              ? 'offline'
              : 'reconnecting'
        }
        retryInSeconds={retryInMs === null ? undefined : retryInMs / 1000}
        className="mb-4"
      />
      {resyncing ? (
        <p className="mb-3 flex items-center gap-2 text-label text-text-muted">
          <Spinner label={t('common.loading')} /> {t('connection.syncing')}
        </p>
      ) : null}

      <div className="grid min-h-0 flex-1 gap-6 lg:grid-cols-[1.6fr_1fr]">
        <section className="flex min-h-0 flex-col gap-4">
          <header>
            <p className="text-label font-semibold tracking-widest text-text-muted uppercase">
              {t('host.roomCodeLabel')}
            </p>
            <h1
              data-testid="room-code"
              className="font-mono text-display leading-none font-extrabold tracking-[0.12em] text-brand-ink"
            >
              {room.code}
            </h1>
          </header>

          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant={room.settings.locked ? 'outline' : 'secondary'}
              onClick={() => {
                void session.intent('room.lock', { locked: !room.settings.locked });
              }}
            >
              {room.settings.locked ? t('host.unlockRoom') : t('host.lockRoom')}
            </Button>
            <Button variant="danger" onClick={onEndRoom}>
              {t('host.endRoom')}
            </Button>
          </div>

          <div className="min-h-0 flex-1">
            <h2 className="mb-2 text-h2 font-bold">
              {t('host.playersTitle')}{' '}
              <span className="font-mono text-body text-text-muted">{players.length}</span>
            </h2>
            {players.length === 0 ? (
              <EmptyState title={t('host.noPlayersYet')} description={t('host.noPlayersHint')} />
            ) : (
              <div className="max-h-[46vh] overflow-y-auto pr-1">
                <PlayerList players={players} selfId={snapshot.self?.playerId ?? null} />
              </div>
            )}
          </div>
        </section>

        {/*
         * From `lg` up the stage is exactly one viewport tall (see HostStage), so this column must be
         * able to shrink instead of pushing the footer off screen. `overflow-y-auto` makes the panels
         * scroll inside their own column on a short laptop screen - a 768px-tall window with a
         * submissions link and a 10-row leaderboard does not fit, and content hidden behind a fixed
         * footer is content the host cannot reach.
         */}
        <div className="flex min-h-0 flex-col gap-4 max-lg:overflow-visible lg:overflow-y-auto">
          <GameQueuePanel queue={room.gameQueue} currentIndex={room.currentGameIndex} />
          {room.status === 'lobby' && <Tables host />}
          <ColleagueSubmissions
            roomCode={room.code}
            sessionToken={session.session?.sessionToken ?? ''}
          />
          <ScoreboardPanel title={t('host.cumulative')} className="min-h-0 flex-1">
            <Leaderboard
              entries={standings.slice(0, 10).map((row) => ({
                id: row.playerId,
                name: row.name,
                score: row.score,
                rank: row.rank,
                isSelf: row.playerId === snapshot.self?.playerId,
              }))}
              emptyLabel={t('game.noScoresYet')}
            />
          </ScoreboardPanel>
        </div>
      </div>

      <EndRoomDialog open={confirmEnd} onDismiss={onDismissEnd} playerCount={players.length} />
    </HostStage>
  );
}

/**
 * The End room confirmation.
 *
 * Extracted so the game stage can offer it too. It used to live inside `HostLobby`, and the game
 * stage returns before that component renders - so the dialog that "End room" opens did not exist
 * mid-game. The button opened nothing, and the only way out of a running game was to end the game
 * first, then the room.
 */
function EndRoomDialog({
  open,
  onDismiss,
  playerCount,
}: {
  open: boolean;
  onDismiss: () => void;
  playerCount: number;
}) {
  const { t } = useTranslation();
  const session = useSession();
  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!next) onDismiss();
      }}
      title={t('host.endRoom')}
      description={t('host.endRoomConfirm')}
      footer={
        <>
          <Button variant="ghost" onClick={onDismiss}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              void session.intent('game.facilitator', { command: { cmd: 'endRoom' } });
              onDismiss();
            }}
          >
            {t('host.endRoom')}
          </Button>
        </>
      }
    >
      <p className="text-body text-text-muted">{t('host.endRoomBody', { count: playerCount })}</p>
    </Modal>
  );
}

/**
 * Game queue picker. The host composes a queue; the server keeps `gameQueue` authoritative and
 * `currentGameIndex` drives which game is live.
 */
function GameQueuePanel({ queue, currentIndex }: { queue: string[]; currentIndex: number }) {
  const { t } = useTranslation();
  const session = useSession();
  const [open, setOpen] = useState(false);
  const [gameError, setGameError] = useState<string | null>(null);

  return (
    <Card
      title={t('host.gameQueue')}
      padding="md"
      footer={
        <div className="flex items-center justify-between gap-2">
          <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
            {t('host.addGame')}
          </Button>
          <Button
            size="sm"
            onClick={() => {
              void session.intent('game.facilitator', { command: { cmd: 'start' } });
            }}
            disabled={queue.length === 0}
          >
            {t('host.startGame')}
          </Button>
        </div>
      }
    >
      {queue.length === 0 ? (
        <p className="text-body text-text-muted">{t('host.queueEmpty')}</p>
      ) : (
        <ol className="flex flex-col gap-1.5">
          {queue.map((gameId, index) => (
            <li
              key={`${gameId}-${String(index)}`}
              className={cn(
                'flex items-center justify-between rounded-md border px-3 py-2 text-label',
                index === currentIndex
                  ? 'border-brand bg-brand-soft font-semibold text-brand-ink'
                  : 'border-border',
              )}
            >
              <span>{t(`games.${gameId}`)}</span>
              {index === currentIndex ? (
                <Badge tone="brand" size="sm">
                  {t('status.in_game')}
                </Badge>
              ) : null}
            </li>
          ))}
        </ol>
      )}

      {gameError ? (
        <p role="alert" className="text-body font-semibold text-danger">
          {/* `gameError` is either an i18n key or a sentence from the server. Only keys are
              translated; passing a sentence through `t()` happens to return it unchanged, but that is
              i18next behaviour rather than our intent, so the test for it is explicit. */}
          {gameError.startsWith('errors.') ? t(gameError) : gameError}
        </p>
      ) : null}

      <Modal open={open} onOpenChange={setOpen} title={t('host.addGame')}>
        <ul className="flex flex-col gap-2">
          {GAME_IDS.map((gameId) => (
            <li key={gameId}>
              <Button
                variant="secondary"
                fullWidth
                disabled={!PLAYABLE.has(gameId)}
                onClick={() => {
                  // Only games with a module behind them are startable; P6–P8 add the rest as their
                  // modules land, and this set is the single place that gate lives.
                  if (!PLAYABLE.has(gameId)) return;
                  setGameError(null);
                  setOpen(false);
                  // This starts the chosen game. It reads as "add to the queue" - and the card it lives
                  // in is titled Game queue - but the server has no queue mutation yet: `room.gameQueue`
                  // exists and is broadcast, and nothing ever writes to it, so the Start button beside
                  // this one had nothing to start. Starting immediately is the behaviour that actually
                  // works, and the button now says so rather than promising a queue.
                  void session.startGame(gameId).then((result) => {
                    // Prefer the server's own explanation: for a game that needs setup first it names
                    // the missing step ("No approved submissions yet..."), where the generic copy
                    // leaves the host guessing.
                    if (!result.ok) setGameError(result.message ?? errorKey(result.code));
                  });
                }}
              >
                {t(`games.${gameId}`)}
              </Button>
            </li>
          ))}
          {tableNames.map((name, index) => (
            <li key={name}>
              <Button
                variant="secondary"
                fullWidth
                onClick={() => {
                  setGameError(null);
                  setOpen(false);
                  void openTable(index).catch((error: unknown) => {
                    setGameError(error instanceof Error ? error.message : 'Could not open game');
                  });
                }}
              >
                {name}
              </Button>
            </li>
          ))}
          <li>
            <details>
              <summary className="cursor-pointer py-3 font-bold">Pocket Arcade</summary>
              <div className="flex max-h-64 flex-col gap-2 overflow-y-auto">
                {arcadeGames.map(({ name }, index) => (
                  <Button
                    key={name}
                    variant="secondary"
                    fullWidth
                    onClick={() => {
                      setGameError(null);
                      setOpen(false);
                      void openTable(tableNames.length + index).catch((error: unknown) => {
                        setGameError(error instanceof Error ? error.message : 'Could not open game');
                      });
                    }}
                  >
                    {name}
                  </Button>
                ))}
              </div>
            </details>
          </li>
        </ul>
      </Modal>
    </Card>
  );
}
