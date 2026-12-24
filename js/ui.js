// 共用的畫面小工具與顯示文字
import { toTraditional } from './zh.js';
import { voteTierThresholds } from './core/comparison.js';

const app = document.getElementById('app');

// 一律用文字節點，API 與玩家輸入不會被當成 HTML
export function h(tag, props = {}, ...kids) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false));
  return el;
}
export const button = (text, onclick, className = '') => h('button', { type: 'button', textContent: text, onclick, className });

let lastKey = '';
export const currentScreen = () => lastKey;
// key 相同時保留捲動位置與展開狀態（例如別人猜題造成的重畫）
export function screen(key, body, actions = []) {
  const same = key === lastKey;
  const y = window.scrollY;
  const open = same ? [...app.querySelectorAll('details[open][data-id]')].map(d => d.dataset.id) : [];
  lastKey = key;
  app.replaceChildren(h('div', { className: 'body' }, body), h('div', { className: 'actions' }, actions));
  for (const id of open) app.querySelector(`details[data-id="${id}"]`)?.setAttribute('open', '');
  window.scrollTo(0, same ? y : 0);
}

export function details(id, summary, ...kids) {
  const el = h('details', {}, h('summary', {}, summary), kids);
  el.dataset.id = id;
  return el;
}

export const thumb = item => (item.image
  ? h('img', { src: item.image, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer' })
  : h('div', { className: 'noimg' }, String(item.title ?? '').slice(0, 6)));

// 沒標記的劇透通常寫在後段，先只露開頭
export function excerpt(text, max = 90) {
  const first = String(text).split(/\n+/).find(line => line.trim()) ?? '';
  const sentences = first.match(/[^。！？.!?]+[。！？.!?]?/g) ?? [first];
  let out = sentences[0];
  for (const s of sentences.slice(1)) { if ((out + s).length > max) break; out += s; }
  return out.length > max * 1.6 ? `${out.slice(0, max)}…` : out.trim();
}

export const section = (title, ...kids) => h('section', { className: 'group' }, h('h3', {}, title), kids);

export function segmented(label, current, options, choose, disabled = false) {
  return h('div', { className: 'seg' }, h('span', {}, label), h('div', {}, options.map(([value, text]) => {
    const b = button(text, () => choose(value), value === current ? 'on' : '');
    b.ariaPressed = String(value === current);
    b.disabled = disabled;
    return b;
  })));
}

export function check(label, checked, change) {
  const box = h('input', { type: 'checkbox', checked, onchange: () => change(box.checked) });
  return h('label', { className: 'check' }, h('span', {}, label), box);
}

export function sheet(title, onClose, ...kids) {
  const el = h('div', { className: 'sheet', role: 'dialog', ariaLabel: title });
  const close = () => { el.remove(); if (!document.querySelector('.sheet')) document.body.classList.remove('locked'); onClose?.(); };
  el.append(...kids.flat());
  document.body.append(el);
  document.body.classList.add('locked');
  return { el, close };
}

export const sheetHead = (title, done, ...kids) => h('div', { className: 'sheet-head' },
  h('nav', { className: 'topbar' }, h('span'), h('h2', {}, title), button('完成', done, 'text strong')), kids);

// ── 顯示文字 ──
export const MODE = {
  solo: ['單人', '自己猜，不用等人'],
  duel: ['1v1', '兩人比誰先猜中'],
  race: ['多人', '2–8 人同題競速'],
};
export const TIERS = [
  ['novice', '萌新', 100], ['standard', '入門', 250], ['veteran', '標準', 500],
  ['experienced', '小資歷', 750], ['master', '老資歷', 1024],
];
export const LABELS = {
  developer: '開發商', publisher: '發行商', scenarioWriter: '劇本家', heroineHairColor: '女主角髮色',
  releaseYear: '首發年份', playtime: '遊戲時長', vndbRating: 'VNDB 評分', bangumiRating: 'Bangumi 評分',
  vndbVoteCount: 'VNDB 票數', bangumiVoteCount: 'Bangumi 票數', animeAdaptation: '動畫化',
  ageRating: '全年齡', platforms: '平台', languages: '語言版本', tags: '作品標籤',
};
const WORDS = {
  very_short: '極短', short: '短篇', medium: '中篇', long: '長篇', very_long: '超長篇',
  none: '無動畫', announced: '已公布未播出', has_adaptation: '有動畫化',
  all_ages: '全年齡', restricted: '限制級', unknown: '未知',
  black: '黑', blond: '金', blue: '藍', brown: '棕', cyan: '青', green: '綠', grey: '灰', multicolored: '多色',
  orange: '橙', pink: '粉', red: '紅', teal: '藍綠', violet: '紫', white: '白',
};
const LANG = {
  ja: '日', en: '英', 'zh-Hans': '簡中', 'zh-Hant': '繁中', ko: '韓', ru: '俄', es: '西', fr: '法', de: '德',
  it: '義', 'pt-br': '葡（巴西）', vi: '越', th: '泰', id: '印尼', pl: '波', tr: '土', uk: '烏', ar: '阿',
};
export const tagText = tag => toTraditional(tag);

export function formatValue(key, value) {
  if (value == null || (Array.isArray(value) && !value.length)) return '沒有資料';
  if (Array.isArray(value)) {
    if (key === 'tags') return value.map(tagText).join('・');
    if (key === 'languages') {
      const names = value.map(v => LANG[v] ?? v);
      return names.length > 6 ? `${names.slice(0, 6).join('・')} 等 ${names.length} 種` : names.join('・');
    }
    return value.map(v => (key === 'heroineHairColor' ? WORDS[v] ?? v : v)).join('・');
  }
  if (typeof value === 'number') {
    if (key === 'vndbVoteCount' || key === 'bangumiVoteCount') return value.toLocaleString('zh-TW');
    if (key === 'vndbRating') return value.toFixed(2);
    if (key === 'bangumiRating') return value.toFixed(1);
    return String(value);
  }
  return WORDS[value] ?? value;
}

export function symbol(r) {
  if (r.hint === 'more') return '+';
  if (r.hint === 'fewer') return '−';
  if (r.direction === 'higher') return '↑';
  if (r.direction === 'lower') return '↓';
  return { exact: '✓', partial: '≈', miss: '✕', unknown: '?' }[r.status];
}
export function ariaText(r) {
  const status = { exact: '符合', partial: '接近', miss: '不符', unknown: '資料不足' }[r.status];
  const hint = { more: '，答案的項目更多', fewer: '，答案的項目更少', same_family: '，同一集團的品牌' }[r.hint] ?? '';
  const dir = { higher: '，答案更高', lower: '，答案更低' }[r.direction] ?? '';
  return status + hint + dir;
}

export const tierText = key => {
  const t = voteTierThresholds[key];
  return [...t.map((n, i) => `${i ? t[i - 1] : 0}–${n - 1}`), `${t.at(-1)}+`].join(' / ');
};

const WIDE = new Set(['developer', 'publisher', 'scenarioWriter', 'tags', 'languages']);

export function guessCard(g) {
  const title = { exact: '猜中了', partial: '同系列', miss: '' }[g.titleStatus];
  return h('article', { className: 'guess' },
    h('header', { className: '' },
      thumb({ image: g.cover, title: g.displayTitle }),
      h('div', {}, h('b', {}, g.displayTitle), h('small', {}, `第 ${g.guessNumber} 次${title ? `・${title}` : ''}`)),
      h('span', { className: `pill ${g.titleStatus}` }, { exact: '✓ 正解', partial: '≈ 系列', miss: '✕' }[g.titleStatus])),
    h('div', { className: 'cells' }, g.comparison.map(r => {
      const el = h('div', { className: `cell ${r.status}${WIDE.has(r.key) ? ' wide' : ''}` },
        h('small', {}, LABELS[r.key], h('b', { ariaHidden: 'true' }, symbol(r))),
        h('span', {}, formatValue(r.key, r.guessValue)));
      el.setAttribute('aria-label', `${LABELS[r.key]}：${formatValue(r.key, r.guessValue)}，${ariaText(r)}`);
      return el;
    })));
}

export const legend = () => h('div', { className: 'legend' },
  h('span', { className: 'exact' }, '✓ 相同'), h('span', { className: 'partial' }, '接近'),
  h('span', { className: 'miss' }, '不符'), h('span', { className: 'unknown' }, '沒有資料'),
  h('span', {}, '↑↓ 答案更高／低'), h('span', {}, '+− 答案項目更多／少'));
