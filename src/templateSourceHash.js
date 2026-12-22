/** @file Identifies the image pixels each template chunk was built from.
 *
 * When a server template's image changes, usually only a few of its tiles do. Every chunk carries
 * the hash of the source pixels it was cut from, so an update converts, rebuilds and redraws only
 * the chunks whose hash moved.
 * @since 0.87.168
 */
import { templatePaletteWasmBytes } from './templatePaletteConversion.js';

// Bump when chunks built from the same pixels would come out different (palette conversion or
// sample building changed), so existing chunks are rebuilt instead of reused.
const SOURCE_HASH_VERSION = 1;

/** Seed covering everything besides the pixels that decides what a chunk holds. */
export const createSourceHashSeed = (options = {}) => {
  let seed = (0x811c9dc5 ^ SOURCE_HASH_VERSION) | 0;
  const mix = (value) => { seed = Math.imul(seed ^ value, 0x01000193); };
  for (const value of templatePaletteWasmBytes) mix(value);
  for (const char of `${options?.distanceMode}|${options?.alphaThreshold}`) mix(char.charCodeAt(0));
  return seed;
};

/** Hashes one rectangle of an RGBA image.
 * @param {Uint32Array} pixels - The whole image, one Uint32 per pixel.
 * @returns {{hash: number[], hasContent: boolean}} hasContent is false when every pixel is
 *   fully transparent.
 */
export const hashSourceRect = (pixels, imageWidth, x, y, width, height, seed) => {
  let h1 = Math.imul(seed ^ width, 0x9e3779b1);
  let h2 = Math.imul(seed ^ height, 0x85ebca77);
  let any = 0;
  for (let row = 0; row < height; row++) {
    const start = (y + row) * imageWidth + x;
    for (let index = start; index < start + width; index++) {
      const value = pixels[index];
      any |= value;
      h1 = Math.imul((h1 << 13 | h1 >>> 19) ^ value, 0x9e3779b1);
      h2 = Math.imul((h2 << 17 | h2 >>> 15) + value | 0, 0x85ebca77);
    }
  }
  h1 = Math.imul(h1 ^ (h1 >>> 15), 0x2c1b3c6d);
  h2 = Math.imul(h2 ^ (h2 >>> 13), 0x297a2d39);
  h1 = (h1 ^ (h1 >>> 12)) >>> 0;
  h2 = (h2 ^ (h2 >>> 16)) >>> 0;
  // 0,0 means "no hash" in a stored chunk.
  return { hash: [h1, h2 || 1], hasContent: any !== 0 };
};
