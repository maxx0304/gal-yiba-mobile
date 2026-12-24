import * as R from './room.js';
import { createController } from './host.js';
import { hostPeer, joinPeer, newCode } from './net.js';
import { pickAnswerId, fetchVisualNovel, popularList, dailyAnswerId } from './vndb.js';
import { openHelp } from './help.js';
import { openSearch } from './search.js';
import { comparisonKeys } from './core/domain.js';
import { dailyDateString } from './core/game.js';
import { toTraditional } from './zh.js';
import {
  h, button, screen, currentScreen, details, section, segmented, check, sheet, sheetHead, thumb, excerpt,
  MODE, TIERS, LABELS, tagText, formatValue, guessCard, legend,
} from './ui.js';

const store = {
  get: (s, k) => { try { return JSON.parse(s.getItem(k)); } catch { return null; } },
  set: (s, k, v) => { try { s.setItem(k, JSON.stringify(v)); } catch { /* 無痕模式 */ } },
};
// 這支手機（這個分頁）的私密識別碼：重新整理後接回原本座位
const pid = store.get(sessionStorage, 'pid') || newCode() + newCode() + newCode();
store.set(sessionStorage, 'pid', pid);

const services = { pickAnswerId, fetchVisualNovel, popularList, dailyAnswerId };
const TAGS = ['恋爱', '纯爱', '校园', '日常', '喜剧', '剧情', '治愈', '催泪', '奇幻', '科幻', '悬疑', '推理', '黑暗', '恐怖',
  '超能力', '魔法', '时间旅行', '轮回', '冒险', '历史', '异世界', '百合', '后宫', '人外'];

let view = null, ctx = null;      // 目前房間畫面與操作方式
let deadline = 0, resumeAt = 0;   // 用自己手機的時鐘倒數
let drawnKey = '';
let poolSheet = null, chatSheet = null, finder = null, finderRound = '';

function closeSheets() {
  finder?.close(); poolSheet?.close(); chatSheet?.close();
  finder = poolSheet = chatSheet = null;
}

// ── 首頁 ──
function home(error) {
  closeSheets();
  view = ctx = null;
  const name = h('input', { id: 'nick', placeholder: '例如：小明', maxLength: 12, value: store.get(localStorage, 'name') || '' });
  const code = h('input', {
    id: 'code', className: 'codein', placeholder: '5 碼', maxLength: 5, autocapitalize: 'characters', autocomplete: 'off',
    value: new URLSearchParams(location.search).get('room') || '',
  });
  const invited = !!code.value;
  const nickname = () => { const n = name.value.trim() || '玩家'; store.set(localStorage, 'name', n); return n; };
  const enter = e => {
    e?.preventDefault();
    const c = code.value.trim().toUpperCase();
    if (c.length !== 5) return home('房間碼是 5 個字元');
    startGuest(c, nickname());
  };
  const stats = store.get(localStorage, 'stats');
  screen('home', [
    h('header', { className: 'masthead' }, h('h1', {}, '旮一把'), h('p', {}, '視覺小說猜謎')),
    error ? h('p', { className: 'alert', role: 'alert' }, error) : null,
    h('label', { className: 'field', htmlFor: 'nick' }, '你的暱稱'), name,
    h('label', { className: 'field', htmlFor: 'code' }, '加入朋友的房間'),
    h('form', { className: 'joinrow', onsubmit: enter }, code, button('加入', enter, invited ? 'primary' : '')),
    stats ? h('p', { className: 'muted center' }, `這支手機的戰績：猜中 ${stats.won} / ${stats.played} 局`) : null,
  ], [
    button('建立房間', () => startHost({ name: nickname() }), invited ? '' : 'primary'),
    h('div', { className: 'row2' },
      button('一個人玩', () => startHost({ name: nickname(), solo: true })),
      button('每日一題', () => startDaily(nickname()))),
  ]);
}

// 每局結束記一次
function record(v) {
  if (!['round_result', 'finished'].includes(v.phase) || !v.game || !v.round) return;
  const key = `${v.code}:${v.round.answer?.id}:${v.game.guesses[0]?.guessedAt ?? v.round.number}`;
  const stats = store.get(localStorage, 'stats') || { played: 0, won: 0, last: [] };
  if (stats.last.includes(key)) return;
  stats.played++;
  if (v.winnerId === v.you) stats.won++;
  stats.last = [key, ...stats.last].slice(0, 30);
  store.set(localStorage, 'stats', stats);
}

// ── 房主 ──
function startDaily(name) {
  const date = dailyDateString();
  const saved = store.get(localStorage, 'daily');
  startHost({ name, daily: date, saved: saved?.daily === date ? saved : null });
}

function startHost({ name, solo = false, daily = null, saved = null, code = newCode() }) {
  const local = solo || !!daily;
  const room = saved || R.createRoom(code, local ? 'solo' : 'race');
  if (daily) room.daily = daily;
  if (saved) for (const p of room.players) if (!p.bot && p.key !== pid) p.online = false;
  if (saved && daily && !R.findByKey(room, pid) && room.players[0]) room.players[0].key = pid; // 換了分頁
  const me = R.findByKey(room, pid) ?? R.join(room, pid, name);
  let net = null, error = '', timer = null, closed = false;

  const persist = () => {
    store.set(sessionStorage, 'host', { room, name, solo, daily });
    if (daily) store.set(localStorage, 'daily', room);
  };
  const update = () => {
    if (closed) return;
    persist();
    for (const p of room.players) if (p.key && p.id !== me.id && p.online) net?.send(p.key, { type: 'view', view: control.view(p.id) });
    show({ ...control.view(me.id), code: local ? '' : room.code });
  };
  const sendError = (seat, text) => {
    const p = R.findPlayer(room, seat);
    if (!p || p.bot) return;
    if (seat === me.id) toast(text); else net?.send(p.key, { type: 'error', text });
  };
  const control = createController({ room, services, notify: update, sendError, botDelay: window.BOT_DELAY });

  ctx = {
    host: true, local,
    send: action => control.dispatch(me.id, action),
    get error() { return error; },
    quit: () => {
      if (!local && !confirm('解散房間？其他人會被登出。')) return;
      closed = true;
      for (const p of room.players) if (p.key && p.id !== me.id) net?.send(p.key, { type: 'closed' });
      clearInterval(timer);
      setTimeout(() => net?.destroy(), 300);
      sessionStorage.removeItem('host');
      home();
    },
  };

  // 重新整理或關掉分頁時馬上斷線，玩家端才會立刻開始重連
  addEventListener('pagehide', () => net?.destroy());

  const begin = () => {
    timer = setInterval(control.tick, 500);
    update();
  };
  if (local) return begin();

  screen('connecting', h('p', { className: 'muted center' }, '建立房間中…'), button('取消', ctx.quit));
  const connect = () => {
    net = hostPeer(room.code, {
      onReady: () => { error = ''; if (!timer) begin(); else update(); },
      onError: type => {
        if (closed || type === 'peer-unavailable') return;
        // 重新整理後舊連線可能還沒釋放
        if (type === 'unavailable-id' && saved) { net.destroy(); return setTimeout(connect, 3000); }
        error = `連線伺服器有問題（${type}），新玩家可能加不進來`;
        if (!timer) begin(); else update();
      },
      onMessage: (key, msg) => {
        if (closed) return;
        if (msg.type === 'ping') return net.send(key, { type: 'pong' });
        if (key === pid) return;
        if (msg.type === 'join') {
          try { R.join(room, key, msg.name); } catch (e) { return net.send(key, { type: 'full', text: e.message }); }
          return update();
        }
        const player = R.findByKey(room, key);
        if (player && msg.type === 'action') control.dispatch(player.id, msg.action);
      },
      onClose: key => {
        const player = R.findByKey(room, key);
        if (!player) return;
        // 大廳直接移除（重連會自動再加入）；比賽中保留座位
        if (room.phase === 'lobby') R.leave(room, player.id);
        else player.online = false;
        update();
      },
    });
  };
  connect();
  keepAwake();
}

// ── 玩家 ──
function startGuest(code, name) {
  let status = '連線中…', net;
  const stop = () => { closeSheets(); net.destroy(); sessionStorage.removeItem('guest'); };
  const waiting = () => screen('connecting', h('p', { className: 'muted center', role: 'status' }, status),
    button('取消', () => { stop(); home(); }));
  ctx = {
    host: false, local: false,
    send: action => { if (!net.send({ type: 'action', action })) toast('連線中斷，沒有送出，請等連上再試'); },
    get error() { return status; },
    quit: () => {
      if (!confirm('離開房間？')) return;
      net.send({ type: 'action', action: { type: 'leave' } });
      setTimeout(stop, 200);
      home();
    },
  };
  view = null;
  store.set(sessionStorage, 'guest', { code, name });
  waiting();
  net = joinPeer(code, pid, name, {
    onStatus: s => { status = s; if (view) redraw(); else waiting(); },
    onMessage: m => {
      if (m.type === 'full') { stop(); return home(m.text || '加不進這個房間'); }
      if (m.type === 'closed') { stop(); return home('房主解散了房間'); }
      if (m.type === 'error') return toast(m.text);
      if (m.type === 'view') show(m.view);
    },
  });
  keepAwake();
}

async function keepAwake() {
  try { await navigator.wakeLock?.request('screen'); } catch { /* 不支援就算了 */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) keepAwake(); });

function toast(text) {
  document.querySelector('.toast')?.remove();
  const el = h('div', { className: 'toast', role: 'alert' }, text);
  document.body.append(el);
  setTimeout(() => el.remove(), 4000);
}

// ── 畫面更新 ──
function show(v) {
  view = v;
  if (v.round) deadline = Date.now() + v.round.remainingMs;
  resumeAt = Date.now() + v.intermissionMs;
  record(v);
  // 只有倒數時間不同就不重畫
  const key = JSON.stringify({ ...v, round: v.round && { ...v.round, remainingMs: 0 }, intermissionMs: 0 });
  if (key !== drawnKey || currentScreen() === 'connecting') { drawnKey = key; redraw(); }
}

const clock = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
setInterval(() => {
  const timer = document.getElementById('timer');
  if (timer) { timer.textContent = clock(deadline - Date.now()); timer.classList.toggle('low', deadline - Date.now() < 30_000); }
  const next = document.getElementById('next');
  if (next) next.textContent = `${Math.max(0, Math.ceil((resumeAt - Date.now()) / 1000))} 秒後開始下一局`;
}, 250);

const nameOf = id => view.players.find(p => p.id === id)?.name ?? '（已離開）';
const myName = p => p.name + (p.id === view.you ? '（你）' : '');
const stars = p => '★'.repeat(p.count) + '☆'.repeat(Math.max(0, view.rules.maxGuesses - p.count));

function playerList() {
  const lobby = view.phase === 'lobby';
  return h('ul', { className: 'players' }, view.players.map(p => h('li', {},
    h('span', {}, myName(p)),
    h('small', {}, [
      !p.online ? '斷線' : '',
      p.id === view.hostId ? '房主' : lobby ? (p.ready ? '已準備' : '還沒準備') : '',
      !lobby && view.rules.bestOf > 1 ? `${p.wins} 勝` : '',
    ].filter(Boolean).join('・')))));
}

function chatButton() {
  if (ctx.local) return null;
  const n = view.chat.length;
  return button(n ? `聊天（${n}）` : '聊天', openChat);
}
function openChat() {
  const list = h('ul', { className: 'chat' });
  const input = h('input', { maxLength: 200, placeholder: '說點什麼', ariaLabel: '聊天訊息', enterKeyHint: 'send' });
  const send = e => { e.preventDefault(); if (input.value.trim()) ctx.send({ type: 'chat', text: input.value }); input.value = ''; };
  const body = h('div', { className: 'sheet-body' }, list);
  const panel = sheet('聊天', () => { chatSheet = null; });
  panel.el.append(sheetHead('聊天', panel.close), body,
    h('form', { className: 'confirm chatform', onsubmit: send }, input, h('button', { type: 'submit', className: 'primary' }, '送出')));
  const refresh = () => {
    list.replaceChildren(...(view.chat.length
      ? view.chat.map(m => h('li', {}, h('b', {}, m.name), m.text)) : [h('li', { className: 'muted' }, '還沒有訊息')]));
    body.scrollTop = body.scrollHeight;
  };
  chatSheet = { close: panel.close, refresh };
  refresh();
}

// ── 題庫 ──
function poolSummary(v) {
  const p = v.rules.pool;
  const tier = TIERS.find(t => t[0] === p.fameTier);
  const base = v.custom.length ? `自選 ${v.custom.length} 部` : `熱門前 ${tier[2]}（${tier[1]}）`;
  const extra = v.custom.length ? [] : [
    p.allAgesOnly ? '只要全年齡' : '', p.includeOtome ? '含乙女' : '', p.includeChina ? '含中國作品' : '',
    p.includeWest ? '含歐美作品' : '',
    p.includeTags.length ? `要有 ${p.includeTags.map(tagText).join('、')}` : '',
    p.excludeTags.length ? `排除 ${p.excludeTags.map(tagText).join('、')}` : '',
  ];
  return [base, ...extra].filter(Boolean).join('・');
}

function openPool() {
  const body = h('div', { className: 'sheet-body' });
  const panel = sheet('題庫', () => { poolSheet = null; });
  const search = () => {
    finder = openSearch({
      title: '加入自選作品',
      note: '點一下加入，再點一下移除。房裡每個人都能加。',
      state: id => (view.custom.some(x => x.id === id) ? '已加入' : null),
      pick: item => {
        const found = view.custom.find(x => x.id === item.id);
        if (!found) return ctx.send({ type: 'poolAdd', item });
        if (ctx.host || found.mine) ctx.send({ type: 'poolRemove', id: item.id });
        else toast(`這部是 ${found.byName} 加的，只有本人和房主能移除`);
      },
      onClose: () => { finder = null; },
    });
  };
  panel.el.append(sheetHead('題庫', panel.close, h('p', { className: 'muted' }, '房裡每個人都能調整。')), body);

  const refresh = () => {
    const p = view.rules.pool;
    const set = patch => ctx.send({ type: 'setPool', patch });
    const toggleTag = tag => {
      const inc = p.includeTags.filter(t => t !== tag), exc = p.excludeTags.filter(t => t !== tag);
      if (p.includeTags.includes(tag)) exc.push(tag);
      else if (!p.excludeTags.includes(tag)) inc.push(tag);
      set({ includeTags: inc });
      set({ excludeTags: exc });
    };
    const custom = view.custom.length > 0;
    const y = body.scrollTop;
    const opened = !!body.querySelector('details[open]');
    body.replaceChildren(
      section('自選作品',
        h('p', { className: 'muted' }, custom
          ? `答案只會從這 ${view.custom.length} 部裡抽（至少 ${R.CUSTOM_MIN} 部），下面的熱門條件不套用。`
          : '想指定範圍就自己挑；沒挑就照下面的熱門條件抽。'),
        custom ? h('div', { className: 'strip' }, view.custom.map(x => {
          const allowed = ctx.host || x.mine;
          const remove = button(allowed ? '移除' : x.byName, () => ctx.send({ type: 'poolRemove', id: x.id }), 'mini warn');
          remove.disabled = !allowed;
          remove.ariaLabel = `移除 ${x.title}`;
          return h('div', { className: 'chip' }, thumb(x), h('span', {}, x.title), remove);
        })) : null,
        button('搜尋並加入作品', search)),
      section('熱門範圍（依 VNDB 票數）',
        h('div', { className: 'chips' }, TIERS.map(([value, label, size]) => {
          const b = button(`${label} 前 ${size}`, () => set({ fameTier: value }), p.fameTier === value ? 'on' : '');
          b.ariaPressed = String(p.fameTier === value);
          return b;
        })),
        check('只要全年齡作品', p.allAgesOnly, x => set({ allAgesOnly: x })),
        check('加入乙女遊戲（女性向戀愛）', p.includeOtome, x => set({ includeOtome: x })),
        check('加入中國作品', p.includeChina, x => set({ includeChina: x })),
        check('加入歐美及其他地區作品', p.includeWest, x => set({ includeWest: x }))),
      (() => {
        const el = details('tags', `依標籤篩選（要有 ${p.includeTags.length}、排除 ${p.excludeTags.length}）`,
          h('p', { className: 'muted' }, '點一下＝要有，再點＝排除，再點＝不限。只看每部作品最重要的三個標籤。'),
          h('div', { className: 'chips' }, TAGS.map(tag => {
            const inc = p.includeTags.includes(tag), exc = p.excludeTags.includes(tag);
            const b = button(tagText(tag), () => toggleTag(tag), inc ? 'inc' : exc ? 'exc' : '');
            b.ariaLabel = `${tagText(tag)}：${inc ? '要有' : exc ? '排除' : '不限'}`;
            return b;
          })),
          segmented('多個「要有」的標籤', p.tagMode, [['all', '全部符合'], ['any', '符合任一']], v => set({ tagMode: v })),
          segmented('標籤劇透等級', p.maxTagSpoilerLevel, [[0, '不含劇透'], [1, '輕微'], [2, '全部']], v => set({ maxTagSpoilerLevel: v })));
        el.open = opened;
        return el;
      })());
    body.scrollTop = y;
    finder?.refresh();
  };
  poolSheet = { close: panel.close, refresh };
  refresh();
}

// ── 大廳 ──
function lobby(v, alert) {
  const quit = button(ctx.local ? '回首頁' : ctx.host ? '解散房間' : '離開房間', ctx.quit, 'text quiet');
  const startLabel = v.busy ? '抽題中…' : v.problem ?? '開始';
  const startButton = () => Object.assign(button(startLabel, () => ctx.send({ type: 'start' }), 'primary'),
    { disabled: v.busy || !!v.problem });

  if (v.daily) {
    return screen('lobby-host:daily', [
      alert,
      h('header', { className: 'masthead' }, h('h1', {}, '每日一題'), h('p', {}, v.daily)),
      h('div', { className: 'card' },
        h('p', {}, '8 次機會、5 分鐘。按下開始就計時。'),
        h('p', { className: 'muted' }, '題目依日期（世界標準時間）從高票數日系作品中選出。沒有伺服器鎖題，熱門榜變動時，少數情況下不同人可能拿到不同題目。')),
      quit,
    ], startButton());
  }

  const url = `${location.origin}${location.pathname}?room=${v.code}`;
  let invite = null;
  if (v.code) {
    const q = window.qrcode(0, 'M'); q.addData(url); q.make();
    invite = h('div', { className: 'card invite' },
      h('div', {}, h('small', {}, '房間碼'), h('div', { className: 'code' }, v.code),
        button('複製邀請連結', e => navigator.clipboard?.writeText(url).then(() => { e.target.textContent = '已複製'; }))),
      h('img', { className: 'qr', src: q.createDataURL(4, 8), alt: '加入房間的 QR code' }));
  }
  const set = patch => ctx.send({ type: 'setRules', patch });
  const rules = v.rules;
  const bots = v.players.some(p => p.bot);
  const solo = rules.mode === 'solo';
  const me = v.players.find(p => p.id === v.you);

  const modes = ctx.local ? null : section('1. 模式', ctx.host
    ? [segmented('', rules.mode, Object.entries(MODE).map(([k, [label]]) => [k, label]), mode => ctx.send({ type: 'setMode', mode })),
      h('p', { className: 'muted' }, MODE[rules.mode][1])]
    : h('p', { className: 'log' }, `${MODE[rules.mode][0]}：${MODE[rules.mode][1]}`));
  const n = ctx.local ? 0 : 1;

  const poolGroup = section(`${n + 1}. 題庫`,
    h('div', { className: 'card' }, poolSummary(v),
      v.custom.length ? h('div', { className: 'covers' }, v.custom.map(x => h('figure', {}, thumb(x), h('figcaption', {}, x.title)))) : null),
    button('調整題庫', openPool));

  const summary = [`${rules.roundTimeSeconds / 60} 分鐘`, `${rules.maxGuesses} 次機會`,
    solo ? '' : rules.bestOf > 1 ? `BO${rules.bestOf}` : '一局定勝負', `${rules.comparisonKeys.length} 個比較項`].filter(Boolean).join('・');
  const ruleGroup = section(`${n + 2}. 規則`, ctx.host
    ? h('div', { className: 'card' },
      segmented('每局時間', rules.roundTimeSeconds, R.TIME_OPTIONS.map(s => [s, `${s / 60} 分鐘`]), s => set({ roundTimeSeconds: s })),
      solo ? null : segmented('賽制', rules.bestOf, R.BEST_OF.map(x => [x, x === 1 ? '單局' : `BO${x}`]), x => set({ bestOf: x })),
      solo || rules.bestOf === 1 ? null : check('平手的局不算（要有人拿滿勝場）', rules.replayTiedRounds, x => set({ replayTiedRounds: x })),
      details('keys', `比較項（${rules.comparisonKeys.length} 個，至少 3 個）`, comparisonKeys.map(key =>
        check(LABELS[key], rules.comparisonKeys.includes(key), on =>
          set({ comparisonKeys: on ? [...rules.comparisonKeys, key] : rules.comparisonKeys.filter(k => k !== key) })))))
    : h('div', { className: 'card' }, summary,
      details('keys', '看比較項', h('p', {}, rules.comparisonKeys.map(k => LABELS[k]).join('・')))));

  screen(ctx.host ? 'lobby-host' : 'lobby-guest', [
    alert, invite,
    ctx.local ? h('h2', {}, '一個人玩') : section(`玩家 ${v.players.length} 人`, playerList(),
      ctx.host && !solo && v.players.length < R.CAPACITY[rules.mode]
        ? button('加一個電腦玩家（人不夠或測試用）', () => ctx.send({ type: 'addBot' })) : null,
      ctx.host && bots ? button('移除電腦玩家', () => ctx.send({ type: 'removeBots' }), 'text quiet') : null),
    modes, poolGroup, ruleGroup, quit,
  ], ctx.host
    ? [chatButton(), startButton()]
    : [chatButton(), button(me?.ready ? '取消準備' : '準備', () => ctx.send({ type: 'ready', ready: !me?.ready }), me?.ready ? '' : 'primary')]);
}

// ── 對局 ──
function openGuess() {
  finder = openSearch({
    title: '猜一部作品',
    confirmLabel: '就猜',
    lockState: true,
    state: id => (view.game?.guesses.some(g => g.visualNovelId === id) ? '猜過了' : null),
    pick: item => ctx.send({ type: 'guess', id: item.id }),
    onClose: () => { finder = null; },
  });
  finderRound = view.round.number;
}

function playing(v, alert) {
  const mine = v.game?.status === 'active';
  const left = v.rules.maxGuesses - (v.game?.guesses.length ?? 0);
  const guesses = [...(v.game?.guesses ?? [])].reverse();
  const others = v.players.filter(p => p.id !== v.you);
  screen(`${mine ? 'playing' : 'waiting'}:${v.round.number}`, [
    alert,
    h('div', { className: 'status' },
      h('b', { id: 'timer' }, clock(deadline - Date.now())),
      h('span', {}, v.daily ? '每日一題' : ctx.local ? '單人' : `第 ${v.round.number} 局${v.rules.bestOf > 1 ? `・BO${v.rules.bestOf}` : ''}`),
      h('span', {}, v.game ? `剩 ${left} 次` : '觀戰中')),
    others.length ? h('ul', { className: 'players' }, others.map(p => h('li', {},
      h('span', {}, `${p.name}${p.online ? '' : '（斷線）'}`),
      h('span', { className: 'stars', ariaLabel: `已猜 ${p.count} 次` }, stars(p))))) : null,
    v.pending ? h('p', { className: 'log', role: 'status' }, '查資料中…') : null,
    guesses.length ? [legend(), guesses.map(guessCard)]
      : h('div', { className: 'card' }, h('p', {}, mine ? '先隨便猜一部，看看線索。' : '你沒有參加這一局，等下一局。')),
    button(ctx.local ? '回首頁' : ctx.host ? '解散房間' : '離開房間', ctx.quit, 'text quiet'),
  ], mine
    ? [h('div', { className: 'row2' }, chatButton(),
      button('放棄這局', () => { if (confirm('放棄這一局？')) ctx.send({ type: 'giveUp' }); })),
    Object.assign(button(v.pending ? '查資料中…' : '猜一部作品', openGuess, 'primary'), { disabled: v.pending })]
    : [chatButton(), h('p', { className: 'muted center' }, '等其他人猜完…')]);
}

function answerCard(a, keys) {
  const summary = a.summary ? excerpt(a.summary) : '';
  return h('div', { className: 'card' },
    h('div', { className: 'answer' },
      thumb({ image: a.cover, title: a.displayTitle }),
      h('div', {}, h('small', { className: 'muted' }, '答案是'), h('h2', {}, a.displayTitle),
        a.originalTitle !== a.displayTitle ? h('p', { className: 'muted' }, a.originalTitle) : null,
        h('a', { href: `https://vndb.org/${a.id}`, target: '_blank', rel: 'noopener' }, 'VNDB 頁面'))),
    details('fields', '看答案的各項資料', h('div', { className: 'cells' }, keys.map(k => h('div', { className: 'cell wide miss' },
      h('small', {}, LABELS[k]), h('span', {}, formatValue(k, a[k])))))),
    summary ? details('intro', `作品介紹（${a.summaryLang === 'zh' ? 'Bangumi' : 'VNDB 英文原文'}，可能有雷）`,
      h('p', {}, summary),
      summary.length < a.summary.length ? details('full', '看全文（劇透風險較高）', h('p', {}, a.summary)) : null) : null);
}

function result(v, alert) {
  const done = v.phase === 'finished';
  const me = v.players.find(p => p.id === v.you);
  const competitive = v.rules.mode !== 'solo';
  const title = done && competitive
    ? (v.matchWinnerId ? `${v.matchWinnerId === v.you ? '你' : nameOf(v.matchWinnerId)}獲勝` : '平手')
    : v.winnerId ? (v.winnerId === v.you ? '你猜中了' : `${nameOf(v.winnerId)} 猜中了`)
      : v.game?.status === 'expired' ? '時間到' : '沒有人猜中';
  const again = v.daily ? null : button('再來一局', () => ctx.send({ type: 'lobby' }), 'primary');
  screen(`${done ? 'finished' : 'round'}:${v.round?.number ?? 0}`, [
    alert,
    h('header', {}, h('h2', {}, title), done ? null : h('p', { id: 'next', className: 'muted' }, '')),
    v.round?.answer ? answerCard(v.round.answer, v.rules.comparisonKeys) : null,
    competitive ? section('戰況', playerList()) : null,
    v.game?.guesses.length ? section('你的猜測', [...v.game.guesses].reverse().map(guessCard)) : null,
    button(ctx.local ? '回首頁' : ctx.host ? '解散房間' : '離開房間', ctx.quit, 'text quiet'),
  ], done
    ? [chatButton(), ctx.host ? again ?? button('回首頁', ctx.quit, 'primary') : h('p', { className: 'muted center' }, '等房主開下一場')]
    : [chatButton(), button(me?.ready ? '取消準備' : '準備下一局', () => ctx.send({ type: 'ready', ready: !me?.ready }), me?.ready ? '' : 'primary')]);
}

function redraw() {
  if (!view || !ctx) return;
  const v = view;
  const alert = ctx.error ? h('p', { className: 'alert', role: 'alert' }, ctx.error) : null;
  if (v.phase !== 'lobby') { poolSheet?.close(); if (finderRound === '') finder?.close(); }
  if (finder && finderRound !== '' && (v.phase !== 'active' || v.round.number !== finderRound || v.game?.status !== 'active')) finder.close();
  if (v.phase !== 'active') finderRound = '';
  if (v.phase === 'lobby') lobby(v, alert);
  else if (v.phase === 'active') playing(v, alert);
  else result(v, alert);
  poolSheet?.refresh();
  chatSheet?.refresh();
}

const helpButton = button('?', () => openHelp(currentScreen()), 'helpbtn');
helpButton.ariaLabel = '遊戲規則';
document.body.append(helpButton);

addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
const host = store.get(sessionStorage, 'host');
const guest = store.get(sessionStorage, 'guest');
if (host?.room) startHost({ name: host.name, solo: host.solo, daily: host.daily, saved: host.room, code: host.room.code });
else if (guest?.code) startGuest(guest.code, guest.name);
else home();
