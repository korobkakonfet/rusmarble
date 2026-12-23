// Fonts bundled into the userscript. esbuild inlines `.woff2` imports as data: URLs
// (see the `loader` option in build/build.js), so no network request is needed.
// The two Pantin fonts are lossless WOFF2 copies of the .ttf originals next to them, at about a
// sixth of the size. The fonts in fonts/open are cut-down open-source ones; see OFL.txt there.
import ruxpixelPantinUrl from './fonts/RuxpixelPantin.woff2';
import ruspixelPantin2Url from './fonts/RuspixelPantin2.woff2';
import onestLatin from './fonts/open/onest-latin.woff2';
import onestCyrillic from './fonts/open/onest-cyrillic.woff2';
import nunitoLatin from './fonts/open/nunito-latin.woff2';
import nunitoCyrillic from './fonts/open/nunito-cyrillic.woff2';
import unboundedLatin from './fonts/open/unbounded-latin.woff2';
import unboundedCyrillic from './fonts/open/unbounded-cyrillic.woff2';
import rubikLatin from './fonts/open/rubik-latin.woff2';
import rubikCyrillic from './fonts/open/rubik-cyrillic.woff2';
import commissionerLatin from './fonts/open/commissioner-latin.woff2';
import commissionerCyrillic from './fonts/open/commissioner-cyrillic.woff2';
import tekturLatin from './fonts/open/tektur-latin.woff2';
import tekturCyrillic from './fonts/open/tektur-cyrillic.woff2';
import jetbrainsLatin from './fonts/open/jetbrains-mono-latin.woff2';
import jetbrainsCyrillic from './fonts/open/jetbrains-mono-cyrillic.woff2';

const CYRILLIC = 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116';
const LATIN = 'U+0020-007E,U+00A0-00FF,U+0131,U+0152-0153,U+2010-2027,U+2030,U+2039-203A,U+20AC,U+2122,U+2191,U+2193,U+2212';

/** Font families registered by the userscript, usable via `font-family` in CSS.
 * `url` is set for the single-file pixel fonts, whose lopsided metrics main.js balances; the open
 * ones come in two alphabets with a range of weights and need no balancing. `size` shrinks a font
 * that is drawn much wider than the rest, so it fits where they do.
 */
export const BUNDLED_FONTS = [
  { family: 'Onest', weight: '400 700', latin: onestLatin, cyrillic: onestCyrillic },
  { family: 'Nunito', weight: '400 800', latin: nunitoLatin, cyrillic: nunitoCyrillic },
  { family: 'Unbounded', weight: '400 700', size: '84%', latin: unboundedLatin, cyrillic: unboundedCyrillic },
  { family: 'Rubik', weight: '400 700', latin: rubikLatin, cyrillic: rubikCyrillic },
  { family: 'Commissioner', weight: '400 700', latin: commissionerLatin, cyrillic: commissionerCyrillic },
  { family: 'Tektur', weight: '400 700', latin: tekturLatin, cyrillic: tekturCyrillic },
  { family: 'JetBrains Mono', weight: '400 700', latin: jetbrainsLatin, cyrillic: jetbrainsCyrillic },
  { family: 'RuxpixelPantin', url: ruxpixelPantinUrl },
  { family: 'RuspixelPantin2', url: ruspixelPantin2Url },
];

const face = (family, url, weight, range, size) =>
  `@font-face{font-family:"${family}";src:url("${url}") format("woff2");font-weight:${weight};font-style:normal;font-display:swap;${range ? `unicode-range:${range};` : ''}${size ? `size-adjust:${size};` : ''}}`;

/** Builds the `@font-face` rules for every bundled font.
 * @returns {string} CSS text to pass to GM.addStyle
 */
export function buildFontFaceCss() {
  return BUNDLED_FONTS.flatMap(({ family, url, weight, size, latin, cyrillic }) => (url
    ? [face(family, url, 'normal')]
    : [face(family, latin, weight, LATIN, size), face(family, cyrillic, weight, CYRILLIC, size)]
  )).join('\n');
}
