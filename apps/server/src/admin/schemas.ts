import { z } from 'zod';

/**
 * Request and response schemas for the admin API (P9).
 *
 * Every route declares its body and query schema here rather than inline, for two reasons: they are
 * the source of the generated OpenAPI document (which the admin UI's types derive from), and having
 * them in one place makes it visible when a route accepts more than it should.
 *
 * Validation is strict throughout — `.strict()` on every object — so an unknown field is a 400 rather
 * than a silent no-op. A client that sends `{ title: 'x', tenantId: 'other' }` should be told that
 * `tenantId` is not accepted, not have it quietly ignored while appearing to work.
 */

export const slugSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u, 'Use lowercase letters, numbers and single hyphens');

export const emailSchema = z.string().trim().email().max(254);

/**
 * Password policy.
 *
 * Length is the only hard rule, because length is what actually resists guessing and every
 * composition rule (mixed case, digits, symbols) is bypassable by a password manager and provokes
 * worse passwords from humans. 12 characters is NIST's recommended floor for user-chosen secrets.
 */
export const passwordSchema = z
  .string()
  .min(12, 'Use at least 12 characters')
  // Reject the obvious: all one character, or a password that *is* one of the worst ones. The
  // comparison is against the whole string, not a substring: an earlier version rejected any
  // password containing "password", which refused a perfectly good passphrase like
  // "a much better password" — the rule punished length, which is exactly backwards.
  .refine((value) => !/^(.)\1+$/u.test(value), 'Use more than one repeated character')
  .refine((value) => {
    const normalized = value.trim().toLowerCase();
    const WEAK = [
      'password',
      '123456',
      '12345678',
      'qwerty',
      'letmein',
      'admin',
      'welcome',
      'iloveyou',
    ];
    return !WEAK.some((weak) => normalized === weak || normalized === `${weak}${weak}`);
  }, 'That password is one of the most commonly guessed');

export const hexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-f]{6}$/iu, 'Use a 6-digit hex colour like #1a2b3c');

// ---------------------------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------------------------

export const loginBodySchema = z
  .object({
    tenantSlug: slugSchema,
    email: emailSchema,
    password: z.string().min(1).max(200),
  })
  .strict();

export const loginResponseSchema = z.object({
  ok: z.literal(true),
  user: z.object({
    id: z.string(),
    email: z.string(),
    displayName: z.string(),
    role: z.enum(['owner', 'facilitator']),
    tenant: z.object({ id: z.string(), slug: z.string(), name: z.string() }),
  }),
  accessToken: z.string(),
});

export const refreshResponseSchema = loginResponseSchema;

export const forgotBodySchema = z
  .object({
    tenantSlug: slugSchema,
    email: emailSchema,
  })
  .strict();

export const resetBodySchema = z
  .object({
    tenantSlug: slugSchema,
    token: z.string().min(1).max(200),
    password: passwordSchema,
  })
  .strict();

export const meResponseSchema = z.object({
  user: z.object({
    id: z.string(),
    email: z.string(),
    displayName: z.string(),
    role: z.enum(['owner', 'facilitator']),
    tenant: z.object({ id: z.string(), slug: z.string(), name: z.string() }),
  }),
});

// ---------------------------------------------------------------------------------------------
// Branding
// ---------------------------------------------------------------------------------------------

export const brandingSchema = z.object({
  logoUrl: z.string().trim().url().max(2000).nullable(),
  primaryColor: hexColorSchema.nullable(),
  accentColor: hexColorSchema.nullable(),
  backgroundColor: hexColorSchema.nullable(),
  allowEmbedding: z.boolean(),
});

export const brandingBodySchema = brandingSchema.partial().strict();

// ---------------------------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------------------------

/**
 * A game inside an event.
 *
 * `config` is `unknown` here and validated per game by `validateEventGames`, because each game has
 * its own schema and a Zod union of five of them would produce an unhelpfully vague error message.
 */
export const eventGameSchema = z
  .object({
    gameId: z.enum(['trivia', 'bluff', 'survey', 'draw', 'colleague', 'festive']),
    config: z.record(z.unknown()),
    packId: z.string().uuid().nullable().optional(),
  })
  .strict();

export const eventBodySchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    scheduledAt: z.string().datetime({ offset: true }),
    games: z.array(eventGameSchema).max(10),
    slug: slugSchema.optional(),
  })
  .strict();

export const eventPatchSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    scheduledAt: z.string().datetime({ offset: true }).optional(),
    games: z.array(eventGameSchema).max(10).optional(),
    status: z.enum(['draft', 'scheduled', 'live', 'completed', 'archived']).optional(),
  })
  .strict();

export const eventResponseSchema = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  scheduledAt: z.string(),
  status: z.enum(['draft', 'scheduled', 'live', 'completed', 'archived']),
  games: z.array(
    z.object({
      gameId: z.string(),
      config: z.record(z.unknown()),
      packId: z.string().nullable(),
    }),
  ),
  createdAt: z.string(),
  updatedAt: z.string(),
});

// ---------------------------------------------------------------------------------------------
// Content packs
// ---------------------------------------------------------------------------------------------

export const packGameSchema = z.enum(['trivia', 'bluff', 'survey', 'draw']);

export const packBodySchema = z
  .object({
    gameId: packGameSchema,
    name: z.string().trim().min(1).max(120),
    slug: slugSchema.optional(),
    description: z.string().trim().max(500).nullable().optional(),
    items: z.array(z.unknown()).min(1).max(500),
  })
  .strict();

export const packItemsBodySchema = z
  .object({
    items: z.array(z.unknown()).min(1).max(500),
  })
  .strict();

export const packRenameBodySchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

export const importCsvBodySchema = z
  .object({
    csv: z.string().min(1).max(2_000_000),
    name: z.string().trim().min(1).max(120),
  })
  .strict();

export const packResponseSchema = z.object({
  id: z.string(),
  gameId: z.string(),
  slug: z.string(),
  name: z.string(),
  source: z.enum(['seed', 'custom']),
  description: z.string().nullable(),
  itemCount: z.number(),
  updatedAt: z.string(),
});

// ---------------------------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------------------------

export const resultsQuerySchema = z
  .object({
    eventId: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
  })
  .strict();

export const sessionResponseSchema = z.object({
  id: z.string(),
  eventId: z.string().nullable(),
  roomCode: z.string(),
  gameId: z.string(),
  sequence: z.number(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  playerCount: z.number(),
});

/** The error shape every admin route returns. */
export const errorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    /** Field-level problems, when the failure is validation rather than authorisation. */
    details: z
      .array(z.object({ path: z.string(), message: z.string(), index: z.number().optional() }))
      .optional(),
  }),
});
