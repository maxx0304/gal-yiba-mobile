// 用 PeerJS（WebRTC）讓手機互連：房主的手機就是伺服器。
const PREFIX = 'gal-yiba-mobile-';
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export const newCode = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(5)), n => ALPHABET[n % ALPHABET.length]).join('');

const makePeer = id => new window.Peer(id, window.PEER_OPTIONS);

export function hostPeer(code, { onMessage, onClose, onReady, onError }) {
  const conns = new Map(); // playerId -> connection
  const peer = makePeer(PREFIX + code);
  peer.on('open', onReady);
  peer.on('error', e => onError(e.type));
  peer.on('disconnected', () => { if (!peer.destroyed) peer.reconnect(); });
  peer.on('connection', conn => {
    let pid = null;
    conn.on('data', msg => {
      if (typeof msg?.pid !== 'string' || msg.pid.length < 8 || msg.pid.length > 40) return;
      if (!pid) { pid = msg.pid; conns.get(pid)?.close(); conns.set(pid, conn); }
      else if (msg.pid !== pid) return; // 一條連線只能代表一個玩家
      onMessage(pid, msg);
    });
    conn.on('close', () => { if (conns.get(pid) === conn) { conns.delete(pid); onClose(pid); } });
  });
  return {
    send: (id, msg) => { const c = conns.get(id); if (c?.open) c.send(msg); },
    destroy: () => peer.destroy(),
  };
}

export function joinPeer(code, pid, name, { onMessage, onStatus }) {
  let peer, conn, timer, lastPong = 0, stopped = false;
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
    peer?.destroy();
    const mine = peer = makePeer();
    const current = () => mine === peer && !stopped;
    mine.on('open', () => {
      if (!current()) return;
      conn = mine.connect(PREFIX + code, { reliable: true });
      conn.on('open', () => { if (current()) { lastPong = Date.now(); onStatus(''); send({ type: 'join', name }); } });
      conn.on('data', m => { if (!current()) return; lastPong = Date.now(); if (m.type !== 'pong') onMessage(m); });
      conn.on('close', () => { if (current()) retry(); });
    });
    mine.on('error', e => {
      if (!current()) return;
      if (e.type === 'peer-unavailable') onStatus('找不到房間，請確認房間碼，房主的畫面要保持開著');
      clearTimeout(timer);
      timer = setTimeout(connect, 3000);
    });
  }
  // 手機鎖屏後連線常常默默斷掉，用心跳偵測
  const beat = setInterval(() => {
    if (conn?.open && Date.now() - lastPong > 12000) { conn.close(); retry(); } else send({ type: 'ping' });
  }, 4000);
  connect();
  return { send, destroy: () => { stopped = true; clearInterval(beat); clearTimeout(timer); peer?.destroy(); } };
}
