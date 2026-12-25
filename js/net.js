// 用 PeerJS（WebRTC）讓手機互連：房主的手機就是伺服器。
const PREFIX = 'gal-yiba-mobile-';
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export const newCode = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(5)), n => ALPHABET[n % ALPHABET.length]).join('');

const makePeer = id => new window.Peer(id, window.PEER_OPTIONS);

// 手機鎖屏、直接關掉時常常不會觸發「連線關閉」，太久沒心跳就當作斷線（客人每 4 秒送一次）
const DEAD_MS = 15_000, CHECK_MS = 4000;

export function hostPeer(code, { onMessage, onClose, onReady, onError }) {
  const conns = new Map(); // playerId -> connection
  const seen = new Map();  // playerId -> 最後一次收到訊息
  let checked = Date.now();
  const drop = id => {
    const c = conns.get(id);
    conns.delete(id);
    seen.delete(id);
    c?.close();
    onClose(id);
  };
  const watch = setInterval(() => {
    const now = Date.now();
    // 房主自己被放到背景時計時器會停住，醒來不能把大家都當成斷線
    const slept = now - checked > CHECK_MS * 2;
    checked = now;
    for (const [id, at] of seen) {
      if (slept) seen.set(id, now);
      else if (now - at > DEAD_MS) drop(id);
    }
  }, CHECK_MS);
  const peer = makePeer(PREFIX + code);
  peer.on('open', onReady);
  peer.on('error', e => onError(e.type));
  peer.on('disconnected', () => { if (!peer.destroyed) peer.reconnect(); });
  peer.on('connection', conn => {
    let pid = null;
    conn.on('data', msg => {
      if (typeof msg?.pid !== 'string' || msg.pid.length < 8 || msg.pid.length > 40) return;
      if (!pid) {
        pid = msg.pid;
        const old = conns.get(pid);
        conns.set(pid, conn);
        if (old?.open) { old.send({ type: 'replaced' }); setTimeout(() => old.close(), 300); }
      }
      else if (msg.pid !== pid) return; // 一條連線只能代表一個玩家
      if (conns.get(pid) !== conn) return;
      seen.set(pid, Date.now());
      onMessage(pid, msg);
    });
    conn.on('close', () => { if (conns.get(pid) === conn) drop(pid); });
  });
  return {
    send: (id, msg) => { const c = conns.get(id); if (c?.open) c.send(msg); },
    wake: () => { if (!peer.destroyed && peer.disconnected) peer.reconnect(); },
    destroy: () => { clearInterval(watch); peer.destroy(); },
  };
}

// 網路擋住手機互連時，PeerJS 不會回任何錯誤，只會一直停在「連線中」
const SLOW_MS = 15_000;
const SLOW_TEXT = '一直連不上房主。有開 Cloudflare WARP 或其他 VPN 請先關掉；再確認房主的畫面開著，雙方改連同一個 Wi-Fi 或手機熱點；如果是在 LINE 等 App 裡開的，改用 Safari 或 Chrome。仍在重試…';

export function joinPeer(code, pid, name, { onMessage, onStatus, avatar }) {
  let peer, conn, timer, slow, lastPong = 0, stopped = false;
  const send = msg => {
    if (!conn?.open) return false;
    conn.send({ ...msg, pid });
    return true;
  };
  const retry = () => {
    if (stopped) return;
    onStatus('連線中斷，重新連線中…');
    clearTimeout(timer);
    timer = setTimeout(connect, 2000);
  };
  function connect() {
    clearTimeout(timer);
    clearTimeout(slow);
    const old = peer;
    peer = conn = null;   // 舊連線關閉時的事件不要再觸發重連
    old?.destroy();
    const mine = peer = makePeer();
    const current = () => mine === peer && !stopped;
    slow = setTimeout(() => { if (current() && !conn?.open) { onStatus(SLOW_TEXT); connect(); } }, SLOW_MS);
    mine.on('open', () => {
      if (!current()) return;
      conn = mine.connect(PREFIX + code, { reliable: true });
      conn.on('open', () => { if (current()) { clearTimeout(slow); lastPong = Date.now(); onStatus(''); send({ type: 'join', name, avatar }); } });
      conn.on('data', m => { if (!current()) return; lastPong = Date.now(); if (m.type !== 'pong') onMessage(m); });
      conn.on('close', () => { if (current()) retry(); });
    });
    mine.on('error', e => {
      if (!current()) return;
      if (e.type === 'peer-unavailable') onStatus('找不到房間，請確認房間碼，房主的畫面要保持開著');
      clearTimeout(timer);
      clearTimeout(slow);
      timer = setTimeout(connect, 3000);
    });
  }
  // 手機鎖屏後連線常常默默斷掉，用心跳偵測
  const beat = setInterval(() => {
    if (conn?.open && Date.now() - lastPong > 12000) { conn.close(); retry(); } else send({ type: 'ping' });
  }, 4000);
  connect();
  // 切回畫面時不用等心跳逾時，直接重連
  const wake = () => { if (!stopped && (!conn?.open || Date.now() - lastPong > 8000)) connect(); };
  return { send, wake, destroy: () => { stopped = true; clearInterval(beat); clearTimeout(timer); clearTimeout(slow); peer?.destroy(); } };
}
