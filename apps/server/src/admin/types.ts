import type { FastifyReply, FastifyRequest, RouteGenericInterface } from 'fastify';
import type { RouteShorthandOptions } from 'fastify';

/**
 * The surface the admin routes need from a Fastify instance.
 *
 * Instantiated generics rather than `FastifyInstance` itself: the colleague routes established this
 * pattern (see `ColleagueApp`) because Fastify's logger generic does not unify structurally, and the
 * alternative is a cast at every handler. One cast at the call site is the smaller price.
 */
export type AdminApp = {
  get: <T extends RouteGenericInterface>(
    path: string,
    opts: RouteShorthandOptions,
    handler: (request: FastifyRequest<T>, reply: FastifyReply) => unknown,
  ) => unknown;
  post: <T extends RouteGenericInterface>(
    path: string,
    opts: RouteShorthandOptions,
    handler: (request: FastifyRequest<T>, reply: FastifyReply) => unknown,
  ) => unknown;
  patch: <T extends RouteGenericInterface>(
    path: string,
    opts: RouteShorthandOptions,
    handler: (request: FastifyRequest<T>, reply: FastifyReply) => unknown,
  ) => unknown;
  put: <T extends RouteGenericInterface>(
    path: string,
    opts: RouteShorthandOptions,
    handler: (request: FastifyRequest<T>, reply: FastifyReply) => unknown,
  ) => unknown;
  delete: <T extends RouteGenericInterface>(
    path: string,
    opts: RouteShorthandOptions,
    handler: (request: FastifyRequest<T>, reply: FastifyReply) => unknown,
  ) => unknown;
};
