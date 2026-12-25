// 對局中的表情貼圖：只是互相看得到，不寫進房間狀態，不影響猜題
import { h, button } from './ui.js';

export const EMOTE_COUNT = 20;
export const validEmote = id => Number.isInteger(id) && id >= 1 && id <= EMOTE_COUNT;
const src = id => `assets/stickers/${id}.webp`;
const SHOW_MS = 3500, MAX_SHOWN = 8;
// 左右分四道輪流出發，幾個人同時發也不會疊在一起
const LANES = [50, 25, 1, 74];
let lane = 0;

let dock = null, send = () => {};

// 按鈕放在 #app 外面，畫面重畫時開著的選單和輸入中的字都不受影響
export function mountEmotes(onPick) {
  send = onPick;
  if (dock) return;
  const panel = h('div.emote-panel', { hidden: true }, Array.from({ length: EMOTE_COUNT }, (_, i) =>
    button(h('img', { src: src(i + 1), alt: `表情 ${i + 1}`, loading: 'lazy' }), () => { panel.hidden = true; send(i + 1); })));
  const toggle = button('表情', () => { panel.hidden = !panel.hidden; }, { class: 'emote-toggle' });
  dock = h('div.emotes', panel, toggle);
  dock.onmousedown = e => e.preventDefault(); // 打字打到一半按表情，鍵盤留著
  document.body.append(dock);
}

export function unmountEmotes() {
  dock?.remove();
  dock = null;
  document.querySelector('.bubbles')?.remove();
}

export function showEmote(name, id, face = null) {
  if (!validEmote(id)) return;
  let box = document.querySelector('.bubbles');
  if (!box) document.body.append(box = h('div.bubbles', { 'aria-live': 'polite' }));
  const item = h('figure', h('img', { src: src(id), alt: '' }), h('figcaption', face ? h('img.face', { src: face, alt: '', referrerPolicy: 'no-referrer' }) : null, name));
  item.style.left = `${LANES[lane++ % LANES.length] + Math.random() * 2 - 1}%`;
  box.append(item);
  while (box.children.length > MAX_SHOWN) box.firstChild.remove();
  setTimeout(() => item.remove(), SHOW_MS);
}
