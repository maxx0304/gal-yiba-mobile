import { describe, expect, it } from 'vitest';
import * as R from '../js/room.js';
import { demo } from './fixtures.js';

const T = 1_000_000;
const lobby = (mode = 'race', names = ['房主', '小明'], afterHit = 'end') => {
  const room = R.createRoom('ABCDE', mode);
  room.rules.afterHit = afterHit;
  const ids = names.map((n, i) => R.join(room, `secret-key-${i}`, n).id);
  return { room, ids };
};
const [answer, wrong, other] = [demo('v1'), demo('v2', { releaseYear: 2000 }), demo('v3')];

describe('大廳', () => {
  it('最多 20 人', () => {
    const { room } = lobby('race', Array.from({ length: 20 }, (_, i) => String(i + 1)));
    expect(() => R.join(room, 'secret-key-21', '第二十一人')).toThrow('房間已滿');
  });
  it('斷線再回來沿用同一個編號', () => {
    const { room, ids } = lobby();
    expect(R.join(room, 'secret-key-1', '改名').id).toBe(ids[1]);
    R.leave(room, ids[1]);
    expect(R.join(room, 'secret-key-1', '小明').id).toBe(ids[1]);
  });
  it('開始條件', () => {
    const { room, ids } = lobby('race', ['房主']);
    expect(R.startProblem(room)).toContain('至少 2 人');
    R.join(room, 'secret-key-1', 'B');
    expect(R.startProblem(room)).toBeNull();
    R.poolAdd(room, ids[0], { id: 'v17', title: 'x' });
    expect(R.startProblem(room)).toContain('指定作品');
    expect(R.startProblem(lobby('solo', ['我']).room)).toBeNull();
  });
  it('房內每個人都能改出題範圍，但只能移除自己加的（房主例外）', () => {
    const { room, ids: [host, guest] } = lobby();
    R.setPool(room, { fameTier: 'novice', allAgesOnly: true });
    R.setPool(room, { fameTier: 'constructor' });
    expect(room.rules.pool).toMatchObject({ fameTier: 'novice', allAgesOnly: true });
    R.poolAdd(room, host, { id: 'v1', title: 'a', image: 'https://evil.example/x.jpg' });
    R.poolAdd(room, guest, { id: 'v2', title: 'b' });
    R.poolAdd(room, guest, { id: 'javascript:1', title: 'c' });
    expect(room.custom.map(x => x.id)).toEqual(['v1', 'v2']);
    expect(room.custom[0].image).toBeNull();
    R.poolRemove(room, guest, 'v1');
    expect(room.custom).toHaveLength(2);
    R.poolRemove(room, host, 'v2');
    expect(room.custom).toHaveLength(1);
  });
});

describe('對局', () => {
  it('畫面資料不含答案、私密識別碼和別人的猜測', () => {
    const { room, ids: [host, guest] } = lobby();
    R.startMatch(room, answer, T);
    R.guess(room, host, wrong, T + 1000);
    const view = R.viewFor(room, guest, T + 2000);
    expect(view.round.answer).toBeNull();
    expect(view.game.guesses).toEqual([]);
    expect(view.players[0]).toMatchObject({ count: 1, status: 'active' });
    expect(view.players[0].best).toBeGreaterThan(0);
    const text = JSON.stringify(view);
    expect(text).not.toContain('secret-key');
    expect(text).not.toContain(answer.displayTitle);
    expect(text).not.toContain(wrong.displayTitle);
  });
  it('先猜中的人贏，之後公布答案', () => {
    const { room, ids: [host, guest] } = lobby();
    room.rules.targetScore = 1;
    R.startMatch(room, answer, T);
    R.guess(room, guest, answer, T + 1000);
    expect(room.phase).toBe('finished');
    expect(room.matchWinnerIds).toEqual([guest]);
    expect(R.viewFor(room, host, T).solvers).toEqual([guest]);
    expect(R.viewFor(room, host, T).round.answer.id).toBe('v1');
    expect(() => R.guess(room, host, answer, T + 1100)).toThrow();
  });
  it('用完次數的人看不到答案，全部用完才結束', () => {
    const { room, ids: [host, guest] } = lobby();
    room.rules.maxGuesses = 1;
    R.startMatch(room, answer, T);
    R.guess(room, host, wrong, T);
    expect(room.phase).toBe('active');
    expect(R.viewFor(room, host, T).round.answer).toBeNull();
    R.guess(room, guest, other, T);
    expect(room.phase).toBe('round_result');
    expect(room.history).toEqual([{ number: 1, gains: {} }]);
  });
  it('不能重複猜同一部', () => {
    const { room, ids: [host] } = lobby();
    R.startMatch(room, answer, T);
    R.guess(room, host, wrong, T);
    expect(() => R.guess(room, host, wrong, T)).toThrow('猜過了');
  });
  it('投降：自己不能再猜，全部結束就結算', () => {
    const { room, ids: [host, guest] } = lobby();
    R.startMatch(room, answer, T);
    R.surrender(room, host);
    expect(room.phase).toBe('active');
    expect(R.viewFor(room, host, T).game.status).toBe('gave_up');
    expect(() => R.guess(room, host, wrong, T)).toThrow('結束');
    R.surrender(room, guest);
    expect(room.phase).toBe('round_result');
  });
  it('已經投降的人，對手離開時不加猜中分', () => {
    const { room, ids: [host, guest] } = lobby();
    R.startMatch(room, answer, T);
    R.surrender(room, host);
    R.leave(room, guest);
    expect(room.phase).toBe('finished');
    expect(room.scores[host] ?? 0).toBe(0);
  });
  it('大家輪流出題：出題人不猜，結算後換下一位', () => {
    const { room, ids: [host, guest] } = lobby();
    R.setRules(room, { setter: 'turns' });
    R.startMatch(room, null, T);
    expect([room.phase, room.setter]).toEqual(['setting', host]);
    R.startRound(room, answer, T);
    expect(Object.keys(room.round.games)).toEqual([guest]);
    expect(R.viewFor(room, host, T).round.answer.id).toBe(answer.id);
    expect(R.viewFor(room, guest, T).round.answer).toBe(null);
    R.surrender(room, guest);
    expect(R.viewFor(room, guest, T).nextSetter).toBe(guest);
    expect(room.history[0].gains[host]).toMatchObject({ points: -1, setter: true, reason: '沒人猜中' });
    R.beginSetting(room);
    expect(room.setter).toBe(guest);
    R.beginSetting(room);
    expect(room.setter).toBe(host);
  });
  it('開打後用同樣暱稱接回斷線的座位', () => {
    const { room, ids: [, guest] } = lobby();
    R.startMatch(room, answer, T);
    const gone = R.findPlayer(room, guest);
    gone.online = false;
    expect(R.join(room, 'brand-new-key', gone.name).id).toBe(guest);
    expect(R.findByKey(room, 'brand-new-key').online).toBe(true);
  });
  it('可以中途加入：這一題先看，下一題一起猜', () => {
    const { room, ids: [host, guest] } = lobby();
    R.startMatch(room, answer, T);
    const late = R.join(room, 'late-comer-key', '遲到的');
    expect(R.viewFor(room, late.id, T).game).toBe(null);
    R.surrender(room, host);
    R.surrender(room, guest);
    expect(room.phase).toBe('round_result');
    R.startRound(room, other, T);
    expect(R.viewFor(room, late.id, T).game.status).toBe('active');
  });
  it('同一支手機換暱稱、離開再回來，分數都還在', () => {
    const { room, ids: [host, guest] } = lobby('race', ['房主', '小明', '小華']);
    R.startMatch(room, answer, T);
    R.guess(room, guest, answer, T);
    const score = room.scores[guest];
    const key = R.findPlayer(room, guest).key;
    R.leave(room, guest);
    const back = R.join(room, key, '改名了');
    expect([back.id, back.name, room.scores[guest]]).toEqual([guest, '改名了', score]);
  });
  it('大家猜完只剩斷線的人：等 15 秒就結算，不用等他超時', () => {
    const { room, ids: [host, guest] } = lobby();
    R.startMatch(room, answer, T);
    Object.assign(R.findPlayer(room, guest), { online: false, offlineAt: T });
    expect(R.settleAbsent(room, T + 20_000)).toBe(false);   // 還沒有人猜完，繼續等
    R.surrender(room, host);
    expect(R.settleAbsent(room, T + 10_000)).toBe(false);
    expect(R.settleAbsent(room, T + 15_000)).toBe(true);
    expect(room.phase).toBe('round_result');
    expect(room.scores).toHaveProperty(guest);
  });
  it('競速：次數不限、不會超時，最快答對的人得分就結束', () => {
    const { room, ids: [host, guest] } = lobby();
    R.setRules(room, { speed: true });
    R.startMatch(room, answer, T);
    expect(R.expire(room, T + 10_000_000)).toBe(false);
    room.rules.maxGuesses = 1;
    R.guess(room, host, wrong, T + 1000);
    expect(room.round.games[host].status).toBe('active');
    R.guess(room, guest, answer, T + 12_300);
    expect(room.phase).toBe('round_result');
    expect([room.scores[guest], room.scores[host]]).toEqual([R.SPEED_WIN, 0]);
    expect(R.viewFor(room, host, T + 20_000).players.find(p => p.id === guest).timeMs).toBe(12_300);
    R.startRound(room, other, T);
    R.reveal(room);
    expect(room.phase).toBe('round_result');
  });
  it('計時挑戰：同一份題目單各自猜，時間到才公布', () => {
    const { room, ids: [host, guest] } = lobby();
    R.setRules(room, { timed: true });
    R.startMatch(room, answer, T);
    expect(R.needAnswer(room)).toBe(true);
    R.addAnswer(room, other, T);
    R.guess(room, host, wrong, T + 1000);
    R.guess(room, host, answer, T + 9000);
    const mine = R.viewFor(room, host, T + 9000);
    expect([mine.phase, mine.round.number, mine.game.guesses.length, mine.round.answer, mine.log]).toEqual(['active', 2, 0, null, null]);
    expect(R.viewFor(room, guest, T + 9000).round.number).toBe(1);
    R.guess(room, host, other, T + 12_000);
    expect(R.viewFor(room, host, T + 12_000).game.status).toBe('waiting');
    expect(R.needAnswer(room)).toBe(true);
    R.addAnswer(room, wrong, T + 13_000);
    expect(R.viewFor(room, host, T + 13_000).game.status).toBe('active');
    R.surrender(room, guest, T + 14_000);
    expect(R.endTimed(room, T + R.TIMED_MS - 1)).toBe(false);
    expect(R.endTimed(room, T + R.TIMED_MS)).toBe(true);
    const v = R.viewFor(room, guest, T + R.TIMED_MS);
    expect(v.log.map(x => x.trails.map(t => t.ms))).toEqual([[9000, null], [3000]]);
    expect([room.scores[host], room.scores[guest], room.matchWinnerIds]).toEqual([2, 0, [host]]);
  });
  it('頭像只收 VNDB 的圖，並顯示給大家', () => {
    const { room, ids: [host] } = lobby();
    const p = R.join(room, 'avatar-player-key', '阿圖', 'https://t.vndb.org/ch/1.jpg');
    const q = R.join(room, 'other-player-key', '阿壞', 'https://evil.example/x.png');
    const players = R.viewFor(room, host, T).players;
    expect(players.find(x => x.id === p.id).avatar).toBe('https://t.vndb.org/ch/1.jpg');
    expect(players.find(x => x.id === q.id).avatar).toBe(null);
  });
  it('查資料扣一心、重新倒數；最後一心、競速、關閉時不能查', () => {
    const { room, ids: [me] } = lobby('solo', ['房主']);
    R.startMatch(room, answer, T);
    R.lookup(room, me, '年份：2009', T + 50_000);
    const v = R.viewFor(room, me, T + 50_000);
    expect(v.game.guesses).toMatchObject([{ lookup: '年份：2009', comparison: [] }]);
    expect([v.round.remainingMs, v.game.status]).toEqual([60_000, 'active']);
    room.rules.maxGuesses = 2;
    expect(() => R.lookup(room, me, '年份：2010', T + 51_000)).toThrow('不能查');
    room.rules.maxGuesses = 10;
    room.rules.lookup = false;
    expect(() => R.lookup(room, me, '年份：2010', T + 51_000)).toThrow('不能查');
    Object.assign(room.rules, { lookup: true, speed: true });
    expect(() => R.lookup(room, me, '年份：2010', T + 51_000)).toThrow('不能查');
  });
  it('超時扣一次機會、重新倒數，用完就結算', () => {
    const { room, ids: [me] } = lobby('solo', ['房主']);
    R.startMatch(room, answer, T);
    expect(R.expire(room, T + 59_999)).toBe(false);
    expect(R.expire(room, T + 60_000)).toBe(true);
    expect(room.phase).toBe('active');
    expect(R.viewFor(room, me, T + 60_000).game.guesses).toMatchObject([{ timeout: true, comparison: [] }]);
    expect(R.viewFor(room, me, T + 60_000).round.remainingMs).toBe(60_000);
    R.expire(room, T + 600_000);
    expect(room.round.games[me]).toMatchObject({ status: 'lost' });
    expect(room.phase).toBe('finished');
  });
  it('每次作答各自倒數；超時後才送到的答案接在超時之後', () => {
    const { room, ids: [host, guest] } = lobby();
    R.startMatch(room, answer, T);
    R.guess(room, host, wrong, T + 50_000);
    expect(R.viewFor(room, host, T + 50_000).round.remainingMs).toBe(60_000);
    R.guess(room, guest, answer, T + 70_000);
    expect(room.round.games[guest].guesses.map(g => !!g.timeout)).toEqual([true, false]);
    expect(room.round.games[host].guesses).toHaveLength(1);
  });
  it('先到目標分數的人獲勝，記分板留下每一題', () => {
    const { room, ids: [host, guest] } = lobby();
    room.rules.targetScore = 20;
    R.startMatch(room, answer, T);
    R.guess(room, host, answer, T);
    expect(room.phase).toBe('round_result');
    R.startRound(room, other, T);
    R.expire(room, T + 10_000_000);
    expect(room.phase).toBe('round_result');
    R.startRound(room, other, T);
    R.guess(room, host, other, T);
    expect(room.phase).toBe('finished');
    expect(room.matchWinnerIds).toEqual([host]);
    expect(R.viewFor(room, guest, T).history.map(h => [h.number, h.gains[host]?.points ?? 0])).toEqual([[1, 14], [2, 0], [3, 14]]);
  });
  it('目標分數只收 5–100 的整數', () => {
    const { room } = lobby();
    R.setRules(room, { targetScore: 35 });
    for (const bad of [0, 101, 7.5, '50']) R.setRules(room, { targetScore: bad });
    expect(room.rules.targetScore).toBe(35);
  });
  it('對手退出時剩下的人獲勝', () => {
    const { room, ids: [host, guest] } = lobby();
    R.startMatch(room, answer, T);
    R.leave(room, guest);
    expect(room.phase).toBe('finished');
    expect(R.viewFor(room, host, T).solvers).toEqual([]);
    expect(room.matchWinnerIds).toEqual([host]);
  });
  it('回大廳後記分板還在，開下一場才歸零', () => {
    const { room, ids: [host] } = lobby();
    room.rules.targetScore = 1;
    R.startMatch(room, answer, T);
    R.guess(room, host, answer, T);
    R.toLobby(room);
    expect(room.scores[host]).toBe(14);
    R.startMatch(room, other, T);
    expect(room.scores[host]).toBe(0);
    expect(room.history).toEqual([]);
  });
});

describe('猜中後繼續猜', () => {
  const three = () => lobby('race', ['A', 'B', 'C'], 'continue');
  it('預設就是繼續猜', () => expect(R.createRoom('X').rules.afterHit).toBe('continue'));
  it('這一題不結束，答案不給別人', () => {
    const { room, ids: [a, b] } = three();
    R.startMatch(room, answer, T);
    R.guess(room, b, answer, T);
    expect(room.phase).toBe('active');
    const view = R.viewFor(room, a, T);
    expect(view.solvers).toEqual([b]);
    expect(view.round.answer).toBeNull();
    expect(JSON.stringify(view)).not.toContain(answer.displayTitle);
  });
  it('全部猜完或時間到才公布，猜中的人都得分', () => {
    const { room, ids: [a, b, c] } = three();
    R.startMatch(room, answer, T);
    R.guess(room, b, answer, T);
    R.guess(room, a, answer, T);
    R.expire(room, T + 10_000_000);
    expect(room.phase).toBe('round_result');
    // 3 人：先猜中 3、第二 2，兩人都是第一次就中各加 12
    expect([room.scores[a], room.scores[b], room.scores[c]]).toEqual([14, 15, 0]);
    expect(R.viewFor(room, c, T).solvers).toEqual([b, a]);
  });
  it('同一題多人過線時分數高的贏', () => {
    const { room, ids: [a, b] } = three();
    room.rules.targetScore = 10;
    R.startMatch(room, answer, T);
    R.guess(room, b, answer, T);
    R.guess(room, a, answer, T);
    R.expire(room, T + 10_000_000);
    expect(room.phase).toBe('finished');
    expect(room.matchWinnerIds).toEqual([b]);
  });
});

describe('看大家怎麼猜', () => {
  it('還在猜的人看不到；猜完的人和公布後看得到', () => {
    const { room, ids: [a, b, c] } = lobby('race', ['A', 'B', 'C'], 'continue');
    R.startMatch(room, answer, T);
    R.guess(room, a, wrong, T);
    R.guess(room, b, answer, T);
    expect(R.viewFor(room, a, T).everyone).toBeNull();
    expect(R.viewFor(room, c, T).everyone).toBeNull();
    const seen = R.viewFor(room, b, T).everyone;
    expect(seen[a].map(g => g.visualNovelId)).toEqual(['v2']);
    R.expire(room, T + 10_000_000);
    expect(R.viewFor(room, c, T).everyone[b].map(g => g.visualNovelId)).toEqual(['v1']);
  });
});
