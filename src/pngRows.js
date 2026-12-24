/** @file Decodes a PNG a few rows at a time.
 *
 * The browser only decodes an image whole, which for a 6000x6000 template is 144 MB before any work
 * on it starts. Here the rows are unpacked as they are asked for, so only those take memory.
 * Runs in a worker (templatePixelWorker.js); templates read through it in Template.js.
 */

const PNG_SIGNATURE = [0x89504E47, 0x0D0A1A0A];

/** Size in the header of a PNG, or null when the file is not one.
 * @param {Blob} blob
 * @returns {Promise<{width: number, height: number}|null>}
 */
export const readPngSize = async (blob) => {
  const head = new DataView(await blob.slice(0, 24).arrayBuffer());
  if (head.byteLength < 24 || head.getUint32(0) !== PNG_SIGNATURE[0] || head.getUint32(4) !== PNG_SIGNATURE[1]) return null;
  return { width: head.getUint32(16), height: head.getUint32(20) };
};

/** Undoes a row's filter in place. `row` and `above` are the bytes after the filter byte. */
const unfilterRow = (filter, row, above, bpp) => {
  const length = row.length;
  if (filter === 0) return;
  if (filter === 1) {
    for (let i = bpp; i < length; i++) row[i] += row[i - bpp];
  } else if (filter === 2) {
    for (let i = 0; i < length; i++) row[i] += above[i];
  } else if (filter === 3) {
    for (let i = 0; i < bpp; i++) row[i] += above[i] >> 1;
    for (let i = bpp; i < length; i++) row[i] += (row[i - bpp] + above[i]) >> 1;
  } else if (filter === 4) {
    for (let i = 0; i < bpp; i++) row[i] += above[i];
    for (let i = bpp; i < length; i++) {
      const left = row[i - bpp];
      const up = above[i];
      const corner = above[i - bpp];
      const toLeft = Math.abs(up - corner);
      const toUp = Math.abs(left - corner);
      const toCorner = Math.abs(left + up - corner - corner);
      row[i] += toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner;
    }
  } else {
    throw new Error('Damaged PNG row.');
  }
};

export class PngRowReader {
  /** @param {Uint8Array} bytes - the whole file
   * @throws for anything but a plain PNG of up to 8 bits a channel; the browser can decode those. */
  constructor(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const parts = [];
    let palette = null;
    let transparency = null;
    for (let offset = 8; offset + 12 <= bytes.length;) {
      const length = view.getUint32(offset);
      const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
      const data = bytes.subarray(offset + 8, offset + 8 + length);
      if (data.length !== length) throw new Error('Truncated PNG.');
      if (type === 'IHDR') {
        this.width = view.getUint32(offset + 8);
        this.height = view.getUint32(offset + 12);
        [this.depth, this.colorType] = data.subarray(8);
        if (data[12] !== 0) throw new Error('Interlaced PNG.');
      } else if (type === 'PLTE') palette = data;
      else if (type === 'tRNS') transparency = data;
      else if (type === 'IDAT') parts.push(data);
      else if (type === 'IEND') break;
      offset += 12 + length;
    }
    const channels = { 2: 3, 3: 1, 6: 4 }[this.colorType];
    const depthSupported = this.depth === 8 || (this.colorType === 3 && [1, 2, 4].includes(this.depth));
    if (!channels || !depthSupported || !parts.length || !this.width || !this.height) throw new Error('Unsupported PNG.');
    this.bpp = channels;
    this.rowBytes = Math.ceil((this.width * channels * this.depth) / 8);
    this.row = new Uint8Array(this.rowBytes + 1);
    this.above = new Uint8Array(this.rowBytes + 1);
    if (this.colorType === 3) {
      if (!palette) throw new Error('PNG without a palette.');
      this.palette = new Uint8Array(256 * 4);
      for (let i = 0; i < 256; i++) {
        const known = i * 3 + 2 < palette.length;
        this.palette[i * 4] = known ? palette[i * 3] : 0;
        this.palette[i * 4 + 1] = known ? palette[i * 3 + 1] : 0;
        this.palette[i * 4 + 2] = known ? palette[i * 3 + 2] : 0;
        this.palette[i * 4 + 3] = transparency && i < transparency.length ? transparency[i] : 255;
      }
    } else if (this.colorType === 2 && transparency) {
      this.transparentRgb = [transparency[1], transparency[3], transparency[5]];
    }
    this.reader = new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    this.pending = new Uint8Array(0);
    this.pendingOffset = 0;
  }

  async readRow() {
    [this.row, this.above] = [this.above, this.row];
    const { row } = this;
    for (let filled = 0; filled < row.length;) {
      if (this.pendingOffset >= this.pending.length) {
        const { value, done } = await this.reader.read();
        if (done) throw new Error('Truncated PNG.');
        this.pending = value;
        this.pendingOffset = 0;
      }
      const take = Math.min(row.length - filled, this.pending.length - this.pendingOffset);
      row.set(this.pending.subarray(this.pendingOffset, this.pendingOffset + take), filled);
      this.pendingOffset += take;
      filled += take;
    }
    unfilterRow(row[0], row.subarray(1), this.above.subarray(1), this.bpp);
  }

  /** Decodes the next `count` rows into `out` as RGBA, transparent pixels as all zeros (as a canvas
   * gives them).
   * @returns {Promise<boolean>} whether any pixel is partly transparent
   */
  async readRows(out, count) {
    const { width, colorType, depth, palette, transparentRgb } = this;
    let hasPartialAlpha = false;
    let write = 0;
    for (let y = 0; y < count; y++) {
      await this.readRow();
      const { row } = this;
      let read = 1;
      for (let x = 0; x < width; x++, write += 4) {
        let r;
        let g;
        let b;
        let a = 255;
        if (colorType === 3) {
          const index = depth === 8
            ? row[1 + x]
            : (row[1 + ((x * depth) >> 3)] >> (8 - depth - ((x * depth) & 7))) & ((1 << depth) - 1);
          r = palette[index * 4];
          g = palette[index * 4 + 1];
          b = palette[index * 4 + 2];
          a = palette[index * 4 + 3];
        } else {
          r = row[read++];
          g = row[read++];
          b = row[read++];
          if (colorType === 6) a = row[read++];
          else if (transparentRgb && r === transparentRgb[0] && g === transparentRgb[1] && b === transparentRgb[2]) a = 0;
        }
        if (a === 0) {
          r = 0;
          g = 0;
          b = 0;
        } else if (a !== 255) hasPartialAlpha = true;
        out[write] = r;
        out[write + 1] = g;
        out[write + 2] = b;
        out[write + 3] = a;
      }
    }
    return hasPartialAlpha;
  }
}
