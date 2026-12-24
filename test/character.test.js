import { describe, expect, it } from 'vitest';
import * as R from '../js/room.js';
import { toCharacter, compareCharacter, characterGuess, mergeTags, CHAR_KEYS } from '../js/character.js';
import { workTags, HEROINE_WORDS } from '../js/styles.js';
import { clueFor } from '../js/clues.js';
import { demo } from './fixtures.js';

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
    expect(c).toMatchObject({ sex: '女', role: '主要角色', hair: ['白'], eyes: ['藍'], developer: ['Yuzusoft'], traits: ['遥 そら', '17 歲', '155 cm', '巫女', '溫柔', '馬尾'] });
  });
  it('登場作品不重複、不含劇透登場', () => {
    expect(c).toMatchObject({ appearances: 2, debutYear: 2016, latestYear: 2020, topRating: 8, workIds: ['v1', 'v2'] });
  });
  it('比較：數值接近與方向、清單部分命中', () => {
    const answer = toCharacter(raw('c2', { age: 18, height: 170, traits: [trait('White', 'Hair'), trait('Miko', 'Role'), trait('Maid', 'Role')] }));
    const r = Object.fromEntries(compareCharacter(c, answer).map(x => [x.key, x]));
    expect(r.age).toBeUndefined();
    expect(r.hair.status).toBe('exact');
    expect(r.traits).toMatchObject({ status: 'partial', overlap: ['巫女'] });
    expect(r.developer.status).toBe('exact');
    const g = characterGuess(c, answer, 1, CHAR_KEYS);
    expect(g.titleStatus).toBe('partial');
    expect(toCharacter(raw('c9', { age: null, height: null })).traits.join()).not.toMatch(/歲|cm/);
    expect(clueFor('traits', [g]).yes).toContain('巫女');
  });
});

describe('同系列', () => {
  const answer = toCharacter(raw('c1', { vns: [vn('v1')] }), [], { v1: ['v2'] });
  const guessOf = (id, works, relations) => characterGuess(toCharacter(raw(id, { vns: works }), [], relations), answer, 1, CHAR_KEYS);
  it('同一部作品：標出作品名稱', () => {
    expect(guessOf('c2', [vn('v1'), vn('v9')])).toMatchObject({ titleStatus: 'partial', sameWork: true, related: ['v1'] });
  });
  it('沒有共同作品但在同一系列（續作、外傳）也算', () => {
    expect(guessOf('c3', [vn('v2')], { v2: ['v1'] })).toMatchObject({ titleStatus: 'partial', sameWork: false, related: ['v2'] });
    expect(guessOf('c4', [vn('v3')], { v3: ['v2'] })).toMatchObject({ titleStatus: 'partial', related: ['v3'] });
  });
  it('Bangumi 上共同出場（動畫合作）也算，並列進標籤', () => {
    const who = (id, work) => toCharacter(raw(id, { vns: [vn(work)] }), [], {}, null, [{ id: 9, title: '鍵等' }]);
    const g = characterGuess(who('c6', 'v7'), who('c7', 'v8'), 1, CHAR_KEYS);
    expect(g).toMatchObject({ titleStatus: 'partial', related: ['鍵等'] });
    expect(g.comparison.find(r => r.key === 'traits').overlap).toContain('《鍵等》');
  });
  it('不相干的作品不算', () => expect(guessOf('c5', [vn('v7')], { v7: ['v8'] })).toMatchObject({ titleStatus: 'miss', related: [] }));
});

describe('作品性質', () => {
  const tag = (id, rating, spoiler = 0) => ({ id, name: id, rating, spoiler, category: 'cont' });
  it('合併出場作品的標籤，主角作品權重較高，劇透的不算', () => {
    const works = [{ id: 'v1', role: 'side' }, { id: 'v2', role: 'primary' }];
    const out = mergeTags(works, [{ id: 'v1', tags: [tag('g1', 3), tag('g9', 3, 2)] }, { id: 'v2', tags: [tag('g2', 2)] }]);
    expect(out.map(t => t.id)).toEqual(['g2', 'g1']);
  });
});

describe('作品性質不混入女主屬性', () => {
  it('白髮、雙馬尾這類不算作品性質', () => {
    expect(['白髮', '雙馬尾', '傲嬌'].every(t => HEROINE_WORDS.has(t))).toBe(true);
    expect(HEROINE_WORDS.has('奇幻')).toBe(false);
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
    expect(room.rules.comparisonKeys).toEqual(R.WORK_KEYS);
    expect([...R.WORK_KEYS, ...CHAR_KEYS].filter(k => /VoteCount|popularity/.test(k))).toEqual([]);
  });
});

describe('猜作品的標籤', () => {
  const t = (id, name, score = 2, patch = {}) => ({ id, name, score, spoilerLevel: 0, category: 'cont', ...patch });
  it('類型排最前面、其餘全部列出；劇透與色情標籤不列', () => {
    const tags = workTags(
      [t('g96', 'Romance', 2.9), t('g47', 'School Life', 2.5), t('g596', 'Nakige', 2, { category: 'tech' }), t('g201', "Protagonist's Childhood Friend as a Heroine"),
        t('g105', 'Science Fiction'), t('g19', 'Mystery', 3, { spoilerLevel: 2 }), t('g214', 'Nukige', 3, { category: 'ero' })],
      [{ name: '废萌', count: 3 }, { name: '剧情', count: 2 }, { name: '催泪', count: 1 }],
    );
    expect(tags.slice(0, 3)).toEqual(['泣系', '萌系', '劇情作']);
    expect(tags.slice(3).sort()).toEqual(['恋爱', '校园', '科幻', '青梅竹馬'].sort());
  });
  it('劇情作、萌系、泣系可以同時成立', () => {
    const tags = workTags([t('g147', 'Drama', 2.5), t('g142', 'Slice of Life Comedy', 2), t('g596', 'Nakige', 2.8, { category: 'tech' })]);
    expect(tags.filter(x => ['劇情作', '萌系', '泣系'].includes(x))).toEqual(['泣系', '劇情作', '萌系']);
  });
  it('題材類型排最前面，裡面兩邊都有的優先', () => {
    expect(workTags([t('g2', 'Fantasy', 1.6), t('g105', 'Science Fiction', 3)], [{ name: '奇幻', count: 5 }, { name: '推理', count: 900 }]))
      .toEqual(['奇幻', '科幻', '推理']);
  });
  it('猜測卡照重要度列前 20 個，後面的猜中才出現', () => {
    const room = R.createRoom('ABCDE', 'solo');
    R.join(room, 'secret-key-0', '我');
    const guessTags = Array.from({ length: 30 }, (_, i) => `標${i}`);
    R.startMatch(room, demo('v1', { allTags: ['標3', '標25', '別的'] }), 1000);
    R.guess(room, 'p1', demo('v2', { allTags: guessTags }), 2000);
    const r = R.viewFor(room, 'p1', 3000).game.guesses[0].comparison.find(c => c.key === 'tags');
    expect(r).toMatchObject({ status: 'partial', overlap: ['標3', '標25'] });
    expect(r.guessValue).toEqual([...guessTags.slice(0, 20), '標25']);
  });
});
