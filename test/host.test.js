import { describe, expect, it } from 'vitest';
import * as R from '../js/room.js';
import { createController } from '../js/host.js';
import { demo } from './fixtures.js';

function setup({ delays = {} } = {}) {
  let time = 1_000_000;
  const errors = [];
  const services = {
    pickAnswerId: async () => 'v1',
    fetchVisualNovel: id => new Promise(resolve => setTimeout(() => resolve(demo(id)), delays[id] ?? 0)),
  };
  const room = R.createRoom('ABCDE', 'race');
  const host = R.join(room, 'secret-key-0', '房主').id;
  const guest = R.join(room, 'secret-key-1', '小明').id;
  const emotes = [];
  const control = createController({
    room, services, now: () => time, notify: () => {}, emote: (seat, id) => emotes.push([seat, id]), sendError: (id, text) => errors.push([id, text]),
  });
  return { room, host, guest, control, errors, emotes, advance: ms => { time += ms; } };
}
const flush = () => new Promise(r => setTimeout(r, 30));

describe('房主控制器', () => {
  it('計時挑戰：猜對就換下一部，題目在背景補上', async () => {
    const { room, host, guest, control } = setup();
    control.dispatch(host, { type: 'setRules', patch: { timed: true, speed: true } });
    await control.dispatch(host, { type: 'start' });
    control.tick();
    await flush();
    expect(room.series.length).toBe(2);
    await control.dispatch(guest, { type: 'guess', id: 'v1' });
    await flush();
    expect(room.progress[guest].index).toBe(1);
    expect(room.progress[host].index).toBe(0);
    expect(room.series.length).toBe(3);
  });
  it('表情只轉發、不改房間，太快或編號不對的不算', () => {
    const { room, guest, control, emotes, advance } = setup();
    const before = JSON.stringify(room);
    control.dispatch(guest, { type: 'emote', id: 3 });
    control.dispatch(guest, { type: 'emote', id: 4 });
    advance(2000);
    control.dispatch(guest, { type: 'emote', id: 99 });
    control.dispatch(guest, { type: 'emote', id: 5 });
    expect(emotes).toEqual([[guest, 3], [guest, 5]]);
    expect(JSON.stringify(room)).toBe(before);
  });
  it('只有房主能開始和換下一題', async () => {
    const { room, guest, host, control } = setup();
    control.dispatch(guest, { type: 'start' });
    await flush();
    expect(room.phase).toBe('lobby');
    await control.dispatch(host, { type: 'start' });
    R.expire(room, 20_000_000);
    control.dispatch(guest, { type: 'next' });
    await flush();
    expect(room.phase).toBe('round_result');
    await control.dispatch(host, { type: 'next' });
    expect(room.phase).toBe('active');
  });
  it('同時猜中時依房主收到的順序判定', async () => {
    const { room, host, guest, control } = setup({ delays: { v1: 10 } });
    await control.dispatch(host, { type: 'start' });
    control.dispatch(guest, { type: 'guess', id: 'v1' });
    control.dispatch(host, { type: 'guess', id: 'v1' });
    await flush();
    expect(room.round.solvers).toEqual([guest, host]);
  });
  it('時限前送出的答案，查資料超時仍算數', async () => {
    const { room, host, control, advance } = setup({ delays: { v2: 10 } });
    await control.dispatch(host, { type: 'start' });
    control.dispatch(host, { type: 'guess', id: 'v2' });
    advance(61_000);
    control.tick();
    expect(room.round.games[host].guesses).toHaveLength(0);
    await flush();
    expect(room.round.games[host].guesses.map(g => g.visualNovelId)).toEqual(['v2']);
  });
  it('抽題失敗回報房主並留在大廳', async () => {
    const { room, host, errors } = setup();
    const control = createController({
      room, services: { pickAnswerId: async () => { throw new Error('壞了'); } },
      notify: () => {}, sendError: (id, text) => errors.push([id, text]),
    });
    await control.dispatch(host, { type: 'start' });
    expect(room.phase).toBe('lobby');
    expect(errors).toEqual([[host, '壞了']]);
  });
  it('猜的人自己查：房主用他送來的資料判定，不另外查詢', async () => {
    const { room, host, guest } = setup();
    let fetched = 0;
    const control = createController({
      room, notify: () => {}, sendError: () => {},
      services: { pickAnswerId: async () => 'v1', fetchVisualNovel: async id => { fetched++; return demo(id); } },
    });
    await control.dispatch(host, { type: 'start' });
    fetched = 0;
    const done = control.dispatch(guest, { type: 'guess', id: 'v2', own: true });
    control.dispatch(guest, { type: 'guessData', id: 'v2', data: demo('v2', { cover: 'https://evil.example/x.jpg' }) });
    await done;
    expect(fetched).toBe(0);
    expect(room.round.games[guest].guesses).toMatchObject([{ visualNovelId: 'v2', cover: null }]);
  });
  it('資料沒送來或對不上，房主自己查', async () => {
    const { room, host, guest } = setup();
    let fetched = 0;
    const control = createController({
      room, notify: () => {}, sendError: () => {}, dataWait: 10,
      services: { pickAnswerId: async () => 'v1', fetchVisualNovel: async id => { fetched++; return demo(id); } },
    });
    await control.dispatch(host, { type: 'start' });
    fetched = 0;
    await control.dispatch(guest, { type: 'guess', id: 'v2', own: true });
    const next = control.dispatch(guest, { type: 'guess', id: 'v3', own: true });
    control.dispatch(guest, { type: 'guessData', id: 'v3', data: demo('v1') });
    await next;
    expect(fetched).toBe(2);
    expect(room.round.games[guest].guesses.map(g => g.visualNovelId)).toEqual(['v2', 'v3']);
    expect(room.round.games[guest].status).toBe('active');
  });
});
