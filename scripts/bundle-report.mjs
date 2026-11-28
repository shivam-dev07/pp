// Breaks the current app bundle down by npm package to show what dominates the entry chunk.
// Run after a web build: `pnpm build && node scripts/lighthouse-bundle.mjs`
import { readdirSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const dist = new URL('../apps/web/dist/assets/', import.meta.url);

// Discover the entry chunk: the largest JS file that is not the lazily-loaded styleguide chunk.
const candidates = readdirSync(dist)
  .filter((f) => f.endsWith('.js') && !f.includes('styleguide'))
  .map((f) => ({ name: f, size: readFileSync(new URL(f, dist)).length }))
  .sort((a, b) => b.size - a.size);
const entry = candidates[0];
if (!entry) throw new Error('no entry chunk found — run `pnpm build` first');

const js = readFileSync(new URL(entry.name, dist), 'utf8');
const map = JSON.parse(readFileSync(new URL(`${entry.name}.map`, dist), 'utf8'));

console.log(
  `${entry.name}: ${(js.length / 1024).toFixed(1)} kB raw, ${(gzipSync(js).length / 1024).toFixed(1)} kB gzip\n`,
);

// Attribute each source file's size to its workspace package or npm package.
const byPackage = new Map();
for (let i = 0; i < map.sources.length; i++) {
  const source = map.sources[i];
  const content = map.sourcesContent?.[i] ?? '';
  const npm =
    /node_modules\/\.pnpm\/([^/]+)\//.exec(source) ?? /node_modules\/([^/]+)\//.exec(source);
  const pkg = npm
    ? npm[1].replace(/@[\d.]+.*$/, '')
    : /[\\/]apps[\\/]|[\\/]packages[\\/]/.test(source)
      ? '(our code)'
      : '(local)';
  byPackage.set(pkg, (byPackage.get(pkg) ?? 0) + content.length);
}

for (const [pkg, bytes] of [...byPackage.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)) {
  console.log(`  ${String(Math.round(bytes / 1024)).padStart(5)} kB  ${pkg}`);
}

if (byPackage.has('zod')) {
  console.log(
    '\nWARNING: zod is in the client bundle. Import from @party/protocol/runtime instead of the root (DECISIONS D-028).',
  );
  process.exitCode = 1;
}
