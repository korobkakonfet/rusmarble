/** @file Line icons for RusMarble's own controls.
 *
 * They replace the emoji the buttons used to carry: emoji are drawn by the OS, ignore the theme's
 * colours and look different on every machine. These take `currentColor` and the `em` size of the
 * control they sit in. Drawn on a 16px grid.
 */

const PATHS = {
  teleport: '<path d="M14 2 7.2 8.8M14 2 9.6 14 7.2 8.8 2 6.4z"/>',
  pin: '<path d="M8 14.2S12.8 10 12.8 6.4a4.8 4.8 0 0 0-9.6 0C3.2 10 8 14.2 8 14.2z"/><circle cx="8" cy="6.4" r="1.6"/>',
  sync: '<path d="M13.6 6.4A5.9 5.9 0 0 0 3 5M2.4 9.6A5.9 5.9 0 0 0 13 11M2.6 2v3.2h3.2M13.4 14v-3.2h-3.2"/>',
  palette: '<path d="M8 2a6 6 0 1 0 0 12c1.2 0 1.6-.8 1.3-1.7-.4-1.2.3-2.1 1.5-2.1h1.4c1 0 1.8-.8 1.8-1.9C14 4.7 11.4 2 8 2z"/><path d="M5 8.2h.01M6.4 5.2h.01M9.8 5h.01" stroke-width="2"/>',
  ruler: '<path d="M10.7 1.8 14.2 5.3 5.3 14.2 1.8 10.7zM4.4 8.1l1.3 1.3M6.6 5.9l2 2M8.8 3.7l1.3 1.3"/>',
  history: '<path d="M2.4 5.6A6 6 0 1 1 2 8.6M2.2 2.4v3.4h3.4M8 4.8V8l2.3 1.5"/>',
  globe: '<circle cx="8" cy="8" r="6"/><path d="M2 8h12M8 2c1.9 1.8 2.6 3.8 2.6 6S9.9 12.2 8 14c-1.9-1.8-2.6-3.8-2.6-6S6.1 3.8 8 2z"/>',
  trash: '<path d="M2.6 4.2h10.8M6 4.2V2.4h4v1.8M4 4.2l.6 9.4h6.8l.6-9.4M6.7 7v4M9.3 7v4"/>',
  move: '<path d="M8 1.8v12.4M1.8 8h12.4M6.2 3.6 8 1.8l1.8 1.8M6.2 12.4 8 14.2l1.8-1.8M3.6 6.2 1.8 8l1.8 1.8M12.4 6.2 14.2 8l-1.8 1.8"/>',
  grip: '<path d="M6 3.5h.01M10 3.5h.01M6 8h.01M10 8h.01M6 12.5h.01M10 12.5h.01" stroke-width="2"/>',
  toTop: '<path d="M3 2.4h10M8 13.6V5.6M4.6 8.8 8 5.4l3.4 3.4"/>',
  star: '<path d="m8 1.9 1.9 3.9 4.2.6-3 3 .7 4.2L8 11.6l-3.8 2 .7-4.2-3-3 4.2-.6z"/>',
  play: '<path d="M4.8 2.8v10.4L13 8z" fill="currentColor"/>',
  pause: '<path d="M5.4 3v10M10.6 3v10" stroke-width="2.4"/>',
  stepBack: '<path d="M10 3 5 8l5 5"/>',
  stepForward: '<path d="m6 3 5 5-5 5"/>',
  skipBack: '<path d="M8 3 3 8l5 5M13 3 8 8l5 5"/>',
  skipForward: '<path d="m8 3 5 5-5 5M3 3l5 5-5 5"/>',
  cloud: '<path d="M4.6 12.8a3 3 0 0 1-.4-6 4 4 0 0 1 7.7 1 2.6 2.6 0 0 1-.3 5z"/>',
  check: '<path d="M2.8 8.6 6.2 12l7-8"/>',
};

/** @param {keyof typeof PATHS} name
 * @returns {string} An inline SVG, for `innerHTML` */
export const uiIcon = (name) => `<svg class="rm-icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name] ?? ''}</svg>`;
