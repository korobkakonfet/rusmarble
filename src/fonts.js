// Fonts bundled into the userscript. esbuild inlines `.woff2` imports as data: URLs
// (see the `loader` option in build/build.js), so no network request is needed.
// They are lossless WOFF2 copies of the .ttf originals next to them, at about a sixth of the size.
import ruxpixelPantinUrl from './fonts/RuxpixelPantin.woff2';
import ruspixelPantin2Url from './fonts/RuspixelPantin2.woff2';

/** Font families registered by the userscript, usable via `font-family` in CSS. */
export const BUNDLED_FONTS = [
  { family: 'RuxpixelPantin', url: ruxpixelPantinUrl, format: 'woff2' },
  { family: 'RuspixelPantin2', url: ruspixelPantin2Url, format: 'woff2' },
];

/** Builds the `@font-face` rules for every bundled font.
 * @returns {string} CSS text to pass to GM.addStyle
 */
export function buildFontFaceCss() {
  return BUNDLED_FONTS.map(({ family, url, format }) =>
    `@font-face{font-family:"${family}";src:url("${url}") format("${format}");font-weight:normal;font-style:normal;font-display:swap;}`
  ).join('\n');
}
