// 深色／淺色：沒按過就跟著裝置設定，按過就記在這支裝置上
import { h, button } from './ui.js';

const KEY = 'theme';
const root = document.documentElement;
const system = window.matchMedia?.('(prefers-color-scheme: dark)');
const saved = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
export const isDark = () => (root.dataset.theme ?? (system?.matches ? 'dark' : 'light')) === 'dark';

function apply(theme) {
  if (theme) root.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', isDark() ? '#0f1320' : '#eef1f7');
  for (const b of document.querySelectorAll('.theme')) paint(b);
}
// 圖示開關：左太陽、右月亮，滑鈕停在目前的模式
function paint(b) {
  b.setAttribute('aria-checked', String(isDark()));
}

export function themeButton({ corner = false } = {}) {
  const b = button([h('span', '☀\uFE0E'), h('span', '☾\uFE0E'), h('i')], () => {
    const next = isDark() ? 'light' : 'dark';
    try { localStorage.setItem(KEY, next); } catch { /* 無痕模式 */ }
    apply(next);
  }, { class: corner ? 'theme corner' : 'theme', role: 'switch', 'aria-label': '深色模式' });
  paint(b);
  return b;
}

apply(['light', 'dark'].includes(saved()) ? saved() : null);
system?.addEventListener?.('change', () => apply(null));
