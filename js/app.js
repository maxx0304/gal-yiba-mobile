// 畫面與連線。主畫面整個重畫；需要打字或捲動的面板（搜尋、設定、聊天）是獨立的 sheet，不受重畫影響。
import * as R from './room.js';
import { createController } from './host.js';
import { snapNames, onProgress, progress } from './snapshot.js';
import { openLookup, reopen, canReopen } from './lookup.js';
import { snapshot, animateText } from './textfx.js';
import { mountEmotes, unmountEmotes, showEmote } from './emote.js';
import { hostPeer, joinPeer, newCode } from './net.js';
import { pickAnswerId, fetchVisualNovel, fetchStory, searchDevelopers, loadIndex } from './vndb.js';
import { pickCharacter, fetchCharacter } from './character.js';
import { openSearch, guessBar } from './search.js';
import { clubBadge } from './club.js';
import { themeButton } from './theme.js';
import { homeCharacter, chosenAvatar, chooseAvatar, myAvatar, knownCharacters } from './mascot.js';
import { openSheet, refreshSheets, closeSheets } from './sheet.js';
import { comparisonKeys } from './core/domain.js';
import { h, button, cover, excerpt, guessCard, clueBoard, HELP, avatar, confetti, seriesText, castRow, scoreboard, orderTable, LABELS, formatValue } from './ui.js';

const store = {
  get: (s, k) => { try { return JSON.parse(s.getItem(k)); } catch { return null; } },
  set: (s, k, v) => { try { s.setItem(k, JSON.stringify(v)); } catch { /* 無痕模式 */ } },
};
// 這支手機的私密識別碼，房主靠它認人。存在 localStorage，關掉分頁、重點連結都還是同一個人；
// sessionStorage 讓這個分頁重新整理時沿用同一個
const pid = store.get(sessionStorage, 'pid') || store.get(localStorage, 'pid') || newCode() + newCode() + newCode();
store.set(sessionStorage, 'pid', pid);
store.set(localStorage, 'pid', pid);
// 分頁被關掉也能回到房間：另外在 localStorage 留一份，6 小時內有效
const KEEP_MS = 6 * 3600_000;
const remember = data => store.set(localStorage, 'last', { ...data, at: Date.now() });
const lastRoom = () => { const x = store.get(localStorage, 'last'); return x && Date.now() - x.at < KEEP_MS ? x : null; };
const forgetRoom = () => { try { localStorage.removeItem('last'); } catch { /* 無痕模式 */ } };
let link = null; // 目前的連線，切回畫面時叫它立刻重連
const services = { pickAnswerId, fetchVisualNovel, pickCharacter, fetchCharacter };
let view = null, ctx = null;      // 目前房間畫面與操作方式
let deadlines = {};               // 每個人這次作答的截止時間，用自己手機的時鐘倒數
let startedAt = 0;                // 這一題開始的時間（競速模式往上數）
let endsAt = 0;                   // 計時挑戰結束的時間
let drawnKey = '', screenName = '', seenGuess = '', tab = 'guess', watching = '', watchTab = 'guess';

const root = document.getElementById('app');
// Material 3 的「輔助窗格」版面：寬螢幕分兩欄，手機單欄（.panes 在手機上等於不存在）
const wide = window.matchMedia('(min-width: 840px)');
const panes = (main, side) => h('div.panes', h('div.pane', main), h('aside.pane', side));
// 主要動作固定在下方拇指容易按到的位置
// 寬螢幕的線索整理：預設收在右邊，按一下滑出、再按一下收回。重畫時維持原本的開合
let boardOpen = false;
function drawer(board) {
  const panel = h('aside.side', board);
  const toggle = button('', () => { boardOpen = !boardOpen; paint(); }, { class: 'drawer-toggle' });
  const paint = () => {
    panel.classList.toggle('open', boardOpen);
    toggle.textContent = boardOpen ? '收起線索 ›' : '‹ 線索整理';
    toggle.setAttribute('aria-expanded', String(boardOpen));
  };
  paint();
  return [panel, toggle];
}

// pinned 是重畫時要留在原位的元素（移出畫面會讓輸入框失焦、鍵盤收起）。side 是寬螢幕的線索抽屜
function screen(name, body, actions = [], pinned = null, side = null) {
  const same = name === screenName;
  const y = pendingSwap ? 0 : window.scrollY;
  const opened = same ? [...root.querySelectorAll('details[open][data-id]')].map(d => d.dataset.id) : [];
  screenName = name;
  root.className = name.split(':')[0];
  const scrolled = same ? [...root.querySelectorAll('.cast')].map(el => el.scrollLeft) : [];
  const foot = [actions].flat(Infinity).filter(Boolean);
  const swap = () => {
    const before = snapshot(root);
    for (const el of [...root.children]) if (el !== pinned) el.remove();
    if (pinned && pinned.parentNode !== root) root.append(pinned);
    root.append(h('main', body), ...(side ?? []), ...(foot.length ? [h('footer.dock', foot)] : []));
    for (const id of opened) root.querySelector(`details[data-id="${id}"]`)?.setAttribute('open', '');
    root.querySelectorAll('.cast').forEach((el, i) => { el.scrollLeft = scrolled[i] ?? 0; });
    window.scrollTo(0, same ? y : 0);
    fitHome();
    animateText(root, before);
  };
  commit(swap, !same);
}

// 首頁一個畫面放完、不捲動：放不下就整頁等比縮小
function fitHome() {
  root.style.zoom = '';
  root.style.minHeight = '';
  if (!root.classList.contains('home')) return;
  root.style.minHeight = '0';
  const need = root.offsetHeight, room = window.innerHeight;
  const zoom = need > room ? room / need : 1;
  if (zoom < 1) root.style.zoom = String(zoom);
  root.style.minHeight = `${room / zoom}px`;
}
// 打字時鍵盤會把視窗壓扁，那時不要跟著縮
addEventListener('resize', () => { if (document.activeElement?.tagName !== 'INPUT') fitHome(); });
addEventListener('load', fitHome);

// 換到另一個畫面時用瀏覽器內建的 View Transitions 淡入淡出；同一畫面的資料更新直接換，不閃。
// 轉場的回呼晚一拍才跑，期間又有新畫面就只換成最新的那一份，免得舊內容蓋回去。
const still = window.matchMedia('(prefers-reduced-motion: reduce)');
let pendingSwap = null;
function commit(swap, changed) {
  if (pendingSwap) { pendingSwap = swap; return; }
  if (!changed || !document.startViewTransition || still.matches || document.hidden) return swap();
  pendingSwap = swap;
  const t = document.startViewTransition(() => { const run = pendingSwap; pendingSwap = null; run(); });
  // 轉場被略過（分頁切到背景等）時不當成錯誤
  t.ready.catch(() => {});
  t.finished.catch(() => {});
}

function toast(text) {
  document.querySelector('.toast')?.remove();
  const el = h('div.toast', { role: 'alert' }, text);
  document.body.append(el);
  setTimeout(() => el.remove(), 4000);
}

const credit = () => {
  const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener' }, text);
  return h('p.credit',
    '資料來自 ', link('https://vndb.org', 'VNDB'), '（', link('https://opendatacommons.org/licenses/odbl/1-0/', 'ODbL'), '）與 ',
    link('https://bgm.tv', 'Bangumi'), '。改自 ', link('https://github.com/komariChikaA/gal-yiba', 'komariChikaA/gal-yiba'), '（MIT），計分與介面參考 ', link('https://github.com/kennylimz/anime-character-guessr', 'anime-character-guessr'), '。');
};

// ── 怎麼玩 ──
function howTo() {
  openSheet('怎麼玩', {
    render: () => [
      h('p', '系統藏了一部視覺小說（猜作品）或一個角色（猜角色），房主開房時選。你隨便猜一個，就會知道它和答案哪裡一樣、哪裡不一樣。10 次內猜中就贏。'),
      h('p', '猜角色時可以直接打角色名，或切到「搜作品」，點作品挑裡面的角色。'),
      h('ul.legend',
        h('li', h('span.val.exact', '2009 ✓'), '和答案一樣'),
        h('li', h('span.val.partial', '2009 ↑'), '接近，答案更晚／更高'),
        h('li', h('span.val.miss', '2016 ↓'), '差很多，答案更早／更低'),
        h('li', h('span.val.miss', '奇幻'), '答案沒有這個'),
        h('li', h('span.val.unknown', '沒有資料'), '看不出來')),
      h('p', '年份差 2 年內、評分差 0.3 分內算接近。'),
      h('p', '每猜一次多一張卡，最新的在最上面。清單型的項目（開發商、平台、髮色、各類標籤）一個一個上色，綠色的就是答案也有的。'),
      h('p', '切到「線索整理」，只收命中的：綠色是確定的，黃色是範圍；沒中的看猜測紀錄。'),
      h('p', '大家猜同一部，先到房主設定分數的人獲勝。「猜中後」可以選繼續猜（其他人接著猜）或直接結束。'),
      h('p', '房主可以改成「大家輪流」出題：輪到的人挑答案、這題不猜，太簡單扣分，難度剛好加分。'),
      h('p', '房主可以選「競速」：次數不限、沒有時限，最快答對的人贏。'),
      h('p', '「計時」：大家拿同一份題目單各自猜，猜對立刻換下一部；10 分鐘到才公布每一部的答案、猜法和時間。'),
      h('p', '沒頭緒可以「查資料」：用一個條件（年份、公司、繪師、劇本家、標籤）列出全部作品，查一次扣一心。每次都是全新的查詢，不能再篩；最後一心不能查。'),
      h('h3', '計分'),
      h('ul.points',
        h('li', '猜中：直接結束得 2 分；繼續猜依先後給分（20 人就是 20、19、18…）'),
        h('li', '第 1 次就中再加 12；第 2–3 次加 2；第 4 次加 1'),
        h('li', '沒猜中但猜到同系列作品（猜角色是同作品或同系列的角色）：1 分')),
      h('p', '每次作答各自倒數（房主可設定秒數），時間到扣一次機會、重新倒數。'),
      themeButton(),
      h('p', '房主的手機就是伺服器，螢幕要一直開著。'),
      credit(),
    ],
  });
}

// ── 首頁 ──
// 點首頁的角色圖換頭像
function pickAvatar() {
  const choose = c => { chooseAvatar(c); closeSheets(); home(); };
  openSheet('選頭像', {
    render: () => [
      h('div.avatars', knownCharacters().map(c => button([h('img', { src: c.image, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer' }), h('small', c.title)],
        () => choose(c), { class: chosenAvatar()?.id === c.id ? 'on' : '' }))),
      button('搜尋其他角色', () => openSearch({
        title: '選一個角色當頭像', only: 'char', mark: () => null,
        map: item => (item.key ? { ...item, id: item.key } : item),
        pick: item => choose(item),
      }), { class: 'tonal wide' }),
      chosenAvatar() ? button('改回每次隨機', () => choose(null), { class: 'link' }) : null,
    ],
  });
}

// 點猜測卡、線索整理的某一列，說明那一項在比什麼
document.addEventListener('click', e => {
  const cell = e.target.closest?.('.facts > dt, .facts > dd');
  if (!cell) return;
  const label = (cell.tagName === 'DT' ? cell : cell.previousElementSibling).textContent;
  if (HELP[label]) openSheet(label, { render: () => [h('p', HELP[label])] });
});

function home(error) {
  closeSheets();
  closeAnnounce();
  closeNotice();
  stage = '';
  podium = null;
  present = null;
  unmountEmotes();
  document.body.classList.remove('with-emotes');
  resetPlay();
  view = ctx = null;
  drawnKey = '';
  const invite = (new URLSearchParams(location.search).get('room') || '').toUpperCase();
  const name = h('input', { id: 'nick', placeholder: '你的暱稱', 'aria-label': '你的暱稱', maxLength: 12, value: store.get(localStorage, 'name') || '' });
  const code = h('input.code-input', { placeholder: '房間碼', 'aria-label': '房間碼', maxLength: 5, autocomplete: 'off', value: invite });
  const nickname = () => { const n = name.value.trim() || '玩家'; store.set(localStorage, 'name', n); return n; };
  const join = e => {
    e?.preventDefault();
    const c = code.value.trim().toUpperCase();
    if (c.length !== 5) return toast('房間碼是 5 個字元');
    startGuest(c, nickname());
  };
  const joinForm = h('form.join', { onsubmit: join }, code, h('button', { type: 'submit', class: invite ? 'primary' : '' }, '加入'));
  // 多人和單人並排；加入朋友的房間放下面一列
  const friends = h('section.card.start', invite ? h('h2', `加入房間 ${invite}`) : null,
    name,
    invite ? [joinForm, button('回首頁', () => { forgetLink(); home(); }, { class: 'link' })] : [
      h('div.actions',
        button('多人', () => startHost({ name: nickname(), mode: 'race' }), { class: 'primary' }),
        button('單人', () => startHost({ name: nickname(), mode: 'solo' }), { class: 'tonal' })),
      h('p.or', '或加入朋友的房間'),
      joinForm]);
  const back = lastRoom();
  const resume = back && (!invite || invite === back.code) ? button(`回到剛剛的房間 ${back.code}`, () => (back.host
    ? startHost({ name: back.name, mode: back.mode, saved: back.room, code: back.code, key: back.key })
    : startGuest(back.code, back.name)), { class: 'primary' }) : null;
  screenName = '';
  const mascot = homeCharacter(pickAvatar);
  screen('home', [
    h('div.corner', button('?', howTo, { class: 'help', 'aria-label': '怎麼玩' }), themeButton()),
    panes(h('header.hero', h('h1', '旮一把'), mascot.figure, mascot.sample), [
      error ? h('p.alert', { role: 'alert' }, error) : null,
      resume,
      friends,
    ]),
    h('footer.foot', clubBadge(), credit()),
  ]);
}

function connecting(text, cancel) {
  screenName = '';
  screen('connecting', h('p.center.wait', { role: 'status' }, text), button('取消', cancel));
}

// ── 房主 ──
let hostCleanup = null;

function startHost({ name, mode = 'race', saved = null, code = newCode(), key = pid }) {
  const local = mode === 'solo';
  const room = saved || R.createRoom(code, mode);
  if (saved) for (const p of room.players) if (p.key !== key) Object.assign(p, { online: false, offlineAt: Date.now() });
  const me = R.findByKey(room, key) ?? R.join(room, key, name, myAvatar());
  if (!saved) room.rules.pool.fameTier = 'novice';
  let net = null, error = '', timer = null, closed = false;

  const persist = () => {
    store.set(sessionStorage, 'host', { room, name, mode, key });
    if (!local) remember({ host: true, code: room.code, name, mode, key, room });
  };
  const update = () => {
    if (closed) return;
    persist();
    for (const p of room.players) if (p.key && p.id !== me.id && p.online) net?.send(p.key, { type: 'view', view: control.view(p.id) });
    show({ ...control.view(me.id), code: local ? '' : room.code });
  };
  const sendError = (seat, text) => {
    const p = R.findPlayer(room, seat);
    if (!p) return;
    if (seat === me.id) toast(text); else net?.send(p.key, { type: 'error', text });
  };
  const emote = (from, id) => {
    for (const p of room.players) if (p.key && p.id !== me.id && p.online) net?.send(p.key, { type: 'emote', from, id });
    showEmote(from === me.id ? '你' : nameOf(from), id, view?.players.find(p => p.id === from)?.avatar);
  };
  const control = createController({ room, services, notify: update, sendError, emote });
  hostCleanup = () => net?.destroy();

  ctx = {
    host: true, local,
    send: action => control.dispatch(me.id, action),
    get error() { return error; },
    quit: () => {
      if (!local && !confirm('解散房間？其他人會被登出。')) return;
      closed = true;
      closeSheets();
      for (const p of room.players) if (p.key && p.id !== me.id) net?.send(p.key, { type: 'closed' });
      clearInterval(timer);
      const old = net;
      setTimeout(() => old?.destroy(), 300);
      sessionStorage.removeItem('host');
      if (!local) forgetRoom();
      home();
    },
  };

  const begin = () => {
    timer = setInterval(control.tick, 500);
    update();
  };
  if (local) return begin();

  connecting('建立房間中…', ctx.quit);
  const connect = () => {
    link = net = hostPeer(room.code, {
      onReady: () => { error = ''; if (!timer) begin(); else update(); },
      onError: type => {
        if (closed || type === 'peer-unavailable') return;
        // 重新整理後舊連線可能還沒釋放
        if (type === 'unavailable-id' && saved) { net.destroy(); return setTimeout(connect, 3000); }
        error = `連線伺服器有問題（${type}），新玩家可能加不進來`;
        if (!timer) begin(); else update();
      },
      onMessage: (from, msg) => {
        if (closed) return;
        if (msg.type === 'ping') return net.send(from, { type: 'pong' });
        if (from === key) return;
        if (msg.type === 'join') {
          try { R.join(room, from, msg.name, msg.avatar); } catch (e) { return net.send(from, { type: 'full', text: e.message }); }
          return update();
        }
        const player = R.findByKey(room, from);
        if (player && msg.type === 'action') control.dispatch(player.id, msg.action);
      },
      onClose: key => {
        const player = R.findByKey(room, key);
        if (!player) return;
        // 大廳直接移除（重連會自動再加入）；比賽中保留座位
        if (room.phase === 'lobby') R.leave(room, player.id);
        else Object.assign(player, { online: false, offlineAt: Date.now() });
        update();
      },
    });
  };
  connect();
  keepAwake();
}

// 手機叫出系統分享面板；沒有的話就複製網址
async function shareRoom(url) {
  if (navigator.share) {
    try { return await navigator.share({ title: '旮一把', text: '來一起猜！', url }); }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); toast('房間連結已複製'); }
  catch { prompt('長按複製房間連結', url); }
}

const forgetLink = () => { if (location.search) history.replaceState(null, '', location.pathname); };

// ── 玩家 ──
function startGuest(code, name) {
  let status = '連線中…', net;
  const stop = () => { closeSheets(); net.destroy(); link = null; sessionStorage.removeItem('guest'); forgetRoom(); };
  // 同一間房再進來，用原本的識別碼接回座位
  const before = lastRoom();
  const key = !before?.host && before?.code === code ? before.key : pid;
  const cancel = () => { stop(); home(); };
  ctx = {
    host: false, local: false,
    send: action => {
      const post = a => { if (!net.send({ type: 'action', action: a })) toast('連線中斷，沒有送出，請等連上再試'); };
      if (action.type !== 'guess') return post(action);
      // 猜的作品／角色自己查（用自己的 VNDB 額度），再交給房主判定。先送出編號，房主照這一刻算有沒有超時
      const chars = view?.rules.subject === 'char';
      post({ ...action, own: true });
      (chars ? fetchCharacter(action.id) : fetchVisualNovel(action.id))
        .then(({ summary, ...data }) => data, () => null) // 查不到就讓房主查
        .then(data => post({ type: 'guessData', id: action.id, data }));
    },
    get error() { return status; },
    quit: () => {
      if (!confirm('離開房間？')) return;
      net.send({ type: 'action', action: { type: 'leave' } });
      setTimeout(stop, 200);
      forgetRoom();
      home();
    },
  };
  view = null;
  drawnKey = '';
  store.set(sessionStorage, 'guest', { code, name });
  forgetLink(); // 離開或房間解散後回到一般首頁，不要一直停在「加入房間」
  connecting(status, cancel);
  remember({ host: false, code, name, key });
  link = net = joinPeer(code, key, name, {
    avatar: myAvatar(),
    onStatus: s => { status = s; if (view) redraw(); else connecting(status, cancel); },
    onMessage: m => {
      // 同一支手機在別的分頁開了同一間房：這邊停下來，座位留給新的那一頁
      if (m.type === 'replaced') { closeSheets(); net.destroy(); link = null; sessionStorage.removeItem('guest'); return home('這個房間已經在另一個分頁打開了'); }
      if (m.type === 'full') { stop(); return home(m.text || '加不進這個房間'); }
      if (m.type === 'closed') { stop(); return home('房主解散了房間'); }
      if (m.type === 'error') return toast(m.text);
      if (m.type === 'view') show(m.view);
      if (m.type === 'emote') showEmote(m.from === view?.you ? '你' : nameOf(m.from), m.id, view?.players.find(p => p.id === m.from)?.avatar);
    },
  });
  keepAwake();
}

async function keepAwake() {
  try { await navigator.wakeLock?.request('screen'); } catch { /* 不支援就算了 */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { keepAwake(); link?.wake(); } });
addEventListener('online', () => link?.wake());

// ── 畫面更新 ──
function show(v) {
  const wins = x => x?.players.find(p => p.id === x.you)?.wins ?? 0;
  if (v.rules.timed && v.phase === 'active' && view?.phase === 'active' && wins(v) > wins(view)) toast('猜對了！下一部');
  view = v;
  deadlines = Object.fromEntries(v.players.map(p => [p.id, Date.now() + p.remainingMs]));
  // 只有倒數時間不同就不重畫
  if (v.round) startedAt = Date.now() - v.round.elapsedMs;
  if (v.matchLeftMs != null) endsAt = Date.now() + v.matchLeftMs;
  const key = JSON.stringify({ ...v, matchLeftMs: null, players: v.players.map(p => ({ ...p, remainingMs: 0 })), round: v.round && { ...v.round, remainingMs: 0, elapsedMs: 0 } });
  if (key !== drawnKey || screenName === 'connecting') { drawnKey = key; redraw(); }
}

const clock = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
const seconds = ms => (ms == null ? '—' : `${(ms / 1000).toFixed(1)} 秒`);
const secondsLeft = until => Math.max(0, Math.ceil((until - Date.now()) / 1000));
// 某個人的倒數；猜完的人沒有時間可倒
const countdown = (id, active) => (view.rules.timed
  ? h('strong', { id: 'timer', role: 'timer', 'data-down': '' }, clock(secondsLeft(endsAt)))
  : view.rules.speed
  ? (active ? h('strong', { id: 'timer', role: 'timer', 'data-up': '' }, clock(Math.floor((Date.now() - startedAt) / 1000)))
    : h('strong', { class: 'done-clock' }, seconds(view.players.find(p => p.id === id)?.timeMs)))
  : active
  ? h('strong', { id: 'timer', role: 'timer', 'data-seat': id, class: secondsLeft(deadlines[id]) <= 10 ? 'low' : '' }, clock(secondsLeft(deadlines[id])))
  : h('strong', { class: 'done-clock' }, '—'));
setInterval(() => {
  const timer = document.getElementById('timer');
  if (!timer) return;
  if ('down' in timer.dataset) { const left = secondsLeft(endsAt); timer.textContent = clock(left); timer.classList.toggle('low', left <= 30); return; }
  if ('up' in timer.dataset) { timer.textContent = clock(Math.floor((Date.now() - startedAt) / 1000)); return; }
  const left = secondsLeft(deadlines[timer.dataset.seat]);
  timer.textContent = clock(left);
  timer.classList.toggle('low', left <= 10);
}, 250);

const nameOf = id => view.players.find(p => p.id === id)?.name ?? '（已離開）';

const toggle = (label, on, change) => h('label.switch', h('span', label),
  h('input', { type: 'checkbox', checked: on, onchange: e => change(e.target.checked) }));
const choices = (options, current, pick) => h('div.seg', options.map(([value, text, note]) =>
  button([text, note ? h('small', note) : null], () => pick(value),
    { class: value === current ? 'on' : '', 'aria-pressed': String(value === current), 'data-value': value })));

const stepper = (value, min, max, step, pick) => h('div.stepper',
  button('−', () => pick(value - step), { disabled: value <= min, 'aria-label': `減 ${step} 分` }),
  h('output', `${value} 分`),
  button('＋', () => pick(value + step), { disabled: value >= max, 'aria-label': `加 ${step} 分` }));

// ── 指定作品與出題條件（房裡每個人都能改）──
function addWorks() {
  openSearch({
    title: '指定出題作品',
    toggle: true,
    mark: id => (view.custom.some(x => x.id === id) ? '已加入' : null),
    pick: item => {
      const found = view.custom.find(x => x.id === item.id);
      if (!found) return ctx.send({ type: 'poolAdd', item });
      if (ctx.host || found.mine) ctx.send({ type: 'poolRemove', id: item.id });
      else toast(`這部是 ${found.byName} 加的，只有本人和房主能移除`);
    },
  });
}

// 只出某幾家公司的作品
function addDeveloper() {
  const input = h('input', { type: 'search', autocomplete: 'off', enterKeyHint: 'search', placeholder: '公司名，例如 柚子社、Key', 'aria-label': '搜尋公司' });
  const note = h('p.hint', { role: 'status' });
  const list = h('ul.results');
  let seq = 0, timer;
  const search = async () => {
    const mine = ++seq, query = input.value.trim();
    list.replaceChildren();
    note.textContent = query ? '搜尋中…' : '';
    if (!query) return;
    try {
      const found = await searchDevelopers(query);
      if (mine !== seq) return;
      note.textContent = found.length ? '' : '找不到，換個寫法試試（日文或英文名）';
      list.replaceChildren(...found.map(d => h('li', button([h('span.text', h('b', d.name), d.original ? h('small', d.original) : null)], () => {
        const now = view.rules.pool.developers ?? [];
        if (!now.some(x => x.id === d.id)) ctx.send({ type: 'setPool', patch: { developers: [...now, { id: d.id, name: d.name }] } });
        sheet.close();
      }, { 'data-id': d.id }))));
    } catch (e) {
      if (mine === seq) note.textContent = e.message;
    }
  };
  input.oninput = () => { clearTimeout(timer); timer = setTimeout(search, 400); };
  const sheet = openSheet('指定公司', { full: true, head: h('form', { onsubmit: e => { e.preventDefault(); clearTimeout(timer); search(); } }, input), onClose: () => { clearTimeout(timer); seq++; } });
  sheet.body.append(note, list);
  input.focus();
}

function openPool() {
  openSheet('指定作品與條件', {
    render: () => {
      const v = view;
      const p = v.rules.pool;
      const set = patch => ctx.send({ type: 'setPool', patch });
      return [
        h('h3', '只考這幾部'),
        h('p.hint', v.custom.length ? `答案只會從這 ${v.custom.length} 部裡出（至少 ${R.CUSTOM_MIN} 部）。` : '例如只考大家都玩過的。不選就照難度隨機出題。'),
        v.custom.length ? h('ul.picked', v.custom.map(x => h('li', cover(x.image, x.title), h('span', x.title),
          ctx.host || x.mine ? button('✕', () => ctx.send({ type: 'poolRemove', id: x.id }), { 'aria-label': `移除 ${x.title}` }) : h('small', x.byName)))) : null,
        button('＋ 搜尋作品加入', addWorks, { class: 'wide' }),
        h('h3', '只出這些公司'),
        (p.developers ?? []).length ? h('ul.picked', p.developers.map(d => h('li', h('span', d.name),
          button('✕', () => set({ developers: p.developers.filter(x => x.id !== d.id) }), { 'aria-label': `移除 ${d.name}` })))) : h('p.hint', '不選就是所有公司。指定公司後，難度分級不套用。'),
        (p.developers ?? []).length < R.DEVELOPERS_MAX ? button('＋ 指定公司', addDeveloper, { class: 'wide' }) : null,
        h('h3', '隨機出題的條件'),
        toggle('只出全年齡作品', p.allAgesOnly, x => set({ allAgesOnly: x })),
        toggle('包含乙女遊戲', p.includeOtome, x => set({ includeOtome: x })),
        toggle('包含中國作品', p.includeChina, x => set({ includeChina: x })),
        toggle('包含歐美作品', p.includeWest, x => set({ includeWest: x })),
      ];
    },
  });
}

// ── 房間 ──
const topbar = title => h('nav.topbar',
  button(ctx.local ? '首頁' : '離開', ctx.quit, { class: 'link' }), h('h2', title), button('怎麼玩', howTo, { class: 'link' }));

// 第三欄是依熱度（VNDB 評分人數）排的前幾名
const DIFFICULTY = [['hot', '超熱門', '熱度前50'], ['novice', '萌新', '熱度前100'], ['standard', '小資歷', '熱度前250'], ['veteran', '老資歷', '熱度前500'], ['master', '婆羅門', '熱度前1024']];

// 大家指定的作品直接列在大廳：每個人都能加、都看得到是誰加的
function picks(v) {
  return h('div.picks-box',
    v.custom.length ? [
      h('p.hint', `答案只從這 ${v.custom.length} 部裡出${v.custom.length < R.CUSTOM_MIN ? `（還要再加 ${R.CUSTOM_MIN - v.custom.length} 部才能開始）` : ''}`),
      h('ul.shelf', v.custom.map(x => h('li',
        cover(x.image, x.title),
        h('b', x.title),
        ctx.local ? null : h('small', `${x.byName} 加的`),
        ctx.host || x.mine ? button('✕', () => ctx.send({ type: 'poolRemove', id: x.id }), { 'aria-label': `移除 ${x.title}` }) : null))),
    ] : null,
    button(ctx.local ? '＋ 指定要考的作品' : '＋ 大家都能加想考的作品', addWorks, { class: 'wide' }));
}

// 題庫下載進度：開始鈕上面一條，載完就收起來。存過的一下就好，所以晚一點才出現，免得閃一下
const loadBar = (() => {
  const label = h('small'), fill = h('i'), track = h('div.track', { role: 'progressbar', 'aria-label': '載入題庫', 'aria-valuemin': '0', 'aria-valuemax': '100' }, fill);
  const el = h('div.loadbar', { hidden: true }, label, track);
  let names = ['works', 'makers'], since = 0;
  const paint = () => {
    const { ratio, failed } = progress(names), percent = Math.floor(ratio * 100);
    if (ratio >= 1) since = 0; else since ||= Date.now();
    el.hidden = !failed && (ratio >= 1 || Date.now() - since < 300);
    track.hidden = failed;
    label.textContent = failed ? '題庫載入失敗，會改用連線查詢，比較慢' : `載入題庫 ${percent}%`;
    fill.style.width = `${percent}%`;
    track.setAttribute('aria-valuenow', percent);
  };
  onProgress(paint);
  return { el, show(list) { names = list; paint(); setTimeout(paint, 320); } };
})();

function lobby(v) {
  // 趁等人的時候先把熱門作品清單抓好，開局後第一次搜尋就不用等
  loadIndex().catch(() => {});
  const { rules } = v;
  // 猜角色還要角色名單
  if (rules.subject === 'char') snapNames();
  loadBar.show(rules.subject === 'char' ? ['works', 'makers', 'names'] : ['works', 'makers']);
  const p = rules.pool;
  const alert = ctx.error ? h('p.alert', ctx.error) : null;

  let invite = null;
  if (v.code) {
    const url = `${location.origin}${location.pathname}?room=${v.code}`;
    const q = window.qrcode(0, 'M'); q.addData(url); q.make();
    invite = h('section.card.invite',
      h('img.qr', { src: q.createDataURL(5, 8), alt: '加入房間的 QR code' }),
      h('div', h('small', '朋友用相機掃一下'), h('small', '或在首頁輸入'), h('strong.room-code', v.code), h('small.vpn', '進不來先關掉 VPN（WARP）'),
        button('分享房間連結', () => shareRoom(url), { class: 'share' })));
  }
  const players = ctx.local ? null : h('section',
    h('h3', `到場 ${v.players.length} 人`),
    h('ul.names', v.players.map(x => h('li', { class: [x.online ? '' : 'off', x.id === v.you ? 'mine' : ''].join(' ').trim() }, avatar(x), x.name,
      !x.online ? h('small', '斷線') : x.id === v.hostId ? h('small', '房主') : null))));

  const companies = (p.developers ?? []).map(d => d.name);
  const extras = [v.custom.length ? `指定 ${v.custom.length} 部` : '', ...companies, p.allAgesOnly ? '全年齡' : '',
    p.includeOtome ? '含乙女' : '', p.includeChina ? '含中國' : '', p.includeWest ? '含歐美' : ''].filter(Boolean).join('、');
  const pool = h('section', h('h3', '出什麼題'),
    ctx.host ? choices([['work', '猜作品'], ['char', '猜角色']], rules.subject ?? 'work', subject => ctx.send({ type: 'setRules', patch: { subject } }))
      : h('p.lead', rules.subject === 'char' ? '這一場：猜角色' : '這一場：猜作品'),
    rules.setter === 'turns' ? h('p.hint', '每一題由一個人挑答案，照進房順序輪流。') : null,
    rules.setter === 'turns' || v.custom.length || companies.length ? null : choices(DIFFICULTY, p.fameTier, fameTier => ctx.send({ type: 'setPool', patch: { fameTier } })),
    rules.setter === 'turns' ? null : picks(v),
    rules.setter === 'turns' ? null : button([h('span', '指定作品與條件', extras ? h('small', extras) : null), h('i', '›')], openPool, { class: 'row' }));

  const set = patch => ctx.send({ type: 'setRules', patch });
  const rulesBox = ctx.host ? h('section',
    ctx.local || rules.timed ? null : h('div.line', h('h3', '出題'), choices([['system', '系統出題'], ['turns', '大家輪流']], rules.setter ?? 'system', setter => set({ setter }))),
    h('div.line', h('h3', '模式'), choices([['classic', '限次數'], ['speed', '競速'], ['timed', '計時']], rules.timed ? 'timed' : rules.speed ? 'speed' : 'classic', x => set({ timed: x === 'timed', speed: x !== 'classic' }))),
    rules.timed ? h('p.hint', '大家拿同一份題目單，各自往下猜。10 分鐘內猜對最多部的人獲勝，結束後才公布每一部。')
      : rules.speed ? h('p.hint', `次數不限、沒有時限，最快答對的人得 ${R.SPEED_WIN} 分。`) : null,
    ctx.local || rules.speed ? null : h('div.line', h('h3', '猜中後'), choices([['continue', '繼續猜'], ['end', '直接結束']], rules.afterHit, afterHit => set({ afterHit }))),
    ctx.local || rules.timed ? null : h('div.line', h('h3', '幾分獲勝'), stepper(rules.targetScore, R.TARGET_MIN, R.TARGET_MAX, R.TARGET_STEP, targetScore => set({ targetScore }))),
    rules.speed ? null : h('div.line', h('h3', '查資料'), choices([['on', '開放'], ['off', '關閉']], rules.lookup ? 'on' : 'off', x => set({ lookup: x === 'on' }))),
    rules.speed ? null : h('div.line', h('h3', '每次作答'), choices(R.TIME_OPTIONS.map(s => [s, `${s} 秒`]), rules.roundTimeSeconds, roundTimeSeconds => set({ roundTimeSeconds }))))
    : h('p.hint.center', rules.timed ? '計時挑戰：10 分鐘內猜對最多部的人獲勝' : rules.speed ? `競速：次數不限，最快答對得 ${R.SPEED_WIN} 分，先得 ${rules.targetScore} 分獲勝` : `${rules.setter === 'turns' ? '大家輪流出題，' : ''}先得 ${rules.targetScore} 分獲勝，每次作答 ${rules.roundTimeSeconds} 秒，猜中後${rules.afterHit === 'end' ? '直接結束' : '繼續猜'}${rules.lookup ? '，可以查資料' : ''}`);

  const last = !ctx.local && v.history.length ? h('details', { 'data-id': 'score' }, h('summary', '上一場記分板'), scoreboard(v.players, v.history, v.you)) : null;

  screen('lobby', [topbar(ctx.local ? '練習' : '房間'), alert, ctx.local ? [pool, rulesBox] : panes([invite, players, last], [pool, rulesBox])],
    ctx.host
      ? [loadBar.el, v.problem ? h('p.hint.center', v.problem) : null,
        button(v.busy ? '出題中…' : '開始', () => ctx.send({ type: 'start' }), { class: 'primary', disabled: v.busy || !!v.problem })]
      : [loadBar.el, h('p.hint.center', '等房主按開始')]);
}

// ── 輪流出題 ──
function pickAnswer() {
  const char = view.rules.subject === 'char';
  openSearch({
    title: char ? '出一個角色' : '出一部作品',
    only: char ? 'char' : undefined,
    map: item => (char && item.key ? { ...item, id: item.key } : item),
    mark: () => null,
    pick: item => {
      if (!confirm(`就出「${item.title}」${item.work ? `（《${item.work}》）` : ''}？`)) return;
      closeSheets();
      ctx.send({ type: 'setAnswer', id: item.id });
    },
  });
}
function setting(v) {
  const mine = v.setter === v.you;
  const what = v.rules.subject === 'char' ? '角色' : '作品';
  screen(`setting:${v.history.length}:${v.setter}`, [
    topbar('出題'),
    roster(v),
    ctx.error ? h('p.alert', ctx.error) : null,
    h('h1.outcome', mine ? '輪到你出題' : `等 ${nameOf(v.setter)} 出題`),
    h('p.hint.center', mine ? `選一個${what}讓大家猜，這題你不猜。太簡單會扣分，拖很久才被猜中會加分。` : '選好就開始猜。'),
    v.history.length ? h('details', { 'data-id': 'score' }, h('summary', '記分板', h('small', standing(v))), scoreboard(v.players, v.history, v.you)) : null,
  ], [
    mine ? button(v.busy ? '出題中…' : `選${what}`, pickAnswer, { class: 'primary', disabled: v.busy }) : h('p.hint.center', v.busy ? '出題中…' : '出題人正在挑'),
    ctx.host && !mine ? button('換下一位出題', () => ctx.send({ type: 'skipSetter' }), { class: 'link' }) : null,
  ]);
}

// ── 對局 ──
// 某個人這一題的每次猜測（點順序表的名字打開）
function openPlayer(id) {
  openSheet(`${nameOf(id)} 的猜測`, {
    render: () => {
      const list = view.everyone?.[id] ?? [];
      return list.length ? [...list].reverse().map(g => guessCard(g)) : h('p.hint.center', '還沒猜');
    },
  });
}

// ── 觀戰：猜完的人可以切換看每個人的猜題畫面，即時更新 ──
const watchable = v => (v.everyone ? v.players.filter(p => p.id !== v.you && v.everyone[p.id]) : []);
const statusText = p => (!p.online ? '斷線' : { won: '猜中了', lost: '用完了', gave_up: '投降了' }[p.status] ?? `猜了 ${p.count} 次`);

function watch(id) {
  watching = id;
  screenName = '';
  redraw();
}

function spectate(v, people) {
  const person = people.find(p => p.id === watching);
  const list = v.everyone[person.id];
  const left = v.rules.maxGuesses - list.length;
  const at = people.indexOf(person);
  const step = d => watch(people[(at + d + people.length) % people.length].id);

  screen(`watch:${person.id}:${v.round.number}`, [
    h('header.play-head.spectating',
      countdown(person.id, person.status === 'active'),
      h('div.lives', { 'aria-label': `${person.name} 剩 ${left} 次` },
        v.rules.speed ? null : h('span', Array.from({ length: v.rules.maxGuesses }, (_, i) => h('i', { class: i < left ? 'on' : '' }))),
        h('small', `觀戰中：${person.name}，${statusText(person)}`)),
      button('離開觀戰', () => watch(''), { class: 'standings' })),
    h('div.tabs',
      h('div.who-tabs', people.map(p => button(p.name, () => watch(p.id),
        { class: watching === p.id ? 'on' : '', 'aria-pressed': String(watching === p.id) }))),
      wide.matches ? null : choices([['guess', '猜測紀錄'], ['board', '線索整理']], watchTab, x => { watchTab = x; redraw(); })),
    !list.length ? h('p.lead', `${person.name} 還沒猜。`)
      : watchTab === 'board' && !wide.matches ? clueBoard(v.rules.comparisonKeys, list)
        : [...list].reverse().map(g => guessCard(g)),
  ], people.length > 1 ? h('div.pager', button('‹ 上一位', () => step(-1)), button('下一位 ›', () => step(1))) : [],
  null, wide.matches ? drawer(clueBoard(v.rules.comparisonKeys, list, `${person.name} 的線索整理`)) : null);
}

// 對局畫面上方固定區：倒數、猜題輸入列、分頁
let top = null;
// 離開這一局（回首頁、回大廳）就丟掉，下一局可能換成猜另一種
function resetPlay() {
  top?.bar.destroy();
  top = null;
  seenGuess = '';
  watching = '';
  boardOpen = false;
}
function playTop(v) {
  const key = `${v.code}:${v.round.number}:${v.rules.subject}`;
  if (top?.key !== key) {
    top?.bar.destroy();
    const bar = guessBar({
      subject: v.rules.subject,
      mark: id => (view.game?.guesses.some(g => g.visualNovelId === id) ? '猜過了' : null),
      pick: item => ctx.send({ type: 'guess', id: item.id }),
    });
    const head = h('div'), tabs = h('div.tabs');
    top = { key, bar, head, tabs, el: h('div.play-top', head, bar.el, tabs) };
  }
  return top;
}

// 大家的進度與記分板收在面板裡，點「戰況」才看（10 人也不擠掉線索）
function openStandings() {
  openSheet('戰況', {
    render: () => {
      const v = view;
      const word = { won: '猜中了', lost: '用完了', gave_up: '投降了' };
      return [
        h('h3', `這一題（先得 ${v.rules.targetScore} 分獲勝）`),
        h('ul.players', v.players.map(p => h('li',
          h('span.who', avatar(p), p.name, p.id === v.you ? h('small', '（你）') : null),
          v.rules.speed ? h('small', `${p.count} 次`) : h('span.used', { 'aria-label': `已猜 ${p.count} 次` }, Array.from({ length: v.rules.maxGuesses }, (_, i) => h('i', { class: i < p.count ? 'on' : '' }))),
          h('small.state', !p.online ? '斷線' : word[p.status] ?? (p.best === null ? '還沒猜' : `最多中 ${p.best} 項`))))),
        h('h3', '記分板'),
        scoreboard(v.players, v.history, v.you),
      ];
    },
  });
}

// 對局中直接看得到房裡有誰、各自猜到第幾次
function roster(v) {
  const done = { won: '猜中', lost: '用完', gave_up: '投降' };
  return h('ul.roster', { 'aria-label': '目前玩家' }, v.players.map(p => h('li', {
    class: [p.id === v.you ? 'mine' : '', p.online ? '' : 'off', p.status === 'won' ? 'won' : ''].join(' ').trim(),
  }, avatar(p), h('b', p.name), h('small', !p.online ? '斷線' : v.rules.timed && v.phase === 'active' ? `猜對 ${p.wins}` : p.id === v.setter ? '出題' : v.phase === 'setting' ? null : p.status === null ? '觀看' : v.rules.speed && p.status === 'won' ? seconds(p.timeMs) : done[p.status] ?? `${p.count} 次`),
    p.id === v.nextSetter && p.id !== v.setter ? h('em', '下一位出題') : null)));
}

// 查資料面板要用到的房間資訊與動作
const lookupOpts = () => ({
  pool: view.rules.pool, char: view.rules.subject === 'char',
  open: !!view.custom?.length || view.rules.setter === 'turns',
  clock: () => clock(secondsLeft(deadlines[view?.you] ?? 0)),
  mark: id => (view.game?.guesses.some(g => g.visualNovelId === id) ? '猜過了' : null),
  guess: item => ctx.send({ type: 'guess', id: item.id }),
  canPay: () => view.phase === 'active' && view.game?.status === 'active' && !view.pending && view.rules.maxGuesses - view.game.guesses.length >= 2,
  pay: label => ctx.send({ type: 'lookup', label }),
});

let celebrated = '';
function celebrate(v) {
  const key = `${v.code}:${v.round.number}:${startedAt >> 14}`;
  if (celebrated === key) return;
  celebrated = key;
  confetti();
}

function playing(v) {
  const people = watchable(v);
  if (watching && people.some(p => p.id === watching)) return spectate(v, people);
  watching = '';
  const mine = v.game?.status === 'active';
  const guesses = v.game?.guesses ?? [];
  const left = v.rules.maxGuesses - guesses.length;
  const keys = v.rules.comparisonKeys;
  const header = h('header.play-head',
    button('‹', ctx.quit, { class: 'link quit', 'aria-label': ctx.local ? '回首頁' : '離開房間' }),
    countdown(v.you, mine),
    v.rules.speed
      ? h('div.lives', h('small', v.rules.timed ? `第 ${v.round.number} 部，已猜 ${guesses.length} 次，你猜對 ${v.players.find(p => p.id === v.you)?.wins ?? 0} 部` : `競速，已猜 ${guesses.length} 次${ctx.local ? '' : `，第 ${v.round.number} 題`}`))
      : h('div.lives', { 'aria-label': `剩 ${left} 次` },
        h('span', Array.from({ length: v.rules.maxGuesses }, (_, i) => h('i', { class: i < left ? 'on' : '' }))),
        h('small', `剩 ${left} 次${ctx.local ? '' : `，第 ${v.round.number} 題`}`)),
    ctx.local ? null : button('戰況', openStandings, { class: 'standings' }),
    button('?', howTo, { class: 'help', 'aria-label': '怎麼玩' }));
  const setterNote = v.setter === v.you && v.round.answer
    ? h('p.lead', `這題是你出的：${v.round.answer.displayTitle}。按「進入觀戰」看大家猜。`) : null;
  const start = !guesses.length && mine ? h('p.lead', v.rules.subject === 'char'
    ? '在上面輸入角色名（或搜作品挑角色），隨便猜一個，線索就會出現在這裡。'
    : '在上面輸入作品名，隨便猜一部，線索就會出現在這裡。') : null;
  if (seenGuess.split(':')[1] !== String(v.round.number)) tab = 'guess';
  // 新卡片出現時回到「猜」分頁並捲回頂端
  const fresh = `${v.code}:${v.round.number}:${guesses.length}`;
  const isNew = fresh !== seenGuess && seenGuess.startsWith(`${v.code}:${v.round.number}:`);
  if (fresh !== seenGuess) {
    if (seenGuess.startsWith(`${v.code}:${v.round.number}:`) && guesses.at(-1)?.timeout) toast('時間到，扣一次機會');
    else if (seenGuess.startsWith(`${v.code}:${v.round.number}:`) && guesses.at(-1)?.titleStatus === 'partial') toast(seriesText(guesses.at(-1)));
    seenGuess = fresh; tab = 'guess'; screenName = '';
  }

  const fixed = playTop(v);
  fixed.head.replaceChildren(header, ...(ctx.local ? [] : [roster(v)]));
  fixed.tabs.replaceChildren(...(wide.matches ? [] : [choices([['guess', '猜測紀錄'], ['board', '線索整理']], tab, x => { tab = x; screenName = ''; redraw(); })]));
  const records = [start, [...guesses].reverse().map((g, i) => {
    const card = guessCard(g);
    if (!i && isNew) card.classList.add('pop'); // 只有剛猜出來的那張彈一下
    if (g.lookup && mine && canReopen(g.lookup)) card.append(button('再看清單', () => reopen(g.lookup, lookupOpts()), { class: 'link' }));
    return card;
  })];
  if (v.game?.status === 'won') celebrate(v);
  const board = title => clueBoard(v.rules.comparisonKeys, guesses, title);
  fixed.bar.el.hidden = !mine;
  fixed.bar.update(!!v.pending);

  screen(`playing:${v.round.number}`, [
    ctx.error ? h('p.alert', ctx.error) : null,
    setterNote,
    v.pending ? h('p.pending', { role: 'status' }, '查資料中…') : null,
    !wide.matches && tab === 'board' ? [guesses.length ? null : start, board()] : records,
  ], mine ? [h('div.play-actions', v.rules.lookup && !v.rules.speed
    ? button('查資料（扣一心）', () => openLookup(lookupOpts()), { class: 'tonal', disabled: left < 2 || !!v.pending }) : null, button(v.rules.timed ? '跳過這一部' : '投降', () => {
    if (confirm(v.rules.timed ? '跳過這一部？' : ctx.local ? ('投降並看答案？') : '投降這一題？不能再猜，等其他人猜完。')) ctx.send({ type: 'surrender' });
  }, { class: 'surrender' })),
    v.rules.speed && !v.rules.timed && ctx.host && !ctx.local ? button('公布答案（結束這一題）', () => { if (confirm('不等了，直接公布答案？')) ctx.send({ type: 'reveal' }); }, { class: 'link' }) : null] : [
    h('p.hint.center', v.game?.status === 'waiting' ? '下一部準備中…' : v.game?.status === 'won' ? '你猜中了！等其他人猜完…' : v.game?.status === 'gave_up' ? '你投降了，等其他人猜完…' : v.game ? '次數用完了，等其他人猜完…' : v.setter === v.you ? '等大家猜完…' : '這題先看大家玩，下一題加入。'),
    people.length ? button('進入觀戰', () => watch(people.find(p => p.status === 'active')?.id ?? people[0].id), { class: 'primary' }) : null,
  ], fixed.el, wide.matches ? drawer(board('線索整理')) : null);
}

// ── 頒獎 ──
// 打開時記下這一場的名次；房主先回大廳也不會把正在看的人拉走
let podium = null;
function openPodium(v) {
  closeNotice();
  podium = { players: v.players, history: v.history, winners: v.matchWinnerIds };
  screenName = '';
  redraw();
}
function closePodium() {
  podium = null;
  screenName = '';
}
// 像舞台一樣由第三名往上揭曉，最後才亮冠軍。重畫時照已經過的時間接著演，不會重來
const STEP_S = 1.3;
function ceremony(v) {
  const ranked = [...podium.players].sort((a, b) => b.wins - a.wins);
  const rankOf = p => 1 + ranked.filter(x => x.wins > p.wins).length;
  const champions = ranked.filter(p => podium.winners.includes(p.id)).map(p => (p.id === v.you ? '你' : p.name));
  const top = ranked.slice(0, 3);
  const finale = .4 + STEP_S * (top.length - 1) + .7;
  if (!podium.openedAt) {
    podium.openedAt = Date.now();
    const mine = podium;
    setTimeout(() => { if (podium === mine) confetti(); }, finale * 1000);
  }
  const passed = (Date.now() - podium.openedAt) / 1000;
  const at = seconds => `--at:${(seconds - passed).toFixed(2)}s`;
  // 站台順序：第二、第一、第三
  const stand = [top[1], top[0], top[2]].filter(Boolean);
  screen('ceremony', [
    h('div.reveal', { style: at(finale) }, h('p.hint.center', '本場冠軍'),
      h('h1.outcome', champions.length > 1 ? `${champions.join('、')} 並列冠軍` : champions[0] === '你' ? '你是冠軍！' : `${champions[0] ?? ranked[0]?.name} 是冠軍`)),
    h('div.stage',
      h('ol.podium', stand.map(p => h('li', { class: `rank${Math.min(rankOf(p), 3)}${p.id === v.you ? ' mine' : ''}`, style: at(.4 + STEP_S * (top.length - 1 - top.indexOf(p))) },
        h('div.who', avatar(p), h('b', p.name)), h('div.block', h('i', String(rankOf(p))), h('small', `${p.wins} 分`)))))),
    h('div.reveal.after', { style: at(finale + .5) },
    ranked.length > 3 ? h('ul.players', ranked.slice(3).map(p => h('li',
      h('span.who', `${rankOf(p)}. `, avatar(p), p.name, p.id === v.you ? h('small', '（你）') : null), h('b', `${p.wins} 分`)))) : null,
    h('details', { 'data-id': 'score' }, h('summary', '每一題的得分'), scoreboard(podium.players, podium.history, v.you))),
  ], [
    button('回首頁', ctx.quit, { class: v.phase === 'lobby' ? 'link' : 'tonal' }),
    v.phase === 'lobby' ? button('回房間', () => { closePodium(); redraw(); }, { class: 'primary' })
      : ctx.host ? button('再玩一場', () => { closePodium(); ctx.send({ type: 'lobby' }); }, { class: 'primary' })
        : h('p.hint.center', '等房主開下一場'),
  ]);
}

// ── 計時挑戰 ──
const trail = (t, solo) => [solo ? null : h('h3', avatar(t), `${t.name}　${t.ms == null ? '沒猜出來' : seconds(t.ms)}`), h('ol.trail', t.guesses.map(g => h('li', { class: g.status },
  h('b', g.title ?? '超時'), h('small', g.status === 'exact' ? '猜中' : [`中 ${g.hit} 項`, ...g.dirs].join('　')))))];
function timedResult(v) {
  const mine = v.players.find(p => p.id === v.you)?.wins ?? 0;
  // 每一部的小字：單人是花的時間，多人是誰猜出來、各花多久
  const who = x => {
    const got = x.trails.filter(t => t.ms != null).sort((a, b) => a.ms - b.ms);
    if (ctx.local) return got.length ? seconds(got[0].ms) : '沒猜出來';
    return got.length ? got.map(t => `${t.name} ${seconds(t.ms)}`).join('、') : '沒人猜出來';
  };
  screen('timed', [
    topbar('時間到'),
    h('h1.outcome', `你猜對 ${mine} 部`),
    ctx.local ? null : h('ul.players', [...v.players].sort((a, b) => b.wins - a.wins).map(p => h('li', h('span.who', avatar(p), p.name), h('b', `${p.wins} 部`)))),
    v.log.map(x => h('details', { 'data-id': `log${x.number}` },
      h('summary', cover(x.answer.cover, x.answer.title, 'thumb'),
        h('span.who', h('b', `${x.number}. ${x.answer.title}`), h('small', who(x)))),
      x.trails.length ? x.trails.map(t => trail(t, ctx.local)) : h('p.hint', '這一部沒有人猜'))),
  ], ctx.local ? button('再玩一場', () => ctx.send({ type: 'lobby' }), { class: 'primary' })
    : button('看頒獎', () => openPodium(v), { class: 'primary' }));
}

// ── 結算 ──
// 這一題自己拿了幾分、怎麼來的
function myGain(v) {
  const g = v.history.at(-1)?.number === v.round.number ? v.history.at(-1).gains[v.you] : null;
  if (!g) return '你這題 0 分';
  if (g.setter) return `你出題 ${g.points > 0 ? '+' : ''}${g.points}（${g.reason}）`;
  if (v.rules.speed) return `你最快答對 +${g.points}（${seconds(v.players.find(p => p.id === v.you)?.timeMs)}）`;
  const parts = [g.base && `猜中 ${g.base}`, g.big && `一次命中 ${g.big}`, g.quick && `猜得快 ${g.quick}`, g.series && (v.rules.subject === 'char' ? '猜到同系列角色 1' : '猜到同系列 1')].filter(Boolean);
  return `你這題 +${g.points}（${parts.join('、')}）`;
}
function standing(v) {
  const me = v.players.find(p => p.id === v.you);
  return `你 ${me?.wins ?? 0} 分，第 ${1 + v.players.filter(p => p.wins > (me?.wins ?? 0)).length} 名`;
}
// 作品介紹點開才查，沒點開就不花查詢額度
function story(a) {
  const body = h('div');
  async function load() {
    body.replaceChildren(h('p.hint', '載入中…'));
    try {
      const { summary, summaryLang } = await fetchStory(a);
      if (!summary) { body.replaceChildren(h('p.hint', '這部作品沒有介紹')); return; }
      const short = excerpt(summary);
      body.replaceChildren(...[summaryLang === 'zh' ? null : h('p.hint', '只有英文介紹'), h('p.story', short),
        short.length < summary.length ? h('details', h('summary', '看全文（劇透風險較高）'), h('p.story', summary)) : null].filter(Boolean));
    } catch (e) { body.replaceChildren(button(`${e.message}，重試`, load, { class: 'link' })); }
  }
  return h('details', { 'data-id': 'story', ontoggle: e => { if (e.target.open && e.target === e.currentTarget && !body.firstChild) load(); } }, h('summary', '作品介紹（可能有雷）'), body);
}

function result(v) {
  const done = v.phase === 'finished';
  const competitive = !ctx.local;
  const a = v.round.answer;
  const series = done && competitive;
  const who = id => (id === v.you ? '你' : nameOf(id));
  const champions = v.matchWinnerIds.map(who);
  const title = series ? (champions.length > 1 ? `${champions.join('、')}並列冠軍` : champions[0] === '你' ? '你是冠軍！' : `${champions[0] ?? ''} 是冠軍`)
    : v.solvers.length > 1 ? `${v.solvers.length} 人猜中`
      : v.winnerId ? (v.winnerId === v.you ? '你猜中了！' : `${nameOf(v.winnerId)} 搶先猜中`)
        : v.game?.guesses.at(-1)?.timeout ? '時間到' : '沒人猜中';
  const keys = v.rules.comparisonKeys;
  const guesses = v.game?.guesses ?? [];
  if (v.game?.status === 'won') celebrate(v);

  screen(`result:${v.round.number}`, [
    topbar(competitive ? `第 ${v.round.number} 題` : '公布答案'),
    competitive && v.nextSetter && !done ? roster(v) : null,
    panes([h('h1.outcome', title),
    competitive && v.setter ? h('p.hint.center', `${who(v.setter)} 出的題`) : null,
    competitive ? h('p.mygain', myGain(v)) : null,
    competitive && v.solvers.length > (series ? 0 : 1) ? h('p.hint.center', `這題猜中（依先後）：${v.solvers.map(who).join('、')}`) : null,
    a ? h('section.answer',
      cover(a.cover, a.displayTitle, 'big'),
      h('div', h('h2', a.displayTitle), a.originalTitle !== a.displayTitle ? h('p.hint', a.originalTitle) : null)) : null,
    a?.works?.length ? h('p.hint.center', `出自《${a.works[0]}》`) : null,
    a ? castRow(a.cast) : null], [
    competitive ? h('details', { 'data-id': 'score' }, h('summary', '記分板', h('small', standing(v))), scoreboard(v.players, v.history, v.you)) : null,
    a ? h('details', { 'data-id': 'fields' }, h('summary', '答案的資料'), h('dl', keys.map(k => [h('dt', LABELS[k]), h('dd', formatValue(k, a[k]))])),
      h('a', { href: `https://vndb.org/${a.id}`, target: '_blank', rel: 'noopener' }, a.works ? '在 VNDB 看這個角色' : '在 VNDB 看這部')) : null,
    a && !a.works ? story(a) : null,
    v.everyone ? h('section', h('h3', '大家猜的順序（點名字看細節）'), orderTable(v.players, v.everyone, v.solvers, v.you, openPlayer))
      : guesses.length ? h('details', { 'data-id': 'mine' }, h('summary', `我猜過的 ${guesses.length} 次`), [...guesses].reverse().map(g => guessCard(g))) : null,
    ]),
  ], done && competitive
    ? button('看頒獎', () => openPodium(v), { class: 'primary' })
    : !ctx.host
    ? h('p.hint.center', done ? '等房主開下一場' : '等房主按下一題')
    : [done || ctx.local ? null : button('結束這一場', () => { if (confirm('結束這一場？記分板會保留到下一場開始。')) ctx.send({ type: 'lobby' }); }, { class: 'link' }),
      button(v.busy ? '出題中…' : done ? '再玩一場' : '下一題', () => ctx.send({ type: done ? 'lobby' : 'next' }), { class: 'primary', disabled: v.busy })]);
}

// 繼續猜的玩法：頂端滑下一條綠色橫幅，很快收回，不透露答案
let knownSolvers = 0, noticeTimer;
const closeNotice = () => document.querySelector('.notice')?.remove();
function notice(ids) {
  let box = document.querySelector('.notice');
  if (!box) document.body.append(box = h('div.notice', { role: 'status' }));
  // 短時間內好幾人猜中就併成一條，不疊滿畫面
  const names = [...(box.dataset.names ? box.dataset.names.split('、') : []), ...ids.map(id => (id === view.you ? '你' : nameOf(id)))];
  box.dataset.names = names.join('、');
  box.replaceChildren(h('b', box.dataset.names), ' 猜出正確答案');
  clearTimeout(noticeTimer);
  box.classList.remove('leaving');
  // 停一下就收回上方
  noticeTimer = setTimeout(() => {
    box.classList.add('leaving');
    noticeTimer = setTimeout(closeNotice, 250);
  }, 2600);
  navigator.vibrate?.(100);
}
// 直接結束的玩法：每支手機跳出公告；換題或離開就收掉
const closeAnnounce = () => document.querySelector('.announce')?.remove();
function announce(v) {
  const a = v.round.answer;
  const who = v.winnerId === v.you ? '你' : nameOf(v.winnerId);
  const box = h('div.announce', { onclick: closeAnnounce },
    h('div', { role: 'alertdialog', 'aria-labelledby': 'announce-title' },
      h('h2', { id: 'announce-title' }, h('b', who), '猜出正確答案'),
      cover(a.cover, a.displayTitle, 'big'),
      h('p', a.displayTitle),
      button('看結果', closeAnnounce, { class: 'primary wide' })));
  document.body.append(box);
  navigator.vibrate?.(200);
}

let stage = '';
let present = null; // 上一次看到的玩家，用來發現中途加入的人
function redraw() {
  if (!view || !ctx) return;
  if (present && view.phase !== 'lobby') {
    const newcomers = view.players.filter(p => !present.has(p.id) && p.id !== view.you);
    if (newcomers.length) toast(`${newcomers.map(p => p.name).join('、')} 加入了遊戲`);
  }
  present = new Set(view.players.map(p => p.id));
  if (ctx.local) unmountEmotes();
  else mountEmotes(id => ctx?.send({ type: 'emote', id }));
  document.body.classList.toggle('with-emotes', !ctx.local);
  const now = `${view.phase}:${view.round?.number ?? 0}`;
  // 只通知「這支手機看著的那一題」新增的猜中者（重新整理回來不重播）
  const following = !ctx.local && stage === `active:${view.round?.number}`;
  const fresh = following ? view.solvers.slice(knownSolvers) : [];
  knownSolvers = view.solvers?.length ?? 0;
  if (stage && now !== stage) { closeSheets(); closeAnnounce(); watching = ''; }
  if (view.phase === 'lobby') { closeNotice(); resetPlay(); }
  stage = now;
  // 下一場開始了就收掉頒獎
  if (view.phase !== 'finished' && view.phase !== 'lobby') podium = null;
  if (podium) ceremony(view);
  else if (view.phase === 'lobby') lobby(view);
  else if (view.phase === 'active') playing(view);
  else if (view.phase === 'setting') setting(view);
  else if (view.rules.timed && view.phase === 'finished') timedResult(view);
  else result(view);
  refreshSheets();
  if (!fresh.length) return;
  if (view.rules.afterHit === 'continue') notice(fresh);
  else if (view.phase !== 'active') announce(view);
}

addEventListener('pagehide', () => hostCleanup?.());
wide.addEventListener?.('change', () => { if (view) { screenName = ''; redraw(); } });
addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
const host = store.get(sessionStorage, 'host');
const guest = store.get(sessionStorage, 'guest');
// 點分享連結進來：填過暱稱就直接進房間，沒填過先在首頁填一次
const linked = (new URLSearchParams(location.search).get('room') || '').toUpperCase();
const savedName = store.get(localStorage, 'name');
const back = lastRoom();
if (host?.room) startHost({ name: host.name, mode: host.mode, saved: host.room, code: host.room.code, key: host.key });
else if (guest?.code) startGuest(guest.code, guest.name);
else if (linked.length === 5 && back?.host && back.code === linked) home(); // 房主點到自己的分享連結
else if (linked.length === 5 && savedName) startGuest(linked, savedName);
else home();
