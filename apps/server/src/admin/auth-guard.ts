import type { FastifyReply, FastifyRequest } from 'fastify';

import type { AccessClaims, AuthPrincipal, AuthService } from '../auth/service.js';
import type { Db } from '../db/db.js';
import { findTenantBySlug, type TenantId } from '../db/tenants.js';

import type { AdminApp } from './types.js';

/**
 * Authentication for the admin API (P9).
 *
 * Access tokens are Bearer JWTs carrying the tenant as a claim. The guard re-reads the tenant row on
 * every request rather than trusting the claim: a tenant that has been deleted or renamed must not
 * keep working off a stale token, and it costs one indexed lookup.
 *
 * What the guard deliberately does *not* do is trust any tenant identifier from the request. The
 * authenticated principal's tenant is the only one in scope for the whole request, so a client cannot
 * reach another tenant by sending an id (D-076).
 */

export type AdminContext = {
  db: Db;
  auth: AuthService;
};

/** The parts of a request the guard needs; narrowed so tests can supply a stub. */
export type GuardRequest = {
  headers: Record<string, string | string[] | undefined>;
};

export type Authenticated = { principal: AuthPrincipal };

/** Answers a 401 in the shape every admin route uses, and reports whether it did so. */
export function reject(reply: FastifyReply, code: string, message: string): true {
  reply.code(code === 'UNAUTHENTICATED' ? 401 : 403).send({ error: { code, message } });
  return true;
}

function bearerToken(headers: GuardRequest['headers']): string | null {
  const raw = headers.authorization;
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return null;
  const match = /^Bearer (.+)$/u.exec(value);
  return match?.[1] ?? null;
}

/**
 * Resolves the calling principal, or `null`.
 *
 * Returns `null` for every failure — missing header, malformed token, bad signature, expired, user
 * deleted, tenant deleted — because the client's remedy is the same in all of them: sign in again.
 * Distinguishing them in the response would tell an attacker which step to attack next.
 */
export async function authenticate(
  ctx: AdminContext,
  headers: GuardRequest['headers'],
): Promise<AuthPrincipal | null> {
  const token = bearerToken(headers);
  if (!token) return null;
  const claims: AccessClaims | null = await ctx.auth.verifyAccessToken(token);
  if (!claims) return null;
  return ctx.auth.principalFor(claims);
}

/** A route handler that has already been authenticated. */
export type AuthedHandler<T extends Record<string, unknown>> = (
  request: FastifyRequest<T>,
  reply: FastifyReply,
  principal: AuthPrincipal,
) => unknown;

/**
 * Wraps a handler so it runs only for an authenticated caller.
 *
 * Written as a higher-order function rather than a Fastify `preHandler` hook because the hook would
 * have to decorate the request with the principal, and decorating a third-party request object is
 * exactly the kind of implicit coupling that makes a route's requirements hard to read.
 */
export function withAuth<T extends Record<string, unknown>>(
  ctx: AdminContext,
  handler: AuthedHandler<T>,
): (request: FastifyRequest<T>, reply: FastifyReply) => Promise<unknown> {
  return async (request, reply) => {
    const principal = await authenticate(ctx, request.headers);
    if (!principal) {
      return reply
        .code(401)
        .send({ error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue' } });
    }
    return handler(request, reply, principal);
  };
}

/** The tenant in scope for a principal. Never read from the request body or query. */
export function tenantOf(principal: AuthPrincipal): TenantId {
  return principal.tenantId;
}

/**
 * Resolves a tenant slug for the unauthenticated endpoints.
 *
 * Login and password reset take a slug because the caller has no token yet. An unknown slug is
 * reported as an ordinary `null` and handled by the caller; neither endpoint distinguishes it in its
 * response.
 */
export async function tenantBySlug(db: Db, slug: string): Promise<TenantId | null> {
  const row = await findTenantBySlug(db, slug);
  return row ? (row.id as TenantId) : null;
}

/** Registers nothing; exists so the module's exports are used by tests as well as routes. */
export const __internals = { bearerToken };

export type { AdminApp };
