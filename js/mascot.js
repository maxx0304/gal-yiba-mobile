// 首頁每次隨機出現一位超熱門角色的立繪，下面三個小標籤跟著這位角色。抓不到就不顯示立繪、保留範例標籤。
// 只從熱門前 100 的全年齡作品、VNDB 圖片分級為零暴露的圖裡挑。VNDB 沒有角色人氣排行，
// 所以每部作品只取資料最豐富（通常也最有名）的幾位主要角色。
import { h } from './ui.js';
import { pickAnswerId } from './vndb.js';
import { workCharacters, fetchCharacter } from './character.js';

const TOP = 100;
const PER_WORK = 3;

async function pickOne() {
  const work = await pickAnswerId({ allAgesOnly: true }, TOP);
  const rows = (await workCharacters(work)).filter(x => x.image && x.modest && x.rank <= 1)
    .sort((a, b) => b.detail - a.detail).slice(0, PER_WORK);
  return rows[Math.floor(Math.random() * rows.length)];
}

const chips = (developer, year, trait) => [
  developer ? h('span.exact', `${developer} ✓`) : null,
  year ? h('span.partial', `${year} ↑`) : null,
  trait ? h('span.miss', trait) : null,
].filter(Boolean);

// 看過的角色存在手機上；存夠 ENOUGH 位之後直接從裡面挑，不再花查詢額度
const STORE = 'mascots', ENOUGH = 20;
const seen = () => { try { return JSON.parse(localStorage.getItem(STORE)) || []; } catch { return []; } };

async function load() {
  const list = seen();
  if (list.length >= ENOUGH) return list[Math.floor(Math.random() * list.length)];
  const c = await pickOne();
  if (!c) return null;
  const info = await fetchCharacter(c.id).catch(() => null);
  // 特徵裡的聲優、年齡、身高不拿來當範例
  const traits = (info?.traits ?? []).filter(t => !info.voice.includes(t) && !/歲$|cm$/.test(t));
  const picked = { id: c.id, title: c.title, image: c.image, developer: info?.developer?.[0] ?? null, year: info?.debutYear ?? null, trait: traits[Math.floor(Math.random() * traits.length)] ?? null };
  if (info) { try { localStorage.setItem(STORE, JSON.stringify([...list.filter(x => x.id !== c.id), picked])); } catch { /* 無痕模式 */ } }
  return picked;
}

export function homeCharacter() {
  const figure = h('figure.mascot', { 'aria-hidden': 'true' });
  const sample = h('div.sample', { 'aria-hidden': 'true' }, chips('開發商', 2009, '奇幻'));
  load().then(c => {
    if (!c) return figure.remove();
    figure.append(h('img', { src: c.image, alt: '', referrerPolicy: 'no-referrer' }), h('figcaption', c.title));
    if (c.developer || c.year) sample.replaceChildren(...chips(c.developer, c.year, c.trait));
  }).catch(() => figure.remove());
  return { figure, sample };
}
