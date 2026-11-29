import { randomUUID } from 'node:crypto';

import {
  ErrorCode,
  LIMITS,
  ROOM_CODE_REGEX,
  nameKey,
  uniqueName,
  validateDisplayName,
  type GameSummary,
  type RoomStatus,
} from '@party/protocol';

import { allocateRoomCode } from './codes.js';
import { createTokenService, type SessionClaims, type TokenService } from './tokens.js';

/**
 * Room manager: the authoritative in-memory room table (Section 3.2, P1 task 3).
 *
 * It is transport-agnostic (no socket.io types) so it can be unit-tested and later snapshotted.
 * Live socket wiring lives in `realtime/gateway.ts`.
 */

export type RoomMember = {
  id: string;
  name: string;
  nameKey: string;
  seat: number;
  avatar: string | null;
  team: string | null;
  isFacilitator: boolean;
  connected: boolean;
  /** Socket id currently bound to this seat, if any. */
  socketId: string | null;
  /** Epoch ms when the member last disconnected (used for reconnect grace). */
  disconnectedAt: number | null;
  muted: boolean;
  kicked: boolean;
};

export type BannedEntry = {
  nameKey: string;
  at: number;
};

export type Room = {
  code: string;
  status: RoomStatus;
  createdAt: number;
  updatedAt: number;
  lastActivityAt: number;
  stateVersion: number;
  maxPlayers: number;
  locked: boolean;
  facilitatorPin: string;
  teamMode: boolean;
  profanityFilter: boolean;
  /** Host seat: exactly one; null while the host is away beyond the grace window. */
  hostId: string | null;
  hostSocketId: string | null;
  hostDisconnectedAt: number | null;
  members: Map<string, RoomMember>;
  banned: Map<string, BannedEntry>;
  /** Seat ids whose tokens were revoked (kick/leave); bounded by the room's lifetime. */
  revokedSeats: Set<string>;
  gameQueue: string[];
  currentGameIndex: number;
  phase: string | null;
  gameResultsSummary: GameSummary[];
  tenantSlug: string | null;
  eventId: string | null;
  nextSeat: number;
};

export type RoomConfig = {
  maxPlayers: number;
  idleTtlMs: number;
  endedTtlMs: number;
  hostReclaimGraceMs: number;
  sessionTtlSeconds: number;
  /** Optional factory override to make codes deterministic in tests. */
  codeSource?: () => string;
  now?: () => number;
};

export type ManagerFailure = { ok: false; code: ErrorCode; message: string };

export type CreateRoomResult =
  | {
      ok: true;
      room: Room;
      host: RoomMember;
      token: string;
      facilitatorPin: string;
    }
  | ManagerFailure;

export type JoinRoomResult =
  | {
      ok: true;
      room: Room;
      member: RoomMember;
      token: string;
      /** True when the caller resumed an existing seat. */
      resumed: boolean;
    }
  | ManagerFailure;

export type KickResult = { ok: true; target: RoomMember; banned: boolean } | ManagerFailure;

export interface Clock {
  now(): number;
}

const DEFAULT_CONFIG: Omit<RoomConfig, 'sessionTtlSeconds'> = {
  maxPlayers: 500,
  idleTtlMs: 3 * 60 * 60 * 1000,
  endedTtlMs: 30 * 60 * 1000,
  hostReclaimGraceMs: 60_000,
};

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly tokens: TokenService;
  private readonly config: RoomConfig;
  private readonly now: () => number;
  /** Rooms whose state changed since the last snapshot flush. */
  private readonly dirty = new Set<string>();
  /** Rooms removed from memory whose stored snapshot must be deleted. */
  private readonly deletedRooms = new Set<string>();

  constructor(config: Partial<RoomConfig> & { sessionTtlSeconds: number; secret: string }) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.now = config.now ?? Date.now;
    this.tokens = createTokenService({
      secret: config.secret,
      ttlSeconds: config.sessionTtlSeconds,
      now: () => Math.floor(this.now() / 1000),
    });
  }

  // ---------------------------------------------------------------- queries

  get(code: string): Room | undefined {
    return this.rooms.get(code.toUpperCase());
  }

  size(): number {
    return this.rooms.size;
  }

  /**
   * Players with a live connection, across every room.
   *
   * Distinct from `size()` (rooms) and from a total seat count (seats persist across a disconnect):
   * this is the number an operator actually wants on a dashboard, because it is what falls when
   * something is wrong.
   */
  connectedPlayerCount(): number {
    let connected = 0;
    for (const room of this.rooms.values()) {
      for (const member of room.members.values()) {
        if (member.connected) connected += 1;
      }
    }
    return connected;
  }

  all(): Room[] {
    return [...this.rooms.values()];
  }

  dirtyCodes(): string[] {
    return [...this.dirty];
  }

  clearDirty(codes?: string[]): void {
    if (codes) {
      for (const code of codes) this.dirty.delete(code);
      return;
    }
    this.dirty.clear();
  }

  verifyToken(token: string): { ok: true; claims: SessionClaims } | { ok: false; reason: string } {
    return this.tokens.verify(token);
  }

  // ---------------------------------------------------------------- mutations

  create(input: {
    maxPlayers?: number;
    teamMode?: boolean;
    tenantSlug?: string | null;
    eventId?: string | null;
    hostName?: string;
  }): CreateRoomResult {
    const now = this.now();
    const code = allocateRoomCode(
      (c) => this.rooms.has(c),
      LIMITS.MAX_ROOM_CODE_ATTEMPTS,
      this.config.codeSource,
    );
    const room: Room = {
      code,
      status: 'lobby',
      createdAt: now,
      updatedAt: now,
      lastActivityAt: now,
      stateVersion: 1,
      maxPlayers: Math.min(input.maxPlayers ?? this.config.maxPlayers, this.config.maxPlayers),
      locked: false,
      facilitatorPin: String(1000 + Math.floor(Math.random() * 9000)),
      teamMode: input.teamMode ?? false,
      profanityFilter: true,
      hostId: null,
      hostSocketId: null,
      hostDisconnectedAt: null,
      members: new Map(),
      banned: new Map(),
      revokedSeats: new Set(),
      gameQueue: [],
      currentGameIndex: 0,
      phase: null,
      gameResultsSummary: [],
      tenantSlug: input.tenantSlug ?? null,
      eventId: input.eventId ?? null,
      nextSeat: 1,
    };

    // The host's name obeys the same rule as a player's (see the fresh-join path below). Falling back
    // to "Host" rather than failing keeps room creation working for a client that sends nothing, which
    // is a different question from whether a name it *did* send is acceptable.
    const hostName = validateDisplayName(input.hostName ?? 'Host');

    const host: RoomMember = {
      id: randomUUID(),
      name: hostName.ok ? hostName.name : 'Host',
      nameKey: hostName.ok ? hostName.key : nameKey('Host'),
      seat: 0,
      avatar: null,
      team: null,
      isFacilitator: true,
      connected: true,
      socketId: null,
      disconnectedAt: null,
      muted: false,
      kicked: false,
    };
    room.members.set(host.id, host);
    room.hostId = host.id;
    this.rooms.set(code, room);
    // A new room must be persisted on the next flush, so mark it dirty (bump also sets updatedAt).
    this.dirty.add(code);
    this.touch(room);

    return {
      ok: true,
      room,
      host,
      token: this.issueToken(room, host, 'host'),
      facilitatorPin: room.facilitatorPin,
    };
  }

  /**
   * Joins or resumes a seat. Order of checks matters: code → session token (resume) → lock →
   * ban → capacity → name. A reconnect must succeed even when the room is locked.
   */
  join(input: {
    code: string;
    name: string;
    socketId?: string | null;
    sessionToken?: string;
    role?: 'player' | 'facilitator';
    facilitatorPin?: string;
    avatar?: string;
  }): JoinRoomResult {
    const code = input.code.toUpperCase();
    if (!ROOM_CODE_REGEX.test(code)) {
      return { ok: false, code: ErrorCode.ROOM_NOT_FOUND, message: 'Unknown room code' };
    }
    const room = this.rooms.get(code);
    if (!room) return { ok: false, code: ErrorCode.ROOM_NOT_FOUND, message: 'Unknown room code' };
    if (room.status === 'ended') {
      return { ok: false, code: ErrorCode.ROOM_ENDED, message: 'This room has ended' };
    }

    // 1) Resuming with a valid session token reclaims the same seat.
    if (input.sessionToken) {
      const verified = this.tokens.verify(input.sessionToken);
      if (verified.ok) {
        const claims = verified.claims;
        if (claims.r === room.code) {
          const member = room.members.get(claims.p);
          if (member && !member.kicked) {
            this.bindSocket(room, member, input.socketId ?? null);
            this.touch(room);
            return {
              ok: true,
              room,
              member,
              token: this.issueToken(room, member, member.seat === 0 ? 'host' : claims.ro),
              resumed: true,
            };
          }
          // A correctly signed token for this room whose seat is gone means the seat was
          // revoked (kick) or the host ended the session: refuse instead of silently
          // creating a new identity, which would let a kicked player straight back in.
          if (!member) {
            const gone = room.revokedSeats.has(claims.p);
            return gone
              ? { ok: false, code: ErrorCode.KICKED, message: 'You were removed from this room' }
              : {
                  ok: false,
                  code: ErrorCode.SESSION_EXPIRED,
                  message: 'Your seat is no longer active',
                };
          }
          return { ok: false, code: ErrorCode.KICKED, message: 'You were removed from this room' };
        }
      }
      // An expired or invalid token is treated as a fresh join by name.
    }

    // 2) Fresh join.
    //
    // The name goes through `validateDisplayName`, not a hand-rolled length check. That schema is what
    // enforces the character set (letters, marks, digits, a few punctuation marks) and the 20-character
    // cap. It was defined in P1 and never called from here, so a 25-character `<script>alert(1)</script>`
    // was accepted as a name: harmless on screen because React escapes it, but it defeats the point of
    // having a rule, and it put braces and angle brackets on the host's projector. Found by the P11 XSS
    // corpus, which expected a rejection and got an ack.
    const validated = validateDisplayName(input.name);
    if (!validated.ok) {
      return { ok: false, code: ErrorCode.NAME_INVALID, message: validated.message };
    }
    const requested = validated.name;
    const key = validated.key;
    if (room.banned.has(key)) {
      return { ok: false, code: ErrorCode.BANNED, message: 'You are banned from this room' };
    }
    if (room.locked) {
      return { ok: false, code: ErrorCode.ROOM_LOCKED, message: 'The room is locked' };
    }
    if (room.members.size >= room.maxPlayers) {
      return { ok: false, code: ErrorCode.ROOM_FULL, message: 'The room is full' };
    }

    const wantsFacilitator = input.role === 'facilitator';
    if (wantsFacilitator && input.facilitatorPin !== room.facilitatorPin) {
      return { ok: false, code: ErrorCode.NOT_ALLOWED, message: 'Wrong facilitator PIN' };
    }

    // Duplicate names get a friendly suffix rather than a hard error (venue reality: two Rahul's).
    const usedKeys = new Set([...room.members.values()].map((m) => m.nameKey));
    const { name: uniqueDisplay, key: uniqueKey } = usedKeys.has(key)
      ? uniqueName(requested, usedKeys)
      : { name: requested, key };

    const member: RoomMember = {
      id: randomUUID(),
      name: uniqueDisplay,
      nameKey: uniqueKey,
      seat: room.nextSeat++,
      avatar: input.avatar ?? null,
      team: null,
      isFacilitator: wantsFacilitator,
      connected: true,
      socketId: input.socketId ?? null,
      disconnectedAt: null,
      muted: false,
      kicked: false,
    };
    room.members.set(member.id, member);
    this.bump(room);
    this.touch(room);
    return {
      ok: true,
      room,
      member,
      token: this.issueToken(room, member, wantsFacilitator ? 'facilitator' : 'player'),
      resumed: false,
    };
  }

  /** Rebinds a seat to a new socket id (also used by host reclaim). */
  private bindSocket(room: Room, member: RoomMember, socketId: string | null): void {
    member.socketId = socketId;
    member.connected = socketId !== null;
    member.disconnectedAt = null;
    if (member.seat === 0 && socketId) {
      room.hostSocketId = socketId;
      room.hostDisconnectedAt = null;
      room.hostId = member.id;
    }
    this.bump(room);
  }

  /** Marks a socket as gone. Returns the affected member, if the socket was bound to one. */
  disconnectSocket(socketId: string): RoomMember | undefined {
    for (const room of this.rooms.values()) {
      for (const member of room.members.values()) {
        if (member.socketId !== socketId) continue;
        member.socketId = null;
        member.connected = false;
        member.disconnectedAt = this.now();
        if (room.hostSocketId === socketId) {
          room.hostSocketId = null;
          room.hostDisconnectedAt = this.now();
        }
        this.bump(room);
        return member;
      }
    }
    return undefined;
  }

  /** Explicit leave removes the seat entirely (a bare disconnect keeps it for reconnect). */
  leave(code: string, playerId: string): boolean {
    const room = this.rooms.get(code);
    if (!room) return false;
    const member = room.members.get(playerId);
    if (!member) return false;
    if (member.seat === 0) {
      // The host seat is retired; the room is unusable without a host.
      room.hostId = null;
      room.hostSocketId = null;
    }
    room.members.delete(playerId);
    room.revokedSeats.add(playerId);
    this.bump(room);
    this.touch(room);
    return true;
  }

  setLocked(code: string, locked: boolean): Room | undefined {
    const room = this.rooms.get(code);
    if (!room) return undefined;
    room.locked = locked;
    this.bump(room);
    this.touch(room);
    return room;
  }

  /**
   * Ends a room: nobody can join or rejoin it again, and it is collected on the short ended-TTL rather
   * than the idle one.
   *
   * The `ended` status and its TTL already existed in `cleanup()`, but nothing ever set the status, so
   * a facilitator's "End room" - which had no server handler at all - left the room live and rejoinable.
   * Returning the room lets the caller broadcast the final state before it disappears.
   */
  end(code: string): Room | undefined {
    const room = this.rooms.get(code);
    if (!room) return undefined;
    if (room.status === 'ended') return room;
    room.status = 'ended';
    // The host seat is released so the player cannot reclaim the room by reconnecting.
    room.locked = true;
    this.bump(room);
    this.touch(room);
    return room;
  }

  setMuted(code: string, playerId: string, muted: boolean): RoomMember | undefined {
    const room = this.rooms.get(code);
    const member = room?.members.get(playerId);
    if (!room || !member) return undefined;
    member.muted = muted;
    this.bump(room);
    return member;
  }

  kick(code: string, playerId: string, opts: { ban: boolean }): KickResult {
    const room = this.rooms.get(code);
    if (!room) return { ok: false, code: ErrorCode.ROOM_NOT_FOUND, message: 'Unknown room' };
    const member = room.members.get(playerId);
    if (!member) return { ok: false, code: ErrorCode.NOT_FOUND, message: 'Player not found' };
    if (member.seat === 0) {
      return { ok: false, code: ErrorCode.NOT_ALLOWED, message: 'The host cannot be kicked' };
    }
    member.kicked = true;
    room.revokedSeats.add(member.id);
    member.socketId = null;
    member.connected = false;
    room.members.delete(playerId);
    if (opts.ban) room.banned.set(member.nameKey, { nameKey: member.nameKey, at: this.now() });
    this.bump(room);
    this.touch(room);
    return { ok: true, target: member, banned: opts.ban };
  }

  /** Host reclaim: rebinds the host seat to a new socket if within the grace window. */
  reclaimHost(
    code: string,
    socketId: string,
    sessionToken?: string,
  ): { ok: boolean; member?: RoomMember } {
    const room = this.rooms.get(code.toUpperCase());
    if (!room) return { ok: false };
    if (sessionToken) {
      const verified = this.tokens.verify(sessionToken);
      if (verified.ok && verified.claims.r === room.code && verified.claims.ro === 'host') {
        const member = room.members.get(verified.claims.p);
        if (member?.seat === 0) {
          this.bindSocket(room, member, socketId);
          return { ok: true, member };
        }
      }
      return { ok: false };
    }
    if (
      room.hostDisconnectedAt !== null &&
      this.now() - room.hostDisconnectedAt > this.config.hostReclaimGraceMs
    ) {
      return { ok: false };
    }
    const host = room.hostId ? room.members.get(room.hostId) : undefined;
    if (!host) return { ok: false };
    this.bindSocket(room, host, socketId);
    return { ok: true, member: host };
  }

  /** Host transfer when the host connection is gone past the grace window. */
  hostGraceExpired(code: string): boolean {
    const room = this.rooms.get(code);
    if (room?.hostDisconnectedAt == null) return false;
    return this.now() - room.hostDisconnectedAt > this.config.hostReclaimGraceMs;
  }

  /**
   * Removes expired rooms (idle TTL / ended TTL). Returns the removed codes.
   *
   * Removed rooms are queued for deletion in the snapshot store (`pendingDeletes`) so a restart
   * cannot resurrect them from a stale snapshot.
   */
  cleanup(): string[] {
    const now = this.now();
    const removed: string[] = [];
    for (const room of this.rooms.values()) {
      const ttl = room.status === 'ended' ? this.config.endedTtlMs : this.config.idleTtlMs;
      if (now - room.lastActivityAt > ttl) {
        this.rooms.delete(room.code);
        this.dirty.delete(room.code);
        this.deletedRooms.add(room.code);
        removed.push(room.code);
      }
    }
    return removed;
  }

  /** Codes removed from the manager that still need deleting from the snapshot store. */
  pendingDeletes(): string[] {
    return [...this.deletedRooms];
  }

  clearPendingDeletes(codes?: string[]): void {
    if (!codes) {
      this.deletedRooms.clear();
      return;
    }
    for (const code of codes) this.deletedRooms.delete(code);
  }

  markEnded(code: string): void {
    const room = this.rooms.get(code);
    if (!room) return;
    room.status = 'ended';
    this.bump(room);
    this.touch(room);
  }

  /** Restores a room loaded from a snapshot. Existing rooms win (in-memory state is newer). */
  restore(room: Room): void {
    if (this.rooms.has(room.code)) return;
    this.rooms.set(room.code, room);
  }

  // ---------------------------------------------------------------- helpers

  private issueToken(room: Room, member: RoomMember, role: SessionClaims['ro']): string {
    return this.tokens.issue({ r: room.code, p: member.id, s: member.seat, ro: role });
  }

  /** Bumps the state version; clients use it for gap detection. */
  bump(room: Room): void {
    room.stateVersion += 1;
    room.updatedAt = this.now();
    this.dirty.add(room.code);
  }

  private touch(room: Room): void {
    room.lastActivityAt = this.now();
  }
}

/** Serialisable room form for Redis snapshots (Maps and Sets do not survive JSON). */
export function serializeRoom(room: Room): string {
  return JSON.stringify({
    ...room,
    members: [...room.members.values()],
    banned: [...room.banned.entries()],
    revokedSeats: [...room.revokedSeats],
  });
}

export function deserializeRoom(raw: string): Room {
  const parsed = JSON.parse(raw) as Room & {
    members: RoomMember[];
    banned: [string, BannedEntry][];
    revokedSeats?: string[];
  };
  const members = new Map(
    parsed.members.map((m) => [m.id, { ...m, connected: false, socketId: null }]),
  );
  // Snapshots written by an older build may lack revokedSeats; default to empty.
  const revoked = parsed.revokedSeats as string[] | undefined;
  return {
    ...parsed,
    members,
    banned: new Map(parsed.banned),
    revokedSeats: new Set(revoked ?? []),
    hostSocketId: null,
    hostDisconnectedAt: parsed.hostId ? (parsed.hostDisconnectedAt ?? parsed.lastActivityAt) : null,
  };
}

/** Restores a room parsed from a snapshot into the manager (after a restart). */
export function restoreRoom(manager: RoomManager, room: Room): void {
  manager.restore(room);
}
