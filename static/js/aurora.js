// Vanilla port of the Aurora effect: three radial-gradient lights drifting with transforms only.
// They pause while off screen (IntersectionObserver); prefers-reduced-motion is handled in app.css.
const LIGHTS = [{ left: '-15%', top: '-30%', pace: 1, start: 0 }, { left: '40%', top: '-15%', pace: 1.35, start: -0.3 }, { left: '10%', top: '35%', pace: 1.7, start: -0.65 }];
export function aurora(host, { colors = ['#2dd4bf', '#22d3ee', '#4f7fa8'], duration = 22, intensity = 0.2 } = {}) {
  const wrap = document.createElement('div'); wrap.className = 'aurora-lights'; wrap.setAttribute('aria-hidden', 'true');
  LIGHTS.forEach((l, i) => {
    const s = document.createElement('span');
    Object.assign(s.style, { left: l.left, top: l.top, background: `radial-gradient(closest-side, ${colors[i]}, transparent)`, opacity: intensity, animationDuration: `${duration * l.pace}s`, animationDelay: `${duration * l.start}s` });
    wrap.append(s);
  });
  host.classList.add('aurora'); host.prepend(wrap);
  if ('IntersectionObserver' in window) new IntersectionObserver(([e]) => wrap.querySelectorAll('span').forEach(s => { s.style.animationPlayState = e.isIntersecting ? 'running' : 'paused' }), { rootMargin: '200px' }).observe(host);
}
