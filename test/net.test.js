import { afterEach, describe, expect, it, vi } from 'vitest';
import { joinPeer } from '../js/net.js';

describe('加入房間', () => {
  afterEach(() => { vi.useRealTimers(); delete globalThis.window; });
  it('一直連不上時給提示並重試，不會永遠停在連線中', () => {
    vi.useFakeTimers();
    let made = 0;
    globalThis.window = { Peer: class { constructor() { made++; } on() {} destroy() {} } };
    const seen = [];
    const net = joinPeer('ABCDE', 'player-key', '我', { onMessage() {}, onStatus: s => seen.push(s) });
    vi.advanceTimersByTime(15_000);
    expect(seen.at(-1)).toContain('一直連不上房主');
    expect(made).toBe(2);
    net.destroy();
    vi.advanceTimersByTime(60_000);
    expect(made).toBe(2);
  });
});
