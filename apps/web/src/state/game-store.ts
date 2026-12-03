import {
  applyPatches,
  type GameSummary,
  type RoomStatus,
  type StateDeltaMessage,
  type StateSnapshotMessage,
} from '@party/protocol/runtime';
import { create } from 'zustand';

import type { ConnectionStatus } from '../net/socket-service';

/**
 * Client mirror of the authoritative room state.
 *
 * The store keeps the **wire shape** (`StateSnapshotMessage`) and applies deltas to it directly:
 * the server diffs that same shape, so there is no translation layer to get out of sync. Derived,
 * convenient accessors are exposed as plain functions below.
 */

export type Player = StateSnapshotMessage['room']['players'][number];
export type Self = StateSnapshotMessage['self'];
/** The snapshot message itself: `{ room, self, game, serverTs }`. */
export type Snapshot = StateSnapshotMessage;

export type WireRoom = Snapshot['room'];

type Store = {
  connection: ConnectionStatus;
  retryInMs: number | null;
  rttMs: number;
  /** The last snapshot, continuously patched with deltas. */
  snapshot: Snapshot | null;
  /** Set when the client detected a version gap and asked for a fresh snapshot. */
  resyncing: boolean;
  /** Fatal error that ends this session (kicked, banned, expired). */
  terminal: { code: string; message: string } | null;
  /** Non-fatal, dismissible error. */
  notice: { code: string; message: string } | null;

  setConnection: (status: ConnectionStatus, retryInMs: number | null) => void;
  setRtt: (rttMs: number) => void;
  applySnapshot: (snapshot: Snapshot) => void;
  /** Returns false when a version gap means the delta was dropped. */
  applyDelta: (delta: StateDeltaMessage) => boolean;
  setResyncing: (resyncing: boolean) => void;
  setTerminal: (terminal: { code: string; message: string } | null) => void;
  setNotice: (notice: { code: string; message: string } | null) => void;
  reset: () => void;
};

const INITIAL = {
  connection: 'idle' as ConnectionStatus,
  retryInMs: null as number | null,
  rttMs: 0,
  snapshot: null,
  resyncing: false,
  terminal: null,
  notice: null,
};

export const useGameStore = create<Store>((set, get) => ({
  ...INITIAL,

  setConnection: (connection, retryInMs) => {
    set({ connection, retryInMs });
  },

  setRtt: (rttMs) => {
    set({ rttMs });
  },

  applySnapshot: (snapshot) => {
    /*
     * A terminated seat ignores room data entirely.
     *
     * The server sends `server.notice` and the ended snapshot as two separate frames, in that order
     * but close together. The notice clears the session and sets `terminal`; the snapshot that follows
     * then repopulated the store and the player fell back to the join form - looking like a dropped
     * connection when in fact the room was over. Once the seat is terminal there is no room left to
     * describe, so late frames must not resurrect one.
     */
    if (get().terminal !== null) return;
    // Never regress to an older snapshot (a late response to an earlier requestSnapshot).
    const current = get().snapshot;
    if (
      current?.room.code === snapshot.room.code &&
      snapshot.room.stateVersion < current.room.stateVersion
    ) {
      return;
    }
    set({ snapshot, resyncing: false });
  },

  applyDelta: (delta) => {
    // Same rule as `applySnapshot`: a terminated seat has no room to patch. A delta arriving just
    // after the end notice would otherwise recreate the snapshot from nothing.
    if (get().terminal !== null) return false;
    const current = get().snapshot;
    if (!current) return false;
    if (current.room.stateVersion !== delta.fromVersion) {
      // Out of order or missed a frame: stop applying and ask for a full snapshot.
      if (!get().resyncing) set({ resyncing: true });
      return false;
    }
    // Patches address `room.<field>` (server-produced diff of this exact shape).
    const patched = applyPatches(
      current as unknown as Record<string, unknown>,
      delta.patches,
    ) as unknown as Snapshot;
    set({
      snapshot: { ...patched, room: { ...patched.room, stateVersion: delta.toVersion } },
    });
    return true;
  },

  setResyncing: (resyncing) => {
    set({ resyncing });
  },
  setTerminal: (terminal) => {
    set({ terminal });
  },
  setNotice: (notice) => {
    set({ notice });
  },
  reset: () => {
    // Clears the room *data*, but not the transport's own state.
    //
    // `INITIAL.connection` is 'idle', which is right for a cold start and wrong for a reset: the
    // socket is already open and `connect` will not fire again to put it back, so a reset parked the
    // UI on "Reconnecting…" over a perfectly live connection. That was introduced by clearing the
    // store when creating a room - the fix for the stale leaderboard - and it made every new room look
    // like it had lost the server.
    const { connection, rttMs } = get();
    set({ ...INITIAL, connection, rttMs });
  },
}));

/* ---------- derived selectors ---------- */

export function selectRoom(snapshot: Snapshot | null): WireRoom | null {
  return snapshot?.room ?? null;
}

/** The active player's own row, matched by id (stable across renames). */
export function selectSelfPlayer(snapshot: Snapshot | null): Player | null {
  const self = snapshot?.self;
  if (!snapshot || !self) return null;
  return snapshot.room.players.find((p) => p.id === self.playerId) ?? null;
}

export function isRoomLocked(snapshot: Snapshot | null): boolean {
  return snapshot?.room.settings.locked ?? false;
}

/** Host and facilitator both get the authoritative controls. */
export function canFacilitate(snapshot: Snapshot | null): boolean {
  const role = snapshot?.self?.role;
  return role === 'host' || role === 'facilitator';
}

export function isHost(snapshot: Snapshot | null): boolean {
  return snapshot?.self?.role === 'host';
}

export type CumulativeRow = {
  playerId: string;
  name: string;
  score: number;
  rank: number;
  delta?: number;
};

/**
 * Cumulative scoreboard across finished games: sum of each player's best-known score per game.
 * Ranks share numbers on ties (competition ranking).
 */
export function cumulativeStandings(summaries: GameSummary[]): CumulativeRow[] {
  const totals = new Map<string, { name: string; score: number }>();
  for (const summary of summaries) {
    for (const entry of summary.top) {
      const prev = totals.get(entry.playerId);
      totals.set(entry.playerId, {
        name: entry.name,
        score: (prev?.score ?? 0) + entry.score,
      });
    }
  }
  const rows = [...totals.entries()]
    .map(([playerId, v]) => ({ playerId, name: v.name, score: v.score }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  let rank = 0;
  let lastScore = Number.NaN;
  return rows.map((row, index) => {
    if (row.score !== lastScore) {
      rank = index + 1;
      lastScore = row.score;
    }
    return { ...row, rank };
  });
}

export type { RoomStatus };
