// 切換選項時的文字特效：新出現的字一個個彈進來，消失的字往上飄走（像遊戲的對話框）
const SELECT = 'main p.hint, main p.lead, main h3, main h1.outcome, main .picks-box p, footer p.hint';
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// 重畫前記下畫面上的字和位置
export function snapshot(root) {
  return new Map([...root.querySelectorAll(SELECT)].map(el => [el.textContent, el.getBoundingClientRect()]));
}

function popIn(el) {
  // 只拆純文字的元素；裡面有其他標籤的就整塊彈進來
  if (el.children.length) return el.classList.add('text-pop');
  const chars = [...el.textContent];
  el.setAttribute('aria-label', el.textContent);
  el.replaceChildren(...chars.map((c, i) => {
    const s = document.createElement('span');
    s.className = 'ch';
    s.ariaHidden = 'true';
    s.style.animationDelay = `${Math.min(i * 16, 480)}ms`;
    s.textContent = c;
    return s;
  }));
}

function floatOut(text, box) {
  if (!box.width || box.bottom < 0 || box.top > innerHeight) return;
  const ghost = document.createElement('div');
  ghost.className = 'ghost';
  ghost.ariaHidden = 'true';
  ghost.textContent = text;
  Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px` });
  document.body.append(ghost);
  setTimeout(() => ghost.remove(), 260);
}

export function animateText(root, before) {
  if (still()) return;
  const now = [...root.querySelectorAll(SELECT)];
  const texts = new Set(now.map(el => el.textContent));
  for (const [text, box] of before) if (!texts.has(text)) floatOut(text, box);
  for (const el of now) if (!before.has(el.textContent)) popIn(el);
}
