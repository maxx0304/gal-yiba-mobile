// VNDB Kana API（https://api.vndb.org/kana）：瀏覽器直接呼叫。
// 熱門作品先看隨網頁附上的快照（snapshot.js），不在裡面的才問 API。
// 欄位轉換方式沿用原作 packages/data/src/vndb.ts 與 catalog-repository.ts。
import { selectImportantTags, normalizeComparisonPlatforms } from './core/catalog.js';
import { bangumiInfo, bangumiNames, bangumiCharacterNames } from './bangumi.js';
import { toTraditional, toSimplified } from './zh.js';
import { workTags } from './styles.js';
import { snapWorks, snapNames, snapWork, snapCast, snapMakers } from './snapshot.js';

const API = 'https://api.vndb.org/kana';
const OTOME = 'g542';
const HAIR = {
  i4: 'black', i5: 'blond', i7: 'blue', i6: 'brown', i919: 'cyan', i50: 'green', i956: 'grey',
  i894: 'multicolored', i1305: 'orange', i8: 'pink', i10: 'red', i926: 'teal', i9: 'violet', i11: 'white',
};
// 原作人工審核的父子品牌關係（docs/COMPARISON_RULES.md）
const FAMILY = { p24: 'visual-arts', p993: 'visual-arts', p98: 'yuzusoft', p12215: 'yuzusoft' };
const PLAYTIME = ['very_short', 'short', 'medium', 'long', 'very_long'];

export const api = { fetch: (...args) => globalThis.fetch(...args), wait: ms => new Promise(r => setTimeout(r, ms)) };

export async function post(path, body) {
  for (let attempt = 0; ; attempt++) {
    const res = await api.fetch(`${API}/${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) return res.json();
    if (res.status === 429 && attempt < 2) { await api.wait(4000 * (attempt + 1)); continue; }
    throw new Error(res.status === 429 ? 'VNDB 請求太頻繁，請等幾分鐘再試' : `VNDB 回應錯誤（${res.status}）`);
  }
}

const cache = new Map();
export const clearCache = () => cache.clear();
export function cached(key, load) {
  if (!cache.has(key)) cache.set(key, load().catch(e => { cache.delete(key); throw e; }));
  return cache.get(key);
}

export const safeImage = (img, key = 'thumbnail') =>
  (img && img.sexual < 0.5 && img.violence < 0.5 ? img[key] ?? null : null);

const titleIn = (vn, lang) => vn.titles?.find(t => t.lang === lang)?.title;
export function chineseTitle(vn) {
  const hans = titleIn(vn, 'zh-Hans');
  return titleIn(vn, 'zh-Hant') || (hans ? toTraditional(hans) : null);
}

// ── 搜尋與熱門清單（題庫與猜題共用）──
export const LIST_FIELDS = 'title,alttitle,released,titles.lang,titles.title,developers.name,developers.original,' +
  'image.thumbnail,image.sexual,image.violence';

export function listItem(vn, match) {
  const dev = vn.developers?.[0];
  const title = chineseTitle(vn) || vn.alttitle || vn.title;
  return {
    id: vn.id, title,
    original: vn.alttitle || vn.title,
    sub: [vn.released?.slice(0, 4), dev && (dev.original || dev.name)].filter(Boolean).join('，'),
    image: safeImage(vn.image),
    ...(match ? { match } : {}),
  };
}

// 熱門前 500 部抓一次存在手機裡，之後搜尋直接在本機比對。
// 聚會時同一個 Wi-Fi 共用 VNDB 的次數上限（5 分鐘 200 次），不能每打一個字就查一次。
const INDEX_KEY = 'vn-index2', INDEX_MS = 7 * 86400_000, INDEX_PAGES = 5, PAGE_SIZE = 12;
const INDEX_FIELDS = `${LIST_FIELDS},aliases`;
// 比對用的寫法：繁簡、全半形、大小寫、平假名片假名都視為相同
const toHiragana = s => s.replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
export const searchKey = s => toHiragana(toSimplified(String(s ?? '')).normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, ''));

// 打假名讀音也找得到只有羅馬字的標題（せんれんばんか → senrenbanka）
const ROMA = {};
'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをんがぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽ'.split('')
  .forEach((k, i) => { ROMA[k] = ('a i u e o ka ki ku ke ko sa shi su se so ta chi tsu te to na ni nu ne no ha hi fu he ho ma mi mu me mo ya yu yo ra ri ru re ro wa wo n '
    + 'ga gi gu ge go za ji zu ze zo da ji zu de do ba bi bu be bo pa pi pu pe po').split(' ')[i]; });
const SMALL = { ゃ: 'a', ゅ: 'u', ょ: 'o' }, VOWEL = { ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o' };
export function romaji(key) {
  if (!/^[ぁ-ゖー]+$/.test(key)) return '';
  let out = '', double = false;
  for (const c of key) {
    if (c === 'っ') { double = true; continue; }
    if (c === 'ー') continue;
    if (SMALL[c]) out = out.replace(/(sh|ch|j)i$/, `$1${SMALL[c]}`).replace(/i$/, `y${SMALL[c]}`);
    else if (VOWEL[c]) out = out.slice(0, -1) + VOWEL[c];
    else {
      const r = ROMA[c] ?? '';
      out += (double ? r[0] ?? '' : '') + r;
    }
    double = false;
  }
  return out;
}
// 常用假名稱呼，VNDB 查不到
const MAKER_ALIAS = { きー: 'Key', ゆずそふと: 'Yuzusoft' };

export const allNames = vn => [...new Set([vn.title, vn.alttitle, ...(vn.titles ?? []).map(t => t.title), ...(vn.aliases ?? [])].filter(Boolean))];
export function indexEntry(vn) {
  const names = allNames(vn);
  const devs = (vn.developers ?? []).flatMap(d => [d.name, d.original]);
  return { item: listItem(vn), names: [...new Set(names.map(searchKey).filter(Boolean))], devs: devs.map(searchKey).filter(Boolean), dev: vn.developers?.[0]?.name ?? '' };
}

const index = [];
let loading = null, fromSnapshot = false;
const indexPage = page => post('vn', {
  filters: ['and', ['olang', '=', 'ja'], ['tag', '!=', OTOME]],
  fields: INDEX_FIELDS, sort: 'votecount', reverse: true, results: 100, page,
});
// 第一頁回來就能用。其餘要真的搜尋了才補齊（fillIndex），
// 免得十支手機一進房就各抓五頁，撞到同一個 IP 的次數上限
let filling = null;
function fillIndex() {
  if (fromSnapshot || index.length >= INDEX_PAGES * 100) return;
  return filling ??= (async () => {
    for (let page = 2; page <= INDEX_PAGES; page++) index.push(...(await indexPage(page)).results.map(indexEntry));
    try { globalThis.localStorage.setItem(INDEX_KEY, JSON.stringify({ at: Date.now(), list: index })); } catch { /* 空間不足 */ }
  })().catch(() => {});
}
export function loadIndex() {
  loading ??= (async () => {
    const works = await snapWorks();
    if (works) {
      const known = new Map((await snapMakers())?.companies.map(c => [c[0], c[3]]));
      index.push(...works.map(w => ({
        item: { id: w.id, title: w.displayTitle, original: w.originalTitle, sub: w.find.sub, image: w.cover },
        names: w.find.names, devs: [...w.find.devs, ...w.find.makers.flatMap(id => known.get(id) ?? [])], dev: w.find.dev,
      })));
      fromSnapshot = true;
      return;
    }
    try {
      const saved = JSON.parse(globalThis.localStorage.getItem(INDEX_KEY));
      if (Date.now() - saved.at < INDEX_MS) { index.push(...saved.list); return; }
    } catch { /* 沒存過或讀不到 */ }
    index.push(...(await indexPage(1)).results.map(indexEntry));
  })().catch(e => { loading = null; throw e; });
  return loading;
}
export function resetIndex() { index.length = 0; loading = null; filling = null; fromSnapshot = false; }

// 模糊比對：容許打錯、漏打、多打、相鄰兩字顛倒。字太少就不猜
export const typoBudget = q => (q.length >= 8 ? 2 : q.length >= 4 ? 1 : 0);
// q 和 name 裡最像的那一段差幾個字
export function typoDistance(q, name) {
  let before = [], prev = new Array(name.length + 1).fill(0);
  for (let i = 1; i <= q.length; i++) {
    const cur = [i];
    for (let j = 1; j <= name.length; j++) {
      let d = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (q[i - 1] === name[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && q[i - 1] === name[j - 2] && q[i - 2] === name[j - 1]) d = Math.min(d, before[j - 2] + 1);
      cur.push(d);
    }
    before = prev;
    prev = cur;
  }
  return Math.min(...prev);
}
// 差幾個字（完全包含是 0）；超過容許值回 Infinity
export function nearness(q, names) {
  if (!q) return Infinity;
  if (names.some(n => n.includes(q))) return 0;
  const budget = typoBudget(q);
  let best = Infinity;
  if (budget) for (const n of names) {
    if (n.length < q.length - budget) continue;
    const d = typoDistance(q, n);
    if (d <= budget && d < best) best = d;
  }
  return best;
}

const asDev = e => ({ ...e.item, match: `開發商：${e.dev}` });
function exactMatches(list, q) {
  const r = romaji(q);
  if (r.length >= 4) {
    const direct = literalMatches(list, q), seen = new Set(direct.map(x => x.id));
    return [...direct, ...literalMatches(list, r).filter(x => !seen.has(x.id))];
  }
  return literalMatches(list, q);
}
function literalMatches(list, q) {
  const byTitle = list.filter(e => e.names.some(n => n.includes(q)));
  const rank = e => (e.names.includes(q) ? 0 : e.names.some(n => n.startsWith(q)) ? 1 : 2);
  byTitle.sort((a, b) => rank(a) - rank(b));
  const seen = new Set(byTitle);
  const byDev = list.filter(e => !seen.has(e) && e.devs.some(n => n.startsWith(q)));
  return [...byTitle.map(e => e.item), ...byDev.map(asDev)];
}
function fuzzyMatches(list, q) {
  const near = key => list.map(e => [nearness(q, e[key]), e]).filter(x => x[0] < Infinity)
    .sort((a, b) => a[0] - b[0]).map(x => x[1]);
  const byTitle = near('names');
  const seen = new Set(byTitle);
  return [...byTitle.map(e => e.item), ...near('devs').filter(e => !seen.has(e)).map(asDev)];
}
// 有照字面對得上的就只給那些，完全沒有才放寬到打錯字
export function searchIndex(list, query) {
  const q = searchKey(query);
  if (!q) return [];
  const exact = exactMatches(list, q);
  return exact.length ? exact : fuzzyMatches(list, q);
}

const remoteSearch = (text, page) => post('vn', {
  filters: ['search', '=', text], fields: LIST_FIELDS, sort: 'searchrank', results: 24, page,
});

async function remoteList(query) {
  // VNDB 多半只收簡體中文譯名，所以先試簡體
  for (const text of new Set([toSimplified(query), query])) {
    const r = await remoteSearch(text, 1);
    if (r.results.length) return r.results.map(v => listItem(v));
  }
  const items = [];
  for (const name of (await bangumiNames(query)).slice(0, 3)) {
    const r = await remoteSearch(name, 1);
    items.push(...r.results.slice(0, 5).map(v => listItem(v)));
  }
  return [...new Map(items.map(x => [x.id, x])).values()];
}

// 打公司名也列出旗下作品（中文別名靠 VNDB 的公司搜尋認得，例如「柚子社」）
async function companyWorks(query, titleHits) {
  const q = searchKey(query);
  if (q.length < 2) return [];
  const { results } = await post('producer', { filters: ['search', '=', query], fields: 'name,original', results: 10 });
  const names = d => [d.name, d.original].map(searchKey).filter(Boolean);
  let found = results.filter(d => names(d).includes(q));
  if (!found.length) found = results.filter(d => names(d).some(n => n.startsWith(q))).slice(0, 2);
  // 名字對不上但也沒有同名作品：多半是別名，取最相關的那一家
  if (!found.length && !titleHits) found = results.slice(0, 1);
  if (!found.length) return [];
  const companies = found.slice(0, 3).map(d => ['developer', '=', ['id', '=', d.id]]);
  const r = await post('vn', {
    filters: companies.length > 1 ? ['or', ...companies] : companies[0],
    fields: LIST_FIELDS, sort: 'votecount', reverse: true, results: 100,
  });
  return r.results.map(v => listItem(v));
}

// 本機找得到就馬上回；公司旗下作品另外給一個 extra()，查到再接在後面
// 清單還沒補齊時查到的結果，補齊後要重算，所以快取鍵帶目前筆數
const allMatches = async query => {
  // 剛開頁時清單只有前 100 部，等它補齊（最多 3 秒），不然第一次搜尋會漏
  await loadIndex().then(() => Promise.race([fillIndex(), api.wait(3000)]), () => {});
  return matchesFor(query, index.length);
};
const dedupe = (items, key) => [...new Map(items.map(x => [x[key], x])).values()];
const matchesFor = (query, size) => cached(`s:${size}:${query}`, async () => {
  const q = searchKey(query);
  const exact = q ? exactMatches(index, q) : [];
  const near = q && !exact.length ? fuzzyMatches(index, q) : [];
  const local = exact.length ? exact : near;
  // 作品名已經對到很多筆，就不是在找公司，省一次查詢（同一個 Wi-Fi 共用 VNDB 額度）
  const titleHits = local.filter(x => !x.match).length;
  const companies = titleHits >= 5 ? null
    : () => cached(`co:${query}`, () => companyWorks(MAKER_ALIAS[q] ?? query, titleHits)).catch(() => []);
  // 本機有對到但不多：清單外的作品晚一點從 VNDB 補上
  if (exact.length) {
    const more = companies && (async () => dedupe([...await companies(), ...await remoteList(query).catch(() => [])], 'id'));
    return { items: exact, companies: more };
  }
  // 題庫裡有很像的（打錯字）：先給這些，要找題庫外的作品再按「查更多」
  if (fromSnapshot && near.length) return { items: near, companies: async () => dedupe([...companies ? await companies() : [], ...await remoteList(query).catch(() => [])], 'id') };
  // 本機沒有照字面對得上的：公司或冷門作品，只能等查詢回來
  const works = companies ? await companies() : [];
  if (!near.length) return { items: works.length ? works : await remoteList(query), companies: null };
  // 猜到了可能的打錯字；遠端回來的只留名字像的，不讓無關的混進來
  const remote = works.length ? works : (await remoteList(query).catch(() => []))
    .filter(x => nearness(q, [x.title, x.original].map(searchKey)) < Infinity);
  return { items: dedupe([...near, ...remote], 'id'), companies: null };
});

export async function searchList(query, page = 1) {
  const { items, companies } = await allMatches(query);
  const has = new Set(items.map(x => x.id));
  return {
    items: items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    more: page * PAGE_SIZE < items.length,
    extra: page === 1 && companies ? async () => (await companies()).filter(x => !has.has(x.id)) : null,
    // 題庫裡已經有對得上的，玩家要求才去 VNDB 找其他作品
    ask: fromSnapshot,
  };
}

const byId = id => ['id', '=', id];

// ── 用角色找作品 ──
const CHAR_FIELDS = 'name,original,image.url,image.sexual,image.violence,vns.id,vns.role,vns.spoiler,vns.title,' +
  'vns.alttitle,vns.titles.lang,vns.titles.title';
const ROLES = ['main', 'primary', 'side'];

// 一列角色：點下去猜的是他出場的作品（只看非劇透的登場）
export function characterItem(c, prefer = []) {
  const open = (c.vns ?? []).filter(v => v.spoiler === 0 && ROLES.includes(v.role))
    .sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role));
  const vn = open.find(v => prefer.includes(v.id)) ?? open[0];
  if (!vn) return null;
  const work = chineseTitle(vn) || vn.alttitle || vn.title;
  return { id: vn.id, key: c.id, title: c.original || c.name, original: `《${work}》`, work, sub: c.original ? c.name : '', image: safeImage(c.image, 'url') };
}

async function findCharacters(text) {
  const r = await post('character', { filters: ['search', '=', text], fields: CHAR_FIELDS, sort: 'searchrank', results: 30 });
  return r.results.map(c => characterItem(c)).filter(Boolean);
}

// 打的像作品名（含打錯字）就把那部作品的角色列出來
async function charactersOfWorks(q) {
  if (q.length < 3) return [];
  await loadIndex().then(fillIndex, () => {});
  const ids = index.map(e => [nearness(q, e.names), e]).filter(x => x[0] < Infinity)
    .sort((a, b) => a[0] - b[0]).slice(0, 2).map(x => x[1].item.id);
  if (!ids.length) return [];
  const each = ids.map(id => ['vn', '=', byId(id)]);
  const r = await post('character', { filters: each.length > 1 ? ['or', ...each] : each[0], fields: CHAR_FIELDS, results: 100 });
  const role = c => Math.min(...(c.vns ?? []).filter(v => ids.includes(v.id) && v.spoiler === 0)
    .map(v => ROLES.indexOf(v.role)).filter(i => i >= 0), ROLES.length);
  return r.results.filter(c => role(c) < ROLES.length).sort((a, b) => role(a) - role(b))
    .map(c => characterItem(c, ids)).filter(Boolean);
}

async function charactersByName(query) {
  for (const text of new Set([query, toSimplified(query)])) {
    const items = await findCharacters(text);
    if (items.length) return items;
  }
  // 中文譯名：先問 Bangumi 日文原名，再回 VNDB 查
  const items = [];
  for (const name of (await bangumiCharacterNames(query)).slice(0, 3)) items.push(...await findCharacters(name));
  return items;
}

const nameGap = (q, c) => nearness(q, [c.title, c.sub].map(searchKey).filter(Boolean));
const likeName = (q, c) => nameGap(q, c) < Infinity;

// 題庫快照裡的角色：名字對得上的，加上「打作品名」時那部作品的角色
const castItem = (w, c) => ({ id: w.id, key: c.id, title: c.title, original: `《${w.title}》`, work: w.title, sub: '', image: c.image });
export async function localCharacters(query) {
  const names = await snapNames(), q = searchKey(query);
  if (!names || !q) return [];
  const make = ([key, title, sub, id, work, image]) => ({ id, key, title, original: `《${work}》`, work, sub, image });
  const roman = romaji(q), keys = [q, roman.length >= 3 ? roman : null].filter(Boolean);
  const rank = c => {
    const own = c.slice(6).filter(Boolean);
    if (keys.some(k => own.includes(k))) return 0;
    if (!keys.some(k => own.some(n => n.includes(k)))) return 9;
    // 只打姓或只打名：整個字相同的優先，同級的照作品熱度
    const words = `${c[1]} ${c[2]}`.split(/[\s・=＝]+/).map(searchKey);
    if (keys.some(k => words.includes(k))) return 1;
    return keys.some(k => own.some(n => n.startsWith(k))) ? 2 : 3;
  };
  const hit = names.map(c => [rank(c), c]).filter(x => x[0] < 9).sort((a, b) => a[0] - b[0]).map(x => make(x[1]));
  await loadIndex().catch(() => {});
  const works = q.length < 2 ? [] : index.map(e => [nearness(q, e.names), e]).filter(x => x[0] < (hit.length ? 1 : Infinity))
    .sort((a, b) => a[0] - b[0]).slice(0, 2).map(x => x[1].item);
  const cast = (await Promise.all(works.map(async w => (await snapCast(w.id) ?? []).map(c => castItem(w, c))))).flat();
  // 都對不上才放寬到打錯字
  const near = hit.length || cast.length ? [] : names.map(c => [nearness(q, c.slice(6).filter(Boolean)), c])
    .filter(x => x[0] < Infinity).sort((a, b) => a[0] - b[0]).map(x => make(x[1]));
  return dedupe([...hit, ...cast, ...near], 'key').slice(0, 80);
}

export const searchCharacters = query => cached(`c:${query}`, async () => {
  const items = await localCharacters(query);
  if (!items.length) return remoteCharacters(query);
  const has = new Set(items.map(x => x.key));
  return { items, more: false, ask: true, extra: async () => (await charactersByName(query).catch(() => [])).filter(x => !has.has(x.key)) };
});

async function remoteCharacters(query) {
  const q = searchKey(query);
  const cast = await charactersOfWorks(q).catch(() => []);
  let named = await charactersByName(query).catch(e => { if (!cast.length) throw e; return []; });
  // 已經認出是哪部作品時，名字不像的查詢結果多半無關
  await loadIndex().catch(() => {});
  const rank = new Map(index.map((e, i) => [e.item.id, i]));
  named = [...named].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
  // 名字照字面對得上的排前面，只是「有點像」的排在那部作品的角色後面
  let items = named;
  if (cast.length) items = [...named.filter(c => nameGap(q, c) === 0), ...cast, ...named.filter(c => nameGap(q, c) > 0 && likeName(q, c))];
  // 名字打錯：用前半段再查一次，挑名字像的
  if (!items.length && typoBudget(q)) {
    const head = [...query.trim()].slice(0, Math.ceil([...query.trim()].length / 2)).join('');
    items = (await findCharacters(head)).filter(c => likeName(q, c));
  }
  return { items: dedupe(items, 'key'), more: false };
}

// ── 單部作品的完整比較資料 ──
export const DETAIL_FIELDS = 'title,alttitle,aliases,olang,titles.title,titles.lang,released,developers.id,developers.name,' +
  'developers.original,staff.name,staff.original,staff.lang,staff.role,relations.id,relations.relation,' +
  'relations.relation_official,length,languages,platforms,rating,votecount,tags.id,tags.name,tags.rating,' +
  'tags.spoiler,tags.category,description,image.url,image.thumbnail,image.sexual,image.violence';

async function releaseEvidence(id) {
  const releases = [];
  for (let page = 1; page <= 4; page++) {
    const r = await post('release', {
      filters: ['vn', '=', byId(id)], results: 100, page,
      fields: 'released,minage,has_ero,official,vns.id,vns.rtype,producers.name,producers.publisher',
    });
    releases.push(...r.results);
    if (!r.more) break;
  }
  return summarizeReleases(id, releases);
}

// 同一家的主機算同一個平台。PS 系列原作就併成 PlayStation；任天堂各機種（含掌機）在這裡併成 Nintendo
const NINTENDO = new Set(['swi', 'sw2', 'wii', 'wiu', 'nds', 'n3d', 'gba', 'gbc', 'nes', 'sfc']);
export const platformsOf = codes => normalizeComparisonPlatforms(codes.map(c => (NINTENDO.has(c) ? 'swi' : c)))
  .map(name => (name === 'Nintendo Switch' ? 'Nintendo' : name));

// 只看官方完整版：最早日期、年齡分級、發行商
export function summarizeReleases(id, releases) {
  const dates = [], publishers = new Set();
  let ero = false, nonAdult = false, adult = false;
  for (const release of releases) {
    if (!release.official || !release.vns?.some(v => v.id === id && v.rtype === 'complete')) continue;
    if (/^\d{4}/.test(release.released ?? '')) dates.push(release.released);
    ero ||= !!release.has_ero;
    nonAdult ||= !release.has_ero && release.minage != null && release.minage <= 15;
    adult ||= (release.minage ?? 0) >= 18;
    for (const p of release.producers ?? []) if (p.publisher) publishers.add(p.name);
  }
  return {
    date: dates.sort()[0] ?? null,
    ageRating: ero ? 'restricted' : nonAdult ? 'all_ages' : adult ? 'restricted' : null,
    publishers: [...publishers],
  };
}

export function hairColors(id, characters) {
  const order = Object.values(HAIR);
  const colors = new Set();
  for (const c of characters) {
    if (c.sex?.[0] !== 'f' || !c.vns?.some(v => v.id === id && v.role === 'primary' && v.spoiler === 0)) continue;
    for (const t of c.traits ?? []) if (HAIR[t.id] && t.spoiler === 0 && !t.lie) colors.add(HAIR[t.id]);
  }
  return [...colors].sort((a, b) => order.indexOf(a) - order.indexOf(b));
}

// 主要角色的立繪（非劇透、圖片安全），女角排前面
export function castOf(id, characters) {
  return characters.filter(c => c.vns?.some(v => v.id === id && v.spoiler === 0 && (v.role === 'main' || v.role === 'primary')))
    .map(c => ({ name: c.original || c.name, image: safeImage(c.image, 'url'), female: c.sex?.[0] === 'f' }))
    .filter(c => c.image).sort((a, b) => b.female - a.female).slice(0, 8).map(({ name, image }) => ({ name, image }));
}

const staffName = s => {
  const name = (s.original || s.name || '').trim();
  return s.lang === 'ja' && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(name) ? name.replace(/\s+/g, '') : name;
};
const unique = list => [...new Set(list.filter(Boolean))];
// 劇本家、繪師（原畫；沒列原畫的看角色設計）
export function staffOf(staff = []) {
  const by = role => unique(staff.filter(s => s.role === role).map(staffName));
  const art = by('art');
  return { scenarioWriter: by('scenario'), artist: art.length ? art : by('chardesign') };
}
const orNull = list => (list.length ? list : null);

// 同系列的判定鍵（兩部作品的鍵有交集就算）。只認續作、前作、外傳、本篇、FD、原作、不同版本，可以接力。
// VNDB 的「同系列」「舞台相同」「共用角色」太鬆（例如《櫻之詩》和《素晴らしき日々》），不算
const CHAIN = new Set(['seq', 'preq', 'side', 'par', 'fan', 'orig', 'alt']);
export const seriesKeys = (id, relations = []) =>
  [id, ...relations.filter(r => r.relation_official && CHAIN.has(r.relation)).map(r => r.id)];

export function toVisualNovel(vn, { release, anime, hair, bangumi, cast = [] }) {
  const nameZh = chineseTitle(vn) || (bangumi?.nameZh ? toTraditional(bangumi.nameZh) : null);
  const tagDetails = (vn.tags ?? []).map(t => ({
    id: t.id, name: t.name, score: t.rating, category: t.category, spoilerLevel: Math.min(2, Math.max(0, t.spoiler)),
  })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const date = release ? release.date : vn.released;
  const year = /^\d{4}/.test(date ?? '') ? Number(date.slice(0, 4)) : null;
  const family = unique((vn.developers ?? []).map(d => FAMILY[d.id]));
  return {
    id: vn.id,
    title: vn.title,
    displayTitle: nameZh || vn.alttitle || vn.title,
    originalTitle: vn.alttitle || vn.title,
    aliases: unique([vn.alttitle, ...(vn.titles ?? []).map(t => t.title), ...(vn.aliases ?? [])]).filter(t => t !== vn.title),
    developer: orNull(unique((vn.developers ?? []).map(d => d.name))),
    publisher: release ? orNull(release.publishers) : null,
    scenarioWriter: orNull(staffOf(vn.staff).scenarioWriter),
    artist: orNull(staffOf(vn.staff).artist),
    heroineHairColor: hair?.length ? hair : null,
    releaseYear: year,
    playtime: PLAYTIME[(vn.length ?? 0) - 1] ?? null,
    vndbRating: vn.rating == null ? null : vn.rating / 10,
    bangumiRating: bangumi?.rating ?? null,
    vndbVoteCount: vn.votecount ?? null,
    bangumiVoteCount: bangumi?.votes ?? null,
    animeAdaptation: anime == null ? null : anime ? 'has_adaptation' : 'none',
    ageRating: release?.ageRating ?? null,
    isOtome: tagDetails.some(t => t.id === OTOME),
    platforms: orNull(platformsOf(vn.platforms ?? [])),
    languages: orNull(vn.languages ?? []),
    tags: selectImportantTags(tagDetails, [], 0).map(t => t.name),
    tagDetails,
    allTags: workTags(tagDetails, bangumi?.tags),
    seriesIds: unique(seriesKeys(vn.id, vn.relations)),
    developerFamilyIds: orNull(family),
    provenance: {},
    // 只供畫面顯示
    cast,
    cover: safeImage(vn.image),
    coverLarge: safeImage(vn.image, 'url'),
    summary: bangumi?.summary ? toTraditional(bangumi.summary) : cleanDescription(vn.description),
    summaryLang: bangumi?.summary ? 'zh' : 'en',
  };
}

export const cleanDescription = text => (text || '')
  .replace(/\[spoiler\][\s\S]*?(\[\/spoiler\]|$)/gi, '')
  .replace(/\[url=[^\]]*\]|\[\/?(url|b|i|u|s|quote|raw|code)\]/gi, '')
  .replace(/\n{3,}/g, '\n\n').trim();

// 查過的作品存在手機上一週，少打 API（VNDB 每個 IP 5 分鐘 200 次，同一個 Wi-Fi 共用）
const STORE = 'vn-cache12', STORE_MAX = 120, STORE_MS = 7 * 86400_000;
const readStore = () => { try { return JSON.parse(globalThis.localStorage.getItem(STORE)) || {}; } catch { return {}; } };
function remember(id, vn) {
  try {
    const all = Object.entries({ ...readStore(), [id]: { at: Date.now(), vn } }).sort((a, b) => b[1].at - a[1].at);
    globalThis.localStorage.setItem(STORE, JSON.stringify(Object.fromEntries(all.slice(0, STORE_MAX))));
  } catch { /* 無痕模式或空間不足 */ }
}

export const fetchVisualNovel = id => cached(`vn:${id}`, async () => {
  if (!/^v\d+$/.test(id)) throw new Error('作品編號不正確');
  const ready = await snapWork(id);
  if (ready) return ready;
  const hit = readStore()[id];
  if (hit && Date.now() - hit.at < STORE_MS) return hit.vn;
  const vn = await loadVisualNovel(id);
  // Bangumi 一時查不到就不存，下次再試
  if (vn.bangumiRating != null) remember(id, vn);
  return vn;
});

// 作品介紹的文字另有版權，不放進快照，要看的時候才查：有中文的用 Bangumi，沒有就用 VNDB 的英文
export const fetchStory = vn => cached(`story:${vn.id}`, async () => {
  if (vn.summary) return { summary: vn.summary, summaryLang: vn.summaryLang };
  const info = await bangumiInfo(vn.originalTitle, [vn.title, vn.displayTitle], vn.releaseYear);
  if (info?.summary) return { summary: toTraditional(info.summary), summaryLang: 'zh' };
  const r = await post('vn', { filters: byId(vn.id), fields: 'description' });
  return { summary: cleanDescription(r.results[0]?.description), summaryLang: 'en' };
});

async function loadVisualNovel(id) {
  // 只需要編號的查詢同時送（次數一樣，少排隊）；Bangumi 要等作品名回來才能查
  const main = post('vn', { filters: byId(id), fields: DETAIL_FIELDS });
  const releaseLoading = releaseEvidence(id);
  const animeLoading = post('vn', { filters: ['and', byId(id), ['has_anime', '=', 1]], fields: 'id' });
  const charactersLoading = post('character', {
    filters: ['and', ['vn', '=', byId(id)], ['or', ['role', '=', 'main'], ['role', '=', 'primary']]],
    fields: 'name,original,image.url,image.sexual,image.violence,sex,vns.id,vns.role,vns.spoiler,traits.id,traits.spoiler,traits.lie', results: 100,
  });
  for (const p of [releaseLoading, animeLoading, charactersLoading]) p.catch(() => {});
  const vn = (await main).results[0];
  if (!vn) throw new Error('VNDB 找不到這部作品');
  const names = unique([vn.alttitle, ...(vn.titles ?? []).filter(t => t.lang === 'ja').map(t => t.title), vn.title]);
  const aliases = unique([...names, ...(vn.titles ?? []).map(t => t.title), ...(vn.aliases ?? [])]);
  const [bangumi, release, animeFound, characters] = await Promise.all([
    bangumiInfo(names[0], aliases, Number(vn.released?.slice(0, 4)) || null),
    releaseLoading, animeLoading, charactersLoading,
  ]);
  const anime = animeFound.results.length > 0;
  return toVisualNovel(vn, { release, anime, hair: hairColors(id, characters.results), bangumi, cast: castOf(id, characters.results) });
}

// 名單裡最像的排前面：一樣 > 開頭 > 包含；都沒有才放寬到打錯字
export function rankKeys(list, query, keysOf) {
  const q = searchKey(MAKER_ALIAS[searchKey(query)] ?? query), roman = romaji(q);
  if (!q) return [];
  const forms = roman.length >= 3 ? [q, roman] : [q];
  const rank = keys => (forms.some(f => keys.includes(f)) ? 0 : forms.some(f => keys.some(k => k.startsWith(f))) ? 1 : forms.some(f => keys.some(k => k.includes(f))) ? 2 : Infinity);
  const sorted = by => list.map(x => [by(keysOf(x)), x]).filter(x => x[0] < Infinity).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  const exact = sorted(rank);
  return exact.length ? exact : sorted(keys => nearness(q, keys));
}
const localCompanies = async query => rankKeys((await snapMakers())?.companies ?? [], query, c => c[3]);

export const searchDevelopers = query => cached(`p:${query}`, async () => {
  const local = await localCompanies(query);
  if (local.length) return local.slice(0, 15).map(([id, name, original]) => ({ id, name, original }));
  const find = text => post('producer', { filters: ['search', '=', text], fields: 'name,original', results: 15 });
  const r = await find(query);
  if (r.results.length) return r.results;
  // 公司名打錯：從熱門作品的開發商裡找最像的
  await loadIndex().then(fillIndex, () => {});
  const q = searchKey(query);
  const [best] = index.map(e => [nearness(q, e.devs), e]).filter(x => x[0] < Infinity).sort((a, b) => a[0] - b[0]);
  return best ? (await find(best[1].dev)).results : [];
});

// ── 抽答案 ──
export function poolFilters(pool) {
  const langs = [['olang', '=', 'ja']];
  if (pool.includeChina) langs.push(['olang', '=', 'zh-Hans'], ['olang', '=', 'zh-Hant']);
  let region = langs.length > 1 ? ['or', ...langs] : langs[0];
  if (pool.includeWest) {
    region = pool.includeChina ? null
      : ['and', ['olang', '!=', 'zh-Hans'], ['olang', '!=', 'zh-Hant']];
  }
  const filters = [
    region,
    pool.includeOtome ? null : ['tag', '!=', OTOME],
    pool.allAgesOnly ? ['release', '!=', ['has_ero', '=', 1]] : null,
  ].filter(Boolean);
  const companies = (pool.developers ?? []).map(d => ['developer', '=', ['id', '=', d.id]]);
  if (companies.length) filters.push(companies.length > 1 ? ['or', ...companies] : companies[0]);
  if (!filters.length) return ['id', '>=', 'v1'];
  return filters.length > 1 ? ['and', ...filters] : filters[0];
}

const PAGE = 50;
const shuffled = (list, rand) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};

export async function pickAnswerId(pool, size, custom = [], exclude = [], rand = Math.random) {
  const fresh = list => { const left = list.filter(id => !exclude.includes(id)); return left.length ? left : list; };
  if (custom.length) {
    const list = fresh(custom.map(x => x.id));
    return list[Math.floor(rand() * list.length)];
  }
  const filters = poolFilters(pool);
  // 指定公司時不分難度：那幾家的作品（票數前 100）全部都可能出
  if (pool.developers?.length) {
    const r = await post('vn', { filters, sort: 'votecount', reverse: true, results: 100, fields: 'id' });
    if (!r.results.length) throw new Error('這些公司抽不到作品，請放寬出題條件');
    const list = fresh(r.results.map(v => v.id));
    return list[Math.floor(rand() * list.length)];
  }
  // 日文作品照票數的前 N 名快照裡都有
  const works = pool.includeOtome || pool.includeChina || pool.includeWest ? null : await snapWorks();
  const open = works?.filter(w => !pool.allAgesOnly || w.allAges).slice(0, size) ?? [];
  if (open.length >= size) { const list = fresh(open.map(w => w.id)); return list[Math.floor(rand() * list.length)]; }
  // 隨機挑「熱門前 N」裡的一頁；那一頁沒有就換下一頁
  const pages = shuffled(Array.from({ length: Math.ceil(size / PAGE) }, (_, i) => i + 1), rand).slice(0, 8);
  for (const page of pages) {
    const r = await post('vn', {
      filters, sort: 'votecount', reverse: true, results: PAGE, page,
      fields: 'id',
    });
    const ids = r.results.slice(0, size - (page - 1) * PAGE).map(v => v.id);
    if (ids.length) { const list = fresh(ids); return list[Math.floor(rand() * list.length)]; }
  }
  throw new Error('這組條件抽不到作品，請放寬出題範圍');
}
