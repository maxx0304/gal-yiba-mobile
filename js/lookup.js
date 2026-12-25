// 查資料：用一個條件（年份、公司、繪師、劇本家、標籤）列出全部符合的作品，查一次扣一心。
// 每次都是全新的查詢，不能在結果裡再篩；清單也不寫年份、公司，要自己拿線索去對。
import { h, button } from './ui.js';
import { post, cached, listItem, poolFilters, rankKeys, searchDevelopers, LIST_FIELDS } from './vndb.js';
import { snapWorks, snapMakers } from './snapshot.js';
import { workCharacters } from './character.js';
import { openSheet, closeSheets } from './sheet.js';
import { row } from './search.js';
import { tagChoices } from './styles.js';
import { toTraditional, toSimplified } from './zh.js';

export const KINDS = { year: '年份', company: '公司', artist: '繪師', writer: '劇本家', tag: '標籤' };
const HINTS = { year: '西元年，例如 2009', company: '公司名，例如 Key', artist: '繪師名，例如 樋上いたる', writer: '劇本家名，例如 麻枝准', tag: '標籤，例如 泣系、奇幻、吸血鬼' };
const PAGE = 50;

// 答案一定在題庫快照裡時，直接在手機上比對，不用連線。
// 用的就是猜測卡上顯示的年份、公司、人名、標籤，所以查到的和線索一定對得上
export const answersInSnapshot = ({ pool, open }) => !open && !pool.developers?.length && !pool.includeOtome && !pool.includeChina && !pool.includeWest;
const has = (list, x) => (list ?? []).includes(x);
async function localCandidates(kind, text) {
  const makers = await snapMakers();
  if (!makers || !await snapWorks()) return null;
  if (kind === 'year') return /^(19[89]|20[0-4])\d$/.test(text) ? [{ label: text, test: w => w.releaseYear === Number(text) }] : [];
  // 有些標籤（戰鬥、後宮、燃系…）沒有 VNDB 編號，但卡片上有，一樣可以查
  if (kind === 'tag') return tagMatches(text, (await snapWorks()).flatMap(w => w.allTags ?? [])).map(t => ({ label: toTraditional(t.label), test: w => has(w.allTags, t.label) || t.ids.some(id => has(w.find.tags, id)) }));
  if (kind === 'company') return (await searchDevelopers(text)).map(d => ({ label: d.original || d.name, sub: d.original ? d.name : '', test: w => has(w.find.makers, d.id) }));
  const field = kind === 'writer' ? 'scenarioWriter' : 'artist';
  const names = new Set((await snapWorks()).flatMap(w => w[field] ?? []));
  return rankKeys(makers.staff.filter(s => names.has(s[0])), text, s => s[1]).slice(0, 15).map(([name]) => ({ label: name, test: w => has(w[field], name) }));
}
const localPage = async (test, pool, page) => {
  const all = (await snapWorks()).filter(w => (!pool.allAgesOnly || w.allAges) && test(w));
  return {
    count: all.length, more: all.length > page * PAGE,
    results: all.slice((page - 1) * PAGE, page * PAGE).map(w => ({ id: w.id, title: w.displayTitle, original: w.originalTitle, image: w.cover })),
  };
};
const tagMatches = (text, shown = []) => {
  const key = toSimplified(text).toLowerCase(), known = tagChoices(), labels = new Set(known.map(t => t.label));
  return [...known, ...[...new Set(shown)].filter(t => !labels.has(t)).map(label => ({ label, ids: [] }))].filter(t => toSimplified(t.label).toLowerCase().includes(key)).slice(0, 20);
};

// 打的字對到哪些條件。回傳 [{ label, filter 或 test }]
export async function candidates(kind, text, where) {
  const local = answersInSnapshot(where) ? await localCandidates(kind, text) : null;
  return local ?? remoteCandidates(kind, text);
}
async function remoteCandidates(kind, text) {
  if (kind === 'year') {
    return /^(19[89]|20[0-4])\d$/.test(text) ? [{ label: text, filter: ['and', ['released', '>=', `${text}-01-01`], ['released', '<=', `${text}-12-31`]] }] : [];
  }
  if (kind === 'tag') {
    return tagMatches(text)
      .map(t => ({ label: toTraditional(t.label), filter: tagFilter(t.ids) }));
  }
  const table = kind === 'company' ? 'producer' : 'staff';
  const { results } = await cached(`${table}:${text}`, () => post(table, { filters: ['search', '=', text], fields: 'name,original', results: 15 }));
  const seen = new Set();
  return results.filter(x => !seen.has(x.id) && seen.add(x.id)).map(x => {
    const own = ['id', '=', x.id];
    return {
      label: x.original || x.name, sub: x.original ? x.name : '',
      filter: kind === 'company' ? ['developer', '=', own]
        : ['staff', '=', ['and', own, kind === 'writer' ? ['role', '=', 'scenario'] : ['or', ['role', '=', 'art'], ['role', '=', 'chardesign']]]],
    };
  });
}
// 和猜測卡的標籤同一個標準：非劇透、分數 1.5 以上
const tagFilter = ids => { const each = ids.map(id => ['dtag', '=', [id, 0, 1.5]]); return each.length > 1 ? ['or', ...each] : each[0]; };

export const load = (query, pool, page) => (typeof query === 'function' ? localPage(query, pool, page) : remotePage(query, pool, page));
const remotePage = (query, pool, page) => cached(`look:${JSON.stringify([query, pool])}:${page}`, () => post('vn', {
  filters: ['and', poolFilters({ ...pool, developers: [] }), query], fields: LIST_FIELDS,
  sort: 'votecount', reverse: true, results: PAGE, page, ...(page === 1 ? { count: true } : {}),
}).then(r => ({ ...r, results: r.results.map(v => listItem(v)) })));

// 清單上方留一個倒數，才知道還剩多久
function clockFace(text) {
  const el = h('strong.sheet-clock', text());
  const timer = setInterval(() => { el.textContent = text(); }, 250);
  return { el, stop: () => clearInterval(timer) };
}

// 查過的清單，這支手機可以從紀錄卡免費再打開
const kept = new Map();
export const canReopen = label => kept.has(label);
export const reopen = (label, opts) => openResults(label, kept.get(label), opts);

// opts: { pool, char, clock(), mark(id), guess(item) }
function openResults(label, query, opts) {
  const clock = clockFace(opts.clock);
  const sheet = openSheet(label, { full: true, aside: clock.el, onClose: clock.stop });
  const note = h('p.hint', { role: 'status' }, '載入中…'), list = h('ul.results'), foot = h('div');
  let page = 0;
  const choose = item => {
    if (!confirm(`猜「${item.title}」？`)) return;
    closeSheets();
    opts.guess(item);
  };
  // 猜角色：點作品列出它的角色
  async function cast(item) {
    const box = h('ul.results'), say = h('p.hint', '載入角色中…');
    openSheet(item.title, { full: true }).body.append(say, box);
    try {
      const rows = await workCharacters(item.id);
      say.textContent = rows.length ? '點角色就猜' : '這部作品沒有角色資料';
      box.append(...rows.map(c => row(c, opts.mark(c.id), false, () => choose(c))));
    } catch (e) { say.textContent = e.message; }
  }
  async function more() {
    foot.replaceChildren(h('p.hint.center', '載入中…'));
    try {
      const r = await load(query, opts.pool, page + 1);
      page++;
      if (page === 1) note.textContent = `共 ${r.count} 部，熱門的在前面${opts.char ? '。點作品看角色' : '。點一部就猜'}`;
      list.append(...r.results.map(x => (opts.char ? row(x, null, false, () => cast(x)) : row(x, opts.mark(x.id), false, () => choose(x)))));
      foot.replaceChildren(...(r.more ? [button('再列 50 部', more, { class: 'wide' })] : []));
    } catch (e) { foot.replaceChildren(h('p.hint', e.message), button('重試', more, { class: 'link' })); }
  }
  sheet.body.append(note, list, foot);
  more();
}

// opts 另外需要 open（答案可能是題庫外的作品，例如指定作品、輪流出題）、canPay()（剩的心夠不夠）、pay(label)
export function openLookup(opts) {
  let kind = 'year', seq = 0, timer;
  const input = h('input', { type: 'search', autocomplete: 'off', enterKeyHint: 'search', 'aria-label': '查資料' });
  const tabs = Object.entries(KINDS).map(([value, name]) => button(name, () => { kind = value; input.value = ''; paint(); find(); input.focus(); }, { 'data-kind': value }));
  const note = h('p.hint', { role: 'status' }), list = h('ul.results');
  const paint = () => {
    tabs.forEach(b => b.classList.toggle('on', b.dataset.kind === kind));
    input.placeholder = HINTS[kind];
    input.inputMode = kind === 'year' ? 'numeric' : 'text';
  };
  async function use(c) {
    if (!opts.canPay()) { note.textContent = '最後一心留著猜，不能查了'; return; }
    const label = `${KINDS[kind]}：${c.label}`;
    if (!confirm(`查「${label}」？扣一心`)) return;
    const mine = ++seq;
    note.textContent = '查詢中…';
    try {
      const query = c.test ?? c.filter;
      const first = await load(query, opts.pool, 1);
      if (mine !== seq || !sheet.el.isConnected) return;
      if (!first.results.length) { note.textContent = '沒有符合的作品，這次不扣'; return; }
      if (!opts.canPay()) { note.textContent = '最後一心留著猜，不能查了'; return; }
      kept.set(label, query);
      sheet.close();
      opts.pay(label);
      openResults(label, query, opts);
    } catch (e) { if (mine === seq) note.textContent = `${e.message}（沒有扣心）`; }
  }
  async function find() {
    const mine = ++seq, text = input.value.trim();
    list.replaceChildren();
    if (!text) { note.textContent = '選一個條件、打關鍵字。每次只能用一個條件，不能再篩。'; return; }
    note.textContent = '找條件中…';
    try {
      const found = await candidates(kind, text, opts);
      if (mine !== seq) return;
      note.textContent = found.length ? '點一個開始查（扣一心）' : kind === 'year' ? '打四位數的西元年' : '找不到這個條件，換個寫法';
      list.replaceChildren(...found.map(c => h('li', button(h('span.text', h('b', c.label), c.sub ? h('small', c.sub) : null), () => use(c)))));
    } catch (e) { if (mine === seq) note.textContent = e.message; }
  }
  const clock = clockFace(opts.clock);
  const form = h('form', { onsubmit: e => { e.preventDefault(); find(); } }, h('div.seg.kinds', tabs), input);
  const sheet = openSheet('查資料', { full: true, aside: clock.el, head: form, onClose: () => { clearTimeout(timer); seq++; clock.stop(); } });
  input.oninput = () => { clearTimeout(timer); timer = setTimeout(find, 250); };
  sheet.body.append(note, list);
  paint();
  find();
}
