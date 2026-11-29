import { afterAll, describe, expect, it } from 'vitest';

import { PgliteDb } from '../src/db/db.js';
import {
  createEvent,
  deleteEvent,
  findEvent,
  listEvents,
  slugify,
  updateEvent,
} from '../src/db/events.js';
import { exportPackCsv, importPackCsv, parseCsv, escapeCsvField } from '../src/db/pack-csv.js';
import { validatePackItems } from '../src/db/pack-items.js';
import {
  clonePack,
  createPack,
  deletePack,
  findPack,
  findPackBySlug,
  listPackItems,
  listPacks,
  renamePack,
  replacePackItems,
} from '../src/db/packs.js';
import { asTenantId, createTenant, type TenantId } from '../src/db/tenants.js';

/**
 * Events, packs and CSV round-trips (P9), against real Postgres.
 *
 * The CSV tests matter more than they look: the importer is the code path a client's actual
 * spreadsheet goes through, and the failure mode is a silently mangled question the host only
 * discovers on stage.
 */

const log = {
  level: 'silent',
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
  fatal: () => undefined,
  trace: () => undefined,
  child: () => log,
} as never;

let db: PgliteDb | null = null;
let counter = 0;

async function fresh(): Promise<PgliteDb> {
  db ??= await (async () => {
    const created = new PgliteDb({ log });
    await created.migrate();
    return created;
  })();
  return db;
}

async function tenant(): Promise<TenantId> {
  counter++;
  const row = await createTenant(await fresh(), { slug: `pk${counter}`, name: `PK ${counter}` });
  return asTenantId(row.id);
}

afterAll(async () => {
  await db?.close();
});

const TRIVIA_ITEM = {
  id: 'q1',
  category: 'India',
  text: 'What is the capital of India?',
  options: ['Mumbai', 'New Delhi', 'Kolkata', 'Chennai'],
  correctIndex: 1,
  explanation: 'Since 1911.',
};

describe('slugify', () => {
  it('makes a url-safe slug', () => {
    expect(slugify('Q3 Kickoff!')).toBe('q3-kickoff');
  });

  it('strips accents rather than dropping the letter', () => {
    expect(slugify('Café Réunion')).toBe('cafe-reunion');
  });

  it('never returns an empty string', () => {
    expect(slugify('!!!')).toBe('event');
  });
});

describe('events', () => {
  it('creates and reads an event', async () => {
    const database = await fresh();
    const t = await tenant();
    const created = await createEvent(database, t, {
      slug: `ev${String(counter)}`,
      title: 'Q3 Kickoff',
      scheduledAt: new Date('2026-03-01T10:00:00Z'),
      games: [{ gameId: 'trivia', config: { roundCount: 5 }, packId: null }],
      createdBy: null,
    });
    const found = await findEvent(database, t, created.id);
    expect(found?.title).toBe('Q3 Kickoff');
    expect(found?.games[0]?.gameId).toBe('trivia');
  });

  it('defaults to draft', async () => {
    const database = await fresh();
    const t = await tenant();
    const created = await createEvent(database, t, {
      slug: `dr${String(counter)}`,
      title: 'Draft',
      scheduledAt: new Date(),
      games: [],
      createdBy: null,
    });
    expect(created.status).toBe('draft');
  });

  it('does not resolve an event from another tenant', async () => {
    const database = await fresh();
    const a = await tenant();
    const b = await tenant();
    const created = await createEvent(database, a, {
      slug: `iso${String(counter)}`,
      title: 'Iso',
      scheduledAt: new Date(),
      games: [],
      createdBy: null,
    });
    expect(await findEvent(database, b, created.id)).toBeNull();
  });

  it('updates only the fields given', async () => {
    const database = await fresh();
    const t = await tenant();
    const created = await createEvent(database, t, {
      slug: `up${String(counter)}`,
      title: 'Before',
      scheduledAt: new Date(),
      games: [{ gameId: 'trivia', config: {}, packId: null }],
      createdBy: null,
    });
    const updated = await updateEvent(database, t, created.id, { title: 'After' });
    expect(updated?.title).toBe('After');
    // The games array must survive a title-only update.
    expect(updated?.games).toHaveLength(1);
  });

  it('lists newest-scheduled first and filters by status', async () => {
    const database = await fresh();
    const t = await tenant();
    await createEvent(database, t, {
      slug: `l1-${String(counter)}`,
      title: 'Older',
      scheduledAt: new Date('2026-01-01T00:00:00Z'),
      status: 'scheduled',
      games: [],
      createdBy: null,
    });
    await createEvent(database, t, {
      slug: `l2-${String(counter)}`,
      title: 'Newer',
      scheduledAt: new Date('2026-06-01T00:00:00Z'),
      status: 'draft',
      games: [],
      createdBy: null,
    });
    const all = await listEvents(database, t);
    expect(all[0]?.title).toBe('Newer');
    const scheduled = await listEvents(database, t, { status: 'scheduled' });
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]?.title).toBe('Older');
  });

  it('deletes only within its tenant', async () => {
    const database = await fresh();
    const a = await tenant();
    const b = await tenant();
    const created = await createEvent(database, a, {
      slug: `del${String(counter)}`,
      title: 'Del',
      scheduledAt: new Date(),
      games: [],
      createdBy: null,
    });
    expect(await deleteEvent(database, b, created.id)).toBe(false);
    expect(await deleteEvent(database, a, created.id)).toBe(true);
  });

  it('finds by slug', async () => {
    const database = await fresh();
    const t = await tenant();
    const slug = `slug-${String(counter)}`;
    await createEvent(database, t, {
      slug,
      title: 'Slug',
      scheduledAt: new Date(),
      games: [],
      createdBy: null,
    });
    expect(
      (
        await database.query<{ n: number }>(
          'select count(*)::int as n from events where tenant_id = $1 and slug = $2',
          [t, slug],
        )
      )[0]?.n,
    ).toBe(1);
  });
});

describe('pack validation', () => {
  it('accepts a well-formed trivia item', () => {
    expect(validatePackItems('trivia', [TRIVIA_ITEM]).ok).toBe(true);
  });

  it('rejects duplicate options', () => {
    const result = validatePackItems('trivia', [{ ...TRIVIA_ITEM, options: ['A', 'A', 'B', 'C'] }]);
    expect(result.ok).toBe(false);
  });

  it('rejects the wrong number of options', () => {
    expect(validatePackItems('trivia', [{ ...TRIVIA_ITEM, options: ['A', 'B'] }]).ok).toBe(false);
  });

  it('rejects an out-of-range correct index', () => {
    expect(validatePackItems('trivia', [{ ...TRIVIA_ITEM, correctIndex: 7 }]).ok).toBe(false);
  });

  it('rejects a bluff placeholder that repeats the truth', () => {
    const result = validatePackItems('bluff', [
      {
        id: 'b1',
        prompt: 'The ___.',
        truth: 'The printer',
        placeholders: ['the printer'],
      },
    ]);
    expect(result.ok).toBe(false);
  });

  it('rejects duplicate item ids', () => {
    const result = validatePackItems('trivia', [TRIVIA_ITEM, { ...TRIVIA_ITEM, text: 'Other' }]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.some((e) => /duplicate/iu.test(e.message))).toBe(true);
  });

  it('reports every bad row, not just the first', () => {
    const result = validatePackItems('trivia', [
      { ...TRIVIA_ITEM, id: 'a', text: '' },
      { ...TRIVIA_ITEM, id: 'b', options: ['x'] },
      TRIVIA_ITEM,
    ]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    // A bulk import with two bad rows should report two problems in one pass.
    expect(result.errors.filter((e) => e.index >= 0).length).toBeGreaterThanOrEqual(2);
  });

  it('rejects an unknown game', () => {
    expect(validatePackItems('karaoke', []).ok).toBe(false);
  });

  it('rejects control characters in display text', () => {
    const result = validatePackItems('trivia', [{ ...TRIVIA_ITEM, text: 'Hidden\u0007bell' }]);
    expect(result.ok).toBe(false);
  });
});

describe('packs', () => {
  it('creates a pack with items', async () => {
    const database = await fresh();
    const t = await tenant();
    const result = await createPack(database, t, {
      gameId: 'trivia',
      slug: `p-${String(counter)}`,
      name: 'My Trivia',
      items: [TRIVIA_ITEM],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pack.itemCount).toBe(1);
    const items = await listPackItems(database, t, result.pack.id);
    expect(items[0]?.item.id).toBe('q1');
  });

  it('does not create a header row when items are invalid', async () => {
    const database = await fresh();
    const t = await tenant();
    const before = (await listPacks(database, t)).length;
    const result = await createPack(database, t, {
      gameId: 'trivia',
      slug: `bad-${String(counter)}`,
      name: 'Bad',
      items: [{ ...TRIVIA_ITEM, options: ['a'] }],
    });
    expect(result.ok).toBe(false);
    // An empty pack the user must delete by hand is worse than an error message.
    expect((await listPacks(database, t)).length).toBe(before);
  });

  it('replaces items wholesale and keeps positions', async () => {
    const database = await fresh();
    const t = await tenant();
    const created = await createPack(database, t, {
      gameId: 'trivia',
      slug: `rp-${String(counter)}`,
      name: 'RP',
      items: [TRIVIA_ITEM],
    });
    if (!created.ok) throw new Error('expected a pack');
    const replaced = await replacePackItems(database, t, created.pack.id, [
      { ...TRIVIA_ITEM, id: 'n1' },
      { ...TRIVIA_ITEM, id: 'n2' },
    ]);
    expect(replaced.ok).toBe(true);
    const items = await listPackItems(database, t, created.pack.id);
    expect(items.map((i) => i.item.id)).toEqual(['n1', 'n2']);
    expect(items.map((i) => i.position)).toEqual([0, 1]);
  });

  it('leaves the old items in place when a replacement is invalid', async () => {
    const database = await fresh();
    const t = await tenant();
    const created = await createPack(database, t, {
      gameId: 'trivia',
      slug: `ri-${String(counter)}`,
      name: 'RI',
      items: [TRIVIA_ITEM],
    });
    if (!created.ok) throw new Error('expected a pack');
    const failed = await replacePackItems(database, t, created.pack.id, [{ bad: true }]);
    expect(failed.ok).toBe(false);
    // The transaction must have rolled back: a failed save cannot empty a working pack.
    expect(await listPackItems(database, t, created.pack.id)).toHaveLength(1);
  });

  it('renames a pack', async () => {
    const database = await fresh();
    const t = await tenant();
    const created = await createPack(database, t, {
      gameId: 'trivia',
      slug: `rn-${String(counter)}`,
      name: 'Before',
      items: [TRIVIA_ITEM],
    });
    if (!created.ok) throw new Error('expected a pack');
    const renamed = await renamePack(database, t, created.pack.id, { name: 'After' });
    expect(renamed?.name).toBe('After');
  });

  it('finds a pack by slug within its game', async () => {
    const database = await fresh();
    const t = await tenant();
    const slug = `fs-${String(counter)}`;
    await createPack(database, t, { gameId: 'trivia', slug, name: 'FS', items: [TRIVIA_ITEM] });
    expect((await findPackBySlug(database, t, 'trivia', slug))?.name).toBe('FS');
    // The same slug under a different game is a different pack.
    expect(await findPackBySlug(database, t, 'bluff', slug)).toBeNull();
  });

  it("does not let one tenant read another's pack", async () => {
    const database = await fresh();
    const a = await tenant();
    const b = await tenant();
    const created = await createPack(database, a, {
      gameId: 'trivia',
      slug: `x-${String(counter)}`,
      name: 'X',
      items: [TRIVIA_ITEM],
    });
    if (!created.ok) throw new Error('expected a pack');
    expect(await findPack(database, b, created.pack.id)).toBeNull();
    expect(await listPackItems(database, b, created.pack.id)).toHaveLength(0);
  });

  it('clones a pack into an editable copy', async () => {
    const database = await fresh();
    const t = await tenant();
    const created = await createPack(database, t, {
      gameId: 'trivia',
      slug: `orig-${String(counter)}`,
      name: 'Original',
      items: [TRIVIA_ITEM],
    });
    if (!created.ok) throw new Error('expected a pack');
    const clone = await clonePack(database, t, created.pack.id, {
      slug: `copy-${String(counter)}`,
      name: 'Copy',
    });
    expect(clone.ok).toBe(true);
    if (!clone.ok) return;
    expect(clone.pack.id).not.toBe(created.pack.id);
    expect(clone.pack.itemCount).toBe(1);
    // Editing the copy must not touch the original.
    await replacePackItems(database, t, clone.pack.id, [{ ...TRIVIA_ITEM, text: 'Changed' }]);
    const originalItems = await listPackItems(database, t, created.pack.id);
    expect(originalItems[0]?.item.text).toBe(TRIVIA_ITEM.text);
  });

  it('deletes a custom pack and its items', async () => {
    const database = await fresh();
    const t = await tenant();
    const created = await createPack(database, t, {
      gameId: 'trivia',
      slug: `dl-${String(counter)}`,
      name: 'DL',
      items: [TRIVIA_ITEM],
    });
    if (!created.ok) throw new Error('expected a pack');
    expect(await deletePack(database, t, created.pack.id)).toBe(true);
    expect(await findPack(database, t, created.pack.id)).toBeNull();
    expect(await listPackItems(database, t, created.pack.id)).toHaveLength(0);
  });

  it('refuses to delete a seed pack', async () => {
    const database = await fresh();
    const t = await tenant();
    const rows = await database.query<{ id: string }>(
      `insert into content_packs (tenant_id, game_id, slug, name, source)
       values ($1, 'trivia', $2, 'Seed', 'seed') returning id`,
      [t, `seed-${String(counter)}`],
    );
    const seedId = rows[0]?.id ?? '';
    // Removing a seed pack would break every event that relies on it.
    expect(await deletePack(database, t, seedId)).toBe(false);
    expect(await findPack(database, t, seedId)).not.toBeNull();
  });
});

describe('CSV', () => {
  it('quotes only when needed', () => {
    expect(escapeCsvField('plain')).toBe('plain');
    expect(escapeCsvField('has, comma')).toBe('"has, comma"');
    expect(escapeCsvField('has "quote"')).toBe('"has ""quote"""');
    expect(escapeCsvField('line\nbreak')).toBe('"line\nbreak"');
    expect(escapeCsvField(null)).toBe('');
  });

  it('parses quoted fields, doubled quotes and CRLF', () => {
    const rows = parseCsv('a,b\r\n"x,y","he said ""hi"""\r\n');
    expect(rows).toEqual([
      ['a', 'b'],
      ['x,y', 'he said "hi"'],
    ]);
  });

  it('parses a quoted field containing a newline', () => {
    const rows = parseCsv('a,b\n"one\ntwo",c\n');
    expect(rows[1]).toEqual(['one\ntwo', 'c']);
  });

  it('strips a BOM that Excel adds', () => {
    const rows = parseCsv('\ufeffid,text\n1,a\n');
    expect(rows[0]?.[0]).toBe('id');
  });

  it('ignores a trailing newline', () => {
    expect(parseCsv('a,b\n1,2\n')).toHaveLength(2);
  });

  it('round-trips a trivia pack', () => {
    const csv = exportPackCsv('trivia', [TRIVIA_ITEM]);
    const result = importPackCsv('trivia', csv);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.items[0]).toEqual(TRIVIA_ITEM);
  });

  it('round-trips an option containing a comma and a pipe', () => {
    const item = {
      ...TRIVIA_ITEM,
      options: ['A, with comma', 'B | with pipe', 'C', 'D'],
    };
    const csv = exportPackCsv('trivia', [item]);
    const result = importPackCsv('trivia', csv);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect((result.items[0] as typeof item).options).toEqual(item.options);
  });

  it('round-trips survey answers with aliases', () => {
    const item = {
      id: 's1',
      prompt: 'Name something at work.',
      answers: [
        { id: 's1-a1', text: 'Email', points: 34, aliases: ['Inbox', 'Mail'] },
        { id: 's1-a2', text: 'Coffee', points: 22, aliases: [] },
      ],
    };
    const csv = exportPackCsv('survey', [item]);
    const result = importPackCsv('survey', csv);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const parsed = result.items[0] as typeof item;
    expect(parsed.answers).toHaveLength(2);
    expect(parsed.answers[0]?.aliases).toEqual(['Inbox', 'Mail']);
    expect(parsed.answers[1]?.points).toBe(22);
  });

  it('rejects a file missing required columns, naming all of them', () => {
    const result = importPackCsv('trivia', 'id,category,text\nq1,India,Hello\n');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    // Someone with the wrong template wants the whole diff at once, not one column per attempt.
    const messages = result.errors.map((e) => e.message).join(' ');
    expect(messages).toMatch(/options/u);
    expect(messages).toMatch(/correctIndex/u);
  });

  it('reports a row error against its index', () => {
    const csv = 'id,category,text,options,correctIndex\nq1,India,Hi,"A | B",0\n';
    const result = importPackCsv('trivia', csv);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    // Four options are required; this row has two, and the error must point at row 0.
    expect(result.errors.some((e) => e.index === 0)).toBe(true);
  });

  it('rejects an empty file', () => {
    expect(importPackCsv('trivia', '').ok).toBe(false);
  });

  it('rejects an unknown game', () => {
    expect(importPackCsv('karaoke', 'id\n1\n').ok).toBe(false);
  });
});
