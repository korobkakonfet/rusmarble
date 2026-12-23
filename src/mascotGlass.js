/** @file The pane of glass in front of the RusMarble girl: her fist, the cracks, and the shards.
 *
 * Works in any square element of 60 art pixels a side, whatever its size on the screen.
 */

import { MASCOT_FIST_SHEET, MASCOT_GLASS_SHEET } from './mascotArt.js';

const ART_SIZE = 60;
/** Crack levels: 1-3 are cracks, 4 is a broken pane with only its rim left. */
const BROKEN = 4;
/** How long each frame of the punch stays: a fast swing, a held hit, a calmer way back. */
const PUNCH_FRAMES_MS = [50, 45, 40, 35, 60, 80, 150, 55, 55, 55];
/** The frame that lands. */
const HIT_FRAME = 4;
const PUNCH_MS = PUNCH_FRAMES_MS.reduce((sum, ms) => sum + ms, 0);
const SWING_MS = PUNCH_FRAMES_MS.slice(0, HIT_FRAME).reduce((sum, ms) => sum + ms, 0);
const SHARDS = 18;

const makeLayer = (style) => {
  const layer = document.createElement('div');
  Object.assign(layer.style, { position: 'absolute', pointerEvents: 'none', imageRendering: 'pixelated', ...style });
  return layer;
};

/** Cuts the pane into pixelated pieces, each made of the points nearest to its centre. */
const cutShards = () => {
  const centers = Array.from({ length: SHARDS }, () => [Math.random() * ART_SIZE, Math.random() * ART_SIZE]);
  const pieces = centers.map(() => []);
  for (let y = 0; y < ART_SIZE; y += 1) {
    for (let x = 0; x < ART_SIZE; x += 1) {
      let nearest = 0;
      let best = Infinity;
      centers.forEach(([centerX, centerY], index) => {
        const distance = (centerX - x) ** 2 + (centerY - y) ** 2;
        if (distance < best) { best = distance; nearest = index; }
      });
      pieces[nearest].push([x, y]);
    }
  }
  return pieces.filter((piece) => piece.length > 12);
};

/** @param {HTMLElement} host - Her portrait; it has to be positioned */
export const createGlass = (host) => {
  const cracks = makeLayer({
    inset: '0', display: 'none', backgroundImage: `url("${MASCOT_GLASS_SHEET}")`, backgroundSize: '400% 100%',
  });
  const fist = makeLayer({
    inset: '0', visibility: 'hidden', backgroundImage: `url("${MASCOT_FIST_SHEET}")`, backgroundSize: `${PUNCH_FRAMES_MS.length * 100}% 100%`,
  });
  host.append(cracks, fist);
  let level = 0;
  let target = 0; // differs from `level` while the fist is on its way
  let timer = 0;

  const isStill = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const paint = () => {
    cracks.style.display = level ? '' : 'none';
    cracks.style.backgroundPosition = `${((level - 1) / 3) * 100}% 0`;
  };

  const shake = (reach) => host.animate(
    [[0, 0], [0, 1], [0, -0.7], [0.4, 0.4], [-0.2, -0.2], [0, 0]].map(([x, y]) => ({
      transform: `translate(${Math.round(x * reach)}px, ${Math.round(y * reach)}px)`,
      easing: 'steps(1, end)',
    })),
    { duration: 240 },
  );

  const shatter = () => {
    const box = host.getBoundingClientRect();
    if (!box.width) return;
    const pixel = box.width / ART_SIZE;
    const reach = Math.max(1, pixel * 0.6); // how far they fly, for a larger portrait
    // On the page, not in the portrait, which would clip them.
    const flight = makeLayer({ position: 'fixed', left: `${box.left}px`, top: `${box.top}px`, zIndex: '9051' });
    flight.setAttribute('aria-hidden', 'true');
    let longest = 0;
    for (const piece of cutShards()) {
      const left = Math.min(...piece.map(([x]) => x));
      const top = Math.min(...piece.map(([, y]) => y));
      const width = Math.max(...piece.map(([x]) => x)) - left + 1;
      const height = Math.max(...piece.map(([, y]) => y)) - top + 1;
      const own = new Set(piece.map(([x, y]) => y * ART_SIZE + x));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      Object.assign(canvas.style, {
        position: 'absolute', left: `${left * pixel}px`, top: `${top * pixel}px`, width: `${width * pixel}px`,
        height: `${height * pixel}px`, maxWidth: 'none', imageRendering: 'pixelated', opacity: '0',
      });
      const context = canvas.getContext('2d');
      for (const [x, y] of piece) {
        const isLit = !own.has((y - 1) * ART_SIZE + x) || (x > 0 && !own.has(y * ART_SIZE + x - 1));
        const isDark = !own.has((y + 1) * ART_SIZE + x) || !own.has(y * ART_SIZE + x + 1);
        context.fillStyle = isLit ? '#ffffff' : isDark ? '#5b74c8' : (x + y) % 11 < 3 ? 'rgba(255,255,255,.85)' : 'rgba(178,198,255,.7)';
        context.fillRect(x - left, y - top, 1, 1);
      }
      flight.append(canvas);
      const awayX = left + width / 2 - ART_SIZE / 2 + (Math.random() - 0.5) * 12;
      const awayY = top + height / 2 - ART_SIZE / 2;
      const spin = (Math.random() - 0.5) * 540;
      const duration = 900 + Math.random() * 500;
      longest = Math.max(longest, duration);
      canvas.animate(Array.from({ length: 13 }, (_, index) => {
        const t = index / 12;
        const x = awayX * 5 * t * reach;
        const y = (awayY * 3 * t - 60 * t + 330 * t * t) * reach;
        return {
          transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${(spin * t).toFixed(0)}deg) scale(${(1 + 0.7 * t).toFixed(2)})`,
          opacity: t < 0.75 ? 1 : (1 - t) * 4,
        };
      }), { duration });
    }
    document.body.append(flight);
    setTimeout(() => flight.remove(), longest + 50);
  };

  const hit = (next) => {
    level = next;
    paint();
    shake(next === BROKEN ? 6 : 4);
    if (next === BROKEN) shatter();
  };

  return {
    /** Brings the pane to a crack level, 0 for a whole one.
     * @param {number} next
     * @param {boolean} [isStruck] - she does it herself, with her fist
     */
    show(next, isStruck = false) {
      if (next === target) return;
      target = next;
      clearTimeout(timer);
      fist.getAnimations().forEach((animation) => animation.cancel());
      host.classList.remove('rm-is-punching');
      if (!isStruck || next <= level || isStill()) {
        level = next;
        paint();
        return;
      }
      // Whole frames only: nothing is scaled or blended, so every one stays crisp.
      let elapsed = 0;
      const frames = PUNCH_FRAMES_MS.map((ms, index) => {
        const keyframe = {
          visibility: 'visible',
          backgroundPosition: `${(index / (PUNCH_FRAMES_MS.length - 1)) * 100}% 0`,
          offset: elapsed / PUNCH_MS,
          easing: 'steps(1, end)',
        };
        elapsed += ms;
        return keyframe;
      });
      frames.push({ ...frames[frames.length - 1], offset: 1 });
      // She holds still for the punch, so only the arm moves.
      host.classList.add('rm-is-punching');
      fist.animate(frames, { duration: PUNCH_MS }).onfinish = () => host.classList.remove('rm-is-punching');
      timer = setTimeout(() => hit(next), SWING_MS);
    },
  };
};
