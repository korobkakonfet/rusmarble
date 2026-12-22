/** @file Flag drawings in the style of wplace's own flag emojis (Noto): the same wave, outline, shaded edge
 * and left-to-right colour gradients. Everything is laid out on a flat flag (`u` along the fly, `v` down
 * the hoist, both 0..1) and bent by `wave()`. The numbers were fitted to the Noto glyphs, so a flag drawn
 * 1.248em wide and centred on the text covers the emoji exactly.
 * @since 0.87.173
 */

const VIEW_WIDTH = 125;
const VIEW_HEIGHT = 94;
const LEFT = 4.63;
const WIDTH = 115.7;
const TOP = 9.04;
const HEIGHT = 79.1;
const WAVE = [3.66, -15.34, 15.34, -3.66]; // Cubic Bezier offsets of every horizontal line

/** Vertical offset of the cloth at `u`. */
const wave = (u) => {
  const w = 1 - u;
  return WAVE[0] * w * w * w + 3 * WAVE[1] * w * w * u + 3 * WAVE[2] * w * u * u + WAVE[3] * u * u * u;
};
const waveSlope = (u) => {
  const w = 1 - u;
  return 3 * ((WAVE[1] - WAVE[0]) * w * w + 2 * (WAVE[2] - WAVE[1]) * w * u + (WAVE[3] - WAVE[2]) * u * u);
};
const point = (x, y) => `${+x.toFixed(1)} ${+y.toFixed(1)}`;
const at = (u, v) => point(LEFT + WIDTH * u, TOP + HEIGHT * v + wave(u));

/** A straight line of the flat flag from (u0, v0) to (u1, v1), bent: `x y C ...`. */
const line = (u0, v0, u1, v1) => {
  const du = (u1 - u0) / 3;
  const dv = (v1 - v0) / 3;
  const y = (u, v, bend) => TOP + HEIGHT * v + bend;
  return `${at(u0, v0)}C${point(LEFT + WIDTH * (u0 + du), y(0, v0 + dv, wave(u0) + waveSlope(u0) * du))} `
    + `${point(LEFT + WIDTH * (u1 - du), y(0, v1 - dv, wave(u1) - waveSlope(u1) * du))} ${at(u1, v1)}`;
};
/** A rectangle of the flat flag, bent. */
const area = (v0, v1, u0 = 0, u1 = 1) => `M${line(u0, v0, u1, v0)}L${line(u1, v1, u0, v1)}z`;

/** Bends an absolute M/L/C/z path drawn around (0, 0) and puts it at (u, v). */
const place = (path, u, v, scale, flip = 1) => path.replace(/(-?[\d.]+)[ ,]?(-?[\d.]+)/g, (_, x, y) => {
  const px = u + (flip * scale * Number(x)) / WIDTH;
  return ` ${at(px, v + (scale * Number(y)) / HEIGHT)}`;
});

const polygon = (points) => `M${points.map(([x, y]) => point(x, y)).join('L')}z`;
const polar = (radius, degrees) => [radius * Math.cos((degrees * Math.PI) / 180), radius * Math.sin((degrees * Math.PI) / 180)];

/** Fill colours as [hoist, fly]: Noto's flags get darker towards the fly. */
const COLORS = {
  white: ['fff', 'fff'],
  red: ['d92f22', 'c81d13'],
  sovietRed: ['dc2118', 'bf120d'],
  blue: ['0046af', '002e99'],
  azure: ['1d9be2', '0878bd'],
  green: ['1f9a45', '0b7a2e'],
  yellow: ['fdca30', 'f3b41c'],
  gold: ['ffd835', 'fbc51f'],
  black: ['1f1a17', '1f1a17'],
};
const fill = (color, path) => `<path fill="url(#${color})" d="${path}"/>`;
const stroke = (color, width, path) => `<path stroke="url(#${color})" stroke-width="${width}" d="${path}"/>`;
const FIELD = area(0, 1);

/** Wraps a drawing into the flag outline with the shaded edge. */
const svg = (body) => {
  const gradients = Object.entries(COLORS)
    .filter(([name]) => body.includes(`url(#${name})`))
    .map(([name, [hoist, fly]]) => `<linearGradient id="${name}"><stop stop-color="#${hoist}"/><stop offset="1" stop-color="#${fly}"/></linearGradient>`)
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}"><clipPath id="c"><path d="${FIELD}"/></clipPath>${gradients}`
    + `<g clip-path="url(#c)" fill="none">${body}<path stroke="#000" stroke-opacity=".2" stroke-width="8" d="${FIELD}"/></g></svg>`;
};

/* Imperial eagle: right half, crown, shield */
const EAGLE_HALF = 'M0 -10L2 -10C2 -15 4 -18 7 -18C9.5 -18 10.5 -16.5 13 -15L9.5 -14C8 -13 7.5 -11 8 -9C11 -9 12 -13 15 -16L17 -13L20 -14L20 -10L23 -9L21 -5.5L23 -3L20 -1L21 3L17 3L17 7L13 5.5L11 9L8 6L6 9L12 13L9 14L10 17L6 15L4 12L7 21L3 19.5L0 23z';
const EAGLE_CROWN = 'M-3.5 -18L-4.5 -23L-1.7 -21L0 -24.5L1.7 -21L4.5 -23L3.5 -18z';
const EAGLE_SHIELD = 'M-4 -6L4 -6L4 1C4 4 1.5 5 0 6C-1.5 5 -4 4 -4 1z';

/* Hammer and sickle under a star, about 22 wide, from -22 to 12 */
const SICKLE = (() => {
  const outer = [];
  const inner = [];
  for (let step = 0; step <= 14; step++) {
    const angle = -105 + (step * 235) / 14;
    outer.push(polar(10, angle));
    inner.unshift(polar(10 - 3.6 * Math.sin(Math.PI * Math.min(0.72, (step / 14) * 0.85)), angle));
  }
  return polygon([...outer, ...inner]) + polygon([[-7.2, 5], [-4.6, 7.6], [-9.4, 12], [-12, 9.4]]);
})();
const HAMMER = polygon([[-4.6, -2.6], [-2.6, -4.6], [11.4, 9.4], [9.4, 11.4]])
  + polygon([[-10, -2.4], [-2.4, -10], [0.8, -6.8], [-6.8, 0.8]]);
const star = (radius, y = 0) => polygon(Array.from({ length: 10 }, (_, i) => {
  const [px, py] = polar(i % 2 ? radius * 0.42 : radius, -90 + i * 36);
  return [px, py + y];
}));
const emblem = (u, v, scale, color = 'gold') => fill(color, place(SICKLE + HAMMER + star(5.4, -17), u, v, scale));
const EMBLEM_LARGE = emblem(0.2, 0.37, 0.95); // Red field of two thirds or more
const EMBLEM_SMALL = emblem(0.17, 0.25, 0.68); // Narrow red band above a middle stripe

/** Horizontal stripes on a red field: [color, v0, v1]. */
const soviet = (stripes, mark = EMBLEM_LARGE) => svg(
  fill('sovietRed', FIELD) + stripes.map(([color, v0, v1]) => fill(color, area(v0, v1))).join('') + mark
);
/** A rippled line along the fly. */
const ripple = (v, amplitude, phase = 0) => Array.from({ length: 73 }, (_, i) => (
  at(i / 72, v + amplitude * Math.sin((i / 72) * 6 * 2 * Math.PI + phase))
));
const rippledArea = (v0, v1, amplitude) => `M${ripple(v0, amplitude).join('L')}L${ripple(v1, amplitude).reverse().join('L')}z`;
const rippledLine = (v, amplitude) => `M${ripple(v, amplitude).join('L')}`;

/* Austria-Hungary: a crowned shield, 22 wide, from -23 to 15 */
const SHIELD = 'M-11 -12L11 -12L11 3C11 9 5 12 0 15C-5 12 -11 9 -11 3z';
const SHIELD_FRAME = 'M-12.4 -13.4L12.4 -13.4L12.4 3.2C12.4 10 6 13.4 0 16.6C-6 13.4 -12.4 10 -12.4 3.2z';
const SHIELD_CROWN = 'M-7 -13.5L-9 -20L-4.5 -18L0 -23L4.5 -18L9 -20L7 -13.5z';
const bar = (x0, y0, x1, y1) => polygon([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);

const DRAWINGS = {
  /** The 1914 imperial flag: tricolor, black eagle on a yellow canton. */
  'ru-imperial': () => {
    const canton = (HEIGHT * 2) / 3 / WIDTH;
    const [u, v, scale] = [canton / 2 + 0.007, 1 / 3 + 0.01, 0.88];
    return svg(fill('white', FIELD) + fill('blue', area(1 / 3, 1)) + fill('red', area(2 / 3, 1))
      + fill('yellow', area(0, 2 / 3, 0, canton))
      + fill('black', place(EAGLE_HALF, u, v, scale) + place(EAGLE_HALF, u, v, scale, -1) + place(EAGLE_CROWN, u, v, scale))
      + fill('red', place(EAGLE_SHIELD, u, v, scale)));
  },
  /** Novorossiya: red, white-edged blue saltire. */
  'ua-novorossiya': () => {
    const saltire = `M${line(0, 0, 1, 1)}M${line(0, 1, 1, 0)}`;
    return svg(fill('red', FIELD) + stroke('white', 23, saltire) + stroke('blue', 15, saltire));
  },
  /** Austria-Hungary (1869-1918): the Austrian and Hungarian stripes joined, with both crowned shields. */
  'hu-austria-hungary': () => {
    const put = (color, path, u) => fill(color, place(path, u, 0.52, 1));
    const [austria, hungary] = [0.29, 0.71];
    const frame = (u) => put('gold', SHIELD_FRAME + SHIELD_CROWN, u);
    return svg(fill('red', FIELD) + fill('white', area(1 / 3, 2 / 3)) + fill('green', area(2 / 3, 1, 0.5, 1))
      + frame(austria) + put('red', SHIELD, austria) + put('white', bar(-11, -4, 11, 4), austria)
      + frame(hungary) + put('red', SHIELD, hungary)
      + put('white', bar(-11, -8.5, 0, -5) + bar(-11, -1.5, 0, 2) + 'M-9.8 6.5L0 6.5L0 10L-6.6 10z', hungary)
      + put('green', 'M0 15L0 8C3 4.5 7 4.5 10 7.5C8 11 4 13 0 15z', hungary)
      + put('white', bar(4.3, -10, 6.7, 6.5) + bar(2.4, -7.5, 8.6, -5.2) + bar(1.4, -2.6, 9.6, -0.3), hungary));
  },

  /* The last flags of the Soviet republics (1949-1991) */
  'su-ru': () => svg(fill('sovietRed', FIELD) + fill('azure', area(0, 1, 0, 0.14)) + emblem(0.32, 0.37, 0.95)),
  'su-ua': () => soviet([['azure', 2 / 3, 1]]),
  'su-by': () => {
    const rhombs = [0.1, 0.3, 0.5, 0.7, 0.9];
    const rhomb = (radius) => rhombs.map((v) => place(polygon([[0, -radius * 1.25], [radius, 0], [0, radius * 1.25], [-radius, 0]]), 0.075, v, 1)).join('');
    return svg(fill('sovietRed', FIELD) + fill('green', area(2 / 3, 1)) + fill('sovietRed', area(0, 1, 0, 0.14))
      + fill('white', area(0, 1, 0.13, 0.145) + rhomb(6)) + fill('sovietRed', rhomb(2.6)) + emblem(0.32, 0.37, 0.95));
  },
  'su-md': () => soviet([['green', 3 / 8, 5 / 8]], EMBLEM_SMALL),
  'su-ee': () => svg(fill('sovietRed', FIELD) + fill('white', rippledArea(0.6, 0.88, 0.022)) + fill('azure', rippledArea(0.64, 0.84, 0.022))
    + stroke('white', 2.6, rippledLine(0.74, 0.022)) + EMBLEM_LARGE),
  'su-lv': () => svg(fill('sovietRed', FIELD) + fill('white', rippledArea(0.67, 1.1, 0.022)) + fill('blue', rippledArea(0.73, 1.1, 0.022))
    + stroke('white', 3.6, rippledLine(0.86, 0.022)) + EMBLEM_LARGE),
  'su-lt': () => soviet([['white', 8 / 12, 9 / 12], ['green', 9 / 12, 1]]),
  'su-ge': () => {
    const [u, v] = [0.25, 0.36];
    const rays = Array.from({ length: 24 }, (_, i) => polygon([polar(14.5, i * 15 - 3.5), polar(22, i * 15), polar(14.5, i * 15 + 3.5)])).join('');
    const disc = polygon(Array.from({ length: 36 }, (_, i) => polar(13.4, i * 10)));
    return svg(fill('sovietRed', FIELD) + fill('azure', area(v - 0.085, v + 0.085, u + 0.2, 1)) + fill('azure', place(rays + disc, u, v, 1))
      + emblem(u, v + 0.04, 0.62, 'sovietRed'));
  },
  'su-am': () => soviet([['blue', 3 / 8, 5 / 8]], EMBLEM_SMALL),
  'su-az': () => soviet([['blue', 3 / 4, 1]]),
  'su-kz': () => soviet([['azure', 6 / 9, 8 / 9]]),
  'su-kg': () => soviet([['blue', 0.36, 0.64], ['white', 0.475, 0.525]], EMBLEM_SMALL),
  'su-uz': () => soviet([['white', 0.375, 0.625], ['azure', 0.405, 0.595]], EMBLEM_SMALL),
  'su-tj': () => soviet([['white', 0.5, 0.7], ['green', 0.7, 0.8]], emblem(0.18, 0.31, 0.84)),
  'su-tm': () => soviet([['azure', 0.38, 0.47], ['azure', 0.54, 0.63]], EMBLEM_SMALL),
};

/** The flag as a `data:` URI (safe inside `url("...")`).
 * @param {string} key - A key of `DRAWINGS`
 * @returns {string}
 */
export const getFlagArt = (key) => `data:image/svg+xml,${encodeURIComponent(DRAWINGS[key]())}`;
