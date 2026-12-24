// 全螢幕搜尋：邊打邊出結果、附封面、往下捲動繼續載入
import { h, button, cover } from './ui.js';
import { popularList, searchList, popularCharacters, searchCharacters } from './vndb.js';
import { openSheet } from './sheet.js';

// 「搜角色」列出立繪與出自哪部，點了就是選那部作品
// opts: { title, pick(item), mark(id) => 文字|null, confirm?: 按鈕前綴, toggle?: 可重複點選 }
export function openSearch(opts) {
  let results = [], seq = 0, timer, page = 1, more = false, busy = false, query = '', chosen = null, kind = 'work';
  const input = h('input', { type: 'search', autocomplete: 'off', enterKeyHint: 'search', placeholder: '作品名或開發商', 'aria-label': '搜尋' });
  const status = h('p.hint', { role: 'status' });
  const list = h('ul.results');
  const tail = h('p.hint.center');
  const go = button('', () => { const item = chosen; if (!item) return; sheet.close(); opts.pick(item); }, { class: 'primary' });
  const foot = h('div.sheet-foot', { hidden: true }, go);

  const tabs = ['work', 'char'].map(value => button(value === 'work' ? '搜作品' : '搜角色', () => {
    if (kind === value) return;
    kind = value;
    chosen = null;
    foot.hidden = true;
    input.placeholder = kind === 'work' ? '作品名或開發商' : '角色名';
    load();
  }, { 'data-kind': value }));
  const keyOf = item => item.key ?? item.id;

  function row(item) {
    const mark = opts.mark?.(item.id);
    const b = button([
      cover(item.image, item.title, item.work ? 'portrait' : ''),
      h('span.text', h('b', item.title), item.original !== item.title ? h('small', item.original) : null, h('small', item.match || item.sub)),
      mark ? h('em', mark) : null,
    ], () => {
      if (!opts.confirm) { opts.pick(item); return; }
      chosen = item;
      go.textContent = `${opts.confirm}《${item.work ?? item.title}》`;
      foot.hidden = false;
      input.blur();
      draw();
    }, { class: chosen && keyOf(chosen) === keyOf(item) ? 'on' : '', disabled: !!mark && !opts.toggle, 'data-id': item.id });
    return h('li', b);
  }
  const draw = () => list.replaceChildren(...results.map(row));
  const source = p => (kind === 'char' ? (query ? searchCharacters(query) : popularCharacters()) : (query ? searchList(query, p) : popularList(p)));

  async function loadMore() {
    const box = sheet.body;
    if (busy || !more || box.scrollHeight - box.scrollTop - box.clientHeight > 400) return;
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
      list.append(...fresh.map(row));
      tail.textContent = more ? '' : '沒有更多了';
    } catch (e) {
      if (mine !== seq) return;
      more = false;
      tail.replaceChildren(button(`${e.message}，重試`, load, { class: 'link' }));
    }
    busy = false;
    loadMore();
  }

  async function load() {
    const mine = ++seq;
    query = input.value.trim();
    tabs.forEach(b => b.classList.toggle('on', b.dataset.kind === kind));
    results = [];
    draw();
    status.textContent = query ? '搜尋中…' : '載入中…';
    more = false; busy = false; page = 1;
    tail.replaceChildren();
    try {
      const data = await source(1);
      if (mine !== seq) return; // 較舊的結果丟掉
      results = data.items;
      more = data.more;
      status.textContent = !query ? (kind === 'work' ? '熱門作品' : '熱門角色') : results.length ? '搜尋結果' : '找不到，換個寫法或改用日文原名';
    } catch (e) {
      if (mine !== seq) return;
      results = [];
      status.textContent = e.message;
      tail.replaceChildren(button('重試', load, { class: 'link' }));
    }
    sheet.body.scrollTop = 0;
    draw();
    loadMore();
  }

  input.oninput = () => { clearTimeout(timer); timer = setTimeout(load, 350); };
  const form = h('form', { onsubmit: e => { e.preventDefault(); input.blur(); clearTimeout(timer); load(); } }, input, h('div.seg', tabs));
  const sheet = openSheet(opts.title, { full: true, aside: opts.aside, head: form, foot, onClose: () => { clearTimeout(timer); seq++; opts.onClose?.(); } });
  sheet.body.append(status, list, tail);
  sheet.body.onscroll = loadMore;
  sheet.refresh = () => { const y = sheet.body.scrollTop; draw(); sheet.body.scrollTop = y; };
  load();
  return sheet;
}
