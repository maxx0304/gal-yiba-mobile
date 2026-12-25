import { afterEach, beforeEach, expect, test } from 'vitest';
import { snap, clearSnapshot, snapWorks, progress, onProgress } from '../js/snapshot.js';
import { api, clearCache, resetIndex, fetchVisualNovel, fetchStory, pickAnswerId, searchList, searchCharacters, searchKey } from '../js/vndb.js';
import { bgm } from '../js/bangumi.js';
import { fetchCharacter, workCharacters } from '../js/character.js';

const work = (n, title, allAges = false) => ({
  id: `v${n}`, title, displayTitle: title, originalTitle: title, cover: null, allAges,
  find: { names: [searchKey(title)], tags: [], makers: ['p1'], devs: ['key'], dev: 'Key', sub: '2004，Key' },
});
const works = [work(1, 'クラナド', true), work(2, 'リライト'), work(3, 'エアー', true), work(67, 'カノン')];
const name = (id, title, roma, vid, w, zh) => [id, title, roma, vid, w, null, searchKey(title), searchKey(roma), searchKey(zh)];
const FILES = {
  works, makers: { companies: [['p1', 'Key', null, ['key', '键社']]], staff: [] }, names: [name('c1', '古河 渚', 'Furukawa Nagisa', 'v1', 'クラナド'), name('c2', '神尾 観鈴', 'Kamio Misuzu', 'v3', 'エアー', '神尾观铃')],
  'cast/1': { v1: [{ id: 'c1', title: '古河 渚', image: null, rank: 1 }, { id: 'c9', title: '藤林 杏', image: null, rank: 1 }] },
  'people/1': { c1: { id: 'c1', title: '古河 渚', appears: [{ id: 51, title: 'CLANNAD' }] } },
};
const real = [snap.fetch, api.fetch, bgm.fetch];
let asked, files;
beforeEach(() => {
  asked = 0; files = FILES;
  snap.fetch = async url => { const f = files[/data\/(.+)\.json/.exec(url)[1]]; return { ok: !!f, json: async () => f }; };
  api.fetch = async () => { asked++; return { ok: true, json: async () => ({ results: [{ id: 'v900', title: '外面的作品' }], more: false }) }; };
  bgm.fetch = async () => ({ ok: false });
  clearSnapshot(); clearCache(); resetIndex();
});
afterEach(() => { [snap.fetch, api.fetch, bgm.fetch] = real; clearSnapshot(); clearCache(); resetIndex(); });

test('熱門作品的抽題、資料、角色都不問 VNDB', async () => {
  for (let i = 0; i < 20; i++) expect(['v1', 'v2']).toContain(await pickAnswerId({}, 2));
  for (let i = 0; i < 20; i++) expect(['v1', 'v3']).toContain(await pickAnswerId({ allAgesOnly: true }, 2));
  expect(await pickAnswerId({}, 2, [], ['v1'])).toBe('v2');
  const vn = await fetchVisualNovel('v1');
  expect(vn).toMatchObject({ displayTitle: 'クラナド', summary: '', tagDetails: [] });
  expect(vn.find).toBeUndefined();
  expect((await workCharacters('v1')).map(c => c.id)).toEqual(['c1', 'c9']);
  const c = await fetchCharacter('c1');
  expect(c).toMatchObject({ title: '古河 渚', appears: [{ id: 51 }] });
  expect(asked).toBe(0);
  // 介紹點開才查
  expect(await fetchStory(vn)).toEqual({ summary: '', summaryLang: 'en' });
  expect(asked).toBe(1);
});

test('搜尋先用題庫，玩家要求才往外查', async () => {
  const r = await searchList('くらな');
  expect(r.items.map(x => x.id)).toEqual(['v1']);
  expect(r.ask).toBe(true);
  // 公司的中文別名
  expect((await searchList('键社')).items.length).toBe(4);
  expect((await searchCharacters('ふるかわ')).items.map(x => x.key)).toEqual(['c1']);
  // 打作品名列出那部的角色
  expect((await searchCharacters('クラナド')).items.map(x => x.key)).toEqual(['c1', 'c9']);
  // 中文名繁簡都行
  expect((await searchCharacters('神尾觀鈴')).items.map(x => x.key)).toEqual(['c2']);
  // 打錯一個字
  expect((await searchCharacters('furukawa nagisu')).items[0].key).toBe('c1');
  expect(asked).toBe(0);
  await r.extra();
  expect(asked).toBeGreaterThan(0);
});

test('快照沒有的，或出題範圍超出快照，才問 VNDB', async () => {
  expect(await pickAnswerId({ includeOtome: true }, 2)).toBe('v900');
  expect(await pickAnswerId({}, 1024)).toBe('v900');
  expect(asked).toBe(2);
});

test('快照抓不到時整個退回 API，之後會再試', async () => {
  files = {};
  expect(await pickAnswerId({}, 2)).toBe('v900');
  files = FILES;
  expect(['v1', 'v2']).toContain(await pickAnswerId({}, 2));
});

test('下載進度：邊收邊回報，載完是 100%，失敗會標出來', async () => {
  const seen = [];
  onProgress(() => seen.push(progress(['works']).ratio));
  const text = new TextEncoder().encode(JSON.stringify(works));
  snap.fetch = async () => new Response(new ReadableStream({ start(c) { c.enqueue(text.slice(0, 50)); c.enqueue(text.slice(50)); c.close(); } }));
  expect((await snapWorks()).length).toBe(4);
  expect(seen.length).toBe(3);
  expect(seen[0]).toBeLessThan(seen[1]);
  expect(seen[2]).toBe(1);
  clearSnapshot();
  snap.fetch = async () => { throw new Error('斷線'); };
  expect(await snapWorks()).toBe(null);
  expect(progress(['works']).failed).toBe(true);
});
