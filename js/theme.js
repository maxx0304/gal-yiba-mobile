// 深色／淺色：沒按過就跟著裝置設定，按過就記在這支裝置上
import { button } from './ui.js';

const KEY = 'theme';
const root = document.documentElement;
const system = window.matchMedia?.('(prefers-color-scheme: dark)');
const saved = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
export const isDark = () => (root.dataset.theme ?? (system?.matches ? 'dark' : 'light')) === 'dark';

function apply(theme) {
  if (theme) root.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', isDark() ? '#0f1320' : '#eef1f7');
  for (const b of document.querySelectorAll('.theme')) b.textContent = label();
}
const label = () => (isDark() ? '改用淺色' : '改用深色');

export const themeButton = () => button(label(), () => {
  const next = isDark() ? 'light' : 'dark';
  try { localStorage.setItem(KEY, next); } catch { /* 無痕模式 */ }
  apply(next);
}, { class: 'link theme' });

apply(['light', 'dark'].includes(saved()) ? saved() : null);
system?.addEventListener?.('change', () => apply(null));
