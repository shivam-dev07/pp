import { z } from 'zod';

import { roomCodeSchema, timestampSchema } from './common.js';
import { GAME_IDS, ROLES } from './constants.js';

export const gameIdSchema = z.enum(GAME_IDS);
export const roleSchema = z.enum(ROLES);

/** Room lifecycle per Section 3.2. */
export const ROOM_STATUSES = ['lobby', 'in_game', 'between_games', 'ended'] as const;
export type RoomStatus = (typeof ROOM_STATUSES)[number];
export const roomStatusSchema = z.enum(ROOM_STATUSES);

export const playerConnectionStateSchema = z.enum(['online', 'reconnecting', 'offline']);

export type PlayerSnapshot = {
  id: string;
  name: string;
  avatar: string | null;
  team: string | null;
  connected: boolean;
  isFacilitator: boolean;
  /** Monotonic seat number, used for stable ordering in lobbies. */
  seat: number;
};

export const playerSnapshotSchema = z.object({
  id: z.string(),
  name: z.string(),
  avatar: z.string().nullable(),
  team: z.string().nullable(),
  connected: z.boolean(),
  isFacilitator: z.boolean(),
  seat: z.number().int().nonnegative(),
});

export type RoomSettings = {
  maxPlayers: number;
  locked: boolean;
  facilitatorPin: string;
  teamMode: boolean;
  profanityFilter: boolean;
};

export const roomSettingsSchema = z.object({
  maxPlayers: z.number().int().min(1).max(2000),
  locked: z.boolean(),
  facilitatorPin: z.string().length(4),
  teamMode: z.boolean(),
  profanityFilter: z.boolean(),
});

export type RoomSnapshot = {
  code: string;
  status: RoomStatus;
  settings: RoomSettings;
  players: PlayerSnapshot[];
  stateVersion: number;
  createdAt: number;
  /** Multi-tenant context is optional in v1 rooms not created from an event. */
  tenantSlug: string | null;
  eventId: string | null;
  gameQueue: string[];
  currentGameIndex: number;
  /** Current in-game phase id, when `status === 'in_game'`. */
  phase: string | null;
  /** Host-adjustable cumulative leaderboard across games. */
  gameResultsSummary: GameSummary[];
};

export type GameSummary = {
  gameId: string;
  round: number;
  finishedAt: number;
  top: { playerId: string; name: string; score: number }[];
};

export const gameSummarySchema = z.object({
  gameId: z.string(),
  round: z.number().int().nonnegative(),
  finishedAt: timestampSchema,
  top: z.array(z.object({ playerId: z.string(), name: z.string(), score: z.number() })).max(10),
});

export const roomSnapshotSchema = z.object({
  code: roomCodeSchema,
  status: roomStatusSchema,
  settings: roomSettingsSchema,
  players: z.array(playerSnapshotSchema),
  stateVersion: z.number().int().nonnegative(),
  createdAt: timestampSchema,
  tenantSlug: z.string().nullable(),
  eventId: z.string().nullable(),
  gameQueue: z.array(z.string()),
  currentGameIndex: z.number().int(),
  phase: z.string().nullable(),
  gameResultsSummary: z.array(gameSummarySchema),
});

/** The state a given client may see. Filtered server-side (no cross-role leakage). */
export type StateSnapshotMessage = {
  room: RoomSnapshotPayload;
  self: SelfView | null;
  game: GameViewPayload | null;
  serverTs: number;
};

/** Room portion filtered by role: players see no facilitator pin. */
export type RoomSnapshotPayload = Omit<RoomSnapshot, 'settings'> & {
  settings: Omit<RoomSettings, 'facilitatorPin'> & { facilitatorPin?: string };
};

export type SelfView = {
  playerId: string;
  role: (typeof ROLES)[number];
  name: string | null;
  connected: boolean;
};

export type GameViewPayload = {
  gameId: string;
  view: 'host' | 'player';
  payload: unknown;
  /** Deadline epoch ms for timer-bearing phases. */
  deadline: number | null;
};

export const stateSnapshotMessageSchema = z.object({
  room: roomSnapshotSchema.omit({ settings: true }).extend({
    settings: roomSettingsSchema
      .omit({ facilitatorPin: true })
      .extend({ facilitatorPin: z.string().length(4).optional() }),
  }),
  self: z
    .object({
      playerId: z.string(),
      role: roleSchema,
      name: z.string().nullable(),
      connected: z.boolean(),
    })
    .nullable(),
  game: z
    .object({
      gameId: z.string(),
      view: z.enum(['host', 'player']),
      payload: z.unknown(),
      deadline: z.number().nullable(),
    })
    .nullable(),
  serverTs: timestampSchema,
});

/** Deltas are small, path-based patches for in-phase updates (versions are monotonic). */
export type DeltaPatch =
  | { op: 'replace'; path: string; value: unknown }
  | { op: 'add'; path: string; value: unknown }
  | { op: 'remove'; path: string };

export type StateDeltaMessage = {
  fromVersion: number;
  toVersion: number;
  patches: DeltaPatch[];
};

export const deltaPatchSchema = z.union([
  z.object({ op: z.literal('replace'), path: z.string().min(1), value: z.unknown() }),
  z.object({ op: z.literal('add'), path: z.string().min(1), value: z.unknown() }),
  z.object({ op: z.literal('remove'), path: z.string().min(1) }),
]);

export const stateDeltaMessageSchema = z.object({
  fromVersion: z.number().int().nonnegative(),
  toVersion: z.number().int().nonnegative(),
  patches: z.array(deltaPatchSchema).max(512),
});

export type ConnectionStateMessage = {
  state: typeof playerConnectionStateSchema._type | 'online';
  playerId: string;
  seat: number;
  roomCode: string;
};
