/** @file Draws other flags in place of some of wplace's flag emojis. The settings:
 * - historical flags (on by default): 🇷🇺 as the 1914 imperial flag, 🇺🇦 as the Novorossiya flag;
 * - Austria-Hungary (off by default): 🇭🇺 as the Austro-Hungarian flag;
 * - Soviet flags (off by default): every post-Soviet country as its Soviet republic.
 * The historical and the Soviet flags exclude each other: turning one on turns the other off.
 * wplace draws flags as emoji text in `.font-flag` elements (or in plain spans inside one). The ones
 * holding exactly such an emoji are only tagged with a data attribute: the text stays as it is (Svelte owns
 * it, and ownedFlagGlow.js reads it), overlay.css hides the glyph and the flag is painted in its place.
 * @since 0.87.173
 */

import { getFlagArt } from './flagArt.js';

/** Emoji -> key of the drawing in flagArt.js */
const HISTORICAL_FLAGS = [
  ['🇷🇺', 'ru-imperial'],
  ['🇺🇦', 'ua-novorossiya'],
];
const AUSTRIA_HUNGARY_FLAGS = [
  ['🇭🇺', 'hu-austria-hungary'],
];
const SOVIET_FLAGS = [
  ['🇷🇺', 'su-ru'], ['🇺🇦', 'su-ua'], ['🇧🇾', 'su-by'], ['🇲🇩', 'su-md'], ['🇪🇪', 'su-ee'],
  ['🇱🇻', 'su-lv'], ['🇱🇹', 'su-lt'], ['🇬🇪', 'su-ge'], ['🇦🇲', 'su-am'], ['🇦🇿', 'su-az'],
  ['🇰🇿', 'su-kz'], ['🇰🇬', 'su-kg'], ['🇺🇿', 'su-uz'], ['🇹🇯', 'su-tj'], ['🇹🇲', 'su-tm'],
];
const FLAG_SELECTOR = '.font-flag, .font-flag > span';
const ATTRIBUTE = 'data-rm-flag-swap';

/** @type {Map<string, string>} */
let swaps = new Map();
/** Drawings that already have their CSS rule. */
const drawn = new Set();
let styleElement = null;
let observer = null;
let scheduled = false;

/** Adds the drawing's CSS rule the first time the flag is seen. */
function ensureDrawn(key) {
  if (drawn.has(key)) {return;}
  drawn.add(key);
  styleElement ??= document.head.appendChild(document.createElement('style'));
  styleElement.append(`[${ATTRIBUTE}="${key}"]::after{background-image:url("${getFlagArt(key)}")}\n`);
}

function scan() {
  scheduled = false;
  for (const element of document.querySelectorAll(FLAG_SELECTOR)) {
    const key = element.firstElementChild ? undefined : swaps.get(element.textContent.trim());
    if (key) {
      ensureDrawn(key);
      if (element.getAttribute(ATTRIBUTE) !== key) {element.setAttribute(ATTRIBUTE, key);}
    } else if (element.hasAttribute(ATTRIBUTE)) {
      element.removeAttribute(ATTRIBUTE);
    }
  }
}

function schedule() {
  if (scheduled) {return;}
  scheduled = true;
  requestAnimationFrame(scan);
}

/** Whether the historical flags are on. Never together with the Soviet ones, also when both were saved as on.
 * @param {{historicalFlagsEnabled?: boolean, sovietFlagsEnabled?: boolean}} [settings] - The user settings
 */
export const areHistoricalFlagsEnabled = (settings) => (
  settings?.historicalFlagsEnabled !== false && settings?.sovietFlagsEnabled !== true
);

/** Applies the flag settings; call it again whenever one of them changes.
 * @param {{historicalFlagsEnabled?: boolean, austriaHungaryFlagEnabled?: boolean, sovietFlagsEnabled?: boolean}} [settings] - The user settings
 */
export function applyFlagSwap(settings) {
  swaps = new Map([
    ...(areHistoricalFlagsEnabled(settings) ? HISTORICAL_FLAGS : []),
    ...(settings?.austriaHungaryFlagEnabled === true ? AUSTRIA_HUNGARY_FLAGS : []),
    ...(settings?.sovietFlagsEnabled === true ? SOVIET_FLAGS : []),
  ]);
  if (swaps.size && !observer) {
    observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  } else if (!swaps.size && observer) {
    observer.disconnect();
    observer = null;
  }
  schedule();
}
