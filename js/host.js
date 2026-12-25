// 房主端控制器：收動作、抓資料、計時。不碰 DOM，方便測試。
import * as R from './room.js';
import { fameTierPoolSizes } from './core/game.js';

const HOST_ONLY = new Set(['setRules', 'start', 'next', 'lobby', 'skipSetter', 'reveal']);
const GUESS_GRACE_MS = 20_000;
// 猜測的作品／角色資料由猜的人自己查（各自的 VNDB 額度）；等太久沒送來，房主才自己查
const DATA_WAIT_MS = 12_000;

// 內容來自別人的手機：編號要對、圖片只收 VNDB 的網址
const vndbImage = src => (typeof src === 'string' && src.startsWith('https://t.vndb.org/') ? src : null);
export function cleanData(data, id) {
  if (!data || typeof data !== 'object' || data.id !== id) return null;
  const cast = Array.isArray(data.cast) ? data.cast.slice(0, 8).map(c => ({ name: String(c?.name ?? '').slice(0, 80), image: vndbImage(c?.image) })).filter(c => c.image) : [];
  return { ...data, cover: vndbImage(data.cover), coverLarge: vndbImage(data.coverLarge), ...(data.cast ? { cast } : {}) };
}

// services: { pickAnswerId, fetchVisualNovel, pickCharacter, fetchCharacter }
export function createController({ room, services, notify, sendError, emote = () => {}, now = Date.now, dataWait = DATA_WAIT_MS }) {
  const emoted = new Map(); // 座位 -> 上次按表情的時間
  let drawing = false, retryAt = 0; // 計時挑戰：題目在背景先出好；失敗後過一會再試
  const awaiting = new Map(); // 座位 -> 等他把查到的資料送來
  const pending = new Set(); // 正在查資料的座位
  let busy = false, queue = Promise.resolve();

  const view = id => ({ ...R.viewFor(room, id, now()), busy, pending: pending.has(id) });

  const chars = () => room.rules.subject === 'char';

  // 猜角色：先抽一部作品，再從它的主要角色裡抽一個
  async function drawCharacter() {
    const size = fameTierPoolSizes[room.rules.pool.fameTier];
    const tried = [];
    for (let attempt = 0; attempt < 6; attempt++) {
      const work = await services.pickAnswerId(room.rules.pool, size, room.custom, tried);
      tried.unshift(work);
      const id = await services.pickCharacter(work, room.recent);
      if (id) return services.fetchCharacter(id);
    }
    throw new Error('抽不到合適的角色，換個出題範圍再試');
  }

  async function drawAnswer() {
    if (chars()) return drawCharacter();
    const exclude = room.recent;
    const keys = room.rules.comparisonKeys;
    for (let attempt = 0; ; attempt++) {
      const id = await services.pickAnswerId(room.rules.pool, fameTierPoolSizes[room.rules.pool.fameTier], room.custom, exclude);
      const vn = await services.fetchVisualNovel(id);
      // 資料太少的作品不好猜，換一部（指定作品照抽到的用）
      if (room.custom.length || attempt === 3 || keys.filter(k => vn[k] != null).length >= 6) return vn;
      exclude.unshift(id);
    }
  }

  async function withAnswer(seat, apply) {
    busy = true;
    notify();
    try {
      apply(await drawAnswer());
    } catch (e) {
      sendError(seat, e.message);
    }
    busy = false;
    notify();
  }

  // 計時挑戰的題目單：跑最快的人猜到哪，就再多準備一部
  async function refill() {
    if (drawing || now() < retryAt || !R.needAnswer(room)) return;
    drawing = true;
    try {
      R.addAnswer(room, await drawAnswer(), now());
      notify();
    } catch (e) {
      retryAt = now() + 10_000;
      sendError(R.hostId(room), e.message);
    }
    drawing = false;
  }

  // own：猜的人說他自己查。房主先記下收到的時間（超時照這個算），資料到了再判定
  function fromPlayer(seat, id, fetch) {
    return new Promise(resolve => {
      const done = data => {
        clearTimeout(timer);
        awaiting.delete(seat);
        resolve(cleanData(data, id) ?? fetch());
      };
      const timer = setTimeout(done, dataWait);
      awaiting.set(seat, { id, done });
    });
  }

  function submit(seat, vnId, own) {
    const round = room.round;
    const game = R.gameOf(room, seat);
    if (room.phase !== 'active' || game?.status !== 'active') return sendError(seat, '現在不能猜');
    if (pending.has(seat)) return sendError(seat, '上一個答案還在處理');
    if (!(chars() ? /^c\d+$/ : /^v\d+$/).test(vnId)) return;
    if (game.guesses.some(g => g.visualNovelId === vnId)) return sendError(seat, chars() ? '這個角色猜過了' : '這部猜過了');
    pending.add(seat);
    const received = now();
    const fetch = () => (chars() ? services.fetchCharacter(vnId) : services.fetchVisualNovel(vnId));
    const loading = own ? fromPlayer(seat, vnId, fetch) : fetch();
    loading.catch(() => {});
    notify();
    // 依收到的順序判定，先送出的人先算
    queue = queue.then(async () => {
      try {
        const vn = await loading;
        // 查資料的時候換題了（跳過、下一題）就不算
        if (room.round !== round || (room.rules.timed && R.gameOf(room, seat) !== game)) throw new Error('這一題已經結束');
        R.guess(room, seat, vn, received, now());
      } catch (e) {
        sendError(seat, e.message);
      }
      pending.delete(seat);
      notify();
      refill();
    });
    return queue;
  }

  // 出題人選好答案：房主查資料後開局
  async function setAnswer(seat, id) {
    if (busy || room.phase !== 'setting' || seat !== room.setter) return;
    if (!(chars() ? /^c\d+$/ : /^v\d+$/).test(id)) return;
    busy = true;
    notify();
    try {
      const answer = await (chars() ? services.fetchCharacter(id) : services.fetchVisualNovel(id));
      if (room.phase === 'setting' && room.setter === seat) R.startRound(room, answer, now());
    } catch (e) {
      sendError(seat, e.message);
    }
    busy = false;
    notify();
  }

  function dispatch(seat, action) {
    if (!R.findPlayer(room, seat) || typeof action?.type !== 'string') return;
    if (HOST_ONLY.has(action.type) && seat !== R.hostId(room)) return;
    switch (action.type) {
      case 'guess': return submit(seat, action.id, !!action.own);
      case 'guessData': {
        const waiting = awaiting.get(seat);
        if (waiting && waiting.id === action.id) waiting.done(action.data);
        return;
      }
      case 'start': {
        if (busy) return;
        const problem = R.startProblem(room);
        if (problem) return sendError(seat, problem);
        if (room.rules.setter === 'turns') { R.startMatch(room, null, now()); break; }
        return withAnswer(seat, vn => R.startMatch(room, vn, now()));
      }
      case 'next':
        if (busy || room.phase !== 'round_result') return;
        if (room.rules.setter === 'turns') { R.beginSetting(room); break; }
        return withAnswer(seat, vn => { if (room.phase === 'round_result') R.startRound(room, vn, now()); });
      case 'setAnswer': return setAnswer(seat, action.id);
      case 'emote':
        // 不改房間狀態，只轉給大家；同一人 1.5 秒內只算一次
        if (!Number.isInteger(action.id) || action.id < 1 || action.id > 20 || now() - (emoted.get(seat) ?? -Infinity) < 1500) return;
        emoted.set(seat, now());
        return emote(seat, action.id);
      case 'reveal': R.reveal(room); break;
      case 'skipSetter':
        if (busy || room.phase !== 'setting') return;
        R.beginSetting(room);
        break;
      case 'setRules': R.setRules(room, action.patch ?? {}); break;
      case 'setPool': R.setPool(room, action.patch ?? {}); break;
      case 'poolAdd': R.poolAdd(room, seat, action.item); break;
      case 'poolRemove': R.poolRemove(room, seat, action.id); break;
      case 'leave': R.leave(room, seat); break;
      case 'lookup':
        if (pending.has(seat)) return sendError(seat, '上一個答案還在處理');
        try { R.lookup(room, seat, action.label, now()); } catch (e) { sendError(seat, e.message); }
        break;
      case 'surrender': R.surrender(room, seat, now()); refill(); break;
      case 'lobby': if (!busy && (room.phase === 'finished' || room.phase === 'round_result')) R.toLobby(room); break;
      default: return;
    }
    notify();
  }

  // 時限前送出、還在查資料的答案要算數
  function tick() {
    const t = now();
    if (R.endTimed(room, t)) return notify();
    if (room.rules.timed) return refill();
    if (room.phase !== 'active') return;
    const waiting = new Set([...pending].filter(seat => t <= (room.round.games[seat]?.deadline ?? 0) + GUESS_GRACE_MS));
    const expired = R.expire(room, t, waiting);
    if (R.settleAbsent(room, t, waiting) || expired) notify();
  }

  return { dispatch, tick, view, settled: () => queue };
}
