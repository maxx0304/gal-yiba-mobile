// VNDB Kana API（https://api.vndb.org/kana）：瀏覽器直接呼叫，不打包任何資料集。
// 欄位轉換方式沿用原作 packages/data/src/vndb.ts 與 catalog-repository.ts。
import { selectImportantTags, normalizeComparisonPlatforms } from './core/catalog.js';
import { bangumiInfo, bangumiNames } from './bangumi.js';
import { toTraditional, toSimplified } from './zh.js';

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
function cached(key, load) {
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
const LIST_FIELDS = 'title,alttitle,released,titles.lang,titles.title,developers.name,developers.original,' +
  'image.thumbnail,image.sexual,image.violence';

export function listItem(vn, match) {
  const dev = vn.developers?.[0];
  const title = chineseTitle(vn) || vn.alttitle || vn.title;
  return {
    id: vn.id, title,
    sub: [vn.released?.slice(0, 4), dev && (dev.original || dev.name)].filter(Boolean).join('・'),
    image: safeImage(vn.image),
    ...(match ? { match } : {}),
  };
}

export const popularList = (page = 1) => cached(`pop:${page}`, async () => {
  const r = await post('vn', {
    filters: ['and', ['olang', '=', 'ja'], ['tag', '!=', OTOME]],
    fields: LIST_FIELDS, sort: 'votecount', reverse: true, results: 30, page,
  });
  return { items: r.results.map(v => listItem(v)), more: r.more };
});

const searchPage = (text, page) => post('vn', {
  filters: ['search', '=', text], fields: LIST_FIELDS, sort: 'searchrank', results: 24, page,
});

// 依序嘗試：原字串 → 簡體（VNDB 多半只收簡中譯名）→ 用 Bangumi 中文名反查日文原名
export const searchList = (query, page = 1) => cached(`s:${page}:${query}`, async () => {
  const variants = [...new Set([query, toSimplified(query)])];
  let items = [], more = false;
  for (const text of variants) {
    const r = await searchPage(text, page);
    if (r.results.length) { items = r.results.map(v => listItem(v)); more = r.more; break; }
  }
  if (page !== 1) return { items, more };
  if ([...query].length >= 2) {
    // 輸入開發商名也能列出該社作品
    const dev = await post('vn', {
      filters: ['developer', '=', ['search', '=', query]], fields: LIST_FIELDS, sort: 'votecount', reverse: true, results: 12,
    });
    const seen = new Set(items.map(x => x.id));
    items.push(...dev.results.filter(v => !seen.has(v.id))
      .map(v => listItem(v, `開發商：${v.developers?.[0]?.original || v.developers?.[0]?.name || query}`)));
  }
  if (!items.length) {
    for (const name of (await bangumiNames(query)).slice(0, 3)) {
      const r = await searchPage(name, 1);
      items.push(...r.results.slice(0, 5).map(v => listItem(v)));
    }
    items = [...new Map(items.map(x => [x.id, x])).values()];
  }
  return { items, more };
});

// ── 單部作品的完整比較資料 ──
const DETAIL_FIELDS = 'title,alttitle,aliases,olang,titles.title,titles.lang,released,developers.id,developers.name,' +
  'developers.original,staff.name,staff.original,staff.lang,staff.role,relations.id,relations.relation,' +
  'relations.relation_official,length,languages,platforms,rating,votecount,tags.id,tags.name,tags.rating,' +
  'tags.spoiler,tags.category,description,image.url,image.thumbnail,image.sexual,image.violence';

const byId = id => ['id', '=', id];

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

const staffName = s => {
  const name = (s.original || s.name || '').trim();
  return s.lang === 'ja' && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(name) ? name.replace(/\s+/g, '') : name;
};
const unique = list => [...new Set(list.filter(Boolean))];
const orNull = list => (list.length ? list : null);

export function toVisualNovel(vn, { release, anime, hair, bangumi }) {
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
    scenarioWriter: orNull(unique((vn.staff ?? []).filter(s => s.role === 'scenario').map(staffName))),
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
    platforms: orNull(normalizeComparisonPlatforms(vn.platforms ?? [])),
    languages: orNull(vn.languages ?? []),
    tags: selectImportantTags(tagDetails, [], 0).map(t => t.name),
    tagDetails,
    seriesIds: unique([vn.id, ...(vn.relations ?? []).filter(r => r.relation_official && r.relation !== 'char').map(r => r.id)]),
    developerFamilyIds: orNull(family),
    provenance: {},
    // 只供畫面顯示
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
const STORE = 'vn-cache', STORE_MAX = 120, STORE_MS = 7 * 86400_000;
const readStore = () => { try { return JSON.parse(globalThis.localStorage.getItem(STORE)) || {}; } catch { return {}; } };
function remember(id, vn) {
  try {
    const all = Object.entries({ ...readStore(), [id]: { at: Date.now(), vn } }).sort((a, b) => b[1].at - a[1].at);
    globalThis.localStorage.setItem(STORE, JSON.stringify(Object.fromEntries(all.slice(0, STORE_MAX))));
  } catch { /* 無痕模式或空間不足 */ }
}

export const fetchVisualNovel = id => cached(`vn:${id}`, async () => {
  if (!/^v\d+$/.test(id)) throw new Error('作品編號不正確');
  const hit = readStore()[id];
  if (hit && Date.now() - hit.at < STORE_MS) return hit.vn;
  const vn = await loadVisualNovel(id);
  // Bangumi 一時查不到就不存，下次再試
  if (vn.bangumiRating != null) remember(id, vn);
  return vn;
});

async function loadVisualNovel(id) {
  const main = await post('vn', { filters: byId(id), fields: DETAIL_FIELDS });
  const vn = main.results[0];
  if (!vn) throw new Error('VNDB 找不到這部作品');
  // 一次一個，避免瞬間打太多請求
  const release = await releaseEvidence(id);
  const anime = (await post('vn', { filters: ['and', byId(id), ['has_anime', '=', 1]], fields: 'id' })).results.length > 0;
  const characters = await post('character', {
    filters: ['and', ['vn', '=', byId(id)], ['sex', '=', 'f'], ['role', '=', 'primary']],
    fields: 'sex,vns.id,vns.role,vns.spoiler,traits.id,traits.spoiler,traits.lie', results: 100,
  });
  const names = unique([vn.alttitle, ...(vn.titles ?? []).filter(t => t.lang === 'ja').map(t => t.title), vn.title]);
  const aliases = unique([...names, ...(vn.titles ?? []).map(t => t.title), ...(vn.aliases ?? [])]);
  const bangumi = await bangumiInfo(names[0], aliases, Number(vn.released?.slice(0, 4)) || null);
  return toVisualNovel(vn, { release, anime, hair: hairColors(id, characters.results), bangumi });
}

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
  if (!filters.length) return ['id', '>=', 'v1'];
  return filters.length > 1 ? ['and', ...filters] : filters[0];
}

// 代表標籤（前三個）符合房間的包含／排除條件
export function matchesTags(vn, pool) {
  const details = (vn.tags ?? []).map(t => ({
    id: t.id, name: t.name, score: t.rating, category: t.category, spoilerLevel: Math.min(2, Math.max(0, t.spoiler)),
  }));
  const tags = new Set(selectImportantTags(details, [], pool.maxTagSpoilerLevel).map(t => t.name));
  if (pool.excludeTags.some(t => tags.has(t))) return false;
  if (!pool.includeTags.length) return true;
  return pool.tagMode === 'all' ? pool.includeTags.every(t => tags.has(t)) : pool.includeTags.some(t => tags.has(t));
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
  // 先打散「熱門前 N」的分頁順序；標籤條件太嚴時多翻幾頁
  const pages = shuffled(Array.from({ length: Math.ceil(size / PAGE) }, (_, i) => i + 1), rand).slice(0, 8);
  for (const page of pages) {
    const r = await post('vn', {
      filters, sort: 'votecount', reverse: true, results: PAGE, page,
      fields: 'tags.id,tags.name,tags.rating,tags.spoiler,tags.category',
    });
    const inTier = r.results.slice(0, size - (page - 1) * PAGE);
    const ids = inTier.filter(v => matchesTags(v, pool)).map(v => v.id);
    if (ids.length) { const list = fresh(ids); return list[Math.floor(rand() * list.length)]; }
  }
  throw new Error('這組條件抽不到作品，請放寬標籤或題庫範圍');
}

// ── 每日一題 ──
export function hashString(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 16777619) >>> 0; }
  // 再攪拌一次，讓只差幾個字元的輸入分散開
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b) >>> 0;
  return (hash ^ (hash >>> 13)) >>> 0;
}
// 取雜湊最小者：清單日後多了幾部，當天的題目大多不會跟著變
export const dailyChoice = (date, ids) =>
  ids.reduce((best, id) => (hashString(`${date}:${id}`) < hashString(`${date}:${best}`) ? id : best));

export async function dailyAnswerId(date) {
  const ids = [];
  for (let page = 1; page <= 10; page++) {
    const r = await post('vn', {
      filters: ['and', ['olang', '=', 'ja'], ['tag', '!=', OTOME], ['votecount', '>=', 1000]],
      fields: 'id', sort: 'id', results: 100, page,
    });
    ids.push(...r.results.map(v => v.id));
    if (!r.more) break;
  }
  return dailyChoice(date, ids);
}
