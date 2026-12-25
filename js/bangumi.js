// Bangumi API（api.bgm.tv）：補上 Bangumi 評分、票數、中文名與中文簡介。查不到就留空。
// 用舊版搜尋端點：v0 搜尋在未登入時會濾掉大量成人向條目。
const API = 'https://api.bgm.tv/search/subject/';

export const bgm = { fetch: (...args) => globalThis.fetch(...args) };

const normalize = s => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, '');

async function search(keyword) {
  try {
    const res = await bgm.fetch(`${API}${encodeURIComponent(keyword.replace(/[/?#%]/g, ' '))}?type=4&responseGroup=large&max_results=20`,
      { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return [];
    return (await res.json()).list || [];
  } catch {
    return [];
  }
}

export const decode = s => String(s ?? '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

export function matchSubject(name, aliases, year, list) {
  const want = normalize(name);
  const known = new Set(aliases.map(normalize).filter(Boolean));
  const distance = x => (year && /^\d{4}/.test(x.air_date ?? '') ? Math.abs(Number(x.air_date.slice(0, 4)) - year) : 50);
  const votes = x => x.rating?.total ?? 0;
  const best = found => found.sort((a, b) => distance(a) - distance(b) || votes(b) - votes(a))[0];
  const exact = list.filter(x => normalize(decode(x.name)) === want);
  if (exact.length) return best(exact);
  const alias = list.filter(x => known.has(normalize(decode(x.name))) || (x.name_cn && known.has(normalize(decode(x.name_cn)))));
  if (alias.length) return best(alias);
  // 「主標題＋副標題」的條目，要求發售年份相近
  const prefixed = list.filter(x => want.length >= 4 && normalize(x.name).startsWith(want) && distance(x) <= 1);
  return best(prefixed) ?? null;
}

const isJapanese = line => (line.match(/[\u3041-\u30fa]/g) || []).length > line.length * 0.05;

// 只有「中文簡介」四個字的標題行
const HEADING = /^[[【(（〖<＜■◆]*(中文|[作遊游]戲?戏?品?|剧情|劇情|故事|内容|內容)*(简介|簡介|介绍|介紹)[\]】)）〗>＞：:]*$/;
// 有些條目同一欄先放中文、再附日文原文，逐行挑出中文段落
export function summaryOf(text) {
  const summary = decode(text).replace(/\[mask\][\s\S]*?(\[\/mask\]|$)/gi, '').replace(/\[\/?[a-z]+(=[^\]]*)?\]/gi, '')
    .replace(/\r/g, '').split('\n').filter(line => !isJapanese(line) && !HEADING.test(line.trim())).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return summary.length >= 30 && /[\u4e00-\u9fff]/.test(summary) ? summary : null;
}

export async function bangumiInfo(name, aliases = [], year = null) {
  let match = matchSubject(name, aliases, year, await search(name));
  const loose = name.replace(/[\p{P}\p{S}]+/gu, ' ').trim();
  if (!match && loose && loose !== name) match = matchSubject(name, aliases, year, await search(loose));
  if (!match) return null;
  return {
    tags: await subjectTags(match.id),
    rating: match.rating?.total ? match.rating.score : null,
    votes: match.rating?.total || null,
    nameZh: decode(match.name_cn) || null,
    summary: summaryOf(match.summary),
  };
}

// 使用者標籤。未登入查不到成人向條目，那些作品就只靠 VNDB 的標籤
export async function subjectTags(id) {
  if (!id) return [];
  try {
    const res = await bgm.fetch(`https://api.bgm.tv/v0/subjects/${id}`, { signal: AbortSignal.timeout(8000) });
    return res.ok ? ((await res.json()).tags || []).slice(0, 30).map(t => ({ name: decode(t.name), count: t.count })) : [];
  } catch {
    return [];
  }
}

// 中文譯名反查日文原名
export const bangumiNames = async keyword => (await search(keyword)).map(x => decode(x.name));

// 角色中文譯名反查日文原名
export async function bangumiCharacterNames(keyword) {
  try {
    const res = await bgm.fetch('https://api.bgm.tv/v0/search/characters?limit=5', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keyword }), signal: AbortSignal.timeout(8000),
    });
    return res.ok ? ((await res.json()).data || []).map(c => decode(c.name)) : [];
  } catch {
    return [];
  }
}

// 角色在 Bangumi 的出場動畫與遊戲。VNDB 只收視覺小說，《鍵等》這類動畫合作要靠這邊。
// 同名角色很多，出場作品要跟 VNDB 的作品名對得上才算同一人；查不到回空清單
export async function bangumiAppearances(name, workTitles) {
  const want = normalize(name);
  const known = workTitles.map(normalize).filter(t => t.length >= 2);
  try {
    const res = await bgm.fetch('https://api.bgm.tv/v0/search/characters?limit=5', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ keyword: name }), signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    for (const c of ((await res.json()).data || []).filter(x => normalize(decode(x.name)) === want).slice(0, 2)) {
      const list = await bgm.fetch(`https://api.bgm.tv/v0/characters/${c.id}/subjects`, { signal: AbortSignal.timeout(8000) });
      if (!list.ok) continue;
      const subjects = (await list.json()).filter(x => x.type === 2 || x.type === 4);
      const same = x => [x.name, x.name_cn].map(n => normalize(decode(n))).some(n => n.length >= 2 && known.some(k => n.startsWith(k) || k.startsWith(n)));
      if (subjects.some(same)) return subjects.map(x => ({ id: x.id, title: decode(x.name_cn || x.name) }));
    }
  } catch { /* 查不到就只用 VNDB 的作品 */ }
  return [];
}
