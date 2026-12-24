// 作品搜尋清單：邊打邊出結果、附封面、往下滑繼續載入。題庫與猜題共用。
import { h, button, thumb, sheet, sheetHead } from './ui.js';
import { popularList, searchList } from './vndb.js';

// opts: { title, note, state(id) => '已加入'|'猜過了'|null, pick(item), confirmLabel?, disabledStates, onClose }
export function openSearch(opts) {
  let results = [], seq = 0, timer, page = 1, more = false, busy = false, chosen = null, query = '';
  const input = h('input', {
    type: 'search', enterKeyHint: 'search', autocomplete: 'off', ariaLabel: '搜尋作品',
    placeholder: '作品名或開發商，中／日／英皆可',
  });
  const status = h('p', { className: 'muted', role: 'status' });
  const grid = h('div', { className: 'grid' });
  const tail = h('p', { className: 'muted center' });
  const confirmButton = button('', () => { const item = chosen; if (!item) return; view.close(); opts.pick(item); }, 'primary');
  const bar = h('div', { className: 'confirm', hidden: true }, confirmButton);
  const body = h('div', { className: 'sheet-body', onscroll: () => loadMore() }, status, grid, tail);

  function tile(item) {
    const state = opts.state?.(item.id);
    const on = state || chosen?.id === item.id;
    const b = button('', () => {
      if (opts.confirmLabel) {
        chosen = item;
        confirmButton.textContent = `${opts.confirmLabel}《${item.title}》`;
        bar.hidden = false;
        input.blur();
      } else opts.pick(item);
      draw();
    }, on ? 'tile on' : 'tile');
    b.dataset.id = item.id;
    b.disabled = !!state && !!opts.lockState;
    b.ariaPressed = String(!!on);
    b.append(thumb(item), h('span', { className: 'name' }, item.title), h('span', { className: 'sub' }, item.match || item.sub));
    if (state) b.append(h('em', {}, state));
    return b;
  }
  const draw = () => grid.replaceChildren(...results.map(tile));

  const source = p => (query ? searchList(query, p) : popularList(p));

  async function loadMore() {
    if (busy || !more || body.scrollHeight - body.scrollTop - body.clientHeight > 500) return;
    busy = true;
    const mine = seq;
    tail.replaceChildren('載入中…');
    try {
      const next = await source(page + 1);
      if (mine !== seq) return;
      page++;
      more = next.more;
      const seen = new Set(results.map(x => x.id));
      const fresh = next.items.filter(x => !seen.has(x.id));
      results = [...results, ...fresh];
      grid.append(...fresh.map(tile));
      tail.replaceChildren(more ? '' : '沒有更多了');
    } catch (e) {
      if (mine !== seq) return;
      // 失敗就停住，讓使用者按一下重試，避免一直打 API
      tail.replaceChildren(button(`${e.message}（點一下重試）`, () => { tail.replaceChildren(); busy = false; loadMore(); }));
      return;
    }
    busy = false;
    loadMore();
  }

  async function load() {
    const mine = ++seq;
    query = input.value.trim();
    status.textContent = query ? '搜尋中…' : '載入中…';
    more = false; busy = false; page = 1;
    tail.replaceChildren();
    body.scrollTo(0, 0);
    try {
      const data = await source(1);
      if (mine !== seq) return; // 較舊的結果丟掉
      results = data.items;
      more = data.more;
      status.textContent = !query ? '熱門作品' : results.length ? '搜尋結果' : '找不到，換個寫法或改用日文原名';
    } catch (e) {
      if (mine !== seq) return;
      results = [];
      status.textContent = e.message;
      tail.replaceChildren(button('重試', load));
    }
    draw();
    loadMore();
  }

  input.oninput = () => { clearTimeout(timer); timer = setTimeout(load, 600); };
  const view = sheet(opts.title, () => { clearTimeout(timer); seq++; opts.onClose?.(); });
  view.el.append(
    sheetHead(opts.title, () => view.close(),
      opts.note ? h('p', { className: 'muted' }, opts.note) : null,
      h('form', { onsubmit: e => { e.preventDefault(); input.blur(); clearTimeout(timer); load(); } }, input)),
    body, bar);
  load();
  return { close: view.close, refresh: draw };
}
