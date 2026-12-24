// 房主端控制器：收動作、抓資料、計時。不碰 DOM，方便測試。
import * as R from './room.js';
import { fameTierPoolSizes } from './core/game.js';

const HOST_ONLY = new Set(['setRules', 'start', 'next', 'lobby']);
const GUESS_GRACE_MS = 20_000;

// services: { pickAnswerId, fetchVisualNovel, pickCharacter, fetchCharacter }
export function createController({ room, services, notify, sendError, now = Date.now }) {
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

  function submit(seat, vnId) {
    const round = room.round;
    if (room.phase !== 'active' || round?.games[seat]?.status !== 'active') return sendError(seat, '現在不能猜');
    if (pending.has(seat)) return sendError(seat, '上一個答案還在處理');
    if (!(chars() ? /^c\d+$/ : /^v\d+$/).test(vnId)) return;
    if (round.games[seat].guesses.some(g => g.visualNovelId === vnId)) return sendError(seat, chars() ? '這個角色猜過了' : '這部猜過了');
    pending.add(seat);
    const received = now();
    const loading = chars() ? services.fetchCharacter(vnId) : services.fetchVisualNovel(vnId);
    loading.catch(() => {});
    notify();
    // 依收到的順序判定，先送出的人先算
    queue = queue.then(async () => {
      try {
        const vn = await loading;
        if (room.round !== round) throw new Error('這一題已經結束');
        R.guess(room, seat, vn, received, now());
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
    if (HOST_ONLY.has(action.type) && seat !== R.hostId(room)) return;
    switch (action.type) {
      case 'guess': return submit(seat, action.id);
      case 'start': {
        if (busy) return;
        const problem = R.startProblem(room);
        if (problem) return sendError(seat, problem);
        return withAnswer(seat, vn => R.startMatch(room, vn, now()));
      }
      case 'next':
        if (busy || room.phase !== 'round_result') return;
        return withAnswer(seat, vn => { if (room.phase === 'round_result') R.startRound(room, vn, now()); });
      case 'setRules': R.setRules(room, action.patch ?? {}); break;
      case 'setPool': R.setPool(room, action.patch ?? {}); break;
      case 'poolAdd': R.poolAdd(room, seat, action.item); break;
      case 'poolRemove': R.poolRemove(room, seat, action.id); break;
      case 'leave': R.leave(room, seat); break;
      case 'lobby': if (!busy && (room.phase === 'finished' || room.phase === 'round_result')) R.toLobby(room); break;
      default: return;
    }
    notify();
  }

  // 時限前送出、還在查資料的答案要算數
  function tick() {
    const t = now();
    if (room.phase !== 'active') return;
    const waiting = new Set([...pending].filter(seat => t <= (room.round.games[seat]?.deadline ?? 0) + GUESS_GRACE_MS));
    if (R.expire(room, t, waiting)) notify();
  }

  return { dispatch, tick, view, settled: () => queue };
}
