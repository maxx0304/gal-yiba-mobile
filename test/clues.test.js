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
  it('年份範圍取交集', () => {
    expect(clueFor('releaseYear', [guess({ releaseYear: 2005 }), guess({ releaseYear: 2012 })])).toMatchObject({ state: 'narrowed', yes: ['2006 – 2007'] });
    expect(clueFor('releaseYear', [guess({ releaseYear: 2004 })]).yes).toEqual(['2007 以上']);
  });
  it('猜中就確定', () => expect(clueFor('releaseYear', [guess({ releaseYear: 2007 })])).toMatchObject({ state: 'solved', yes: ['2007'] }));
  it('髮色分出有的和沒有的', () => {
    expect(clueFor('heroineHairColor', [guess({ heroineHairColor: ['pink', 'black'] })])).toMatchObject({ state: 'narrowed', yes: ['粉'], no: ['黑'] });
  });
  it('開發商不中就排除', () => expect(clueFor('developer', [guess({ developer: ['Leaf'] })])).toMatchObject({ state: 'excluded', no: ['Leaf'] }));
  it('票數分檔收斂', () => {
    expect(clueFor('vndbVoteCount', [guess({ vndbVoteCount: 100 })]).yes).toEqual(['500 票以上']);
    expect(clueFor('vndbVoteCount', [guess({ vndbVoteCount: 100 }), guess({ vndbVoteCount: 9000 })])).toMatchObject({ state: 'solved', yes: ['2,500–3,999 票'] });
  });
  it('時長用排除法', () => expect(clueFor('playtime', [guess({ playtime: 'very_long' })])).toMatchObject({ state: 'solved', yes: ['長篇'] }));
  it('分級猜錯就是另一種', () => expect(clueFor('ageRating', [guess({ ageRating: 'restricted' })])).toMatchObject({ state: 'solved', yes: ['全年齡'] }));
});
