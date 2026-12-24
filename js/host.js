// 房主端控制器：收動作、抓資料、推進時間。不碰 DOM，方便測試。
import * as R from './room.js';
import { fameTierPoolSizes } from './core/game.js';

const HOST_ONLY = new Set(['setMode', 'setRules', 'addBot', 'removeBots', 'start', 'lobby']);
const GUESS_GRACE_MS = 20_000;

// services: { pickAnswerId, fetchVisualNovel, popularList, dailyAnswerId }
export function createController({ room, services, notify, sendError, botDelay = [15_000, 40_000], now = Date.now }) {
  const pending = new Set(); // 正在查資料的座位
  const botAt = {};
  let busy = false, queue = Promise.resolve(), botPool = null;

  const view = id => ({ ...R.viewFor(room, id, now()), busy, pending: pending.has(id), daily: room.daily ?? null });

  async function drawAnswer() {
    const exclude = room.recent;
    const keys = room.rules.comparisonKeys;
    for (let attempt = 0; attempt < 4; attempt++) {
      const id = room.daily
        ? await services.dailyAnswerId(room.daily)
        : await services.pickAnswerId(room.rules.pool, fameTierPoolSizes[room.rules.pool.fameTier], room.custom, exclude);
      const vn = await services.fetchVisualNovel(id);
      const known = keys.filter(k => vn[k] != null).length;
      // 資料太少的作品不好猜，換一部（每日一題與自選題庫照抽到的用）
      if (room.daily || room.custom.length || known >= Math.min(6, keys.length) || attempt === 3) return vn;
      exclude.unshift(id);
    }
  }

  async function withAnswer(seat, apply) {
    if (busy) return;
    busy = true;
    notify();
    try {
      apply(await drawAnswer());
    } catch (e) {
      sendError(seat, e.message);
      // 中場抓題失敗就再等一下重試
      if (room.phase === 'round_result') room.intermissionUntil = now() + 15_000;
    }
    busy = false;
    notify();
  }

  function submit(seat, vnId) {
    const round = room.round;
    if (room.phase !== 'active' || round?.games[seat]?.status !== 'active') return sendError(seat, '現在不能猜');
    if (pending.has(seat)) return sendError(seat, '上一個答案還在處理');
    if (!/^v\d+$/.test(vnId)) return;
    if (round.games[seat].guesses.some(g => g.visualNovelId === vnId)) return sendError(seat, '這部猜過了');
    pending.add(seat);
    const received = now();
    const loading = services.fetchVisualNovel(vnId);
    loading.catch(() => {});
    notify();
    // 依收到的順序判定，先送出的人先算
    queue = queue.then(async () => {
      try {
        const vn = await loading;
        if (room.round !== round) throw new Error('這一局已經結束');
        R.guess(room, seat, vn, received);
      } catch (e) {
        sendError(seat, e.message);
      }
      pending.delete(seat);
      notify();
    });
    return queue;
  }

  function dispatch(seat, action) {
    if (!R.findPlayer(room, seat) || typeof action?.type !== 'string') return;
    const isHost = seat === R.hostId(room);
    if (HOST_ONLY.has(action.type) && !isHost) return;
    try {
      switch (action.type) {
        case 'guess': return submit(seat, action.id);
        case 'start':
          if (busy) return;
          if (R.startProblem(room)) return sendError(seat, R.startProblem(room));
          return withAnswer(seat, vn => R.startMatch(room, vn, now()));
        case 'setMode': R.setMode(room, action.mode); break;
        case 'setRules': R.setRules(room, action.patch ?? {}); break;
        case 'setPool': R.setPool(room, action.patch ?? {}); break;
        case 'poolAdd': R.poolAdd(room, seat, action.item); break;
        case 'poolRemove': R.poolRemove(room, seat, action.id); break;
        case 'addBot': R.addBot(room); break;
        case 'removeBots':
          for (const p of room.players.filter(p => p.bot)) if (room.phase === 'lobby') R.leave(room, p.id, now());
          break;
        case 'ready': R.setReady(room, seat, action.ready); break;
        case 'giveUp': R.giveUp(room, seat, now()); break;
        case 'chat': R.chat(room, seat, action.text, now()); break;
        case 'leave': R.leave(room, seat, now()); break;
        case 'lobby': if (room.phase === 'finished') R.toLobby(room); break;
        default: return;
      }
    } catch (e) {
      return sendError(seat, e.message);
    }
    notify();
  }

  // 電腦玩家：隔一陣子亂猜一部熱門作品
  function playBots(t) {
    for (const bot of room.players.filter(p => p.bot)) {
      const game = room.round.games[bot.id];
      if (game?.status !== 'active' || pending.has(bot.id)) continue;
      const key = `${room.round.deadline}:${bot.id}`;
      botAt[key] ??= t + botDelay[0] + Math.random() * (botDelay[1] - botDelay[0]);
      if (t < botAt[key]) continue;
      delete botAt[key];
      botPool ??= services.popularList(1).then(r => r.items.map(x => x.id)).catch(() => { botPool = null; return []; });
      botPool.then(ids => {
        const left = ids.filter(id => !game.guesses.some(g => g.visualNovelId === id));
        if (left.length && room.round?.games[bot.id]?.status === 'active') submit(bot.id, left[Math.floor(Math.random() * left.length)]);
      });
    }
  }

  function tick() {
    const t = now();
    if (room.phase === 'active') {
      // 時限前送出、還在查資料的答案要算數
      if ((!pending.size || t > room.round.deadline + GUESS_GRACE_MS) && R.expire(room, t)) return notify();
      if (t < room.round.deadline) playBots(t);
    } else if (!busy && R.intermissionDue(room, t)) {
      withAnswer(R.hostId(room), vn => { if (room.phase === 'round_result') R.startRound(room, vn, now()); });
    }
  }

  return { dispatch, tick, view, settled: () => queue };
}
