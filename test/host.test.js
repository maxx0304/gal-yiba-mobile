import { describe, expect, it } from 'vitest';
import * as R from '../js/room.js';
import { createController } from '../js/host.js';
import { demo } from './fixtures.js';

function setup({ delays = {}, botDelay } = {}) {
  let time = 1_000_000;
  const errors = [];
  const services = {
    pickAnswerId: async () => 'v1',
    dailyAnswerId: async () => 'v1',
    popularList: async () => ({ items: [{ id: 'v1' }] }),
    fetchVisualNovel: id => new Promise(resolve => setTimeout(() => resolve(demo(id)), delays[id] ?? 0)),
  };
  const room = R.createRoom('ABCDE', 'race');
  const host = R.join(room, 'secret-key-0', '房主').id;
  const guest = R.join(room, 'secret-key-1', '小明').id;
  R.setReady(room, guest, true);
  const control = createController({
    room, services, botDelay, now: () => time, notify: () => {}, sendError: (id, text) => errors.push([id, text]),
  });
  return { room, host, guest, control, errors, advance: ms => { time += ms; } };
}
const flush = () => new Promise(r => setTimeout(r, 30));

describe('房主控制器', () => {
  it('只有房主能開始', async () => {
    const { room, guest, control } = setup();
    control.dispatch(guest, { type: 'start' });
    await flush();
    expect(room.phase).toBe('lobby');
  });
  it('同時猜中時依房主收到的順序判定，不看誰的資料先回來', async () => {
    const { room, host, guest, control } = setup({ delays: { v1: 10 } });
    await control.dispatch(host, { type: 'start' });
    control.dispatch(guest, { type: 'guess', id: 'v1' });
    control.dispatch(host, { type: 'guess', id: 'v1' });
    await flush();
    expect(room.matchWinnerId).toBe(guest);
  });
  it('時限前送出的答案，查資料超時仍算數', async () => {
    const { room, host, control, advance } = setup({ delays: { v2: 10 } });
    await control.dispatch(host, { type: 'start' });
    control.dispatch(host, { type: 'guess', id: 'v2' });
    advance(301_000);
    control.tick();
    expect(room.phase).toBe('active');
    await flush();
    expect(room.round.games[host].guesses).toHaveLength(1);
    control.tick();
    expect(room.phase).toBe('finished');
  });
  it('電腦玩家會自己猜', async () => {
    const { room, host, control, advance } = setup({ botDelay: [1000, 1000] });
    const bot = R.addBot(room).id;
    await control.dispatch(host, { type: 'start' });
    control.tick();
    advance(1000);
    control.tick();
    await flush();
    expect(room.matchWinnerId).toBe(bot);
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
});
