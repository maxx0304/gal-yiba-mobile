// 首頁每次隨機出現一位熱門作品角色的立繪，下面三個小標籤跟著這位角色。抓不到就不顯示立繪、保留範例標籤。
import { h } from './ui.js';
import { pickAnswerId } from './vndb.js';
import { workCharacters, fetchCharacter } from './character.js';

const TOP = 100;

async function pickOne() {
  const work = await pickAnswerId({}, TOP);
  const rows = (await workCharacters(work)).filter(x => x.image && x.modest && x.rank <= 1);
  return rows[Math.floor(Math.random() * rows.length)];
}

const chips = (developer, year, trait) => [
  developer ? h('span.exact', `${developer} ✓`) : null,
  year ? h('span.partial', `${year} ↑`) : null,
  trait ? h('span.miss', trait) : null,
].filter(Boolean);

export function homeCharacter() {
  const figure = h('figure.mascot', { 'aria-hidden': 'true' });
  const sample = h('div.sample', { 'aria-hidden': 'true' }, chips('開發商', 2009, '奇幻'));
  pickOne().then(async c => {
    if (!c) return figure.remove();
    figure.append(h('img', { src: c.image, alt: '', referrerPolicy: 'no-referrer' }), h('figcaption', c.title));
    const info = await fetchCharacter(c.id).catch(() => null);
    if (!info) return;
    // 特徵裡的聲優、年齡、身高不拿來當範例
    const traits = (info.traits ?? []).filter(t => !info.voice.includes(t) && !/歲$|cm$/.test(t));
    sample.replaceChildren(...chips(info.developer?.[0], info.debutYear, traits[Math.floor(Math.random() * traits.length)]));
  }).catch(() => figure.remove());
  return { figure, sample };
}
