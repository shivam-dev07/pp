import { describe, expect, it } from 'vitest';

import { editDistance, err, foldText, ok, rankStandings } from '../src/index.js';

describe('shared engine helpers', () => {
  it('ok/err construct discriminated results', () => {
    expect(ok(3)).toEqual({ ok: true, value: 3 });
    expect(err('X', 'msg')).toEqual({ ok: false, code: 'X', message: 'msg' });
  });

  it('ranks descending, ties share a rank but order by cumulative time', () => {
    const standings = rankStandings([
      { playerId: 'a', name: 'Ada', team: null, score: 100, tiebreak: 500 },
      { playerId: 'b', name: 'Bo', team: null, score: 100, tiebreak: 200 },
      { playerId: 'c', name: 'Cy', team: null, score: 50, tiebreak: 100 },
    ]);
    // Competition ranking: b answers earlier so is listed first, but both share rank 1.
    expect(standings.map((s) => [s.playerId, s.rank])).toEqual([
      ['b', 1],
      ['a', 1],
      ['c', 3],
    ]);
  });

  it('folds text for comparisons', () => {
    expect(foldText('  Café  Bar!! ')).toBe('cafe bar');
    expect(foldText('MUMBAI')).toBe('mumbai');
  });

  it('edit distance respects a bound', () => {
    expect(editDistance('kitten', 'sitting')).toBe(3);
    expect(editDistance('a', 'b', 0)).toBe(1);
    expect(editDistance('kitten', 'sitting', 1)).toBe(2);
  });
});
