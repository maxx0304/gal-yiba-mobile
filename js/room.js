// 房間狀態與賽制。完整狀態（含答案）只存在房主手機，其他人拿到的是 viewFor() 的結果。
// 場景是面對面聚會：2–10 人同題搶答，房主按開始與下一題；也可以一個人練習。
// 猜測判定沿用原作（js/core/）。
import { defaultGameRules, comparisonKeys } from './core/domain.js';
import { createGameSessionForAnswer, submitGuess, visualNovelForRules, fameTierPoolSizes } from './core/game.js';

export const CAPACITY = { solo: 1, race: 10 };
export const CUSTOM_MAX = 60;
export const CUSTOM_MIN = 3;
export const TIME_OPTIONS = [180, 300, 600];
export const BEST_OF = [1, 3, 5];

const clone = value => structuredClone(value);

export function createRoom(code, mode = 'race') {
  return {
    code, phase: 'lobby', players: [], rules: { ...clone(defaultGameRules), mode },
    custom: [], round: null, scores: {}, roundsPlayed: 0, winnerId: null, matchWinnerId: null,
    recent: [], seq: 0, seats: {},
  };
}

export const findPlayer = (room, id) => room.players.find(p => p.id === id);
export const findByKey = (room, key) => room.players.find(p => p.key === key);
export const hostId = room => room.players[0]?.id;
const cleanName = name => String(name ?? '').trim().slice(0, 12) || '無名';

// key 是該手機的私密識別碼，只有房主知道；別人看到的是 p1、p2…
export function join(room, key, name) {
  const old = findByKey(room, key);
  if (old) {
    old.online = true;
    if (room.phase === 'lobby') old.name = cleanName(name);
    return old;
  }
  if (room.phase !== 'lobby') throw new Error('這個房間已經開始了');
  if (room.players.length >= CAPACITY[room.rules.mode]) throw new Error('房間已滿');
  // 同一支手機斷線後再進來，沿用原本的編號（自己加的作品仍能移除）
  const id = room.seats[key] ?? `p${++room.seq}`;
  room.seats[key] = id;
  const player = { id, key, online: true, name: cleanName(name) };
  room.players.push(player);
  room.scores[id] = 0;
  return player;
}

function remove(room, id) {
  room.players = room.players.filter(p => p.id !== id);
  delete room.scores[id];
  if (room.round) delete room.round.games[id];
}

// 主動離開。比賽中只剩一人時，該玩家直接獲勝（棄賽判定）
export function leave(room, id) {
  if (!findPlayer(room, id)) return;
  remove(room, id);
  if ((room.phase === 'active' || room.phase === 'round_result') && room.rules.mode !== 'solo') {
    const left = Object.keys(room.round.games);
    if (left.length === 1) {
      const winner = left[0];
      if (room.phase === 'active') {
        room.round.games[winner] = { ...room.round.games[winner], status: 'won' };
        room.winnerId = winner;
        room.scores[winner] += 1;
        room.roundsPlayed += 1;
      }
      room.phase = 'finished';
      room.matchWinnerId = winner;
    } else if (room.phase === 'active') settleIfAllDone(room);
  }
}

export function setRules(room, patch) {
  if (room.phase !== 'lobby') return;
  if (TIME_OPTIONS.includes(patch.roundTimeSeconds)) room.rules.roundTimeSeconds = patch.roundTimeSeconds;
  if (BEST_OF.includes(patch.bestOf)) room.rules.bestOf = patch.bestOf;
}

// 出題範圍：房內每個人都能改
export function setPool(room, patch) {
  if (room.phase !== 'lobby') return;
  const pool = room.rules.pool;
  if (Object.hasOwn(fameTierPoolSizes, patch.fameTier)) pool.fameTier = patch.fameTier;
  for (const key of ['allAgesOnly', 'includeOtome', 'includeChina', 'includeWest']) {
    if (typeof patch[key] === 'boolean') pool[key] = patch[key];
  }
}

// 內容來自別人的手機，只收格式正確的欄位
export function poolAdd(room, id, item) {
  const me = findPlayer(room, id);
  if (room.phase !== 'lobby' || !me || !/^v\d+$/.test(item?.id)) return;
  if (room.custom.length >= CUSTOM_MAX || room.custom.some(x => x.id === item.id)) return;
  const image = typeof item.image === 'string' && item.image.startsWith('https://t.vndb.org/') ? item.image : null;
  const text = s => String(s ?? '').slice(0, 80);
  room.custom.push({ id: item.id, title: text(item.title), sub: text(item.sub), image, by: id, byName: me.name });
}
export function poolRemove(room, id, vnId) {
  if (room.phase !== 'lobby') return;
  room.custom = room.custom.filter(x => x.id !== vnId || !(id === hostId(room) || x.by === id));
}

// 開局前檢查；回傳原因字串，可以開始時回傳 null
export function startProblem(room) {
  if (room.phase !== 'lobby') return '已經開始了';
  const here = room.players.filter(p => p.online || p.id === hostId(room));
  if (room.rules.mode === 'race' && here.length < 2) return '等朋友加入（至少 2 人）';
  if (room.custom.length && room.custom.length < CUSTOM_MIN) return `指定作品至少 ${CUSTOM_MIN} 部（或清空）`;
  return null;
}

export function startMatch(room, answer, now = Date.now()) {
  const problem = startProblem(room);
  if (problem) throw new Error(problem);
  for (const p of [...room.players]) if (!p.online && p.id !== hostId(room)) remove(room, p.id);
  for (const id of Object.keys(room.scores)) room.scores[id] = 0;
  room.roundsPlayed = 0;
  room.matchWinnerId = null;
  startRound(room, answer, now);
}

export function startRound(room, answer, now = Date.now()) {
  const prepared = visualNovelForRules(answer, room.rules);
  const base = createGameSessionForAnswer(prepared, room.rules, { now: new Date(now) });
  const games = {};
  for (const p of room.players) if (p.online) games[p.id] = { ...clone(base), id: `${base.id}:${p.id}`, guesses: [] };
  room.round = { number: room.roundsPlayed + 1, answer: prepared, games, deadline: now + room.rules.roundTimeSeconds * 1000 };
  room.recent = [answer.id, ...room.recent].slice(0, 50);
  room.phase = 'active';
  room.winnerId = null;
  room.solved = false; // 有人真的猜中（棄賽獲勝不算）
}

// 題數打完或有人過半就結束，否則等房主按下一題
function settle(room) {
  const winner = room.winnerId;
  room.roundsPlayed += 1;
  if (winner) room.scores[winner] = (room.scores[winner] ?? 0) + 1;
  const { mode, bestOf } = room.rules;
  const clinched = winner && room.scores[winner] >= Math.ceil(bestOf / 2);
  if (mode !== 'solo' && !clinched && room.roundsPlayed < bestOf) {
    room.phase = 'round_result';
    return;
  }
  room.phase = 'finished';
  const [first, second] = Object.entries(room.scores).sort((a, b) => b[1] - a[1]);
  room.matchWinnerId = mode !== 'solo' && first && first[1] > (second?.[1] ?? 0) ? first[0] : null;
}

function settleIfAllDone(room) {
  if (Object.values(room.round.games).every(g => g.status !== 'active')) settle(room);
}

export function guess(room, id, visualNovel, now = Date.now()) {
  if (room.phase !== 'active') throw new Error('這一題已經結束');
  const game = room.round.games[id];
  if (!game) throw new Error('你不在這一題裡');
  const outcome = submitGuess(game, visualNovel, new Date(now));
  room.round.games[id] = outcome.game;
  if (!outcome.ok) {
    if (outcome.error === 'DUPLICATE_GUESS') throw new Error('這部猜過了');
    if (outcome.error !== 'GAME_EXPIRED') throw new Error('你的回合已經結束');
    return expire(room, now);
  }
  const record = outcome.game.guesses.at(-1);
  record.displayTitle = visualNovel.displayTitle ?? record.displayTitle;
  record.cover = visualNovel.cover ?? null;
  record.cast = visualNovel.cast ?? [];
  if (outcome.game.status === 'won') {
    room.winnerId = id;
    room.solved = true;
    for (const [other, g] of Object.entries(room.round.games)) {
      if (other !== id && g.status === 'active') room.round.games[other] = { ...g, status: 'lost' };
    }
    settle(room);
  } else settleIfAllDone(room);
}

export function expire(room, now = Date.now()) {
  if (room.phase !== 'active' || now < room.round.deadline) return false;
  for (const [id, g] of Object.entries(room.round.games)) {
    if (g.status === 'active') room.round.games[id] = { ...g, status: 'expired' };
  }
  settle(room);
  return true;
}

export function toLobby(room) {
  Object.assign(room, { phase: 'lobby', round: null, winnerId: null, matchWinnerId: null, roundsPlayed: 0 });
  room.players = room.players.filter(p => p.online);
  room.scores = Object.fromEntries(room.players.map(p => [p.id, 0]));
}

const ANSWER_FIELDS = ['id', 'title', 'displayTitle', 'originalTitle', 'cover', 'coverLarge', 'summary', 'summaryLang', 'cast',
  ...comparisonKeys];

export function viewFor(room, id, now = Date.now()) {
  const reveal = room.phase === 'round_result' || room.phase === 'finished';
  const game = room.round?.games[id];
  return {
    code: room.code, phase: room.phase, you: id, hostId: hostId(room), rules: room.rules,
    players: room.players.map(p => {
      const theirs = room.round?.games[p.id];
      return {
        id: p.id, name: p.name, online: p.online, wins: room.scores[p.id] ?? 0,
        // 別人只看得到用了幾次、最多中幾項，看不到猜了什麼
        status: theirs?.status ?? null,
        count: theirs?.guesses.length ?? 0,
        best: theirs?.guesses.length ? Math.max(...theirs.guesses.map(g => g.comparison.filter(c => c.status === 'exact').length)) : null,
      };
    }),
    custom: room.custom.map(({ by, ...x }) => ({ ...x, mine: by === id })),
    round: room.round && {
      number: room.round.number,
      remainingMs: Math.max(0, room.round.deadline - now),
      answer: reveal ? Object.fromEntries(ANSWER_FIELDS.map(k => [k, room.round.answer[k] ?? null])) : null,
    },
    game: game ? { status: game.status, guesses: game.guesses } : null,
    winnerId: room.winnerId, matchWinnerId: room.matchWinnerId, solved: !!room.solved,
    problem: room.phase === 'lobby' ? startProblem(room) : null,
  };
}
