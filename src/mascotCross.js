/** @file The cross the RusMarble girl pulls out: she raises it, then prays holding it. */

import { MASCOT_CROSS_SHEET } from './mascotArt.js';

const FRAMES = 10;
/** [frame of the sheet, ms] */
const RAISE = [[0, 70], [1, 55], [2, 50], [3, 110]];
const SHINE = [[4, 130], [5, 130], [6, 130], [5, 130]];
const LOWER = [[7, 110]];
const PRAY = [[8, 650], [9, 650]];
const PUT_AWAY = [[7, 70], [2, 60], [1, 60], [0, 70]];

const lengthOf = (steps) => steps.reduce((sum, [, ms]) => sum + ms, 0);

/** Whole frames only, held for their time: nothing is blended or scaled. */
const toKeyframes = (steps) => {
  const total = lengthOf(steps);
  let elapsed = 0;
  const keyframes = steps.map(([frame, ms]) => {
    const offset = elapsed / total;
    elapsed += ms;
    return { visibility: 'visible', backgroundPosition: `${(frame / (FRAMES - 1)) * 100}% 0`, offset, easing: 'steps(1, end)' };
  });
  return [...keyframes, { ...keyframes[keyframes.length - 1], offset: 1 }];
};

/** @param {HTMLElement} host - Her portrait; it has to be positioned */
export const createCross = (host) => {
  const layer = document.createElement('div');
  Object.assign(layer.style, {
    position: 'absolute', inset: '0', pointerEvents: 'none', imageRendering: 'pixelated', visibility: 'hidden',
    backgroundImage: `url("${MASCOT_CROSS_SHEET}")`, backgroundSize: `${FRAMES * 100}% 100%`,
  });
  host.append(layer);
  let shown = '';

  const play = (once, loop) => {
    layer.getAnimations().forEach((animation) => animation.cancel());
    if (once) layer.animate(toKeyframes(once), { duration: lengthOf(once) });
    if (loop) layer.animate(toKeyframes(loop), { duration: lengthOf(loop), delay: once ? lengthOf(once) : 0, iterations: Infinity });
  };

  return {
    /** @param {'' | 'raised' | 'praying'} next */
    show(next) {
      if (next === shown) return;
      const isStill = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (isStill) play(null, next === 'raised' ? [[3, 1000]] : next && [[8, 1000]]);
      else if (next === 'raised') play(RAISE, SHINE);
      else if (next === 'praying') play(LOWER, PRAY);
      else play(PUT_AWAY, null);
      shown = next;
    },
  };
};
