// 邊打邊出結果、附小圖、往下捲動繼續載入。猜題用頁面上的輸入列，指定作品用全螢幕面板。
// 「搜角色」列出立繪與出自哪部
import { h, button, cover } from './ui.js';
import { searchList, searchCharacters } from './vndb.js';
import { openSheet } from './sheet.js';
import { workCharacters } from './character.js';

// 注音還沒選字時不要拿符號去查
const BOPOMOFO = /[\u3105-\u312f\u02c7\u02ca\u02cb\u02d9]+/g;
const keyOf = item => item.key ?? item.id;

// 每列只放：小圖、名稱、一行副名稱（角色寫出自哪部）
export function row(item, mark, toggle, onclick) {
  const second = item.work ? item.original : item.original !== item.title ? item.original : null;
  return h('li', button([
    cover(item.image, item.title, 'thumb'),
    h('span.text', h('b', item.title), second ? h('small', second) : null),
    mark ? h('em', mark) : null,
  ], onclick, { disabled: !!mark && !toggle, 'data-id': item.id }));
}

// 沒打字就什麼都不列。opts: { input, box(捲動的容器), kind(), pick(item), mark(id), toggle, changed() }
function finder(opts) {
  let results = [], seq = 0, timer, page = 1, more = false, busy = false, query = '';
  const status = h('p.hint', { role: 'status' });
  const list = h('ul.results');
  const tail = h('p.hint.center');
  const ask = h('p.hint.center');
  const text = () => opts.input.value.replace(BOPOMOFO, '').trim();
  const make = raw => {
    const item = opts.map?.(raw) ?? raw;
    return row(item, opts.mark?.(item.id), opts.toggle, () => opts.pick(item));
  };
  const draw = () => { list.replaceChildren(...results.map(make)); opts.changed?.(); };
  const source = p => (opts.kind() === 'char' ? searchCharacters(query) : searchList(query, p));

  async function loadMore() {
    const box = opts.box;
    if (busy || !more || box.scrollHeight - box.scrollTop - box.clientHeight > 160 || !box.clientHeight) return;
    busy = true;
    const mine = seq;
    tail.textContent = '載入中…';
    try {
      const next = await source(page + 1);
      if (mine !== seq) return;
      page++;
      more = next.more;
      const seen = new Set(results.map(keyOf));
      const fresh = next.items.filter(x => !seen.has(keyOf(x)));
      results = [...results, ...fresh];
      list.append(...fresh.map(make));
      tail.textContent = more ? '' : '沒有更多了';
    } catch (e) {
      if (mine !== seq) return;
      more = false;
      tail.replaceChildren(button(`${e.message}，重試`, load, { class: 'link' }));
    }
    busy = false;
    loadMore();
  }

  function stop() { clearTimeout(timer); seq++; }

  async function load() {
    stop();
    const mine = seq;
    query = text();
    results = [];
    more = false; busy = false; page = 1;
    tail.replaceChildren();
    ask.replaceChildren();
    if (!query) { status.textContent = ''; draw(); return; }
    status.textContent = '搜尋中…';
    draw();
    let data;
    try {
      data = await source(1);
      if (mine !== seq) return; // 較舊的結果丟掉
      results = data.items;
      more = data.more;
      status.textContent = results.length ? '搜尋結果' : '找不到，換個寫法或改用日文原名';
    } catch (e) {
      if (mine !== seq) return;
      status.textContent = e.message;
      tail.replaceChildren(button('重試', load, { class: 'link' }));
    }
    opts.box.scrollTop = 0;
    draw();
    loadMore();
    // 公司旗下作品晚一點接上；還在打字就不查
    if (!data?.extra) return;
    const append = async () => {
      const works = await data.extra();
      if (mine !== seq) return;
      const seen = new Set(results.map(keyOf));
      const added = works.filter(x => !seen.has(keyOf(x)));
      results = [...results, ...added];
      list.append(...added.map(make));
      ask.textContent = data.ask && !added.length ? '沒有其他結果' : '';
      opts.changed?.();
    };
    // 題庫裡找得到就不自動往外查，省查詢額度；要找冷門的按這裡
    if (data.ask) ask.replaceChildren(button('沒有要找的？查更多', () => { ask.textContent = '查詢中…'; append(); }, { class: 'link' }));
    else timer = setTimeout(append, 250);
  }

  return {
    nodes: [status, list, tail, ask],
    load, stop, draw, loadMore,
    later: () => { stop(); timer = setTimeout(load, 200); },
  };
}

function kindButtons(current, pick, order = ['work', 'char']) {
  const tabs = order.map(value => button(value === 'work' ? '搜作品' : '搜角色', () => pick(value), { 'data-kind': value }));
  const paint = () => tabs.forEach(b => b.classList.toggle('on', b.dataset.kind === current()));
  paint();
  return { el: h('div.seg', tabs), paint };
}

// 指定作品用的全螢幕面板。opts: { title, pick(item), mark(id) => 文字|null, toggle?: 可重複點選, onClose }
export function openSearch(opts) {
  let kind = opts.only ?? 'work';
  const input = h('input', { type: 'search', autocomplete: 'off', enterKeyHint: 'search', placeholder: kind === 'char' ? '角色名或作品名' : '作品名或公司名', 'aria-label': '搜尋' });
  const tabs = kindButtons(() => kind, value => {
    if (kind === value) return;
    kind = value;
    tabs.paint();
    input.placeholder = kind === 'work' ? '作品名或公司名' : '角色名';
    found.load();
  });
  const form = h('form', { onsubmit: e => { e.preventDefault(); input.blur(); found.load(); } }, input, opts.only ? null : tabs.el);
  const sheet = openSheet(opts.title, { full: true, head: form, onClose: () => { found.stop(); opts.onClose?.(); } });
  const found = finder({ ...opts, input, box: sheet.body, kind: () => kind });
  input.oninput = found.later;
  sheet.body.append(...found.nodes);
  sheet.body.onscroll = found.loadMore;
  sheet.refresh = () => { const y = sheet.body.scrollTop; found.draw(); sheet.body.scrollTop = y; };
  found.load();
  return sheet;
}

// 猜題輸入列：放在對局畫面上，打字就在下方出現下拉清單，點一下就猜。
// 房間更新時這個元素留在原地，打到一半不會被打斷。
// 猜作品只搜作品；猜角色可以直接搜角色，或搜作品、點一部列出它的角色。
// opts: { subject: 'work'|'char', pick(item), mark(id) }
export function guessBar(opts) {
  const chars = opts.subject === 'char';
  let kind = chars ? 'char' : 'work', open = false, work = null, seq = 0;
  const input = h('input', { type: 'search', autocomplete: 'off', enterKeyHint: 'search', 'aria-label': chars ? '猜角色' : '猜作品' });
  const drop = h('div.drop', { hidden: true });
  const panel = h('div', { hidden: true });
  const searched = h('div');
  const fit = () => {
    if (drop.hidden) return;
    const view = window.visualViewport;
    const bottom = view ? view.offsetTop + view.height : window.innerHeight;
    drop.style.maxHeight = `${Math.max(120, bottom - drop.getBoundingClientRect().top - 8)}px`;
  };
  const show = () => {
    if (!work) panel.replaceChildren();
    drop.hidden = !open || (!work && !input.value.replace(BOPOMOFO, '').trim());
    panel.hidden = !work;
    searched.hidden = !!work;
    fit();
  };
  const close = () => { open = false; show(); };
  const choose = item => { input.value = ''; work = null; seq++; close(); found.load(); input.blur(); opts.pick(item); };

  // 點了一部作品：列出它的角色
  async function openWork(item) {
    work = item;
    const mine = ++seq;
    input.blur();
    const back = button('‹ 回搜尋結果', () => { work = null; seq++; show(); }, { class: 'link' });
    const list = h('ul.results');
    const note = h('p.hint', { role: 'status' }, '載入角色中…');
    panel.replaceChildren(h('div.drop-head', back, h('b', item.title)), note, list);
    drop.scrollTop = 0;
    show();
    try {
      const rows = await workCharacters(item.id);
      if (mine !== seq) return;
      note.textContent = rows.length ? '點角色就猜' : '這部作品沒有角色資料';
      list.replaceChildren(...rows.map(c => row(c, opts.mark(c.id), false, () => choose(c))));
    } catch (e) {
      if (mine !== seq) return;
      note.textContent = e.message;
    }
    fit();
  }

  const found = finder({
    input, box: drop, kind: () => kind, changed: fit,
    mark: chars ? id => (kind === 'char' ? opts.mark(id) : null) : opts.mark,
    pick: item => (!chars ? choose(item) : kind === 'work' ? openWork(item) : choose(item)),
    // 猜角色時，搜到的角色用角色編號
    map: item => (chars && item.key ? { ...item, id: item.key } : item),
  });
  const hint = () => { input.placeholder = kind === 'work' ? (chars ? '作品或公司名，再選角色' : '輸入作品名或公司名') : '輸入角色名'; };
  const tabs = chars ? kindButtons(() => kind, value => {
    kind = value;
    work = null; seq++;
    tabs.paint();
    hint();
    open = true;
    found.load();
    show();
    input.focus();
  }, ['char', 'work']) : null;
  hint();
  input.oninput = () => { open = true; work = null; seq++; show(); found.later(); };
  input.onfocus = () => { open = true; show(); };
  input.onkeydown = e => { if (e.key === 'Escape') close(); };
  searched.append(...found.nodes);
  drop.append(searched, panel);
  drop.onscroll = () => { if (!work) found.loadMore(); };
  // 點清單和切換鈕時讓鍵盤留著
  drop.onmousedown = e => e.preventDefault();
  if (tabs) tabs.el.onmousedown = e => e.preventDefault();

  const el = h('form.guessbar', { onsubmit: e => { e.preventDefault(); open = true; work = null; found.load(); show(); } }, input, tabs?.el, drop);
  // 點清單裡會消失的按鈕時，事件目標已經不在畫面上，不能當成點到外面
  const outside = e => { if (!e.composedPath().includes(el)) close(); };
  document.addEventListener('pointerdown', outside);
  window.visualViewport?.addEventListener('resize', fit);
  window.visualViewport?.addEventListener('scroll', fit);

  return {
    el,
    // 查資料時暫停輸入
    update(pending) {
      input.disabled = pending;
      tabs?.el.querySelectorAll('button').forEach(b => { b.disabled = pending; });
      if (pending) { close(); input.placeholder = '查資料中…'; } else hint();
    },
    destroy() {
      found.stop();
      seq++;
      document.removeEventListener('pointerdown', outside);
      window.visualViewport?.removeEventListener('resize', fit);
      window.visualViewport?.removeEventListener('scroll', fit);
    },
  };
}
