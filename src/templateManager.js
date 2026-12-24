import Template from "./Template";
import { getTemplateMaskPoints } from './templateMaskPoints.js';
import { profiler } from './profiler.js';
import { runTask } from './statusBoard.js';
import { numberToEncoded, cleanUpCanvas, rgbToMeta, sortByOptions, testCanvasSize, getCurrentColor, sleep, createBitmapPreservingPixels, consoleLog, consoleWarn, uint8ToBase64, base64ToUint8, TEMPLATE_BUFFER_GZIP_PREFIX, canCompressTemplateBuffers, compressTemplateBufferPayload, setDebugLoggingEnabled as setGlobalDebugLoggingEnabled } from "./utils";
import { themeList, addTemplateCanvas, addTemplateFullCanvas, removeLayer, removeTemplateCanvasSources, addTemplateGpuCanvas, setGpuOverlayMask, getGpuOverlayStatus, ensureGpuOverlayLayer, forceRefreshTiles, coordsGeoCoordsToTileCoords, getMapBounds, getPixelPerWplacePixel, getMaxGpuTextureSize, doAfterMapFound, isMapTilerLoaded, bmCanvas, getMountedTemplateCanvasSourceIDs, setUsageLayersOpacity } from './utilsMaptiler.js';
import {
  buildMaskRowSpans,
  cloneMaskRowSpans,
  collectTemplateProgressFromSamples,
  encodeChunkSampleBytes,
  getMaskRowSpansTransferList,
  mergeSerializedPaletteProgress,
  mergeSerializedTemplateProgress,
  mergeTemplateExampleReservoir,
  decodeChunkSampleBuffer,
  readChunkSampleHeader,
  readChunkSourceHash,
  isCompactChunk,
  areBytesEqual,
  renderSampleDataToImage,
  extractSubSampleData,
  TEMPLATE_CHUNK_SAMPLE_FLAG_DEFACE,
  TEMPLATE_DEFACE_COLOR_KEY,
  isDefaceRgb,
} from './templateChunkUtils.js';
import { templateWorkerManager } from './templateWorkerManager.js';
import { TemplateProgressAggregator } from './templateProgressAggregator.js';
import { SampleResidencyHints, getResidentSampleId } from './templateSampleResidency.js';
import { canUseTemplateBufferDb, readTemplateBuffers, writeTemplateBuffers, deleteTemplateBuffers, listTemplateBufferKeys, reportTemplateBufferBytes, estimateStorageQuota } from './templateBufferStore.js';

const DEFAULT_TEMPLATE_SYNC_STREAM = 'root';
const DEFAULT_TEMPLATE_EXAMPLE_LIMIT = 32;
const SMART_TEMPLATE_EXAMPLE_LIMIT = Infinity;
const TEMPLATE_OTHER_COLOR_KEY = 'other';
const OVERLAY_RASTER_CACHE_MAX = 256;
/** Byte budget for cached overlay rasters (see setOverlayRasterCacheEntry). */
const OVERLAY_RASTER_CACHE_MAX_BYTES = 16 * 1024 * 1024;
/** Largest side of one overlay canvas. A chunk drawn bigger than this is split into cells, so no
 * canvas exceeds what weaker GPUs accept as a texture (4096 on many phones) and only the cells
 * near the viewport are drawn at full size. */
const OVERLAY_MAX_CANVAS_PX = 2048;
/** Smallest on-screen size, in device pixels, of one sub-pixel of a cross before the overlay
 * drops to the 1x raster. Below it the full-size raster is minified so far that the crosses are
 * lost anyway. There is deliberately no in-between size: at 3 the cross mask fills the whole cell,
 * so neighbouring pixels join into a solid lattice instead of separate crosses. */
const OVERLAY_LOD_MIN_SUBPIXEL_PX = 0.5;
/** Viewport padding, as a share of its size, inside which cells are drawn at full size. */
const OVERLAY_HIRES_PAD_RATIO = 0.5;
const OVERLAY_HIRES_MIN_PAD_PX = 64;
/** Floor for the low-res raster's fade, so sparse masks (dot: 1/9) stay visible zoomed out. */
const OVERLAY_LOWRES_MIN_ALPHA = 0.35;

/** Old-format templates are converted once the page has settled after loading. */
const STORAGE_CONVERSION_DELAY_MS = 20000;
const waitForIdle = () => new Promise((resolve) => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout: 200 });
  else setTimeout(resolve, 50);
});

const DEFAULT_TRANSPARENT_ERASE_COLOR = '#ff0000';
/** Max characters per stored buffer slice. GM.setValue rides Chrome's extension messaging
 * channel, which rejects anything over 64MiB; base64 is single-byte so characters ~= bytes.
 * 8MiB leaves generous headroom for the surrounding message envelope.
 */
const TEMPLATE_BUFFER_CHUNK_CHARS = 8 * 1024 * 1024;

/** Records a render problem somewhere the production build can still surface it.
 * Terser strips console.* from production, so console.warn is invisible to users. It also has to
 * live on document.head rather than window: @grant puts the script in Tampermonkey's sandbox,
 * which has its own window that the page's devtools console cannot read. document.head is the
 * same node in both contexts, which is why __bmmap and __bmCanvas are bridged the same way.
 * Readable from the console as document.head.__bmOverlayIssues.
 */
const noteOverlayIssue = (message, detail) => {
  try {
    if (typeof document === 'undefined' || !document.head) return;
    if (!Array.isArray(document.head['__bmOverlayIssues'])) document.head['__bmOverlayIssues'] = [];
    const issues = document.head['__bmOverlayIssues'];
    issues.push({ at: new Date().toISOString(), message, detail: String(detail ?? '') });
    if (issues.length > 50) issues.shift();
  } catch (_) {}
};
const packRgb = (r, g, b) => ((r << 16) | (g << 8) | b);
const parsePackedRgbKey = (key) => {
  if (typeof key !== 'string') return null;
  const firstComma = key.indexOf(',');
  if (firstComma < 1) return null;
  const secondComma = key.indexOf(',', firstComma + 1);
  if (secondComma < firstComma + 2 || secondComma >= key.length - 1) return null;
  const red = Number(key.slice(0, firstComma));
  const green = Number(key.slice(firstComma + 1, secondComma));
  const blue = Number(key.slice(secondComma + 1));
  if (
    !Number.isInteger(red) || red < 0 || red > 255
    || !Number.isInteger(green) || green < 0 || green > 255
    || !Number.isInteger(blue) || blue < 0 || blue > 255
  ) {
    return null;
  }
  return packRgb(red, green, blue);
};
const _numberFormat = new Intl.NumberFormat();
const knownPalettePackedColors = (() => {
  const packedSet = new Set();
  for (const key of rgbToMeta.keys()) {
    if (key === TEMPLATE_OTHER_COLOR_KEY) continue;
    const packed = parsePackedRgbKey(key);
    if (packed !== null) {
      packedSet.add(packed);
    }
  }
  return packedSet;
})();
const knownColorsSorted = Uint32Array.from(knownPalettePackedColors).sort();
const UI_WORK_SLICE_MS = 30;
// What each template worker is believed to hold of the decoded chunk samples; see
// templateSampleResidency.js.
const sampleResidencyHints = new SampleResidencyHints();
const getNowMs = () => (
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
);
const yieldToBrowser = () => (
  typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
    ? new Promise((resolve) => window.requestAnimationFrame(() => resolve()))
    : sleep(0)
);
/** How many templates are prepared (decode + worker render) at the same time.
 * Fanning every template out at once floods the worker queue and holds every intermediate
 * buffer alive simultaneously, which is what makes the first render after boot janky. Two keeps
 * the worker fed while the main thread stays responsive.
 */
const OVERLAY_TEMPLATE_CONCURRENCY = 2;
/** `Promise.all(items.map(fn))` with a ceiling on how many run at once. Results keep the input
 * order, so callers can stay index-based.
 * @param {Array<any>} items
 * @param {number} limit
 * @param {(item: any, index: number) => Promise<any>} fn
 * @returns {Promise<Array<any>>}
 */
const mapWithConcurrency = async (items, limit, fn) => {
  const results = new Array(items.length);
  let next = 0;
  const runners = new Array(Math.max(1, Math.min(limit, items.length))).fill(null).map(async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await fn(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
};
const createUiWorkScheduler = (sliceMs = UI_WORK_SLICE_MS) => {
  let lastYieldAt = getNowMs();
  return async (force = false) => {
    const now = getNowMs();
    if (!force && now - lastYieldAt < sliceMs) return;
    await yieldToBrowser();
    lastYieldAt = getNowMs();
  };
};
const waitForUiPaint = async () => {
  await yieldToBrowser();
  await yieldToBrowser();
};
const syncInjectedDebugLogging = (enabled) => {
  try {
    if (typeof window !== 'undefined' && typeof window.postMessage === 'function') {
      window.postMessage({
        source: 'blue-marble',
        type: 'bm-debug-logging',
        enabled: enabled === true,
      }, '*');
    }
  } catch (_) {}
};
const normalizeFlagValue = (value) => value === true || value === 'true' || value === 1 || value === '1';
const normalizeTemplateSyncStreamValue = (value) => {
  const text = String(value ?? '').trim().toLowerCase();
  return text || DEFAULT_TEMPLATE_SYNC_STREAM;
};
const normalizeTemplateSyncStreamsValue = (value) => {
  const source = Array.isArray(value)
    ? value
    : (typeof value === 'string' ? value.split(/[\s,]+/) : []);
  const streams = [];
  const seen = new Set();
  for (const entry of source) {
    const normalized = normalizeTemplateSyncStreamValue(entry);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    streams.push(normalized);
  }
  return streams.length ? streams : [DEFAULT_TEMPLATE_SYNC_STREAM];
};
const normalizeTimeArchiveMeta = (value) => {
  if (!value || typeof value !== 'object') return null;
  const source = String(value?.source || '').trim().toLowerCase();
  if (source !== 'time-archive') return null;
  const archiveVersion = String(value?.archiveVersion || '').trim();
  if (!archiveVersion) return null;
  const archiveDate = String(value?.archiveDate || '').trim();
  const archiveBaseUrl = String(value?.archiveBaseUrl || '').trim().replace(/\/+$/, '');
  const regionName = String(value?.regionName || '').trim();
  const width = Number.isFinite(Number(value?.width))
    ? Math.max(1, Math.trunc(Number(value.width)))
    : null;
  const height = Number.isFinite(Number(value?.height))
    ? Math.max(1, Math.trunc(Number(value.height)))
    : null;
  return {
    source: 'time-archive',
    archiveVersion,
    archiveDate,
    archiveBaseUrl,
    regionName,
    width,
    height,
  };
};
const templateJsonReplacer = (_key, value) => (
  value instanceof Uint8Array ? uint8ToBase64(value) : value
);
/** Storage keys whose read failed or timed out; surfaced alongside the boot diagnostics. */
const templateBufferReadFailures = new Set();

/** GM.getValue that cannot strand the caller.
 * Tampermonkey moves storage over Chrome's extension messaging channel, which rejects payloads
 * over 64MiB. An oversized key written by an older build makes the read reject *or* never settle
 * at all. Every buffer read below sits on the boot path, so an unsettled promise there silently
 * kills the whole script. Resolving to the fallback instead lets the template be skipped and the
 * UI (and the getStorageReport diagnostic) come up so the bad data can be found and removed.
 * @since 0.87.80
 */
const readTemplateStorageValue = (key, fallback = '', timeoutMs = 15000) => Promise.race([
  Promise.resolve().then(() => GM.getValue(key, fallback)),
  new Promise((resolve) => setTimeout(() => resolve(undefined), timeoutMs)),
]).then((value) => {
  if (value === undefined || value === null) {
    templateBufferReadFailures.add(key);
    return fallback;
  }
  return value;
}).catch(() => {
  templateBufferReadFailures.add(key);
  return fallback;
});

/** Reverses compressTemplateBufferPayload, passing uncompressed payloads through untouched. */
async function decompressTemplateBufferPayload(payload) {
  if (typeof payload !== 'string' || !payload.startsWith(TEMPLATE_BUFFER_GZIP_PREFIX)) {
    return payload; // pre-compression payload: already plain JSON
  }
  const bytes = base64ToUint8(payload.slice(TEMPLATE_BUFFER_GZIP_PREFIX.length));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return await new Response(stream).text();
}

const paintPixelsToCanvas = (pixels, width, height) => {
  let canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) {
    cleanUpCanvas(canvas);
    canvas = null;
    throw new Error('Failed to initialize canvas for worker pixels.');
  }
  context.putImageData(new ImageData(pixels, width, height), 0, 0);
  return canvas;
};


/** Manages the template system.
 * This class handles all external requests for template modification, creation, and analysis.
 * It serves as the central coordinator between template instances and the user interface.
 * @class TemplateManager
 * @since 0.55.8
 * @example
 * // JSON structure for a template
 * {
 *   "whoami": "BlueMarble",
 *   "scriptVersion": "1.13.0",
 *   "schemaVersion": "2.1.0",
 *   "templates": {
 *     "0 $Z": {
 *       "name": "My Template",
 *       "enabled": true,
 *       "tiles": {
 *         "1231,0047,183,593": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA",
 *         "1231,0048,183,000": "data:image/png;AAAFCAYAAACNbyblAAAAHElEQVQI12P4"
 *       }
 *     },
 *     "1 $Z": {
 *       "name": "My Template",
 *       "URL": "https://upload.wikimedia.org/wikipedia/commons/thumb/f/f3/Flag_of_Russia.svg/960px-Flag_of_Russia.svg.png",
 *       "URLType": "template",
 *       "enabled": false,
 *       "tiles": {
 *         "375,1846,276,188": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA",
 *         "376,1846,000,188": "data:image/png;AAAFCAYAAACNbyblAAAAHElEQVQI12P4"
 *       }
 *     }
 *   }
 * }
 */
export default class TemplateManager {

  /** The constructor for the {@link TemplateManager} class.
   * @since 0.55.8
   */
  constructor(name, version, overlay) {

    // Meta
    this.name = name; // Name of userscript
    this.version = version; // Version of userscript
    this.overlay = overlay; // The main instance of the Overlay class
    this.templatesVersion = '1.0.0'; // Version of JSON schema
    this.userID = null; // The ID of the current user
    this.encodingBase = '!#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[]^_`abcdefghijklmnopqrstuvwxyz{|}~'; // Characters to use for encoding/decoding
    this.tileSize = 1000; // The number of pixels in a tile. Assumes the tile is square

    this.drawMult = testCanvasSize(5000, 5000) ? 5 : 3; // The enlarged size for each pixel. E.g. when "3", a 1x1 pixel becomes a 1x1 pixel inside a 3x3 area. MUST BE ODD

    this.drawMultCenter = (this.drawMult - 1) >> 1; // Even: better be upper left than down right
    
    // Template
    this.canvasTemplate = null; // Our canvas
    this.canvasTemplateZoomed = null; // The template when zoomed out
    this.canvasTemplateID = 'bm-canvas'; // Our canvas ID
    this.canvasMainID = 'div#map canvas.maplibregl-canvas'; // The selector for the main canvas
    this.template = null; // The template image.
    // this.templateState = ''; // The state of the template ('blob', 'proccessing', 'template', etc.)
    /** @type {Template[]} */
    this.templatesArray = []; // All Template instnaces currently loaded (Template)
    this.templatesJSON = null; // All templates currently loaded (JSON)
    // this.templatesShouldBeDrawn = true; // Should ALL templates be drawn to the canvas?
    // Per-tile progress stats plus running totals; see templateProgressAggregator.js.
    this._progress = new TemplateProgressAggregator({ getExampleLimit: () => this.getTemplateExampleLimit() });
    this.tileProgress = this._progress.tiles;           // tile prefix -> {painted, required, wrong, palette, template}
    this._runningPalette = this._progress.palette;      // colorKey -> {painted, paintedAndEnabled, missing, exampleItems}
    this._runningTemplate = this._progress.template;    // storageKey -> {painted, palette: {colorKey: count}}
    // this.tileOverlay = new Map(); // Cache tile overlay to save time
    this.extraColorsBitmap = 0; // List of unlocked colors, set by apiManager
    this.completedColorsBitmapLo = 0; // 0 ~ 31
    this.completedColorsBitmapHi = 0; // 32 ~ 63 List of completed colors, calculated when getOverallPerColorProgress is called
    this.userSettings = {}; // User settings
    this.hideLockedColors = false; 
    this.largestSeenSortID = 0; // Even a safer approach: recording the largest storage Keys that have been used in this session. Don't remove anything here.
    this.importPromise = Promise.resolve();
    this._visiblePrefixCache = null; // { key: string, result: Set }
    this._overlayRenderGeneration = 0;
    this._activeOverlayGenerationId = null;
    this._overlayRasterCache = new Map();
    // sortID -> the set of raster cache keys belonging to that template. Purely a secondary
    // index: the cache itself stays one Map so its insertion order can keep serving as the LRU
    // order, but invalidating a template no longer has to scan (and substring-match) every key.
    this._overlayRasterCacheBySortID = new Map();
    this._livePixelsFetcher = null;
    // Background-mode live tile downloads, keyed "0000,0000" -> { promise, time }. Shared so the
    // chunks of one tile, and passes close together, make one request instead of one each.
    this._liveFetchCache = new Map();
    // Freshest tile PNGs as the page itself received them, keyed "0000,0000". The overlay reads
    // erase pixels against these instead of re-requesting the tile URL, which the browser cache
    // and wplace's own service worker both answer with a stale copy.
    this._latestTileBlobs = new Map();
    // "0000,0000" -> n, bumped when a tile's progress is thrown away (clearTileProgress). A scan
    // that started before the bump finishes with the old template list and must not be stored.
    this._tileProgressEpochs = new Map();
    this._tileRecountPending = new Set();
    this._tileRecountTimer = null;
    this._tileRecountRunning = false;
    // Bumped whenever any tile PNG arrives. Templates with erase pixels are rendered against live
    // canvas state, so this is the only thing that can tell their cached render apart.
    this._tileBlobEpoch = 0;
    // Per-tile counterpart of the epoch, "0000,0000" -> n, bumped only when that tile's content
    // actually changed. Erase-pixel rasters are cached under it, so a chunk is re-rendered when
    // its own tile changes instead of on every pass.
    this._liveTileVersions = new Map();
  }

  /** Retrieves the pixel art canvas.
   * If the canvas has been updated/replaced, it retrieves the new one.
   * @param {string} selector - The CSS selector to use to find the canvas.
   * @returns {HTMLCanvasElement|null} The canvas as an HTML Canvas Element, or null if the canvas does not exist
   * @since 0.58.3
   * @deprecated Not in use since 0.63.25
   */
  /* @__PURE__ */getCanvas() {

    // If the stored canvas is "fresh", return the stored canvas
    if (document.body.contains(this.canvasTemplate)) {return this.canvasTemplate;}
    // Else, the stored canvas is "stale", get the canvas again

    // Attempt to find and destroy the "stale" canvas
    document.getElementById(this.canvasTemplateID)?.remove(); 

    const canvasMain = document.querySelector(this.canvasMainID);

    const canvasTemplateNew = document.createElement('canvas');
    canvasTemplateNew.id = this.canvasTemplateID;
    canvasTemplateNew.className = 'maplibregl-canvas';
    canvasTemplateNew.style.position = 'absolute';
    canvasTemplateNew.style.top = '0';
    canvasTemplateNew.style.left = '0';
    canvasTemplateNew.style.height = `${canvasMain?.clientHeight * (window.devicePixelRatio || 1)}px`;
    canvasTemplateNew.style.width = `${canvasMain?.clientWidth * (window.devicePixelRatio || 1)}px`;
    canvasTemplateNew.height = canvasMain?.clientHeight * (window.devicePixelRatio || 1);
    canvasTemplateNew.width = canvasMain?.clientWidth * (window.devicePixelRatio || 1);
    canvasTemplateNew.style.zIndex = '8999';
    canvasTemplateNew.style.pointerEvents = 'none';
    canvasMain?.parentElement?.appendChild(canvasTemplateNew); // Append the newCanvas as a child of the parent of the main canvas
    this.canvasTemplate = canvasTemplateNew; // Store the new canvas

    window.addEventListener('move', this.onMove);
    window.addEventListener('zoom', this.onZoom);
    window.addEventListener('resize', this.onResize);

    return this.canvasTemplate; // Return the new canvas
  }

  /** Creates the JSON object to store templates in
   * @returns {{ whoami: string, scriptVersion: string, schemaVersion: string, templates: Object }} The JSON object
   * @since 0.65.4
   */
  async createJSON() {
    return {
      "whoami": "BlueMarble", // Use BlueMarble for template compatibility
      "scriptVersion": this.version, // Version of userscript
      "schemaVersion": this.templatesVersion, // Version of JSON schema
      "templates": {} // The templates
    };
  }

  /** Creates the template from the inputed file blob
   * @param {File | ImageBitmap | ImageData} file - The file blob to create a template from
   * @param {string} name - The display name of the template
   * @param {Array<number, number, number, number>} coords - The coordinates of the top left corner of the template
   * @since 0.65.77
   */
  async createTemplate(file, name, coords, options = {}) {
    // suppressStatus: one of a batch, which reports itself as a single task.
    if (options?.suppressStatus === true) return this.#buildTemplate(file, name, coords, options);
    return runTask('status.task.create', { name }, () => this.#buildTemplate(file, name, coords, options), { delay: 0 });
  }

  /** The work behind createTemplate; same parameters. */
  async #buildTemplate(file, name, coords, options = {}) {
    const deferPersist = options?.deferPersist === true;
    const deferListRebuild = options?.deferListRebuild === true;
    const deferOverlayRefresh = options?.deferOverlayRefresh === true;
    const suppressStatus = options?.suppressStatus === true;

    // Creates the JSON object if it does not already exist
    if (!this.templatesJSON) {this.templatesJSON = await this.createJSON(); consoleLog(`Creating JSON...`);}

    // Creates a new template instance
    const authorID = numberToEncoded(this.userID || 0, this.encodingBase);
    const template = new Template({
      displayName: name,
      sortID: this.largestSeenSortID + 1, // Uncomment this to enable multiple templates (1/2)
      authorID: authorID,
      file: file,
      coords: coords,
      tileSize: this.tileSize,
      forcePaletteConversion: Boolean(options?.convertToPalette),
      paletteConversionOptions: options?.convertOptions || null,
      sampleNormalizeToPalette: Boolean(options?.normalizeSamplesToPalette ?? options?.remote),
    });
    const timeArchiveMeta = normalizeTimeArchiveMeta(options?.timeArchiveMeta);
    template.timeArchiveMeta = timeArchiveMeta;
    // Server templates used to be stored as PNGs of their tiles drawn at shreadSize (up to
    // 5000x5000 each), rendered on the main thread and decoded back into samples on first use:
    // ~20x slower to create than storing the samples. They keep only the compact chunks in memory,
    // since most of them are off at any time.
    const isRemote = options?.remote === true;
    const preferBitmapTileStorage = options?.preferBitmapTileStorage === true;
    const createTileOptions = {
      persistBitmapTiles: options?.persistBitmapTiles ?? preferBitmapTileStorage,
      keepBitmapTilesInMemory: options?.keepBitmapTilesInMemory ?? false,
      persistChunkSamples: options?.persistChunkSamples ?? !preferBitmapTileStorage,
      // Decoded samples take ~9x the memory of the stored chunks and are decoded again when needed.
      keepChunkSamplesInMemory: options?.keepChunkSamplesInMemory ?? false,
      trackSource: isRemote,
      // Copies this one replaces at the same position: tiles cut from the same pixels are taken over.
      reuseChunk: options?.reuseChunksFrom?.length
        ? (tileKey) => options.reuseChunksFrom
          .map((other) => other.getRawChunkBuffer(tileKey))
          .find((bytes) => readChunkSourceHash(bytes))
        : null,
    };
    // The workers hand the chunks back already encoded and a compact chunk is ~1 byte per pixel, so
    // keeping it beats encoding it again on the main thread at save time.
    createTileOptions.lazyPersistChunkSamples = (
      createTileOptions.persistChunkSamples === true
      && createTileOptions.keepChunkSamplesInMemory === true
      && options?.lazyPersistChunkSamples === true
    );
    this.largestSeenSortID++;
    template.shreadSize = this.drawMult; // Copy to template's shread Size
    //template.chunked = await template.createTemplateTiles(this.tileSize); // Chunks the tiles
    const {
      templateTiles,
      templateTilesBuffers,
      templateChunkSamples,
      templateChunkSampleBuffers,
      templateTileKeys,
    } = await template.createTemplateTiles({
      ...createTileOptions,
      onLargeImage: () => this.dropOverlayRasters(),
    }); // Chunks the tiles
    // Modify palette enabled status using the honored one
    const toggleStatus = this.getPaletteToggledStatus();
    for (const key of Object.keys(template.colorPalette)) {
      if (toggleStatus[key] !== undefined) {
        template.colorPalette[key].enabled = toggleStatus[key];
      }
    }
    const placeholderTileKeys = [...new Set([
      ...templateTileKeys,
      ...Object.keys(templateTiles),
      ...Object.keys(templateTilesBuffers),
      ...Object.keys(templateChunkSamples),
      ...Object.keys(templateChunkSampleBuffers),
    ])];
    if (this.isMemorySavingModeOn() || createTileOptions.keepBitmapTilesInMemory === false) {
      template.chunked = {};
      placeholderTileKeys.forEach((key) => {
        template.chunked[key] = null;
      });
      Object.values(templateTiles).forEach((value) => {
        value?.close?.();
      });
    } else {
      template.chunked = templateTiles; // Stores the chunked tile bitmaps
    }
    template.chunkedBuffer = templateTilesBuffers;
    template.chunkedSamples = createTileOptions.keepChunkSamplesInMemory === false ? {} : templateChunkSamples;
    // Not dropped when persistChunkSamples is off: createTemplateTiles still fills this for chunks
    // holding #deface pixels, whose flag cannot be recovered from a bitmap tile.
    template.chunkedSamplesBuffer = templateChunkSampleBuffers;
    template.persistBitmapTiles = createTileOptions.persistBitmapTiles === true;
    template.persistChunkSamples = createTileOptions.persistChunkSamples === true;
    const storedTileBuffers = createTileOptions.persistBitmapTiles ? templateTilesBuffers : {};

    // Appends a child into the templates object
    // The child's name is the number of templates already in the list (sort order) plus the encoded player ID
    const storageKey = `${template.sortID} ${template.authorID}`;
    template.storageKey = storageKey;
    const templateEnabled = options?.enabled ?? true;
    this.templatesJSON.templates[storageKey] = {
      "name": template.displayName, // Display name of template
      "coords": coords.join(', '), // The coords of the template
      "width": Number.isFinite(template.imageWidth) ? template.imageWidth : null,
      "height": Number.isFinite(template.imageHeight) ? template.imageHeight : null,
      "enabled": templateEnabled,
      "tiles": storedTileBuffers,
      "samples": createTileOptions.lazyPersistChunkSamples === true ? {} : templateChunkSampleBuffers,
      "tileKeys": templateTileKeys,
      "palette": template.colorPalette, // Persist palette and enabled flags
      // #deface pixels are counted apart from the palette, so nothing in "palette" implies them.
      // Without this the count is 0 for every template restored from storage, and the overlay
      // cannot tell which templates need their erase pixels checked against the live canvas.
      "deface": Math.max(0, Number(template.defacePixelCount) || 0),
      "shreadSize": template.shreadSize, // Record shread size of the created template
      // Chunks cut on this template's tile grid (see isTemplateChunkGridBroken).
      "chunkGrid": 1
    };
    if (timeArchiveMeta) {
      this.templatesJSON.templates[storageKey].timeArchiveMeta = timeArchiveMeta;
    }
    template.enabled = templateEnabled;
    template.keepOn = templateEnabled && options?.keepOn === true;
    this.templatesJSON.templates[storageKey].keepOn = template.keepOn;
    if (options?.remote) {
      this._applyRemoteFields(template, this.templatesJSON.templates[storageKey], options);
    }

    // this.templatesArray = []; // Remove this to enable multiple templates (2/2)
    this.templatesArray.push(template); // Pushes the Template object instance to the Template Array

    // reset related tiles
    this.clearTileProgress(template);

    // ==================== PIXEL COUNT DISPLAY SYSTEM ====================
    // Display pixel count statistics with internationalized number formatting
    // This provides immediate feedback to users about template complexity and size
    const pixelCountFormatted = _numberFormat.format(template.pixelCount);
    if (!suppressStatus) {
      this.overlay.handleDisplayStatus(`Template created at ${coords.join(', ')}! Total pixels: ${pixelCountFormatted}`);
    }

    if (!deferPersist) {
      await this.storeTemplates();
    }
    if (!deferListRebuild) {
      this.requestListRebuild();
    }
    if (!deferOverlayRefresh) {
      if (!suppressStatus) {
        this.overlay.handleDisplayStatus(`Template created. Rendering visible crosses for "${template.displayName}"...`);
      }
      this.queueOverlayRefreshAfterUi(template.sortID, {
        visibleFirst: true,
        followUpFull: true,
        immediate: true,
      });
    }
    return template;
  }

  /** True when a template's chunks are not cut on the tile grid of its own coords.
   *
   * createTemplateTiles cuts one chunk per tile the image covers: the first column starts at the
   * template's pixel offset, every later one at 0 (rows alike). Every per-tile consumer — the
   * progress counts, the jump, the overlay — finds a tile's pixels under
   * the chunk keyed by that tile. Until 0.87.165 a move shifted the chunk keys by the move
   * instead of cutting them again, so after a move that was not a whole number of tiles each
   * chunk spilled into the next tile, where its pixels were never counted (just
   * the tile holding the template's corner was).
   * @param {Template} template
   * @returns {boolean}
   * @since 0.87.165
   */
  isTemplateChunkGridMisaligned(template) {
    const coords = Array.isArray(template?.coords) ? template.coords.map(Number) : null;
    if (!coords || coords.length < 4 || !coords.every(Number.isFinite)) return false;
    const [tx, ty, px, py] = coords;
    for (const key of template.getChunkKeys?.() ?? []) {
      const parts = String(key).split(',').map(Number);
      if (parts.length < 4 || !parts.every(Number.isFinite)) continue;
      const [ktx, kty, kpx, kpy] = parts;
      if (kpx !== (ktx === tx ? px : 0)) return true;
      if (kpy !== (kty === ty ? py : 0)) return true;
    }
    return false;
  }

  /** isTemplateChunkGridMisaligned, plus the case its keys cannot show: a chunk that sits at the
   * right key but is wider or taller than what is left of its tile (a template inside one tile
   * moved across a tile edge keeps its single, correctly keyed chunk). Reads chunk samples, so it
   * runs only for templates that cover fewer tiles than their box and were never checked
   * (templatesJSON `chunkGrid`).
   * @param {Template} template
   * @returns {Promise<boolean>}
   * @since 0.87.165
   */
  async isTemplateChunkGridBroken(template) {
    if (this.isTemplateChunkGridMisaligned(template)) return true;
    const coords = Array.isArray(template?.coords) ? template.coords.map(Number) : null;
    const width = Number(template?.imageWidth);
    const height = Number(template?.imageHeight);
    if (!coords || coords.length < 4 || !coords.every(Number.isFinite)) return false;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return false;
    const tileSize = this.tileSize;
    const [tx, ty, px, py] = coords;
    const tilesX = Math.floor((px + width - 1) / tileSize) + 1;
    const tilesY = Math.floor((py + height - 1) / tileSize) + 1;
    const keys = template.getChunkKeys?.() ?? [];
    if (keys.length >= tilesX * tilesY) return false;
    for (const key of keys) {
      const parts = String(key).split(',').map(Number);
      if (parts.length < 4 || !parts.every(Number.isFinite)) continue;
      const column = ((parts[0] - tx) % 2048 + 2048) % 2048;
      const row = parts[1] - ty;
      const maxWidth = column === 0 ? Math.min(tileSize - px, width) : Math.min(tileSize, px + width - column * tileSize);
      const maxHeight = row === 0 ? Math.min(tileSize - py, height) : Math.min(tileSize, py + height - row * tileSize);
      if (maxWidth <= 0 || maxHeight <= 0) return true;
      let sample = null;
      try {
        sample = await template.getChunkSamples?.(key, { memorySaving: true });
      } catch (_) {
        sample = null;
      }
      if (!sample) continue;
      if (Number(sample.width) > maxWidth || Number(sample.height) > maxHeight) return true;
    }
    return false;
  }

  /** Cuts a template's chunks again from its image at coords, in place: same storage key, sort
   * order, name, flags and colour toggles. The caller removes the old overlay first and redraws
   * and persists afterwards.
   * @param {Template} template
   * @param {Blob|File} file - the template's image (its top-left at coords)
   * @param {number[]} coords - [tx, ty, px, py]
   * @since 0.87.165
   */
  async rebuildTemplateChunks(template, file, coords) {
    if (!template || !file) throw new Error('Template image unavailable.');
    // Also what moves a template stored as bitmap tiles (server templates before 0.87.168) over.
    const createTileOptions = {
      persistBitmapTiles: false,
      keepBitmapTilesInMemory: false,
      persistChunkSamples: true,
      keepChunkSamplesInMemory: false,
    };
    const previousPalette = template.colorPalette ? { ...template.colorPalette } : {};
    const previousChunked = template.chunked;

    template.file = file;
    template.coords = coords.slice(0, 4).map((value) => Math.trunc(Number(value) || 0));
    template.tilePrefixes = new Set();
    const {
      templateTiles,
      templateTilesBuffers,
      templateChunkSamples,
      templateChunkSampleBuffers,
      templateTileKeys,
    } = await template.createTemplateTiles({
      ...createTileOptions,
      onLargeImage: () => this.dropOverlayRasters(),
    });

    for (const value of Object.values(previousChunked ?? {})) value?.close?.();
    template.chunked = {};
    for (const key of new Set([
      ...templateTileKeys,
      ...Object.keys(templateTiles),
      ...Object.keys(templateTilesBuffers),
      ...Object.keys(templateChunkSamples),
      ...Object.keys(templateChunkSampleBuffers),
    ])) {
      template.chunked[key] = null;
    }
    for (const value of Object.values(templateTiles)) value?.close?.();
    template.chunkedBuffer = templateTilesBuffers;
    template.chunkedSamples = createTileOptions.keepChunkSamplesInMemory === false ? {} : templateChunkSamples;
    template.chunkedSamplesBuffer = templateChunkSampleBuffers;
    template.persistBitmapTiles = createTileOptions.persistBitmapTiles === true;
    template.persistChunkSamples = createTileOptions.persistChunkSamples === true;
    for (const [rgb, meta] of Object.entries(previousPalette)) {
      if (template.colorPalette?.[rgb]) template.colorPalette[rgb].enabled = meta?.enabled !== false;
    }
    this._markChunksReplaced(template);
    template._chunkDefaceFlags?.clear?.();

    const templateStore = this.templatesJSON?.templates?.[template.storageKey];
    if (templateStore) {
      templateStore.coords = template.coords.join(', ');
      templateStore.width = Number.isFinite(template.imageWidth) ? template.imageWidth : templateStore.width;
      templateStore.height = Number.isFinite(template.imageHeight) ? template.imageHeight : templateStore.height;
      templateStore.tileKeys = templateTileKeys;
      templateStore.palette = template.colorPalette;
      templateStore.deface = Math.max(0, Number(template.defacePixelCount) || 0);
      delete templateStore.tiles;
      delete templateStore.samples;
      templateStore.chunkGrid = 1;
    }
    this.clearTileProgress(template);
    return template;
  }

  /** Everything keyed on a template's chunk set has to notice that it was replaced in place. */
  _markChunksReplaced(template) {
    template.chunkRevision = (template.chunkRevision || 0) + 1;
    template._pendingExtractions = null;
    // Consumers compare this string, and two replacements can fall into the same millisecond.
    template.storageTimeString = `${Date.now()}.${template.chunkRevision}`;
    template._tileKeysByPrefix = null;
    template._tileKeysByPrefixVersion = null;
  }

  /** Swaps in a new version of a server template's image at the same position. Only tiles whose
   * pixels changed are converted, built, redrawn and recounted; the rest keep their chunks, their
   * canvases and their progress. The caller persists and redraws (skipping mounted tiles).
   * @param {Template} template
   * @param {Blob|File} file - the new image
   * @param {object} remoteOptions - remote* fields, as for createTemplate
   * @returns {Promise<Template|null>} null when the template was moved or deleted meanwhile
   * @since 0.87.168
   */
  async updateTemplateImage(template, file, remoteOptions = {}) {
    const coordsBefore = template.coords.join(',');
    const revisionBefore = template.chunkRevision;
    // Built apart from the live template, so a failure half way leaves it untouched.
    const next = new Template({
      displayName: template.displayName,
      sortID: template.sortID,
      file,
      coords: template.coords.slice(),
      tileSize: this.tileSize,
      forcePaletteConversion: true,
      sampleNormalizeToPalette: true,
    });
    next.shreadSize = this.drawMult;
    const { templateChunkSampleBuffers, templateTileKeys, reusedTileKeys } = await next.createTemplateTiles({
      persistBitmapTiles: false,
      keepBitmapTilesInMemory: false,
      persistChunkSamples: true,
      keepChunkSamplesInMemory: false,
      trackSource: true,
      reuseChunk: (tileKey) => template.getRawChunkBuffer(tileKey),
      onLargeImage: () => this.dropOverlayRasters(),
    });
    const templateStore = this.templatesJSON?.templates?.[template.storageKey];
    if (
      !templateStore || !this.templatesArray.includes(template)
      || template.coords.join(',') !== coordsBefore || template.chunkRevision !== revisionBefore
    ) return null;

    const reused = new Set(reusedTileKeys);
    const changedKeys = new Set([...template.getChunkKeys(), ...templateTileKeys].filter((key) => !reused.has(key)));
    const previousSamples = template.chunkedSamples ?? {};
    const previousPalette = template.colorPalette ?? {};
    const toggleStatus = this.getPaletteToggledStatus();
    for (const [key, bitmap] of Object.entries(template.chunked ?? {})) {
      if (changedKeys.has(key)) bitmap?.close?.();
    }

    template.chunked = Object.fromEntries(templateTileKeys.map((key) => [key, reused.has(key) ? template.chunked?.[key] ?? null : null]));
    template.chunkedBuffer = {};
    template.chunkedSamplesBuffer = templateChunkSampleBuffers;
    template.chunkedSamples = Object.fromEntries(
      reusedTileKeys.filter((key) => previousSamples[key]).map((key) => [key, previousSamples[key]])
    );
    template.persistBitmapTiles = false;
    template.persistChunkSamples = true;
    template.shreadSize = next.shreadSize;
    template.imageWidth = next.imageWidth;
    template.imageHeight = next.imageHeight;
    template.pixelCount = next.pixelCount;
    template.requiredPixelCount = next.requiredPixelCount;
    template.defacePixelCount = next.defacePixelCount;
    template.tilePrefixes = next.tilePrefixes;
    template.colorPalette = next.colorPalette;
    for (const [rgb, meta] of Object.entries(template.colorPalette)) {
      meta.enabled = previousPalette[rgb] ? previousPalette[rgb].enabled !== false : (toggleStatus[rgb] ?? true);
    }

    templateStore.width = template.imageWidth;
    templateStore.height = template.imageHeight;
    templateStore.tileKeys = templateTileKeys;
    templateStore.palette = template.colorPalette;
    templateStore.deface = Math.max(0, Number(template.defacePixelCount) || 0);
    templateStore.shreadSize = template.shreadSize;
    templateStore.chunkGrid = 1;
    delete templateStore.tiles;
    delete templateStore.samples;
    this._applyRemoteFields(template, templateStore, remoteOptions);

    if (changedKeys.size) {
      this._markChunksReplaced(template);
      this._invalidateOverlayChunks(template, changedKeys);
      this.clearTileProgress({ tilePrefixes: [...changedKeys].map((key) => key.split(',').slice(0, 2).join(',')) });
    }
    consoleLog(`Updated "${template.displayName}" in place: ${changedKeys.size} tile(s) changed, ${reused.size} kept.`);
    return template;
  }

  /** Makes the overlay redraw some chunks of a template and leave the others mounted.
   * @param {Template} template
   * @param {Set<string>} tileKeys - changed, added and removed chunk keys
   * @since 0.87.168
   */
  _invalidateOverlayChunks(template, tileKeys) {
    const sortIDStr = String(template.sortID);
    // A render in flight holds the old pixels, and would cache and mount them.
    if (template.enabled) this.cancelActiveOverlayRender();
    this.invalidateOverlaySortIDSignature(template.sortID);
    for (const key of tileKeys) template._chunkDefaceFlags?.delete(key);

    const fullSourceID = `BM-overlay-full-${sortIDStr}`;
    if (Object.prototype.hasOwnProperty.call(bmCanvas.overlay ?? {}, fullSourceID)) {
      // One canvas for the whole template: it can only be redrawn whole.
      this.invalidateOverlayRasterCacheForTemplate(template.sortID);
      removeLayer(null, template.sortID);
      return;
    }

    // Cells of a chunk are named by their own corner, so match on the tile; a template has one
    // chunk per tile.
    const prefixes = new Set([...tileKeys].map((key) => key.split(',').slice(0, 2).join(',')));
    const isAffected = (key) => prefixes.has(key.split(',').slice(0, 2).join(','));
    for (const cacheKey of [...(this._overlayRasterCacheBySortID.get(sortIDStr) ?? [])]) {
      if (!isAffected(cacheKey)) continue;
      this._overlayRasterCache.delete(cacheKey);
      this._unindexRasterCacheKey(cacheKey);
    }
    const suffix = `-${sortIDStr}`;
    for (const sourceID of [...(this._overlayUnitMountSpec?.keys() ?? [])]) {
      if (sourceID.endsWith(suffix) && isAffected(sourceID.slice('BM-overlay-'.length))) this._overlayUnitMountSpec.delete(sourceID);
    }
    const currentKeys = new Set(template.getChunkKeys());
    const gone = [];
    for (const key of tileKeys) {
      const mount = this._overlayChunkMounts?.get(`${sortIDStr}|${key}`);
      if (!mount) continue;
      if (currentKeys.has(key)) {
        // Stays up until its replacement is drawn over it; no layout has an empty signature.
        mount.sig = '';
      } else {
        gone.push(...mount.sourceIDs);
        this._overlayChunkMounts.delete(`${sortIDStr}|${key}`);
      }
    }
    if (gone.length) removeTemplateCanvasSources(gone, 'overlay');
    const staleErrors = Object.keys(bmCanvas.error ?? {}).filter((sourceID) => (
      sourceID.endsWith(suffix) && isAffected(sourceID.slice('BM-error-'.length))
    ));
    if (staleErrors.length) removeTemplateCanvasSources(staleErrors, 'error');
  }

  /** Writes a server template's remote* metadata to the instance and its stored entry. */
  _applyRemoteFields(template, templateStore, options) {
    const fields = {
      remoteName: options.remoteName || template.displayName,
      remoteManual: options.remoteManual === true,
      remoteStream: normalizeTemplateSyncStreamValue(options.remoteStream),
      remoteUpdatedAt: options.remoteUpdatedAt || null,
      remoteImageUpdatedAt: options.remoteImageUpdatedAt || null,
      remoteFlagsCheckedAt: options.remoteFlagsCheckedAt || null,
      remoteFlagsCheckedAtLocal: options.remoteFlagsCheckedAtLocal || null,
      remoteCoords: Array.isArray(options.remoteCoords) ? options.remoteCoords.map(Number) : null,
      remoteToTop: normalizeFlagValue(options.remoteToTop),
      remoteToTopAt: options.remoteToTopAt || null,
      remoteHighlighted: normalizeFlagValue(options.remoteHighlighted),
      remoteHighlightedAt: options.remoteHighlightedAt || null,
      remoteOrder: Number.isFinite(options.remoteOrder) ? options.remoteOrder : null,
    };
    template.isRemote = true;
    templateStore.remote = true;
    Object.assign(template, fields);
    Object.assign(templateStore, fields);
  }

  requestListRebuild() {
    try {
      // const colorUI = document.querySelector('#bm-contain-colorfilter');
      // if (colorUI) { colorUI.style.display = ''; }
      // Deferred palette list rendering; actual DOM is built in main via helper
      window.postMessage({ source: 'blue-marble', bmEvent: 'bm-rebuild-color-list' }, '*');
    } catch (_) { /* no-op */ }
    try {
      // const templateUI = document.querySelector('#bm-contain-templatefilter');
      // if (templateUI) { templateUI.style.display = ''; }
      // Deferred palette list rendering; actual DOM is built in main via helper
      window.postMessage({ source: 'blue-marble', bmEvent: 'bm-rebuild-template-list' }, '*');
    } catch (_) { /* no-op */ }
  }

  /** Generates a {@link Template} class instance from the JSON object template
   */
  #loadTemplate() {

  }

  /** Stores the JSON object of the loaded templates into TamperMonkey (GreaseMonkey) storage.
   * @since 0.72.7
   */
  async storeTemplates(options = {}) {
    // An explicit write supersedes any queued debounced one.
    if (this._storeTemplatesTimer) {
      clearTimeout(this._storeTemplatesTimer);
      this._storeTemplatesTimer = null;
    }
    this._storeTemplatesPending = false;

    // Buffers live in their own per-template keys and only get rewritten when their contents
    // actually changed, so a metadata-only save (an enabled flip, a palette toggle) never touches
    // them. See _persistTemplateBuffers for how "changed" is decided.
    await this._persistChangedTemplateBuffers(options);

    const data = this.getPersistableTemplatesJSON();
    // Metadata only — no Uint8Arrays reach this — so stringify on the main thread is cheap and
    // avoids the structured-clone round trip to a worker.
    await GM.setValue('bmTemplates', JSON.stringify(data, templateJsonReplacer));
  }

  /** Storage key holding one template's tile/sample buffers.
   * With no part index this is the manifest key; with one it is a payload slice.
   */
  _getTemplateBuffersStorageKey(storageKey, part = null) {
    const base = `bmTemplateBuffers:${storageKey}`;
    return part === null ? base : `${base}:${part}`;
  }

  /** Reads a buffer manifest, tolerating both the chunked and pre-chunking layouts.
   * @returns {Promise<{parts:number}|object|null>}
   */
  async _readTemplateBufferManifest(storageKey) {
    const raw = await readTemplateStorageValue(this._getTemplateBuffersStorageKey(storageKey), '');
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch (_) {
      return null;
    }
  }

  /** Measures how much GM storage each template's buffers occupy.
   * Diagnostic for "Message exceeded maximum allowed size of 64MiB": Tampermonkey moves storage
   * over Chrome's extension messaging channel. Reports per-template and total bytes, flags any
   * slice that fails to read back, and reports the compressed-vs-raw split.
   * @returns {Promise<object>}
   * @since 0.87.79
   */
  async reportStorageUsage() {
    const rows = [];
    let total = 0;
    const storageKeys = Object.keys(this.templatesJSON?.templates || {});
    for (const storageKey of storageKeys) {
      const manifest = await this._readTemplateBufferManifest(storageKey).catch(() => null);
      const parts = Number.isFinite(manifest?.parts) ? manifest.parts : (manifest ? 1 : 0);
      let bytes = 0;
      let compressed = false;
      const failedParts = [];
      for (let index = 0; index < parts; index++) {
        const key = Number.isFinite(manifest?.parts)
          ? this._getTemplateBuffersStorageKey(storageKey, index)
          : this._getTemplateBuffersStorageKey(storageKey);
        try {
          const slice = await readTemplateStorageValue(key, '');
          if (!slice) { failedParts.push(index); continue; }
          if (index === 0 && slice.startsWith(TEMPLATE_BUFFER_GZIP_PREFIX)) compressed = true;
          bytes += slice.length; // base64 payload: characters ~= bytes
        } catch (_) {
          failedParts.push(index);
        }
      }
      total += bytes;
      rows.push({
        name: this.templatesJSON?.templates?.[storageKey]?.name ?? storageKey,
        storageKey,
        parts,
        bytes,
        MiB: (bytes / 1048576).toFixed(2),
        compressed,
        failedParts,
      });
    }

    const metadata = JSON.stringify(this.getPersistableTemplatesJSON(), templateJsonReplacer).length;
    total += metadata;
    rows.sort((a, b) => b.bytes - a.bytes);

    // IndexedDB bytes are reported separately: they do NOT cross the extension messaging
    // channel, so they never count toward the 64MiB ceiling that breaks startup. Only the GM
    // total above does.
    let indexedDb = { available: canUseTemplateBufferDb(), templates: [], totalBytes: 0 };
    if (canUseTemplateBufferDb()) {
      try {
        const idbRows = await reportTemplateBufferBytes();
        let idbTotal = 0;
        for (const row of idbRows) idbTotal += row.bytes;
        indexedDb = {
          available: true,
          // `persisted: false` on mobile means these buffers can be evicted by the browser.
          quota: await estimateStorageQuota(),
          totalBytes: idbTotal,
          totalMiB: (idbTotal / 1048576).toFixed(2),
          templates: idbRows
            .map((row) => ({
              ...row,
              name: this.templatesJSON?.templates?.[row.storageKey]?.name ?? row.storageKey,
              MiB: (row.bytes / 1048576).toFixed(2),
            }))
            .sort((a, b) => b.bytes - a.bytes),
        };
      } catch (error) {
        indexedDb = { available: true, error: error?.message || String(error), templates: [], totalBytes: 0 };
      }
    }

    return {
      gmStorageTotal: total,
      gmStorageTotalMiB: (total / 1048576).toFixed(2),
      metadataBytes: metadata,
      metadataMiB: (metadata / 1048576).toFixed(2),
      // Only GM storage rides the capped channel.
      overChromeLimit: total > 64 * 1048576,
      legacyGmBuffersRemaining: rows.filter((row) => row.bytes > 0).length,
      compressionAvailable: canCompressTemplateBuffers(),
      indexedDb,
      templates: rows,
    };
  }

  /** Deletes buffer keys that no live template refers to.
   * The read guard keeps an oversized legacy key from stranding boot, but the key itself stays in
   * storage and keeps failing on every load. This is the cleanup: it enumerates every
   * `bmTemplateBuffers:*` key, keeps only those belonging to a template still present in
   * `templatesJSON` (and within that template's declared part count), and deletes the rest.
   * Reachable from the page console as `RusMarble.purgeStorage()`.
   * @returns {Promise<{deleted:string[], kept:number, unavailable?:boolean}>}
   * @since 0.87.80
   */
  async purgeOrphanTemplateBuffers() {
    if (typeof GM.listValues !== 'function' || typeof GM.deleteValue !== 'function') {
      return { deleted: [], kept: 0, unavailable: true };
    }
    const keys = await GM.listValues().catch(() => []);
    const live = new Set();
    for (const storageKey of Object.keys(this.templatesJSON?.templates || {})) {
      const manifestKey = this._getTemplateBuffersStorageKey(storageKey);
      live.add(manifestKey);
      // The manifest read is guarded, so a hostile key here degrades to "no parts" rather than
      // hanging; its slices then look orphaned and get swept, which is the desired outcome.
      const manifest = await this._readTemplateBufferManifest(storageKey).catch(() => null);
      const parts = Number.isFinite(manifest?.parts) ? manifest.parts : 0;
      for (let index = 0; index < parts; index++) {
        live.add(this._getTemplateBuffersStorageKey(storageKey, index));
      }
    }
    const deleted = [];
    for (const key of keys) {
      if (typeof key !== 'string' || !key.startsWith('bmTemplateBuffers:')) continue;
      if (live.has(key)) continue;
      try {
        await GM.deleteValue(key);
        deleted.push(key);
      } catch (_) {}
    }

    // Sweep IndexedDB records whose template no longer exists.
    const deletedFromDb = [];
    if (canUseTemplateBufferDb()) {
      const liveTemplates = new Set(Object.keys(this.templatesJSON?.templates || {}));
      try {
        for (const storageKey of await listTemplateBufferKeys()) {
          if (liveTemplates.has(storageKey)) continue;
          try {
            await deleteTemplateBuffers(storageKey);
            deletedFromDb.push(storageKey);
          } catch (_) {}
        }
      } catch (_) {}
    }

    return {
      deleted,
      deletedFromIndexedDb: deletedFromDb,
      kept: live.size,
      readFailures: [...templateBufferReadFailures],
    };
  }

  /** Removes a template's legacy GM-storage buffer manifest and every payload slice it refers to.
   * Buffers now live in IndexedDB; this only cleans up what the GM-storage era left behind.
   */
  async _deleteLegacyTemplateBufferKeys(storageKey, knownParts = null) {
    if (typeof GM.deleteValue !== 'function') return;
    let parts = knownParts;
    if (parts === null) {
      const manifest = await this._readTemplateBufferManifest(storageKey).catch(() => null);
      parts = Number.isFinite(manifest?.parts) ? manifest.parts : 0;
    }
    for (let index = 0; index < parts; index++) {
      try { await GM.deleteValue(this._getTemplateBuffersStorageKey(storageKey, index)); } catch (_) {}
    }
    try { await GM.deleteValue(this._getTemplateBuffersStorageKey(storageKey)); } catch (_) {}
  }

  /** Removes a template's buffers from both stores. */
  async _deleteTemplateBufferKeys(storageKey, knownParts = null) {
    if (canUseTemplateBufferDb()) {
      try { await deleteTemplateBuffers(storageKey); } catch (_) {}
    }
    await this._deleteLegacyTemplateBufferKeys(storageKey, knownParts);
  }

  /** A cheap stand-in for the buffer payload's identity: which chunks exist and how big each is.
   * Comparing this is O(tiles); comparing the actual bytes would be O(megabytes). It catches
   * every way the buffers can change in practice — new template, re-import, repositioning
   * (which rekeys the chunks), and lazily-added sample buffers.
   */
  _getTemplateBufferFingerprint(template) {
    const sizeOf = (value) => {
      if (!value) return 0;
      if (value instanceof Uint8Array) return value.length;
      if (typeof value === 'string') return value.length;
      return 0;
    };
    const tileKeys = (template.getChunkKeys?.() ?? []).slice().sort();
    const parts = [];
    for (const tileKey of tileKeys) {
      parts.push(`${tileKey}:${sizeOf(template.chunkedBuffer?.[tileKey])}:${sizeOf(template.chunkedSamplesBuffer?.[tileKey])}`);
    }
    // Sizes alone miss a replaced image: a dense chunk is as big as its tile whatever is in it.
    return `${template.chunkRevision || 0}#${parts.join('|')}`;
  }

  /** Writes the buffer blob for every template whose buffers changed since the last write. */
  async _persistChangedTemplateBuffers(options = {}) {
    const teardown = options?.teardown === true;
    if (!this._persistedBufferFingerprints) this._persistedBufferFingerprints = new Map();
    for (const template of (this.templatesArray || [])) {
      const storageKey = template?.storageKey;
      if (!storageKey) continue;
      const fingerprint = this._getTemplateBufferFingerprint(template);
      if (this._persistedBufferFingerprints.get(storageKey) === fingerprint) continue;

      const tileKeys = template.getChunkKeys?.() ?? [];
      const payload = {
        tiles: template.getPersistableChunkBuffers?.(tileKeys) ?? {},
        samples: template.getPersistableChunkSampleBuffers?.(tileKeys) ?? {},
      };

      // IndexedDB structured-clones the Uint8Arrays straight through: no base64, no
      // JSON.stringify, no gzip, no chunking, and no worker round trip. That is why this path is
      // both smaller on disk and fast enough to run inline during a teardown flush.
      if (canUseTemplateBufferDb()) {
        try {
          await writeTemplateBuffers(storageKey, payload, { compress: !teardown });
          // Retire whatever the GM-storage era left behind for this template, so the two copies
          // cannot both count against storage.
          await this._deleteLegacyTemplateBufferKeys(storageKey);
          this._persistedBufferFingerprints.set(storageKey, fingerprint);
          continue;
        } catch (error) {
          consoleWarn('IndexedDB write failed; falling back to GM storage.', error);
        }
      }

      // Fallback only: IndexedDB unavailable (or the write failed). This is the old GM-storage
      // path, kept intact — it still carries the 64MiB aggregate risk, hence the fallback status.
      let json;
      let alreadyCompressed = false;
      if (templateWorkerManager.canUseWorkers()) {
        const result = await templateWorkerManager
          .runTask('serializeJson', { data: payload, compress: !teardown })
          .catch(() => null);
        if (result?.json) {
          json = result.json;
          alreadyCompressed = result.compressed === true;
        } else {
          json = JSON.stringify(payload, templateJsonReplacer);
        }
      } else {
        json = JSON.stringify(payload, templateJsonReplacer);
      }
      const previousParts = Number.isFinite(this._persistedBufferParts?.get(storageKey))
        ? this._persistedBufferParts.get(storageKey)
        : (Number((await this._readTemplateBufferManifest(storageKey).catch(() => null))?.parts) || 0);
      const storedPayload = (teardown || alreadyCompressed)
        ? json
        : ((await compressTemplateBufferPayload(json)) ?? json);

      const partCount = Math.max(1, Math.ceil(storedPayload.length / TEMPLATE_BUFFER_CHUNK_CHARS));
      for (let index = 0; index < partCount; index++) {
        const slice = storedPayload.slice(index * TEMPLATE_BUFFER_CHUNK_CHARS, (index + 1) * TEMPLATE_BUFFER_CHUNK_CHARS);
        await GM.setValue(this._getTemplateBuffersStorageKey(storageKey, index), slice);
      }
      await GM.setValue(this._getTemplateBuffersStorageKey(storageKey), JSON.stringify({ parts: partCount }));
      for (let index = partCount; index < previousParts; index++) {
        try { await GM.deleteValue?.(this._getTemplateBuffersStorageKey(storageKey, index)); } catch (_) {}
      }
      if (!this._persistedBufferParts) this._persistedBufferParts = new Map();
      this._persistedBufferParts.set(storageKey, partCount);
      this._persistedBufferFingerprints.set(storageKey, fingerprint);
    }
  }

  /** Loads a template's buffers, preferring IndexedDB and migrating legacy GM-storage data.
   * Templates saved before the IndexedDB move still live in GM keys; the first successful read
   * of one copies it across and deletes the originals, which is what actually drains the
   * oversized GM storage that broke script startup.
   * Returns null when absent.
   */
  async _loadTemplateBuffers(storageKey) {
    if (canUseTemplateBufferDb()) {
      try {
        const stored = await readTemplateBuffers(storageKey);
        if (stored && (Object.keys(stored.tiles).length || Object.keys(stored.samples).length)) {
          return stored;
        }
      } catch (error) {
        consoleWarn('IndexedDB read failed; falling back to GM storage.', error);
      }
    }
    const legacy = await this._loadLegacyTemplateBuffers(storageKey);
    if (legacy && canUseTemplateBufferDb()) {
      try {
        await writeTemplateBuffers(storageKey, legacy);
        await this._deleteLegacyTemplateBufferKeys(storageKey);
        consoleLog(`Migrated template buffers to IndexedDB: ${storageKey}`);
      } catch (error) {
        consoleWarn('Failed to migrate template buffers to IndexedDB.', error);
      }
    }
    return legacy;
  }

  /** The pre-IndexedDB reader: chunked (or single-blob) base64 payloads in GM storage. */
  async _loadLegacyTemplateBuffers(storageKey) {
    try {
      const manifest = await this._readTemplateBufferManifest(storageKey);
      if (!manifest || typeof manifest !== 'object') return null;

      let parsed;
      if (Number.isFinite(manifest.parts)) {
        const slices = [];
        for (let index = 0; index < manifest.parts; index++) {
          const slice = await readTemplateStorageValue(this._getTemplateBuffersStorageKey(storageKey, index), '');
          if (!slice) return null; // incomplete payload — treat as absent rather than corrupt
          slices.push(slice);
        }
        // Payloads written before compression existed are plain JSON; the prefix check inside
        // decompressTemplateBufferPayload passes those through unchanged.
        parsed = JSON.parse(await decompressTemplateBufferPayload(slices.join('')));
        if (!this._persistedBufferParts) this._persistedBufferParts = new Map();
        this._persistedBufferParts.set(storageKey, manifest.parts);
      } else {
        // Pre-chunking layout: the manifest key held the whole payload.
        parsed = manifest;
      }

      if (!parsed || typeof parsed !== 'object') return null;
      return {
        tiles: (parsed.tiles && typeof parsed.tiles === 'object') ? parsed.tiles : {},
        samples: (parsed.samples && typeof parsed.samples === 'object') ? parsed.samples : {},
      };
    } catch (_) {
      return null;
    }
  }

  /** Coalescing wrapper around {@link storeTemplates}.
   * Persisting re-serializes every template's tile/sample buffers (megabytes of base64), so
   * calling it straight from a UI handler stalls the click. Cheap metadata flips (enabled flag,
   * palette toggles) should use this instead: the in-memory JSON is already updated, and the
   * expensive write is deferred and collapsed across bursts of toggles.
   * @param {number} delayMs
   */
  storeTemplatesDebounced(delayMs = 800) {
    if (this._storeTemplatesTimer) clearTimeout(this._storeTemplatesTimer);
    this._storeTemplatesPending = true;
    if (!this._storeTemplatesFlushHooked) {
      this._storeTemplatesFlushHooked = true;
      const flush = () => { this.flushStoreTemplates(); };
      window.addEventListener('pagehide', flush);
      window.addEventListener('beforeunload', flush);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flush();
      });
    }
    this._storeTemplatesTimer = setTimeout(() => {
      this._storeTemplatesTimer = null;
      this._storeTemplatesPending = false;
      this.storeTemplates().catch(() => {});
    }, delayMs);
  }

  /** Immediately performs any pending debounced persist. */
  flushStoreTemplates() {
    if (this._storeTemplatesTimer) {
      clearTimeout(this._storeTemplatesTimer);
      this._storeTemplatesTimer = null;
    }
    if (!this._storeTemplatesPending) return Promise.resolve();
    this._storeTemplatesPending = false;
    // Teardown: skip compression so the write can land synchronously enough to survive unload.
    return this.storeTemplates({ teardown: true }).catch(() => {});
  }

  getPersistableTemplatesJSON() {
    const source = this.templatesJSON || {
      whoami: 'BlueMarble',
      scriptVersion: this.version,
      schemaVersion: this.templatesVersion,
      templates: {},
    };
    const templates = {};
    for (const [storageKey, templateStore] of Object.entries(source.templates || {})) {
      templates[storageKey] = { ...templateStore };
    }
    const templateByKey = new Map(
      (this.templatesArray || [])
        .filter((template) => template?.storageKey)
        .map((template) => [template.storageKey, template])
    );
    for (const [storageKey, templateStore] of Object.entries(templates)) {
      const template = templateByKey.get(storageKey);
      if (!template) continue;
      templateStore.tileKeys = template.getChunkKeys?.() ?? templateStore.tileKeys ?? [];
      // Buffers are persisted separately by _persistChangedTemplateBuffers. Dropping them here is
      // what makes a metadata save cost kilobytes instead of megabytes.
      delete templateStore.tiles;
      delete templateStore.samples;
    }
    return {
      ...source,
      templates,
    };
  }

  /** Deletes a template from the JSON object.
   * Also delete's the corrosponding {@link Template} class instance
   */
  async deleteTemplate(storageKey, options = {}) {
    const deferPersist = options?.deferPersist === true;
    const deferListRebuild = options?.deferListRebuild === true;
    const suppressStatus = options?.suppressStatus === true;
    // Delete the template class instance
    const targetTemplate = this.templatesArray.find(template => template.storageKey === storageKey);
    if (targetTemplate === undefined) return;
    const removeIndex = this.templatesArray.indexOf(targetTemplate);
    this.templatesArray.splice(removeIndex, 1);

    // Delete the JSON Entry
    const templates = this.templatesJSON?.templates;
    if (templates && templates?.[storageKey]) {
      delete templates[storageKey];
    }

    // Drop the template's separate buffer blob, otherwise it lingers in storage forever.
    const knownParts = this._persistedBufferParts?.get(storageKey) ?? null;
    this._persistedBufferFingerprints?.delete(storageKey);
    this._persistedBufferParts?.delete(storageKey);
    try {
      await this._deleteTemplateBufferKeys(storageKey, knownParts);
    } catch (_) {}

    // reset related tiles
    this.clearTileProgress(targetTemplate);
    removeLayer(null, targetTemplate.sortID);

    if (!suppressStatus) {
      this.overlay.handleDisplayStatus(`Template ${targetTemplate.displayName} is deleted!`);
    }
  
    if (!deferPersist) {
      await this.storeTemplates();
    }
    if (!deferListRebuild) {
      this.requestListRebuild();
    }
  }

  /** Disables the template from view
   */
  async disableTemplate() {

    // Creates the JSON object if it does not already exist
    if (!this.templatesJSON) {this.templatesJSON = await this.createJSON(); consoleLog(`Creating JSON...`);}
  }

  /** Draws all templates on the specified tile.
   * This method handles the rendering of template overlays on individual tiles.
   * @param {File} tileBlob - The pixels that are placed on a tile
   * @param {Array<number>} tileCoords - The tile coordinates [x, y]
   * @since 0.65.77
   */
  async countTemplateStatus(tileBlob, tileCoords, options = null) {
    void options;
    const yieldUi = createUiWorkScheduler();

    const tileCoordsPadded = tileCoords[0].toString().padStart(4, '0') + ',' + tileCoords[1].toString().padStart(4, '0');

    const involvedTemplates = this.getInvolvedTemplates(tileCoords);
    if (involvedTemplates.length === 0) return;
    const progressEpoch = this._tileProgressEpochs.get(tileCoordsPadded) ?? 0;

    const currentMemorySavingMode = this.isMemorySavingModeOn();
    const templatesTilesToHandle = involvedTemplates.flatMap((template) => {
      const matchingTiles = this._getTileKeysByPrefixMap(template).get(tileCoordsPadded) ?? [];
      if (!matchingTiles.length) return [];
      if (matchingTiles.length > 1) {
        consoleLog(
          '[TemplateProgress] Multiple chunks matched same tile prefix; processing all chunks.',
          {
            tilePrefix: tileCoordsPadded,
            template: template?.displayName,
            storageKey: template?.storageKey,
            chunkCount: matchingTiles.length,
            chunkKeys: matchingTiles,
          }
        );
      }
      return matchingTiles.map((tileKey) => {
        const coords = tileKey.split(',');
        return {
          template,
          tileKey,
          tileCoords: [+coords[0], +coords[1]],
          pixelCoords: [+coords[2], +coords[3]],
        };
      });
    });

    const templateCount = templatesTilesToHandle?.length || 0;
    const enabledTemplateCount = this.templatesArray.filter((template) => template.enabled).length;
    const errorMapOnlyEnabledColors = this.isErrorMapShown() && this.isErrorMapOnlyEnabledColorsShown();
    const displayedColorList = errorMapOnlyEnabledColors ? this.getDisplayedColorsSorted() : null;
    const displayedColors = displayedColorList ? new Set(displayedColorList) : null;

    let paintedCount = 0;
    let wrongCount = 0;
    let requiredCount = 0;
    let paletteStats = {};
    let templateStats = {};

    const isErrorMapShown = this.isErrorMapShown();
    const tileSize = this.tileSize;
    const exampleMax = this.getTemplateExampleLimit();

    // ── Fast path: hand the encoded tile to a worker and stay off the main thread entirely ──
    // The main thread never decodes the PNG, never allocates the 1MB pixel buffer, and never
    // copies it per template. All chunks landing on this tile are counted in one call.
    if (templateWorkerManager.canUseWorkers()) {
      const batched = await this._countTemplateStatusInWorker({
        tileBlob, tileCoords, tileSize, templatesTilesToHandle,
        isErrorMapShown, exampleMax, errorMapOnlyEnabledColors, displayedColorList,
        currentMemorySavingMode,
      }).catch((exception) => {
        console.warn('Worker tile progress scan failed; falling back to main thread:', exception);
        return null;
      });
      if (batched) {
        this._finishTileProgress(tileCoordsPadded, templateCount, batched, enabledTemplateCount, progressEpoch);
        return tileBlob;
      }
    }

    // ── Fallback: decode and scan on the main thread (no worker support, or the worker failed) ──
    const tileBitmap = await createBitmapPreservingPixels(tileBlob);

    let canvas = new OffscreenCanvas(tileSize, tileSize);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.imageSmoothingEnabled = false;
    context.beginPath();
    context.rect(0, 0, tileSize, tileSize);
    context.clip();
    context.clearRect(0, 0, tileSize, tileSize);
    context.drawImage(tileBitmap, 0, 0, tileSize, tileSize);
    tileBitmap.close();
    const tilePixels = context.getImageData(0, 0, tileSize, tileSize).data;

    for (const templateTile of templatesTilesToHandle) {
      await yieldUi();
      const template = templateTile.template;
      const templateKey = template.storageKey;
      const sampleData = await template.getChunkSamples(templateTile.tileKey, {
        memorySaving: currentMemorySavingMode,
      });
      if (!sampleData) {
        continue;
      }

      const errorWidth = Math.max(0, Math.trunc(Number(sampleData.width) || 0));
      const errorHeight = Math.max(0, Math.trunc(Number(sampleData.height) || 0));
      let errorCanvas = null;
      let errorContext = null;
      let errorImage = null;
      let errorData = null;

      const templateTileEnabled = this.isTemplateUserEnabled(template);
      if (isErrorMapShown && templateTileEnabled) {
        errorCanvas = new OffscreenCanvas(errorWidth, errorHeight);
        errorContext = errorCanvas.getContext('2d', { willReadFrequently: true });
        // Use a zero-filled buffer rather than getImageData — in anti-fingerprinting
        // browsers (Brave) getImageData adds noise to alpha=0 background pixels,
        // which makes them visibly colored on the map.
        errorData = new Uint8ClampedArray(errorWidth * errorHeight * 4);
      }

      const offsetXResult = templateTile.pixelCoords[0];
      const offsetYResult = templateTile.pixelCoords[1];

      try {
        const encodedSampleBytes = sampleData ? encodeChunkSampleBytes(sampleData) : null;
        const workerTilePixels = tilePixels.slice();
        const workerResult = encodedSampleBytes
          ? await templateWorkerManager.runTask('scanTileProgress', {
            sampleData: encodedSampleBytes,
            tilePixels: workerTilePixels,
            tileSize,
            offsetX: offsetXResult,
            offsetY: offsetYResult,
            tileCoords,
            templateEnabled: templateTileEnabled,
            templateKey,
            exampleMax,
            errorMapOnlyEnabledColors,
            displayedColors: displayedColorList,
            includeErrorMap: isErrorMapShown && templateTileEnabled,
            errorWidth,
            errorHeight,
          }, {
            transferList: [
              encodedSampleBytes.buffer,
              workerTilePixels.buffer,
            ],
          }).catch(() => null) // degrade to the main-thread scan below rather than losing the tile
          : null;

        if (workerResult) {
          paintedCount += workerResult.paintedCount || 0;
          wrongCount += workerResult.wrongCount || 0;
          requiredCount += workerResult.requiredCount || 0;
          mergeSerializedPaletteProgress(paletteStats, workerResult.paletteStats, exampleMax);
          mergeSerializedTemplateProgress(templateStats, workerResult.templateStats);

          if (
            isErrorMapShown
            && templateTileEnabled
            && workerResult.errorData instanceof Uint8ClampedArray
          ) {
            errorImage = new ImageData(workerResult.errorData, errorWidth, errorHeight);
            errorContext.putImageData(errorImage, 0, 0);
            addTemplateCanvas(template.sortID, templateTile.tileKey, [errorWidth, errorHeight], errorCanvas, "error");
            cleanUpCanvas(errorCanvas);
            errorCanvas = null;
          }
        } else {
          const progress = collectTemplateProgressFromSamples({
            sampleData,
            tilePixels,
            tileSize,
            offsetX: offsetXResult,
            offsetY: offsetYResult,
            tileCoords,
            templateEnabled: templateTileEnabled,
            templateKey,
            paletteStats,
            templateStats,
            exampleMax,
            errorMapOnlyEnabledColors,
            displayedColors,
            errorData: isErrorMapShown && templateTileEnabled ? errorData : null,
            errorWidth,
          });
          paintedCount += progress.paintedCount;
          wrongCount += progress.wrongCount;
          requiredCount += progress.requiredCount;

          if (isErrorMapShown && templateTileEnabled) {
            errorContext.putImageData(new ImageData(errorData, errorWidth, errorHeight), 0, 0);
            addTemplateCanvas(template.sortID, templateTile.tileKey, [errorWidth, errorHeight], errorCanvas, "error");
            cleanUpCanvas(errorCanvas);
            errorCanvas = null;
          }
        }
      } catch (exception) {
        console.warn('Failed to compute per-tile painted/wrong stats:', exception);
      }
    }

    cleanUpCanvas(canvas);

    this._finishTileProgress(
      tileCoordsPadded,
      templateCount,
      { paintedCount, wrongCount, requiredCount, paletteStats, templateStats },
      enabledTemplateCount,
      progressEpoch
    );

    return tileBlob;
  }

  /** Counts every template chunk on one map tile in a single worker call.
   * The encoded tile is transferred rather than decoded here, so the main thread does no image
   * decoding, no getImageData readback, and no per-template pixel copies.
   * @returns {Promise<object|null>} accumulated stats, or null if there was nothing to scan
   * @since 0.87.71
   */
  async _countTemplateStatusInWorker({
    tileBlob, tileCoords, tileSize, templatesTilesToHandle,
    isErrorMapShown, exampleMax, errorMapOnlyEnabledColors, displayedColorList,
    currentMemorySavingMode,
  }) {
    const prepared = [];
    for (const templateTile of templatesTilesToHandle) {
      const template = templateTile.template;
      // The stored chunk goes to the worker as it is: decoding it here first would cost ~9x its
      // size in memory, only to encode it again. Its header has the size, which is all this needs.
      const storedBytes = template.getRawChunkBuffer(templateTile.tileKey);
      const storedHeader = storedBytes ? readChunkSampleHeader(storedBytes) : null;
      const sampleData = storedHeader ?? await template.getChunkSamples(templateTile.tileKey, {
        memorySaving: currentMemorySavingMode,
      });
      if (!sampleData) continue;
      const templateTileEnabled = this.isTemplateUserEnabled(template);
      prepared.push({
        source: storedHeader ? storedBytes : sampleData,
        entry: {
          tileKey: templateTile.tileKey,
          sortID: template.sortID,
          templateKey: template.storageKey,
          templateEnabled: templateTileEnabled,
          offsetX: templateTile.pixelCoords[0],
          offsetY: templateTile.pixelCoords[1],
          includeErrorMap: isErrorMapShown && templateTileEnabled,
          errorWidth: Math.max(0, Math.trunc(Number(sampleData.width) || 0)),
          errorHeight: Math.max(0, Math.trunc(Number(sampleData.height) || 0)),
        },
      });
    }

    if (!prepared.length) return null;

    // Scans of a tile always go to the same worker, which keeps the decoded samples between scans
    // (templateSampleResidency.js); bytes are only encoded and sent when that worker lacks them.
    // Memory-saving mode keeps nothing resident and always sends bytes.
    const cacheSamples = !currentMemorySavingMode;
    const slot = templateWorkerManager.getSlotForKey(`${tileCoords[0]},${tileCoords[1]}`);
    sampleResidencyHints.syncPoolEpoch(templateWorkerManager.getPoolEpoch());

    const runScan = async (forceBytes) => {
      const entries = [];
      const transferList = [];
      const sentSampleIds = [];
      for (const { source, entry } of prepared) {
        const sampleId = cacheSamples ? getResidentSampleId(source) : 0;
        if (!forceBytes && sampleId && sampleResidencyHints.has(slot, sampleId)) {
          entries.push({ ...entry, sampleId });
          continue;
        }
        const sampleBytes = source instanceof Uint8Array ? source.slice() : encodeChunkSampleBytes(source);
        if (!sampleBytes) continue;
        entries.push({ ...entry, sampleId, sampleData: sampleBytes });
        transferList.push(sampleBytes.buffer);
        if (sampleId) sentSampleIds.push(sampleId);
      }
      if (!entries.length) return null;
      const tileBytes = new Uint8Array(await tileBlob.arrayBuffer());
      transferList.push(tileBytes.buffer);
      const result = await templateWorkerManager.runTask('scanTileProgressBatch', {
        tileBytes,
        tileSize,
        tileCoords,
        entries,
        exampleMax,
        errorMapOnlyEnabledColors,
        displayedColors: displayedColorList,
        cacheSamples,
      }, { transferList, slot });
      if (result) {
        for (const sampleId of sentSampleIds) sampleResidencyHints.add(slot, sampleId);
        sampleResidencyHints.removeAll(slot, result.evictedSampleIds);
        sampleResidencyHints.removeAll(slot, result.missingSampleIds);
      }
      return result;
    };

    let result = await runScan(false);
    if (result?.missingSampleIds?.length) {
      profiler.record('worker:residentSamplesMiss', result.missingSampleIds.length);
      result = await runScan(true);
    }

    if (!result || result.missingSampleIds?.length) return null;

    // The error map is an optional debug overlay; painting it is the only main-thread pixel work
    // left, and only when the user has it turned on.
    for (const errorMap of (result.errorMaps || [])) {
      if (!(errorMap?.errorData instanceof Uint8ClampedArray)) continue;
      if (!(errorMap.errorWidth > 0 && errorMap.errorHeight > 0)) continue;
      const errorCanvas = new OffscreenCanvas(errorMap.errorWidth, errorMap.errorHeight);
      const errorContext = errorCanvas.getContext('2d');
      errorContext.putImageData(new ImageData(errorMap.errorData, errorMap.errorWidth, errorMap.errorHeight), 0, 0);
      addTemplateCanvas(errorMap.sortID, errorMap.tileKey, [errorMap.errorWidth, errorMap.errorHeight], errorCanvas, "error");
      cleanUpCanvas(errorCanvas);
    }

    return {
      paintedCount: result.paintedCount || 0,
      wrongCount: result.wrongCount || 0,
      requiredCount: result.requiredCount || 0,
      paletteStats: result.paletteStats || {},
      templateStats: result.templateStats || {},
    };
  }

  /** Records a tile's counted stats and refreshes the status line / progress UI.
   * Shared by the worker and main-thread counting paths.
   */
  _finishTileProgress(tileCoordsPadded, templateCount, stats, enabledTemplateCount, progressEpoch = null) {
    // The tile's progress was cleared while this scan ran (a template on it was added, removed,
    // moved or toggled): these counts are for the old template list. The recount queued by
    // clearTileProgress stores the right ones.
    if (progressEpoch !== null && (this._tileProgressEpochs.get(tileCoordsPadded) ?? 0) !== progressEpoch) return;
    if (templateCount === 0) {
      if (this.tileProgress.has(tileCoordsPadded)) {
        this._deleteTileProgress(tileCoordsPadded);
      }
    } else {
      this._setTileProgress(tileCoordsPadded, {
        painted: stats.paintedCount,
        required: stats.requiredCount,
        wrong: stats.wrongCount,
        palette: stats.paletteStats,
        template: stats.templateStats,
      });
    }

    // Use running totals — O(templates) instead of O(tiles × templates).
    let aggPainted = 0;
    for (const template of (this.templatesArray ?? [])) {
      if (!template.enabled) continue;
      aggPainted += this._runningTemplate[template.storageKey]?.painted || 0;
    }

    const totalRequired = this.templatesArray.reduce((sum, template) =>
      sum + (template.enabled ? (template.requiredPixelCount || template.pixelCount || 0) : 0), 0);

    const paintedStr = _numberFormat.format(aggPainted);
    const requiredStr = _numberFormat.format(totalRequired);
    const wrongStr = _numberFormat.format(totalRequired - aggPainted);

    this.overlay.handleDisplayStatus(
      `Displaying ${enabledTemplateCount} template${enabledTemplateCount == 1 ? '' : 's'}.\nPainted ${paintedStr} / ${requiredStr} • Wrong ${wrongStr}`
    );

    if (typeof window.scheduleProgressUiRefresh === 'function') {
      window.scheduleProgressUiRefresh();
    } else {
      window.buildColorFilterList?.();
      window.buildTemplateFilterList?.();
    }
  }

    /** Add the template overlay layer to the map
   * @param {number?} sortID
   * @since 0.86.1
   */
  async createOverlayOnMap(sortID = null, options = null) {
    if (!this._overlayRebuildState) {
      this._overlayRebuildState = {
        timer: null,
        pendingSortID: undefined,
        pendingOptions: null,
        promise: null,
        resolve: null,
        reject: null,
        running: false,
        needsRun: false,
        lastFullRebuildAt: 0,   // timestamp of last full (non-prefix-scoped) rebuild completion
        lastScopedRebuildAt: 0, // timestamp of last prefix-scoped rebuild completion
      };
    }

    const state = this._overlayRebuildState;
    let normalizedOptions = options ? { ...options } : null;
    if (normalizedOptions?.visibleFirst && !normalizedOptions.tilePrefixes) {
      const visiblePrefixes = this.getVisibleTilePrefixes();
      if (visiblePrefixes && visiblePrefixes.size) {
        normalizedOptions.tilePrefixes = visiblePrefixes;
        normalizedOptions.followUpFull = true;
        if (normalizedOptions.immediate === undefined) normalizedOptions.immediate = true;
      } else {
        normalizedOptions = null;
      }
    }
    if (normalizedOptions?.tilePrefixes && !(normalizedOptions.tilePrefixes instanceof Set)) {
      normalizedOptions.tilePrefixes = new Set(normalizedOptions.tilePrefixes);
    }

    const mergeSortId = (current, next) => {
      if (next === null) return null;
      if (current === undefined) return next;
      if (current === null) return null;
      return current === next ? current : null;
    };

    state.pendingSortID = mergeSortId(state.pendingSortID, sortID);
    state.pendingOptions = normalizedOptions;

    if (state.running) {
      state.needsRun = true;
      return state.promise || Promise.resolve();
    }

    // Rate-limit rebuilds: full rebuilds cooldown 2s, scoped-prefix rebuilds cooldown 500ms.
    // immediate:true bypasses both (used for color-completion and visibleFirst triggers).
    const FULL_REBUILD_COOLDOWN_MS = 2000;
    const SCOPED_REBUILD_COOLDOWN_MS = 500;
    const isFullRebuild = !normalizedOptions?.tilePrefixes;
    const msSinceLastFull = getNowMs() - state.lastFullRebuildAt;
    const msSinceLastScoped = getNowMs() - state.lastScopedRebuildAt;
    const delayMs = normalizedOptions?.immediate
      ? 0
      : isFullRebuild && msSinceLastFull < FULL_REBUILD_COOLDOWN_MS
        ? FULL_REBUILD_COOLDOWN_MS - msSinceLastFull
        : !isFullRebuild && msSinceLastScoped < SCOPED_REBUILD_COOLDOWN_MS
          ? SCOPED_REBUILD_COOLDOWN_MS - msSinceLastScoped
          : 100;

    // Only reset the timer if the new delay is shorter (don't push a queued rebuild further out).
    if (state.timer) {
      if (delayMs >= state._pendingDelay) {
        // Already have a timer firing sooner or at the same time — don't reset it.
        return state.promise || Promise.resolve();
      }
      clearTimeout(state.timer);
      state.timer = null;
    }

    state._pendingDelay = delayMs;
    if (!state.promise) {
      state.promise = new Promise((resolve, reject) => {
        state.resolve = resolve;
        state.reject = reject;
      });
    }

    state.timer = setTimeout(async () => {
      state.timer = null;
      state._pendingDelay = 0;
      state.running = true;
      let pending = state.pendingSortID;
      // Resolved here rather than at queue time: the viewport may have moved during the debounce.
      const culled = this.isOffscreenCullingOn() ? this._scopeOverlayRenderToViewport(pending, state.pendingOptions) : null;
      // A template that just came into view was switched on by the pass above; a render scoped to
      // some other template would leave it blank.
      if (culled?.autoEnabledSortIDs?.length && pending !== null && pending !== undefined
        && culled.autoEnabledSortIDs.some((id) => id != pending)) {
        pending = null;
      }
      const pendingOptions = culled ?? state.pendingOptions;
      // With culling there is no full pass to follow up with — panning renders the rest.
      const followUpFull = !culled && !!(pendingOptions?.followUpFull && pendingOptions?.tilePrefixes);
      // The follow-up full pass must inherit skipExisting, otherwise a toggle-on whose layers are
      // already valid pays for a complete re-render one tick after we deliberately skipped it.
      const followUpOptions = pendingOptions?.skipExisting ? { skipExisting: true } : null;
      state.pendingSortID = undefined;
      state.pendingOptions = null;
      try {
        await runTask(
          'status.task.draw',
          {},
          () => profiler.measureAsync('createOverlayOnMap', () => this._createOverlayOnMapInternal(pending, pendingOptions)),
          { delay: 600 }
        );
        if (!pendingOptions?.tilePrefixes) {
          state.lastFullRebuildAt = getNowMs();
        } else {
          state.lastScopedRebuildAt = getNowMs();
        }
        state.resolve?.();
      } catch (err) {
        // A render that dies here leaves the map with no crosses and, without this, no trace of why.
        noteOverlayIssue('overlay render threw', err?.stack || err?.message || String(err));
        state.reject?.(err);
      } finally {
        state.promise = null;
        state.resolve = null;
        state.reject = null;
        state.running = false;
        if (state.needsRun) {
          state.needsRun = false;
          if (followUpFull) {
            // Full rebuild supersedes any queued scoped render — don't drop the follow-up. But it
            // must cover the queued request's template too: a template created while another
            // one's visible-first pass was running used to be dropped here (its sortID replaced by
            // `pending`), leaving it without crosses until a reload.
            const queuedSortID = state.pendingSortID;
            const queuedOptions = state.pendingOptions;
            state.pendingSortID = undefined;
            state.pendingOptions = null;
            const mergedSortID = queuedSortID === undefined ? pending : mergeSortId(pending, queuedSortID);
            // Only keep skipping mounted layers when the queued request would have skipped them too.
            const mergedOptions = (followUpOptions && queuedOptions?.skipExisting) ? followUpOptions : null;
            this.createOverlayOnMap(mergedSortID ?? null, mergedOptions);
          } else {
            this.createOverlayOnMap(state.pendingSortID ?? null, state.pendingOptions ?? null);
          }
        } else if (followUpFull) {
          this.createOverlayOnMap(pending ?? null, followUpOptions);
        }
      }
    }, delayMs);

    return state.promise;
  }

  /** Add the template overlay layer to the map for visible tiles first, then full.
   * @param {number?} sortID
   * @since 0.90.0
   */
  async createOverlayOnMapVisibleFirst(sortID = null) {
    return this.createOverlayOnMap(sortID, { visibleFirst: true, followUpFull: true, immediate: true });
  }

  /** Add the template overlay layer to the map for currently visible tiles only.
   * @param {number?} sortID
   * @since 0.90.0
   */
  async createOverlayOnMapVisibleOnly(sortID = null, options = null) {
    // skipExisting defaults on (mounted tiles are assumed current); pass false when the render
    // settings changed underneath them and the mounted canvases must be redrawn.
    const skipExisting = options?.skipExisting !== false;
    const visiblePrefixes = this.getVisibleTilePrefixes();
    if (visiblePrefixes && visiblePrefixes.size) {
      this.pruneOverlayToVisiblePrefixes(sortID, visiblePrefixes);
      return this.createOverlayOnMap(sortID, { tilePrefixes: visiblePrefixes, immediate: true, skipExisting });
    }
    if (isMapTilerLoaded()) {
      // Zoomed out too far to list the visible tiles. What is mounted was drawn for the previous
      // zoom; if that was another level of detail (full-size crosses), redraw it at this one --
      // mounted parts already right are skipped.
      const lodKey = this._getOverlayLodKey(this._getOverlayLodContext().devicePxPerPixel);
      if (this._lastOverlayLodKey && lodKey !== this._lastOverlayLodKey) {
        return this.createOverlayOnMap(sortID, { immediate: true, skipExisting: true });
      }
    } else {
      doAfterMapFound(() => {
        try {
          this.createOverlayOnMapVisibleOnly(sortID);
        } catch (_) {}
      });
    }
    return Promise.resolve();
  }

  /** Render overlay after the map is ready. Used on startup to restore crosses from storage.
   * Polls until the map has bounds (confirming it is truly initialized), then renders.
   * Uses the same code path as toggle-on (queueOverlayRefreshAfterUi) for reliability.
   */
  _createOverlayAfterMapReady(sortID = null) {
    doAfterMapFound(() => {
      const poll = (attempts = 0) => {
        const bounds = getMapBounds?.();
        const ready = bounds && bounds.sw && bounds.ne;
        if (!ready && attempts < 20) {
          setTimeout(() => poll(attempts + 1), 250);
          return;
        }
        try { window.__bmStartupRenderFired = (window.__bmStartupRenderFired || 0) + 1; } catch(_) {}
        this.overlay?.handleDisplayStatus?.('Rendering crosses from storage...');
        this.queueOverlayRefreshAfterUi(sortID, {
          visibleFirst: true,
          followUpFull: true,
          immediate: true,
        }).then(() => {
          this.overlay?.handleDisplayStatus?.('');
        }).catch(() => {
          this.overlay?.handleDisplayStatus?.('Startup render failed');
        });
      };
      poll();
    });
  }

  /** Pre-extract chunk samples for any tile that has a bitmap but no sample buffer.
   * Runs in the background after template load so panning to new areas doesn't stall.
   * Uses sleep(0) yields between tiles to avoid competing with active renders.
   */
  async _prewarmTemplateSamples(template) {
    let tileKeys = template.getChunkKeys();
    if (this.isOffscreenCullingOn()) {
      // Only the neighbourhood of the viewport; anything further is decoded when panned to.
      const nearbyPrefixes = this.getVisibleTilePrefixes(3);
      if (!nearbyPrefixes || !nearbyPrefixes.size) return;
      tileKeys = this._getTemplateTileKeys(template, nearbyPrefixes);
    }
    for (const tileKey of tileKeys) {
      if (template.getRawChunkBuffer(tileKey) || template.chunkedSamples?.[tileKey]) continue;
      const hasBitmap = (template.chunked && Object.prototype.hasOwnProperty.call(template.chunked, tileKey))
        || (template.chunkedBuffer && Object.prototype.hasOwnProperty.call(template.chunkedBuffer, tileKey));
      if (!hasBitmap) continue;
      try {
        await template.getChunkSamples(tileKey, { memorySaving: false });
      } catch (_) {}
      await sleep(0);
    }
  }

  /** Speculatively extract samples for a template's currently-visible tiles.
   * Fire-and-forget: getChunkSamples deduplicates in-flight work, so calling this from a hover
   * handler just gives the eventual render a head start on its slowest step (PNG decode +
   * worker extraction). Safe to call on templates that are already warm — it no-ops.
   * @since 0.87.71
   */
  prewarmTemplateVisibleTiles(template) {
    if (!template) return;
    const now = getNowMs();
    if (!this._prewarmVisibleCooldown) this._prewarmVisibleCooldown = new Map();
    const key = String(template.sortID);
    if (now - (this._prewarmVisibleCooldown.get(key) ?? -Infinity) < 1000) return;
    this._prewarmVisibleCooldown.set(key, now);

    const visiblePrefixes = this.getVisibleTilePrefixes();
    if (!visiblePrefixes || !visiblePrefixes.size) return;
    const memorySaving = this.isMemorySavingModeOn();
    for (const tileKey of this._getTemplateTileKeys(template, visiblePrefixes)) {
      if (template.getRawChunkBuffer(tileKey) || template.chunkedSamples?.[tileKey]) continue;
      try {
        Promise.resolve(template.getChunkSamples(tileKey, { memorySaving })).catch(() => {});
      } catch (_) {}
    }
  }

  /** Schedule background sample pre-extraction for a template.
   * Delayed by 1s to let the initial render complete first.
   */
  _schedulePrewarm(template) {
    setTimeout(async () => {
      try {
        await this._prewarmTemplateSamples(template);
      } catch (_) {}
    }, 1000);
  }

  /** Queue an overlay refresh after the browser has had a chance to paint UI updates first.
   * @param {number?} sortID
   * @param {object?} options
   * @since 0.90.0
   */
  async queueOverlayRefreshAfterUi(sortID = null, options = null) {
    await waitForUiPaint();
    return this.createOverlayOnMap(sortID, options);
  }

  /** Compute a tile's pixel offset (in template-space pixels) relative to the template's top-left corner. */
  _getTileOffsetInTemplate(template, tileKey) {
    const tileSize = this.tileSize;
    const templateWorldWidth = 2048 * tileSize;
    const coords = template.coords;
    const topLeftWorldX = coords[0] * tileSize + coords[2];
    const topLeftWorldY = coords[1] * tileSize + coords[3];
    const tileCoords = String(tileKey).split(',').map(Number);
    const chunkWorldX = tileCoords[0] * tileSize + tileCoords[2];
    const chunkWorldY = tileCoords[1] * tileSize + tileCoords[3];
    const offsetX = ((chunkWorldX - topLeftWorldX) % templateWorldWidth + templateWorldWidth) % templateWorldWidth;
    const offsetY = chunkWorldY - topLeftWorldY;
    return { offsetX, offsetY };
  }

  /** Add the template overlay layer to the map (no debounce)
   * @param {number?} sortID
   * @since 0.86.1
   */
  async _createOverlayOnMapInternal(sortID = null, options = null) {
    if (this._activeOverlayGenerationId) {
      templateWorkerManager.cancelGeneration(this._activeOverlayGenerationId);
    }
    const overlayGenerationId = `overlay:${++this._overlayRenderGeneration}`;
    this._activeOverlayGenerationId = overlayGenerationId;
    const tilePrefixSet = options?.tilePrefixes ?? null;
    const skipExisting = options?.skipExisting === true;
    const mountedOverlaySourceIDs = skipExisting
      ? new Set(getMountedTemplateCanvasSourceIDs('overlay'))
      : null;

    const currentMemorySavingMode = this.isMemorySavingModeOn();
    const templates = (this.templatesArray ?? []).filter(t => t.enabled && (sortID === null || t.sortID == sortID));
    const _paletteToggledStatus = this.getPaletteToggledStatus();
    const displayedColors = this.getDisplayedColorsSorted(_paletteToggledStatus);
    const displayedColorSet = new Set(displayedColors);
    const displayedColorPackedSet = new Set();
    let displayOtherColor = false;
    for (const colorKey of displayedColorSet) {
      if (colorKey === TEMPLATE_OTHER_COLOR_KEY) {
        displayOtherColor = true;
        continue;
      }
      const packedColor = parsePackedRgbKey(colorKey);
      if (packedColor !== null) {
        displayedColorPackedSet.add(packedColor);
      }
    }
    const hasColorDisabled = displayedColors.length !== Object.keys(_paletteToggledStatus).length;
    const allColorsDisabled = displayedColors.length === 0;

    const displayMode = this.getTemplateDisplayMode();
    const drawMultResult = this.getTemplateDrawSize(displayMode);
    const displayedColorsHash = this.getOverlayDisplayedColorsHash(displayedColors);

    // Zoom level of detail and the padded viewport, read once so every template in this pass
    // agrees on them. Recorded so a zoom that changes the level can be told apart from a pan.
    const lodContext = this._getOverlayLodContext();
    const lodKey = this._getOverlayLodKey(lodContext.devicePxPerPixel);
    this._lastOverlayLodKey = lodKey;
    // GPU mode: every chunk is one 1x texture and the map's shader draws the mask at whatever size
    // the pixels have on screen, so there are no draw sizes, cells or zoom levels to manage here.
    let gpuMode = this.isGpuOverlayEnabled();
    if (gpuMode) {
      // On by default, so support is checked before the first pass instead of rendering it in GPU
      // mode and redoing it in canvas mode after the layer turns out not to work. Repeated every
      // pass (a cheap lookup once the layer is up): it also puts the layer back if a style reload
      // dropped it, so a pan is enough to bring the crosses back.
      const supported = ensureGpuOverlayLayer();
      if (supported === false) {
        this._gpuOverlayFailed = true;
        noteOverlayIssue('GPU overlay unavailable, using canvas overlay', getGpuOverlayStatus()?.error ?? 'unknown');
        gpuMode = false;
      } else if (supported === true) {
        this._gpuOverlayVerified = true;
      }
    }
    if (gpuMode) this._pushGpuOverlayMask(displayMode, drawMultResult);
    /** The GPU texture: one opaque pixel per template pixel, erase pixels marked for the shader. */
    const gpuMask = gpuMode ? {
      maskPoints: [[0, 0]], maskRowSpans: buildMaskRowSpans([[0, 0]], 1), alphaScale: 1, crossedDefaceMarker: true,
    } : null;
    // Cache keys of GPU textures: independent of the display mode (the shader applies it), and kept
    // apart from the canvas mode's faded 1x rasters.
    const rasterModeKey = gpuMode ? 'gpu' : displayMode;
    // Read as `bmOverlayLodDiag` in the console (console.log is silenced on wplace): what the last
    // render believed about zoom and viewport, and how each template ended up mounted.
    const lodDiag = (globalThis.bmOverlayLodDiag = {
      at: new Date().toISOString(),
      devicePxPerPixel: lodContext.devicePxPerPixel,
      viewport: lodContext.viewport,
      lodKey,
      gpuMode,
      templates: {},
    });
    this._overlayChunkMounts ??= new Map(); // `${sortID}|${chunkKey}` -> { sig, sourceIDs }
    this._overlayUnitMountSpec ??= new Map(); // sourceID -> raster cache key it was mounted from
    this._overlayFullMountDraw ??= new Map(); // sortID -> draw size of its merged canvas
    const maskByDraw = new Map();
    /** Mask, row spans and alpha for one draw size. Size 1 is the zoomed-out raster: one solid
     * pixel per template pixel, faded to the coverage of the template's full-size mask so it
     * reads like the crosses averaged out rather than solid paint over the canvas. */
    const getMaskForDraw = (draw, baseDraw) => {
      const key = draw === 1 ? `1:${baseDraw}` : String(draw);
      let entry = maskByDraw.get(key);
      if (!entry) {
        let points;
        let alphaScale = 1;
        if (draw === 1) {
          points = [[0, 0]];
          if (displayMode !== 'fill' && baseDraw > 1) {
            const coverage = this.getTemplateMaskPoints(displayMode, baseDraw, null).length / (baseDraw * baseDraw);
            alphaScale = Math.min(1, Math.max(OVERLAY_LOWRES_MIN_ALPHA, coverage));
          }
        } else {
          points = this.getTemplateMaskPoints(displayMode, draw, null);
        }
        entry = { maskPoints: points, maskRowSpans: buildMaskRowSpans(points, draw), alphaScale };
        maskByDraw.set(key, entry);
      }
      return entry;
    };

    if (allColorsDisabled) {
      for (const template of templates) {
        removeLayer("overlay", template.sortID);
      }
      return;
    }

    /** Phase 1+2 for a single template: gather its tile data, decode what is not cached and
     * dispatch the worker render. Pulled out of the fan-out so the caller can hand each finished
     * template straight to phase 3 instead of collecting them all first.
     *
     * Each chunk (the part of the template inside one wplace tile) is drawn as one or more canvases
     * ("units"). How big they are drawn depends on the zoom (see _getOverlayLodDrawSize): crosses
     * only exist at full draw size when the map is zoomed in far enough to show them, otherwise a
     * smaller raster looks the same and costs up to 25x less. A chunk whose full-size canvas would
     * exceed OVERLAY_MAX_CANVAS_PX is split into cells, and only cells near the viewport get the
     * full size -- a 1000x1000 chunk at draw size 5 used to be one 95MB raster, canvas and texture.
     * @param {Template} template
     * @returns {Promise<object|null>} What phase 3 needs to mount it, or `null` when there is
     *   nothing to draw for this template.
     */
    const prepareOverlayTemplate = async (template) => {
      if (!template.enabled) return null;
      const sortIDStr = String(template.sortID);
      const baseDraw = drawMultResult;
      const hiDraw = gpuMode ? 1 : this._getOverlayLodDrawSize(baseDraw, lodContext.devicePxPerPixel);
      // If skipExisting and the merged full-canvas is already mounted at this draw size, there is
      // nothing to add -- this holds for scoped and unscoped renders alike, since one canvas covers
      // every tile. Mounted at another size (the zoom changed), it has to be redrawn.
      if (!gpuMode && skipExisting && mountedOverlaySourceIDs?.has(`BM-overlay-full-${template.sortID}`)
        && (this._overlayFullMountDraw.get(sortIDStr) ?? drawMultResult) === hiDraw) return null;
      const tileKeys = this._getTemplateTileKeys(template, tilePrefixSet);
      if (!tileKeys.length) return null;
      // The merged path composites into one canvas spanning the WHOLE template and mounts it as the
      // single source for it. That is only correct when this render covers every tile — a scoped
      // (visible-only) render would bake a canvas that is blank everywhere off-screen, and
      // skipExisting then treats it as complete forever, so those areas never get crosses.
      const coversAllTiles = tileKeys.length === template.getChunkKeys().length;

      const drawMultTemplate = template.shreadSize;
      const drawMultCenterTemplate = (template.shreadSize - 1) >> 1;
      const useUnfilteredRender = !hasColorDisabled && drawMultTemplate === drawMultResult && displayMode !== 'fill';
      const backgroundMode = this.isBackgroundModeEnabled() && !!this._livePixelsFetcher;
      const chunkDefaceFlags = (template._chunkDefaceFlags ??= new Map());
      // Comparing erase pixels against the live canvas only matters when we actually draw them.
      // It costs a tile read per pass, and those reads go to wplace's service worker -- the same
      // one that composes the punched-out pixels while painting -- so in 'off' mode, where nothing
      // is drawn for them anyway, none of that machinery may run.
      const defaceNeedsLiveCheck = this.getDefaceDisplayMode() !== 'off';

      const imageW = template.imageWidth;
      const imageH = template.imageHeight;
      const MAX_MERGED_PX = 4096; // max dimension for merged canvas
      // Merged: the whole template at one draw size in one canvas. Zoomed out (draw size 1) this
      // now takes templates up to 4096px, so a large template is one small canvas there.
      const mergeCandidate = !gpuMode && coversAllTiles && imageW > 0 && imageH > 0
        && imageW * hiDraw <= MAX_MERGED_PX && imageH * hiDraw <= MAX_MERGED_PX;
      const maxCanvasSide = this._getOverlayMaxCanvasSide();
      const makeLayout = (tileKey, dims) => {
        const layout = this._getOverlayChunkLayout(
          tileKey, dims, hiDraw, mergeCandidate ? null : lodContext.viewport, maxCanvasSide, mergeCandidate || gpuMode
        );
        for (const unit of layout.units) unit.sourceID = `BM-overlay-${unit.unitKey}-${template.sortID}`;
        // Mounted in the other mode is not mounted in this one.
        if (gpuMode) layout.sig = `gpu|${layout.sig}`;
        return layout;
      };
      const normalKey = (unit) => this.getOverlayRasterCacheKey(unit.cacheTag, template.sortID, unit.draw, rasterModeKey, displayedColorsHash);
      const defaceKey = (unit) => this._getDefaceRasterCacheKey(template, unit.cacheTag, unit.draw, rasterModeKey, displayedColorsHash);
      const maskForUnit = (draw) => gpuMask ?? getMaskForDraw(draw, baseDraw);
      /** A unit whose canvas is already up with exactly this raster is neither rendered nor
       * re-uploaded. Panning changes which cells of a chunk are full size, and without this every
       * cell of that chunk was redrawn, not just the ones that changed. */
      const reuseIfMounted = (unit) => {
        if (!skipExisting || mergeCandidate || !unit.cacheKey) return false;
        if (this._overlayUnitMountSpec.get(unit.sourceID) !== unit.cacheKey) return false;
        if (!mountedOverlaySourceIDs?.has(unit.sourceID)) return false;
        unit.reuse = true;
        return true;
      };
      const fillFromCache = (units) => {
        for (const unit of units) {
          if (reuseIfMounted(unit)) continue;
          const cached = unit.cacheKey ? this.getOverlayRasterCacheEntry(unit.cacheKey) : null;
          // No copy: the cached raster is only ever read from here on -- wrapped in an ImageData
          // that the canvas upload copies out of, or structured-cloned (never transferred) into
          // the merge worker.
          if (cached?.pixels instanceof Uint8ClampedArray
            && cached.width === unit.resultWidth && cached.height === unit.resultHeight) {
            unit.pixels = cached.pixels;
          }
        }
      };

      // Phase 1: one job per chunk, holding its units and whatever they are rendered from.
      const yieldUi = createUiWorkScheduler(); // independent scheduler per template
      const jobs = []; // { tileKey, sig, units, rawBuffer?, sampleData? }
      const bitmapTiles = [];

      // ── Pass 1: categorize tiles synchronously (fast-path) or collect for parallel extraction ──
      // Tiles with a raw binary sample buffer are resolved without any async work.
      // Tiles needing bitmap extraction are collected and fired in parallel below.
      const slowTiles = []; // { tileKey, layout }
      // Tiles skipped because they are already mounted per-tile. The merged path can't be used when
      // any were skipped: it would composite only the collected tiles into a whole-template canvas
      // and then prune the mounted per-tile ones, blanking exactly the area that was already right.
      let skippedMountedTiles = false;
      for (const tileKey of tileKeys) {
        // A chunk with erase pixels is rendered against the live canvas, so "its layer is already
        // mounted" says nothing about whether it is still correct: the cross computed before the
        // tile arrived would stay up forever.
        const chunkHoldsDeface = defaceNeedsLiveCheck && chunkDefaceFlags.get(tileKey) === true;
        const chunkKnownWithoutDeface = !defaceNeedsLiveCheck || chunkDefaceFlags.get(tileKey) === false;
        const rawBuffer = (!backgroundMode && chunkKnownWithoutDeface)
          ? template.getRawChunkBuffer(tileKey)
          : null;
        const header = rawBuffer ? readChunkSampleHeader(rawBuffer) : null;
        const dims = header
          ? { w: Math.max(1, header.width), h: Math.max(1, header.height) }
          : this._getOverlayChunkDims(template, tileKey);
        const layout = dims ? makeLayout(tileKey, dims) : null;
        // Mounted is not enough: it has to be mounted in this layout, i.e. at the draw sizes the
        // current zoom and viewport call for.
        if (layout && skipExisting && !chunkHoldsDeface) {
          const mounted = this._overlayChunkMounts.get(`${sortIDStr}|${tileKey}`);
          if (mounted?.sig === layout.sig && mountedOverlaySourceIDs?.has(layout.units[0].sourceID)) {
            skippedMountedTiles = true;
            continue;
          }
        }

        // A chunk with #deface pixels has to be re-checked against the live canvas on every pass,
        // so it cannot take the raw-buffer fast path or come out of the raster cache. Which chunks
        // those are is learned on the first decode below and remembered per chunk, so a template
        // without erase pixels pays one slow pass per chunk and then behaves exactly as before.
        // Erase-pixel chunks are cached too, keyed on the version of the live tile they were
        // filtered against: until that tile changes, the filtered raster is still exact.
        if (layout && chunkHoldsDeface && !backgroundMode) {
          const entries = layout.units.map((unit) => this.getOverlayRasterCacheEntry(defaceKey(unit)));
          const allCached = entries.every((entry, index) => (
            entry?.pixels instanceof Uint8ClampedArray
            && entry.width === layout.units[index].resultWidth
            && entry.height === layout.units[index].resultHeight
          ));
          if (allCached) {
            layout.units.forEach((unit, index) => { unit.pixels = entries[index].pixels; });
            jobs.push({ tileKey, sig: layout.sig, units: layout.units });
            continue;
          }
        }
        if (header && layout) {
          for (const unit of layout.units) unit.cacheKey = normalKey(unit);
          fillFromCache(layout.units);
          jobs.push({ tileKey, sig: layout.sig, units: layout.units, rawBuffer });
          continue;
        }
        slowTiles.push({ tileKey, layout });
      }

      if (this._activeOverlayGenerationId !== overlayGenerationId) return null;

      // ── Pass 2: extract samples for slow tiles in parallel ──
      // All getChunkSamples calls (PNG decode + worker extraction) run concurrently.
      // getChunkSamples deduplicates: if prewarm already started extraction for a tile,
      // we join the existing promise rather than starting a new worker task.
      if (slowTiles.length > 0) {
        await yieldUi();
        if (this._activeOverlayGenerationId !== overlayGenerationId) return null;

        const slowResults = await Promise.all(slowTiles.map(async ({ tileKey, layout }) => {
          let sampleData = await template.getChunkSamples(tileKey, { memorySaving: currentMemorySavingMode });

          let chunkHasDeface = false;
          if (sampleData && defaceNeedsLiveCheck) {
            for (let i = 0; i < sampleData.count; i++) {
              // Colour, not just the flag. The flag is set once at build time and does not survive
              // every path back out of storage (a remote template re-extracted from its bitmap
              // tiles, for one), while rgb(222,250,206) is in the sample data either way.
              if (
                (sampleData.flags[i] & TEMPLATE_CHUNK_SAMPLE_FLAG_DEFACE) !== 0
                || isDefaceRgb(sampleData.r[i], sampleData.g[i], sampleData.b[i])
              ) { chunkHasDeface = true; break; }
            }
            chunkDefaceFlags.set(tileKey, chunkHasDeface);
          }
          // Erase pixels are filtered whatever the mode: a #deface pixel sitting on an already
          // empty canvas pixel is in its correct state, so it must not be marked at all.
          const defaceFilter = !backgroundMode && chunkHasDeface;
          // Set only once the samples really were filtered against live data; the raster is cached
          // under it. Read before the await so a tile arriving meanwhile can only make it older.
          let defaceApplied = false;
          const defaceKeysCandidate = defaceFilter && layout ? layout.units.map(defaceKey) : null;

          if (sampleData && (backgroundMode || defaceFilter)) {
            // Diagnostic, because the catch below is silent by design and a failure here looks
            // exactly like "the filter does nothing". Read it as `bmDefaceDiag` in the console.
            const diag = (globalThis.bmDefaceDiag ??= {
              runs: 0, deface: 0, dropped: 0, kept: 0, noLivePixels: 0, errors: 0, lastError: null,
            });
            diag.runs++;
            try {
              const tileKeyParts = String(tileKey).split(',').map(Number);
              const liveTileX = tileKeyParts[0];
              const liveTileY = tileKeyParts[1];
              const tileOffsetX = tileKeyParts[2] || 0;
              const tileOffsetY = tileKeyParts[3] || 0;
              // The copy the page already loaded first, for background mode too: its fetcher
              // downloads the tile once per chunk per overlay pass, and the erase-pixel redraw
              // made those passes far more frequent. Falls back to the fetcher only when we have
              // not seen the tile at all, and never fetches outside background mode.
              const paddedTileKey = `${String(liveTileX).padStart(4, '0')},${String(liveTileY).padStart(4, '0')}`;
              let livePixels = await this.getCachedTilePixels(paddedTileKey);
              if (!livePixels && backgroundMode) {
                livePixels = await this._fetchLivePixelsShared(paddedTileKey, liveTileX, liveTileY);
              }
              // `livePixels` is one alpha byte per pixel (see getCachedTilePixels).
              if (!(livePixels instanceof Uint8ClampedArray) || livePixels.length < 1) diag.noLivePixels++;
              if (livePixels instanceof Uint8ClampedArray && livePixels.length >= 1) {
                const liveTileSize = Math.round(Math.sqrt(livePixels.length));
                const filteredSample = {
                  ...sampleData,
                  x: new Uint16Array(sampleData.count),
                  y: new Uint16Array(sampleData.count),
                  r: new Uint8Array(sampleData.count),
                  g: new Uint8Array(sampleData.count),
                  b: new Uint8Array(sampleData.count),
                  a: new Uint8Array(sampleData.count),
                  flags: new Uint8Array(sampleData.count),
                  count: 0,
                  native: false,
                };
                for (let i = 0; i < sampleData.count; i++) {
                  if (sampleData.a[i] < 1) continue;
                  const lx = tileOffsetX + sampleData.x[i];
                  const ly = tileOffsetY + sampleData.y[i];
                  if (lx < 0 || ly < 0 || lx >= liveTileSize || ly >= liveTileSize) {
                    const wi = filteredSample.count++;
                    filteredSample.x[wi] = sampleData.x[i];
                    filteredSample.y[wi] = sampleData.y[i];
                    filteredSample.r[wi] = sampleData.r[i];
                    filteredSample.g[wi] = sampleData.g[i];
                    filteredSample.b[wi] = sampleData.b[i];
                    filteredSample.a[wi] = sampleData.a[i];
                    filteredSample.flags[wi] = sampleData.flags[i];
                    continue;
                  }
                  const liveAlpha = livePixels[ly * liveTileSize + lx];
                  // Background mode shows what is left to do, and for a #deface pixel that is the
                  // opposite test: it asks for the canvas to be EMPTY, so it is done once the live
                  // pixel is gone and still outstanding while paint is there. Sharing the
                  // `liveAlpha < 1` rule marked every finished erase pixel and hid every pending
                  // one -- exactly inverted.
                  const isDefaceSample = (sampleData.flags[i] & TEMPLATE_CHUNK_SAMPLE_FLAG_DEFACE) !== 0
                    || isDefaceRgb(sampleData.r[i], sampleData.g[i], sampleData.b[i]);
                  // Background mode keeps only what is left to do. Outside it, nothing is dropped
                  // except erase pixels that are already erased.
                  const keepSample = isDefaceSample
                    ? liveAlpha >= 1
                    : (backgroundMode ? liveAlpha < 1 : true);
                  if (isDefaceSample) {
                    diag.deface++;
                    if (keepSample) diag.kept++; else diag.dropped++;
                  }
                  if (keepSample) {
                    const wi = filteredSample.count++;
                    filteredSample.x[wi] = sampleData.x[i];
                    filteredSample.y[wi] = sampleData.y[i];
                    filteredSample.r[wi] = sampleData.r[i];
                    filteredSample.g[wi] = sampleData.g[i];
                    filteredSample.b[wi] = sampleData.b[i];
                    filteredSample.a[wi] = sampleData.a[i];
                    filteredSample.flags[wi] = sampleData.flags[i];
                  }
                }
                sampleData = filteredSample;
                defaceApplied = true;
              }
            } catch (exception) {
              // Was `catch (_) {}`: a throw here (a tainted-canvas read in getLiveTilePixels, for
              // one) silently left every erase marker in place, which is indistinguishable from
              // the filter simply not working.
              diag.errors++;
              diag.lastError = String(exception?.message || exception);
            }
          }

          return { tileKey, layout, sampleData, defaceFilter, defaceApplied, defaceKeysCandidate };
        }));

        if (this._activeOverlayGenerationId !== overlayGenerationId) return null;

        for (const { tileKey, layout: plannedLayout, sampleData, defaceFilter, defaceApplied, defaceKeysCandidate } of slowResults) {
          if (sampleData) {
            const safeW = Math.max(1, Math.round(Number(sampleData.width) || 0));
            const safeH = Math.max(1, Math.round(Number(sampleData.height) || 0));
            // Planned from the template's geometry; the samples are authoritative if they differ.
            let layout = plannedLayout;
            let plannedKeysValid = true;
            if (!layout || layout.dims.w !== safeW || layout.dims.h !== safeH) {
              layout = makeLayout(tileKey, { w: safeW, h: safeH });
              plannedKeysValid = false;
            }
            layout.units.forEach((unit, index) => {
              // A null key both skips the lookup and makes setOverlayRasterCacheEntry a no-op.
              unit.cacheKey = backgroundMode
                ? null
                : defaceFilter
                  ? (defaceApplied ? (plannedKeysValid ? defaceKeysCandidate[index] : defaceKey(unit)) : null)
                  : normalKey(unit);
            });
            fillFromCache(layout.units);
            jobs.push({ tileKey, sig: layout.sig, units: layout.units, sampleData });
          } else {
            const sourceID = `BM-overlay-${tileKey}-${template.sortID}`;
            let templateTileBitmap = await template.getChunked(tileKey, currentMemorySavingMode);
            if (!templateTileBitmap) continue; // damaged tile
            // This path renders the stored bitmap tile straight out, with no samples to filter, so
            // an erase pixel here reaches the screen whatever the canvas says. Punch the ones that
            // are already erased out of the bitmap itself; without this a chunk that fell back to
            // its bitmap showed every erase marker, done or not.
            if (defaceNeedsLiveCheck && templateTileBitmap) {
              const filtered = await this._filterDefaceFromBitmap(templateTileBitmap, tileKey, template.shreadSize);
              templateTileBitmap = filtered.bitmap;
              // Without this the bitmap path never marks the chunk as holding erase pixels, so the
              // "already mounted, skip it" and "signature unchanged, still fresh" shortcuts both
              // apply again and the overlay is never rebuilt after the canvas changes.
              if (filtered.hasDeface) chunkDefaceFlags.set(tileKey, true);
            }
            const safeW = Math.max(1, Math.round((templateTileBitmap?.width || 0) / template.shreadSize));
            const safeH = Math.max(1, Math.round((templateTileBitmap?.height || 0) / template.shreadSize));
            const resultWidth = safeW * hiDraw;
            const resultHeight = safeH * hiDraw;
            bitmapTiles.push({ tileKey, sourceID, bitmap: templateTileBitmap, resultWidth, resultHeight, safeW, safeH, draw: hiDraw });
          }
        }
      }

      if (this._activeOverlayGenerationId !== overlayGenerationId) return null;

      // Phase 2: render in the worker -- merged into a single bitmap if the template is small
      // enough at this draw size, otherwise one raster per unit.
      const canMerge = mergeCandidate && !skippedMountedTiles && bitmapTiles.length === 0 && jobs.length > 0;
      let mergedBitmap = null;

      if (canMerge) {
        // Merge layouts are a single whole-chunk unit per chunk.
        const sampleChunks = [];
        const cachedChunks = [];
        for (const job of jobs) {
          const unit = job.units[0];
          const { offsetX, offsetY } = this._getTileOffsetInTemplate(template, job.tileKey);
          const placement = {
            resultWidth: unit.resultWidth,
            resultHeight: unit.resultHeight,
            destX: offsetX * hiDraw,
            destY: offsetY * hiDraw,
          };
          if (unit.pixels) {
            cachedChunks.push({ pixels: unit.pixels, ...placement });
          } else {
            // Reuse the raw buffer if available (fast-path tile): avoids a full encode cycle.
            // Otherwise fall back to encoding from decoded sampleData (slow-path tile).
            sampleChunks.push({
              sampleData: job.rawBuffer instanceof Uint8Array ? job.rawBuffer.slice() : encodeChunkSampleBytes(job.sampleData),
              ...placement,
            });
          }
        }
        const mask = getMaskForDraw(hiDraw, baseDraw);
        const serializedMaskRowSpans = cloneMaskRowSpans(mask.maskRowSpans);
        // Deliberately NOT transferring cachedChunks pixels. Phase 3 falls back to per-tile
        // registration whenever the merge yields no bitmap (worker failure, cancelled
        // generation), and it reads these same arrays — transferring them detaches the
        // originals, so the fallback would throw and take every template's crosses down with it.
        const mergeTransferList = [
          ...sampleChunks.map(c => c.sampleData.buffer),
          ...getMaskRowSpansTransferList(serializedMaskRowSpans),
        ];
        try {
          const mergeResult = await templateWorkerManager.runTask('renderAndMergeOverlayChunks', {
            canvasWidth: imageW * hiDraw,
            canvasHeight: imageH * hiDraw,
            sampleChunks,
            cachedChunks,
            drawSize: hiDraw,
            maskPoints: mask.maskPoints,
            maskRowSpans: serializedMaskRowSpans,
            alphaScale: mask.alphaScale,
            displayedColors: useUnfilteredRender ? null : displayedColors,
            defaceRender: this.getDefaceDisplayMode(),
            enforceTransparentAsDeface: template.enforceTransparentAsDeface === true,
            transparentEraseColor: this.getTransparentEraseColor(),
          }, { generation: overlayGenerationId, transferList: mergeTransferList });
          mergedBitmap = mergeResult?.bitmap ?? null;
        } catch (exception) {
          noteOverlayIssue('merged render threw', exception?.message ?? String(exception));
        }

        if (this._activeOverlayGenerationId !== overlayGenerationId) return null;
      } else {
        // One worker task per chunk, so a template's chunks spread over the worker pool; each task
        // decodes the chunk's samples once and renders every pending unit of it.
        const pendingJobs = jobs.filter((job) => job.units.some((unit) => !unit.pixels && !unit.reuse));
        await Promise.all(pendingJobs.map(async (job) => {
          const pending = job.units.filter((unit) => !unit.pixels && !unit.reuse);
          const masks = {};
          for (const unit of pending) masks[unit.draw] ??= maskForUnit(unit.draw);
          let result = null;
          try {
            const sampleBytes = job.rawBuffer instanceof Uint8Array
              ? job.rawBuffer.slice()
              : encodeChunkSampleBytes(job.sampleData);
            result = await templateWorkerManager.runTask('renderOverlaySubTiles', {
              sampleData: sampleBytes,
              masks,
              rects: pending.map((unit) => ({
                unitKey: unit.unitKey, x: unit.x, y: unit.y, w: unit.w, h: unit.h, drawSize: unit.draw,
              })),
              displayedColors: useUnfilteredRender ? null : displayedColors,
              defaceRender: this.getDefaceDisplayMode(),
              enforceTransparentAsDeface: template.enforceTransparentAsDeface === true,
              transparentEraseColor: this.getTransparentEraseColor(),
            }, { generation: overlayGenerationId, transferList: [sampleBytes.buffer] });
          } catch (_) {
            // Phase 3 renders whatever is still missing on the main thread.
            result = null;
          }
          const byUnitKey = new Map((result?.results ?? []).map((entry) => [entry?.unitKey, entry]));
          for (const unit of pending) {
            const entry = byUnitKey.get(unit.unitKey);
            if (!(entry?.pixels instanceof Uint8ClampedArray)) continue;
            if (entry.pixels.length !== unit.resultWidth * unit.resultHeight * 4) continue;
            unit.pixels = entry.pixels;
            // Same array in the cache and in the ImageData mounted later: the upload reads it and
            // nothing writes to it afterwards, so a copy would be pure allocation.
            this.setOverlayRasterCacheEntry(unit.cacheKey, {
              width: unit.resultWidth,
              height: unit.resultHeight,
              pixels: entry.pixels,
            });
          }
        }));

        if (this._activeOverlayGenerationId !== overlayGenerationId) return null;
      }

      return { template, jobs, bitmapTiles, mergedBitmap, canMerge, hiDraw, baseDraw,
        useUnfilteredRender, drawMultTemplate, drawMultCenterTemplate };
    };

    // ── Phase 3 (streamed): register canvases with MapTiler (must stay on main thread) ──────────
    // This used to run only after phase 1+2 had finished for EVERY template, so nothing at all
    // appeared until the slowest template was ready — the whole first load was one long blank
    // wait. Mounting is now queued per template the moment its own phase 1+2 resolves, so
    // templates light up one by one and the first one shows up almost immediately.
    // Merged path: 1 addTemplateFullCanvas call per template (bitmap already composited by worker).
    // Fallback path: per-unit addTemplateCanvas (large/bitmap templates).
    const yieldUi = createUiWorkScheduler();
    // Set when a stale generation is detected mid-flight: the render is obsolete, so neither the
    // remaining preparations nor the queued mounts should keep spending time on it.
    let renderAborted = false;
    // Set when the GPU layer could not be set up; the pass is then redone in canvas mode.
    let gpuFailed = false;
    const mountOverlayResultTiles = async (result) => {
      const { template, jobs, bitmapTiles, mergedBitmap, canMerge, hiDraw, baseDraw,
        useUnfilteredRender, drawMultTemplate, drawMultCenterTemplate } = result;

      const diagEntry = (lodDiag.templates[`${template.sortID} ${template.displayName ?? ''}`] = {
        hiDraw, merged: false, unitsByDraw: {}, reused: 0,
      });
      for (const job of jobs) {
        for (const unit of job.units) {
          if (unit.reuse) diagEntry.reused++;
          diagEntry.unitsByDraw[unit.draw] = (diagEntry.unitsByDraw[unit.draw] ?? 0) + 1;
        }
      }
      if (canMerge && mergedBitmap instanceof ImageBitmap) {
        diagEntry.merged = true;
        // Worker has already composited all tiles — one MapTiler call suffices.
        addTemplateFullCanvas(template.sortID, template.coords,
          [template.imageWidth, template.imageHeight], mergedBitmap, "overlay");
        mergedBitmap.close?.();
        this._overlayFullMountDraw.set(String(template.sortID), hiDraw);
        this._pruneConflictingOverlayMounts(template.sortID, 'full');
        return;
      }
      if (canMerge) {
        // Merge was attempted but produced nothing; the per-unit fallback below has to cover it.
        noteOverlayIssue('merged render returned no bitmap', `sortID=${template?.sortID} name=${template?.displayName}`);
      }

      // Per-unit registration (large templates, bitmap templates, scoped renders)
      if (jobs.length || bitmapTiles.length) {
        this._pruneConflictingOverlayMounts(template.sortID, 'tiles');
      }
      for (const job of jobs) {
        let decoded = null;
        const uploads = [];
        for (const unit of job.units) {
          if (unit.reuse) continue;
          await yieldUi();
          if (this._activeOverlayGenerationId !== overlayGenerationId) { renderAborted = true; return; }
          let pixels = unit.pixels;
          if (!(pixels instanceof Uint8ClampedArray)) {
            // The worker could not render it (no workers, or the task failed): do it here.
            decoded ??= job.sampleData
              ?? (job.rawBuffer instanceof Uint8Array ? decodeChunkSampleBuffer(job.rawBuffer) : null);
            if (!decoded) continue;
            const mask = maskForUnit(unit.draw);
            const image = new ImageData(unit.resultWidth, unit.resultHeight);
            if (!allColorsDisabled) {
              renderSampleDataToImage({
                sampleData: extractSubSampleData(decoded, unit),
                imageData: image,
                resultWidth: unit.resultWidth,
                drawSize: unit.draw,
                maskPoints: mask.maskPoints,
                maskRowSpans: mask.maskRowSpans,
                alphaScale: mask.alphaScale,
                crossedDefaceMarker: mask.crossedDefaceMarker === true,
                displayedColorSet: useUnfilteredRender ? null : displayedColorSet,
                defaceRender: this.getDefaceDisplayMode(),
                enforceTransparentAsDeface: template.enforceTransparentAsDeface === true,
                transparentEraseColor: this.getTransparentEraseColor(),
              });
            }
            pixels = image.data;
            this.setOverlayRasterCacheEntry(unit.cacheKey, { width: unit.resultWidth, height: unit.resultHeight, pixels });
          }
          // Hand the pixels over as ImageData. addTemplateCanvas uploads them straight into the
          // source canvas, so staging them through an OffscreenCanvas first would just be an
          // extra full-size allocation and blit per unit.
          try {
            const image = new ImageData(pixels, unit.resultWidth, unit.resultHeight);
            const mount = gpuMode
              ? addTemplateGpuCanvas(template.sortID, unit.unitKey, [unit.w, unit.h], image)
              : addTemplateCanvas(template.sortID, unit.unitKey, [unit.w, unit.h], image, "overlay");
            uploads.push(Promise.resolve(mount).then((ok) => {
              if (gpuMode && ok === false) gpuFailed = true;
            }).catch((exception) => {
              noteOverlayIssue('tile canvas failed', `tile=${unit.unitKey} ${exception?.message ?? exception}`);
            }));
          } catch (exception) {
            noteOverlayIssue('tile canvas failed', `tile=${unit.unitKey} ${exception?.message ?? exception}`);
            continue;
          }
          if (unit.cacheKey) this._overlayUnitMountSpec.set(unit.sourceID, unit.cacheKey);
          else this._overlayUnitMountSpec.delete(unit.sourceID);
        }
        // Replaced cells come down only once their successors are up, so a relayout (zoom, or a
        // cell entering the viewport) never blinks the chunk out.
        await Promise.all(uploads);
        this._recordOverlayChunkMount(template.sortID, job.tileKey, job.sig, job.units.map((unit) => unit.sourceID));
      }

      // Hoisted: it depends only on the render-wide palette, but sat inside the loop and was
      // rebuilt and re-sorted for every single bitmap tile.
      const displayedColorsSortedForBitmaps = bitmapTiles.length
        ? Uint32Array.from(displayedColorPackedSet).sort()
        : null;
      for (const t of bitmapTiles) {
        await yieldUi();
        if (this._activeOverlayGenerationId !== overlayGenerationId) { renderAborted = true; return; }
        let resultCanvas = null;
        let resultContext = null;
        try {
          if (!hasColorDisabled && drawMultTemplate === t.draw && displayMode !== 'fill') {
            resultCanvas = new OffscreenCanvas(t.resultWidth, t.resultHeight);
            resultContext = resultCanvas.getContext('2d');
            resultContext.imageSmoothingEnabled = false;
            resultContext.drawImage(t.bitmap, 0, 0);
          } else if (!allColorsDisabled) {
            const templateWidth = t.bitmap.width;
            const templateHeight = t.bitmap.height;
            const templateCanvas = new OffscreenCanvas(templateWidth, templateHeight);
            const templateCtx = templateCanvas.getContext('2d', { willReadFrequently: true });
            templateCtx.imageSmoothingEnabled = false;
            templateCtx.drawImage(t.bitmap, 0, 0);
            const templateData = templateCtx.getImageData(0, 0, templateWidth, templateHeight).data;
            // A transfer detaches the buffer, so each task needs its own copy of the hoisted list.
            const displayedColorsSorted = displayedColorsSortedForBitmaps.slice();
            const filterResult = await templateWorkerManager.runTask('filterTemplateBitmap', {
              templateData, templateWidth, templateHeight,
              resultWidth: t.resultWidth, resultHeight: t.resultHeight,
              drawMultTemplate, drawMultResult: t.draw, drawMultCenter: drawMultCenterTemplate,
              maskPoints: getMaskForDraw(t.draw, baseDraw).maskPoints,
              displayedColorsPacked: displayedColorsSorted,
              knownColorsPacked: knownColorsSorted,
              displayOther: displayOtherColor === true,
            }, { generation: overlayGenerationId, transferList: [templateData.buffer, displayedColorsSorted.buffer] });
            resultCanvas = new OffscreenCanvas(t.resultWidth, t.resultHeight);
            resultContext = resultCanvas.getContext('2d');
            resultContext.imageSmoothingEnabled = false;
            if (filterResult?.pixels instanceof Uint8ClampedArray) {
              resultContext.putImageData(new ImageData(filterResult.pixels, t.resultWidth, t.resultHeight), 0, 0);
            }
          }
        } catch (exception) {
          console.warn('Failed to apply color filter:', exception);
          if (t.bitmap) {
            if (!resultCanvas) {
              resultCanvas = new OffscreenCanvas(t.resultWidth, t.resultHeight);
              resultContext = resultCanvas.getContext('2d');
            }
            resultContext.drawImage(t.bitmap, 0, 0);
          }
        }
        if (!resultCanvas) resultCanvas = new OffscreenCanvas(t.resultWidth, t.resultHeight);
        if (gpuMode) {
          if (await addTemplateGpuCanvas(template.sortID, t.tileKey, [t.safeW, t.safeH], resultCanvas) === false) gpuFailed = true;
        } else {
          addTemplateCanvas(template.sortID, t.tileKey, [t.safeW, t.safeH], resultCanvas, "overlay");
        }
        this._recordOverlayChunkMount(template.sortID, t.tileKey, `bitmap:${t.draw}`, [t.sourceID]);
        cleanUpCanvas(resultCanvas);
        if (currentMemorySavingMode && t.bitmap) t.bitmap.close();
      }
    };
    // With the error map on, overlay layers are hidden. This used to run after every single tile
    // mount, and each call walks every overlay source on the map, so a template's mount was
    // O(tiles^2) in map calls. Now it runs once per template, up front: it records opacity 0 for
    // the overlay usage, and addTemplateCanvas creates new layers at that opacity.
    const mountOverlayResult = async (result) => {
      if (this.isErrorMapShown()) setUsageLayersOpacity("overlay", 0);
      await mountOverlayResultTiles(result);
    };
    // Mounts touch the map and yield to the browser internally, so two of them running at once
    // would interleave their canvas registrations. The chain keeps them strictly one at a time
    // (and in template order) while preparation continues in the background.
    let mountChain = Promise.resolve();
    const queueOverlayMount = (result) => {
      mountChain = mountChain
        .then(() => (renderAborted ? undefined : profiler.measureAsync('overlay:phase3', () => mountOverlayResult(result))))
        .catch((exception) => {
          // One template failing to mount must not take the rest of the queue down with it.
          noteOverlayIssue('overlay mount threw', exception?.stack || exception?.message || String(exception));
        });
    };

    // ── Phase 1+2: collect tile data and dispatch worker calls, a few templates at a time ──
    // Each template gets its own yield scheduler so their rAF pauses interleave rather than stack.
    // Timing is recorded per template rather than around the whole fan-out, because the fan-out
    // now overlaps phase 3 and a single span across both would say nothing useful.
    const phase12Results = await mapWithConcurrency(templates, OVERLAY_TEMPLATE_CONCURRENCY, async (template) => {
      if (renderAborted) return null;
      const preparedAt = getNowMs();
      const result = await prepareOverlayTemplate(template);
      profiler.record('overlay:phase1', getNowMs() - preparedAt);
      // Mount it now instead of waiting for its siblings: this is what makes templates appear
      // progressively instead of all at once at the end.
      if (result) queueOverlayMount(result);
      return result;
    });
    await mountChain; // every queued mount has to land before the signatures below are recorded

    if (gpuFailed) {
      // No WebGL custom layer on this map (or its shaders failed): fall back to canvas sources for
      // the rest of the session. Every chunk's recorded layout is GPU-only, so all of them redraw.
      this._gpuOverlayFailed = true;
      const status = getGpuOverlayStatus();
      noteOverlayIssue('GPU overlay unavailable, using canvas overlay', status?.error ?? 'unknown');
      this._overlayRenderSignatures?.clear?.();
      this.createOverlayOnMap(null, { immediate: true });
      return;
    }

    if (renderAborted || this._activeOverlayGenerationId !== overlayGenerationId) return;

    // Record what these layers were rendered with, so a later toggle-on can skip redoing them.
    if (!this._overlayRenderSignatures) this._overlayRenderSignatures = new Map();
    const globalSignature = [drawMultResult, displayMode, displayedColorsHash, (this.isBackgroundModeEnabled() && !!this._livePixelsFetcher) ? 1 : 0, lodKey].join('||');
    for (const result of phase12Results) {
      if (!result?.template) continue;
      // A template with erase pixels is rendered against the live canvas, which the normal
      // signature cannot represent. Keying it on the tile-blob epoch re-renders exactly when new
      // tile data arrived -- Date.now() here forced a full rebuild on every single overlay pass,
      // which is both wasteful and a lot more churn during painting.
      let hasDefaceChunk = false;
      for (const flag of (this.getDefaceDisplayMode() === 'off' ? [] : result.template._chunkDefaceFlags?.values() ?? [])) {
        if (flag) { hasDefaceChunk = true; break; }
      }
      if (hasDefaceChunk) {
        // Keyed on the tile-blob epoch this used to look fresh whenever no new tile had arrived,
        // which is exactly the case right after the canvas changed under a mounted layer. There is
        // no signature that can stand in for live canvas state, so record none.
        this._overlayRenderSignatures.delete(String(result.template.sortID));
        continue;
      }
      this._overlayRenderSignatures.set(
        String(result.template.sortID),
        `${globalSignature}||${this._getTemplateRenderSignaturePart(result.template)}`
      );
    }
  }


  /** Imports the JSON object, and appends it to any JSON object already loaded
   * @param {string} json - The JSON string to parse
   */
  importJSON(json) {
    // If the passed in JSON is a Blue Marble template object...
    if (json?.whoami == 'BlueMarble' || json?.whoami == 'RusMarble') {
      this.templatesJSON = json;
      this.importPromise = runTask('status.task.load', {}, () => this.#parseRusMarble(json))
        .catch((err) => {
          console.warn('Failed to import templates', err);
        });
    }
  }

  /** Parses the Rus Marble JSON object
   * @param {string} json - The JSON string to parse
   * @since 0.72.13
   */
  async #parseRusMarble(json) {
    const templates = json.templates;

    if (Object.keys(templates).length > 0) {
      const failedNames = [];
      for (const templateKey of Object.keys(templates)) {
        // One unreadable template must not keep the ones after it from loading. Its entry and
        // buffers stay in storage.
        try {
          await this.#loadStoredTemplate(templates, templateKey);
        } catch (error) {
          const name = templates[templateKey]?.name || templateKey;
          failedNames.push(name);
          noteOverlayIssue(`Could not load template "${name}"`, error);
        }
      }
      if (failedNames.length) {
        this.overlay?.handleDisplayError?.(`Could not load: ${failedNames.join(', ')}. The saved data is damaged; the other templates are not affected.`);
      }

      try {
        window.postMessage({ source: 'blue-marble', bmEvent: 'bm-rebuild-color-list' }, '*');
      } catch (_) {}
      try {
        window.postMessage({ source: 'blue-marble', bmEvent: 'bm-rebuild-template-list' }, '*');
      } catch (_) {}
      this._createOverlayAfterMapReady();
      this._scheduleStorageConversion();
    }
  }

  async #loadStoredTemplate(templates, templateKey) {
    const templateValue = templates[templateKey];
    const templateCoords = templateValue.coords.split(',').map(Number);
    const templateKeyArray = templateKey.split(' ');
    const sortID = Number(templateKeyArray?.[0]);
    const authorID = templateKeyArray?.[1] || '0';
    const displayName = templateValue.name || `Template ${sortID || ''}`;
    // Buffers normally live in their own storage key. Templates saved by an older version
    // still carry them inline, so fall back to that and let the next save migrate them out.
    const separateBuffers = await this._loadTemplateBuffers(templateKey);
    const tilesbase64 = (separateBuffers?.tiles)
      ?? ((templateValue.tiles && typeof templateValue.tiles === 'object') ? templateValue.tiles : {});
    const samplesBase64 = (separateBuffers?.samples)
      ?? ((templateValue.samples && typeof templateValue.samples === 'object') ? templateValue.samples : {});
    if (!Object.keys(tilesbase64).length && !Object.keys(samplesBase64).length) {
      return;
    }
    const storedTileKeys = Array.isArray(templateValue.tileKeys)
      ? templateValue.tileKeys.filter((value) => typeof value === 'string' && value)
      : [];
    const parsedShreadSize = Math.max(1, Number(templateValue.shreadSize) || this.drawMult);
    const templateWorldWidth = 2048 * this.tileSize;
    const topLeftWorldX = templateCoords[0] * this.tileSize + templateCoords[2];
    const topLeftWorldY = templateCoords[1] * this.tileSize + templateCoords[3];
    const persistedPalette = (templateValue.palette && typeof templateValue.palette === 'object')
      ? templateValue.palette
      : null;
    const hasPersistedPalette = !!(persistedPalette && Object.keys(persistedPalette).length);
    let inferredImageWidth = Number.isFinite(Number(templateValue.width))
      ? Math.max(1, Math.trunc(Number(templateValue.width)))
      : 0;
    let inferredImageHeight = Number.isFinite(Number(templateValue.height))
      ? Math.max(1, Math.trunc(Number(templateValue.height)))
      : 0;
    let requiredPixelCount = 0;
    const paletteMap = new Map();

    let chunkKeys = [...new Set([
      ...storedTileKeys,
      ...Object.keys(tilesbase64),
      ...Object.keys(samplesBase64),
    ])];
    const chunkPlaceholders = Object.fromEntries(chunkKeys.map((key) => [key, null]));

    const templateInstance = new Template({
      displayName,
      sortID: sortID || (this.largestSeenSortID + 1) || 0,
      authorID: authorID || '',
      coords: templateCoords,
      chunked: chunkPlaceholders,
      chunkedBuffer: { ...tilesbase64 },
      chunkedSamples: {},
      chunkedSamplesBuffer: { ...samplesBase64 },
      imageWidth: inferredImageWidth > 0 ? inferredImageWidth : null,
      imageHeight: inferredImageHeight > 0 ? inferredImageHeight : null,
    });
    if (templateInstance.sortID > this.largestSeenSortID) {
      this.largestSeenSortID = templateInstance.sortID;
    }
    templateInstance.shreadSize = parsedShreadSize;
    templateInstance.persistBitmapTiles = Object.keys(tilesbase64).length > 0;
    templateInstance.persistChunkSamples = Object.keys(samplesBase64).length > 0;
    templateInstance.enabled = templateValue.enabled ?? true;
    templateInstance.keepOn = templateInstance.enabled && templateValue.keepOn === true;
    templateInstance.isRemote = templateValue.remote === true;
    templateInstance.remoteName = templateValue.remoteName ?? null;
    templateInstance.remoteManual = templateValue.remoteManual === true;
    templateInstance.remoteStream = normalizeTemplateSyncStreamValue(templateValue.remoteStream);
    templateInstance.remoteUpdatedAt = templateValue.remoteUpdatedAt ?? null;
    templateInstance.remoteImageUpdatedAt = templateValue.remoteImageUpdatedAt ?? null;
    templateInstance.remoteFlagsCheckedAt = templateValue.remoteFlagsCheckedAt ?? null;
    templateInstance.remoteFlagsCheckedAtLocal = templateValue.remoteFlagsCheckedAtLocal ?? null;
    templateInstance.remoteCoords = templateValue.remoteCoords ?? null;
    templateInstance.remoteToTop = normalizeFlagValue(templateValue.remoteToTop);
    templateInstance.remoteToTopAt = templateValue.remoteToTopAt ?? null;
    templateInstance.remoteHighlighted = normalizeFlagValue(templateValue.remoteHighlighted);
    templateInstance.remoteHighlightedAt = templateValue.remoteHighlightedAt ?? null;
    templateInstance.remoteOrder = templateValue.remoteOrder ?? null;
    templateInstance.timeArchiveMeta = normalizeTimeArchiveMeta(templateValue.timeArchiveMeta);
    // Its list toggle was removed (transparency is handled elsewhere), so a flag left on from
    // before could never be switched off again.
    templateInstance.enforceTransparentAsDeface = false;
    delete templateValue.enforceTransparentAsDeface;

    for (const tileKey of chunkKeys) {
      const tileCoords = tileKey.split(',').map(Number);
      if (tileCoords.length < 4 || !tileCoords.slice(0, 4).every(Number.isFinite)) {
        continue;
      }

      let sampleData = null;
      // Only the chunk's size is needed when the palette is stored, and that is in its header:
      // decoding every chunk of every template here is what they would all pay at startup.
      const header = hasPersistedPalette && Object.prototype.hasOwnProperty.call(samplesBase64, tileKey)
        ? readChunkSampleHeader(templateInstance.getRawChunkBuffer(tileKey))
        : null;
      if (header) {
        sampleData = header;
      } else if (Object.prototype.hasOwnProperty.call(samplesBase64, tileKey)) {
        sampleData = await templateInstance.getChunkSamples(tileKey, { allowBitmapFallback: false });
      } else if (!hasPersistedPalette || inferredImageWidth <= 0 || inferredImageHeight <= 0) {
        sampleData = await templateInstance.getChunkSamples(tileKey, { memorySaving: true });
      }

      let chunkWidth = Math.max(0, Math.trunc(Number(sampleData?.width) || 0));
      let chunkHeight = Math.max(0, Math.trunc(Number(sampleData?.height) || 0));
      if ((!chunkWidth || !chunkHeight) && Object.prototype.hasOwnProperty.call(tilesbase64, tileKey)) {
        const templateBitmap = await templateInstance.getChunked(tileKey, true);
        if (templateBitmap) {
          chunkWidth = Math.max(1, Math.round(templateBitmap.width / parsedShreadSize));
          chunkHeight = Math.max(1, Math.round(templateBitmap.height / parsedShreadSize));
          templateBitmap.close?.();
        }
      }

      const chunkWorldX = tileCoords[0] * this.tileSize + tileCoords[2];
      const chunkWorldY = tileCoords[1] * this.tileSize + tileCoords[3];
      const offsetX = ((chunkWorldX - topLeftWorldX) % templateWorldWidth + templateWorldWidth) % templateWorldWidth;
      const offsetY = chunkWorldY - topLeftWorldY;
      if (chunkWidth > 0) {
        inferredImageWidth = Math.max(inferredImageWidth, offsetX + chunkWidth);
      }
      if (chunkHeight > 0 && offsetY >= 0) {
        inferredImageHeight = Math.max(inferredImageHeight, offsetY + chunkHeight);
      }

      if (!hasPersistedPalette && sampleData) {
        for (let index = 0; index < sampleData.count; index++) {
          if (sampleData.a[index] < 64 || (sampleData.flags[index] & 1) === 1) continue;
          requiredPixelCount++;
          const colorKey = rgbToMeta.has(`${sampleData.r[index]},${sampleData.g[index]},${sampleData.b[index]}`)
            ? `${sampleData.r[index]},${sampleData.g[index]},${sampleData.b[index]}`
            : 'other';
          paletteMap.set(colorKey, (paletteMap.get(colorKey) || 0) + 1);
        }
      }
    }

    if (inferredImageWidth > 0) {
      templateInstance.imageWidth = inferredImageWidth;
      templates[templateKey].width = inferredImageWidth;
    }
    if (inferredImageHeight > 0) {
      templateInstance.imageHeight = inferredImageHeight;
      templates[templateKey].height = inferredImageHeight;
    }
    templateInstance.pixelCount = Math.max(0, (templateInstance.imageWidth || 0) * (templateInstance.imageHeight || 0));
    templateInstance.defacePixelCount = Math.max(0, Number(templateValue.deface) || 0);

    if (hasPersistedPalette) {
      const paletteObj = {};
      let persistedRequiredPixelCount = 0;
      for (const [key, meta] of Object.entries(persistedPalette)) {
        const count = Math.max(0, Number(meta?.count) || 0);
        paletteObj[key] = { count, enabled: meta?.enabled !== false };
        persistedRequiredPixelCount += count;
      }
      templateInstance.requiredPixelCount = persistedRequiredPixelCount;
      templateInstance.colorPalette = paletteObj;
    } else {
      const paletteObj = {};
      for (const [key, count] of paletteMap.entries()) {
        paletteObj[key] = { count, enabled: true };
      }
      templateInstance.requiredPixelCount = requiredPixelCount;
      templateInstance.colorPalette = paletteObj;
    }

    try {
      chunkKeys.forEach((key) => {
        templateInstance.tilePrefixes?.add(key.split(',').slice(0, 2).join(','));
      });
    } catch (_) {}

    try {
      const persisted = templates?.[templateKey]?.palette;
      if (persisted) {
        for (const [rgb, meta] of Object.entries(persisted)) {
          if (!templateInstance.colorPalette[rgb]) {
            templateInstance.colorPalette[rgb] = { count: meta?.count || 0, enabled: !!meta?.enabled };
          } else {
            templateInstance.colorPalette[rgb].enabled = !!meta?.enabled;
          }
        }
      }
    } catch (_) {}

    templateInstance.storageKey = templateKey;
    this.templatesArray.push(templateInstance);
    if (separateBuffers) {
      // Came from its own key and is byte-identical to what is stored, so record the
      // fingerprint now and the next save will skip rewriting it. Templates loaded from the
      // old inline format are deliberately left unrecorded so they migrate on first save.
      if (!this._persistedBufferFingerprints) this._persistedBufferFingerprints = new Map();
      this._persistedBufferFingerprints.set(
        templateKey,
        this._getTemplateBufferFingerprint(templateInstance)
      );
    }
    this._schedulePrewarm(templateInstance);
  }

  /** Moves templates stored in an older format over to compact chunks, one at a time while the page
   * is idle. */
  _scheduleStorageConversion(delayMs = STORAGE_CONVERSION_DELAY_MS) {
    if (this._storageConversionTimer) clearTimeout(this._storageConversionTimer);
    this._storageConversionTimer = setTimeout(() => {
      this._storageConversionTimer = null;
      this.convertStoredTemplates().catch((error) => consoleWarn('Template storage conversion stopped.', error));
    }, delayMs);
  }

  /** @returns {Promise<{converted: number, kept: number}>} kept: old templates left as they were. */
  async convertStoredTemplates() {
    const result = { converted: 0, kept: 0 };
    if (this._storageConversionRunning || !canUseTemplateBufferDb() || !templateWorkerManager.canUseWorkers()) return result;
    this._storageConversionRunning = true;
    try {
      for (const template of [...this.templatesArray]) {
        if (!this._hasOldStorageFormat(template)) continue;
        let converted = false;
        try {
          converted = await this._convertTemplateStorage(template);
        } catch (error) {
          consoleWarn(`Could not convert the storage of "${template.displayName}"; keeping it as it is.`, error);
        }
        result[converted ? 'converted' : 'kept'] += 1;
      }
    } finally {
      this._storageConversionRunning = false;
    }
    if (result.converted) {
      this.overlay?.handleDisplayStatus?.(`Moved ${result.converted} template${result.converted === 1 ? '' : 's'} to the new storage format.`);
    }
    return result;
  }

  _hasOldStorageFormat(template) {
    if (Object.keys(template?.chunkedBuffer ?? {}).length) return true;
    return Object.keys(template?.chunkedSamplesBuffer ?? {}).some((key) => {
      const bytes = template.getRawChunkBuffer(key);
      return bytes && !isCompactChunk(bytes);
    });
  }

  /** The old data is let go only after every chunk was converted and the result is stored. */
  async _convertTemplateStorage(template) {
    const { storageKey, chunkRevision } = template;
    const tileKeys = template.getChunkKeys();
    const layout = `${template.coords.join(',')}|${tileKeys.join('|')}`;
    const isUnchanged = () => this.templatesArray.includes(template)
      && template.chunkRevision === chunkRevision
      && `${template.coords.join(',')}|${template.getChunkKeys().join('|')}` === layout;

    const samples = {};
    let changed = Object.keys(template.chunkedBuffer ?? {}).length > 0;
    for (const tileKey of tileKeys) {
      await waitForIdle();
      if (!isUnchanged()) return false;
      const sampleBytes = template.getRawChunkBuffer(tileKey);
      if (sampleBytes && isCompactChunk(sampleBytes)) {
        samples[tileKey] = sampleBytes;
        continue;
      }
      const pngBytes = sampleBytes ? null : template.getChunkBufferBytes(tileKey);
      if (!sampleBytes && !pngBytes) return false;
      const converted = await templateWorkerManager.runTask('compactStoredChunk', {
        sampleBytes, pngBytes, shreadSize: template.shreadSize,
      });
      if (!(converted?.bytes instanceof Uint8Array)) return false;
      samples[tileKey] = converted.bytes;
      if (converted.compact) changed = true;
    }
    if (!changed || !isUnchanged() || !(await this._isStoredCopyCurrent(template)) || !isUnchanged()) return false;

    await writeTemplateBuffers(storageKey, { tiles: {}, samples });
    if (!isUnchanged()) return false; // whoever changed it stores (or deleted) it after this write

    template.chunkedSamplesBuffer = samples;
    template.chunkedBuffer = {};
    template.chunked = Object.fromEntries(tileKeys.map((key) => [key, null]));
    template.persistBitmapTiles = false;
    template.persistChunkSamples = true;
    const templateStore = this.templatesJSON?.templates?.[storageKey];
    delete templateStore?.tiles;
    delete templateStore?.samples;
    // Written once more if a save of the old data slipped in meanwhile; otherwise a cheap repeat.
    await this._persistChangedTemplateBuffers();
    return true;
  }

  /** Whether storage still holds what this tab loaded. Another tab may have moved, updated or
   * deleted the template since, and its version must not be overwritten.
   */
  async _isStoredCopyCurrent(template) {
    let metadata = await GM.getValue('bmTemplates', null);
    if (typeof metadata === 'string') metadata = JSON.parse(metadata);
    const entry = metadata?.templates?.[template.storageKey];
    if (!entry || String(entry.coords).split(',').map(Number).join(',') !== template.coords.join(',')) return false;
    const stored = await readTemplateBuffers(template.storageKey);
    if (!stored) return false;
    const isSame = (saved, current) => {
      if (!saved) return true; // samples worked out in this tab and not saved yet
      if (!(saved instanceof Uint8Array)) return true; // base64 of the oldest saves
      return areBytesEqual(saved, current);
    };
    const keys = new Set([...Object.keys(stored.tiles), ...Object.keys(stored.samples)]);
    const currentKeys = template.getChunkKeys();
    if (keys.size !== currentKeys.length) return false;
    for (const key of currentKeys) {
      if (!keys.has(key)
        || !isSame(stored.tiles[key], template.getChunkBufferBytes(key))
        || !isSame(stored.samples[key], template.getRawChunkBuffer(key))) return false;
      await sleep(0);
    }
    return true;
  }

  /** Parses the OSU! Place JSON object
   */
  #parseOSU() {

  }

  /** Sets the `templatesShouldBeDrawn` boolean to a value.
   * @param {boolean} value - The value to set the boolean to
   * @since 0.73.7
   */
  // setTemplatesShouldBeDrawn(value) {
  //   this.templatesShouldBeDrawn = value;
  // }

  /** Gets the palette toggled status from the first appearance of the color as a temporary measure
   * @since 0.85.11
   */
  getPaletteToggledStatus() {
    const status = {};
    for (const template of this.templatesArray) {
      for (const [rgb, meta] of Object.entries(template.colorPalette)) {
        if (status[rgb]) { continue; }; // take the first appearance
        status[rgb] = meta.enabled;
      }
    }
    return status;
  }

  /** Gets the list of displayed colors, sorted by rgb
   * does not hide completed colors as that may become incomplete over time
   * @returns {string[]}
   * @since 0.85.30
   */
  getDisplayedColorsSorted(toggledStatus = null) {
    const currentOnly = this.isOnlyCurrentColorShown();
    const hideLocked = this.extraColorsBitmap !== -1 && this.areLockedColorsHidden(); // If -1 then all colors are unlocked, skip the hide color check
    toggledStatus = toggledStatus ?? this.getPaletteToggledStatus();
    const hideCompleted = this.areCompletedColorsHidden();
    const colors = [];
    if (currentOnly) {
      const currentColor = getCurrentColor();
      Object.entries(toggledStatus).forEach(([rgb, enabled]) => {
        const colorId = rgbToMeta.get(rgb).id;
        if (colorId !== currentColor) return;
        if (hideLocked && !this.isColorUnlocked(colorId)) return;
        if (hideCompleted && this.isColorCompleted(colorId)) return;
        colors.push(rgb);
      });
    } else {
      Object.entries(toggledStatus).forEach(([rgb, enabled]) => {
        const colorId = rgbToMeta.get(rgb).id;
        if (!enabled) return;
        if (hideLocked && !this.isColorUnlocked(colorId)) return;
        if (hideCompleted && this.isColorCompleted(colorId)) return;
        colors.push(rgb);
      });
    }
    return colors.sort();
  }

  /** Gets the list of ids of completed colors
   * does not hide completed colors as that may become incomplete over time
   * @returns {Set<number>}
   * @since 0.86.4
   */
  getCompletedColors() {
    this.getOverallPerColorProgress();
    const result = new Set();
    for (let colorId = 0; colorId < 64; colorId++) {
      if (this.isColorCompleted(colorId)) result.add(colorId);
    }
    return result;
  }

  /** Gets the list of involved templates, sorted by sortID
   * @param {number[]} tileCoords
   * @returns {Template[]}
   * @since 0.85.30
   */
  getInvolvedTemplates(tileCoords) {
    const tileCoordsPadded = tileCoords[0].toString().padStart(4, '0') + ',' + tileCoords[1].toString().padStart(4, '0');
    return this.templatesArray.filter( template => {
      if (!template || typeof template.getChunkKeys !== 'function') return false;
      // Fast path via recorded tile prefixes if available
      if (template.tilePrefixes && template.tilePrefixes.size > 0) {
        return template.tilePrefixes.has(tileCoordsPadded);
      }
      // Fallback: scan chunked keys
      return template.getChunkKeys().some(k => k.startsWith(tileCoordsPadded));
    }).sort((a, b) => a.sortID - b.sortID);
  }

  /** Gets the key that tells whether a tile has to be counted again.
   * The counts don't depend on which colors are switched on; only an error map limited to the
   * enabled colors does, so the colors are part of the key in that mode alone.
   * @param {number[]} tileCoords
   * @since 0.85.30
   */
  getTileCacheKey(tileCoords) {
    const displayedColors = this.isErrorMapShown() && this.isErrorMapOnlyEnabledColorsShown()
      ? this.getDisplayedColorsSorted()
      : [];
    const involvedTemplates = this.getInvolvedTemplates(tileCoords);
    return this.getTileCacheKeyFromCalculated(displayedColors, involvedTemplates);
  }

  /** Gets the key that indicates if the toggled status is unchanged, so we can skip redrawing the overlay
   * @param {string[]} displayedColors
   * @param {Template[]} involvedTemplates
   * @returns {string}
   * @since 0.85.30
   */
  getTileCacheKeyFromCalculated(displayedColors, involvedTemplates) {
    // we still need to check the enabled status since disabled templates should still have the painted count updated.
    return displayedColors.join(';') + '||' + involvedTemplates.map(t => t.storageKey + "," + t.storageTimeString + "," + (+this.isTemplateUserEnabled(t))).join(';');
  }

  /** Returns tile prefixes for currently visible map bounds (with padding).
   * @param {number} pad - Tiles to pad around the viewport.
   * @returns {Set<string> | null}
   * @since 0.90.0
   */
  getVisibleTilePrefixes(pad = 1) {
    const bounds = getMapBounds?.();
    if (!bounds || !bounds.sw || !bounds.ne) return null;
    const sw = bounds.sw;
    const ne = bounds.ne;
    if (!Array.isArray(sw) || !Array.isArray(ne)) return null;
    const [tileSW] = coordsGeoCoordsToTileCoords(sw[0], sw[1], true);
    const [tileNE] = coordsGeoCoordsToTileCoords(ne[0], ne[1], true);
    if (!tileSW || !tileNE) return null;

    const cacheKey = `${pad},${tileSW[0]},${tileSW[1]},${tileNE[0]},${tileNE[1]},${sw[1]},${ne[1]}`;
    if (this._visiblePrefixCache?.key === cacheKey) return this._visiblePrefixCache.result;

    let minY = Math.min(tileSW[1], tileNE[1]);
    let maxY = Math.max(tileSW[1], tileNE[1]);
    minY = Math.max(0, minY - pad);
    maxY = Math.min(2047, maxY + pad);

    const ranges = [];
    const westLng = sw[1];
    const eastLng = ne[1];
    if (westLng <= eastLng) {
      let minX = Math.min(tileSW[0], tileNE[0]);
      let maxX = Math.max(tileSW[0], tileNE[0]);
      minX = Math.max(0, minX - pad);
      maxX = Math.min(2047, maxX + pad);
      ranges.push([minX, maxX]);
    } else {
      let minX1 = Math.max(0, tileSW[0] - pad);
      let maxX1 = 2047;
      let minX2 = 0;
      let maxX2 = Math.min(2047, tileNE[0] + pad);
      ranges.push([minX1, maxX1], [minX2, maxX2]);
    }

    const maxTiles = 6000;
    let totalTiles = 0;
    for (const [minX, maxX] of ranges) {
      totalTiles += (maxX - minX + 1) * (maxY - minY + 1);
      if (!Number.isFinite(totalTiles) || totalTiles > maxTiles) return null;
    }

    const result = new Set();
    for (const [minX, maxX] of ranges) {
      for (let y = minY; y <= maxY; y++) {
        const yStr = y.toString().padStart(4, '0');
        for (let x = minX; x <= maxX; x++) {
          result.add(`${x.toString().padStart(4, '0')},${yStr}`);
        }
      }
    }
    this._visiblePrefixCache = { key: cacheKey, result };
    return result;
  }

  _getTileKeysByPrefixMap(template) {
    const version = template.storageTimeString;
    if (template._tileKeysByPrefix && template._tileKeysByPrefixVersion === version) {
      return template._tileKeysByPrefix;
    }
    const map = new Map();
    for (const key of template.getChunkKeys()) {
      const prefix = key.split(',').slice(0, 2).join(',');
      let list = map.get(prefix);
      if (!list) {
        list = [];
        map.set(prefix, list);
      }
      list.push(key);
    }
    template._tileKeysByPrefix = map;
    template._tileKeysByPrefixVersion = version;
    return map;
  }

  /** Drop whichever overlay mounting style a template is NOT currently using.
   * A template is drawn either as one merged full canvas or as a set of per-tile canvases; leaving
   * both mounted double-draws every pixel they share.
   * @param {number} sortID
   * @param {'full'|'tiles'} keep - the style being mounted now
   */
  _pruneConflictingOverlayMounts(sortID, keep) {
    if (sortID === null || sortID === undefined) return;
    const fullSourceID = `BM-overlay-full-${sortID}`;
    const toRemove = Object.keys(bmCanvas.overlay ?? {}).filter((sourceID) => {
      if (!sourceID.startsWith('BM-overlay-') || !sourceID.endsWith(`-${sortID}`)) return false;
      return keep === 'full' ? sourceID !== fullSourceID : sourceID === fullSourceID;
    });
    if (toRemove.length) removeTemplateCanvasSources(toRemove, 'overlay');
  }

  /** Restrict a queued overlay render to the visible tiles and unmount what has left the screen.
   * @param {number|null|undefined} sortID
   * @param {object|null} options - the queued render options
   * @returns {object|null} The options to render with, or `null` when the viewport is unknown or
   *   too large to enumerate (zoomed far out) — the caller then renders unscoped as before.
   */
  _scopeOverlayRenderToViewport(sortID, options) {
    const visiblePrefixes = this.getVisibleTilePrefixes();
    if (!visiblePrefixes || !visiblePrefixes.size) return null;
    const autoEnabledSortIDs = this.applyViewportAutoEnable(visiblePrefixes);
    const scopedSortID = sortID ?? null;
    this.pruneOverlayToVisiblePrefixes(scopedSortID, visiblePrefixes);
    this._pruneOffscreenFullOverlays(scopedSortID, visiblePrefixes);
    // An explicit prefix set (visible-first, or tiles touched by an update) is already scoped.
    const tilePrefixes = options?.tilePrefixes ?? visiblePrefixes;
    return { ...options, tilePrefixes, followUpFull: false, autoEnabledSortIDs };
  }

  /** Whether the user wants a template on: `enabled`, or switched off only for being off-screen.
   * This — not `enabled` — is what gets persisted.
   * @param {Template} template
   * @returns {boolean}
   */
  isTemplateUserEnabled(template) {
    return template?.enabled === true || template?.autoDisabled === true;
  }

  /** Switch templates on/off by whether they are in view. A template the user turned off has
   * `enabled: false` without `autoDisabled`, so it is never switched back on here. One the user
   * turned on while it was off-screen has `keepOn` and stays on; only its visible tiles are drawn,
   * like any other template's.
   * @param {Set<string>} visiblePrefixes
   * @returns {number[]} sortIDs of templates that were just switched on
   */
  applyViewportAutoEnable(visiblePrefixes) {
    const autoEnabled = [];
    let changed = false;
    for (const template of this.templatesArray ?? []) {
      if (!this.isTemplateUserEnabled(template)) continue;
      const inView = template.keepOn === true || this.isTemplateInPrefixes(template, visiblePrefixes);
      if (inView === (template.enabled === true)) continue;
      template.enabled = inView;
      template.autoDisabled = !inView;
      if (inView) autoEnabled.push(template.sortID);
      changed = true;
    }
    if (changed) {
      this.requestListRebuild();
      window.scheduleProgressUiRefresh?.();
    }
    return autoEnabled;
  }

  /** Put back every template switched off for being off-screen (culling turned off). */
  restoreAutoDisabledTemplates() {
    let changed = false;
    for (const template of this.templatesArray ?? []) {
      if (template?.autoDisabled !== true) continue;
      template.enabled = true;
      template.autoDisabled = false;
      changed = true;
    }
    if (changed) this.requestListRebuild();
  }

  /** Unmount merged full-canvas overlays of templates with no tile in view.
   * pruneOverlayToVisiblePrefixes never touches them, and a skipExisting render treats a mounted
   * full canvas as current — so one left up while off-screen would come back stale.
   * @param {number|null} sortID
   * @param {Set<string>} visiblePrefixes
   */
  _pruneOffscreenFullOverlays(sortID, visiblePrefixes) {
    const mounted = bmCanvas.overlay ?? {};
    const toRemove = [];
    for (const template of this.templatesArray ?? []) {
      if (sortID !== null && template.sortID != sortID) continue;
      const sourceID = `BM-overlay-full-${template.sortID}`;
      if (!Object.prototype.hasOwnProperty.call(mounted, sourceID)) continue;
      if (!this.isTemplateInPrefixes(template, visiblePrefixes)) toRemove.push(sourceID);
    }
    if (toRemove.length) removeTemplateCanvasSources(toRemove, 'overlay');
  }

  /** Whether any tile of a template falls within a set of tile prefixes.
   * @param {Template} template
   * @param {Set<string>} prefixes
   * @returns {boolean}
   */
  isTemplateInPrefixes(template, prefixes) {
    for (const prefix of this._getTileKeysByPrefixMap(template).keys()) {
      if (prefixes.has(prefix)) return true;
    }
    return false;
  }

  pruneOverlayToVisiblePrefixes(sortID, visiblePrefixes) {
    if (!(visiblePrefixes instanceof Set) || visiblePrefixes.size === 0) {
      return;
    }

    const overlaySources = Object.keys(bmCanvas.overlay ?? {});
    if (!overlaySources.length) {
      return;
    }

    const toRemove = overlaySources.filter((sourceID) => {
      if (!sourceID.startsWith('BM-overlay-')) return false;
      if (sortID !== null && !sourceID.endsWith(`-${sortID}`)) return false;
      const suffixIndex = sourceID.lastIndexOf('-');
      if (suffixIndex < 'BM-overlay-'.length) return false;
      const tileKey = sourceID.slice('BM-overlay-'.length, suffixIndex);
      if (!tileKey.includes(',')) return false; // full-canvas source — never prune
      const prefix = tileKey.split(',').slice(0, 2).join(',');
      return !visiblePrefixes.has(prefix);
    });

    if (toRemove.length) {
      removeTemplateCanvasSources(toRemove, 'overlay');
    }
  }

  _getTemplateTileKeys(template, prefixSet) {
    const keys = template.getChunkKeys();
    if (!prefixSet || prefixSet.size === 0) return keys;
    const prefixMap = this._getTileKeysByPrefixMap(template);
    const result = [];
    // Intersect from whichever side is smaller. The visible-prefix set is the viewport (up to
    // 6000 prefixes at low zoom), while most templates cover a handful of tiles, so walking the
    // viewport per template did thousands of misses to find four hits. Walking the template's
    // own prefixes instead makes this O(template chunks) rather than O(viewport).
    if (prefixMap.size <= prefixSet.size) {
      for (const [prefix, list] of prefixMap) {
        if (!prefixSet.has(prefix) || !list.length) continue;
        result.push(...list);
      }
      return result;
    }
    for (const prefix of prefixSet) {
      const list = prefixMap.get(prefix);
      if (list && list.length) {
        result.push(...list);
      }
    }
    return result;
  }

  /** A short digest of the displayed-colour list, used inside per-tile raster cache keys and
   * render signatures. It used to be the colours joined with ';' — up to ~800 characters that
   * were concatenated into a key string for EVERY tile of EVERY template on EVERY render, and
   * then compared character by character on each Map lookup. Only identity matters here, so a
   * 32-bit FNV-1a over the same list carries the same information in 8 characters. The count is
   * kept in the digest as a cheap guard against a collision changing the effective palette size.
   * @param {string[]} displayedColors
   * @returns {string}
   */
  getOverlayDisplayedColorsHash(displayedColors) {
    if (!Array.isArray(displayedColors)) return '';
    let hash = 0x811c9dc5;
    for (const color of displayedColors) {
      for (let i = 0; i < color.length; i++) {
        hash ^= color.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
      }
      hash ^= 0x3b; // ';' — keeps ["ab","c"] distinct from ["a","bc"]
      hash = Math.imul(hash, 0x01000193);
    }
    return `${displayedColors.length}:${(hash >>> 0).toString(36)}`;
  }

  /** A fingerprint of every global input that affects how overlay canvases are rasterized.
   * If it is unchanged since a sortID's layers were mounted, those layers are still correct and
   * re-rendering them is pure waste.
   * @since 0.87.71
   */
  getOverlayRenderSignature() {
    const displayMode = this.getTemplateDisplayMode();
    const drawMult = this.getTemplateDrawSize(displayMode);
    const displayedColors = this.getDisplayedColorsSorted(this.getPaletteToggledStatus());
    const backgroundMode = this.isBackgroundModeEnabled() && !!this._livePixelsFetcher;
    // The zoom level of detail too: layers mounted at another level are not what a render now
    // would produce.
    const lodKey = this._getOverlayLodKey(this._getOverlayLodContext().devicePxPerPixel);
    return [drawMult, displayMode, this.getOverlayDisplayedColorsHash(displayedColors), backgroundMode ? 1 : 0, lodKey].join('||');
  }

  /** The per-template half of the render signature: anything about the template itself that
   * changes what its canvases should look like.
   */
  _getTemplateRenderSignaturePart(template) {
    if (!template) return '';
    return [
      template.storageTimeString ?? '',
      Array.isArray(template.coords) ? template.coords.join(',') : '',
      template.shreadSize ?? '',
      template.enforceTransparentAsDeface === true ? 1 : 0,
    ].join('|');
  }

  /** The colour used to mark transparent template pixels when a template enforces them as erase.
   * @returns {string} a "#rrggbb" string
   */
  getTransparentEraseColor() {
    const value = String(this.userSettings?.transparentEraseColor ?? '').trim();
    return /^#[0-9a-fA-F]{6}$/.test(value) ? value : DEFAULT_TRANSPARENT_ERASE_COLOR;
  }

  async setTransparentEraseColor(value) {
    const normalized = String(value ?? '').trim();
    if (!/^#[0-9a-fA-F]{6}$/.test(normalized)) return false;
    this.userSettings.transparentEraseColor = normalized.toLowerCase();
    await this.storeUserSettings();
    // Every template that enforces transparent-as-erase now rasterizes differently, so drop the
    // cached rasters and the freshness signatures that would otherwise skip the re-render.
    this.dropOverlayRasters();
    this._overlayRenderSignatures?.clear?.();
    return true;
  }

  /** Whether a sortID's mounted overlay layers were rendered with the current settings. */
  isOverlaySortIDFresh(sortID) {
    if (sortID === null || sortID === undefined) return false;
    const recorded = this._overlayRenderSignatures?.get(String(sortID));
    if (!recorded) return false;
    const template = (this.templatesArray ?? []).find((t) => t?.sortID == sortID);
    if (!template) return false;
    return recorded === `${this.getOverlayRenderSignature()}||${this._getTemplateRenderSignaturePart(template)}`;
  }

  /** Marks a sortID's mounted overlay layers as stale, forcing a full re-render next time. */
  invalidateOverlaySortIDSignature(sortID) {
    if (!this._overlayRenderSignatures) return;
    if (sortID === null || sortID === undefined) {
      this._overlayRenderSignatures.clear();
      return;
    }
    this._overlayRenderSignatures.delete(String(sortID));
  }

  /** Make the overlay render in flight (if any) bail at its next generation check. Its queued
   * follow-up still runs, so whatever was requested meanwhile is rendered from current data. */
  cancelActiveOverlayRender() {
    if (this._activeOverlayGenerationId) {
      templateWorkerManager.cancelGeneration(this._activeOverlayGenerationId);
    }
    this._activeOverlayGenerationId = null;
  }

  invalidateOverlayRasterCacheForTemplate(sortID) {
    this.invalidateOverlaySortIDSignature(sortID);
    const sortIDStr = String(sortID);
    // Was a full scan of the cache with a substring test per key, which grew with the cache
    // rather than with the template being invalidated. The index gives exactly this template's
    // keys, so a template toggle costs what that template actually occupies.
    // Mounted canvases of this template must not count as current either, or a render that
    // skips existing ones would keep showing the invalidated pixels.
    const sourceSuffix = `-${sortIDStr}`;
    for (const sourceID of this._overlayUnitMountSpec?.keys() ?? []) {
      if (sourceID.endsWith(sourceSuffix)) this._overlayUnitMountSpec.delete(sourceID);
    }
    for (const chunkKey of this._overlayChunkMounts?.keys() ?? []) {
      if (chunkKey.startsWith(`${sortIDStr}|`)) this._overlayChunkMounts.delete(chunkKey);
    }
    this._overlayFullMountDraw?.delete(sortIDStr);
    const keys = this._overlayRasterCacheBySortID.get(sortIDStr);
    if (!keys) return;
    for (const key of keys) {
      this._overlayRasterCache.delete(key);
    }
    this._overlayRasterCacheBySortID.delete(sortIDStr);
  }

  /** The sortID a raster cache key belongs to. Keys are built by `getOverlayRasterCacheKey`, so
   * the sortID is always the second '||' separated field.
   * @param {string} cacheKey
   * @returns {string|null}
   */
  _getRasterCacheKeySortID(cacheKey) {
    const start = cacheKey.indexOf('||');
    if (start < 0) return null;
    const end = cacheKey.indexOf('||', start + 2);
    return end < 0 ? cacheKey.slice(start + 2) : cacheKey.slice(start + 2, end);
  }

  /** Keep the sortID index in step with an entry being added to the cache. */
  _indexRasterCacheKey(cacheKey) {
    const sortIDStr = this._getRasterCacheKeySortID(cacheKey);
    if (sortIDStr === null) return;
    let keys = this._overlayRasterCacheBySortID.get(sortIDStr);
    if (!keys) {
      keys = new Set();
      this._overlayRasterCacheBySortID.set(sortIDStr, keys);
    }
    keys.add(cacheKey);
  }

  /** Keep the sortID index in step with an entry leaving the cache (eviction). */
  _unindexRasterCacheKey(cacheKey) {
    const sortIDStr = this._getRasterCacheKeySortID(cacheKey);
    if (sortIDStr === null) return;
    const keys = this._overlayRasterCacheBySortID.get(sortIDStr);
    if (!keys) return;
    keys.delete(cacheKey);
    if (keys.size === 0) this._overlayRasterCacheBySortID.delete(sortIDStr);
  }

  getOverlayRasterCacheKey(tileKey, sortID, drawSize, displayMode, displayedColorsHash) {
    return [tileKey, sortID, drawSize, displayMode, displayedColorsHash].join('||');
  }

  getOverlayRasterCacheEntry(cacheKey) {
    const entry = this._overlayRasterCache.get(cacheKey);
    if (!entry) return null;
    this._overlayRasterCache.delete(cacheKey);
    this._overlayRasterCache.set(cacheKey, entry);
    return entry;
  }

  setOverlayRasterCacheEntry(cacheKey, entry) {
    if (!cacheKey || !entry) return;
    // An erase-pixel raster for a newer live tile version supersedes the older one outright;
    // dropping it now keeps stale versions from crowding real entries out of the LRU.
    const defaceMarker = cacheKey.indexOf('||deface||');
    if (defaceMarker >= 0) {
      const chunkBase = cacheKey.slice(0, cacheKey.lastIndexOf('||'));
      this._defaceRasterKeyByChunk ??= new Map();
      const previousKey = this._defaceRasterKeyByChunk.get(chunkBase);
      if (previousKey && previousKey !== cacheKey && this._overlayRasterCache.delete(previousKey)) {
        this._unindexRasterCacheKey(previousKey);
      }
      this._defaceRasterKeyByChunk.set(chunkBase, cacheKey);
    }
    if (this._overlayRasterCache.has(cacheKey)) {
      this._overlayRasterCache.delete(cacheKey);
    }
    this._overlayRasterCache.set(cacheKey, entry);
    this._indexRasterCacheKey(cacheKey);
    // Bounded by bytes as well as count. A raster is the chunk upscaled by the draw size, so one
    // 1000x1000 chunk at cross size 5 is ~95MB; 256 of those by count alone let a few large
    // templates (fullvoid_paris_clean is ~300MB of rasters) pin gigabytes on top of the mounted
    // canvases and GPU textures that already hold the same pixels. Summed here rather than kept
    // as a running total, because entries also leave through several invalidation paths.
    let totalBytes = 0;
    for (const value of this._overlayRasterCache.values()) {
      totalBytes += value?.pixels?.byteLength ?? 0;
    }
    while (
      this._overlayRasterCache.size > OVERLAY_RASTER_CACHE_MAX
      || (totalBytes > OVERLAY_RASTER_CACHE_MAX_BYTES && this._overlayRasterCache.size > 1)
    ) {
      const oldestKey = this._overlayRasterCache.keys().next().value;
      // The entry just added is the newest; never evict it to make room for itself.
      if (oldestKey === undefined || oldestKey === cacheKey) break;
      totalBytes -= this._overlayRasterCache.get(oldestKey)?.pixels?.byteLength ?? 0;
      this._overlayRasterCache.delete(oldestKey);
      // An evicted key must leave the index too, or invalidation would later walk keys that are
      // no longer in the cache and the index would grow without bound.
      this._unindexRasterCacheKey(oldestKey);
    }
  }

  /** Frees the cached rasters. What is on the map stays; a raster needed again is drawn again. */
  dropOverlayRasters() {
    this._overlayRasterCache?.clear();
    this._overlayRasterCacheBySortID?.clear();
  }

  getTemplateExampleLimit() {
    return DEFAULT_TEMPLATE_EXAMPLE_LIMIT;
  }

  mergeTemplateExamples(target, incoming, exampleMax) {
    mergeTemplateExampleReservoir(target, incoming, exampleMax);
  }

  /** Gets the overall color progress in all template tiles
   * @since 0.86.4
   */
  getOverallPerColorProgress() {
    // paletteSum: O(templates × colors) — not a bottleneck
    const paletteSum = {};
    (this.templatesArray ?? []).forEach(t => {
      if (!t.enabled) return;
      if (!t?.colorPalette) return;
      for (const [rgb, meta] of Object.entries(t.colorPalette)) {
        paletteSum[rgb] = (paletteSum[rgb] ?? 0) + meta.count;
      }
    });

    // #deface pixels are tallied apart from the palette and never land in colorPalette, so a
    // template built out of them showed an empty colour list reading "all colours completed".
    // rgbToMeta already names this key Transparent, so the row renders like any other colour.
    const defaceTotal = (this.templatesArray ?? []).reduce(
      (sum, t) => sum + (t?.enabled ? Math.max(0, Number(t.defacePixelCount) || 0) : 0),
      0
    );

    // O(colors) from the running totals. Each row carries `exampleCount`; its `examplesEnabled`
    // list is only built (for that colour alone) when something actually reads it.
    const combinedProgress = this._progress.buildCombinedProgress();

    // Painted counts for the templates that are on right now, from the per-template totals. The
    // per-tile `paintedAndEnabled` bakes in whether a template was on when its tile was scanned,
    // and with off-screen templates switched on/off while panning that no longer matches the
    // paletteSum above — a template coming into view had its tiles scanned while still off.
    {
      const paintedByColor = Object.create(null);
      for (const template of (this.templatesArray ?? [])) {
        if (!template?.enabled) continue;
        const palette = this._runningTemplate[template.storageKey]?.palette;
        if (!palette) continue;
        for (const colorKey in palette) {
          paintedByColor[colorKey] = (paintedByColor[colorKey] || 0) + Math.max(0, Number(palette[colorKey]) || 0);
        }
      }
      for (const colorKey of new Set([...Object.keys(combinedProgress), ...Object.keys(paintedByColor)])) {
        if (colorKey === TEMPLATE_DEFACE_COLOR_KEY) continue; // derived from `missing` below
        const entry = (combinedProgress[colorKey] ??= this._progress.createEmptyEntry(colorKey));
        entry.paintedAndEnabled = paintedByColor[colorKey] || 0;
      }
    }

    // Placed after the running totals are in: `missing` is what the tile scans counted as still
    // painted, so the remaining figure is exact even when defacePixelCount is 0 for a template
    // stored before it was persisted.
    {
      const entry = (combinedProgress[TEMPLATE_DEFACE_COLOR_KEY] ??= this._progress.createEmptyEntry(TEMPLATE_DEFACE_COLOR_KEY));
      const total = Math.max(defaceTotal, entry.missing);
      if (total > 0) {
        paletteSum[TEMPLATE_DEFACE_COLOR_KEY] = total;
        // The colour toggle writes template.colorPalette[key].enabled and skips keys with no
        // entry, so without one the Transparent switch in the list did nothing. Count stays 0:
        // the real total is assigned above, and everything summing colorPalette counts (the
        // restored requiredPixelCount among them) must not change.
        for (const template of (this.templatesArray ?? [])) {
          if (!template?.colorPalette) continue;
          if (template.colorPalette[TEMPLATE_DEFACE_COLOR_KEY] === undefined) {
            template.colorPalette[TEMPLATE_DEFACE_COLOR_KEY] = { count: 0, enabled: true };
          }
        }
        const done = Math.max(0, total - entry.missing);
        entry.painted = done;
        entry.paintedAndEnabled = done;
      } else {
        delete combinedProgress[TEMPLATE_DEFACE_COLOR_KEY];
      }
    }

    var completedColorsBitmapLo = 0;
    var completedColorsBitmapHi = 0;
    Object.entries(paletteSum).forEach(([rgb, count]) => {
      if ((combinedProgress[rgb]?.paintedAndEnabled ?? 0) >= count) {
        const colorId = rgbToMeta.get(rgb)?.id ?? 0;
        if (colorId < 32) {
          completedColorsBitmapLo |= (1 << colorId);
        } else {
          completedColorsBitmapHi |= (1 << (colorId - 32));
        }
      }
    })

    if (
      completedColorsBitmapLo !== this.completedColorsBitmapLo ||
      completedColorsBitmapHi !== this.completedColorsBitmapHi
    ) {
      const prevLo = this.completedColorsBitmapLo;
      const prevHi = this.completedColorsBitmapHi;
      this.completedColorsBitmapLo = completedColorsBitmapLo;
      this.completedColorsBitmapHi = completedColorsBitmapHi;
      if (this.areCompletedColorsHidden()) {
        // Only rebuild tiles that contain a color whose completion status changed.
        // This avoids a full N-tile rebuild just because one color finished.
        const changedLo = prevLo ^ completedColorsBitmapLo;
        const changedHi = prevHi ^ completedColorsBitmapHi;
        const changedColorIds = new Set();
        for (let bit = 0; bit < 32; bit++) {
          if (changedLo & (1 << bit)) changedColorIds.add(bit);
          if (changedHi & (1 << bit)) changedColorIds.add(bit + 32);
        }
        // Map changed color IDs → rgb keys
        const changedRgbKeys = new Set();
        for (const [rgb, meta] of rgbToMeta) {
          if (typeof meta?.id === 'number' && changedColorIds.has(meta.id)) changedRgbKeys.add(rgb);
        }
        // Collect tile prefixes that contain any of the changed colors
        const affectedPrefixes = new Set();
        for (const [prefix, stats] of this.tileProgress) {
          if (!stats?.palette) continue;
          for (const colorKey of changedRgbKeys) {
            if (stats.palette[colorKey]) { affectedPrefixes.add(prefix); break; }
          }
        }
        if (affectedPrefixes.size > 0) {
          this.createOverlayOnMap(null, { tilePrefixes: affectedPrefixes, immediate: true });
        }
        if (this.isErrorMapShown() && this.isErrorMapOnlyEnabledColorsShown()) {
          forceRefreshTiles();
        }
      }
    }
  
    return { paletteSum, combinedProgress };
  }

  /** Stores the JSON object of the user settings into TamperMonkey (GreaseMonkey) storage.
   * @since 0.85.17
   */
  async storeUserSettings() {
    await GM.setValue('bmUserSettings', JSON.stringify(this.userSettings));
  }

  /** Sets the `userSettings` object to a value.
   * @param {object} value - The value to set the object to
   * @since 0.85.17
   */
  setUserSettings(value) {
    this.userSettings = value || {};
    this.userSettings.templateSyncStreams = normalizeTemplateSyncStreamsValue(this.userSettings?.templateSyncStreams);
    const enabled = this.isDebugLoggingEnabled();
    setGlobalDebugLoggingEnabled(enabled);
    syncInjectedDebugLogging(enabled);
  }

  /** A utility to check if hidden colors are set to be hidden.
   * @since 0.85.17
   */
  areLockedColorsHidden() {
    return this.userSettings?.hideLockedColors ?? false;
  }

  /** Sets the `hideLockedColors` boolean in the `userSettings` to a value.
   * @param {boolean} value - The value to set the boolean to
   * @since 0.85.17
   */
  async setHideLockedColors(value) {
    this.userSettings.hideLockedColors = value;
    await this.storeUserSettings();
  }

  /** A utility to get the current sort criteria.
   * @since 0.85.23
   */
  getSortBy() {
    const temp = this.userSettings?.sortBy ?? 'total-desc';
    if (this.isValidSortBy(temp)) return temp;
    return 'total-desc';
  }


  /** A utility to check if the sort criteria is valid.
   * @param {string} value - The sort criteria
   * @returns {boolean}
   * @since 0.85.23
   */
  isValidSortBy(value) {
    const parts = value.toLowerCase().split("-");
    if (parts.length !== 2) return false;
    if (sortByOptions[parts[0]] === undefined) return false;
    if (!['desc', 'asc'].includes(parts[1])) return false;
    return true;
  }

  /** Sets the sort criteria to a value.
   * @param {string} value - The sort criteria
   * @returns {boolean}
   * @since 0.85.23
   */
  async setSortBy(value) {
    if (!this.isValidSortBy(value)) return false;
    this.userSettings.sortBy = value.toLowerCase();
    await this.storeUserSettings();
    return true;
  }

  /** A utility to check if hidden colors are set to be hidden.
   * @returns {boolean}
   * @since 0.85.26
   */
  isProgressBarEnabled() {
    return this.userSettings?.progressBarEnabled ?? true;
  }

  /** Sets the sort criteria to a value.
   * @param {boolean} value - The sort criteria
   * @since 0.85.23
   */
  async setProgressBarEnabled(value) {
    this.userSettings.progressBarEnabled = value;
    await this.storeUserSettings();
  }

  
  /** A utility to check if template list should show remaining count.
   * @returns {boolean}
   * @since 0.90.0
   */
  isTemplateListRemainingEnabled() {
    return this.userSettings?.templateListRemaining ?? true;
  }

  /** Sets the template list remaining count display toggle.
   * @param {boolean} value - The value
   * @since 0.90.0
   */
  async setTemplateListRemainingEnabled(value) {
    this.userSettings.templateListRemaining = value;
    await this.storeUserSettings();
  }

  /** A utility to check if completed colors are set to be hidden.
   * @returns {boolean}
   * @since 0.85.27
   */
  areCompletedColorsHidden() {
    return this.userSettings?.hideCompletedColors ?? false;
  }

  /** Sets the `hideCompletedColors` boolean in the `userSettings` to a value.
   * @param {boolean} value - The value to set the boolean to
   * @since 0.85.27
   */
  async setHideCompletedColors(value) {
    this.userSettings.hideCompletedColors = value;
    await this.storeUserSettings();
  }

  /** A utility to check if memory-saving mode is on.
   * @returns {boolean}
   * @since 0.85.27
   */
  isMemorySavingModeOn() {
    return this.userSettings?.memorySavingMode ?? false;
  }

  /** Whether the overlay is drawn by the WebGL layer (crosses drawn on the GPU from 1x textures)
   * rather than by canvas sources holding pre-drawn crosses. On unless the user turned it off;
   * off for the rest of the session if this map/browser cannot run the layer.
   * @returns {boolean}
   */
  isGpuOverlayEnabled() {
    return this.userSettings?.gpuOverlay !== false && this._gpuOverlayFailed !== true;
  }

  /** Sets the `gpuOverlay` boolean in the `userSettings`.
   * @param {boolean} value
   */
  async setGpuOverlay(value) {
    this.userSettings.gpuOverlay = value === true;
    this._gpuOverlayFailed = false;
    this._gpuOverlayVerified = false;
    this._lastGpuMaskKey = null;
    this._overlayRenderSignatures?.clear?.();
    await this.storeUserSettings();
  }

  /** Hands the GPU layer the mask for the current display mode, when it changed.
   * @param {string} displayMode
   * @param {number} drawSize
   */
  _pushGpuOverlayMask(displayMode, drawSize) {
    const key = `${displayMode}|${drawSize}`;
    if (this._lastGpuMaskKey === key) return;
    const points = this.getTemplateMaskPoints(displayMode, drawSize, null);
    const bits = new Array(drawSize * drawSize).fill(0);
    for (const [x, y] of points) {
      if (x >= 0 && y >= 0 && x < drawSize && y < drawSize) bits[y * drawSize + x] = 1;
    }
    // Faded average used when crosses are too small to draw (same rule as the canvas overlay).
    const lowAlpha = displayMode === 'fill'
      ? 1
      : Math.min(1, Math.max(OVERLAY_LOWRES_MIN_ALPHA, points.length / (drawSize * drawSize)));
    try {
      setGpuOverlayMask({ draw: drawSize, bits, lowAlpha });
      this._lastGpuMaskKey = key;
    } catch (_) {}
  }

  /** Whether overlay rendering is limited to the visible part of the map. On by default.
   * @returns {boolean}
   */
  isOffscreenCullingOn() {
    return this.userSettings?.offscreenCulling ?? true;
  }

  /** Sets the `offscreenCulling` boolean in the `userSettings`.
   * @param {boolean} value
   */
  async setOffscreenCulling(value) {
    this.userSettings.offscreenCulling = value === true;
    if (!this.userSettings.offscreenCulling) this.restoreAutoDisabledTemplates();
    await this.storeUserSettings();
  }

  /** The user-chosen size of the main overlay, or null for the default (content-sized).
   * @returns {{width: number, height: number}|null}
   */
  getOverlaySize() {
    const size = this.userSettings?.overlaySize;
    const width = Number(size?.width);
    if (!Number.isFinite(width) || width <= 0) return null;
    const height = Number(size?.height);
    return { width, height: Number.isFinite(height) && height > 0 ? height : 0 };
  }

  /** @param {{width: number, height: number}|null} size - null resets to the default size */
  async setOverlaySize(size) {
    if (size) {
      this.userSettings.overlaySize = { width: Math.round(size.width), height: Math.round(size.height || 0) };
    } else {
      delete this.userSettings.overlaySize;
    }
    await this.storeUserSettings();
  }

  /** Sets the `memorySavingMode` boolean in the `userSettings` to a value.
   * @param {boolean} value - The value to set the boolean to
   * @since 0.85.33
   */
  async setMemorySavingMode(value) {
    this.userSettings.memorySavingMode = value;
    await this.storeUserSettings();
    if (value) {
      // unload template tiles in memory
      this.templatesArray.forEach( template => {
        if (!template?.chunked) return; // no bitmap
        const chunked = template.chunked;
        const temp = {};
        Object.entries(chunked).forEach(([key, value]) => {
          temp[key] = null;
          if (value === null) return;
          value.close();
        });
        template.chunked = temp;
      });
    }
  }

  /** A utility to check if debug logging is enabled.
   * @returns {boolean}
   */
  isDebugLoggingEnabled() {
    return this.userSettings?.debugLogging === true;
  }

  /** Sets debug logging visibility in console.
   * @param {boolean} value - Whether debug logging is enabled
   */
  async setDebugLoggingEnabled(value) {
    const enabled = value === true;
    this.userSettings.debugLogging = enabled;
    setGlobalDebugLoggingEnabled(enabled);
    syncInjectedDebugLogging(enabled);
    await this.storeUserSettings();
  }

  /** A utility to check if only the currently selected color is shown.
   * @returns {boolean}
   * @since 0.85.37
   */
  isOnlyCurrentColorShown() {
    return this.userSettings?.onlyCurrentColorShown ?? false;
  }

  /** Sets the onlyCurrentColorShown to a value.
   * @param {boolean} value - The value
   * @since 0.85.37
   */
  async setOnlyCurrentColorShown(value) {
    this.userSettings.onlyCurrentColorShown = value;
    await this.storeUserSettings();
  }

  /** A utility to check if the theme is overridden.
   * @returns {boolean}
   * @since 0.85.40
   */
  isThemeOverridden() {
    return this.userSettings?.themeOverridden ?? false;
  }

  /** Sets the themeOverridden to a value.
   * @param {boolean} value - The value
   * @since 0.85.40
   */
  async setThemeOverridden(value) {
    this.userSettings.themeOverridden = value;
    await this.storeUserSettings();
  }

  /** A utility to return the current theme.
   * @returns {string}
   * @since 0.85.40
   */
  getCurrentTheme() {
    const temp = (this.userSettings?.currentTheme ?? Object.keys(themeList)[0]).toLowerCase();
    if (themeList[temp]) return temp;
    return Object.keys(themeList)[0];
  }

  /** Sets the current theme to a value.
   * @param {string} value - The value
   * @returns {boolean}
   * @since 0.85.40
   */
  async setCurrentTheme(value) {
    value = value.toLowerCase();
    if (!themeList[value]) return false;
    this.userSettings.currentTheme = value;
    await this.storeUserSettings();
    return true;
  }

  /** A utility to return the current layout theme.
   * @returns {string}
   * @since 0.85.47
   */
  getLayoutTheme() {
    return String(this.userSettings?.layoutTheme ?? 'classic').toLowerCase();
  }

  /** A utility to return the current layout language.
   * @returns {string}
   */
  getLayoutLanguage() {
    return String(this.userSettings?.layoutLanguage ?? 'en').toLowerCase();
  }

  /** Sets the current layout theme to a value.
   * @param {string} value - The value
   * @since 0.85.47
   */
  async setLayoutTheme(value) {
    this.userSettings.layoutTheme = String(value ?? 'classic').toLowerCase();
    await this.storeUserSettings();
  }

  /** A utility to return the user-defined custom theme palette.
   * @returns {object} The raw stored palette; callers normalize it.
   * @since 0.87.76
   */
  getCustomTheme() {
    const stored = this.userSettings?.customTheme;
    return (stored && typeof stored === 'object') ? stored : {};
  }

  /** Stores the user-defined custom theme palette.
   * @param {object} value - The palette, keyed by token name.
   * @since 0.87.76
   */
  async setCustomTheme(value) {
    this.userSettings.customTheme = (value && typeof value === 'object') ? { ...value } : {};
    await this.storeUserSettings();
  }

  /** The UI font choice from the theme editor: `{source, family, applyToSite}`.
   * The uploaded font file itself lives in its own GM key (see customTheme.js).
   * @returns {object} The raw stored value; callers normalize it.
   */
  getUiFont() {
    const stored = this.userSettings?.uiFont;
    return (stored && typeof stored === 'object') ? stored : {};
  }

  /** Stores the UI font choice.
   * @param {object} value - `{source, family, applyToSite}`
   */
  async setUiFont(value) {
    this.userSettings.uiFont = (value && typeof value === 'object') ? { ...value } : {};
    await this.storeUserSettings();
  }

  /** Whether the custom theme also repaints wplace's own UI.
   * @returns {boolean}
   * @since 0.87.76
   */
  getCustomThemeApplyToSite() {
    return this.userSettings?.customThemeApplyToSite === true;
  }

  /** Sets whether the custom theme also repaints wplace's own UI.
   * @param {boolean} value
   * @since 0.87.76
   */
  async setCustomThemeApplyToSite(value) {
    this.userSettings.customThemeApplyToSite = !!value;
    await this.storeUserSettings();
  }

  /** Sets the current layout language to a value.
   * @param {string} value - The value
   */
  async setLayoutLanguage(value) {
    this.userSettings.layoutLanguage = String(value ?? 'en').toLowerCase();
    await this.storeUserSettings();
  }

  /** A utility to check if the status textbox is hidden.
   * @returns {boolean}
   * @since 0.85.41
   */
  isStatusHidden() {
    return this.userSettings?.hideStatus ?? false;
  }

  /** Sets the hideStatus to a value.
   * @param {boolean} value - The value
   * @since 0.85.41
   */
  async setStatusHidden(value) {
    this.userSettings.hideStatus = value;
    await this.storeUserSettings();
  }

  /** A utility to check if droplets are hidden
   * @returns {boolean}
   * @since 0.90.0
   */
  isDropletsHidden() {
    return this.userSettings?.hideDroplets ?? false;
  }

  /** Sets the hideDroplets to a value.
   * @param {boolean} value - The value
   * @since 0.90.0
   */
  async setDropletsHidden(value) {
    this.userSettings.hideDroplets = value;
    await this.storeUserSettings();
  }

  /** Whether wplace's paint panel is restyled to the legacy full-width sheet with rectangular swatches.
   * @returns {boolean}
   */
  isWidePaletteEnabled() {
    return this.userSettings?.widePalette ?? true;
  }

  /** Sets the widePalette setting.
   * @param {boolean} value - The value
   */
  async setWidePaletteEnabled(value) {
    this.userSettings.widePalette = value;
    await this.storeUserSettings();
  }

  /** A utility to check whether the hidden alliance HQ markers are being hidden.
   * @returns {boolean}
   * @since 0.90.3
   */
  isAllianceHqHidden() {
    return this.userSettings?.hideAllianceHq ?? true;
  }

  /** Sets the hideAllianceHq to a value.
   * @param {boolean} value - The value
   * @since 0.90.3
   */
  async setAllianceHqHidden(value) {
    this.userSettings.hideAllianceHq = value;
    await this.storeUserSettings();
  }

  /** A utility to check if next level progress is hidden
   * @returns {boolean}
   * @since 0.90.0
   */
  isNextLevelHidden() {
    return this.userSettings?.hideNextLevel ?? false;
  }

  /** Sets the hideNextLevel to a value.
   * @param {boolean} value - The value
   * @since 0.90.0
   */
  async setNextLevelHidden(value) {
    this.userSettings.hideNextLevel = value;
    await this.storeUserSettings();
  }

  /** Returns the template display mode.
   * @returns {string}
   * @since 0.90.0
   */
  getTemplateDisplayMode() {
    // A transient override (Alt-hold peek) wins over the stored mode without persisting.
    if (this._templateDisplayOverride) return this._templateDisplayOverride;
    const raw = String(this.userSettings?.templateDisplay ?? '').toLowerCase();
    if (raw === 'cross-z') return 'cross-z-9';
    if (raw === 'dot' || raw === 'fill' || raw === 'cross' || raw === 'cross-z-9' || raw === 'cross-z-11') return raw;
    const legacy = this.userSettings?.legacyDisplay ?? this.userSettings?.isLegacyDisplay ?? false;
    return legacy ? 'dot' : 'cross';
  }

  /** Temporarily render every template in another display mode without touching the stored
   * setting. Passing `null` restores the user's own mode.
   * @param {string|null} mode - The display mode to force, or `null` to clear.
   * @returns {boolean} Whether the effective display mode changed.
   * @since 0.90.3
   */
  setTemplateDisplayOverride(mode) {
    const raw = String(mode ?? '').toLowerCase();
    const next = (raw === 'dot' || raw === 'fill' || raw === 'cross' || raw === 'cross-z-9' || raw === 'cross-z-11')
      ? raw
      : null;
    const before = this.getTemplateDisplayMode();
    this._templateDisplayOverride = next;
    return this.getTemplateDisplayMode() !== before;
  }

  /** Returns the draw size for the given template display mode.
   * @param {string} mode - The display mode
   * @returns {number}
   * @since 0.90.0
   */
  getTemplateDrawSize(mode) {
    if (mode === 'dot') return 3;
    if (mode === 'cross-z-11') return 11;
    if (mode === 'cross-z-9') return 9;
    return this.drawMult;
  }

  /** The draw size worth rendering at the current zoom: the full one while its sub-pixels are at
   * least OVERLAY_LOD_MIN_SUBPIXEL_PX device pixels on screen, otherwise 1.
   * @param {number} baseDraw
   * @param {number} devicePxPerPixel - device pixels per wplace pixel; not finite when unknown
   * @returns {number}
   */
  _getOverlayLodDrawSize(baseDraw, devicePxPerPixel) {
    if (!Number.isFinite(devicePxPerPixel) || devicePxPerPixel <= 0 || baseDraw <= 1) return baseDraw;
    return devicePxPerPixel >= baseDraw * OVERLAY_LOD_MIN_SUBPIXEL_PX ? baseDraw : 1;
  }

  /** Identifies the level of detail in effect, for render signatures and for noticing a zoom
   * that crossed a level boundary.
   * @param {number} devicePxPerPixel
   * @returns {string}
   */
  _getOverlayLodKey(devicePxPerPixel) {
    // The GPU layer handles zoom in its shader: nothing mounted depends on it.
    if (this.isGpuOverlayEnabled()) return 'gpu';
    const modeDraw = this.getTemplateDrawSize(this.getTemplateDisplayMode());
    return String(this._getOverlayLodDrawSize(modeDraw, devicePxPerPixel));
  }

  /** Zoom scale and the padded viewport in world pixels.
   * @returns {{devicePxPerPixel: number, viewport: {minX: number, maxX: number, minY: number, maxY: number}|null}}
   *   viewport is null when unknown or wrapping the antimeridian; everything then counts as near.
   */
  _getOverlayLodContext() {
    let devicePxPerPixel = NaN;
    try {
      devicePxPerPixel = Number(getPixelPerWplacePixel()) * (Number(globalThis.devicePixelRatio) || 1);
    } catch (_) {}
    let viewport = null;
    try {
      const bounds = getMapBounds?.();
      const sw = bounds?.sw;
      const ne = bounds?.ne;
      if (Array.isArray(sw) && Array.isArray(ne) && sw[1] <= ne[1]) {
        const tileSize = this.tileSize;
        const [tileSW, pixelSW] = coordsGeoCoordsToTileCoords(sw[0], sw[1], false);
        const [tileNE, pixelNE] = coordsGeoCoordsToTileCoords(ne[0], ne[1], false);
        const minX = tileSW[0] * tileSize + pixelSW[0];
        const maxY = tileSW[1] * tileSize + pixelSW[1];
        const maxX = tileNE[0] * tileSize + pixelNE[0];
        const minY = tileNE[1] * tileSize + pixelNE[1];
        if ([minX, maxX, minY, maxY].every(Number.isFinite) && maxX > minX && maxY > minY) {
          const padX = Math.max(OVERLAY_HIRES_MIN_PAD_PX, (maxX - minX) * OVERLAY_HIRES_PAD_RATIO);
          const padY = Math.max(OVERLAY_HIRES_MIN_PAD_PX, (maxY - minY) * OVERLAY_HIRES_PAD_RATIO);
          viewport = { minX: minX - padX, maxX: maxX + padX, minY: minY - padY, maxY: maxY + padY };
        }
      }
    } catch (_) {}
    return { devicePxPerPixel, viewport };
  }

  /** Largest side of one overlay canvas on this device. */
  _getOverlayMaxCanvasSide() {
    let gpuMax = 4096;
    try { gpuMax = Number(getMaxGpuTextureSize()) || 4096; } catch (_) {}
    return Math.max(256, Math.min(OVERLAY_MAX_CANVAS_PX, gpuMax));
  }

  /** Size of a chunk in template pixels, from the template's geometry.
   * @returns {{w: number, h: number}|null} null when the template's size is unknown.
   */
  _getOverlayChunkDims(template, tileKey) {
    const imageW = Number(template?.imageWidth);
    const imageH = Number(template?.imageHeight);
    if (!(imageW > 0 && imageH > 0)) return null;
    const parts = String(tileKey).split(',').map(Number);
    const { offsetX, offsetY } = this._getTileOffsetInTemplate(template, tileKey);
    const w = Math.min(this.tileSize - (parts[2] || 0), imageW - offsetX);
    const h = Math.min(this.tileSize - (parts[3] || 0), imageH - offsetY);
    return w > 0 && h > 0 ? { w, h } : null;
  }

  /** How one chunk is cut into canvases ("units") and at what draw size each is drawn.
   *
   * A unit is named like a chunk, its tile key shifted by its offset inside the chunk, so the
   * geometry, prefix pruning and culling that work on chunk keys apply to it unchanged; the
   * first unit always carries the chunk's own key.
   * @param {string} tileKey - "tileX,tileY,pixelX,pixelY"
   * @param {{w: number, h: number}} dims - chunk size in template pixels
   * @param {number} hiDraw - draw size near the viewport
   * @param {object|null} viewport - see _getOverlayLodContext; null draws every cell at hiDraw
   * @param {number} maxCanvasSide
   * @param {boolean} whole - one unit for the whole chunk at hiDraw (merged rendering)
   * @returns {{dims: object, sig: string, units: object[]}}
   */
  _getOverlayChunkLayout(tileKey, dims, hiDraw, viewport, maxCanvasSide, whole) {
    const parts = String(tileKey).split(',');
    const prefix = `${parts[0]},${parts[1]}`;
    const tileX = Number(parts[0]) || 0;
    const tileY = Number(parts[1]) || 0;
    const pixelX = Number(parts[2]) || 0;
    const pixelY = Number(parts[3]) || 0;
    const originX = tileX * this.tileSize + pixelX;
    const originY = tileY * this.tileSize + pixelY;
    const isNear = (x, y, w, h) => !viewport || (
      originX + x < viewport.maxX && originX + x + w > viewport.minX
      && originY + y < viewport.maxY && originY + y + h > viewport.minY
    );
    const rects = [];
    const wholeChunk = (draw) => rects.push({ x: 0, y: 0, w: dims.w, h: dims.h, draw });
    if (whole || hiDraw <= 1) {
      wholeChunk(hiDraw);
    } else {
      const cell = Math.max(1, Math.floor(maxCanvasSide / hiDraw));
      if (dims.w <= cell && dims.h <= cell) {
        wholeChunk(isNear(0, 0, dims.w, dims.h) ? hiDraw : 1);
      } else {
        let anyNear = false;
        for (let y = 0; y < dims.h; y += cell) {
          for (let x = 0; x < dims.w; x += cell) {
            const w = Math.min(cell, dims.w - x);
            const h = Math.min(cell, dims.h - y);
            const near = isNear(x, y, w, h);
            anyNear ||= near;
            rects.push({ x, y, w, h, draw: near ? hiDraw : 1 });
          }
        }
        // Entirely away from the viewport: one 1x canvas instead of a grid of small ones.
        if (!anyNear) {
          rects.length = 0;
          wholeChunk(1);
        }
      }
    }
    const units = rects.map((rect) => {
      const unitKey = rect.x === 0 && rect.y === 0
        ? tileKey
        : `${prefix},${String(pixelX + rect.x).padStart(3, '0')},${String(pixelY + rect.y).padStart(3, '0')}`;
      return {
        ...rect,
        unitKey,
        // Raster cache keys also carry the size: the same corner can start cells of different sizes.
        cacheTag: `${unitKey}#${rect.w}x${rect.h}`,
        resultWidth: rect.w * rect.draw,
        resultHeight: rect.h * rect.draw,
        cacheKey: null,
        pixels: null,
        reuse: false,
      };
    });
    const sig = rects.map((rect) => `${rect.x},${rect.y},${rect.w},${rect.h},${rect.draw}`).join(';');
    return { dims, sig, units };
  }

  /** Remember what a chunk is mounted as, and take down canvases of its previous layout that the
   * new one no longer uses (cells merged back into one canvas, or split differently). */
  _recordOverlayChunkMount(sortID, tileKey, sig, sourceIDs) {
    this._overlayChunkMounts ??= new Map();
    const key = `${sortID}|${tileKey}`;
    const previous = this._overlayChunkMounts.get(key);
    if (previous) {
      const next = new Set(sourceIDs);
      const stale = previous.sourceIDs.filter((sourceID) => !next.has(sourceID));
      if (stale.length) {
        removeTemplateCanvasSources(stale, 'overlay');
        stale.forEach((sourceID) => this._overlayUnitMountSpec?.delete(sourceID));
      }
    }
    this._overlayChunkMounts.set(key, { sig, sourceIDs });
  }

  /** Sets the template display mode.
   * @param {string} value - The value
   * @since 0.90.0
   */
  async setTemplateDisplayMode(value) {
    const raw = String(value ?? '').toLowerCase();
    const mode = (raw === 'dot' || raw === 'fill' || raw === 'cross' || raw === 'cross-z-9' || raw === 'cross-z-11')
      ? raw
      : 'cross';
    this.userSettings.templateDisplay = mode;
    const isDot = mode === 'dot';
    this.userSettings.legacyDisplay = isDot;
    this.userSettings.isLegacyDisplay = isDot;
    await this.storeUserSettings();
  }

  /** Returns the mask points for the current template display mode.
   * @param {string} mode - The display mode
   * @param {number} size - The mask size
   * @param {Template} template - The template instance
   * @returns {Array<Array<number>>}
   * @since 0.90.0
   */
  getTemplateMaskPoints(mode, size, template) {
    return getTemplateMaskPoints(mode, size);
  }

  /** A utility to check if it uses the dot template display (legacy).
   * @returns {boolean}
   * @since 0.85.46
   */
  isLegacyDisplay() {
    return this.getTemplateDisplayMode() === 'dot';
  }

  /** Sets the legacyDisplay to a value.
   * @param {boolean} value - The value
   * @since 0.85.46
   */
  async setLegacyDisplay(value) {
    await this.setTemplateDisplayMode(value ? 'dot' : 'cross');
  }

  /** A utility to determine whether the error map should be shown
   * @returns {boolean}
   * @since 0.85.46
   */
  isErrorMapShown() {
    return this.userSettings?.showErrorMap ?? false;
  }

  /** Sets the showErrorMap to a value.
   * @param {boolean} value - The value
   * @since 0.85.46
   */
  async setErrorMapShown(value) {
    this.userSettings.showErrorMap = value;
    setUsageLayersOpacity("overlay", value ? 0 : 1);
    await this.storeUserSettings();
  }

  /** A utility to deterine whether the error map only covers the enabled colors
   * @returns {boolean}
   * @since 0.86.14
   */
  isErrorMapOnlyEnabledColorsShown() {
    return this.userSettings?.showOnlyEnabledColorsErrorMap ?? false;
  }

  /** Sets the showOnlyEnabledColorsErrorMap to a value.
   * @param {boolean} value - The value
   * @since 0.86.14
   */
  async setErrorMapOnlyEnabledColorsShown(value) {
    this.userSettings.showOnlyEnabledColorsErrorMap = value;
    await this.storeUserSettings();
  }

  /** A utility to check if zoom buttons are shown
   * @returns {boolean}
   * @since 0.86.10
   */
  areIntegerZoomButtonsShown() {
    return this.userSettings?.showIntegerZoom ?? false;
  }

  /** How #deface (erase) pixels are shown.
   *   'off'     - nothing at all, leaving wplace's own punched-out rendering visible
   *   'color'   - their own colour, rgb(222,250,206)
   *   'crossed' - a hollow cross drawn over wplace's pixels
   * @returns {'off'|'color'|'crossed'}
   * @since 0.87.83
   */
  getDefaceDisplayMode() {
    const stored = this.userSettings?.defaceDisplayMode;
    if (stored === 'crossed' || stored === 'color' || stored === 'off') return stored;
    // Migrates the boolean this setting shipped as before the mode existed.
    return this.userSettings?.showDefaceCrossed === true ? 'crossed' : 'off';
  }

  /** Sets how #deface pixels are shown.
   * @param {'off'|'color'|'crossed'} value - The mode
   * @since 0.87.83
   */
  async setDefaceDisplayMode(value) {
    const mode = (value === 'crossed' || value === 'color') ? value : 'off';
    this.userSettings.defaceDisplayMode = mode;
    delete this.userSettings.showDefaceCrossed;
    await this.storeUserSettings();
    // Every #deface pixel now rasterizes differently, and the mode is not part of the overlay
    // raster cache key, so drop the cached rasters and the signatures that would skip the redraw.
    this.dropOverlayRasters();
    this._overlayRenderSignatures?.clear?.();
  }


  /** Sets the showIntegerZoom to a value.
   * @param {boolean} value - The value
   * @since 0.86.10
   */
  async setIntegerZoomButtonsShown(value) {
    this.userSettings.showIntegerZoom = value;
    await this.storeUserSettings();
  }

  /** A utility to enable / disable arrow key keybinds
   * @returns {boolean}
   * @since 0.86.12
   */
  areKeybindsEnabled() {
    return this.userSettings?.enableKeybinds ?? false;
  }

  /** Sets the enableKeybinds to a value.
   * @param {boolean} value - The value
   * @since 0.86.12
   */
  async setKeybindsEnabled(value) {
    this.userSettings.enableKeybinds = value;
    await this.storeUserSettings();
  }

  /** A utility to enable / disable the jump-to-next-template-pixel shortcut.
   * @returns {boolean}
   * @since 0.90.0
   */
  isBackgroundModeEnabled() {
    return this.userSettings?.backgroundMode ?? false;
  }

  async setBackgroundModeEnabled(value) {
    this.userSettings.backgroundMode = Boolean(value);
    await this.storeUserSettings();
  }

  /** Records the tile PNG the page just received, for the overlay's live-canvas comparison.
   * @param {string} tileKey - Padded "tileX,tileY".
   * @param {Blob} blob - The tile PNG.
   * @param {string|null} lastModified - The response's Last-Modified, used as the decode cache tag.
   * @since 0.87.83
   */
  setLatestTileBlob(tileKey, blob, lastModified = null) {
    if (!tileKey || !blob) return;
    const previous = this._latestTileBlobs.get(tileKey);
    // The page re-requests tiles constantly (every zoom step, every pan back), and almost all of
    // those are the same tile again. Treating each as new threw away the decoded pixels and fired
    // a full erase-pixel redraw for nothing. Same Last-Modified and size = same tile.
    if (previous && lastModified && previous.lastModified === lastModified && previous.blob?.size === blob.size) {
      previous.time = Date.now();
      this._latestTileBlobs.delete(tileKey);
      this._latestTileBlobs.set(tileKey, previous);
      return;
    }
    this._tileBlobEpoch++;
    this._liveTileVersions.set(tileKey, (this._liveTileVersions.get(tileKey) ?? 0) + 1);
    if (previous) this._latestTileBlobs.delete(tileKey);
    this._latestTileBlobs.set(tileKey, { blob, lastModified, time: Date.now() });
    // Decoded entries are alpha only (1 MB a tile, not 4), so more tiles fit: a template larger
    // than the old 24 kept evicting its own tiles and re-decoding them every pass.
    while (this._latestTileBlobs.size > 64) {
      this._latestTileBlobs.delete(this._latestTileBlobs.keys().next().value);
    }
    this._requestDefaceOverlayRefresh(tileKey);
  }

  /** Redraws the erase markers on a tile whose canvas just changed.
   *
   * Nothing else asks for this. The overlay is rebuilt on map movement, template toggles and
   * palette changes, and erasing a pixel is none of those -- which is why the markers only
   * corrected themselves after toggling the template off and on. Scoped to the one tile, and to
   * templates actually holding erase pixels there, so it costs nothing for everyone else.
   * @param {string} tileKey - Padded "tileX,tileY".
   * @since 0.87.96
   */
  _requestDefaceOverlayRefresh(tileKey) {
    if (this.getDefaceDisplayMode() === 'off') return;
    const prefix = `${tileKey},`;
    const affected = (this.templatesArray ?? []).some((template) => {
      if (!(template?.enabled ?? true)) return false;
      const flags = template._chunkDefaceFlags;
      if (!flags) return false;
      for (const [chunkKey, holdsDeface] of flags) {
        if (holdsDeface && chunkKey.startsWith(prefix)) return true;
      }
      return false;
    });
    if (!affected) return;

    // Tiles arrive in bursts while panning, so coalesce into one redraw.
    this._pendingDefaceRefreshTiles ??= new Set();
    this._pendingDefaceRefreshTiles.add(tileKey);
    if (this._defaceRefreshTimer) return;
    this._defaceRefreshTimer = setTimeout(() => {
      this._defaceRefreshTimer = null;
      const tilePrefixes = this._pendingDefaceRefreshTiles;
      this._pendingDefaceRefreshTiles = new Set();
      if (!tilePrefixes.size) return;
      // A template mounted as one merged canvas can only be redrawn whole: a render scoped to the
      // changed tile mounts just that tile and prunes the merged canvas, blanking the rest of it.
      for (const template of this.templatesArray ?? []) {
        if (!(template?.enabled ?? true)) continue;
        if (!bmCanvas.overlay?.[`BM-overlay-full-${template.sortID}`]) continue;
        const prefixes = [...this._getTileKeysByPrefixMap(template).keys()];
        if (!prefixes.some((prefix) => tilePrefixes.has(prefix))) continue;
        for (const prefix of prefixes) tilePrefixes.add(prefix);
      }
      this.createOverlayOnMap?.(null, { tilePrefixes, immediate: true });
    }, 150);
  }

  /** @returns {{blob: Blob, lastModified: string|null}|null} The last tile PNG seen for that tile. */
  getLatestTileBlob(tileKey) {
    return this._latestTileBlobs.get(tileKey) ?? null;
  }

  /** Clears the erase pixels that are already erased out of a stored template bitmap tile.
   *
   * The bitmap render path has no sample data to filter, so the check has to happen on the pixels.
   * Returns the bitmap untouched whenever there is nothing to do -- no live tile yet, no erase
   * colour in this chunk -- so a template without erase pixels never pays for the extra pass.
   * @param {ImageBitmap} bitmap - The stored tile bitmap.
   * @param {string} tileKey - "tileX,tileY,pixelX,pixelY".
   * @param {number} shreadSize - Pixels per template pixel in the bitmap.
   * @returns {Promise<{bitmap: ImageBitmap, hasDeface: boolean}>}
   * @since 0.87.93
   */
  async _filterDefaceFromBitmap(bitmap, tileKey, shreadSize) {
    const parts = String(tileKey).split(',').map(Number);
    const livePixels = await this.getCachedTilePixels(
      `${String(parts[0]).padStart(4, '0')},${String(parts[1]).padStart(4, '0')}`
    );
    if (!(livePixels instanceof Uint8ClampedArray) || livePixels.length < 1) return { bitmap, hasDeface: false };

    const liveTileSize = Math.round(Math.sqrt(livePixels.length));
    const offsetX = parts[2] || 0;
    const offsetY = parts[3] || 0;
    const step = Math.max(1, Math.trunc(Number(shreadSize) || 1));
    let canvas = null;
    try {
      canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.imageSmoothingEnabled = false;
      context.clearRect(0, 0, bitmap.width, bitmap.height);
      context.drawImage(bitmap, 0, 0);
      const image = context.getImageData(0, 0, bitmap.width, bitmap.height);
      const data = image.data;

      let cleared = 0;
      let hasDeface = false;
      const logicalWidth = Math.max(1, Math.round(bitmap.width / step));
      const logicalHeight = Math.max(1, Math.round(bitmap.height / step));
      for (let ly = 0; ly < logicalHeight; ly++) {
        for (let lx = 0; lx < logicalWidth; lx++) {
          // The block's own colour, read where renderSampleDataToImage wrote it.
          const centre = ((ly * step + (step >> 1)) * bitmap.width + (lx * step + (step >> 1))) * 4;
          if (data[centre + 3] === 0) continue;
          if (!isDefaceRgb(data[centre], data[centre + 1], data[centre + 2])) continue;
          hasDeface = true;
          const liveX = offsetX + lx;
          const liveY = offsetY + ly;
          if (liveX < 0 || liveY < 0 || liveX >= liveTileSize || liveY >= liveTileSize) continue;
          if (livePixels[liveY * liveTileSize + liveX] >= 1) continue; // still painted
          for (let by = 0; by < step; by++) {
            const rowStart = ((ly * step + by) * bitmap.width + lx * step) * 4;
            for (let bx = 0; bx < step; bx++) data[rowStart + bx * 4 + 3] = 0;
          }
          cleared++;
        }
      }
      if (cleared === 0) return { bitmap, hasDeface };
      context.putImageData(image, 0, 0);
      const filtered = await createImageBitmap(canvas);
      bitmap.close?.();
      return { bitmap: filtered, hasDeface };
    } catch (exception) {
      consoleWarn('[deface] Could not filter the bitmap tile; drawing it unchanged.', exception);
      return { bitmap, hasDeface: false };
    } finally {
      if (canvas) cleanUpCanvas(canvas);
      canvas = null;
    }
  }

  /** Live canvas pixels for a tile, decoded from the copy the page already loaded.
   *
   * Deliberately never fetches: asking for the tile ourselves goes through wplace's service
   * worker, which owns that URL and composes the pixels being painted, and the extra traffic was
   * stalling tile loading during painting. No copy yet simply means no filtering this pass.
   * @param {string} tileKey - Padded "tileX,tileY".
   * @returns {Promise<Uint8ClampedArray|null>}
   * @since 0.87.89
   */
  async getCachedTilePixels(tileKey) {
    const latest = this._latestTileBlobs.get(tileKey);
    if (!latest?.blob) return null;
    if (latest.pixels) return latest.pixels;
    if (latest.decoding) return latest.decoding;

    const size = this.tileSize;
    latest.decoding = (async () => {
      let canvas = null;
      try {
        const bitmap = await createBitmapPreservingPixels(latest.blob);
        canvas = new OffscreenCanvas(size, size);
        const context = canvas.getContext('2d', { willReadFrequently: true });
        context.imageSmoothingEnabled = false;
        context.clearRect(0, 0, size, size);
        context.drawImage(bitmap, 0, 0, size, size);
        bitmap.close();
        const rgba = context.getImageData(0, 0, size, size).data;
        // Only alpha is ever read (painted or not), so keep a quarter of the memory.
        const pixels = new Uint8ClampedArray(size * size);
        for (let index = 0, offset = 3; index < pixels.length; index++, offset += 4) pixels[index] = rgba[offset];
        if (this._latestTileBlobs.get(tileKey) === latest) latest.pixels = pixels;
        return pixels;
      } catch (exception) {
        consoleWarn('[deface] Could not decode the cached tile.', exception);
        return null;
      } finally {
        latest.decoding = null;
        if (canvas) cleanUpCanvas(canvas);
        canvas = null;
      }
    })();
    return latest.decoding;
  }

  /** Raster-cache key for an erase-pixel chunk: the normal key plus everything the live filter and
   * the erase marking depend on, including the version of the live tile it was filtered against.
   * @returns {string}
   */
  _getDefaceRasterCacheKey(template, tileKey, drawSize, displayMode, displayedColorsHash) {
    const parts = String(tileKey).split(',');
    const liveKey = `${String(parts[0]).padStart(4, '0')},${String(parts[1]).padStart(4, '0')}`;
    return [
      this.getOverlayRasterCacheKey(tileKey, template.sortID, drawSize, displayMode, displayedColorsHash),
      'deface',
      this.getDefaceDisplayMode(),
      template.enforceTransparentAsDeface === true ? 1 : 0,
      this.getTransparentEraseColor(),
      this._liveTileVersions.get(liveKey) ?? 0,
    ].join('||');
  }

  setLivePixelsFetcher(fn) {
    this._livePixelsFetcher = typeof fn === 'function' ? fn : null;
    this._liveFetchCache.clear();
  }

  /** Downloads a live tile for background mode, at most once per tile per LIVE_FETCH_TTL.
   *
   * The overlay pass asks once per template chunk, all chunks in parallel, and every tile refresh
   * that touches erase pixels schedules another pass. Uncached, a template spanning a few tiles
   * fired dozens of identical tile requests per pass while painting, and the tile server answered
   * with 429s. A failed download is dropped right away so the next pass can retry.
   * @param {string} tileKey - Padded "tileX,tileY".
   * @returns {Promise<Uint8ClampedArray|null>}
   */
  _fetchLivePixelsShared(tileKey, tileX, tileY) {
    const LIVE_FETCH_TTL = 15000;
    const now = Date.now();
    const cached = this._liveFetchCache.get(tileKey);
    if (cached && now - cached.time < LIVE_FETCH_TTL) return cached.promise;
    const promise = Promise.resolve()
      .then(() => this._livePixelsFetcher(tileX, tileY))
      .catch(() => null)
      .then((pixels) => {
        if (!(pixels instanceof Uint8ClampedArray) && this._liveFetchCache.get(tileKey)?.promise === promise) {
          this._liveFetchCache.delete(tileKey);
        }
        if (!(pixels instanceof Uint8ClampedArray)) return null;
        // Same shape as getCachedTilePixels: one alpha byte per pixel.
        const alpha = new Uint8ClampedArray(pixels.length >> 2);
        for (let index = 0, offset = 3; index < alpha.length; index++, offset += 4) alpha[index] = pixels[offset];
        return alpha;
      });
    this._liveFetchCache.delete(tileKey);
    this._liveFetchCache.set(tileKey, { promise, time: now });
    while (this._liveFetchCache.size > 64) {
      this._liveFetchCache.delete(this._liveFetchCache.keys().next().value);
    }
    return promise;
  }

  isNextTemplatePixelShortcutEnabled() {
    return this.userSettings?.enableNextTemplatePixelShortcut ?? true;
  }

  /** Sets the jump-to-next-template-pixel shortcut enabled state.
   * @param {boolean} value - The value
   * @since 0.90.0
   */
  async setNextTemplatePixelShortcutEnabled(value) {
    this.userSettings.enableNextTemplatePixelShortcut = Boolean(value);
    await this.storeUserSettings();
  }

  /** A utility to check if chat is disabled.
   * @returns {boolean}
   * @since 0.88.1
   */
  isChatDisabled() {
    return this.userSettings?.chatDisabled ?? false;
  }

  /** Sets the chatDisabled flag.
   * @param {boolean} value - The value
   * @since 0.88.1
   */
  async setChatDisabled(value) {
    this.userSettings.chatDisabled = value;
    await this.storeUserSettings();
  }

  /** A utility to check if map comments are disabled.
   * @returns {boolean}
   * @since 0.90.0
   */
  isMapCommentsDisabled() {
    return this.userSettings?.mapCommentsDisabled ?? false;
  }

  /** A utility to check if map comments are enabled.
   * @returns {boolean}
   * @since 0.90.0
   */
  isMapCommentsEnabled() {
    return !this.isMapCommentsDisabled();
  }

  /** Sets the map comments disabled flag.
   * @param {boolean} value - The value
   * @since 0.90.0
   */
  async setMapCommentsDisabled(value) {
    this.userSettings.mapCommentsDisabled = Boolean(value);
    await this.storeUserSettings();
  }

  /** Sets the map comments enabled flag.
   * @param {boolean} value - The value
   * @since 0.90.0
   */
  async setMapCommentsEnabled(value) {
    this.userSettings.mapCommentsDisabled = !Boolean(value);
    await this.storeUserSettings();
  }

  /** A utility to check if safe mode is enabled.
   * @returns {boolean}
   * @since 0.90.0
   */
  isSafeModeEnabled() {
    return this.userSettings?.safeMode === true;
  }

  /** Sets the safe mode flag.
   * @param {boolean} value - The value
   * @since 0.90.0
   */
  async setSafeModeEnabled(value) {
    this.userSettings.safeMode = Boolean(value);
    await this.storeUserSettings();
  }

  /** Whether the Ruspixel flag background is enabled for pixel info.
   * @returns {boolean}
   * @since 0.87.6
   */
  isRuspixelFlagEnabled() {
    return this.userSettings?.ruspixelFlagEnabled ?? true;
  }

  /** Sets the ruspixelFlagEnabled flag.
   * @param {boolean} value - The value
   * @since 0.87.6
   */
  async setRuspixelFlagEnabled(value) {
    this.userSettings.ruspixelFlagEnabled = value;
    await this.storeUserSettings();
  }

  /** Whether auto-sync for remote templates is enabled.
   * @returns {boolean}
   * @since 0.87.6
   */
  isTemplateAutoSyncEnabled() {
    // On unless the user switched it off themselves. `autoSyncTemplates: false` alone is not
    // enough: it was the stored default for everyone before, whether they touched it or not.
    if (this.userSettings?.autoSyncTemplatesUserSet !== true) return true;
    return this.userSettings?.autoSyncTemplates ?? true;
  }

  /** Sets auto-sync for remote templates.
   * @param {boolean} value - The value
   * @since 0.87.6
   */
  async setTemplateAutoSyncEnabled(value) {
    this.userSettings.autoSyncTemplates = value === true;
    this.userSettings.autoSyncTemplatesUserSet = true;
    await this.storeUserSettings();
  }

  isArchiveBackgroundEnabled() {
    return this.userSettings?.archiveBackgroundEnabled ?? false;
  }

  async setArchiveBackgroundEnabled(value) {
    this.userSettings.archiveBackgroundEnabled = Boolean(value);
    await this.storeUserSettings();
  }

  /** Returns configured remote template streams.
   * @returns {string[]}
   */
  getTemplateSyncStreams() {
    return normalizeTemplateSyncStreamsValue(this.userSettings?.templateSyncStreams);
  }

  /** Sets remote template streams.
   * @param {string[]|string} value
   */
  async setTemplateSyncStreams(value) {
    const nextStreams = normalizeTemplateSyncStreamsValue(value);
    this.userSettings.templateSyncStreams = nextStreams;
    await this.storeUserSettings();
    return await this.pruneRemoteTemplatesByStreams(nextStreams);
  }

  /** Removes remote templates that belong to streams outside the allowed set.
   * @param {string[]|string} allowedStreams
   * @returns {Promise<number>}
   */
  async pruneRemoteTemplatesByStreams(allowedStreams) {
    const allowed = new Set(normalizeTemplateSyncStreamsValue(allowedStreams));
    // "all" subscribes to every stream: templates keep their own stream name, never "all".
    const allowsEverything = allowed.has('all');
    const remoteTemplatesToRemove = (this.templatesArray ?? []).filter((template) => {
      if (!template) return false;
      if (allowsEverything) return false;
      const store = this.templatesJSON?.templates?.[template.storageKey] ?? {};
      const isRemote = template.isRemote === true || store.remote === true;
      if (!isRemote) return false;
      // Manually added templates are kept even when their stream is disabled — the user asked for
      // them by name, they were never pulled in by the stream listing.
      if (template.remoteManual === true || store.remoteManual === true) return false;
      const stream = normalizeTemplateSyncStreamValue(template.remoteStream ?? store.remoteStream);
      return !allowed.has(stream);
    });
    if (remoteTemplatesToRemove.length === 0) {
      this.requestListRebuild();
      return 0;
    }

    for (const template of remoteTemplatesToRemove) {
      const removeIndex = this.templatesArray.indexOf(template);
      if (removeIndex >= 0) {
        this.templatesArray.splice(removeIndex, 1);
      }
      if (template?.storageKey && this.templatesJSON?.templates?.[template.storageKey]) {
        delete this.templatesJSON.templates[template.storageKey];
      }
      this.clearTileProgress(template);
      removeLayer(null, template.sortID);
    }

    await this.storeTemplates();
    this.requestListRebuild();
    this.overlay.handleDisplayStatus(
      `Removed ${remoteTemplatesToRemove.length} remote template${remoteTemplatesToRemove.length === 1 ? '' : 's'} from disabled stream${remoteTemplatesToRemove.length === 1 ? '' : 's'}.`
    );
    return remoteTemplatesToRemove.length;
  }

  /** Sets the `extraColorsBitmap` to an updated mask, refresh the color filter if changed.
   * @param {number} value - The value to set the mask to
   * @since 0.85.17
   */
  updateExtraColorsBitmap(value) {
    if (this.extraColorsBitmap === value) return;
    // the extra colors bitmap has changed
    this.extraColorsBitmap = value;
    window.buildColorFilterList();
    this.createOverlayOnMap();
  }

  /** A utility to check if a color is unlocked.
   * @param {number} color - The id of the color
   * @returns {boolean}
   * @since 0.85.17
   */
  isColorUnlocked(color) {
    if (this.extraColorsBitmap === -1) return true; // all colors unlocked
    if (color < 32) return true;
    const mask = 1 << (color - 32);
    return (this.extraColorsBitmap & mask) !== 0;
  }

  /** A utility to check if a color is unlocked.
   * @param {number} color - The id of the color
   * @returns {boolean}
   * @since 0.86.4
   */
  isColorCompleted(color) {
    if (color < 32) {
      const mask = 1 << color;
      return (this.completedColorsBitmapLo & mask) !== 0;
    } else {
      const mask = 1 << (color - 32);
      return (this.completedColorsBitmapHi & mask) !== 0;
    }
  }

  /** A utility clear all the tiles related to a template
   * @param {Template} template
   * @since 0.85.19
   */
  // Apply a tile's palette/template counts to running totals. sign = +1 to add, -1 to subtract.
  // Set a tile's progress and keep running totals in sync.
  _setTileProgress(key, stats) {
    this._progress.set(key, stats);
  }

  // Delete a tile's progress and keep running totals in sync.
  _deleteTileProgress(key) {
    this._progress.delete(key);
  }

  /** Recounts the tiles clearTileProgress emptied, from the page's last copy of each (tiles not
   * kept there are counted when the page loads them). Coalesced: enabling a set of templates
   * clears the same tiles many times over. */
  _scheduleTileRecount(delayMs = 200) {
    if (this._tileRecountTimer || !this._tileRecountPending.size) return;
    this._tileRecountTimer = setTimeout(async () => {
      this._tileRecountTimer = null;
      if (this._tileRecountRunning) { this._scheduleTileRecount(delayMs); return; }
      const prefixes = [...this._tileRecountPending];
      this._tileRecountPending.clear();
      this._tileRecountRunning = true;
      try {
        for (const prefix of prefixes) {
          const latest = this._latestTileBlobs.get(prefix);
          if (!latest?.blob) continue;
          const [x, y] = prefix.split(',').map(Number);
          if (!Number.isInteger(x) || !Number.isInteger(y)) continue;
          try {
            await this.countTemplateStatus(latest.blob, [x, y]);
          } catch (error) {
            consoleWarn('Tile progress recount failed:', prefix, error);
          }
        }
      } finally {
        this._tileRecountRunning = false;
        if (this._tileRecountPending.size) this._scheduleTileRecount(delayMs);
      }
    }, delayMs);
  }

  clearTileProgress(template) {
    // A tile's progress holds every template on it, so deleting it also dropped the other
    // templates' pixels there. Nothing re-counted them until the page fetched the tile again,
    // which MapLibre does not do for tiles it already has: the jump to the next pixel then found nothing to
    // paint on a template sharing tiles with one that was just added, synced, deleted, moved or
    // toggled. Recount those tiles from the page's last copy instead.
    const prefixes = new Set(template?.tilePrefixes ?? []);
    for (const key of template?.getChunkKeys?.() ?? []) prefixes.add(key.split(',').slice(0, 2).join(','));
    prefixes.forEach(prefix => {
      this._deleteTileProgress(prefix);
      this._tileProgressEpochs.set(prefix, (this._tileProgressEpochs.get(prefix) ?? 0) + 1);
      this._tileRecountPending.add(prefix);
    });
    this._scheduleTileRecount();
    // should not be needed if color filter list (that calls getOverallPerColorProgress) is called after this. But just in case
    this.completedColorsBitmapLo = 0;
    this.completedColorsBitmapHi = 0;
  }
}
