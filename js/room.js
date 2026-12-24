// 房間狀態與賽制。完整狀態（含答案）只存在房主手機，其他人拿到的是 viewFor() 的結果。
// 賽制移植自原作 apps/server/src/rooms.ts；需要抓資料的部分由呼叫端提供。
import { defaultGameRules, comparisonKeys } from './core/domain.js';
import { createGameSessionForAnswer, submitGuess, visualNovelForRules, fameTierPoolSizes } from './core/game.js';

export const CAPACITY = { solo: 1, duel: 2, race: 8 };
export const INTERMISSION_MS = 60_000;
export const CUSTOM_MAX = 60;
export const CUSTOM_MIN = 3;
export const TIME_OPTIONS = [180, 300, 600];
export const BEST_OF = [1, 3, 5, 7];

const clone = value => structuredClone(value);

export function createRoom(code, mode = 'race') {
  const room = {
    code, phase: 'lobby', players: [], rules: { ...clone(defaultGameRules), mode, replayTiedRounds: mode === 'duel' },
    custom: [], round: null, scores: {}, roundsPlayed: 0, winnerId: null, matchWinnerId: null,
    intermissionUntil: null, chat: [], recent: [], seq: 0, seats: {},
  };
  return room;
}

export const findPlayer = (room, id) => room.players.find(p => p.id === id);
export const findByKey = (room, key) => room.players.find(p => p.key === key);
const cleanName = name => String(name ?? '').trim().slice(0, 12) || '無名';

function addPlayer(room, fields) {
  // 同一支手機斷線後再進來，沿用原本的編號（自己加的題庫仍能移除）
  const id = room.seats[fields.key] ?? `p${++room.seq}`;
  if (fields.key) room.seats[fields.key] = id;
  const player = { id, key: null, bot: false, online: true, ready: false, ...fields };
  room.players.push(player);
  room.scores[player.id] = 0;
  return player;
}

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
  return addPlayer(room, { key, name: cleanName(name) });
}

export function addBot(room) {
  if (room.phase !== 'lobby' || room.players.length >= CAPACITY[room.rules.mode]) return null;
  let n = 1;
  while (room.players.some(p => p.name === `電腦 ${n}`)) n++;
  return addPlayer(room, { name: `電腦 ${n}`, bot: true, ready: true });
}

function remove(room, id) {
  room.players = room.players.filter(p => p.id !== id);
  delete room.scores[id];
  if (room.round) delete room.round.games[id];
}

export const hostId = room => room.players[0]?.id;

// 主動離開。比賽中只剩一人時，該玩家直接獲勝（棄賽判定）
export function leave(room, id, now = Date.now()) {
  if (!findPlayer(room, id)) return;
  remove(room, id);
  if ((room.phase === 'active' || room.phase === 'round_result') && room.round && room.rules.mode !== 'solo') {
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
      room.intermissionUntil = null;
    } else if (room.phase === 'active') {
      settleIfAllDone(room, now);
    }
  }
}

export function setMode(room, mode) {
  if (room.phase !== 'lobby' || !CAPACITY[mode]) return;
  // 人數超過新模式上限時，先移除電腦玩家
  while (room.players.length > CAPACITY[mode]) {
    const bot = room.players.findLast(p => p.bot);
    if (!bot) throw new Error('目前人數超過這個模式的上限');
    remove(room, bot.id);
  }
  room.rules.mode = mode;
  room.rules.replayTiedRounds = mode === 'duel';
}

export function setRules(room, patch) {
  if (room.phase !== 'lobby') return;
  const r = room.rules;
  if (patch.comparisonKeys) {
    const keys = comparisonKeys.filter(k => patch.comparisonKeys.includes(k));
    if (keys.length < 3) throw new Error('比較項至少保留 3 個');
    r.comparisonKeys = keys;
  }
  if (TIME_OPTIONS.includes(patch.roundTimeSeconds)) r.roundTimeSeconds = patch.roundTimeSeconds;
  if (BEST_OF.includes(patch.bestOf)) r.bestOf = patch.bestOf;
  if (typeof patch.replayTiedRounds === 'boolean') r.replayTiedRounds = patch.replayTiedRounds;
}

const tagList = list => [...new Set((Array.isArray(list) ? list : []).filter(t => typeof t === 'string' && t.length <= 8))].slice(0, 20);

// 題庫條件：房內每個人都能改
export function setPool(room, patch) {
  if (room.phase !== 'lobby') return;
  const pool = room.rules.pool;
  if (Object.hasOwn(fameTierPoolSizes, patch.fameTier)) pool.fameTier = patch.fameTier;
  for (const key of ['allAgesOnly', 'includeOtome', 'includeChina', 'includeWest']) {
    if (typeof patch[key] === 'boolean') pool[key] = patch[key];
  }
  if (patch.tagMode === 'all' || patch.tagMode === 'any') pool.tagMode = patch.tagMode;
  if ([0, 1, 2].includes(patch.maxTagSpoilerLevel)) pool.maxTagSpoilerLevel = patch.maxTagSpoilerLevel;
  if (patch.includeTags) {
    pool.includeTags = tagList(patch.includeTags);
    pool.excludeTags = pool.excludeTags.filter(t => !pool.includeTags.includes(t));
  }
  if (patch.excludeTags) {
    pool.excludeTags = tagList(patch.excludeTags);
    pool.includeTags = pool.includeTags.filter(t => !pool.excludeTags.includes(t));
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

export function chat(room, id, text, now = Date.now()) {
  const me = findPlayer(room, id);
  const clean = String(text ?? '').trim().slice(0, 200);
  if (!me || !clean) return;
  const last = room.chat.findLast(m => m.id === id);
  if (last && now - last.at < 400) return;
  room.chat.push({ id, name: me.name, text: clean, at: now });
  room.chat = room.chat.slice(-50);
}

export function setReady(room, id, ready) {
  const me = findPlayer(room, id);
  if (me && (room.phase === 'lobby' || room.phase === 'round_result')) me.ready = !!ready;
}

// 開局前檢查；回傳原因字串，可以開始時回傳 null
export function startProblem(room) {
  if (room.phase !== 'lobby') return '已經開始了';
  const host = hostId(room);
  const here = room.players.filter(p => p.online || p.id === host);
  const mode = room.rules.mode;
  if (mode === 'duel' && here.length !== 2) return '1v1 需要剛好 2 人';
  if (mode === 'race' && here.length < 2) return '多人模式至少要 2 人';
  if (mode === 'solo' && here.length !== 1) return '單人模式只能 1 人';
  if (here.some(p => p.id !== host && !p.ready)) return '等所有人按「準備」';
  if (room.custom.length && room.custom.length < CUSTOM_MIN) return `自選題庫至少 ${CUSTOM_MIN} 部（或清空改用熱門範圍）`;
  return null;
}

export function startMatch(room, answer, now = Date.now()) {
  const problem = startProblem(room);
  if (problem) throw new Error(problem);
  // 開局時移除離線的人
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
  for (const p of room.players) {
    if (p.online) games[p.id] = { ...clone(base), id: `${base.id}:${p.id}`, guesses: [] };
    p.ready = p.bot;
  }
  const decided = Object.values(room.scores).reduce((a, b) => a + b, 0);
  room.round = {
    number: (room.rules.replayTiedRounds ? decided : room.roundsPlayed) + 1,
    answer: prepared, games, deadline: now + room.rules.roundTimeSeconds * 1000,
  };
  room.recent = [answer.id, ...room.recent].slice(0, 50);
  room.phase = 'active';
  room.winnerId = null;
  room.intermissionUntil = null;
}

function settle(room, now) {
  const winner = room.winnerId;
  room.roundsPlayed += 1;
  if (winner) room.scores[winner] = (room.scores[winner] ?? 0) + 1;
  const { mode, bestOf, replayTiedRounds } = room.rules;
  const matchWinner = mode !== 'solo' && winner && room.scores[winner] >= Math.ceil(bestOf / 2) ? winner : null;
  if (mode === 'solo' || matchWinner) {
    room.phase = 'finished';
    room.matchWinnerId = matchWinner;
    return;
  }
  if (!replayTiedRounds && room.roundsPlayed >= bestOf) {
    const [first, second] = Object.entries(room.scores).sort((a, b) => b[1] - a[1]);
    room.phase = 'finished';
    room.matchWinnerId = first && first[1] > (second?.[1] ?? -1) ? first[0] : null;
    return;
  }
  room.phase = 'round_result';
  room.intermissionUntil = now + INTERMISSION_MS;
  for (const p of room.players) p.ready = p.bot;
}

function settleIfAllDone(room, now) {
  if (Object.values(room.round.games).every(g => g.status !== 'active')) settle(room, now);
}

export function guess(room, id, visualNovel, now = Date.now()) {
  if (room.phase !== 'active') throw new Error('這一局已經結束');
  const game = room.round.games[id];
  if (!game) throw new Error('你不在這一局裡');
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
  if (outcome.game.status === 'won') {
    room.winnerId = id;
    for (const [other, g] of Object.entries(room.round.games)) {
      if (other !== id && g.status === 'active') room.round.games[other] = { ...g, status: 'lost' };
    }
    settle(room, now);
  } else settleIfAllDone(room, now);
}

export function giveUp(room, id, now = Date.now()) {
  const game = room.round?.games[id];
  if (room.phase !== 'active' || game?.status !== 'active') return;
  room.round.games[id] = { ...game, status: 'lost' };
  settleIfAllDone(room, now);
}

export function expire(room, now = Date.now()) {
  if (room.phase !== 'active' || now < room.round.deadline) return false;
  for (const [id, g] of Object.entries(room.round.games)) {
    if (g.status === 'active') room.round.games[id] = { ...g, status: 'expired' };
  }
  settle(room, now);
  return true;
}

// 中場休息結束：時間到，或在線的人都按了準備
export function intermissionDue(room, now = Date.now()) {
  if (room.phase !== 'round_result') return false;
  const online = room.players.filter(p => p.online);
  return now >= room.intermissionUntil || (online.length > 0 && online.every(p => p.ready));
}

export function toLobby(room) {
  Object.assign(room, { phase: 'lobby', round: null, winnerId: null, matchWinnerId: null, intermissionUntil: null, roundsPlayed: 0 });
  room.players = room.players.filter(p => p.online);
  room.scores = Object.fromEntries(room.players.map(p => [p.id, 0]));
  for (const p of room.players) p.ready = p.bot;
}

const ANSWER_FIELDS = ['id', 'title', 'displayTitle', 'originalTitle', 'cover', 'coverLarge', 'summary', 'summaryLang',
  ...comparisonKeys];

export function viewFor(room, id, now = Date.now()) {
  const reveal = room.phase === 'round_result' || room.phase === 'finished';
  const game = room.round?.games[id];
  return {
    code: room.code, phase: room.phase, you: id, hostId: hostId(room), rules: room.rules,
    players: room.players.map(p => ({
      id: p.id, name: p.name, bot: p.bot, online: p.online, ready: p.ready, wins: room.scores[p.id] ?? 0,
      // 對手只看得到用了幾次（星號），看不到猜了什麼
      status: room.round?.games[p.id]?.status ?? null,
      count: room.round?.games[p.id]?.guesses.length ?? 0,
    })),
    custom: room.custom.map(({ by, ...x }) => ({ ...x, mine: by === id })),
    round: room.round && {
      number: room.round.number,
      remainingMs: Math.max(0, room.round.deadline - now),
      answer: reveal ? Object.fromEntries(ANSWER_FIELDS.map(k => [k, room.round.answer[k] ?? null])) : null,
    },
    game: game ? { status: game.status, guesses: game.guesses } : null,
    winnerId: room.winnerId, matchWinnerId: room.matchWinnerId,
    problem: room.phase === 'lobby' ? startProblem(room) : null,
    intermissionMs: room.intermissionUntil ? Math.max(0, room.intermissionUntil - now) : 0,
    chat: room.chat,
  };
}
