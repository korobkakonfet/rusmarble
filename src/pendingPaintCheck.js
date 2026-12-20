// Red crosses over pixels you have placed in paint mode but not submitted yet, when they do not
// match the enabled templates: a wrong colour, or paint where no template pixel is. Opt-in
// (userSettings.markWrongPendingPixels); while it is off nothing here reads or draws anything.
//
// wplace keeps unsubmitted pixels in a component-local Map that nothing outside can reach, but it
// draws every one of them into a detached <canvas> per canvas tile and mounts that canvas as a
// MapLibre canvas source named `paint-preview-<random>-<tileX>,<tileY>` (one pixel per tile pixel,
// rows flipped: canvas row = tileSize - 1 - pixelY). Those canvases are drawn in every paint mode,
// so they are what is read here.
//
// Cost: the injected page script (see "Pending paint check" in main.js) records, per canvas, the
// box of pixels wplace changed and stores it on the canvas as DIRTY_ATTRIBUTE. Only that box is
// read back and only the pixels in it are compared again, so placing one pixel costs one tiny
// getImageData however many pixels are pending. A canvas is read whole only the first time it is
// seen, and everything is compared again only when the enabled templates change.
//
// Limitation: a pending pixel of the Transparent colour is written with alpha 0, so it cannot be
// told apart from an empty spot and is never marked.

import { coordsTileCoordsToGeoCoords } from './utilsMaptiler.js';
import { rgbToMeta } from './utils.js';

export const PAINT_PREVIEW_DIRTY_EVENT = 'rusmarble-paint-preview-dirty';
export const PENDING_CHECK_REFRESH_EVENT = 'rusmarble-pending-check-refresh';
/** Set on <html> while the check is on; the page hook records nothing without it. */
export const PENDING_CHECK_ON_ATTRIBUTE = 'data-rusmarble-pending-check';
/** "minX,minY,maxX,maxY" in canvas pixels, set by the page hook and removed once read. */
export const DIRTY_ATTRIBUTE = 'data-rusmarble-dirty';

const PREVIEW_SOURCE_PREFIX = 'paint-preview-';
const SOURCE_ID = 'rusmarble-pending-wrong';
const CASING_LAYER_ID = 'rusmarble-pending-wrong-casing';
const LINE_LAYER_ID = 'rusmarble-pending-wrong-line';
const CROSS_INSET = 0.18; // fraction of a pixel left empty at each end of a stroke
const UPDATE_DELAY_MS = 50;
const DEFACE_FLAG = 1; // TEMPLATE_CHUNK_SAMPLE_FLAG_DEFACE
const TRANSPARENT_ALPHA_CUT = 64; // the progress scan's transparency cut

// One screen-space width per zoom. A wplace pixel is 2^zoom / 4000 CSS px wide, so a stroke of a
// sixth of that keeps the same proportions; it never gets thinner than 1.2px.
const LINE_WIDTH = ['interpolate', ['exponential', 2], ['zoom'], 15, 1.2, 22, 154];
const CASING_WIDTH = ['interpolate', ['exponential', 2], ['zoom'], 15, 2.6, 22, 260];

const EMPTY_COLLECTION = { 'type': 'FeatureCollection', 'features': [] };

/** Template-sample lookup per decoded chunk: (y * width + x) -> sample index + 1. Built once per
 * decoded chunk (the decoded object is cached by the template) and dropped with it. */
const chunkIndexCache = new WeakMap();
const getChunkIndex = (samples) => {
  let entry = chunkIndexCache.get(samples);
  if (entry) return entry;
  let width = 0;
  let height = 0;
  for (let s = 0; s < samples.count; s++) {
    if (samples.x[s] >= width) width = samples.x[s] + 1;
    if (samples.y[s] >= height) height = samples.y[s] + 1;
  }
  const index = new Int32Array(Math.max(1, width * height));
  for (let s = 0; s < samples.count; s++) {
    index[samples.y[s] * width + samples.x[s]] = s + 1;
  }
  entry = { width, height, index };
  chunkIndexCache.set(samples, entry);
  return entry;
};

const parseBox = (value, width, height) => {
  const parts = String(value || '').split(',').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) return null;
  const minX = Math.max(0, parts[0]);
  const minY = Math.max(0, parts[1]);
  const maxX = Math.min(width - 1, parts[2]);
  const maxY = Math.min(height - 1, parts[3]);
  return (minX <= maxX && minY <= maxY) ? [minX, minY, maxX, maxY] : null;
};

/**
 * @param {{ getMap: () => any, templateManager: any }} options
 */
export function installPendingPaintCheck({ getMap, templateManager }) {
  /** canvas -> { tileX, tileY, width, height, pixels: Map<index, packedRgb>, wrong: Map<index, feature> }
   * where index = canvas row * width + column. */
  const canvases = new Map();
  /** "tileX,tileY" -> chunks of the enabled templates on that tile; cleared with the signature. */
  const tileChunksCache = new Map();
  let templateSignature = '';
  let timer = null;
  let boundMap = null;
  let shownCount = 0;
  let featuresDirty = false;
  let active = false;

  const isEnabled = () => templateManager?.userSettings?.markWrongPendingPixels === true;

  const schedule = () => {
    if (timer !== null || !isEnabled()) return;
    timer = setTimeout(() => {
      timer = null;
      try { update(); } catch (error) { console.warn('Rus Marble: pending pixel check failed', error); }
    }, UPDATE_DELAY_MS);
  };

  const bindMap = (map) => {
    if (!map || boundMap === map || typeof map['on'] !== 'function') return;
    boundMap = map;
    // Adding or removing the preview sources (first pixel on a tile, submit, closing the panel)
    // changes the style; the pixels inside an existing canvas come through the dirty event.
    // Other code moves layers often too, so this only has to be cheap when nothing changed.
    map['on']('styledata', schedule);
  };

  const getEnabledTemplates = () => (templateManager?.templatesArray ?? [])
    .filter((template) => templateManager.isTemplateUserEnabled(template));

  const computeTemplateSignature = (templates) => templates
    .map((template) => `${template.storageKey ?? template.sortID},${template.storageTimeString ?? ''}`)
    .join(';');

  /** Chunks of the enabled templates on one tile, top template first. */
  const getTileChunks = (templates, tileX, tileY) => {
    const key = `${tileX},${tileY}`;
    let chunks = tileChunksCache.get(key);
    if (chunks) return chunks;
    chunks = [];
    for (const template of templates) {
      for (const tileKey of template.getChunkKeys?.() ?? []) {
        const [tx, ty, cx = 0, cy = 0] = tileKey.split(',').map(Number);
        if (tx !== tileX || ty !== tileY) continue;
        let samples = null;
        try { samples = template.decodeStoredChunkSamples(tileKey); } catch (_) {}
        chunks.push({ cx, cy, samples, lookup: samples ? getChunkIndex(samples) : null });
      }
    }
    // A chunk whose samples are not decoded yet is not cached, so it is tried again next time.
    if (chunks.every((chunk) => chunk.samples)) tileChunksCache.set(key, chunks);
    return chunks;
  };

  /** True when a pending pixel of packed colour `rgb` at (px, py) disagrees with the templates. */
  const isWrong = (chunks, px, py, rgb) => {
    for (const { cx, cy, samples, lookup } of chunks) {
      const sx = px - cx;
      const sy = py - cy;
      if (sx < 0 || sy < 0) continue;
      // A chunk whose samples are not in memory cannot be checked: say nothing rather than
      // marking a pixel that may well be right.
      if (!samples) return false;
      if (sx >= lookup.width || sy >= lookup.height) continue;
      const s = lookup.index[sy * lookup.width + sx] - 1;
      if (s < 0) continue;
      if ((samples.flags[s] & DEFACE_FLAG) !== 0) return true; // must stay empty
      if (samples.a[s] < TRANSPARENT_ALPHA_CUT) continue; // transparent here, a lower template decides
      const tr = samples.r[s];
      const tg = samples.g[s];
      const tb = samples.b[s];
      if (!rgbToMeta.has(`${tr},${tg},${tb}`)) return false; // off-palette template colour: unknown
      return ((tr << 16) | (tg << 8) | tb) !== rgb;
    }
    return true; // no template pixel here at all
  };

  const buildCross = (tileX, tileY, px, py) => {
    const a = CROSS_INSET;
    const b = 1 - CROSS_INSET;
    const at = (dx, dy) => {
      const [lat, lng] = coordsTileCoordsToGeoCoords([tileX, tileY], [px + dx, py + dy], false);
      return [lng, lat];
    };
    return {
      'type': 'Feature',
      'properties': {},
      'geometry': { 'type': 'MultiLineString', 'coordinates': [[at(a, a), at(b, b)], [at(b, a), at(a, b)]] },
    };
  };

  /** Compares one pending pixel again and updates its cross. */
  const recheck = (entry, templates, index) => {
    const rgb = entry.pixels.get(index);
    const had = entry.wrong.has(index);
    let wrong = false;
    if (rgb !== undefined && templates.length) {
      const column = index % entry.width;
      const py = entry.height - 1 - (index - column) / entry.width;
      wrong = isWrong(getTileChunks(templates, entry.tileX, entry.tileY), column, py, rgb);
      if (wrong && !had) {
        entry.wrong.set(index, buildCross(entry.tileX, entry.tileY, column, py));
        featuresDirty = true;
      }
    }
    if (!wrong && had) {
      entry.wrong.delete(index);
      featuresDirty = true;
    }
  };

  /** Reads a box of a preview canvas into `entry.pixels`; returns the indices that changed. */
  const readBox = (entry, context, [minX, minY, maxX, maxY]) => {
    const boxWidth = maxX - minX + 1;
    const data = context.getImageData(minX, minY, boxWidth, maxY - minY + 1).data;
    const changed = [];
    for (let offset = 0, i = 0; offset < data.length; offset += 4, i++) {
      const column = minX + (i % boxWidth);
      const row = minY + ((i / boxWidth) | 0);
      const index = row * entry.width + column;
      const before = entry.pixels.get(index);
      if (data[offset + 3] === 0) {
        if (before !== undefined) {
          entry.pixels.delete(index);
          changed.push(index);
        }
        continue;
      }
      const rgb = (data[offset] << 16) | (data[offset + 1] << 8) | data[offset + 2];
      if (before !== rgb) {
        entry.pixels.set(index, rgb);
        changed.push(index);
      }
    }
    return changed;
  };

  /** Brings the per-canvas state in line with the preview sources on the map. */
  const syncCanvases = (map, templates, recheckAll) => {
    const style = map['style'];
    const ids = new Set();
    for (const key of ['tileManagers', 'sourceCaches', '_sources']) {
      for (const id of Object.keys(style?.[key] || {})) ids.add(id);
    }
    const seen = new Set();
    for (const id of ids) {
      if (!id.startsWith(PREVIEW_SOURCE_PREFIX)) continue;
      const match = /-(\d+),(\d+)$/.exec(id);
      if (!match) continue;
      const source = map['getSource'](id);
      const canvas = source?.['canvas'] || source?.['options']?.['canvas'];
      if (!(canvas instanceof HTMLCanvasElement) || !canvas.width || !canvas.height) continue;
      seen.add(canvas);
      let entry = canvases.get(canvas);
      const isNew = !entry || entry.width !== canvas.width || entry.height !== canvas.height;
      const dirtyValue = canvas.getAttribute(DIRTY_ATTRIBUTE);
      if (!isNew && dirtyValue === null) {
        if (recheckAll) for (const index of entry.pixels.keys()) recheck(entry, templates, index);
        continue;
      }
      // Removed before reading: a write that lands after this sets it again for the next pass.
      if (dirtyValue !== null) canvas.removeAttribute(DIRTY_ATTRIBUTE);
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) continue;
      if (isNew) {
        if (entry) { featuresDirty = featuresDirty || entry.wrong.size > 0; }
        entry = {
          tileX: Number(match[1]), tileY: Number(match[2]),
          width: canvas.width, height: canvas.height,
          pixels: new Map(), wrong: new Map(),
        };
        canvases.set(canvas, entry);
        readBox(entry, context, [0, 0, entry.width - 1, entry.height - 1]);
        for (const index of entry.pixels.keys()) recheck(entry, templates, index);
        continue;
      }
      const box = parseBox(dirtyValue, entry.width, entry.height);
      const changed = box ? readBox(entry, context, box) : [];
      if (recheckAll) {
        for (const index of entry.pixels.keys()) recheck(entry, templates, index);
        for (const index of changed) if (!entry.pixels.has(index)) recheck(entry, templates, index);
      } else {
        for (const index of changed) recheck(entry, templates, index);
      }
    }
    for (const [canvas, entry] of canvases) {
      if (seen.has(canvas)) continue;
      if (entry.wrong.size) featuresDirty = true;
      canvases.delete(canvas);
    }
  };

  const ensureLayers = (map) => {
    if (!map['getSource'](SOURCE_ID)) {
      map['addSource'](SOURCE_ID, { 'type': 'geojson', 'data': EMPTY_COLLECTION });
    }
    if (!map['getLayer'](CASING_LAYER_ID)) {
      map['addLayer']({
        'id': CASING_LAYER_ID,
        'type': 'line',
        'source': SOURCE_ID,
        'layout': { 'line-cap': 'round' },
        'paint': { 'line-color': '#000000', 'line-opacity': 0.55, 'line-width': CASING_WIDTH },
      });
    }
    if (!map['getLayer'](LINE_LAYER_ID)) {
      map['addLayer']({
        'id': LINE_LAYER_ID,
        'type': 'line',
        'source': SOURCE_ID,
        'layout': { 'line-cap': 'round' },
        'paint': { 'line-color': '#ff1a1a', 'line-width': LINE_WIDTH },
      });
    }
  };

  const removeLayers = (map) => {
    if (!map) return;
    for (const id of [LINE_LAYER_ID, CASING_LAYER_ID]) {
      if (map['getLayer'](id)) map['removeLayer'](id);
    }
    if (map['getSource'](SOURCE_ID)) map['removeSource'](SOURCE_ID);
    shownCount = 0;
  };

  const show = (map) => {
    const features = [];
    for (const entry of canvases.values()) {
      for (const feature of entry.wrong.values()) features.push(feature);
    }
    featuresDirty = false;
    if (!features.length) {
      if (shownCount) map['getSource'](SOURCE_ID)?.['setData']?.(EMPTY_COLLECTION);
      shownCount = 0;
      return;
    }
    ensureLayers(map);
    map['getSource'](SOURCE_ID)['setData']({ 'type': 'FeatureCollection', 'features': features });
    shownCount = features.length;
  };

  function update() {
    if (!isEnabled()) return;
    const map = getMap();
    if (!map || typeof map['getSource'] !== 'function' || !map['style']) return;
    bindMap(map);

    const templates = getEnabledTemplates();
    const signature = computeTemplateSignature(templates);
    const recheckAll = signature !== templateSignature;
    if (recheckAll) {
      templateSignature = signature;
      tileChunksCache.clear();
    }
    syncCanvases(map, templates, recheckAll);
    // The layer may have gone with a style reload while crosses were shown.
    if (shownCount && !map['getLayer'](LINE_LAYER_ID)) featuresDirty = true;
    if (featuresDirty) show(map);
  }

  /** Turns the check on or off to match the setting. Off drops all state and the map layers. */
  const applyEnabled = () => {
    const enabled = isEnabled();
    const root = document.documentElement;
    if (enabled) root?.setAttribute(PENDING_CHECK_ON_ATTRIBUTE, '');
    else root?.removeAttribute(PENDING_CHECK_ON_ATTRIBUTE);
    if (enabled === active) {
      if (enabled) { templateSignature = ''; schedule(); } // re-read templates
      return;
    }
    active = enabled;
    if (enabled) {
      templateSignature = '';
      schedule();
      return;
    }
    if (timer !== null) { clearTimeout(timer); timer = null; }
    canvases.clear();
    tileChunksCache.clear();
    templateSignature = '';
    featuresDirty = false;
    try { removeLayers(getMap()); } catch (_) {}
  };

  document.addEventListener(PAINT_PREVIEW_DIRTY_EVENT, schedule);
  document.addEventListener(PENDING_CHECK_REFRESH_EVENT, applyEnabled);
  applyEnabled();

  return { refresh: applyEnabled };
}
