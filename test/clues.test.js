import { describe, expect, it } from 'vitest';
import { clueFor } from '../js/clues.js';
import { compareGuess } from '../js/core/comparison.js';
import { demo } from './fixtures.js';
import { tighten } from '../js/room.js';

const keys = ['releaseYear', 'developer', 'heroineHairColor', 'vndbVoteCount', 'playtime', 'ageRating'];
const answer = demo('v1', { releaseYear: 2007, developer: ['Key'], heroineHairColor: ['pink', 'blue'], vndbVoteCount: 3000, playtime: 'long', ageRating: 'all_ages' });
const guess = patch => ({ comparison: compareGuess(demo('v9', patch), answer, keys).map(r => tighten(r, answer)) });

describe('線索板', () => {
  it('沒猜過就沒有線索', () => expect(clueFor('releaseYear', []).state).toBe('none'));
  it('有方向就給範圍，新線索讓範圍收窄', () => {
    const answer2000 = demo('v1', { releaseYear: 2000 });
    const g = year => ({ comparison: compareGuess(demo('v9', { releaseYear: year }), answer2000, keys).map(r => tighten(r, answer2000)) });
    expect(clueFor('releaseYear', [g(2003)])).toMatchObject({ state: 'narrowed', yes: ['2003 以下'] });
    expect(clueFor('releaseYear', [g(2003), g(1998)])).toMatchObject({ state: 'narrowed', yes: ['1998 – 2000'] });
  });
  it('猜中就確定', () => expect(clueFor('releaseYear', [guess({ releaseYear: 2007 })])).toMatchObject({ state: 'solved', yes: ['2007'] }));
  it('髮色分出有的和沒有的', () => {
    expect(clueFor('heroineHairColor', [guess({ heroineHairColor: ['pink', 'black'] })])).toMatchObject({ state: 'narrowed', yes: ['粉'], no: ['黑'] });
  });
  it('開發商不中就排除', () => expect(clueFor('developer', [guess({ developer: ['Leaf'] })])).toMatchObject({ state: 'excluded', no: ['Leaf'] }));
  it('票數分檔收斂', () => {
    expect(clueFor('vndbVoteCount', [guess({ vndbVoteCount: 100 })]).yes).toEqual(['250 票以上']);
  });
  it('時長往答案那一邊收窄', () => expect(clueFor('playtime', [guess({ playtime: 'very_long' })])).toMatchObject({ state: 'narrowed', yes: ['長篇'] }));
  it('分級猜錯只記灰色', () => expect(clueFor('ageRating', [guess({ ageRating: 'restricted' })])).toMatchObject({ state: 'excluded', yes: [], no: ['限制級'] }));
});
