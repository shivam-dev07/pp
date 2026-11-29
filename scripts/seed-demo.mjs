#!/usr/bin/env node
/**
 * Seeds a demo tenant (P9).
 *
 * Creates "Acme Corp" with owners, content packs built from the game seed files, and a handful of
 * events at different points in their lives, then prints what it made and the credentials to sign in
 * with.
 *
 * Deliberately not idempotent-by-silence: re-running creates a second tenant with a numeric suffix
 * rather than quietly doing nothing, because that is what someone re-running it usually wants (a clean
 * demo), and a silent no-op is indistinguishable from a failure.
 *
 *   node scripts/seed-demo.mjs            # add a demo tenant
 *   SEED_PASSWORD=... node scripts/seed-demo.mjs
 */

import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Refuse to seed a production environment.
 *
 * This script creates tenants and accounts whose password is printed to stdout. Against production the
 * damage is silent and permanent: nobody notices a demo account in a live tenant until someone signs in
 * with it. The override exists because a staging environment is sometimes production-shaped, and an
 * operator who genuinely needs this should have to say so in a way the shell history records.
 */
if (process.env.NODE_ENV === 'production' && process.env.ALLOW_PRODUCTION_SEED !== '1') {
  console.error(
    'refusing to seed: NODE_ENV=production.\n' +
      'This script creates accounts with a known password. If that is genuinely intended, set\n' +
      'ALLOW_PRODUCTION_SEED=1 as well.',
  );
  process.exit(1);
}

import { PgliteDb } from '../apps/server/dist/db/db.js';
import { createEvent } from '../apps/server/dist/db/events.js';
import { createPack } from '../apps/server/dist/db/packs.js';
import {
  asTenantId,
  createTenant,
  findTenantBySlug,
  setBranding,
} from '../apps/server/dist/db/tenants.js';
import { createUser } from '../apps/server/dist/db/users.js';

const here = dirname(fileURLToPath(import.meta.url));
const seedsDir = join(here, 'seeds');

const log = {
  level: 'silent',
  info: () => undefined,
  warn: () => undefined,
  error: console.error,
  debug: () => undefined,
  fatal: console.error,
  trace: () => undefined,
  child() {
    return log;
  },
};

function readJson(name) {
  return JSON.parse(readFileSync(join(seedsDir, name), 'utf8'));
}

/**
 * Picks a slug that is free.
 *
 * `acme`, then `acme-2`, `acme-3`: a demo seeded twice should not fail, and it should not silently
 * replace the first one's data either.
 */
async function freeSlug(db, base) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const candidate = attempt === 0 ? base : `${base}-${String(attempt + 1)}`;
    if (!(await findTenantBySlug(db, candidate))) return candidate;
  }
  return `${base}-${randomBytes(3).toString('hex')}`;
}

async function main() {
  const dbPath = process.env.SEED_DB_PATH ?? '.pglite/dev';
  const password = process.env.SEED_PASSWORD ?? `acme-${randomBytes(6).toString('hex')}`;

  // PGlite creates the final directory but not its parent, so a first run in a fresh checkout fails
  // without this.
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new PgliteDb({ log, dataDir: dbPath });
  await db.migrate();

  const slug = await freeSlug(db, 'acme');
  const tenant = await createTenant(db, { slug, name: 'Acme Corp' });
  const tenantId = asTenantId(tenant.id);

  await setBranding(db, tenantId, {
    primaryColor: '#4f46e5',
    accentColor: '#f59e0b',
    backgroundColor: '#0f172a',
    logoUrl: null,
    allowEmbedding: true,
  });

  const ownerEmail = process.env.SEED_EMAIL ?? 'owner@acme.test';
  await createUser(db, tenantId, {
    email: ownerEmail,
    password,
    displayName: 'Avery (Acme owner)',
    role: 'owner',
  });
  await createUser(db, tenantId, {
    email: 'host@acme.test',
    password,
    displayName: 'Sam (facilitator)',
    role: 'facilitator',
  });

  // Content packs come straight from the game seed files, so the demo content is the same content
  // the games were developed and tested against.
  const triviaSeed = readJson('trivia.json');
  const bluffSeed = readJson('bluff.json');
  const surveySeed = readJson('survey.json');
  const drawSeed = readJson('draw.json');

  const packs = [
    {
      gameId: 'trivia',
      slug: 'demo-trivia',
      name: 'Acme trivia (30 questions)',
      items: triviaSeed.questions,
    },
    { gameId: 'bluff', slug: 'demo-bluff', name: 'Acme bluff (20 prompts)', items: bluffSeed },
    { gameId: 'survey', slug: 'demo-survey', name: 'Acme survey (15 prompts)', items: surveySeed },
    { gameId: 'draw', slug: 'demo-draw', name: 'Acme draw (150 words)', items: drawSeed },
  ];

  const createdPacks = [];
  for (const pack of packs) {
    const result = await createPack(db, tenantId, pack);
    if (!result.ok) {
      console.error(`Failed to seed pack ${pack.slug}:`, result.errors);
      process.exitCode = 1;
      await db.close();
      return;
    }
    // The demo packs are ordinary custom packs; nothing marks them as seeds, so an admin can edit
    // them like any other.
    createdPacks.push(result.pack);
  }

  const inDays = (days) => new Date(Date.now() + days * 86_400_000);
  const triviaPack = createdPacks.find((p) => p.gameId === 'trivia');

  const events = [
    {
      title: 'Quarterly Kickoff',
      scheduledAt: inDays(-14),
      status: 'completed',
      games: [
        { gameId: 'trivia', config: { questionCount: 10 }, packId: triviaPack?.id ?? null },
        { gameId: 'draw', config: { roundCount: 3 }, packId: null },
      ],
    },
    {
      title: 'Team Offsite',
      scheduledAt: inDays(7),
      status: 'scheduled',
      games: [
        {
          gameId: 'trivia',
          config: { questionCount: 12, questionTimerSec: 20 },
          packId: triviaPack?.id ?? null,
        },
        { gameId: 'bluff', config: { roundCount: 3 }, packId: null },
        { gameId: 'survey', config: { roundCount: 2 }, packId: null },
      ],
    },
    {
      title: 'Friday Fun (draft)',
      scheduledAt: inDays(3),
      status: 'draft',
      games: [{ gameId: 'draw', config: { roundCount: 5 }, packId: null }],
    },
  ];

  const createdEvents = [];
  for (const [index, event] of events.entries()) {
    const row = await createEvent(db, tenantId, {
      slug: `${slug}-${event.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/gu, '-')
        .replace(/(^-|-$)/gu, '')}`,
      title: event.title,
      scheduledAt: event.scheduledAt,
      status: event.status,
      games: event.games,
      createdBy: null,
    });
    createdEvents.push(row);
    void index;
  }

  console.log('');
  console.log('Seeded the demo tenant.');
  console.log('');
  console.log(`  workspace   ${slug}   ("Acme Corp")`);
  console.log(`  sign in as  ${ownerEmail}`);
  console.log(`  password    ${password}`);
  console.log(`  database    ${dbPath}`);
  console.log('');
  console.log('  content packs');
  for (const pack of createdPacks) {
    console.log(`    ${pack.gameId.padEnd(8)} ${pack.name}  (${String(pack.itemCount)} items)`);
  }
  console.log('');
  console.log('  events');
  for (const event of createdEvents) {
    console.log(
      `    ${event.status.padEnd(10)} ${event.title}  (${String(event.games.length)} games)`,
    );
  }
  console.log('');
  console.log(
    '  Next: pnpm --filter @party/web dev, then open /admin and sign in with the workspace slug.',
  );
  console.log('');

  await db.close();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
