// 房間狀態與賽制。完整狀態（含答案）只存在房主手機，其他人拿到的是 viewFor() 的結果。
// 場景是面對面聚會：2–20 人同題搶答，房主按開始與下一題；也可以一個人練習。
// 猜測判定沿用原作（js/core/）。
import { defaultGameRules, comparisonKeys } from './core/domain.js';
import { roundScores, END_BASE, setterScore } from './scoring.js';
import { createGameSessionForAnswer, submitGuess, visualNovelForRules, fameTierPoolSizes } from './core/game.js';
import { defaultComparisonKeys } from './core/domain.js';
import { CHAR_KEYS, characterGuess, compareList } from './character.js';

export const CAPACITY = { solo: 1, race: 20 };
export const CUSTOM_MAX = 60;
export const CUSTOM_MIN = 3;
export const DEVELOPERS_MAX = 5;
// 每次作答的時間（秒）。時間到扣一次機會，重新倒數
export const TIME_OPTIONS = [30, 60, 90, 120];
const DEFAULT_TIME = 60;
export const TARGET_MIN = 5;
export const TARGET_MAX = 100;
export const TARGET_STEP = 5;
// 有人猜中之後：continue＝其他人繼續猜（猜中的都得分），end＝這一題直接結束
export const AFTER_HIT = ['continue', 'end'];
// 猜作品或猜角色
export const SUBJECTS = ['work', 'char'];
// 不比人氣票數（看評分就夠了）；票數仍用來排難度
// 原作預設不比劇本家、繪師；這裡加上，排在開發商後面
export const WORK_KEYS = defaultComparisonKeys.filter(k => !k.endsWith('VoteCount'))
  .flatMap(k => (k === 'developer' ? [k, 'scenarioWriter', 'artist'] : [k]));

const clone = value => structuredClone(value);

export function createRoom(code, mode = 'race') {
  return {
    code, phase: 'lobby', players: [], rules: { ...clone(defaultGameRules), comparisonKeys: [...WORK_KEYS], mode, roundTimeSeconds: DEFAULT_TIME, subject: 'work', lookup: true, afterHit: 'continue', targetScore: 20 },
    custom: [], round: null, scores: {}, history: [], roundsPlayed: 0, winnerId: null, matchWinnerIds: [],
    recent: [], seq: 0, seats: {},
  };
}

export const findPlayer = (room, id) => room.players.find(p => p.id === id);
export const findByKey = (room, key) => room.players.find(p => p.key === key);
export const hostId = room => room.players[0]?.id;
const cleanName = name => String(name ?? '').trim().slice(0, 12) || '無名';

// key 是該手機的私密識別碼，只有房主知道；別人看到的是 p1、p2…
// 頭像只收 VNDB 的圖
const cleanAvatar = src => (typeof src === 'string' && src.startsWith('https://t.vndb.org/') ? src : null);

export function join(room, key, name, avatar) {
  const old = findByKey(room, key);
  if (old) {
    // 同一支手機就是同一個人：換暱稱也沿用座位和分數
    old.online = true;
    old.name = cleanName(name);
    if (cleanAvatar(avatar)) old.avatar = avatar;
    return old;
  }
  if (room.phase !== 'lobby') {
    // 換了瀏覽器或清掉資料的人：暱稱和某個斷線中的座位一樣，就接回那個座位
    const gone = room.players.find(p => !p.online && p.name === cleanName(name));
    if (gone) {
      delete room.seats[gone.key];
      Object.assign(gone, { key, online: true, avatar: cleanAvatar(avatar) ?? gone.avatar ?? null });
      room.seats[key] = gone.id;
      return gone;
    }
    // 其他人是中途加入：進行中的這一題先觀看，下一題開始一起猜
  }
  if (room.players.length >= CAPACITY[room.rules.mode]) throw new Error('房間已滿');
  // 同一支手機斷線後再進來，沿用原本的編號（自己加的作品仍能移除）
  const id = room.seats[key] ?? `p${++room.seq}`;
  room.seats[key] = id;
  const player = { id, key, online: true, name: cleanName(name), avatar: cleanAvatar(avatar) };
  room.players.push(player);
  room.scores[id] = room.gone?.[id] ?? 0;   // 離開又回來，分數接著算
  if (room.rules.timed && room.phase === 'active') enroll(room, player, Date.now());
  return player;
}

function remove(room, id) {
  room.players = room.players.filter(p => p.id !== id);
  (room.gone ??= {})[id] = room.scores[id] ?? 0;
  delete room.scores[id];
  if (room.round) {
    delete room.round.games[id];
    room.round.solvers = room.round.solvers.filter(x => x !== id);
    if (room.winnerId === id) room.winnerId = room.round.solvers[0] ?? null;
  }
}

// 主動離開。比賽中只剩一人時，該玩家直接獲勝（棄賽判定）
export function leave(room, id) {
  if (!findPlayer(room, id)) return;
  remove(room, id);
  if (room.phase === 'setting') {
    if (room.players.length < 2) return toLobby(room);
    if (room.setter === id) beginSetting(room);
    return;
  }
  // 房裡還有別人（含中途加入、還沒下場的）就不算棄賽
  if (room.round && room.players.length > 1) {
    if (room.phase === 'active') settleIfAllDone(room);
    return;
  }
  if ((room.phase === 'active' || room.phase === 'round_result') && room.rules.mode !== 'solo') {
    const left = Object.keys(room.round.games);
    if (left.length === 1) {
      const winner = left[0];
      if (room.phase === 'active' && room.round.games[winner].status === 'active') {
        room.round.games[winner] = { ...room.round.games[winner], status: 'won' };
        room.winnerId = winner;
        score(room, { [winner]: { points: END_BASE, base: END_BASE, big: 0, quick: 0, series: 0 } });
      }
      room.phase = 'finished';
      room.matchWinnerIds = [winner];
    } else if (room.phase === 'active') settleIfAllDone(room);
  }
}

export function setRules(room, patch) {
  if (room.phase !== 'lobby') return;
  if (TIME_OPTIONS.includes(patch.roundTimeSeconds)) room.rules.roundTimeSeconds = patch.roundTimeSeconds;
  if (Number.isInteger(patch.targetScore) && patch.targetScore >= TARGET_MIN && patch.targetScore <= TARGET_MAX) room.rules.targetScore = patch.targetScore;
  if (['system', 'turns'].includes(patch.setter) && room.rules.mode !== 'solo') room.rules.setter = patch.setter;
  if (typeof patch.speed === 'boolean') room.rules.speed = patch.speed;
  if (typeof patch.timed === 'boolean') room.rules.timed = patch.timed;
  // 計時挑戰沿用競速規則，題目由系統接著出
  if (room.rules.timed) Object.assign(room.rules, { speed: true, setter: 'system' });
  if (typeof patch.lookup === 'boolean') room.rules.lookup = patch.lookup;
  if (AFTER_HIT.includes(patch.afterHit)) room.rules.afterHit = patch.afterHit;
  if (SUBJECTS.includes(patch.subject)) {
    room.rules.subject = patch.subject;
    room.rules.comparisonKeys = [...(patch.subject === 'char' ? CHAR_KEYS : WORK_KEYS)];
  }
}

// 出題範圍：房內每個人都能改
export function setPool(room, patch) {
  if (room.phase !== 'lobby') return;
  const pool = room.rules.pool;
  if (Object.hasOwn(fameTierPoolSizes, patch.fameTier)) pool.fameTier = patch.fameTier;
  if (Array.isArray(patch.developers)) {
    pool.developers = patch.developers.filter(d => /^p\d+$/.test(d?.id)).slice(0, DEVELOPERS_MAX)
      .map(d => ({ id: d.id, name: String(d.name ?? '').slice(0, 40) }));
  }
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
  if (room.rules.setter !== 'turns' && room.custom.length && room.custom.length < CUSTOM_MIN) return `指定作品至少 ${CUSTOM_MIN} 部（或清空）`;
  return null;
}

export function startMatch(room, answer, now = Date.now()) {
  const problem = startProblem(room);
  if (problem) throw new Error(problem);
  for (const p of [...room.players]) if (!p.online && p.id !== hostId(room)) remove(room, p.id);
  resetScores(room);
  room.lastSetter = null;
  room.log = [];
  room.endsAt = room.rules.timed ? now + TIMED_MS : null;
  // 大家輪流出題時，先等第一位出題人選答案
  if (room.rules.setter === 'turns') beginSetting(room);
  else startRound(room, answer, now);
}

const seatNo = id => Number(String(id ?? '').slice(1));
// 照座位順序輪：上一位出題人之後、在線上的第一個人
export function nextSetter(room) {
  const here = room.players.filter(p => p.online || p.id === hostId(room)).sort((a, b) => seatNo(a.id) - seatNo(b.id));
  return here.find(p => seatNo(p.id) > seatNo(room.lastSetter)) ?? here[0];
}
export function beginSetting(room) {
  const next = nextSetter(room);
  Object.assign(room, { phase: 'setting', setter: next.id, lastSetter: next.id, round: null, winnerId: null });
}

// 競速模式：次數不限、沒有每次作答的時限，第一個答對的人贏得這一題
const NO_LIMIT = 999;
export const TIMED_MS = 600_000;   // 計時挑戰 10 分鐘
export const SPEED_WIN = 5;
const maxOf = room => (room.rules.speed ? NO_LIMIT : room.rules.maxGuesses);

const prepare = (room, answer) => (room.rules.subject === 'char' ? clone(answer) : withAllTags(visualNovelForRules(answer, room.rules), answer));
const newGame = (room, prepared, now) => (room.rules.subject === 'char' ? { id: `char-${now}`, status: 'active', guesses: [] }
  : createGameSessionForAnswer(prepared, { ...room.rules, maxGuesses: maxOf(room) }, { now: new Date(now) }));

export function startRound(room, answer, now = Date.now()) {
  const prepared = prepare(room, answer);
  if (room.rules.timed) return startTimed(room, prepared, now);
  const base = newGame(room, prepared, now);
  // 時限是每個人各自、每次作答重算（game.deadline）；原作的整局時限不用，設成很久以後
  const games = {};
  const setter = room.rules.setter === 'turns' ? room.setter : null;
  for (const p of room.players) {
    if (p.online && p.id !== setter) games[p.id] = { ...clone(base), id: `${base.id}:${p.id}`, guesses: [], deadline: now + limit(room), deadlineAt: new Date(now + 1e11).toISOString() };
  }
  if (setter && !Object.keys(games).length) throw new Error('其他人都離線了');
  room.round = { number: room.roundsPlayed + 1, answer: prepared, games, solvers: [], setter, startedAt: now };
  room.recent = [answer.id, ...room.recent].slice(0, 50);
  room.phase = 'active';
  room.winnerId = null;
}

// 原作只取三個標籤；這裡改用 styles.js 整理出的完整清單，全部列出、逐一判定
const withAllTags = (prepared, vn) => (vn.allTags ? { ...prepared, tags: vn.allTags } : prepared);
// 原作是年份 5 年、評分 1 分內算接近；熱門作品一半以上都落在裡面，看不出東西，所以收緊
const NEAR = { releaseYear: 2, vndbRating: 0.3, bangumiRating: 0.3 };
export const tighten = (r, answer) => (NEAR[r.key] && r.status !== 'unknown' && r.status !== 'exact'
  ? { ...r, status: Math.abs(r.guessValue - answer[r.key]) <= NEAR[r.key] + 1e-9 ? 'partial' : 'miss' } : r);
const tagResult = (guess, answer) => (guess?.length && answer ? compareList('tags', guess, answer) : { key: 'tags', status: 'unknown', guessValue: null });

function submitCharacter(room, game, character, answer) {
  if (game.status !== 'active') return { ok: false, error: 'GAME_FINISHED', game };
  if (game.guesses.some(g => g.visualNovelId === character.id)) return { ok: false, error: 'DUPLICATE_GUESS', game };
  const record = characterGuess(character, answer, game.guesses.length + 1, room.rules.comparisonKeys);
  const guesses = [...game.guesses, record];
  const status = record.titleStatus === 'exact' ? 'won' : guesses.length >= maxOf(room) ? 'lost' : 'active';
  return { ok: true, game: { ...game, guesses, status } };
}

function resetScores(room) {
  room.scores = Object.fromEntries(room.players.map(p => [p.id, 0]));
  room.history = [];
  room.gone = {};
  room.roundsPlayed = 0;
  room.matchWinnerIds = [];
}

// 記一題的得分（算法見 scoring.js）
function score(room, gains) {
  room.roundsPlayed += 1;
  for (const [id, g] of Object.entries(gains)) room.scores[id] = (room.scores[id] ?? 0) + g.points;
  room.history.push({ number: room.round.number, gains });
}

// 有人到目標分數就結束（同一題多人到達時，分數高者勝，同分並列），否則等房主按下一題
function settle(room) {
  const { afterHit, maxGuesses } = room.rules;
  const { games, solvers, setter } = room.round;
  // 競速只看誰最快：第一個答對的人得分
  const gains = room.rules.speed
    ? Object.fromEntries(solvers.slice(0, 1).map(id => [id, { points: SPEED_WIN, base: SPEED_WIN, big: 0, quick: 0, series: 0 }]))
    : roundScores({ games, solvers, afterHit, maxGuesses });
  if (!room.rules.speed && setter && findPlayer(room, setter)) gains[setter] = setterScore({ games, solvers, gains, maxGuesses });
  score(room, gains);
  if (room.rules.mode === 'solo') {
    room.phase = 'finished';
    return;
  }
  const top = Math.max(0, ...Object.values(room.scores));
  if (top < room.rules.targetScore) {
    room.phase = 'round_result';
    return;
  }
  room.phase = 'finished';
  room.matchWinnerIds = Object.keys(room.scores).filter(id => room.scores[id] === top);
}

// ── 計時挑戰：大家拿同一份題目單，各自往下猜 ──
function startTimed(room, first, now) {
  room.series = [first];
  room.progress = {};
  room.recent = [first.id, ...room.recent].slice(0, 50);
  room.round = { number: 1, answer: first, games: {}, solvers: [], setter: null, startedAt: now };
  room.phase = 'active';
  room.winnerId = null;
  for (const p of room.players) if (p.online) enroll(room, p, now);
}
function enroll(room, player, now) {
  room.progress[player.id] ??= { name: player.name, avatar: player.avatar ?? null, index: 0, game: newGame(room, room.series[0], now), startedAt: now, done: [] };
}
// 換到下一部。ms 是猜中花的時間，跳過的是 null
function advance(room, id, ms, now) {
  const p = room.progress[id];
  p.done.push({ index: p.index, ms, guesses: p.game.guesses });
  if (ms != null) room.scores[id] = (room.scores[id] ?? 0) + 1;
  p.index += 1;
  p.game = room.series[p.index] ? newGame(room, room.series[p.index], now) : null;   // 題目還沒出好就先等
  p.startedAt = now;
}
// 題目單永遠比跑最快的人多一部，猜對就能立刻接著猜
export const needAnswer = room => !!room.rules.timed && room.phase === 'active'
  && Math.max(0, ...Object.values(room.progress).map(p => p.index)) + 1 >= room.series.length;
export function addAnswer(room, answer, now = Date.now()) {
  if (room.phase !== 'active' || !room.rules.timed) return;
  room.series.push(prepare(room, answer));
  room.recent = [answer.id, ...room.recent].slice(0, 50);
  for (const p of Object.values(room.progress)) {
    if (!p.game && room.series[p.index]) Object.assign(p, { game: newGame(room, room.series[p.index], now), startedAt: now });
  }
}

// 結算：每一部的答案，和每個人是怎麼猜的
const DIRS = { releaseYear: '年份', vndbRating: '評分', debutYear: '初登場', topRating: '作品評分' };
const trail = guesses => guesses.map(x => ({
  title: x.displayTitle, status: x.titleStatus,
  hit: x.comparison.filter(c => c.status === 'exact').length,
  dirs: x.comparison.filter(c => DIRS[c.key] && c.direction).map(c => `${DIRS[c.key]}${c.direction === 'higher' ? '↑' : '↓'}`),
}));
function timedLog(room) {
  const entries = Object.values(room.progress);
  const reached = Math.max(0, ...entries.map(p => (p.game?.guesses.length ? p.index + 1 : p.index)), 1);
  return room.series.slice(0, reached).map((answer, i) => ({
    number: i + 1,
    answer: { title: answer.displayTitle ?? answer.title, cover: answer.cover ?? null },
    trails: entries.map(p => {
      const done = p.done.find(d => d.index === i);
      const guesses = done?.guesses ?? (p.index === i ? p.game?.guesses : null);
      return guesses && (done || guesses.length) ? { name: p.name, avatar: p.avatar, ms: done?.ms ?? null, guesses: trail(guesses) } : null;
    }).filter(Boolean),
  }));
}

// 十分鐘到：猜對最多部的人獲勝
export function endTimed(room, now = Date.now()) {
  if (!room.rules.timed || room.phase !== 'active' || now < room.endsAt) return false;
  room.log = timedLog(room);
  room.phase = 'finished';
  const top = Math.max(0, ...Object.values(room.scores));
  room.matchWinnerIds = top ? Object.keys(room.scores).filter(id => room.scores[id] === top) : [];
  return true;
}

function settleIfAllDone(room) {
  if (room.rules.timed) return;
  if (Object.values(room.round.games).every(g => g.status !== 'active')) settle(room);
}

const limit = room => room.rules.roundTimeSeconds * 1000;

// 超時的次數記成一筆空的猜測：佔一次機會，沒有任何線索
function timeOut(room, id, now) {
  let game = room.round.games[id];
  let changed = false;
  if (room.rules.speed) return false;
  while (game.status === 'active' && now >= game.deadline) {
    const number = game.guesses.length + 1;
    const guesses = [...game.guesses, { guessNumber: number, visualNovelId: `timeout-${number}`, timeout: true, displayTitle: '超時', titleStatus: 'miss', comparison: [], cover: null, cast: [] }];
    game = { ...game, guesses, status: guesses.length >= maxOf(room) ? 'lost' : 'active', deadline: game.deadline + limit(room) };
    changed = true;
  }
  room.round.games[id] = game;
  return changed;
}

// 某個座位現在正在猜的那一局（計時挑戰每個人各自一局）
export const gameOf = (room, id) => (room.rules.timed ? room.progress?.[id]?.game : room.round?.games[id]) ?? null;

// 查資料：扣一心、重新倒數，不給任何判定。最後一心要留著猜；競速和計時沒有心，不開放
export const canLookup = (room, id) => room.phase === 'active' && !!room.rules.lookup && !room.rules.speed
  && room.round.games[id]?.status === 'active' && maxOf(room) - room.round.games[id].guesses.length >= 2;
export function lookup(room, id, label, now = Date.now()) {
  if (room.phase === 'active' && room.round?.games[id] && timeOut(room, id, now)) settleIfAllDone(room);
  if (!canLookup(room, id)) throw new Error('現在不能查資料');
  const game = room.round.games[id], number = game.guesses.length + 1;
  const entry = { guessNumber: number, visualNovelId: `lookup-${number}`, lookup: String(label ?? '').slice(0, 60), displayTitle: '查資料', titleStatus: 'miss', comparison: [], cover: null, cast: [] };
  room.round.games[id] = { ...game, guesses: [...game.guesses, entry], deadline: now + limit(room) };
}

// 判定一次猜測，回傳 { game, ok, error }
function judge(room, game, visualNovel, answer, at) {
  const char = room.rules.subject === 'char';
  const outcome = char ? submitCharacter(room, game, visualNovel, answer) : submitGuess(game, visualNovel, new Date(at));
  if (!outcome.ok || char) return outcome;
  const record = outcome.game.guesses.at(-1);
  record.comparison = record.comparison.map(r => tighten(r, answer));
  record.displayTitle = visualNovel.displayTitle ?? record.displayTitle;
  record.cover = visualNovel.cover ?? null;
  record.cast = visualNovel.cast ?? [];
  if (visualNovel.allTags) record.comparison = record.comparison.map(r => (r.key === 'tags' ? tagResult(visualNovel.allTags, answer.tags) : r));
  return outcome;
}
function guessFailed(outcome) {
  if (outcome.error === 'DUPLICATE_GUESS') throw new Error('這部猜過了');
  throw new Error('你的回合已經結束');
}

// at：房主收到答案的時間（用來判定有沒有超時）；now：判定完成的時間（下一次倒數從這裡起算）
export function guess(room, id, visualNovel, at = Date.now(), now = at) {
  if (room.phase !== 'active') throw new Error('這一題已經結束');
  if (room.rules.timed) {
    const p = room.progress[id];
    if (!p) throw new Error('你不在這一題裡');
    if (!p.game) throw new Error('下一部還在準備');
    const outcome = judge(room, p.game, visualNovel, room.series[p.index], at);
    if (!outcome.ok) guessFailed(outcome);
    p.game = outcome.game;
    if (outcome.game.status === 'won') advance(room, id, at - p.startedAt, now);
    return;
  }
  if (room.round.games[id] && timeOut(room, id, at)) settleIfAllDone(room);
  if (room.phase !== 'active') throw new Error('這一題已經結束');
  const game = room.round.games[id];
  if (!game) throw new Error('你不在這一題裡');
  const outcome = judge(room, game, visualNovel, room.round.answer, at);
  room.round.games[id] = { ...outcome.game, deadline: now + limit(room) };
  if (!outcome.ok) guessFailed(outcome);
  if (outcome.game.status === 'won') {
    room.round.solvers.push(id);
    room.round.games[id].timeMs = at - room.round.startedAt;
    room.winnerId = room.round.solvers[0];
    if (room.rules.afterHit === 'end' || room.rules.mode === 'solo' || room.rules.speed) {
      for (const [other, g] of Object.entries(room.round.games)) {
        if (other !== id && g.status === 'active') room.round.games[other] = { ...g, status: 'lost' };
      }
      return settle(room);
    }
  }
  settleIfAllDone(room);
}

// 房主直接公布答案（競速沒有次數和時限，大家都猜不到時用）
export function reveal(room) {
  if (room.phase !== 'active' || room.rules.timed) return;
  for (const [id, g] of Object.entries(room.round.games)) if (g.status === 'active') room.round.games[id] = { ...g, status: 'lost' };
  settle(room);
}

// 投降：這一題不再猜，等其他人（單人直接看答案）
export function surrender(room, id, now = Date.now()) {
  if (room.rules.timed) {   // 計時挑戰的投降就是跳過這一部
    if (room.phase === 'active' && room.progress[id]?.game) advance(room, id, null, now);
    return;
  }
  const game = room.phase === 'active' ? room.round.games[id] : null;
  if (game?.status !== 'active') return;
  room.round.games[id] = { ...game, status: 'gave_up' };
  settleIfAllDone(room);
}

// 別人都猜完了，只剩斷線的人：不讓大家乾等。給一小段時間重連，過了就當他這題結束（座位和分數保留）
export const ABSENT_MS = 15_000;
export function settleAbsent(room, now = Date.now(), skip = new Set()) {
  if (room.phase !== 'active') return false;
  const entries = Object.entries(room.round.games);
  const waiting = entries.filter(([, g]) => g.status === 'active');
  if (!waiting.length || waiting.length === entries.length) return false;
  const absent = ([id]) => {
    const p = findPlayer(room, id);
    return !skip.has(id) && p && !p.online && now - (p.offlineAt ?? now) >= ABSENT_MS;
  };
  if (!waiting.every(absent)) return false;
  for (const [id, g] of waiting) room.round.games[id] = { ...g, status: 'lost' };
  settle(room);
  return true;
}

// skip：答案已經送到、還在查資料的人先不算超時
export function expire(room, now = Date.now(), skip = new Set()) {
  if (room.phase !== 'active') return false;
  let changed = false;
  for (const id of Object.keys(room.round.games)) if (!skip.has(id) && timeOut(room, id, now)) changed = true;
  if (changed) settleIfAllDone(room);
  return changed;
}

// 回大廳；記分板留著給大家看，下一場開始才歸零
export function toLobby(room) {
  Object.assign(room, { phase: 'lobby', round: null, winnerId: null, setter: null });
  room.players = room.players.filter(p => p.online);
  room.scores = Object.fromEntries(room.players.map(p => [p.id, room.scores[p.id] ?? 0]));
}

const ANSWER_FIELDS = ['id', 'title', 'displayTitle', 'originalTitle', 'cover', 'coverLarge', 'summary', 'summaryLang', 'cast',
  ...comparisonKeys];
const CHAR_ANSWER_FIELDS = ['id', 'displayTitle', 'originalTitle', 'cover', 'works', ...CHAR_KEYS];

// 大家猜了什麼：公布答案後給所有人（順序表）；這一題自己已經結束（猜中或次數用完）的人可以進觀戰。
// 還在猜的人拿不到。
function sharedGuesses(room, id, reveal) {
  if (!room.round || room.rules.mode === 'solo') return null;
  const mine = room.round.games[id];
  // 出題人本來就知道答案，可以直接看大家猜
  if (!reveal && room.round.setter !== id && (!mine || mine.status === 'active')) return null;
  return Object.fromEntries(Object.entries(room.round.games).map(([pid, g]) => [pid, g.guesses]));
}

// 計時挑戰進行中：每個人看到的是自己那一部
function timedView(room, id, view, now) {
  const mine = room.progress[id];
  return {
    ...view,
    players: view.players.map(x => {
      const p = room.progress[x.id];
      return { ...x, status: p ? 'active' : null, count: p?.game?.guesses.length ?? 0, timeMs: null, best: null };
    }),
    round: { number: (mine?.index ?? 0) + 1, remainingMs: 0, elapsedMs: mine ? Math.max(0, now - mine.startedAt) : 0, answer: null },
    game: mine ? { status: mine.game ? 'active' : 'waiting', guesses: mine.game?.guesses ?? [] } : null,
    everyone: null, winnerId: null, solvers: [],
  };
}

export function viewFor(room, id, now = Date.now()) {
  const view = baseView(room, id, now);
  return room.rules.timed && room.phase === 'active' ? timedView(room, id, view, now) : view;
}

function baseView(room, id, now) {
  const reveal = room.phase === 'round_result' || room.phase === 'finished';
  const game = room.round?.games[id];
  const left = g => (room.phase === 'active' && g?.status === 'active' ? Math.max(0, g.deadline - now) : 0);
  return {
    code: room.code, phase: room.phase, you: id, hostId: hostId(room), rules: room.rules,
    players: room.players.map(p => {
      const theirs = room.round?.games[p.id];
      return {
        id: p.id, name: p.name, avatar: p.avatar ?? null, online: p.online, wins: room.scores[p.id] ?? 0,
        // 別人只看得到用了幾次、最多中幾項，看不到猜了什麼
        status: theirs?.status ?? null,
        remainingMs: left(theirs),
        count: theirs?.guesses.length ?? 0,
        timeMs: theirs?.timeMs ?? null,
        best: theirs?.guesses.length ? Math.max(...theirs.guesses.map(g => g.comparison.filter(c => c.status === 'exact').length)) : null,
      };
    }),
    custom: room.custom.map(({ by, ...x }) => ({ ...x, mine: by === id })),
    round: room.round && {
      number: room.round.number,
      remainingMs: left(game),
      elapsedMs: Math.max(0, now - room.round.startedAt),
      answer: reveal || room.round.setter === id ? Object.fromEntries((room.rules.subject === 'char' ? CHAR_ANSWER_FIELDS : ANSWER_FIELDS).map(k => [k, room.round.answer[k] ?? null])) : null,
    },
    game: game ? { status: game.status, guesses: game.guesses } : null,
    everyone: sharedGuesses(room, id, reveal),
    winnerId: room.winnerId, matchWinnerIds: room.matchWinnerIds, history: room.history,
    // 依先後猜中的人（只有名字公開，答案要到這一題結束才給）
    solvers: room.round?.solvers ?? [],
    setter: room.phase === 'setting' ? room.setter : room.round?.setter ?? null,
    matchLeftMs: room.rules.timed && room.endsAt ? Math.max(0, room.endsAt - now) : null,
    log: room.rules.timed && room.phase === 'finished' ? room.log : null,
    // 輪流出題時先讓大家知道下一題換誰
    nextSetter: room.rules.setter === 'turns' && room.phase !== 'lobby' ? nextSetter(room)?.id ?? null : null,
    problem: room.phase === 'lobby' ? startProblem(room) : null,
  };
}
