import { describe, expect, it } from 'vitest';
import * as R from '../js/room.js';
import { demo } from './fixtures.js';

const T = 1_000_000;
const lobby = (mode = 'race', names = ['房主', '小明']) => {
  const room = R.createRoom('ABCDE', mode);
  const ids = names.map((n, i) => R.join(room, `secret-key-${i}`, n).id);
  return { room, ids };
};
const [answer, wrong, other] = [demo('v1'), demo('v2', { releaseYear: 2000 }), demo('v3')];

describe('大廳', () => {
  it('最多 10 人', () => {
    const { room } = lobby('race', ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
    expect(() => R.join(room, 'secret-key-11', '第十一人')).toThrow('房間已滿');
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
    R.startMatch(room, answer, T);
    R.guess(room, guest, answer, T + 1000);
    expect(room.phase).toBe('finished');
    expect(room.matchWinnerId).toBe(guest);
    expect(R.viewFor(room, host, T).solved).toBe(true);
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
  it('3 題：拿到 2 題就提早結束', () => {
    const { room, ids: [host] } = lobby();
    room.rules.bestOf = 3;
    R.startMatch(room, answer, T);
    R.guess(room, host, answer, T);
    expect(room.phase).toBe('round_result');
    R.startRound(room, other, T);
    expect(room.round.number).toBe(2);
    R.guess(room, host, other, T);
    expect(room.phase).toBe('finished');
    expect(room.matchWinnerId).toBe(host);
  });
  it('3 題打完看誰贏得多，沒人猜中就平手', () => {
    const { room } = lobby();
    room.rules.bestOf = 3;
    R.startMatch(room, answer, T);
    for (let i = 0; i < 2; i++) { R.expire(room, T + 300_000); R.startRound(room, other, T); }
    R.expire(room, T + 300_000);
    expect(room.phase).toBe('finished');
    expect(room.matchWinnerId).toBeNull();
  });
  it('對手退出時剩下的人獲勝', () => {
    const { room, ids: [host, guest] } = lobby();
    R.startMatch(room, answer, T);
    R.leave(room, guest);
    expect(room.phase).toBe('finished');
    expect(R.viewFor(room, host, T).solved).toBe(false);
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
