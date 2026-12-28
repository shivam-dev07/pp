import { readFileSync } from 'node:fs';
import './test-featured.mjs';

function verifyCards(html) {
  const cards = [...html.split('<script>')[0].matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/g)];
  if (cards.length !== 11) throw new Error('Expected eleven game cards');
  cards.forEach(([, card], index) => {
    const text = card.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const links = [...card.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>/g)];
    const closes = card.match(/<\/a>/g) ?? [];
    const expected = index < 6 ? 0 : 1;
    if (/[\x60{}]|\b(?:class|className|href)\s*=|\bundefined\b/.test(text)) {
      throw new Error('Visible template markup on card ' + (index + 1));
    }
    if (links.length !== expected || closes.length !== expected ||
        (expected && links[0][1] !== '#play-' + (index - 6)) ||
        (!expected && /\bTry\b/.test(text))) {
      throw new Error('Unexpected link on card ' + (index + 1));
    }
  });
}

for (const file of ['party.html', 'nightshift.html']) {
  verifyCards(readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
}
console.log('Both previews passed the eleven-card check.');
