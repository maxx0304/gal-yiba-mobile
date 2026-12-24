// 計分規則仿 kennylimz/anime-character-guessr（server/utils/gameplay.js、socket.js）。
// 那邊的「出題人得分」不適用：這裡是系統出題。
export const BIG_WIN = 12;     // 第一次就猜中
export const END_BASE = 2;     // 直接結束模式的猜中基本分

export function quickBonus(tries, maxGuesses) {
  if (tries >= 2 && tries <= 3) return 2;
  if (tries >= 4 && tries <= Math.ceil(maxGuesses / 2)) return 1;
  return 0;
}

// games: { id: { guesses } }；solvers 依猜中先後。回傳 { id: { points, base, big, quick, series } }，只列有分的人
export function roundScores({ games, solvers, afterHit, maxGuesses }) {
  const total = Object.keys(games).length;
  const gains = {};
  solvers.forEach((id, rank) => {
    const tries = games[id].guesses.length;
    // 繼續猜：基本分依先後，10 人就是 10、9、8…
    const base = afterHit === 'continue' ? Math.max(1, total - rank) : END_BASE;
    const big = tries === 1 ? BIG_WIN : 0;
    const quick = big ? 0 : quickBonus(tries, maxGuesses);
    gains[id] = { points: base + big + quick, base, big, quick, series: 0 };
  });
  // 沒猜中但猜到同系列作品
  for (const [id, game] of Object.entries(games)) {
    if (!gains[id] && game.guesses.some(g => g.titleStatus === 'partial')) gains[id] = { points: 1, base: 0, big: 0, quick: 0, series: 1 };
  }
  return gains;
}

// 輪流出題時出題人的分數（仿 anime-character-guessr 的 calculateSetterScore）：
// 太簡單扣分，拖到過半次數才有人猜中加分
export function setterScore({ games, solvers, gains, maxGuesses }) {
  const out = (points, reason) => ({ points, base: 0, big: 0, quick: 0, series: 0, setter: true, reason });
  if (!solvers.length) return out(-1, '沒人猜中');
  const big = solvers.find(id => gains[id]?.big);
  if (big) return out(-Math.max(1, Math.floor(gains[big].points / 2)), '第一次就被猜中');
  const tries = games[solvers[0]].guesses.length;
  if (tries <= 3) return out(-1, '太簡單了');
  return tries > maxGuesses / 2 ? out(1, '難度剛好') : out(0, '普通');
}
