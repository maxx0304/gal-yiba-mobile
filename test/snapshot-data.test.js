// 檢查隨網頁附上的真實題庫（data/）。每次重新產生後都要通過才能上線
import { readFileSync, existsSync } from 'node:fs';
import { runInThisContext } from 'node:vm';
import { afterAll, beforeAll, expect, test } from 'vitest';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const data = name => JSON.parse(read(`data/${name}.json`));
let V, C, L, asked = 0, real;
beforeAll(async () => {
  globalThis.window = globalThis;
  for (const f of ['vendor/opencc-t2cn.js', 'js/cc-simplified.js', 'vendor/opencc-cn2t.js', 'js/cc-traditional.js']) runInThisContext(read(f));
  const { snap, clearSnapshot } = await import('../js/snapshot.js');
  const { bgm } = await import('../js/bangumi.js');
  V = await import('../js/vndb.js'); C = await import('../js/character.js'); L = await import('../js/lookup.js');
  clearSnapshot(); V.clearCache(); V.resetIndex();
  real = [snap, bgm];
  snap.fetch = async url => { const p = `data/${/data\/(.+)\.json/.exec(url)[1]}.json`; return { ok: existsSync(new URL(`../${p}`, import.meta.url)), json: async () => JSON.parse(read(p)) }; };
  V.api.fetch = bgm.fetch = async () => { asked++; throw new Error('不該連網'); };
});
afterAll(() => expect(asked).toBe(0));

test('每部作品都有完整資料，每位能出題的角色都查得到', async () => {
  const works = data('works');
  expect(works.length).toBe(1024);
  let main = 0;
  for (const w of works) {
    expect(w.displayTitle && w.find.names.length && w.find.sub !== undefined).toBeTruthy();
    expect('summary' in w).toBe(false);
    for (const c of await C.workCharacters(w.id)) if (c.rank <= 1) { main++; expect((await C.fetchCharacter(c.id)).title).toBe(c.title); }
  }
  expect(main).toBeGreaterThan(4000);
  expect(works.filter(w => w.allTags?.length >= 5).length).toBeGreaterThan(820);
});

test('圖片只引用 VNDB 圖床', () => {
  const urls = JSON.stringify([data('works'), data('names')]).match(/https?:[^"]+/g);
  expect(new Set(urls.map(u => new URL(u).host))).toEqual(new Set(['t.vndb.org']));
});

test('搜作品：中文、日文、羅馬字、公司別名、打錯字', async () => {
  const first = async q => (await V.searchList(q)).items.map(x => x.id);
  expect((await first('クラナド'))[0]).toBe('v4');
  expect((await first('clannad'))[0]).toBe('v4');
  expect(await first('せんれん')).toContain('v19073');
  expect(await first('千戀')).toContain('v19073');
  expect(await first('柚子社')).toContain('v19073');
  expect(await first('steins gete')).toContain('v2002');
});

test('搜角色：漢字、假名、羅馬字、中文名、作品名', async () => {
  const find = async q => (await V.searchCharacters(q)).items.map(x => x.title.replace(/\s/g, ''));
  expect(await find('古河渚')).toContain('古河渚');
  expect(await find('ふるかわ なぎさ')).toContain('古河渚');
  expect((await find('nagisa'))[0]).toBe('古河渚');
  expect((await find('saber'))[0]).toBe('セイバー');
  expect(await find('牧濑红莉栖')).toContain('牧瀬紅莉栖');
  expect(await find('clannad')).toContain('古河渚');
});

test('查資料：查到的一定和猜測卡上的線索對得上', async () => {
  const where = { pool: {}, open: false };
  const list = async (kind, text) => { const [c] = await L.candidates(kind, text, where); return c && { label: c.label, ...await L.load(c.test, {}, 1) }; };
  expect((await list('year', '2004')).results.map(x => x.id)).toContain('v4');
  expect((await list('company', 'key')).results.map(x => x.id)).toContain('v4');
  expect((await list('artist', '樋上いたる')).results.map(x => x.id)).toContain('v4');
  expect((await list('writer', 'maeda jun')).label).toBe('麻枝准');
  expect((await list('tag', '戰鬥')).count).toBeGreaterThan(50);
  const choices = (await import('../js/styles.js')).tagChoices();
  for (const { label } of choices) {
    expect((await L.candidates('tag', label, where)).length).toBeGreaterThan(0);
  }
});
