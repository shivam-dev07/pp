import {
  ITEM_SCHEMAS,
  isPackGame,
  validatePackItems,
  type PackValidationError,
} from '../db/pack-items.js';

/**
 * Content pack import and export (P9).
 *
 * CSV is the format a client actually hands over — someone has a spreadsheet of trivia questions,
 * not a JSON file — so the importer has to cope with what spreadsheets produce: BOMs, CRLF, quoted
 * fields containing commas and newlines, and a trailing blank line.
 *
 * The column set differs per game because the item shapes do. Rather than invent a generic
 * key/value encoding that would be unreadable in a spreadsheet, each game gets its own columns and
 * the array-shaped ones (`options`, `placeholders`, `answers`) use a separator that is unlikely in
 * content: ` | `. A field containing that separator is escaped by quoting the whole field and
 * doubling the delimiter's inner pipes, which is explained at `splitMulti` below.
 */

export type CsvValue = string | number | boolean | null | undefined;

/** Escapes one field for CSV output, quoting only when it has to. */
export function escapeCsvField(value: CsvValue): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (/[",\r\n]/u.test(text)) {
    return `"${text.replace(/"/gu, '""')}"`;
  }
  return text;
}

/**
 * Parses CSV text into rows of fields.
 *
 * Written by hand rather than pulled from a dependency because the requirements are small and exact:
 * quoted fields, doubled quotes, CRLF or LF, and a leading BOM that Excel adds and which would
 * otherwise become part of the first column name.
 */
export function parseCsv(text: string): string[][] {
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;

  const pushField = (): void => {
    row.push(field);
    field = '';
  };
  const pushRow = (): void => {
    pushField();
    rows.push(row);
    row = [];
  };

  while (i < input.length) {
    // Indexing the string yields `string | undefined` under noUncheckedIndexedAccess. The loop
    // condition proves it is defined, and reading it once here keeps every later use plain.
    const char = input.charAt(i);
    if (inQuotes) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += char;
      i++;
      continue;
    }
    if (char === '"') {
      inQuotes = true;
      i++;
      continue;
    }
    if (char === ',') {
      pushField();
      i++;
      continue;
    }
    if (char === '\r') {
      // CRLF or a lone CR both end the row; the next iteration skips an LF if present.
      pushRow();
      i += input[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    if (char === '\n') {
      pushRow();
      i++;
      continue;
    }
    field += char;
    i++;
  }
  // A file that does not end in a newline still has a final row, but a trailing newline does not
  // produce an extra empty one.
  if (field.length > 0 || row.length > 0) pushRow();
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

/**
 * Splits a multi-value cell.
 *
 * Values are joined with ` | `. To round-trip a value that itself contains a pipe, every pipe inside
 * a value is doubled (`a|b | c` becomes `a||b | c`), so a single pipe is always a separator and a
 * double pipe is always literal. This is the least surprising encoding that survives a spreadsheet.
 */
export function splitMulti(value: string): string[] {
  if (value.trim() === '') return [];
  return value
    .split(/(?<!\|)\|(?!\|)/u)
    .map((part) => part.trim().replace(/\|\|/gu, '|'))
    .filter((part) => part !== '');
}

export function joinMulti(values: readonly string[]): string {
  return values.map((value) => value.replace(/\|/gu, '||')).join(' | ');
}

/** The columns each game's CSV export uses, and how to read each one from an item. */
type ColumnSpec = {
  header: string;
  get: (item: Record<string, unknown>) => string;
  /** Builds the value for an imported row, or throws a message naming the problem. */
  set: (row: Record<string, string>, item: DraftItem) => void;
};

/** Reads a scalar from an untyped item as text; objects and arrays cannot be exported as a cell. */
function textOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

/** The imported item, before schema validation narrows it. */
type DraftItem = { id?: string } & Record<string, unknown>;

function asAnswers(value: unknown): { text?: unknown; points?: unknown; aliases?: unknown }[] {
  return Array.isArray(value)
    ? value.filter((v): v is { text?: unknown; points?: unknown; aliases?: unknown } => v !== null)
    : [];
}

function asStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function requireField(row: Record<string, string>, header: string): string {
  const value = row[header] ?? '';
  if (value.trim() === '') throw new Error(`Missing required column "${header}"`);
  return value.trim();
}

const COLUMNS: Record<string, ColumnSpec[]> = {
  trivia: [
    {
      header: 'id',
      get: (i) => textOf(i.id),
      set: (r, i: DraftItem) => (i.id = requireField(r, 'id')),
    },
    {
      header: 'category',
      get: (i) => textOf(i.category),
      set: (r, i) => (i.category = requireField(r, 'category')),
    },
    {
      header: 'text',
      get: (i) => textOf(i.text),
      set: (r, i) => (i.text = requireField(r, 'text')),
    },
    {
      header: 'options',
      get: (i) => joinMulti(asStrings(i.options)),
      set: (r, i) => (i.options = splitMulti(r.options ?? '')),
    },
    {
      header: 'correctIndex',
      get: (i) => textOf(i.correctIndex),
      set: (r, i) => (i.correctIndex = Number(requireField(r, 'correctIndex'))),
    },
    {
      header: 'explanation',
      get: (i) => textOf(i.explanation),
      set: (r, i: DraftItem) => {
        const value = (r.explanation ?? '').trim();
        if (value) i.explanation = value;
      },
    },
  ],
  bluff: [
    {
      header: 'id',
      get: (i) => textOf(i.id),
      set: (r, i: DraftItem) => (i.id = requireField(r, 'id')),
    },
    {
      header: 'prompt',
      get: (i) => textOf(i.prompt),
      set: (r, i) => (i.prompt = requireField(r, 'prompt')),
    },
    {
      header: 'truth',
      get: (i) => textOf(i.truth),
      set: (r, i) => (i.truth = requireField(r, 'truth')),
    },
    {
      header: 'placeholders',
      get: (i) => joinMulti(asStrings(i.placeholders)),
      set: (r, i) => (i.placeholders = splitMulti(r.placeholders ?? '')),
    },
    {
      header: 'category',
      get: (i) => textOf(i.category),
      set: (r, i: DraftItem) => {
        const value = (r.category ?? '').trim();
        if (value) i.category = value;
      },
    },
  ],
  survey: [
    {
      header: 'id',
      get: (i) => textOf(i.id),
      set: (r, i: DraftItem) => (i.id = requireField(r, 'id')),
    },
    {
      header: 'prompt',
      get: (i) => textOf(i.prompt),
      set: (r, i) => (i.prompt = requireField(r, 'prompt')),
    },
    {
      // Answers are the awkward one: a nested array of objects. The encoding is deliberately flat —
      // `text:points:aliases` per answer, answers separated by ` | ` — because a spreadsheet has no
      // way to show a nested structure and this at least stays editable by hand.
      header: 'answers',
      get: (i) =>
        joinMulti(
          asAnswers(i.answers).map(
            (a) => `${textOf(a.text)}:${textOf(a.points)}:${asStrings(a.aliases).join(';')}`,
          ),
        ),
      set: (r, i) =>
        (i.answers = splitMulti(r.answers ?? '').map((entry, index) => {
          const [text = '', points = '', aliases = ''] = entry.split(':');
          if (text.trim() === '') throw new Error(`Answer ${String(index + 1)} has no text`);
          return {
            // Answer ids are derived, not imported: the CSV format has no place for them, and a
            // stable derivation keeps an export-then-import a no-op.
            id: `${i.id ?? 'item'}-a${String(index + 1)}`,
            text: text.trim(),
            points: Number(points.trim() || '0'),
            aliases: aliases
              .split(';')
              .map((a) => a.trim())
              .filter((a) => a !== ''),
          };
        })),
    },
  ],
  draw: [
    {
      header: 'id',
      get: (i) => textOf(i.id),
      set: (r, i: DraftItem) => (i.id = requireField(r, 'id')),
    },
    {
      header: 'word',
      get: (i) => textOf(i.word),
      set: (r, i) => (i.word = requireField(r, 'word')),
    },
    {
      header: 'tier',
      get: (i) => textOf(i.tier),
      set: (r, i) => (i.tier = Number(requireField(r, 'tier'))),
    },
  ],
};

export function csvHeaderFor(gameId: string): string[] | null {
  return COLUMNS[gameId]?.map((c) => c.header) ?? null;
}

/** Serialises a pack's items to CSV, with a header row. */
export function exportPackCsv(gameId: string, items: Record<string, unknown>[]): string {
  const columns = COLUMNS[gameId];
  if (!columns) throw new Error(`Game "${gameId}" has no CSV format`);
  const header = columns.map((c) => escapeCsvField(c.header)).join(',');
  const lines = items.map((item) => columns.map((c) => escapeCsvField(c.get(item))).join(','));
  // CRLF: Excel on Windows treats a bare LF in a quoted field as a line break and mis-merges rows.
  return [header, ...lines].join('\r\n');
}

export type CsvImportResult =
  { ok: true; items: unknown[] } | { ok: false; errors: PackValidationError[] };

/**
 * Imports CSV into validated items.
 *
 * Two kinds of error are reported in the same shape as schema validation so the editor can show them
 * inline against the offending row: a missing column (reported once, against the whole import) and a
 * row that fails its game's schema.
 */
export function importPackCsv(gameId: string, text: string): CsvImportResult {
  if (!isPackGame(gameId)) {
    return { ok: false, errors: [{ index: -1, path: 'gameId', message: 'Unknown game' }] };
  }
  const columns = COLUMNS[gameId];
  if (!columns) {
    return { ok: false, errors: [{ index: -1, path: 'gameId', message: 'Unknown game' }] };
  }
  const rows = parseCsv(text);
  const headerRow = rows[0];
  if (!headerRow) {
    return { ok: false, errors: [{ index: -1, path: '', message: 'The file is empty' }] };
  }
  const headers = headerRow.map((h) => h.trim());
  // Only *required* columns are enforced here; the schema catches the rest with better messages.
  const required = columns.filter((c) => c.header !== 'explanation' && c.header !== 'category');
  const missingRequired = required.filter((c) => !headers.includes(c.header));
  if (missingRequired.length > 0) {
    // All of them, not the first: someone with a wrong template wants to know the whole diff once.
    return {
      ok: false,
      errors: missingRequired.map((c) => ({
        index: -1,
        path: c.header,
        message: `Missing required column "${c.header}"`,
      })),
    };
  }

  const items: unknown[] = [];
  const errors: PackValidationError[] = [];
  rows.slice(1).forEach((cells, rowIndex) => {
    const record: Record<string, string> = {};
    headers.forEach((header, i) => {
      record[header] = cells[i] ?? '';
    });
    const item: DraftItem = {};
    try {
      for (const column of columns) column.set(record, item);
      items.push(item);
    } catch (error) {
      errors.push({
        index: rowIndex,
        path: '',
        message: error instanceof Error ? error.message : 'Could not read this row',
      });
    }
  });

  if (errors.length > 0) return { ok: false, errors };
  // Shape check against the game's own schema, so an import cannot be looser than the editor.
  const validated = validatePackItems(gameId, items);
  if (!validated.ok) return { ok: false, errors: validated.errors };
  return { ok: true, items: validated.items };
}

/** Re-exported for the editor's inline error display. */
export const PACK_SCHEMAS = ITEM_SCHEMAS;
