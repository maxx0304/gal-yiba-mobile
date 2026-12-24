import { describe, expect, it } from 'vitest';
import { roundScores } from '../js/scoring.js';

const game = (tries, series = false) => ({
  guesses: Array.from({ length: tries }, (_, i) => ({ titleStatus: series && i === 0 ? 'partial' : 'miss' })),
});
const points = (args) => Object.fromEntries(Object.entries(roundScores({ maxGuesses: 8, ...args })).map(([k, v]) => [k, v.points]));

describe('計分', () => {
  it('直接結束：基本 2，越早猜中加越多', () => {
    const at = tries => points({ games: { a: game(tries) }, solvers: ['a'], afterHit: 'end' }).a;
    expect([1, 2, 3, 4, 5, 8].map(at)).toEqual([14, 4, 4, 3, 2, 2]);
  });
  it('繼續猜：依先後給基本分', () => {
    const games = { a: game(1), b: game(1), c: game(1) };
    expect(points({ games, solvers: ['b', 'c', 'a'], afterHit: 'continue' })).toEqual({ b: 15, c: 14, a: 13 });
  });
  it('沒猜中但猜到同系列 1 分；猜中的人不另外加', () => {
    const games = { a: game(2, true), b: game(3, true), c: game(2) };
    expect(points({ games, solvers: ['a'], afterHit: 'end' })).toEqual({ a: 4, b: 1 });
  });
});
