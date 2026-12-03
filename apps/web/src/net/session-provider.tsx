import type { ClientMessageTypeSchema, FacilitatorCommand, GameId } from '@party/protocol';
import {
  ErrorCode,
  type ClientMessageType,
  type StateDeltaMessage,
  type StateSnapshotMessage,
} from '@party/protocol/runtime';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { clearSession, loadSession, saveSession, type StoredSession } from '../net/session.js';
import {
  SocketService,
  resolveApiBase,
  toAckFailure,
  type AckResult,
} from '../net/socket-service.js';
import { useGameStore } from '../state/game-store.js';

/**
 * Session provider: owns the single `SocketService`, mirrors its state into the Zustand store, and
 * exposes the lobby actions used by `/host` and `/play`.
 *
 * Reconnect behaviour lives here on purpose: after every successful (re)connect the provider tries
 * to resume the stored seat with its session token. If the server says the seat is gone or revoked,
 * the session is cleared and the UI shows the kicked/expired screen instead of silently dropping
 * the player into a fresh spectator session.
 */

export type SessionApi = {
  socket: SocketService;
  /** Sends an intent, resolving on server ack. */
  intent: <K extends ClientMessageType>(
    type: K,
    payload: ClientMessageTypeSchema[K],
  ) => Promise<AckResult>;
  createRoom: (input: {
    name: string;
    tenantSlug?: string;
    maxPlayers?: number;
    teamMode?: boolean;
  }) => Promise<void>;
  joinRoom: (input: {
    code: string;
    name: string;
    sessionToken?: string;
    role?: 'player' | 'facilitator';
    facilitatorPin?: string;
  }) => Promise<void>;
  leaveRoom: () => Promise<void>;
  /** Sends a gameplay intent; the game module validates it server-side (P4). */
  sendGameIntent: (
    gameId: GameId,
    gameIntent: { type: string } & Record<string, unknown>,
  ) => Promise<AckResult>;
  /** Starts a game via HTTP; only the host seat may do this (P4). */
  startGame: (
    gameId: GameId,
    config?: Record<string, unknown>,
  ) => Promise<{ ok: true } | { ok: false; code: string; message?: string }>;
  /** Sends a facilitator command; rejected unless this seat is the host/facilitator. */
  sendFacilitator: (command: FacilitatorCommand, gameId?: GameId) => Promise<AckResult>;
  /**
   * Subscribes to drawing ops (P7).
   *
   * Strokes travel on their own event rather than as state deltas (D-058), so they need their own
   * subscription. Returns an unsubscribe function; the caller owns cleanup.
   */
  onStroke: (handler: (op: unknown) => void) => () => void;
  session: StoredSession | null;
  /** True while a resume-in-progress reconnect is happening. */
  resuming: boolean;
};

const SessionContext = createContext<SessionApi | null>(null);

/**
 * Errors that mean "this seat is over" rather than "try again".
 *
 * `ROOM_NOT_FOUND` belongs here: the server broadcasts it when the host ends the room, and from the
 * client's side that is terminal - there is nothing left to rejoin. Without it the host pressed End
 * room, the room was destroyed, and the host screen kept rendering the dead room, complete with its
 * code and an End room button that now did nothing.
 */
const TERMINAL_CODES = new Set<string>([
  ErrorCode.KICKED,
  ErrorCode.BANNED,
  ErrorCode.SESSION_EXPIRED,
  ErrorCode.ROOM_NOT_FOUND,
]);

export function SessionProvider({ children }: { children: ReactNode }) {
  const socket = useMemo(() => new SocketService(), []);
  const [session, setSession] = useState<StoredSession | null>(() => loadSession());
  const [resuming, setResuming] = useState(false);
  const store = useGameStore;
  // Latest session for callbacks that must not re-subscribe.
  const sessionRef = useRef<StoredSession | null>(session);
  sessionRef.current = session;
  const wasConnected = useRef(false);

  const resumeSeat = useCallback(
    async (stored: StoredSession) => {
      setResuming(true);
      try {
        await socket.intent('room.join', {
          code: stored.roomCode,
          name: stored.name,
          sessionToken: stored.sessionToken,
          role: stored.role === 'facilitator' ? 'facilitator' : undefined,
        });
      } catch (err) {
        const failure = toAckFailure(err);
        if (TERMINAL_CODES.has(failure.code)) {
          clearSession();
          setSession(null);
          store.getState().setTerminal({ code: failure.code, message: failure.message });
        } else if (failure.code === ErrorCode.SESSION_INVALID) {
          clearSession();
          setSession(null);
        } else {
          store.getState().setNotice({ code: failure.code, message: failure.message });
        }
      } finally {
        setResuming(false);
      }
    },
    [socket, store],
  );

  useEffect(() => {
    socket.connect({
      onStatus: (status, info) => {
        store.getState().setConnection(status, info.retryInMs);
        store.getState().setRtt(socket.getRtt());
        if (status === 'connected') {
          // First connect: don't auto-resume, the route decides. Later connects: resume.
          const stored = sessionRef.current;
          if (wasConnected.current && stored) {
            void resumeSeat(stored);
          }
          wasConnected.current = true;
        }
      },
      onSnapshot: (payload) => {
        const snapshot = payload as StateSnapshotMessage;
        store.getState().applySnapshot(snapshot);
        store.getState().setRtt(socket.getRtt());
        // Adopt the token from a resumed session so the stored copy never goes stale.
        const stored = sessionRef.current;
        if (stored && snapshot.self) {
          const next: StoredSession = {
            ...stored,
            playerId: snapshot.self.playerId,
            role: snapshot.self.role,
            ...(snapshot.room.settings.facilitatorPin
              ? { facilitatorPin: snapshot.room.settings.facilitatorPin }
              : {}),
          };
          if (next.playerId !== stored.playerId || next.role !== stored.role) {
            saveSession(next);
            setSession(next);
          }
        }
      },
      onDelta: (payload) => {
        const applied = store.getState().applyDelta(payload as StateDeltaMessage);
        if (!applied) {
          const version = store.getState().snapshot?.room.stateVersion ?? 0;
          void socket.intent('state.requestSnapshot', { knownVersion: version });
        }
      },
      onError: (failure) => {
        if (TERMINAL_CODES.has(failure.code)) {
          clearSession();
          setSession(null);
          /*
           * Drop the room data too, not just the token.
           *
           * The snapshot outlived the session: the seat was cleared but `snapshot` still described a
           * room the client could no longer act on, which is how the host kept rendering an ended
           * room. The terminal screen is the only thing to show once a seat is over, so the data it
           * replaces has to go with it.
           */
          store.getState().reset();
          store.getState().setTerminal({ code: failure.code, message: failure.message });
        } else {
          store.getState().setNotice({ code: failure.code, message: failure.message });
        }
      },
      onGameEvent: () => {
        // Game modules render from the snapshot's `game` view; events are for transient effects.
      },
      onRoomRestore: (payload) => {
        const restored = payload as {
          playerId: string;
          role: StoredSession['role'];
          roomCode: string;
        };
        const stored = sessionRef.current;
        if (stored) {
          const next = { ...stored, playerId: restored.playerId, role: restored.role };
          saveSession(next);
          setSession(next);
        }
      },
    });
    return () => {
      socket.disconnect();
    };
  }, [socket, store, resumeSeat]);

  const intent = useCallback(
    <K extends ClientMessageType>(type: K, payload: ClientMessageTypeSchema[K]) =>
      socket.intent(type, payload),
    [socket],
  );

  const createRoom = useCallback<SessionApi['createRoom']>(
    async (input) => {
      // Drop the previous room's snapshot *before* asking the server for a new one.
      //
      // Without this the host kept rendering whatever was on screen until the new room's snapshot
      // arrived: the old room code, the old player list, and - the bug that was actually reported from
      // a real session - the previous game's cumulative leaderboard. The window is small but real, and
      // if `room.create` failed the stale screen stayed up indefinitely with an error under it, which
      // reads as "my new room already has someone else's scores in it".
      //
      // `leaveRoom` already did this; creating a second room without leaving did not.
      store.getState().reset();

      const ack = await socket.intent('room.create', {
        hostName: input.name,
        ...(input.tenantSlug ? { tenantSlug: input.tenantSlug } : {}),
        ...(input.maxPlayers ? { maxPlayers: input.maxPlayers } : {}),
        ...(input.teamMode === undefined ? {} : { teamMode: input.teamMode }),
      });
      const next: StoredSession = {
        roomCode: String(ack.roomCode),
        playerId: String(ack.playerId),
        sessionToken: String(ack.sessionToken),
        role: 'host',
        name: input.name,
        ...(typeof ack.facilitatorPin === 'string' ? { facilitatorPin: ack.facilitatorPin } : {}),
      };
      saveSession(next);
      setSession(next);
      store.getState().setTerminal(null);
    },
    [socket, store],
  );

  const joinRoom = useCallback<SessionApi['joinRoom']>(
    async (input) => {
      const ack = await socket.intent('room.join', {
        code: input.code.toUpperCase(),
        name: input.name,
        ...(input.sessionToken ? { sessionToken: input.sessionToken } : {}),
        ...(input.role ? { role: input.role } : {}),
        ...(input.facilitatorPin ? { facilitatorPin: input.facilitatorPin } : {}),
      });
      const next: StoredSession = {
        roomCode: String(ack.roomCode),
        playerId: String(ack.playerId),
        sessionToken: String(ack.sessionToken),
        role: input.role ?? 'player',
        name: input.name,
        ...(input.facilitatorPin ? { facilitatorPin: input.facilitatorPin } : {}),
      };
      saveSession(next);
      setSession(next);
      store.getState().setTerminal(null);
    },
    [socket, store],
  );

  const leaveRoom = useCallback(async () => {
    try {
      await socket.intent('room.leave', {});
    } finally {
      clearSession();
      setSession(null);
      store.getState().reset();
      wasConnected.current = true;
    }
  }, [socket, store]);

  /**
   * Sends a gameplay intent (P4).
   *
   * `game.intent` is the one client message whose payload is module-shaped, so it is typed as an
   * opaque record here and validated by the game module on the server � that is the authorisation
   * point, not the client.
   */
  const sendGameIntent = useCallback(
    (gameId: GameId, gameIntent: { type: string } & Record<string, unknown>) =>
      socket.intent('game.intent', { gameId, intent: gameIntent }),
    [socket],
  );

  /** Sends a facilitator command; the server rejects it unless this seat is the host/facilitator. */
  const sendFacilitator = useCallback(
    (command: FacilitatorCommand, gameId?: GameId) =>
      socket.intent('game.facilitator', gameId ? { gameId, command } : { command }),
    [socket],
  );

  /**
   * Subscribes to drawing ops.
   *
   * The socket is not exposed to components: strokes are a transport detail, and a component holding
   * the raw socket would be free to emit arbitrary events. This narrow window is the whole surface.
   */
  const onStroke = useCallback<SessionApi['onStroke']>(
    (handler) => socket.onStroke(handler),
    [socket],
  );

  /**
   * Starts a game through the HTTP endpoint (P4).
   *
   * Starting a game is a one-off, authenticated host action rather than a gameplay message, so it is
   * an HTTP call: the response status says exactly what went wrong, and it cannot be replayed by a
   * stale socket frame.
   */
  const startGame = useCallback<SessionApi['startGame']>(async (gameId, config) => {
    const stored = loadSession();
    if (!stored) return { ok: false, code: 'SESSION_INVALID' };
    const response = await fetch(`${resolveApiBase()}/api/rooms/${stored.roomCode}/games`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-session-token': stored.sessionToken,
      },
      body: JSON.stringify({ gameId, config }),
    });
    if (response.ok) return { ok: true };
    // Every failure path on this endpoint returns `{ ok: false, code, message? }`. The message is
    // written for the host - "No approved submissions yet. Collect fun facts from colleagues, then
    // approve them first." - and dropping it turned that into "Something went wrong. Please try
    // again.", which tells a facilitator standing in front of a room nothing at all.
    const body = (await response.json().catch(() => ({}))) as { code?: string; message?: string };
    return {
      ok: false,
      code: body.code ?? `HTTP_${String(response.status)}`,
      ...(typeof body.message === 'string' && body.message.length > 0
        ? { message: body.message }
        : {}),
    };
  }, []);
  const api = useMemo<SessionApi>(
    () => ({
      socket,
      intent,
      createRoom,
      joinRoom,
      leaveRoom,
      session,
      resuming,
      sendGameIntent,
      sendFacilitator,
      onStroke,
      startGame,
    }),
    [
      socket,
      intent,
      createRoom,
      joinRoom,
      leaveRoom,
      session,
      resuming,
      sendGameIntent,
      sendFacilitator,
      onStroke,
      startGame,
    ],
  );

  return <SessionContext.Provider value={api}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionApi {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside <SessionProvider>');
  return ctx;
}

/**
 * Resumes the stored seat once, as soon as the socket is connected.
 *
 * Intents queue while disconnected, but waiting for `connected` keeps the failure path honest: a
 * resume that fails because the server is unreachable is retried by the reconnect logic, not
 * mistaken for an invalid seat.
 */
export function useResumeOnMount(): void {
  const { session, socket } = useSession();
  const connection = useGameStore((s) => s.connection);
  // Tracks *which* seat was resumed, not just "have we tried": re-running for the same session after
  // a re-render is a no-op, while adopting a new session resumes it normally.
  const resumedRef = useRef<string | null>(null);

  useEffect(() => {
    if (connection !== 'connected' || !session) return;
    const key = `${session.roomCode}:${session.playerId}`;
    if (resumedRef.current === key) return;
    resumedRef.current = key;
    socket
      .intent('room.join', {
        code: session.roomCode,
        name: session.name,
        sessionToken: session.sessionToken,
        ...(session.role === 'facilitator' ? { role: 'facilitator' as const } : {}),
      })
      .catch(() => {
        // Terminal codes are routed to the kicked/expired screens by the provider's onError.
      });
  }, [session, socket, connection]);
}
