import { describe, expect, it } from 'vitest';
import * as R from '../js/room.js';
import { toCharacter, compareCharacter, characterGuess, CHAR_KEYS } from '../js/character.js';
import { workTags } from '../js/styles.js';
import { clueFor } from '../js/clues.js';

const vn = (id, patch = {}) => ({ id, role: 'primary', spoiler: 0, title: id, released: '2016-07-29', rating: 76, votecount: 5000, developers: [{ name: 'Yuzusoft' }], ...patch });
const trait = (name, group_name, patch = {}) => ({ name, group_name, spoiler: 0, sexual: false, lie: false, ...patch });
const raw = (id, patch = {}) => ({
  id, name: 'Yoshino', original: '芳乃', sex: ['f', 'f'], age: 17, height: 155,
  image: { url: 'https://t.vndb.org/x.jpg', sexual: 0, violence: 0 },
  traits: [trait('White', 'Hair'), trait('Ponytail', 'Hair'), trait('Blue', 'Eyes'), trait('Miko', 'Role'), trait('Kind', 'Personality'),
    trait('Wife', 'Role', { spoiler: 2 }), trait('Kind', 'Subject of (Sexual)', { sexual: true })],
  vns: [vn('v1')], ...patch,
});

describe('角色資料', () => {
  const c = toCharacter(raw('c1', { vns: [vn('v1'), vn('v1'), vn('v2', { released: '2020-01-01', votecount: 10, rating: 80 }), vn('v3', { spoiler: 1 })] }), [{ original: '遥 そら' }]);
  it('只用非劇透、非性相關的特徵，翻成中文', () => {
    expect(c).toMatchObject({ sex: '女', role: '主要角色', hair: ['白'], eyes: ['藍'], traits: ['馬尾', '巫女', '溫柔'], voice: ['遥 そら'] });
  });
  it('登場作品不重複、不含劇透登場', () => {
    expect(c).toMatchObject({ appearances: 2, debutYear: 2016, latestYear: 2020, topRating: 8, popularity: 5000, workIds: ['v1', 'v2'] });
  });
  it('比較：數值接近與方向、清單部分命中', () => {
    const answer = toCharacter(raw('c2', { age: 18, height: 170, traits: [trait('White', 'Hair'), trait('Miko', 'Role'), trait('Maid', 'Role')] }));
    const r = Object.fromEntries(compareCharacter(c, answer).map(x => [x.key, x]));
    expect(r.age).toMatchObject({ status: 'partial', direction: 'higher' });
    expect(r.height).toMatchObject({ status: 'miss', direction: 'higher' });
    expect(r.hair.status).toBe('exact');
    expect(r.traits).toMatchObject({ status: 'partial', overlap: ['巫女'] });
    expect(r.traits.guessValue[0]).toBe('巫女');
    expect(r.voice.status).toBe('unknown');
    const g = characterGuess(c, answer, 1, CHAR_KEYS);
    expect(g.titleStatus).toBe('partial');
    expect(clueFor('age', [g]).yes[0]).toBe('18 歲 – 19 歲');
    expect(clueFor('traits', [g]).yes).toContain('巫女');
  });
});

describe('猜角色的房間', () => {
  const T = 1_000_000;
  const answer = toCharacter(raw('c1'));
  const same = toCharacter(raw('c2', { age: 30 }));
  const other = toCharacter(raw('c3', { vns: [vn('v9')] }));
  it('猜中得分、同作品 1 分，公布答案前拿不到答案', () => {
    const room = R.createRoom('ABCDE');
    const [a, b] = ['房主', '小明'].map((n, i) => R.join(room, `secret-key-${i}`, n).id);
    R.setRules(room, { subject: 'char' });
    expect(room.rules.comparisonKeys).toEqual(CHAR_KEYS);
    R.startMatch(room, answer, T);
    R.guess(room, b, same, T + 1);
    R.guess(room, a, other, T + 2);
    expect(R.viewFor(room, a, T + 3).round.answer).toBeNull();
    expect(() => R.guess(room, a, other, T + 4)).toThrow('猜過了');
    R.guess(room, a, answer, T + 5);
    R.expire(room, T + 10_000_000);
    expect(room.scores[b]).toBe(1);
    expect(room.scores[a]).toBeGreaterThan(1);
    expect(R.viewFor(room, b, T).round.answer).toMatchObject({ displayTitle: '芳乃', works: ['v1'] });
    R.toLobby(room);
    R.setRules(room, { subject: 'work' });
    expect(room.rules.comparisonKeys).toContain('tags');
  });
});

describe('猜作品的標籤', () => {
  const t = (id, name, score = 2, patch = {}) => ({ id, name, score, spoilerLevel: 0, category: 'cont', ...patch });
  it('類型有幾種列幾種，再補題材；劇透與色情標籤不列', () => {
    const tags = workTags(
      [t('g96', 'Romance', 2.9), t('g47', 'School Life', 2.5), t('g596', 'Nakige', 2, { category: 'tech' }), t('g19', 'Mystery', 3, { spoilerLevel: 2 }), t('g214', 'Nukige', 3, { category: 'ero' })],
      [{ name: '废萌', count: 3 }, { name: '剧情', count: 2 }, { name: '催泪', count: 1 }],
    );
    expect(tags).toEqual(['泣系', '萌系', '劇情作', '恋爱', '校园']);
  });
  it('兩邊都有的排前面，再照標記人數', () => {
    const tags = workTags([t('g2', 'Fantasy', 1.6), t('g47', 'School Life', 3)], [{ name: '奇幻', count: 5 }, { name: '治愈', count: 900 }, { name: '悬疑', count: 20 }]);
    expect(tags).toEqual(['奇幻', '治愈', '悬疑', '校园']);
  });
  it('VNDB 的日常喜劇只在不是泣系／鬱系時推測為萌系', () => {
    expect(workTags([t('g142', 'Slice of Life Comedy')])).toContain('萌系');
    expect(workTags([t('g142', 'Slice of Life Comedy'), t('g596', 'Nakige')])).not.toContain('萌系');
  });
  it('沒有 Bangumi 標籤時只用 VNDB', () => {
    expect(workTags([t('g693', 'Utsuge'), t('g2', 'Fantasy')])).toEqual(['鬱系', '奇幻']);
  });
});
