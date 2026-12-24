// 首頁每次隨機出現一位熱門作品角色的立繪。圖片沿用 safeImage 過濾；抓不到就不顯示。
import { h } from './ui.js';
import { pickAnswerId } from './vndb.js';
import { workCharacters } from './character.js';

const TOP = 100;

async function pickOne() {
  const work = await pickAnswerId({}, TOP);
  const rows = (await workCharacters(work)).filter(x => x.image && x.rank <= 1);
  return rows[Math.floor(Math.random() * rows.length)];
}

export function homeCharacter() {
  const box = h('figure.mascot', { 'aria-hidden': 'true' });
  pickOne().then(c => {
    if (!c) return box.remove();
    box.append(h('img', { src: c.image, alt: '', referrerPolicy: 'no-referrer' }), h('figcaption', c.title));
  }).catch(() => box.remove());
  return box;
}
