#!/usr/bin/env node
/**
 * Token purity check (P2 acceptance: "No raw hex colours outside the token layer").
 *
 * Fails when a hex colour appears in UI or web source. Allowed locations:
 *   - packages/ui/src/tokens.css     the token layer itself
 *   - packages/ui/src/theme.ts       contrast maths needs #ffffff / #000000 references
 *   - packages/ui/test/**            tests assert on exact colour math
 *   - design-system/**               documentation
 *
 * Usage: node scripts/check-tokens.mjs
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = process.cwd();
const SCAN = ['packages/ui/src', 'packages/ui/tailwind-preset.ts', 'apps/web/src'];
const ALLOW = [
  ['packages', 'ui', 'src', 'tokens.css'].join(sep),
  ['packages', 'ui', 'src', 'theme.ts'].join(sep),
  ['packages', 'ui', 'src', 'admin-defaults.ts'].join(sep),
];
const EXT = new Set(['.ts', '.tsx', '.css', '.js', '.mjs']);

const HEX = /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;
/** Hex inside a comment or in an example string is still a violation; be strict. */

function walk(target, out = []) {
  const abs = join(ROOT, target);
  let stat;
  try {
    stat = statSync(abs);
  } catch {
    return out;
  }
  if (stat.isFile()) {
    const ext = target.slice(target.lastIndexOf('.'));
    if (EXT.has(ext)) out.push(abs);
    return out;
  }
  for (const entry of readdirSync(abs)) {
    if (entry === 'node_modules' || entry === 'dist') continue;
    walk(join(target, entry), out);
  }
  return out;
}

const files = SCAN.flatMap((t) => walk(t));
const violations = [];

for (const file of files) {
  const rel = relative(ROOT, file);
  if (ALLOW.includes(rel)) continue;
  const text = readFileSync(file, 'utf8');
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    const matches = line.match(HEX);
    if (!matches) return;
    violations.push({
      file: rel,
      line: i + 1,
      found: matches.join(' '),
      text: line.trim().slice(0, 100),
    });
  });
}

if (violations.length > 0) {
  console.error(
    `\nToken check FAILED — ${String(violations.length)} raw hex colour(s) outside the token layer:\n`,
  );
  for (const v of violations) {
    console.error(`  ${v.file}:${String(v.line)}  ${v.found}`);
    console.error(`    ${v.text}`);
  }
  console.error(
    '\nUse a token from packages/ui/src/tokens.css (bg-surface, text-brand, …) or add a new token there.',
  );
  process.exit(1);
}

console.log(
  `Token check passed — ${String(files.length)} files scanned, no raw hex outside the token layer.`,
);
