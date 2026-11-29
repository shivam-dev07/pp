import {
  ErrorCode,
  PROTOCOL_VERSION,
  makeEnvelope,
  parseClientMessage,
  type DeltaPatch,
  type PlayerSnapshot,
  type RoomSnapshotPayload,
  type SelfView,
  type StateSnapshotMessage,
} from '@party/protocol';

import type { Room, RoomMember } from '../rooms/room-manager.js';

/**
 * Server -> client view projection (Section 3.3/3.4). Every role gets a differently filtered view:
 * players never see the facilitator PIN or who is muted beyond themselves.
 */

export function toPlayerSnapshots(room: Room): PlayerSnapshot[] {
  return [...room.members.values()]
    .sort((a, b) => a.seat - b.seat)
    .map((m) => ({
      id: m.id,
      name: m.name,
      avatar: m.avatar,
      team: m.team,
      connected: m.connected,
      isFacilitator: m.isFacilitator,
      seat: m.seat,
    }));
}

/**
 * Builds the room payload for a given viewer. `isHostOrFacilitator` unlocks the PIN and the
 * moderation statuses.
 */
export function toRoomPayload(room: Room, includeSecrets: boolean): RoomSnapshotPayload {
  const players = toPlayerSnapshots(room);
  return {
    code: room.code,
    status: room.status,
    settings: {
      maxPlayers: room.maxPlayers,
      locked: room.locked,
      teamMode: room.teamMode,
      profanityFilter: room.profanityFilter,
      ...(includeSecrets ? { facilitatorPin: room.facilitatorPin } : {}),
    },
    players,
    stateVersion: room.stateVersion,
    createdAt: room.createdAt,
    tenantSlug: room.tenantSlug,
    eventId: room.eventId,
    gameQueue: room.gameQueue,
    currentGameIndex: room.currentGameIndex,
    phase: room.phase,
    gameResultsSummary: room.gameResultsSummary,
  };
}

export function isElevated(member: RoomMember | null | undefined): boolean {
  return Boolean(member && (member.seat === 0 || member.isFacilitator));
}

export function buildSnapshotMessage(
  room: Room,
  member: RoomMember | null,
  opts: {
    game?: StateSnapshotMessage['game'];
    serverTs?: number;
    roomPayload?: RoomSnapshotPayload;
  } = {},
): StateSnapshotMessage {
  const elevated = isElevated(member);
  const self: SelfView | null = member
    ? {
        playerId: member.id,
        role: member.seat === 0 ? 'host' : member.isFacilitator ? 'facilitator' : 'player',
        name: member.name,
        connected: member.connected,
      }
    : null;
  return {
    // Callers that have already projected the room pass it in. The gateway does, because it also needs
    // the same projection to seed the delta baseline for that socket — projecting it twice made every
    // join twice as expensive, which dominated the 200-player reconnect storm (D-100).
    room: opts.roomPayload ?? toRoomPayload(room, elevated),
    self,
    game: opts.game ?? null,
    serverTs: opts.serverTs ?? Date.now(),
  };
}

export function snapshotEnvelope(room: Room, member: RoomMember | null, serverTs: number) {
  return makeEnvelope('state.snapshot', buildSnapshotMessage(room, member, { serverTs }));
}

/** Minimal diff between two room payloads, expressed as path patches for `state.delta`. */
export function diffRoomPayloads(
  prev: RoomSnapshotPayload,
  next: RoomSnapshotPayload,
): DeltaPatch[] {
  const patches: DeltaPatch[] = [];
  if (prev.stateVersion === next.stateVersion) return patches;

  // The version travels in every delta so the client's merged view stays self-consistent and it
  // can detect a skipped delta (gap) instead of silently diverging.
  patches.push({ op: 'replace', path: 'room.stateVersion', value: next.stateVersion });
  if (prev.status !== next.status)
    patches.push({ op: 'replace', path: 'room.status', value: next.status });
  if (prev.phase !== next.phase)
    patches.push({ op: 'replace', path: 'room.phase', value: next.phase });
  if (prev.currentGameIndex !== next.currentGameIndex) {
    patches.push({ op: 'replace', path: 'room.currentGameIndex', value: next.currentGameIndex });
  }
  if (JSON.stringify(prev.gameQueue) !== JSON.stringify(next.gameQueue)) {
    patches.push({ op: 'replace', path: 'room.gameQueue', value: next.gameQueue });
  }
  if (JSON.stringify(prev.settings) !== JSON.stringify(next.settings)) {
    patches.push({ op: 'replace', path: 'room.settings', value: next.settings });
  }
  if (JSON.stringify(prev.gameResultsSummary) !== JSON.stringify(next.gameResultsSummary)) {
    patches.push({
      op: 'replace',
      path: 'room.gameResultsSummary',
      value: next.gameResultsSummary,
    });
  }

  // Players: full replace is smaller and simpler than per-field diffs for typical lobby churn and
  // avoids index-shift bugs when someone leaves. At 500 players this is ~25 KB — over the delta
  // budget, so large rooms fall back to a snapshot (handled by the caller).
  if (JSON.stringify(prev.players) !== JSON.stringify(next.players)) {
    patches.push({ op: 'replace', path: 'room.players', value: next.players });
  }
  return patches;
}

export const PROTOCOL_INFO = { version: PROTOCOL_VERSION } as const;

export { parseClientMessage, ErrorCode };
