// 題庫快照：熱門作品與角色的資料跟網頁放在一起（data/，由 tools/build-snapshot.mjs 產生），
// 抓的是自己的網站，不佔 VNDB 的查詢額度。抓不到或不在裡面就回 null，呼叫的人再去問 API。
import { SNAPSHOT } from './snapshot-version.js';

export const snap = { fetch: (...args) => globalThis.fetch(...args) };
const files = new Map();
export const clearSnapshot = () => files.clear();

function file(name) {
  if (!files.has(name)) {
    const url = new URL(`../data/${name}.json?v=${SNAPSHOT}`, import.meta.url);
    // 網址帶版本號，內容不會變，存過就直接用
    files.set(name, snap.fetch(url, { cache: 'force-cache', signal: AbortSignal.timeout(20_000) })
      .then(r => (r.ok ? r.json() : null)).catch(() => null)
      .then(data => { if (!data) files.delete(name); return data; }));
  }
  return files.get(name);
}
const shard = async (kind, n, id) => (await file(`${kind}/${Number(id.slice(1)) % n}`))?.[id] ?? null;

// 作品依票數排好；每筆的 find 是搜尋、查資料用的欄位
export const snapWorks = () => file('works');
// { companies: [[編號, 名稱, 原文名, 搜尋用寫法]], staff: [[名字, 搜尋用寫法]] }
export const snapMakers = () => file('makers');
// [角色編號, 名字, 羅馬字, 作品編號, 作品名, 圖, 搜尋用名字, 搜尋用羅馬字, 搜尋用中文名]，熱門作品的在前面
export const snapNames = () => file('names');
export const snapCast = vnId => shard('cast', 64, vnId);
export const snapPerson = id => shard('people', 256, id);
export async function snapWork(id) {
  const work = (await snapWorks())?.find(w => w.id === id);
  if (!work) return null;
  const { find, allAges, ...data } = work;
  return { ...data, tagDetails: [], provenance: {}, summary: '', summaryLang: 'en' };
}
