// 由下往上的面板。面板在主畫面之外，房間更新重畫時不會打斷正在打字的人。
import { h, button } from './ui.js';

const open = [];
export function openSheet(title, { full = false, aside = null, head = null, foot = null, render = null, onClose } = {}) {
  const body = h('div.sheet-body');
  const sheet = {
    body,
    el: null,
    close() {
      const at = open.indexOf(sheet);
      if (at < 0) return;
      open.splice(at, 1);
      sheet.el.remove();
      if (!open.length) document.body.classList.remove('locked');
      onClose?.();
    },
    refresh() {
      if (!render) return;
      const y = body.scrollTop;
      const opened = [...body.querySelectorAll('details[open][data-id]')].map(d => d.dataset.id);
      body.replaceChildren(...[render()].flat(Infinity).filter(Boolean));
      for (const id of opened) body.querySelector(`details[data-id="${id}"]`)?.setAttribute('open', '');
      body.scrollTop = y;
    },
  };
  sheet.el = h('div.scrim', { onclick: e => { if (e.target === sheet.el) sheet.close(); } },
    h('div.sheet', { class: full ? 'full' : '', role: 'dialog', 'aria-label': title },
      h('header', h('h2', title), aside, button('關閉', () => sheet.close(), { class: 'link' })),
      head, body, foot));
  document.body.append(sheet.el);
  document.body.classList.add('locked');
  open.push(sheet);
  sheet.refresh();
  return sheet;
}
export const refreshSheets = () => { for (const s of [...open]) s.refresh(); };
export const closeSheets = () => { for (const s of [...open]) s.close(); };
