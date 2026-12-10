// Small animation helpers. Every one of them does nothing when the visitor
// has asked their system for reduced motion.

export function reducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const EASE_OUT = 'cubic-bezier(.2, .8, .2, 1)';

// A quick "boing": grow a little and settle back.
export function pop(el, scale = 1.18) {
  if (!el || reducedMotion()) return;
  el.animate([{ transform: 'scale(1)' }, { transform: `scale(${scale})` }, { transform: 'scale(1)' }],
    { duration: 380, easing: EASE_OUT });
}

// A soft glow ring that fades out, to say "this just changed".
export function glow(el) {
  if (!el || reducedMotion()) return;
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#257de0';
  el.animate([
    { boxShadow: `0 0 0 0 ${accent}b3` },
    { boxShadow: `0 0 0 10px ${accent}00` },
  ], { duration: 700, easing: 'ease-out' });
}

// A floating copy of `el`, fixed on screen at `rect`, for flight animations.
function ghostOf(el, rect, background = getComputedStyle(el).backgroundColor) {
  const ghost = el.cloneNode(true);
  ghost.classList.add('ghost');
  ghost.setAttribute('aria-hidden', 'true'); // a moving copy: screen readers already have the real one
  Object.assign(ghost.style, {
    position: 'fixed',
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    margin: '0',
    zIndex: '60',
    pointerEvents: 'none',
    background,
  });
  document.body.append(ghost);
  return ghost;
}

// Land every flight still in the air. The ghosts live on <body>, so without this they
// would keep flying over the next chapter after a route change.
export function stopFlights() {
  for (const ghost of document.querySelectorAll('body > .ghost')) {
    ghost.getAnimations().forEach((anim) => anim.cancel()); // oncancel lands it
    ghost.remove();
  }
}

// Make `toEl` look like it flew out of `fromEl` and landed in its place.
export function flyFrom(fromEl, toEl, { delay = 0, duration = 560 } = {}) {
  if (!fromEl || !toEl || reducedMotion()) return;
  const a = fromEl.getBoundingClientRect();
  const b = toEl.getBoundingClientRect();
  if (!a.width || !b.width || b.top > window.innerHeight || b.bottom < 0) return;
  const ghost = ghostOf(toEl, b);
  toEl.style.visibility = 'hidden';
  const dx = a.left + a.width / 2 - (b.left + b.width / 2);
  const dy = a.top + a.height / 2 - (b.top + b.height / 2);
  const anim = ghost.animate([
    { transform: `translate(${dx}px, ${dy}px) scale(.9)`, opacity: 0 },
    { transform: `translate(${dx}px, ${dy}px) scale(1.2)`, opacity: 1, offset: 0.15 },
    { transform: `translate(${dx * 0.35}px, ${dy * 0.35 - 24}px) scale(1.15)`, offset: 0.6 },
    { transform: 'none', opacity: 1 },
  ], { duration, delay, easing: EASE_OUT, fill: 'backwards' });
  const land = () => {
    ghost.remove();
    toEl.style.visibility = '';
  };
  anim.onfinish = () => {
    land();
    glow(toEl);
  };
  anim.oncancel = land;
}

// Roll the number shown in `el` from `from` to `to`.
export function countUp(el, from, to, format, duration = 650) {
  if (reducedMotion() || from === to || !Number.isFinite(from)) {
    el.textContent = format(to);
    return;
  }
  const start = performance.now();
  const tick = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - (1 - t) ** 3;
    el.textContent = format(from + (to - from) * eased);
    if (t < 1 && el.isConnected) requestAnimationFrame(tick);
  };
  el.textContent = format(from);
  requestAnimationFrame(tick);
}

// Re-render a row of token chips so that chips glide to their new places, and
// chips that were glued together visibly slide into one. Each chip must carry
// data-start and data-end: the slice of the text it covers.
export function morphChips(container, render) {
  const before = [...container.querySelectorAll('.tok[data-start]')].map((el) => ({
    el,
    start: Number(el.dataset.start),
    end: Number(el.dataset.end),
    rect: el.getBoundingClientRect(),
    background: getComputedStyle(el).backgroundColor, // read now: the chip is about to leave the page
  }));
  render();
  if (reducedMotion() || !before.length) return;
  for (const el of container.querySelectorAll('.tok[data-start]')) {
    const start = Number(el.dataset.start);
    const end = Number(el.dataset.end);
    const parts = before.filter((o) => o.start >= start && o.end <= end);
    if (!parts.length) continue;
    const now = el.getBoundingClientRect();
    if (parts.length === 1) {
      // same chip, maybe in a new place: slide it there
      const dx = parts[0].rect.left - now.left;
      const dy = parts[0].rect.top - now.top;
      if (dx || dy) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 420, easing: EASE_OUT });
      continue;
    }
    // glued chip: the old pieces slide together, then the new chip snaps in
    el.style.opacity = '0';
    let landed = 0;
    for (const part of parts) {
      const ghost = ghostOf(part.el, part.rect, part.background);
      const targetLeft = now.left + ((part.start - start) / (end - start)) * now.width;
      const anim = ghost.animate([
        { transform: 'none' },
        { transform: `translate(${targetLeft - part.rect.left}px, ${now.top - part.rect.top}px)` },
      ], { duration: 380, easing: 'cubic-bezier(.6, 0, .4, 1)' });
      anim.onfinish = anim.oncancel = () => {
        ghost.remove();
        if (++landed === parts.length) {
          el.style.opacity = '';
          pop(el, 1.25);
          glow(el);
        }
      };
    }
  }
}
