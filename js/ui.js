// 畫面元件
import { LABELS, formatValue, verdictText, tagText } from './format.js';
import { voteTierThresholds } from './core/comparison.js';
export { LABELS, formatValue, tagText };
import { clueFor } from './clues.js';

// h('div.a.b', {屬性}, 子節點…)；一律用文字節點，API 與玩家輸入不會被當成 HTML
export function h(spec, props, ...kids) {
  const [tag, ...classes] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (props instanceof Node || Array.isArray(props) || typeof props !== 'object') { kids.unshift(props); props = null; }
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined) continue;
    if (k === 'class') el.className = [el.className, v].filter(Boolean).join(' ');
    else if (k.startsWith('aria-') || k.startsWith('data-') || k === 'role') el.setAttribute(k, v);
    else el[k] = v;
  }
  el.append(...kids.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false && k !== ''));
  return el;
}
export const button = (content, onclick, props = {}) => h('button', { type: 'button', onclick, ...props }, content);
// 暱稱決定頭像顏色，同一個人每次都一樣
export const face = name => ({ 'data-initial': [...String(name)][0] ?? '?', style: `--hue:${[...String(name)].reduce((n, c) => n * 31 + c.codePointAt(0), 7) % 360}` });

// 清單裡的小頭像：有角色圖用圖，沒有就用暱稱第一個字
export const avatar = p => (p.avatar
  ? h('img.face', { src: p.avatar, alt: '', referrerPolicy: 'no-referrer' })
  : h('span.face', { ...face(p.name) }));

// 猜中時撒一把紙片（系統開「減少動態」就不撒）
export function confetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = h('div.confetti', { 'aria-hidden': 'true' }, Array.from({ length: 70 }, (_, i) => h('i', {
    style: `left:${Math.random() * 100}%;--hue:${(i * 47) % 360};--delay:${Math.random() * .5}s;--drift:${Math.random() * 120 - 60}px;--spin:${Math.random() * 900 - 450}deg`,
  })));
  document.body.append(box);
  setTimeout(() => box.remove(), 3000);
}

export const fill = (region, ...kids) => region.replaceChildren(...kids.flat(Infinity).filter(Boolean));

export const cover = (src, title, className = '') => (src
  ? h('img.cover', { src, alt: '', loading: 'lazy', decoding: 'async', referrerPolicy: 'no-referrer', class: className, 'data-title': String(title ?? '') })
  : h('span.cover.noimg', { class: className }, String(title ?? '').slice(0, 4)));

// 圖沒載出來（網路不穩、撞到流量上限）自動重抓，間隔拉長到一分鐘好撐過限流；都不行才換成文字
export const RETRY_MS = [1000, 3000, 8000, 20_000, 60_000];
const isRemote = img => img.tagName === 'IMG' && img.src.startsWith('https://t.vndb.org/');
function retry(img, wait) {
  const tried = Number(img.dataset.retry ?? 0), src = img.src;
  if (tried < RETRY_MS.length) {
    img.dataset.retry = tried + 1;
    img.dataset.waiting = '1';
    img.removeAttribute('src');
    // 隔一下再放回去，瀏覽器才會真的放棄卡住的那次；同一輪放回去會接著等舊的連線
    setTimeout(() => { delete img.dataset.waiting; img.src = src; }, wait ?? RETRY_MS[tried]);
  } else if (img.classList.contains('cover')) {
    const text = h('span.cover.noimg', String(img.dataset.title ?? '').slice(0, 4));
    text.className = `${img.className} noimg`;
    img.replaceWith(text);
  }
}
globalThis.document?.addEventListener('error', ({ target: img }) => { if (isRemote(img)) retry(img); }, true);

// 連線卡住時瀏覽器不會報錯，圖會一直空白：看得到的圖等太久就當作失敗，重新連一次
export const STALL_MS = 10_000;
const since = new WeakMap();
if (globalThis.document) setInterval(() => {
  if (document.hidden) return;
  for (const img of document.images) {
    if (img.complete || img.dataset.waiting || !isRemote(img)) { since.delete(img); continue; }
    const box = img.getBoundingClientRect();
    if (!box.width || box.bottom < 0 || box.top > innerHeight) { since.delete(img); continue; } // 還沒捲到的本來就不載
    if (!since.has(img)) since.set(img, Date.now());
    else if (Date.now() - since.get(img) >= STALL_MS) { since.delete(img); retry(img, 200); }
  }
}, 2000);

// 沒標記的劇透通常寫在後段，先只露開頭
export function excerpt(text, max = 90) {
  const first = String(text).split(/\n+/).find(line => line.trim()) ?? '';
  const sentences = first.match(/[^。！？.!?]+[。！？.!?]?/g) ?? [first];
  let out = sentences[0];
  for (const s of sentences.slice(1)) { if ((out + s).length > max) break; out += s; }
  return out.length > max * 1.6 ? `${out.slice(0, max)}…` : out.trim();
}


// 記分板：每個人一列，總分在前，最近的題目排在左邊
export function scoreboard(players, history, you) {
  const rounds = [...history].reverse();
  const ranked = [...players].sort((a, b) => b.wins - a.wins);
  return h('div.board-scroll', h('table.scoreboard',
    h('thead', h('tr', h('th', '玩家'), h('th', '總分'), rounds.map(r => h('th', `第${r.number}題`)))),
    h('tbody', ranked.map(p => h('tr', { class: p.id === you ? 'mine' : '' },
      h('th', avatar(p), p.name), h('td.total', String(p.wins)),
      rounds.map(r => { const n = r.gains[p.id]?.points; return h('td', n > 0 ? { class: 'got' } : {}, n > 0 ? `+${n}` : String(n ?? 0)); }))))));
}

// 大家猜的順序：一人一欄，由上往下是第 1、2、3 次。猜中的人依先後排在前面
export function orderTable(players, everyone, solvers, you, pick) {
  const rank = id => (solvers.includes(id) ? solvers.indexOf(id) : solvers.length);
  const cols = players.filter(p => everyone[p.id]).sort((a, b) => rank(a.id) - rank(b.id));
  const rows = Math.max(0, ...cols.map(p => everyone[p.id].length));
  if (!rows) return h('p.hint.center', '還沒有人猜');
  return h('div.board-scroll', h('table.order',
    h('thead', h('tr', h('th', ''), cols.map(p => h('th', { class: p.id === you ? 'mine' : '' },
      button([avatar(p), h('b', p.name), solvers.includes(p.id) ? h('small', `第 ${solvers.indexOf(p.id) + 1} 個猜中`) : h('small', '沒猜中')], () => pick(p.id))))),),
    h('tbody', Array.from({ length: rows }, (_, i) => h('tr', h('th', String(i + 1)), cols.map(p => {
      const g = everyone[p.id][i];
      if (!g) return h('td', '');
      if (g.timeout) return h('td', h('small', '超時'));
      if (g.lookup) return h('td', h('small', `查 ${g.lookup}`));
      const hit = g.comparison.filter(c => c.status === 'exact').length;
      return h('td', { class: g.titleStatus === 'miss' ? '' : g.titleStatus },
        cover(g.cover, g.displayTitle), h('span', g.displayTitle), h('small', g.titleStatus === 'exact' ? '猜中' : `中 ${hit} 項`));
    }))))));
}

// 主要角色立繪橫列
export const castRow = cast => (cast?.length
  ? h('div.cast', cast.map(c => h('figure', cover(c.image, c.name, 'portrait'), h('figcaption', c.name))))
  : null);


// 線索板：同樣的版面，整理所有猜測後「目前知道什麼」
// title：寬螢幕並排時，線索板要有和猜測卡一樣高的頭，兩邊的列才對得齊
export function clueBoard(keys, guesses, title) {
  // 分列、順序、名稱都和猜測卡片一樣；猜中過同系列就放在最上面
  const hits = [...new Set(guesses.filter(g => g.titleStatus === 'partial').flatMap(relatedTitles))];
  // 只收命中的：沒中的不列，整項都沒中就整列不出現（要看沒中什麼，翻猜測紀錄）
  const rows = ROWS.map(([label, rowKeys]) => {
    const chips = rowKeys.filter(k => keys.includes(k)).flatMap(key => {
      const clue = clueFor(key, guesses);
      const source = SOURCE[key] ?? '';
      // 清單型的 yes 是確定有的；範圍型（年份、評分）只有確定時才是綠色
      const tone = clue.state === 'solved' || clue.hint ? 'exact' : 'partial';
      return [...clue.yes.map(t => h(`span.val.${tone}`, source + t)), ...(clue.hint ?? []).map(t => h('span.val.partial', t))];
    });
    return chips.length ? [h('dt', label), h('dd', { 'data-key': rowKeys[0] }, chips)] : null;
  }).filter(Boolean);
  if (hits.length) rows.unshift([h('dt', '同系列'), h('dd', hits.map(t => h('span.val.partial', `《${t}》`)))]);
  return h('article.guess.board', title ? h('header', h('div', h('b', title), h('small', `猜過 ${guesses.length} 次`))) : null,
    rows.length ? h('dl.facts', rows) : h('p.hint', '還沒有命中的線索。'));
}

// 一次猜測一張卡：左邊項目名、右邊彩色小標籤。清單型的項目逐個上色，中了哪幾個一眼看得出來
const ROWS = [
  ['開發商', ['developer']], ['發行商', ['publisher']], ['劇本家', ['scenarioWriter']], ['繪師', ['artist']], ['發售年份', ['releaseYear']],
  ['評分', ['vndbRating', 'bangumiRating']],
  ['類型', ['playtime', 'ageRating', 'animeAdaptation']], ['平台', ['platforms']], ['語言', ['languages']],
  ['女主髮色', ['heroineHairColor']], ['標籤', ['tags']],
  // 猜角色
  ['作品性質', ['genre']],
  ['性別身分', ['sex', 'role']], ['髮色', ['hair']], ['瞳色', ['eyes']], 
  ['登場作品', ['appearances']], ['登場年份', ['debutYear', 'latestYear']], ['最高評分', ['topRating']], 
  ['標籤', ['traits']],
];
// 點項目名或那一列的標籤會跳出的說明
export const HELP = {
  同系列: '你猜過的這些，和答案是同一部或同一系列（續作、前作、外傳、FD 等）。',
  開發商: '製作公司。猜角色時看的是他代表作（最多人評分的那部）的公司。',
  發行商: '發行公司。',
  劇本家: '寫劇本的人。猜角色時看代表作。',
  繪師: '原畫（沒有原畫資料時看角色設計）。猜角色時看代表作。',
  發售年份: '第一次發售的西元年。箭頭表示答案比你猜的晚（↑）或早（↓），黃色代表差 2 年內。',
  評分: 'VNDB 和 Bangumi 上這部作品的分數（滿分 10）。黃色代表差 0.3 分內。',
  類型: '遊玩時數長短、是否全年齡、有沒有改編動畫。',
  平台: '有推出過的平台。同一家的主機算同一個。',
  語言: '官方推出過的語言。',
  女主髮色: '可攻略女主角的髮色。',
  標籤: '題材、屬性等標籤。綠色是答案也有的。',
  作品性質: '角色出場作品的類型與題材，例如劇情作、奇幻。',
  性別身分: '角色性別，以及在作品裡是主角、主要角色還是配角。',
  髮色: '角色的髮色。',
  瞳色: '角色的瞳色。',
  登場作品: '這個角色出場過幾部作品。',
  登場年份: '「首次」是角色第一次出場的年份，「最近」是最新一部出場作品的年份。',
  最高評分: '角色出場過的作品裡，VNDB 分數最高那一部的分數（滿分 10）。是作品的分數，不是角色的。',
};

// 票數只比級距，直接寫級距，不寫實際數字
function tierText(key, value) {
  const t = voteTierThresholds[key] ?? voteTierThresholds.vndbVoteCount;
  const i = t.filter(n => value >= n).length;
  const n = x => x.toLocaleString('zh-TW');
  return i === t.length ? `${n(t[i - 1])} 票以上` : `${n(i ? t[i - 1] : 0)}–${n(t[i] - 1)} 票`;
}
const SOURCE = { vndbRating: 'VNDB ', bangumiRating: 'BGM ', vndbVoteCount: 'VNDB ', bangumiVoteCount: 'BGM ', debutYear: '首次 ', latestYear: '最近 ' };
const same = s => String(s).normalize('NFKC').trim().toLocaleLowerCase();

const chip = (status, text, mark, label) => h(`span.val.${status}`, { 'aria-label': label }, text, mark ? h('b', { 'aria-hidden': 'true' }, mark) : null);

export function chips(r) {
  const name = LABELS[r.key];
  if (r.status === 'unknown' || r.guessValue == null) return [chip('unknown', `${SOURCE[r.key] ?? ''}沒有資料`, '', `${name}：沒有資料`)];
  if (Array.isArray(r.guessValue)) {
    if (!r.guessValue.length) return [chip('unknown', '沒有資料', '', `${name}：沒有資料`)];
    const hit = new Set((r.overlap ?? []).map(same));
    const list = r.guessValue.map(v => {
      const ok = r.status === 'exact' || hit.has(same(v));
      return chip(ok ? 'exact' : 'miss', formatValue(r.key, [v]), ok ? '✓' : '', `${name}：${formatValue(r.key, [v])}，${ok ? '相同' : '不對'}`);
    });
    if (r.hint === 'same_family') list.push(chip('partial', '同集團', '≈', `${name}：同一集團的品牌`));
    return list;
  }
  const value = r.basis === 'tier' ? tierText(r.key, r.guessValue) : formatValue(r.key, r.guessValue);
  const text = `${SOURCE[r.key] ?? ''}${value}`;
  const mark = r.direction === 'higher' ? '↑' : r.direction === 'lower' ? '↓' : { exact: '✓', partial: '≈' }[r.status] ?? '';
  return [chip(r.status, text, mark, `${name}：${text}，${verdictText(r)}`)];
}

const seriesWord = g => (g.kind === 'char' && g.sameWork ? '同作品' : '同系列');
// 猜作品時「同系列」指的就是猜的這部；猜角色列出是哪幾部
const relatedTitles = g => (g.kind === 'char' ? g.related ?? [] : [g.displayTitle]);
export const seriesText = g => `與答案${seriesWord(g)}${relatedTitles(g).map(t => `《${t}》`).join('')}`;

export function guessCard(g) {
  if (g.lookup) return h('article.guess.timeout.looked', { 'data-lookup': g.lookup }, h('header', h('div', h('b', `查了 ${g.lookup}`), h('small', `第 ${g.guessNumber} 次`))));
  if (g.timeout) return h('article.guess.timeout', h('header', h('div', h('b', '超時，扣一次'), h('small', `第 ${g.guessNumber} 次`))));
  const byKey = new Map(g.comparison.map(r => [r.key, r]));
  return h('article.guess',
    h('header', cover(g.cover, g.displayTitle),
      h('div', h('b', g.displayTitle), h('small', `第 ${g.guessNumber} 次${g.work ? `，《${g.work}》` : ''}`)),
      g.titleStatus === 'miss' ? null : h('em', { class: g.titleStatus }, g.titleStatus === 'exact' ? '就是它' : seriesWord(g))),
    g.titleStatus === 'partial' ? h('p.series', seriesText(g)) : null,
    castRow(g.cast),
    h('dl.facts', ROWS.map(([label, keys]) => {
      const present = keys.filter(k => byKey.has(k));
      return present.length ? [h('dt', label), h('dd', present.flatMap(k => chips(byKey.get(k))))] : null;
    })));
}
