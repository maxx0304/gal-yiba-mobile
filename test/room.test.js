import { describe, expect, it } from 'vitest';
import * as R from '../js/room.js';
import { demo } from './fixtures.js';

const T = 1_000_000;
const lobby = (mode = 'race', names = ['房主', '小明']) => {
  const room = R.createRoom('ABCDE', mode);
  const ids = names.map((n, i) => R.join(room, `secret-key-${i}`, n).id);
  for (const id of ids.slice(1)) R.setReady(room, id, true);
  return { room, ids };
};
const [answer, wrong, other] = [demo('v1'), demo('v2', { releaseYear: 2000 }), demo('v3')];

describe('大廳', () => {
  it('人數上限依模式', () => {
    const { room } = lobby('duel');
    expect(() => R.join(room, 'secret-key-9', '第三人')).toThrow('房間已滿');
  });
  it('同一支手機重新加入回到原座位', () => {
    const { room, ids } = lobby();
    expect(R.join(room, 'secret-key-1', '改名').id).toBe(ids[1]);
    expect(room.players).toHaveLength(2);
  });
  it('大廳斷線再回來沿用同一個編號', () => {
    const { room, ids } = lobby();
    R.leave(room, ids[1]);
    expect(R.join(room, 'secret-key-1', '小明').id).toBe(ids[1]);
  });
  it('開始條件', () => {
    const { room, ids } = lobby('race', ['房主']);
    expect(R.startProblem(room)).toContain('至少要 2 人');
    const b = R.join(room, 'secret-key-1', 'B').id;
    expect(R.startProblem(room)).toContain('準備');
    R.setReady(room, b, true);
    expect(R.startProblem(room)).toBeNull();
    R.poolAdd(room, ids[0], { id: 'v17', title: 'x' });
    expect(R.startProblem(room)).toContain('自選題庫');
  });
  it('房內每個人都能改題庫，但只能移除自己加的（房主例外）', () => {
    const { room, ids: [host, guest] } = lobby();
    R.setPool(room, { fameTier: 'novice', includeTags: ['校园'], allAgesOnly: true });
    expect(room.rules.pool).toMatchObject({ fameTier: 'novice', includeTags: ['校园'], allAgesOnly: true });
    R.setPool(room, { fameTier: 'constructor', excludeTags: ['校园'] });
    expect(room.rules.pool).toMatchObject({ fameTier: 'novice', includeTags: [], excludeTags: ['校园'] });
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
  it('比較項至少 3 個', () => {
    const { room } = lobby();
    expect(() => R.setRules(room, { comparisonKeys: ['tags', 'developer'] })).toThrow();
  });
  it('換成 1v1 時多的電腦玩家會移除', () => {
    const { room } = lobby('race', ['房主']);
    R.addBot(room); R.addBot(room);
    R.setMode(room, 'duel');
    expect(room.players).toHaveLength(2);
    expect(room.rules.replayTiedRounds).toBe(true);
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
    const text = JSON.stringify(view);
    expect(text).not.toContain('secret-key');
    expect(text).not.toContain(answer.displayTitle);
    expect(text).not.toContain(wrong.displayTitle);
  });
  it('先猜中的人贏，之後公布答案', () => {
    const { room, ids: [host, guest] } = lobby();
    R.startMatch(room, answer, T);
    R.guess(room, guest, answer, T + 1000);
    expect(room.phase).toBe('finished');
    expect(room.matchWinnerId).toBe(guest);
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
    expect(room.phase).toBe('finished');
    expect(room.matchWinnerId).toBeNull();
  });
  it('不能重複猜同一部', () => {
    const { room, ids: [host] } = lobby();
    R.startMatch(room, answer, T);
    R.guess(room, host, wrong, T);
    expect(() => R.guess(room, host, wrong, T)).toThrow('猜過了');
  });
  it('時間到自動結算', () => {
    const { room } = lobby('solo', ['房主']);
    R.startMatch(room, answer, T);
    expect(R.expire(room, T + 299_999)).toBe(false);
    expect(R.expire(room, T + 300_000)).toBe(true);
    expect(room.phase).toBe('finished');
  });
  it('BO3：平局不算有效局，拿到 2 勝才結束', () => {
    const { room, ids: [host, guest] } = lobby('duel');
    room.rules.bestOf = 3;
    R.startMatch(room, answer, T);
    R.expire(room, T + 300_000);
    expect(room.phase).toBe('round_result');
    expect(R.intermissionDue(room, T + 301_000)).toBe(false);
    R.setReady(room, host, true); R.setReady(room, guest, true);
    expect(R.intermissionDue(room, T + 301_000)).toBe(true);
    R.startRound(room, other, T + 301_000);
    expect(room.round.number).toBe(1);
    R.guess(room, host, other, T + 302_000);
    expect(room.phase).toBe('round_result');
    R.startRound(room, answer, T + 400_000);
    expect(room.round.number).toBe(2);
    R.guess(room, host, answer, T + 401_000);
    expect(room.matchWinnerId).toBe(host);
  });
  it('不重賽平局時，打滿局數以勝場多者獲勝', () => {
    const { room, ids: [host] } = lobby();
    room.rules.bestOf = 3;
    R.startMatch(room, answer, T);
    R.guess(room, host, answer, T);
    R.startRound(room, other, T);
    R.expire(room, T + 300_000);
    R.startRound(room, other, T);
    R.expire(room, T + 300_000);
    expect(room.phase).toBe('finished');
    expect(room.matchWinnerId).toBe(host);
  });
  it('對手退出時剩下的人獲勝', () => {
    const { room, ids: [host, guest] } = lobby('duel');
    R.startMatch(room, answer, T);
    R.leave(room, guest, T + 100);
    expect(room.phase).toBe('finished');
    expect(room.matchWinnerId).toBe(host);
  });
  it('回大廳後分數歸零', () => {
    const { room, ids: [host] } = lobby();
    R.startMatch(room, answer, T);
    R.guess(room, host, answer, T);
    R.toLobby(room);
    expect(room.phase).toBe('lobby');
    expect(room.scores[host]).toBe(0);
  });
});
