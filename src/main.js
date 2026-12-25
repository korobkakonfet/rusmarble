/** @file The main file. Everything in the userscript is executed from here.
 * @since 0.0.0
 */
import "./polyfill.js";
import { installGmStorageInstrumentation, getGmStorageLog } from './gmStorageInstrument.js';
installGmStorageInstrumentation();
import { profiler, initProfiler } from './profiler.js';
import Overlay from './Overlay.js';
// import Observers from './observers.js';
import ApiManager, { prewarmPixelEffects } from './apiManager.js';
import TemplateManager from './templateManager.js';
import { normalizeTemplatePaletteConversionOptions, templatePaletteConversionDefaults } from './Template.js';
import { templateWorkerManager } from './templateWorkerManager.js';
import { buildUserSettingsSection } from './userSettings.js';
import { arrangeSettings } from './settingsGroups.js';
import { createTemplateSync, normalizeRemoteOrder } from './templateSync.js';
import { createMapCommentManager } from './mapComments.js';
import { createHqTemplateManager } from './hqTemplate.js';
import { createTemplateCreationUi } from './templateCreationUi.js';
import { createArchiveTemplateUi } from './archiveTemplateUi.js';
import { createArchiveMode } from './archiveMode.js';
import { createBotAccount } from './botAccount.js';
import { createStreamsUi } from './streamsUi.js';
import { RUSPIX_ICON } from './ruspixIcon.js';
import { CUSTOM_LAYOUT_THEME, CUSTOM_THEME_DRAG_BG_VAR, CUSTOM_THEME_TOKENS, normalizeCustomThemeColor, buildCustomThemeCssVars, buildCustomThemeSiteVars, customThemeColorToCss, getDefaultCustomTheme, normalizeUiFont, buildUiFontFamily, buildUiFontFaceCss, UI_FONT_FILE_STORAGE_KEY, UI_FONT_FILE_FAMILY, UI_FONT_BALANCED_FAMILY, measureBalancedFontMetrics, buildBalancedFontFaceCss } from './customTheme.js';
import { createCustomThemeUi } from './customThemeUi.js';
import { createPixelEffectsStore } from './pixelEffects.js';
import { pickReaction } from './mascotReactions.js';
import { createPixelEffectsUi } from './pixelEffectsUi.js';
import { initOverlayDodge } from './overlayDodge.js';
import { initStoreFlagOrder } from './storeFlagOrder.js';
import { initOwnedFlagGlow } from './ownedFlagGlow.js';
import { applyFlagSwap } from './flagSwap.js';
// Extension points. No-ops in this build; see src/extensionPoints.js.
import * as ext from './extensionPoints.js';

/** The curated slice of main.js that extension points are allowed to reach.
 *
 * Hooks receive this instead of importing from main.js (which is the bundle entry point and
 * exports nothing). Keeping it to one explicit object means an extension depends on a named,
 * reviewable surface: renaming something here is a visible break rather than a silent one.
 *
 * Getters, not values — several of these are module-level `const`s initialized far below, and
 * every read happens at runtime from inside a hook, well after initialization.
 */
const hostContext = {
  get t() { return t; },
  get templateManager() { return templateManager; },
  get templateSync() { return templateSync; },
  get apiManager() { return apiManager; },
  get overlayMain() { return overlayMain; },
  get NEXT_TEMPLATE_PIXEL_ZOOM_LEVEL() { return NEXT_TEMPLATE_PIXEL_ZOOM_LEVEL; },
  applyIntegerZoomLevel: (...args) => applyIntegerZoomLevel(...args),
  normalizeTilePixelCoords: (...args) => normalizeTilePixelCoords(...args),
  normalizeTemplateRemoteStream: (...args) => normalizeTemplateRemoteStream(...args),
  getNormalizedElementText: (...args) => getNormalizedElementText(...args),
  getPaintPaletteRoot: (...args) => getPaintPaletteRoot(...args),
  measurePaintableBand: (...args) => measurePaintableBand(...args),
  isExtendedPaintPaletteOpen: (...args) => isExtendedPaintPaletteOpen(...args),
  getPaintPaletteExpandButton: (...args) => getPaintPaletteExpandButton(...args),
  isElementActuallyVisible: (...args) => isElementActuallyVisible(...args),
  observeBlack: (...args) => observeBlack(...args),
  isMapMoving: (...args) => isMapMoving(...args),
  isBootTemplatesLoaded: () => bootTemplatesLoaded,
  teleportToTileCoords: (...args) => teleportToTileCoords(...args),
  consoleWarn: (...args) => consoleWarn(...args),
  setOverlayMinimized: (...args) => setOverlayMinimized(...args),
  /** Set from buildOverlayMain, which owns this one. */
  findTemplatesByNames: null,
  /** Set from buildOverlayMain: (templates, enabled) -> {matched, changed}; skips templates
   * already in that state, so their tileProgress survives. */
  setTemplatesEnabledState: null,
  /** Set from buildOverlayMain: () -> {reenabledColors, currentColorOnlyCleared}. */
  enableAllTemplateColors: null,
};
import { layoutLanguageOptions, normalizeLayoutLanguage, translateLayout, getLayoutThemeLabel as getLocalizedLayoutThemeLabel, getTemplateDisplayLabel as getLocalizedTemplateDisplayLabel, getTemplateCreateModeLabel, getChatBanTypeLabel, getColorSortLabel } from './layoutI18n.js';
import { encodeChunkSampleBytes, TEMPLATE_DEFACE_RGB } from './templateChunkUtils.js';
import { installPendingPaintCheck } from './pendingPaintCheck.js';
import { consoleLog, consoleWarn, consoleError, isDebugLoggingEnabled, consoleHelpersEnabled, selectAllCoordinateInputs, rgbToMeta, colorpalette, getOverlayCoords, sortByOptions, getCurrentColor, cleanUpCanvas, calculateTopLeftAndSize, testCanvasSize, downloadTile, createBitmapPreservingPixels, initMobileLayout, isMobileLayout, makePanelDraggable, registerFloatingPanel, findPaintPanelHeading, insertIntoPaintPanelToolbar, applyWidePalette, setPageFlag, getPageFlag } from './utils.js';
import { readPngSize } from './pngRows.js';
import { getCenterGeoCoords, getPixelPerWplacePixel, isMapMoving, getMapBounds, forceRefreshTiles, removeLayer, themeList, setTheme, isMapTilerLoaded, teleportToTileCoords, teleportToGeoCoords, coordsTileCoordsToGeoCoords, coordsGeoCoordsToTileCoords, doAfterMapFound, panMap, setZoom, getZoom, getCurrentTileSize, getMountedTemplateCanvasSourceIDs, setForcedTileRefreshSuppressed, applyArchiveBgLayerToMap, getArchiveBgDiag, loadArchiveTile, setTemplateSortIDLayersOpacity, registerBmCanvasRestoreOnStyleChange, projectGeoToScreen, unprojectScreenToGeo, getMapCanvasElement, findMapHandleButton, syncSiteSkin, jumpCameraTo} from './utilsMaptiler.js';
import { buildFontFaceCss, BUNDLED_FONTS } from './fonts.js';
import { uiIcon } from './uiIcons.js';
import { syncThemePicker } from './themePicker.js';
import { syncFontPicker } from './fontPicker.js';
import { mountStatusBoard, playReaction, runTask, setStatusLanguage } from './statusBoard.js';
// import { getCenterGeoCoords, addTemplate } from './utilsMaptiler.js';

const name = GM_info.script.name.toString(); // Name of userscript
const version = GM_info.script.version.toString(); // Version of userscript
// Taken at document-start, before wplace's scripts run, so the bridge channel keeps
// working even if the page later wraps them.
const nativeDispatchEvent = EventTarget.prototype.dispatchEvent;
const NativeCustomEvent = CustomEvent;
const consoleStyle = 'color: cornflowerblue;'; // The styling for the console logs
const CSS_BM_File = typeof __CSS_BM_FILE__ !== 'undefined' && __CSS_BM_FILE__
  ? __CSS_BM_FILE__
  : "http://localhost:8000/dist/RusMarble.user.css";
const TEMPLATE_SYNC_BASE_URL = typeof __TEMPLATE_SYNC_BASE_URL__ !== 'undefined' && __TEMPLATE_SYNC_BASE_URL__
  ? __TEMPLATE_SYNC_BASE_URL__
  : "http://localhost:8003";
const CHAT_WS_URL = typeof __CHAT_WS_URL__ !== 'undefined' && __CHAT_WS_URL__
  ? __CHAT_WS_URL__
  : `${TEMPLATE_SYNC_BASE_URL.replace(/^http(s?):\/\//, (_, secure) => (secure ? 'wss://' : 'ws://'))}/ws/chat`;
const TEMPLATE_UPDATE_POLL_MS = 30000;
const REMOTE_FLAGS_REFRESH_MS = 60000;
const NOTIFICATION_POLL_MS = 3000;
const NOTIFICATION_ROTATE_MS = 10000;
const CHAT_MAX_USER_LEN = 15;
const CHAT_MAX_TEXT_LEN = 300;
const REPORT_REQUEST_EVENT_TYPE = 'bm-report-request';
const SAFE_MODE_MESSAGE_TYPE = 'bm-safe-mode';
const INJECTED_SAFE_MODE_STORAGE_KEY = 'bmSafeModeEnabled';
const REPORT_CLICK_FALLBACK_MS = 5000;
const REPORT_POST_SEND_HIDE_MS = 1000;
const MAP_WORLD_WIDTH_PX = 2048 * 1000;
const MAP_WORLD_HEIGHT_PX = 2048 * 1000;
const NEXT_TEMPLATE_PIXEL_ZOOM_LEVEL = 10;
const TEMPLATE_FOCUS_VIEWPORT_RATIO = 0.72;
const TEMPLATE_FOCUS_SCALE_PADDING = 1.5;
const TEMPLATE_FOCUS_SCALE_MIN = 0.0001;
const TEMPLATE_FOCUS_ZOOM_MIN = 0;
const TEMPLATE_FOCUS_ZOOM_MAX = 22;
let chatSocket = null;
let chatInitialized = false;
let mapCommentManager = null;
let hqTemplateManager = null;
let templateManagerRef = null;
/** Gap kept between the overlay and the paint panel when the palette pushes it aside. */
const OVERLAY_PALETTE_SHIFT_GAP = 8;

/** Moves #bm-overlay up clear of wplace's paint panel while the palette is expanded, and puts it
 * back when the palette collapses.
 *
 * The position is written as inline `!important`. The mobile bottom-sheet rules in overlay.css
 * (`@media (max-width: 640px), (pointer: coarse)`) set top/bottom with `!important` in order to
 * beat the drag handler's inline styles, so an ordinary inline style here is silently outranked —
 * the element keeps its declared position no matter what is assigned to it. Inline `!important`
 * is what outranks a stylesheet `!important`.
 * @since 0.87.79
 */
/** Largest share of the viewport height a candidate may cover and still be treated as the
 * palette sheet rather than one of wplace's full-screen positioning wrappers. */
const PALETTE_PANEL_MAX_VIEWPORT_RATIO = 0.9;

/** Resolves the paint palette's own bottom sheet, starting from one of its colour swatches.
 *
 * This used to be `swatch.closest('.absolute')`. wplace's palette markup changed and the nearest
 * absolutely-positioned ancestor is now a full-screen wrapper, so its `top` sat at the top of the
 * viewport and the overlay (in particular the minimized puck) was lifted the whole screen height
 * instead of just clear of the palette.
 *
 * Walk up instead and keep the innermost ancestor that actually behaves like the sheet: it is
 * anchored to the bottom of the viewport and does not cover most of it. `.rounded-t-box` — the
 * class wplace puts on the sheet itself — wins outright when it satisfies those checks.
 * @param {Element|null} anchor A palette colour swatch.
 * @returns {HTMLElement|null} The palette sheet, or null when it cannot be resolved.
 */
function getPaletteShiftPanel(anchor) {
  if (!(anchor instanceof Element)) return null;
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
  if (!viewportHeight) return null;

  let fallback = null;
  let node = anchor.parentElement;
  for (let depth = 0; depth < 12 && node instanceof HTMLElement; depth++, node = node.parentElement) {
    const rect = node.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    // Oct 2026 UI: the paint panel is a floating card that need not sit flush with the bottom.
    if (node.classList.contains('game-paint-panel')) return node;
    // Bottom-anchored: the sheet sits flush with the bottom edge of the viewport.
    if (rect.bottom < viewportHeight - 4) continue;
    if (rect.height > viewportHeight * PALETTE_PANEL_MAX_VIEWPORT_RATIO) continue;
    if (node.classList.contains('rounded-t-box')) return node;
    if (!fallback) fallback = node;
  }
  return fallback;
}

function updateOverlayPaletteShift(paletteAnchor, diagnostics = null) {
  const report = (reason, extra = {}) => {
    if (diagnostics) Object.assign(diagnostics, { reason, ...extra });
  };
  const overlay = document.getElementById('bm-overlay');
  if (!overlay) { report('overlay-not-found'); return; }

  const clear = () => {
    if (overlay.dataset.bmShiftPrevBottom === undefined) return;
    // removeProperty first: these were written with !important, which assigning cannot undo.
    overlay.style.removeProperty('bottom');
    overlay.style.removeProperty('max-height');
    overlay.style.bottom = overlay.dataset.bmShiftPrevBottom;
    overlay.style.maxHeight = overlay.dataset.bmShiftPrevMaxHeight ?? '';
    delete overlay.dataset.bmShiftPrevBottom;
    delete overlay.dataset.bmShiftPrevMaxHeight;
  };

  // The palette lives inside wplace's rounded bottom sheet; walk up from a swatch to find it.
  const panel = getPaletteShiftPanel(paletteAnchor);
  if (!panel) { clear(); report('no-palette-panel'); return; }

  // Measure from the unshifted position so repeated runs cannot compound the offset. The overlay
  // has `transition: all`, and measuring flushes styles, so a plain clear-then-measure starts an
  // animation back to the unshifted spot on every run — the widget visibly jumped whenever this
  // re-ran with an unchanged result. Measure with transitions off, then put the current shift back
  // before re-enabling them, so only a real change in the target position animates.
  const wasShifted = overlay.dataset.bmShiftPrevBottom !== undefined;
  const currentBottom = overlay.style.getPropertyValue('bottom');
  const currentMaxHeight = overlay.style.getPropertyValue('max-height');
  const transition = overlay.style.transition;
  overlay.style.transition = 'none';
  clear();
  const overlayRect = overlay.getBoundingClientRect();
  const panelRect = panel.getBoundingClientRect();
  if (wasShifted) {
    overlay.dataset.bmShiftPrevBottom = overlay.style.bottom ?? '';
    overlay.dataset.bmShiftPrevMaxHeight = overlay.style.maxHeight ?? '';
    overlay.style.setProperty('bottom', currentBottom, 'important');
    overlay.style.setProperty('max-height', currentMaxHeight, 'important');
  }
  overlay.getBoundingClientRect(); // Flush with transitions still off
  overlay.style.transition = transition;
  if (!overlayRect.width || !panelRect.width) { clear(); report('zero-size', { overlayRect, panelRect }); return; }

  const overlaps = overlayRect.left < panelRect.right && overlayRect.right > panelRect.left
    && overlayRect.top < panelRect.bottom && overlayRect.bottom > panelRect.top;
  if (!overlaps) { clear(); report('no-overlap', { overlayRect, panelRect }); return; }

  // On desktop the overlay hangs from its top edge. Setting `bottom` as well would stretch anything
  // with an automatic height (the minimized tile became a screen-high strip), so only cap how far
  // it reaches down. The tile, or an overlay dragged down beside the panel, has nothing to give up.
  if (!isMobileLayout()) {
    const heightAbovePanel = panelRect.top - OVERLAY_PALETTE_SHIFT_GAP - overlayRect.top;
    if (overlay.classList.contains('bm-overlay-minimized') || heightAbovePanel < OVERLAY_MIN_HEIGHT) {
      clear();
      report('no-room', { overlayRect, panelRect });
      return;
    }
    if (overlay.dataset.bmShiftPrevBottom === undefined) {
      overlay.dataset.bmShiftPrevBottom = overlay.style.bottom ?? '';
      overlay.dataset.bmShiftPrevMaxHeight = overlay.style.maxHeight ?? '';
    }
    // A shift made in the mobile layout may still be in place after a window resize.
    overlay.style.removeProperty('bottom');
    overlay.style.bottom = overlay.dataset.bmShiftPrevBottom;
    overlay.style.setProperty('max-height', `${heightAbovePanel}px`, 'important');
    report('capped', { availableHeight: heightAbovePanel, overlayRect, panelRect });
    return;
  }

  // The panel is full-width, so only moving up can clear it. Clamp the lift to the room actually
  // available rather than giving up when the full clearance does not fit.
  // Anchor from the bottom rather than setting `top`. The expanded sheet is laid out as
  // `top: auto; bottom: 0; max-height: 70dvh; overflow-y: auto` (overlay.css), so its internal
  // scrolling depends on staying bottom-anchored — pinning `top` instead makes the height
  // content-driven, max-height stops applying, and the sheet can no longer be scrolled.
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
  const bottomOffset = Math.max(0, viewportHeight - panelRect.top + OVERLAY_PALETTE_SHIFT_GAP);
  const availableHeight = Math.max(0, panelRect.top - OVERLAY_PALETTE_SHIFT_GAP);
  if (availableHeight <= 0) { clear(); report('no-room', { bottomOffset, overlayRect, panelRect }); return; }

  // Already shifted: the dataset still holds the original inline values from the first shift.
  if (overlay.dataset.bmShiftPrevBottom === undefined) {
    overlay.dataset.bmShiftPrevBottom = overlay.style.bottom ?? '';
    overlay.dataset.bmShiftPrevMaxHeight = overlay.style.maxHeight ?? '';
  }
  overlay.style.setProperty('bottom', `${bottomOffset}px`, 'important');
  // Keep the sheet inside the space left above the panel, so it stays scrollable instead of
  // growing behind the palette.
  overlay.style.setProperty('max-height', `${availableHeight}px`, 'important');
  report('shifted', { bottomOffset, availableHeight, overlayRect, panelRect });
}

let observeBlackObserver = null;
/** Resize handler installed by observeBlack; kept module-level so stopObserveBlack can detach it. */
let observeBlackResizeHandler = null;
/** Watches the paint panel's own box. Expanding the palette changes the panel's height without
 * touching its children, so the childList MutationObserver in observeBlack never fires for it —
 * this is what actually detects the palette opening and closing. */
let palettePanelResizeObserver = null;
const reportCommentsState = {
  isApplied: false,
  clickActive: false,
  requestCount: 0,
  reportModalOpen: false,
  postSendHold: false,
  clickTimer: null,
  postSendTimer: null,
  reportModalObserver: null,
  chatDisplayBeforeHide: null,
};
let reportModalStateCheckQueued = false;
const distanceMeasureState = {
  active: false,
  startPoint: null,
  hoverPoint: null,
  lastOutput: '',
  map: null,
  mapContainer: null,
  mapReadyPollId: null,
  mapEventsBound: false,
  lineCanvas: null,
  lineContext: null,
};
const layoutThemeOptions = {
  "glass": "Floating Glass",
  "atlas": "Survey Map",
  "blocks": "Color Blocks",
  "console": "Console",
  "classic": "Classic",
  "white": "White",
  "pink": "Pink",
  "blue": "Blue",
  "black": "Black",
  "mint": "Mint",
  "imperial": "Russian Imperial",
  "tricolor": "Russian Tricolor",
  "halloween": "Halloween",
  "wplace": "Wplace new design",
  "custom": "Custom..."
};
const templateDisplayOptions = {
  "cross": "Cross",
  "fill": "Fill",
  "cross-z-9": "Cross (Z, 9x9)",
  "cross-z-11": "Cross (Z, 11x11)",
  "dot": "Dot (Original)"
};
let currentLayoutLanguage = 'en';
const t = (key, params = {}) => translateLayout(currentLayoutLanguage, key, params);
const getLayoutThemeLabel = (value) => getLocalizedLayoutThemeLabel(currentLayoutLanguage, value);
const getTemplateDisplayLabel = (value) => getLocalizedTemplateDisplayLabel(currentLayoutLanguage, value);
const TEMPLATE_TEXT_MAX_CHARS = 120;
const TEMPLATE_TEXT_FONT_SIZE = 8;
const TEMPLATE_TEXT_FONT_SIZE_MIN = 8;
const TEMPLATE_TEXT_FONT_SIZE_MAX = 160;
const TEMPLATE_TEXT_PADDING = 10;
const TEMPLATE_TEXT_MAX_DIMENSION = 1000;
const TEMPLATE_TEXT_HARD_EDGE_ALPHA_THRESHOLD = 128;
const TEMPLATE_TEXT_HARD_EDGE_ALPHA_THRESHOLD_SMALL = 72;
const TEMPLATE_TEXT_HARD_EDGE_ALPHA_THRESHOLD_SMALL_PIXEL = 56;
const TEMPLATE_TEXT_HARD_EDGE_SMALL_FONT_MAX = 10;
// Oversampling factor for fonts with a native pixel grid: glyphs are drawn at nativeSize * this,
// then each block collapses to its center sample so the output matches the font's grid exactly.
const TEMPLATE_TEXT_NATIVE_GRID_SUPERSAMPLE = 8;
const TEMPLATE_TEXT_SMALL_FONT_WEIGHT_MIN = 500;
const TEMPLATE_TEXT_FONT_LOAD_TIMEOUT_MS = 1200;
const TEMPLATE_TILE_SIZE = 1000;
const TEMPLATE_TEXT_WINDOW_DEFAULT_W = 440;
const TEMPLATE_TEXT_WINDOW_DEFAULT_H = 600;
const TEMPLATE_TEXT_WINDOW_MIN_W = 320;
const TEMPLATE_TEXT_WINDOW_MIN_H = 320;
const TEMPLATE_TEXT_PREVIEW_MIN_W = 240;
const TEMPLATE_TEXT_PREVIEW_MIN_H = 150;
const TEMPLATE_TEXT_PREVIEW_ZOOM_MIN = 0.0001;
const TEMPLATE_TEXT_PREVIEW_ZOOM_DEFAULT = 1;
const TEMPLATE_TEXT_PREVIEW_MAX_TILE_REQUESTS = 256;
const TEMPLATE_PREVIEW_TILE_BASE_URL = 'https://backend.wplace.live/files/s0/tiles';
const TEMPLATE_TEXT_WEB_FONT_LINK_ID = 'bm-text-template-web-fonts';
const TEMPLATE_TEXT_WEB_FONT_HREF = 'https://fonts.googleapis.com/css2?family=Press+Start+2P&family=VT323&family=Silkscreen:wght@400;700&display=swap';
const TEMPLATE_PALETTE_PREVIEW_MAX_DIMENSION = 240;
const TEMPLATE_PRE_SCAN_MAX_PIXELS = 200000;
const TEMPLATE_CREATE_MODE_IMAGE = 'image';
const TEMPLATE_CREATE_MODE_REMOTE_NAME = 'remote-name';
const TEMPLATE_CREATE_MODE_TEXT = 'text';
const TEMPLATE_CREATE_MODE_RUSSIAN_FLAG = 'russian-flag';
const TEMPLATE_CREATE_MODE_TIME_ARCHIVE = 'time-archive';
const TEMPLATE_ARCHIVE_BASE_URL = 'https://wplace.eralyon.net';
const TEMPLATE_ARCHIVE_PREVIEW_MAX_DIMENSION = 4000;
const TEMPLATE_ARCHIVE_PREVIEW_MAX_TILE_REQUESTS = 256;
const TEMPLATE_ARCHIVE_PREVIEW_DOWNLOAD_CONCURRENCY = 10;
const TEMPLATE_FLAG_WINDOW_DEFAULT_W = 620;
const TEMPLATE_FLAG_WINDOW_DEFAULT_H = 720;
const TEMPLATE_FLAG_WINDOW_MIN_W = 420;
const TEMPLATE_FLAG_WINDOW_MIN_H = 520;
const TEMPLATE_FLAG_DIMENSION_MIN = 3;
const TEMPLATE_FLAG_DIMENSION_MAX = 3000;
const TEMPLATE_FLAG_DEFAULT_W = 300;
const TEMPLATE_FLAG_DEFAULT_H = 200;
const TEMPLATE_FLAG_IGNORE_BACKGROUND_COLOR_COUNT = 4;
const TEMPLATE_FLAG_IGNORE_MAX_TILE_REQUESTS = 64;
const TEMPLATE_FLAG_IGNORE_MODE_ALL_EXCEPT_SELECTED = 'all-except-selected';
const TEMPLATE_FLAG_IGNORE_MODE_ONLY_SELECTED = 'only-selected';
const TEMPLATE_FLAG_ORIENTATION_HORIZONTAL = 'horizontal';
const TEMPLATE_FLAG_ORIENTATION_VERTICAL = 'vertical';
const TEMPLATE_FLAG_VERTICAL_ORDER_FIRST_LEFT = 'first-left';
const TEMPLATE_FLAG_VERTICAL_ORDER_FIRST_RIGHT = 'first-right';

const templateTextPaletteOptions = (() => {
  const options = [];
  const seen = new Set();
  for (const color of colorpalette) {
    const colorName = String(color?.name || '').trim();
    if (!Array.isArray(color?.rgb) || color.rgb.length < 3) continue;
    if (colorName.toLowerCase() === 'transparent') continue;
    const rgb = color.rgb.slice(0, 3).map((value) => Math.max(0, Math.min(255, Number(value) || 0)));
    const key = rgb.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    options.push({
      id: Number(color?.id),
      name: colorName || `Color ${color?.id ?? '?'}`,
      rgb,
      key,
    });
  }
  if (!options.length) {
    options.push({ id: 1, name: 'Black', rgb: [0, 0, 0], key: '0,0,0' });
  }
  return options;
})();
const templateTextPaletteMap = new Map(templateTextPaletteOptions.map((entry) => [entry.key, entry]));
const detectTemplateImageOtherColors = async (sourceFile) => {
  if (!sourceFile) {
    return {
      otherPixelCount: 0,
      otherColorCount: 0,
      skipped: false,
      pixelCount: 0,
    };
  }

  // A PNG tells its size without being decoded, which for a large one takes a lot of memory.
  const pngSize = await readPngSize(sourceFile);
  const bitmap = pngSize && pngSize.width * pngSize.height > TEMPLATE_PRE_SCAN_MAX_PIXELS
    ? null
    : await createBitmapPreservingPixels(sourceFile);
  const { width, height } = bitmap ?? pngSize;
  const pixelCount = width * height;
  if (pixelCount > TEMPLATE_PRE_SCAN_MAX_PIXELS) {
    bitmap?.close();
    return {
      otherPixelCount: 0,
      otherColorCount: 0,
      skipped: true,
      pixelCount,
    };
  }
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) {
    bitmap.close?.();
    throw new Error('Could not initialize canvas context for palette scan.');
  }
  context.imageSmoothingEnabled = false;
  context.clearRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0);
  bitmap.close?.();

  // Not bitmap.width: that is 0 once closed.
  const pixelData = context.getImageData(0, 0, width, height).data;
  canvas.width = 0;
  canvas.height = 0;
  const workerResult = await templateWorkerManager.runTask('countNonPalettePixels', {
    pixelData,
  }, { transferList: [pixelData.buffer] }).catch(() => null);
  return {
    otherPixelCount: Number(workerResult?.otherPixelCount) || 0,
    otherColorCount: Number(workerResult?.otherColorCount) || 0,
    skipped: false,
    pixelCount,
  };
};
const convertTemplateImageFileToPaletteBlob = async (sourceFile, options = {}) => {
  if (!sourceFile) {
    throw new Error('No source image provided for palette conversion.');
  }
  const normalizedOptions = normalizeTemplatePaletteConversionOptions(options || templatePaletteConversionDefaults);
  const bitmap = await createBitmapPreservingPixels(sourceFile);
  let canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) {
    bitmap.close?.();
    cleanUpCanvas(canvas);
    canvas = null;
    throw new Error('Could not initialize canvas for conversion download.');
  }
  context.imageSmoothingEnabled = false;
  context.clearRect(0, 0, bitmap.width, bitmap.height);
  context.drawImage(bitmap, 0, 0);
  bitmap.close?.();

  const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
  const pixelData = new Uint8ClampedArray(imageData.data);
  const workerResult = await templateWorkerManager.runTask('convertImageData', {
    pixelData,
    width: canvas.width,
    height: canvas.height,
    options: normalizedOptions,
  }, { transferList: [pixelData.buffer] }).catch(() => null);
  if (workerResult?.pixelData instanceof Uint8ClampedArray) {
    context.putImageData(new ImageData(workerResult.pixelData, canvas.width, canvas.height), 0, 0);
  }
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  cleanUpCanvas(canvas);
  canvas = null;
  return {
    blob,
    // `conversion` was a pre-worker local that no longer exists; the worker returns only
    // { pixelData, stats }, and the options are the normalized ones we sent it.
    options: normalizedOptions,
    stats: workerResult?.stats ?? null,
  };
};
const TEMPLATE_TEXT_FONT_DEFAULT_KEY = 'ruspixel-pantin-2';
const TEMPLATE_TEXT_LINE_HEIGHT_DEFAULT = 1.2;
const templateTextFontOptions = [
  {
    key: 'ruspixel-pantin-2',
    name: 'RuspixelPantin2',
    // Bundled via src/fonts.js. 2048 upem on a 7-unit grid (5 cap + 2 descender rows).
    family: '"RuspixelPantin2", "RuxpixelPantin", "Press Start 2P", "Courier New", monospace',
    weight: 400,
    lineHeight: 1.28,
    nativeSize: 7,
  },
  {
    key: 'segoe-bold',
    name: 'Segoe UI Bold',
    family: '"Segoe UI", "Helvetica Neue", Arial, sans-serif',
    weight: 700,
    lineHeight: 1.2,
  },
  {
    key: 'arial-bold',
    name: 'Arial Bold',
    family: 'Arial, "Helvetica Neue", sans-serif',
    weight: 700,
    lineHeight: 1.2,
  },
  {
    key: 'verdana-bold',
    name: 'Verdana Bold',
    family: 'Verdana, Geneva, sans-serif',
    weight: 700,
    lineHeight: 1.2,
  },
  {
    key: 'tahoma-bold',
    name: 'Tahoma Bold',
    family: 'Tahoma, "Segoe UI", sans-serif',
    weight: 700,
    lineHeight: 1.2,
  },
  {
    key: 'trebuchet-bold',
    name: 'Trebuchet Bold',
    family: '"Trebuchet MS", Tahoma, sans-serif',
    weight: 700,
    lineHeight: 1.2,
  },
  {
    key: 'georgia-bold',
    name: 'Georgia Bold',
    family: 'Georgia, "Times New Roman", serif',
    weight: 700,
    lineHeight: 1.2,
  },
  {
    key: 'courier-bold',
    name: 'Courier New Bold',
    family: '"Courier New", Consolas, monospace',
    weight: 700,
    lineHeight: 1.2,
  },
  {
    key: 'press-start-2p',
    name: 'Press Start 2P',
    family: '"Press Start 2P", "Courier New", monospace',
    weight: 400,
    lineHeight: 1.12,
  },
  {
    key: 'pixel-operator',
    name: 'Pixel Operator',
    family: '"Pixel Operator", "PixelOperator", "VT323", "Courier New", monospace',
    weight: 400,
    lineHeight: 1.08,
  },
  {
    key: 'vt323',
    name: 'VT323',
    family: '"VT323", "Courier New", monospace',
    weight: 400,
    lineHeight: 1.08,
  },
  {
    key: 'silkscreen',
    name: 'Silkscreen',
    family: '"Silkscreen", "Press Start 2P", "Courier New", monospace',
    weight: 400,
    lineHeight: 1.1,
  },
  {
    key: 'pixel-retro',
    name: 'Pixel Retro',
    family: '"Press Start 2P", "Pixelify Sans", "VT323", "Courier New", monospace',
    weight: 400,
    lineHeight: 1.12,
  },
  {
    key: 'ruxpixel-pantin',
    name: 'RuxpixelPantin',
    // Bundled via src/fonts.js (@font-face registered at startup), no network needed.
    family: '"RuxpixelPantin", "Press Start 2P", "Courier New", monospace',
    weight: 400,
    lineHeight: 1.3,
    // 2048 upem on a 6-unit grid: at 6px every stroke is exactly one pixel wide.
    nativeSize: 6,
  },
  {
    key: 'pixel-saver',
    name: 'Pixel Saver (Narrow)',
    family: '"Arial Narrow", "Liberation Sans Narrow", "Nimbus Sans Narrow", Arial, sans-serif',
    weight: 400,
    lineHeight: 1.08,
  },
];
const templateTextFontMap = new Map(templateTextFontOptions.map((entry) => [entry.key, entry]));
const templateTextPixelFontKeys = new Set(['press-start-2p', 'pixel-operator', 'vt323', 'silkscreen', 'pixel-retro', 'ruxpixel-pantin', 'ruspixel-pantin-2']);
const resolveTemplateTextFont = (options = {}) => {
  const optionKey = String(options?.fontKey || '').trim();
  const fromKey = templateTextFontMap.get(optionKey);
  if (fromKey) return fromKey;
  return templateTextFontMap.get(TEMPLATE_TEXT_FONT_DEFAULT_KEY) || templateTextFontOptions[0];
};
let templateTextWebFontsLoaded = false;
const templateTextFontLoadCache = new Map();
const ensureTemplateTextWebFontsLoaded = () => {
  if (templateTextWebFontsLoaded) return;
  if (typeof document === 'undefined' || !document.head) return;
  const existing = document.getElementById(TEMPLATE_TEXT_WEB_FONT_LINK_ID);
  if (existing) {
    templateTextWebFontsLoaded = true;
    return;
  }
  const link = document.createElement('link');
  link.id = TEMPLATE_TEXT_WEB_FONT_LINK_ID;
  link.rel = 'stylesheet';
  link.href = TEMPLATE_TEXT_WEB_FONT_HREF;
  document.head.appendChild(link);
  templateTextWebFontsLoaded = true;
};
const ensureTemplateTextFontReady = async (fontShorthand, sampleText = 'Hg') => {
  if (typeof document === 'undefined' || !document.fonts || typeof document.fonts.load !== 'function') {
    return;
  }
  if (typeof document.fonts.check === 'function' && document.fonts.check(fontShorthand, sampleText)) {
    return;
  }
  let loadPromise = templateTextFontLoadCache.get(fontShorthand);
  if (!loadPromise) {
    const timeoutPromise = new Promise((resolve) => {
      window.setTimeout(resolve, TEMPLATE_TEXT_FONT_LOAD_TIMEOUT_MS);
    });
    loadPromise = Promise.race([
      document.fonts.load(fontShorthand, sampleText),
      timeoutPromise,
    ]).catch(() => undefined);
    templateTextFontLoadCache.set(fontShorthand, loadPromise);
  }
  await loadPromise;
};

const normalizeLayoutTheme = (value) => {
  const key = String(value ?? '').toLowerCase();
  return layoutThemeOptions[key] ? key : 'classic';
};

const normalizeTemplateDisplay = (value) => {
  const key = String(value ?? '').toLowerCase();
  return templateDisplayOptions[key] ? key : 'cross';
};

const clampNumber = (value, min, max, fallback) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
};
const rgbToKey = (rgb) => {
  if (!Array.isArray(rgb) || rgb.length < 3) return '';
  const channels = rgb.slice(0, 3).map((value) => Math.max(0, Math.min(255, Number(value) || 0)));
  return channels.join(',');
};
const rgbToCss = (rgb) => {
  const channels = Array.isArray(rgb) ? rgb : [0, 0, 0];
  return `rgb(${channels[0]}, ${channels[1]}, ${channels[2]})`;
};
const getTemplatePaletteOptionByName = (name) => {
  const target = String(name || '').trim().toLowerCase();
  if (!target) return null;
  for (const option of templateTextPaletteOptions) {
    if (String(option?.name || '').trim().toLowerCase() === target) {
      return option;
    }
  }
  return null;
};
const resolveTemplatePaletteOptionByName = (name, fallbackRgb = [0, 0, 0], fallbackName = '') => {
  const option = getTemplatePaletteOptionByName(name);
  if (option?.key && Array.isArray(option.rgb)) {
    return {
      key: option.key,
      rgb: option.rgb.slice(0, 3),
      name: option.name || name,
    };
  }
  const rgb = Array.isArray(fallbackRgb) && fallbackRgb.length >= 3
    ? fallbackRgb.slice(0, 3).map((value) => Math.max(0, Math.min(255, Math.round(Number(value) || 0))))
    : [0, 0, 0];
  const key = rgbToKey(rgb);
  return {
    key,
    rgb,
    name: String(fallbackName || name || key || 'Color'),
  };
};
const resolveTemplatePaletteNameByKey = (key) => {
  const normalizedKey = String(key || '').trim();
  if (!normalizedKey) return '';
  const fromTextPalette = templateTextPaletteMap.get(normalizedKey);
  if (fromTextPalette?.name) return fromTextPalette.name;
  const fromMeta = rgbToMeta.get(normalizedKey);
  if (fromMeta?.name) return String(fromMeta.name);
  return normalizedKey;
};
const normalizeTemplatePaletteKey = (value) => {
  const key = String(value || '').trim();
  if (!key) return '';
  if (templateTextPaletteMap.has(key)) return key;
  const match = key.match(/^\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*$/);
  if (!match) return '';
  const rgb = match
    .slice(1)
    .map((channel) => Math.max(0, Math.min(255, Math.round(Number(channel) || 0))));
  return rgbToKey(rgb);
};
const templateFlagStyleTricolor = {
  key: 'tricolor',
  name: 'Russian Tricolor',
  stripes: [
    resolveTemplatePaletteOptionByName('White', [255, 255, 255], 'White'),
    resolveTemplatePaletteOptionByName('Dark Blue', [40, 80, 158], 'Dark Blue'),
    resolveTemplatePaletteOptionByName('Red', [237, 28, 36], 'Red'),
  ],
};
const templateFlagStyleImperial = {
  key: 'imperial',
  name: 'Russian Imperial',
  stripes: [
    resolveTemplatePaletteOptionByName('Black', [0, 0, 0], 'Black'),
    resolveTemplatePaletteOptionByName('Yellow', [249, 221, 59], 'Yellow'),
    resolveTemplatePaletteOptionByName('White', [255, 255, 255], 'White'),
  ],
};
const templateRussianFlagStyles = [
  templateFlagStyleTricolor,
  templateFlagStyleImperial,
];
const templateRussianFlagStyleMap = new Map(templateRussianFlagStyles.map((entry) => [entry.key, entry]));
const TEMPLATE_RUSSIAN_FLAG_DEFAULT_PROTECTED_KEYS = (() => {
  const defaultColorNames = ['Yellow', 'Blue', 'Dark Blue'];
  const keys = [];
  const seen = new Set();
  for (const colorName of defaultColorNames) {
    const option = resolveTemplatePaletteOptionByName(colorName, [0, 0, 0], colorName);
    if (!option?.key || seen.has(option.key)) continue;
    seen.add(option.key);
    keys.push(option.key);
  }
  return keys;
})();
const normalizeRussianFlagStyleKey = (value) => {
  const key = String(value || '').trim().toLowerCase();
  return templateRussianFlagStyleMap.has(key)
    ? key
    : templateFlagStyleTricolor.key;
};
const getRussianFlagStyle = (value) => {
  const key = normalizeRussianFlagStyleKey(value);
  return templateRussianFlagStyleMap.get(key) || templateFlagStyleTricolor;
};
const getFlagDefaultStripeColorKeys = (styleKey) => {
  const style = getRussianFlagStyle(styleKey);
  const fallbackKey = templateTextPaletteOptions[0]?.key || '0,0,0';
  return [0, 1, 2].map((index) => {
    const stripe = style?.stripes?.[index];
    const fromKey = normalizeTemplatePaletteKey(stripe?.key);
    if (fromKey && templateTextPaletteMap.has(fromKey)) return fromKey;
    const fromRgb = normalizeTemplatePaletteKey(rgbToKey(stripe?.rgb || []));
    if (fromRgb && templateTextPaletteMap.has(fromRgb)) return fromRgb;
    return fallbackKey;
  });
};
const normalizeFlagStripeColorKeys = (keys, styleKey) => {
  const defaults = getFlagDefaultStripeColorKeys(styleKey);
  return [0, 1, 2].map((index) => {
    const candidate = normalizeTemplatePaletteKey(Array.isArray(keys) ? keys[index] : '');
    if (candidate && templateTextPaletteMap.has(candidate)) return candidate;
    return defaults[index];
  });
};
const normalizeFlagStripeWeights = (weights) => [0, 1, 2].map((index) => {
  const numeric = Math.round(Number(Array.isArray(weights) ? weights[index] : 1));
  return Number.isFinite(numeric) && numeric > 0 ? numeric : 1;
});
const computeFlagStripeSpans = (total, weights) => {
  const safeTotal = Math.max(3, Math.trunc(Number(total) || 0));
  const normalizedWeights = normalizeFlagStripeWeights(weights);
  const baseSpans = [1, 1, 1];
  const remaining = Math.max(0, safeTotal - baseSpans.length);
  if (remaining < 1) return baseSpans;
  const weightSum = normalizedWeights.reduce((sum, value) => sum + value, 0) || 3;
  const rawExtras = normalizedWeights.map((value) => (remaining * value) / weightSum);
  const extraSpans = rawExtras.map((value) => Math.floor(value));
  let leftover = remaining - extraSpans.reduce((sum, value) => sum + value, 0);
  const rankedIndexes = [0, 1, 2].sort((a, b) => {
    const diff = (rawExtras[b] - extraSpans[b]) - (rawExtras[a] - extraSpans[a]);
    return diff || (normalizedWeights[b] - normalizedWeights[a]) || (a - b);
  });
  for (let i = 0; i < leftover; i++) {
    extraSpans[rankedIndexes[i % rankedIndexes.length]] += 1;
  }
  return baseSpans.map((value, index) => value + extraSpans[index]);
};
const normalizeFlagStripeOrientation = (value) => {
  const mode = String(value || '').trim().toLowerCase();
  return mode === TEMPLATE_FLAG_ORIENTATION_VERTICAL
    ? TEMPLATE_FLAG_ORIENTATION_VERTICAL
    : TEMPLATE_FLAG_ORIENTATION_HORIZONTAL;
};
const normalizeFlagIgnoreMode = (value) => {
  const mode = String(value || '').trim().toLowerCase();
  return mode === TEMPLATE_FLAG_IGNORE_MODE_ONLY_SELECTED
    ? TEMPLATE_FLAG_IGNORE_MODE_ONLY_SELECTED
    : TEMPLATE_FLAG_IGNORE_MODE_ALL_EXCEPT_SELECTED;
};
const normalizeFlagVerticalOrder = (value) => {
  const mode = String(value || '').trim().toLowerCase();
  return mode === TEMPLATE_FLAG_VERTICAL_ORDER_FIRST_LEFT
    ? TEMPLATE_FLAG_VERTICAL_ORDER_FIRST_LEFT
    : TEMPLATE_FLAG_VERTICAL_ORDER_FIRST_RIGHT;
};
const normalizeFlagTemplateDimension = (value, fallback) => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(
    TEMPLATE_FLAG_DIMENSION_MIN,
    Math.min(TEMPLATE_FLAG_DIMENSION_MAX, Math.round(numeric))
  );
};
const normalizeFlagPointCoords = (value) => {
  if (!value || typeof value !== 'object') return null;
  const tx = Number(value?.tx);
  const ty = Number(value?.ty);
  const px = Number(value?.px);
  const py = Number(value?.py);
  if (![tx, ty, px, py].every(Number.isFinite)) return null;
  return {
    tx: normalizePreviewTileX(tx),
    ty: Math.trunc(ty),
    px: normalizePreviewTilePixel(px),
    py: normalizePreviewTilePixel(py),
  };
};
const flagPointCoordsToArray = (point) => {
  const normalized = normalizeFlagPointCoords(point);
  if (!normalized) return null;
  return [normalized.tx, normalized.ty, normalized.px, normalized.py];
};
const worldPointToFlagCoords = (worldX, worldY) => {
  const wrappedX = ((Math.trunc(worldX) % MAP_WORLD_WIDTH_PX) + MAP_WORLD_WIDTH_PX) % MAP_WORLD_WIDTH_PX;
  const safeY = Math.trunc(worldY);
  const tx = Math.floor(wrappedX / TEMPLATE_TILE_SIZE);
  const ty = Math.floor(safeY / TEMPLATE_TILE_SIZE);
  const px = wrappedX % TEMPLATE_TILE_SIZE;
  const py = ((safeY % TEMPLATE_TILE_SIZE) + TEMPLATE_TILE_SIZE) % TEMPLATE_TILE_SIZE;
  return { tx, ty, px, py };
};
const computeFlagTemplateRectFromPoints = (startCoords, endCoords) => {
  const start = flagPointCoordsToArray(startCoords);
  const end = flagPointCoordsToArray(endCoords);
  if (!start || !end) return null;
  const [[left, top], [width, height]] = calculateTopLeftAndSize(
    [[start[0], start[1]], [start[2], start[3]]],
    [[end[0], end[1]], [end[2], end[3]]]
  );
  const safeWidth = Math.max(1, Math.trunc(width));
  const safeHeight = Math.max(1, Math.trunc(height));
  const topLeft = worldPointToFlagCoords(left, top);
  const bottomRight = worldPointToFlagCoords(left + safeWidth - 1, top + safeHeight - 1);
  return {
    topLeft,
    bottomRight,
    width: safeWidth,
    height: safeHeight,
  };
};
const computeFlagTemplateEndFromStartAndSize = (startCoords, width, height) => {
  const start = normalizeFlagPointCoords(startCoords);
  if (!start) return null;
  const safeWidth = Math.max(1, Math.trunc(Number(width) || 0));
  const safeHeight = Math.max(1, Math.trunc(Number(height) || 0));
  const worldX = start.tx * TEMPLATE_TILE_SIZE + start.px;
  const worldY = start.ty * TEMPLATE_TILE_SIZE + start.py;
  return worldPointToFlagCoords(worldX + safeWidth - 1, worldY + safeHeight - 1);
};
const parseFourCoordsFromAnyText = (text) => {
  const value = String(text ?? '');
  const matches = value.match(/-?\d+/g);
  if (!Array.isArray(matches) || matches.length < 4) return null;
  const numbers = matches.slice(0, 4).map((entry) => Number(entry));
  if (!numbers.every(Number.isFinite)) return null;
  return {
    tx: numbers[0],
    ty: numbers[1],
    px: numbers[2],
    py: numbers[3],
  };
};
const buildRussianFlagTemplateName = ({ styleKey, width, height, stripeOrientation } = {}) => {
  const style = getRussianFlagStyle(styleKey);
  const safeWidth = normalizeFlagTemplateDimension(width, TEMPLATE_FLAG_DEFAULT_W);
  const safeHeight = normalizeFlagTemplateDimension(height, TEMPLATE_FLAG_DEFAULT_H);
  const orientation = normalizeFlagStripeOrientation(stripeOrientation);
  const orientationLabel = orientation === TEMPLATE_FLAG_ORIENTATION_VERTICAL ? 'vertical' : 'horizontal';
  return `${style.name} (${orientationLabel}) ${safeWidth}x${safeHeight}`;
};

const getCurrentTemplateTextColor = () => {
  const currentColorId = getCurrentColor();
  for (const option of templateTextPaletteOptions) {
    if (Number(option.id) === currentColorId) {
      return option.rgb.slice();
    }
  }
  return templateTextPaletteOptions[0]?.rgb?.slice() ?? [0, 0, 0];
};
const getCurrentTemplateTextColorKey = () => rgbToKey(getCurrentTemplateTextColor());
const resolveTemplateTextColor = (options = {}) => {
  const optionKey = String(options?.colorKey || '').trim();
  const fromKey = templateTextPaletteMap.get(optionKey);
  if (fromKey) return fromKey.rgb.slice();
  if (Array.isArray(options?.colorRgb) && options.colorRgb.length >= 3) {
    return options.colorRgb
      .slice(0, 3)
      .map((value) => Math.max(0, Math.min(255, Math.round(Number(value) || 0))));
  }
  return getCurrentTemplateTextColor();
};

const buildTextTemplateName = (text) => {
  const compact = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!compact) return 'Text Template';
  return compact.length <= 24 ? `Text: ${compact}` : `Text: ${compact.slice(0, 24)}...`;
};

/** Rasterizes text with a font that has a native pixel grid (e.g. a 6px bitmap-style TTF).
 * The requested font size is snapped to an integer multiple of the native size, glyphs are drawn
 * oversampled and collapsed back onto the native grid (center sample per cell), then scaled up
 * with nearest-neighbour. Strokes therefore stay exactly `scale` pixels wide with no antialiasing.
 */
const createNativeGridTextTemplateBlob = async ({ text, lines, fontOption, fontSize, fontWeight, fontFamily, nativeSize, colorRgb }) => {
  const scale = Math.max(1, Math.round(fontSize / nativeSize));
  const superSample = TEMPLATE_TEXT_NATIVE_GRID_SUPERSAMPLE;
  const renderSize = nativeSize * superSample;
  const font = `${fontWeight} ${renderSize}px ${fontFamily}`;
  const sampleText = (lines.join(' ').trim() || 'Hg').slice(0, 64);
  await ensureTemplateTextFontReady(font, sampleText);

  const lineHeightFactor = Number(fontOption?.lineHeight);
  const nativeLineHeight = Math.max(
    1,
    Math.ceil(nativeSize * (Number.isFinite(lineHeightFactor) && lineHeightFactor > 0 ? lineHeightFactor : TEMPLATE_TEXT_LINE_HEIGHT_DEFAULT))
  );
  const nativePadding = Math.max(1, Math.round(TEMPLATE_TEXT_PADDING / nativeSize));

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = 1;
  measureCanvas.height = 1;
  const measureContext = measureCanvas.getContext('2d');
  if (!measureContext) {
    throw new Error('Unable to prepare text template canvas.');
  }
  measureContext.font = font;
  const nativeContentWidth = Math.max(
    ...lines.map(line => Math.ceil(measureContext.measureText(line || ' ').width / superSample)),
    1
  );
  const nativeWidth = nativeContentWidth + nativePadding * 2;
  const nativeHeight = lines.length * nativeLineHeight + nativePadding * 2;
  const width = nativeWidth * scale;
  const height = nativeHeight * scale;
  if (width > TEMPLATE_TEXT_MAX_DIMENSION || height > TEMPLATE_TEXT_MAX_DIMENSION) {
    throw new Error(`Text template is too large (${width}x${height}).`);
  }

  // Oversampled draw: every native cell is a superSample x superSample block.
  const renderCanvas = document.createElement('canvas');
  renderCanvas.width = nativeWidth * superSample;
  renderCanvas.height = nativeHeight * superSample;
  const renderContext = renderCanvas.getContext('2d');
  if (!renderContext) {
    throw new Error('Unable to draw text template.');
  }
  renderContext.font = font;
  renderContext.textBaseline = 'top';
  renderContext.fillStyle = '#000';
  lines.forEach((line, index) => {
    renderContext.fillText(line || ' ', nativePadding * superSample, (nativePadding + index * nativeLineHeight) * superSample);
  });
  const rendered = renderContext.getImageData(0, 0, renderCanvas.width, renderCanvas.height).data;

  // Collapse onto the native grid, then blow up by `scale` with hard pixels.
  const output = new Uint8ClampedArray(width * height * 4);
  const half = Math.floor(superSample / 2);
  for (let ny = 0; ny < nativeHeight; ny++) {
    for (let nx = 0; nx < nativeWidth; nx++) {
      const sampleIndex = ((ny * superSample + half) * renderCanvas.width + (nx * superSample + half)) * 4 + 3;
      if (rendered[sampleIndex] < 128) continue;
      for (let dy = 0; dy < scale; dy++) {
        let outIndex = ((ny * scale + dy) * width + nx * scale) * 4;
        for (let dx = 0; dx < scale; dx++, outIndex += 4) {
          output[outIndex] = colorRgb[0];
          output[outIndex + 1] = colorRgb[1];
          output[outIndex + 2] = colorRgb[2];
          output[outIndex + 3] = 255;
        }
      }
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('Unable to draw text template.');
  }
  context.putImageData(new ImageData(output, width, height), 0, 0);

  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((encodedBlob) => {
      if (!encodedBlob) {
        reject(new Error('Failed to encode text template image.'));
        return;
      }
      resolve(encodedBlob);
    }, 'image/png');
  });

  canvas.width = 0;
  canvas.height = 0;
  renderCanvas.width = 0;
  renderCanvas.height = 0;
  measureCanvas.width = 0;
  measureCanvas.height = 0;

  return {
    blob,
    text,
    width,
    height,
    colorRgb,
    fontSize: nativeSize * scale,
    fontKey: fontOption?.key || TEMPLATE_TEXT_FONT_DEFAULT_KEY,
    fontName: fontOption?.name || 'Segoe UI Bold',
  };
};

const createTextTemplateBlob = async (rawText, options = {}) => {
  const text = String(rawText ?? '').replace(/\r\n?/g, '\n').trim();
  if (!text) {
    throw new Error('Text template is empty.');
  }
  if (text.length > TEMPLATE_TEXT_MAX_CHARS) {
    throw new Error(`Text is too long. Max ${TEMPLATE_TEXT_MAX_CHARS} characters.`);
  }
  const fontSize = clampNumber(
    options?.fontSize,
    TEMPLATE_TEXT_FONT_SIZE_MIN,
    TEMPLATE_TEXT_FONT_SIZE_MAX,
    TEMPLATE_TEXT_FONT_SIZE
  );
  const fontOption = resolveTemplateTextFont(options);
  const isSmallFont = fontSize <= TEMPLATE_TEXT_HARD_EDGE_SMALL_FONT_MAX;
  const isPixelFont = templateTextPixelFontKeys.has(String(fontOption?.key || '').trim());
  const lineHeightFactor = Number(fontOption?.lineHeight);
  const lineHeight = Math.max(
    1,
    Math.ceil(fontSize * (Number.isFinite(lineHeightFactor) && lineHeightFactor > 0 ? lineHeightFactor : TEMPLATE_TEXT_LINE_HEIGHT_DEFAULT))
  );
  const colorRgb = resolveTemplateTextColor(options);

  const lines = text.split('\n').map(line => line.trimEnd());
  const baseFontWeight = clampNumber(fontOption?.weight, 100, 900, 700);
  const fontWeight = isSmallFont
    ? (isPixelFont ? baseFontWeight : Math.max(TEMPLATE_TEXT_SMALL_FONT_WEIGHT_MIN, baseFontWeight))
    : baseFontWeight;
  const fontFamily = String(fontOption?.family || '"Segoe UI", sans-serif');
  const nativeSize = Number(fontOption?.nativeSize);
  if (Number.isFinite(nativeSize) && nativeSize > 0) {
    return createNativeGridTextTemplateBlob({ text, lines, fontOption, fontSize, fontWeight, fontFamily, nativeSize, colorRgb });
  }
  const font = `${fontWeight} ${fontSize}px ${fontFamily}`;
  ensureTemplateTextWebFontsLoaded();
  const sampleText = (lines.join(' ').trim() || 'Hg').slice(0, 64);
  await ensureTemplateTextFontReady(font, sampleText);

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = 1;
  measureCanvas.height = 1;
  const measureContext = measureCanvas.getContext('2d');
  if (!measureContext) {
    throw new Error('Unable to prepare text template canvas.');
  }
  measureContext.font = font;

  const contentWidth = Math.max(...lines.map(line => Math.ceil(measureContext.measureText(line || ' ').width)), 1);
  const width = contentWidth + TEMPLATE_TEXT_PADDING * 2;
  const height = lines.length * lineHeight + TEMPLATE_TEXT_PADDING * 2;
  if (width > TEMPLATE_TEXT_MAX_DIMENSION || height > TEMPLATE_TEXT_MAX_DIMENSION) {
    throw new Error(`Text template is too large (${width}x${height}).`);
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('Unable to draw text template.');
  }

  context.clearRect(0, 0, width, height);
  context.font = font;
  context.textBaseline = 'top';
  context.fillStyle = rgbToCss(colorRgb);
  context.imageSmoothingEnabled = false;
  lines.forEach((line, index) => {
    context.fillText(line || ' ', TEMPLATE_TEXT_PADDING, TEMPLATE_TEXT_PADDING + index * lineHeight);
  });
  // Convert antialiased font edges into hard pixels for pixel-art templates.
  const hardEdgeThreshold = isSmallFont
    ? (isPixelFont ? TEMPLATE_TEXT_HARD_EDGE_ALPHA_THRESHOLD_SMALL_PIXEL : TEMPLATE_TEXT_HARD_EDGE_ALPHA_THRESHOLD_SMALL)
    : TEMPLATE_TEXT_HARD_EDGE_ALPHA_THRESHOLD;
  const rawPixelData = new Uint8ClampedArray(context.getImageData(0, 0, width, height).data);
  const hardEdgeResult = await templateWorkerManager.runTask('applyHardEdgeThreshold', {
    pixelData: rawPixelData,
    colorR: colorRgb[0],
    colorG: colorRgb[1],
    colorB: colorRgb[2],
    threshold: hardEdgeThreshold,
  }, { transferList: [rawPixelData.buffer] }).catch(() => null);
  if (hardEdgeResult?.pixelData instanceof Uint8ClampedArray) {
    context.putImageData(new ImageData(hardEdgeResult.pixelData, width, height), 0, 0);
  }

  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((encodedBlob) => {
      if (!encodedBlob) {
        reject(new Error('Failed to encode text template image.'));
        return;
      }
      resolve(encodedBlob);
    }, 'image/png');
  });

  canvas.width = 0;
  canvas.height = 0;
  measureCanvas.width = 0;
  measureCanvas.height = 0;

  return {
    blob,
    text,
    width,
    height,
    colorRgb,
    fontSize,
    fontKey: fontOption?.key || TEMPLATE_TEXT_FONT_DEFAULT_KEY,
    fontName: fontOption?.name || 'Segoe UI Bold',
  };
};
const templatePreviewTileImageCache = new Map();
const normalizePreviewTileX = (value) => {
  const number = Math.trunc(Number(value) || 0);
  return ((number % 2048) + 2048) % 2048;
};
const parsePreviewTileY = (value) => Math.trunc(Number(value) || 0);
const normalizePreviewTileY = (value) => {
  const number = parsePreviewTileY(value);
  return Math.max(0, number);
};
const normalizePreviewTilePixel = (value) => {
  const number = Math.trunc(Number(value) || 0);
  return Math.max(0, Math.min(TEMPLATE_TILE_SIZE - 1, number));
};
const getPreviewTileUrl = (tileX, tileY) => {
  const safeX = normalizePreviewTileX(tileX);
  const safeY = parsePreviewTileY(tileY);
  return `${TEMPLATE_PREVIEW_TILE_BASE_URL}/${safeX}/${safeY}.png`;
};
const loadPreviewTileImage = async (tileX, tileY) => {
  const safeX = normalizePreviewTileX(tileX);
  const safeY = parsePreviewTileY(tileY);
  if (safeY < 0) {
    return null;
  }
  const cacheKey = `${safeX},${safeY}`;
  if (templatePreviewTileImageCache.has(cacheKey)) {
    return templatePreviewTileImageCache.get(cacheKey);
  }
  const tileUrl = getPreviewTileUrl(safeX, safeY);
  const loadPromise = new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Failed to load tile preview: ${tileUrl}`));
    image.src = tileUrl;
  }).catch((error) => {
    templatePreviewTileImageCache.delete(cacheKey);
    throw error;
  });
  templatePreviewTileImageCache.set(cacheKey, loadPromise);
  return loadPromise;
};
const normalizeFlagTemplateTopLeftCoords = (value) => normalizeFlagPointCoords(value);
const loadLiveRegionImageDataForFlagMask = async ({
  topLeftCoords = null,
  width = TEMPLATE_FLAG_DEFAULT_W,
  height = TEMPLATE_FLAG_DEFAULT_H,
} = {}) => {
  const normalizedCoords = normalizeFlagTemplateTopLeftCoords(topLeftCoords);
  if (!normalizedCoords) {
    throw new Error('Valid top-left coordinates are required.');
  }
  const safeWidth = normalizeFlagTemplateDimension(width, TEMPLATE_FLAG_DEFAULT_W);
  const safeHeight = normalizeFlagTemplateDimension(height, TEMPLATE_FLAG_DEFAULT_H);
  const startWorldX = normalizedCoords.tx * TEMPLATE_TILE_SIZE + normalizedCoords.px;
  const startWorldY = normalizedCoords.ty * TEMPLATE_TILE_SIZE + normalizedCoords.py;
  const endWorldX = startWorldX + safeWidth - 1;
  const endWorldY = startWorldY + safeHeight - 1;
  const txMin = Math.floor(startWorldX / TEMPLATE_TILE_SIZE);
  const tyMin = Math.floor(startWorldY / TEMPLATE_TILE_SIZE);
  const txMax = Math.floor(endWorldX / TEMPLATE_TILE_SIZE);
  const tyMax = Math.floor(endWorldY / TEMPLATE_TILE_SIZE);
  const tileCount = Math.max(0, (txMax - txMin + 1) * (tyMax - tyMin + 1));
  if (tileCount <= 0) {
    throw new Error('The selected area does not intersect any tiles.');
  }
  if (tileCount > TEMPLATE_FLAG_IGNORE_MAX_TILE_REQUESTS) {
    throw new Error(
      `Ignore-arts area is too large (${tileCount} tiles). Limit: ${TEMPLATE_FLAG_IGNORE_MAX_TILE_REQUESTS} tiles.`
    );
  }

  let regionCanvas = new OffscreenCanvas(safeWidth, safeHeight);
  const regionContext = regionCanvas.getContext('2d', { willReadFrequently: true });
  if (!regionContext) {
    cleanUpCanvas(regionCanvas);
    regionCanvas = null;
    throw new Error('Could not initialize the map sampling canvas.');
  }
  regionContext.imageSmoothingEnabled = false;
  regionContext.clearRect(0, 0, safeWidth, safeHeight);

  const tileTasks = [];
  for (let ty = tyMin; ty <= tyMax; ty++) {
    for (let tx = txMin; tx <= txMax; tx++) {
      tileTasks.push((async () => {
        try {
          const image = await loadPreviewTileImage(tx, ty);
          return { tx, ty, image };
        } catch (_) {
          return { tx, ty, image: null };
        }
      })());
    }
  }
  const tileResults = await Promise.all(tileTasks);
  const failedTiles = tileResults.filter((entry) => !entry?.image);
  if (failedTiles.length > 0) {
    cleanUpCanvas(regionCanvas);
    regionCanvas = null;
    throw new Error('Could not load map tiles for ignore-arts masking. Try another position/size.');
  }

  const cropLeft = startWorldX;
  const cropTop = startWorldY;
  const cropRight = startWorldX + safeWidth;
  const cropBottom = startWorldY + safeHeight;
  for (const { tx, ty, image } of tileResults) {
    if (!image) continue;
    const tileLeft = tx * TEMPLATE_TILE_SIZE;
    const tileTop = ty * TEMPLATE_TILE_SIZE;
    const intersectLeft = Math.max(cropLeft, tileLeft);
    const intersectTop = Math.max(cropTop, tileTop);
    const intersectRight = Math.min(cropRight, tileLeft + TEMPLATE_TILE_SIZE);
    const intersectBottom = Math.min(cropBottom, tileTop + TEMPLATE_TILE_SIZE);
    const intersectWidth = intersectRight - intersectLeft;
    const intersectHeight = intersectBottom - intersectTop;
    if (intersectWidth <= 0 || intersectHeight <= 0) continue;
    const srcX = intersectLeft - tileLeft;
    const srcY = intersectTop - tileTop;
    const dstX = intersectLeft - cropLeft;
    const dstY = intersectTop - cropTop;
    regionContext.drawImage(
      image,
      srcX,
      srcY,
      intersectWidth,
      intersectHeight,
      dstX,
      dstY,
      intersectWidth,
      intersectHeight
    );
  }

  const regionImageData = regionContext.getImageData(0, 0, safeWidth, safeHeight);
  const regionPixelData = new Uint8ClampedArray(regionImageData.data);
  cleanUpCanvas(regionCanvas);
  regionCanvas = null;
  const colorResult = await templateWorkerManager.runTask('countRegionColors', {
    pixelData: regionPixelData,
    width: safeWidth,
    height: safeHeight,
  }, { transferList: [regionPixelData.buffer] }).catch(() => ({ sortedColorCounts: [], sortedBorderColorCounts: [] }));
  return {
    imageData: regionImageData,
    tileCount,
    sortedColorCounts: colorResult.sortedColorCounts,
    sortedBorderColorCounts: colorResult.sortedBorderColorCounts,
  };
};
const buildRussianFlagTemplateImageData = async ({
  styleKey = templateFlagStyleTricolor.key,
  width = TEMPLATE_FLAG_DEFAULT_W,
  height = TEMPLATE_FLAG_DEFAULT_H,
  stripeOrientation = TEMPLATE_FLAG_ORIENTATION_HORIZONTAL,
  verticalOrder = TEMPLATE_FLAG_VERTICAL_ORDER_FIRST_RIGHT,
  stripeColorKeys = null,
  stripeWeights = null,
  ignoreArts = false,
  ignoreMode = TEMPLATE_FLAG_IGNORE_MODE_ALL_EXCEPT_SELECTED,
  ignoreProtectedColorKeys = [],
  mapRegion = null,
} = {}) => {
  const style = getRussianFlagStyle(styleKey);
  const safeWidth = normalizeFlagTemplateDimension(width, TEMPLATE_FLAG_DEFAULT_W);
  const safeHeight = normalizeFlagTemplateDimension(height, TEMPLATE_FLAG_DEFAULT_H);
  const orientation = normalizeFlagStripeOrientation(stripeOrientation);
  const normalizedVerticalOrder = normalizeFlagVerticalOrder(verticalOrder);
  const normalizedStripeColorKeys = normalizeFlagStripeColorKeys(stripeColorKeys, style.key);
  const normalizedStripeWeights = normalizeFlagStripeWeights(stripeWeights);
  const normalizedIgnoreMode = normalizeFlagIgnoreMode(ignoreMode);
  const verticalStripeSpans = computeFlagStripeSpans(safeWidth, normalizedStripeWeights);
  const horizontalStripeSpans = computeFlagStripeSpans(safeHeight, normalizedStripeWeights);
  const resolveStripeIndex = (offset, spans) => (
    offset < spans[0]
      ? 0
      : (offset < spans[0] + spans[1] ? 1 : 2)
  );
  const data = new Uint8ClampedArray(safeWidth * safeHeight * 4);
  const stripeColors = normalizedStripeColorKeys.map((key, index) => {
    const option = templateTextPaletteMap.get(key);
    const styleStripe = style?.stripes?.[index];
    const fallbackRgb = Array.isArray(styleStripe?.rgb) ? styleStripe.rgb.slice(0, 3) : [0, 0, 0];
    return {
      key,
      rgb: Array.isArray(option?.rgb) ? option.rgb.slice(0, 3) : fallbackRgb,
    };
  });
  for (let y = 0; y < safeHeight; y++) {
    const rowOffset = y * safeWidth * 4;
    for (let x = 0; x < safeWidth; x++) {
      const stripeIndex = orientation === TEMPLATE_FLAG_ORIENTATION_VERTICAL
        ? (
          normalizedVerticalOrder === TEMPLATE_FLAG_VERTICAL_ORDER_FIRST_RIGHT
            ? 2 - resolveStripeIndex(x, verticalStripeSpans)
            : resolveStripeIndex(x, verticalStripeSpans)
        )
        : resolveStripeIndex(y, horizontalStripeSpans);
      const stripe = stripeColors[stripeIndex] || stripeColors[0] || { rgb: [0, 0, 0] };
      const r = stripe.rgb[0] ?? 0;
      const g = stripe.rgb[1] ?? 0;
      const b = stripe.rgb[2] ?? 0;
      const base = rowOffset + x * 4;
      data[base] = r;
      data[base + 1] = g;
      data[base + 2] = b;
      data[base + 3] = 255;
    }
  }

  let ignoredPixelCount = 0;
  let backgroundEntries = [];
  if (ignoreArts) {
    const mapPixels = mapRegion?.imageData?.data;
    if (!(mapPixels instanceof Uint8ClampedArray) || mapPixels.length !== data.length) {
      throw new Error('Ignore-arts map data is unavailable. Try previewing again.');
    }
    const sortedBorderColorCounts = Array.isArray(mapRegion?.sortedBorderColorCounts) ? mapRegion.sortedBorderColorCounts : [];
    const sortedColorCounts = Array.isArray(mapRegion?.sortedColorCounts) ? mapRegion.sortedColorCounts : [];
    backgroundEntries = (sortedBorderColorCounts.length ? sortedBorderColorCounts : sortedColorCounts)
      .slice(0, TEMPLATE_FLAG_IGNORE_BACKGROUND_COLOR_COUNT);
    const keyToPacked = (key) => {
      const m = String(key || '').match(/^(\d+),(\d+),(\d+)$/);
      return m ? (((m[1] | 0) << 16) | ((m[2] | 0) << 8) | (m[3] | 0)) >>> 0 : null;
    };
    const backgroundColorsPacked = Uint32Array.from(
      backgroundEntries.map(([key]) => keyToPacked(normalizeTemplatePaletteKey(key))).filter((v) => v !== null)
    );
    const protectedColorsPacked = Uint32Array.from(
      (Array.isArray(ignoreProtectedColorKeys) ? ignoreProtectedColorKeys : [])
        .map((key) => keyToPacked(normalizeTemplatePaletteKey(key))).filter((v) => v !== null)
    );
    const flagData = new Uint8ClampedArray(data);
    const mapData = new Uint8ClampedArray(mapPixels);
    const maskResult = await templateWorkerManager.runTask('applyFlagMask', {
      pixelData: flagData,
      mapPixels: mapData,
      backgroundColorsPacked,
      protectedColorsPacked,
      ignoreMode: normalizedIgnoreMode,
    }, { transferList: [flagData.buffer, mapData.buffer] }).catch(() => null);
    if (maskResult?.pixelData instanceof Uint8ClampedArray) {
      data.set(maskResult.pixelData);
      ignoredPixelCount = maskResult.ignoredPixelCount | 0;
    }
  }

  return {
    imageData: new ImageData(data, safeWidth, safeHeight),
    style,
    orientation,
    verticalOrder: normalizedVerticalOrder,
    stripeColorKeys: normalizedStripeColorKeys,
    stripeWeights: normalizedStripeWeights,
    ignoreMode: normalizedIgnoreMode,
    width: safeWidth,
    height: safeHeight,
    ignoredPixelCount,
    backgroundEntries,
  };
};

const applyOverlayVarsToFloatingElement = (element) => {
  const overlayRoot = document.getElementById('bm-overlay');
  if (!overlayRoot || !element) return;
  const computed = getComputedStyle(overlayRoot);
  for (let i = 0; i < computed.length; i++) {
    const propName = computed[i];
    if (!propName || !propName.startsWith('--bm-')) continue;
    const propValue = computed.getPropertyValue(propName);
    if (!propValue) continue;
    element.style.setProperty(propName, propValue);
  }
};
const normalizeTemplateCreateMode = (value) => {
  const mode = String(value || '').trim().toLowerCase();
  if (mode === TEMPLATE_CREATE_MODE_REMOTE_NAME) return TEMPLATE_CREATE_MODE_REMOTE_NAME;
  if (mode === TEMPLATE_CREATE_MODE_TEXT) return TEMPLATE_CREATE_MODE_TEXT;
  if (mode === TEMPLATE_CREATE_MODE_RUSSIAN_FLAG) return TEMPLATE_CREATE_MODE_RUSSIAN_FLAG;
  if (mode === TEMPLATE_CREATE_MODE_TIME_ARCHIVE) return TEMPLATE_CREATE_MODE_TIME_ARCHIVE;
  return TEMPLATE_CREATE_MODE_IMAGE;
};
const normalizeArchiveTemplateBaseUrl = (rawUrl = TEMPLATE_ARCHIVE_BASE_URL) => {
  const fallback = String(TEMPLATE_ARCHIVE_BASE_URL || '').trim();
  const value = String(rawUrl ?? '').trim();
  return (value || fallback).replace(/\/+$/, '');
};
const normalizeTimeArchiveMeta = (value) => {
  if (!value || typeof value !== 'object') return null;
  const source = String(value?.source || '').trim().toLowerCase();
  if (source !== 'time-archive') return null;
  const archiveVersion = String(value?.archiveVersion || '').trim();
  if (!archiveVersion) return null;
  const archiveDate = String(value?.archiveDate || '').trim();
  const archiveBaseUrl = normalizeArchiveTemplateBaseUrl(value?.archiveBaseUrl || TEMPLATE_ARCHIVE_BASE_URL);
  const regionName = String(value?.regionName || '').trim();
  const width = Number.isFinite(Number(value?.width)) ? Math.max(1, Math.trunc(Number(value.width))) : null;
  const height = Number.isFinite(Number(value?.height)) ? Math.max(1, Math.trunc(Number(value.height))) : null;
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
const getTemplateTimeArchiveMeta = (template) => {
  if (!template) return null;
  const direct = normalizeTimeArchiveMeta(template?.timeArchiveMeta);
  if (direct) return direct;
  const templateStore = templateManager?.templatesJSON?.templates?.[template?.storageKey] ?? null;
  return normalizeTimeArchiveMeta(templateStore?.timeArchiveMeta);
};
const resolveTemplateArchiveBounds = (template) => {
  const topLeft = normalizeTilePixelCoords(template?.coords);
  if (!topLeft) return null;
  const templateStore = templateManager?.templatesJSON?.templates?.[template?.storageKey] ?? {};
  const timeArchiveMeta = getTemplateTimeArchiveMeta(template);
  const width = Number.isFinite(Number(template?.imageWidth))
    ? Math.max(1, Math.trunc(Number(template.imageWidth)))
    : (Number.isFinite(Number(templateStore?.width))
      ? Math.max(1, Math.trunc(Number(templateStore.width)))
      : (Number.isFinite(Number(timeArchiveMeta?.width)) ? Math.max(1, Math.trunc(Number(timeArchiveMeta.width))) : null));
  const height = Number.isFinite(Number(template?.imageHeight))
    ? Math.max(1, Math.trunc(Number(template.imageHeight)))
    : (Number.isFinite(Number(templateStore?.height))
      ? Math.max(1, Math.trunc(Number(templateStore.height)))
      : (Number.isFinite(Number(timeArchiveMeta?.height)) ? Math.max(1, Math.trunc(Number(timeArchiveMeta.height))) : null));
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }
  const leftWorldX = topLeft[0] * TEMPLATE_TILE_SIZE + topLeft[2];
  const topWorldY = topLeft[1] * TEMPLATE_TILE_SIZE + topLeft[3];
  const maxWorldX = leftWorldX + width - 1;
  const maxWorldY = topWorldY + height - 1;
  const tx2 = Math.floor(maxWorldX / TEMPLATE_TILE_SIZE);
  const ty2 = Math.floor(maxWorldY / TEMPLATE_TILE_SIZE);
  const px2 = ((maxWorldX % TEMPLATE_TILE_SIZE) + TEMPLATE_TILE_SIZE) % TEMPLATE_TILE_SIZE;
  const py2 = ((maxWorldY % TEMPLATE_TILE_SIZE) + TEMPLATE_TILE_SIZE) % TEMPLATE_TILE_SIZE;
  const bottomRight = normalizeTilePixelCoords([tx2, ty2, px2, py2]);
  if (!bottomRight) return null;
  return { topLeft, bottomRight, width, height };
};
const sanitizeTemplateFileNamePart = (value, fallback = 'template') => {
  const text = String(value ?? '')
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  return text || fallback;
};
const buildTemplateImageFileName = (templateOrName) => {
  const templateName = typeof templateOrName === 'string'
    ? templateOrName
    : (templateOrName?.displayName
      || templateManager?.templatesJSON?.templates?.[templateOrName?.storageKey]?.name
      || 'template');
  return `${sanitizeTemplateFileNamePart(templateName, 'template')}.png`;
};
const triggerTemplateBlobDownload = (blob, fileName) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
};
// keepDeface: #deface (erase) pixels come back in the #deface colour, as the image they were
// made from had them, instead of transparent. Re-cutting a template needs that; a download does not.
const createTemplateImageBlob = async (templateOrStorageKey, options = {}) => {
  const keepDeface = options?.keepDeface === true;
  const template = typeof templateOrStorageKey === 'string'
    ? (templateManager.templatesArray ?? []).find((entry) => entry?.storageKey === String(templateOrStorageKey))
    : templateOrStorageKey;
  if (!template) {
    throw new Error('Template image download requires a valid template.');
  }
  if (
    typeof Blob !== 'undefined'
    && template.file instanceof Blob
    && String(template.file.type || '').toLowerCase() === 'image/png'
    && template.forcePaletteConversion !== true
  ) {
    return {
      blob: template.file,
      fileName: buildTemplateImageFileName(template),
    };
  }
  const templateStore = templateManager?.templatesJSON?.templates?.[template?.storageKey] ?? {};
  const bounds = resolveTemplateArchiveBounds(template);
  if (!bounds) {
    throw new Error('Could not resolve template image size.');
  }
  const { topLeft, width, height } = bounds;
  if (!testCanvasSize(width, height)) {
    throw new Error(`Template image is too large to download in this browser (${width} x ${height}).`);
  }
  const shreadSize = Math.max(1, Math.trunc(Number(template?.shreadSize || templateStore?.shreadSize || templateManager?.drawMult || 1)));
  const shreadCenter = (shreadSize - 1) >> 1;
  const topLeftWorldX = topLeft[0] * TEMPLATE_TILE_SIZE + topLeft[2];
  const topLeftWorldY = topLeft[1] * TEMPLATE_TILE_SIZE + topLeft[3];
  const templateWorldWidth = 2048 * TEMPLATE_TILE_SIZE;
  const tileKeys = template.getChunkKeys?.() ?? Object.keys(template.chunkedBuffer ?? template.chunked ?? {});
  let resultCanvas = new OffscreenCanvas(width, height);
  const resultContext = resultCanvas.getContext('2d', { willReadFrequently: true });
  if (!resultContext) {
    cleanUpCanvas(resultCanvas);
    resultCanvas = null;
    throw new Error('Could not initialize download canvas.');
  }
  resultContext.imageSmoothingEnabled = false;
  resultContext.clearRect(0, 0, width, height);

  try {
    for (const tileKey of tileKeys) {
      const coords = tileKey.split(',').map(Number);
      if (coords.length < 4 || coords.some((value) => !Number.isFinite(value))) continue;
      const chunkBitmapSource = template.chunked?.[tileKey];
      const canReuseBitmap = typeof ImageBitmap !== 'undefined' && chunkBitmapSource instanceof ImageBitmap;
      let chunkBitmap = null;
      let shouldCloseBitmap = false;
      let chunkCanvas = null;
      try {
        if (canReuseBitmap) {
          chunkBitmap = chunkBitmapSource;
        } else if (template.chunkedBuffer?.[tileKey]) {
          const chunkBytes = template.getChunkBufferBytes?.(tileKey) ?? template.chunkedBuffer[tileKey];
          const chunkBlob = new Blob([chunkBytes], { type: 'image/png' });
          chunkBitmap = await createBitmapPreservingPixels(chunkBlob);
          shouldCloseBitmap = true;
        }
        if (!chunkBitmap) {
          const sampleData = await template.getChunkSamples?.(tileKey, { allowBitmapFallback: false });
          if (!sampleData) continue;
          const chunkImageData = resultContext.createImageData(sampleData.width, sampleData.height);
          for (let index = 0; index < sampleData.count; index++) {
            const deface = (sampleData.flags[index] & 1) === 1;
            if (deface && !keepDeface) continue;
            const targetIndex = (sampleData.y[index] * sampleData.width + sampleData.x[index]) * 4;
            chunkImageData.data[targetIndex] = deface ? TEMPLATE_DEFACE_RGB[0] : sampleData.r[index];
            chunkImageData.data[targetIndex + 1] = deface ? TEMPLATE_DEFACE_RGB[1] : sampleData.g[index];
            chunkImageData.data[targetIndex + 2] = deface ? TEMPLATE_DEFACE_RGB[2] : sampleData.b[index];
            chunkImageData.data[targetIndex + 3] = deface ? 255 : sampleData.a[index];
          }

          const chunkWorldX = coords[0] * TEMPLATE_TILE_SIZE + coords[2];
          const chunkWorldY = coords[1] * TEMPLATE_TILE_SIZE + coords[3];
          const offsetX = ((chunkWorldX - topLeftWorldX) % templateWorldWidth + templateWorldWidth) % templateWorldWidth;
          const offsetY = chunkWorldY - topLeftWorldY;
          resultContext.putImageData(chunkImageData, offsetX, offsetY);
          continue;
        }

        const chunkWidth = Math.max(1, Math.round(chunkBitmap.width / shreadSize));
        const chunkHeight = Math.max(1, Math.round(chunkBitmap.height / shreadSize));
        chunkCanvas = new OffscreenCanvas(chunkBitmap.width, chunkBitmap.height);
        const chunkContext = chunkCanvas.getContext('2d', { willReadFrequently: true });
        if (!chunkContext) continue;
        chunkContext.imageSmoothingEnabled = false;
        chunkContext.clearRect(0, 0, chunkBitmap.width, chunkBitmap.height);
        chunkContext.drawImage(chunkBitmap, 0, 0);
        const sourceData = new Uint8ClampedArray(chunkContext.getImageData(0, 0, chunkBitmap.width, chunkBitmap.height).data);
        const downsampleResult = await templateWorkerManager.runTask('downsampleChunk', {
          sourceData,
          sourceWidth: chunkBitmap.width,
          sourceHeight: chunkBitmap.height,
          chunkWidth,
          chunkHeight,
          shreadSize,
          shreadCenter,
        }, { transferList: [sourceData.buffer] }).catch(() => null);

        const chunkWorldX = coords[0] * TEMPLATE_TILE_SIZE + coords[2];
        const chunkWorldY = coords[1] * TEMPLATE_TILE_SIZE + coords[3];
        const offsetX = ((chunkWorldX - topLeftWorldX) % templateWorldWidth + templateWorldWidth) % templateWorldWidth;
        const offsetY = chunkWorldY - topLeftWorldY;
        if (downsampleResult?.pixelData instanceof Uint8ClampedArray) {
          resultContext.putImageData(new ImageData(downsampleResult.pixelData, chunkWidth, chunkHeight), offsetX, offsetY);
        }
      } finally {
        if (shouldCloseBitmap) {
          chunkBitmap?.close?.();
        }
        if (chunkCanvas) {
          cleanUpCanvas(chunkCanvas);
          chunkCanvas = null;
        }
      }
    }
    const blob = await resultCanvas.convertToBlob({ type: 'image/png' });
    return {
      blob,
      fileName: buildTemplateImageFileName(template),
    };
  } finally {
    cleanUpCanvas(resultCanvas);
    resultCanvas = null;
  }
};
/** The template's own image, top-left at its coords: the file it was made from when that is
 * still at hand, else put back together from its chunks (#deface pixels kept).
 * @since 0.87.165
 */
const resolveTemplateSourceImage = async (template) => {
  if (typeof Blob !== 'undefined' && template?.file instanceof Blob && template.file.size > 0) return template.file;
  const { blob } = await createTemplateImageBlob(template, { keepDeface: true });
  return blob;
};
/** Cuts again, once, every template whose chunks are off its tile grid (moved by a build before
 * 0.87.165), so the progress counts see all of its tiles.
 * @since 0.87.165
 */
const repairMisalignedTemplateChunks = async () => {
  const broken = [];
  let checked = 0;
  for (const template of templateManager.templatesArray ?? []) {
    const templateStore = templateManager.templatesJSON?.templates?.[template?.storageKey];
    if (!templateStore || templateStore.chunkGrid === 1) continue;
    let isBroken = false;
    try {
      isBroken = await templateManager.isTemplateChunkGridBroken(template);
    } catch (error) {
      consoleWarn(`Could not check the chunks of template "${template?.displayName}".`, error);
      continue;
    }
    if (isBroken) {
      broken.push(template);
    } else {
      templateStore.chunkGrid = 1;
      checked++;
    }
  }
  if (!broken.length) {
    if (checked) await templateManager.storeTemplates();
    return 0;
  }
  let repaired = 0;
  for (const template of broken) {
    try {
      const coords = normalizeTilePixelCoords(template.coords);
      if (!coords) continue;
      const file = await resolveTemplateSourceImage(template);
      templateManager.cancelActiveOverlayRender();
      templateManager.invalidateOverlayRasterCacheForTemplate(template.sortID);
      removeLayer(null, template.sortID);
      await templateManager.rebuildTemplateChunks(template, file, coords);
      repaired++;
      consoleLog(`Re-cut template "${template.displayName}" on its tile grid (it was moved by an older build).`);
    } catch (error) {
      consoleWarn(`Could not re-cut template "${template?.displayName}".`, error);
    }
  }
  if (repaired || checked) {
    await templateManager.storeTemplates();
  }
  if (repaired) {
    await templateManager.createOverlayOnMapVisibleFirst(null);
    forceRefreshTiles();
  }
  return repaired;
};
const downloadTemplateImage = async (templateOrStorageKey) => {
  const { blob, fileName } = await createTemplateImageBlob(templateOrStorageKey);
  triggerTemplateBlobDownload(blob, fileName);
  return { fileName };
};
const downloadTemplateImageBlob = async (blob, templateName) => {
  const fileName = buildTemplateImageFileName(templateName);
  triggerTemplateBlobDownload(blob, fileName);
  return { fileName };
};
const normalizeFlag = (value) => value === true || value === 'true' || value === 1 || value === '1';
const DEFAULT_REMOTE_TEMPLATE_STREAM = 'root';
const normalizeTemplateRemoteStream = (value) => {
  const text = String(value ?? '').trim().toLowerCase();
  return text || DEFAULT_REMOTE_TEMPLATE_STREAM;
};
const isWplaceDarkTheme = () => {
  const theme = String(document.documentElement?.dataset?.theme ?? '').toLowerCase();
  const skin = String(getPageFlag('data-rm-theme') ?? '').toLowerCase();
  return theme === 'dark' || skin === 'halloween';
};
const applyWplaceThemeState = () => {
  const mode = isWplaceDarkTheme() ? 'dark' : 'light';
  const overlay = document.getElementById('bm-overlay');
  if (overlay) {
    overlay.dataset.wplaceTheme = mode;
  }
  const notificationContainer = document.getElementById('bm-notification-container');
  if (notificationContainer) {
    notificationContainer.dataset.wplaceTheme = mode;
  }
};
const observeWplaceTheme = () => {
  const observer = new MutationObserver((mutations) => {
    if (!mutations.some(mutation => mutation.type === 'attributes')) return;
    applyWplaceThemeState();
    // The "wplace" layout theme takes its colours from wplace's own tokens, which change with its
    // light/dark mode and standard/pixel UI. Floating windows hold a computed copy of the overlay's
    // --bm-* values, so have them re-read it.
    if (document.getElementById('bm-overlay')?.dataset.layoutTheme === 'wplace') {
      document.dispatchEvent(new CustomEvent('bm-layout-theme-changed', { detail: { layoutTheme: 'wplace' } }));
    }
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-game-ui', 'data-standard-ui'] });
  // RusMarble's own skin flag is a page flag on <body> (see setPageFlag in utils.js).
  void waitForBody().then(() => observer.observe(document.body, { attributes: true, attributeFilter: ['data-rm-theme'] }));
  applyWplaceThemeState();
};

const waitForBody = () => {
  if (document.body) return Promise.resolve();
  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      if (document.body) {
        observer.disconnect();
        resolve();
      }
    });
    observer.observe(document.documentElement, { childList: true });
  });
};

/** Writes (or clears) the inline `--bm-*` properties backing the custom theme.
 *
 * The named themes are static CSS blocks; "custom" has no stylesheet of its own,
 * so its palette is applied as inline custom properties on the same elements.
 * Inline properties are cleared whenever another theme is active, otherwise they
 * would keep overriding that theme's block.
 *
 * @param {string} theme - The normalized layout theme.
 * @param {object} [colorsOverride] - A palette to apply instead of the stored one (live preview).
 * @since 0.87.76
 */
/** The elements carrying the inline `--bm-*` palette, plus any live preview target. */
const getCustomThemeTargets = (extraTarget = null) => [
  document.getElementById('bm-overlay'),
  document.getElementById('bm-notification-container'),
  extraTarget,
].filter(Boolean);

/** Property-name lists are constant, so compute them once rather than per call. */
let customThemeVarNamesCache = null;
const getCustomThemeVarNames = () => {
  if (!customThemeVarNamesCache) {
    const defaults = getDefaultCustomTheme();
    customThemeVarNamesCache = {
      overlay: buildCustomThemeCssVars(defaults).map(([property]) => property),
      site: buildCustomThemeSiteVars(defaults).map(([property]) => property),
    };
  }
  return customThemeVarNamesCache;
};

const applyCustomThemeVars = (theme, colorsOverride = null, options = {}) => {
  const { extraTarget = null, applyToSite = null } = options;
  const targets = getCustomThemeTargets(extraTarget);
  if (!targets.length) return;
  const names = getCustomThemeVarNames();
  // wplace's tokens are overridden on <body> (inherited by the whole UI), not inline on <html>.
  const root = document.body;

  if (theme !== CUSTOM_LAYOUT_THEME) {
    for (const target of targets) {
      for (const property of names.overlay) { target.style.removeProperty(property); }
    }
    for (const property of names.site) { root?.style.removeProperty(property); }
    return;
  }

  const colors = colorsOverride ?? templateManager?.getCustomTheme?.();
  for (const target of targets) {
    for (const [property, propertyValue] of buildCustomThemeCssVars(colors)) {
      target.style.setProperty(property, propertyValue);
    }
  }

  const siteEnabled = applyToSite ?? templateManager?.getCustomThemeApplyToSite?.() ?? false;
  if (siteEnabled) {
    for (const [property, propertyValue] of buildCustomThemeSiteVars(colors)) {
      root?.style.setProperty(property, propertyValue);
    }
  } else {
    for (const property of names.site) { root?.style.removeProperty(property); }
  }
};

/** Writes a single token's property, the hot path while dragging a color picker.
 *
 * A full `applyCustomThemeVars()` pass rewrites ~45 properties across three
 * elements and, via the `bm-layout-theme-changed` event, makes every floating
 * panel re-run a `getComputedStyle` sweep. At one event per pointer move that is
 * what made the picker crawl, so a single-token edit touches only its own
 * property.
 *
 * @param {object} token - The token descriptor being edited.
 * @param {string} colorValue - The new `#rrggbbaa` value.
 * @param {HTMLElement|null} extraTarget - Additional element to update (the editor panel).
 * @param {boolean} applyToSite - Whether wplace's own tokens are being written.
 * @since 0.87.76
 */
const previewCustomThemeToken = (token, colorValue, extraTarget = null, applyToSite = false) => {
  if (!token) return;
  const css = customThemeColorToCss(colorValue);
  if (token.cssVar) {
    for (const target of getCustomThemeTargets(extraTarget)) {
      target.style.setProperty(token.cssVar, css);
    }
  } else if (token.key === 'drag-dot') {
    const value = `radial-gradient(circle at 3px 3px, ${css} 0 1.6px, transparent 1.6px)`;
    for (const target of getCustomThemeTargets(extraTarget)) {
      target.style.setProperty(CUSTOM_THEME_DRAG_BG_VAR, value);
    }
  }
  if (token.siteVar && applyToSite) {
    document.body?.style.setProperty(token.siteVar, css);
  }
};

const applyLayoutTheme = (value) => {
  const overlay = document.getElementById('bm-overlay');
  if (!overlay) return;
  const nextTheme = normalizeLayoutTheme(value);
  overlay.dataset.layoutTheme = nextTheme;
  // Floating windows live outside #bm-overlay, so the "wplace" theme's shape rules key off a page
  // flag on <body>. Not `bm-` prefixed: the CSS mangler would rename it in the stylesheet only.
  setPageFlag('data-rm-layout-theme', nextTheme);
  // overlayModern.css: the layout shared by every theme except "wplace", which copies wplace's own.
  setPageFlag('data-rm-modern', nextTheme !== 'wplace');
  syncSiteSkin(); // the Halloween layout theme also skins wplace's UI
  applyWplaceThemeState();
  const notificationContainer = document.getElementById('bm-notification-container');
  if (notificationContainer) {
    notificationContainer.dataset.layoutTheme = nextTheme;
  }
  applyCustomThemeVars(nextTheme);
  const themeSelect = document.getElementById('bm-layout-theme');
  if (themeSelect) themeSelect.value = nextTheme;
  syncThemePicker(themeSelect);
  document.dispatchEvent(new CustomEvent('bm-layout-theme-changed', { detail: { layoutTheme: nextTheme } }));
};

/** Reads a built-in layout theme's palette out of the live stylesheet, as custom-theme tokens.
 *
 * Built-in themes are `#bm-overlay[data-layout-theme="x"]` blocks layered over the base
 * `#bm-overlay` rule (and the same for `#bm-notification-container`), so the palette is the base
 * values overridden by the theme's own. Reading the CSSOM rather than duplicating the colours here
 * keeps the editor's "Start from" in sync with overlay.css. The selector and `--bm-*` literals are
 * rewritten by the CSS mangler together with the stylesheet, so they still match after mangling.
 *
 * A theme that also has a wplace skin (`body[data-rm-theme="x"]`, e.g. Halloween) contributes
 * that skin's daisyUI `--color-*` values too, as the wplace-UI tokens.
 *
 * @param {string} theme - A layout theme key other than `custom`.
 * @returns {Record<string, string>} Token key -> `#rrggbbaa`, only for tokens the theme defines.
 */
const getBuiltInThemePalette = (theme) => {
  const targets = [
    { base: '#bm-overlay', themed: `#bm-overlay[data-layout-theme="${theme}"]` },
    { base: '#bm-notification-container', themed: `#bm-notification-container[data-layout-theme="${theme}"]` },
  ];
  const values = new Map();
  const siteValues = new Map();
  const skinSelector = `body[data-rm-theme="${theme}"]`;
  for (const target of [...targets, { site: true, base: skinSelector, themed: skinSelector }]) {
    const into = target.site ? siteValues : values;
    for (const wanted of [target.base, target.themed]) {
      for (const sheet of Array.from(document.styleSheets)) {
        let rules;
        try { rules = sheet.cssRules; } catch (_) { continue; } // cross-origin sheet
        for (const rule of Array.from(rules || [])) {
          if (!rule.selectorText || !rule.style) continue;
          const selectors = rule.selectorText.split(',').map((part) => part.trim().replace(/'/g, '"'));
          if (!selectors.includes(wanted)) continue;
          for (let i = 0; i < rule.style.length; i++) {
            const name = rule.style[i];
            if (name.startsWith('--')) into.set(name, rule.style.getPropertyValue(name).trim());
          }
        }
      }
    }
  }
  // Named colours ("lightgray") aren't understood by the token parser; let the browser resolve them.
  const probe = document.createElement('span');
  const resolveColor = (raw, fallback) => {
    const direct = normalizeCustomThemeColor(raw, '');
    if (direct) return direct;
    probe.style.color = '';
    probe.style.color = raw;
    if (!probe.style.color) return fallback;
    document.body.appendChild(probe);
    const computed = getComputedStyle(probe).color;
    probe.remove();
    const parsed = normalizeCustomThemeColor(computed, '');
    if (parsed) return parsed;
    // `color-mix()` (the "wplace" theme) computes to `color(srgb …)`, which the parser can't read.
    // Paint it and read the pixel back.
    try {
      const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');
      ctx.fillStyle = computed;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return normalizeCustomThemeColor(`rgba(${r}, ${g}, ${b}, ${a / 255})`, fallback);
    } catch (_) {
      return fallback;
    }
  };
  const palette = {};
  for (const token of CUSTOM_THEME_TOKENS) {
    if (token.siteVar) {
      const raw = siteValues.get(token.siteVar);
      const color = raw ? resolveColor(raw, '') : '';
      if (color) palette[token.key] = color;
      continue;
    }
    if (!token.cssVar) continue;
    const raw = values.get(token.cssVar);
    if (!raw) continue;
    const color = resolveColor(raw, '');
    if (color) palette[token.key] = color;
  }
  // The drag handle dots are composed into `--bm-drag-bg`; take the gradient's first colour.
  const dragBg = values.get(CUSTOM_THEME_DRAG_BG_VAR) || '';
  const dot = dragBg.match(/(rgba?\([^)]*\)|#[0-9a-f]{3,8}\b)/i);
  if (dot) {
    const color = resolveColor(dot[1], '');
    if (color) palette['drag-dot'] = color;
  }
  return palette;
};

/** The uploaded UI font file (`{name, dataUrl}`), read from GM storage once. */
let uiFontFile = null;
let uiFontFileLoaded = null;
const loadUiFontFile = () => {
  uiFontFileLoaded ??= GM.getValue(UI_FONT_FILE_STORAGE_KEY, '')
    .then((raw) => {
      try { uiFontFile = raw ? JSON.parse(raw) : null; } catch (_) { uiFontFile = null; }
      return uiFontFile;
    })
    .catch(() => null);
  return uiFontFileLoaded;
};

/** Applies a UI font choice to the live page (RusMarble windows, optionally wplace too).
 *
 * The family goes into `--rm-ui-font` on <body>, which overlay.css reads behind the
 * `data-rm-ui-font` / `data-rm-site-font` page flags. Neither name is `bm-` prefixed, so the CSS
 * mangler leaves both alone. An uploaded file is registered with its own `@font-face`.
 *
 * @param {object} font - `{source, family, applyToSite}`
 * @param {object|null} file - The uploaded file, used when `font.source === 'file'`.
 */
const applyUiFont = (font, file = uiFontFile) => {
  const root = document.body;
  if (!root) {
    void waitForBody().then(() => applyUiFont(font, file));
    return;
  }
  const normalized = normalizeUiFont(font);
  let faceStyle = document.getElementById('rm-ui-font-face');
  const faceCss = normalized.source === 'file' ? buildUiFontFaceCss(file) : '';
  if (faceCss) {
    if (!faceStyle) {
      faceStyle = document.createElement('style');
      faceStyle.id = 'rm-ui-font-face';
      document.head.appendChild(faceStyle);
    }
    if (faceStyle.textContent !== faceCss) faceStyle.textContent = faceCss;
  } else {
    faceStyle?.remove();
  }
  const family = (normalized.source === 'file' && !faceCss) ? '' : buildUiFontFamily(normalized);
  if (family) {
    root.style.setProperty('--rm-ui-font', family);
  } else {
    root.style.removeProperty('--rm-ui-font');
  }
  setPageFlag('data-rm-ui-font', !!family);
  setPageFlag('data-rm-site-font', !!family && normalized.applyToSite);
  balanceUiFont(normalized, file, family);
};

/** Re-registers the chosen bundled/uploaded font with ascent/descent overrides that centre its
 * text vertically (see measureBalancedFontMetrics). Async, so applyUiFont paints the plain font
 * first; a newer applyUiFont call makes a pending one drop its result. System fonts are left as
 * they are: no file to build a face from, and their metrics are normally sane. */
let uiFontBalanceSeq = 0;
const balanceUiFont = (normalized, file, family) => {
  const seq = ++uiFontBalanceSeq;
  if (!family) return;
  let url = '';
  if (normalized.source === 'file') url = String(file?.dataUrl ?? '');
  else if (normalized.source === 'bundled') url = BUNDLED_FONTS.find((font) => font.family === normalized.family)?.url || '';
  if (!url) return;
  measureBalancedFontMetrics(url).then((metrics) => {
    if (seq !== uiFontBalanceSeq || !metrics) return;
    const faceStyle = document.getElementById('rm-ui-font-face') || document.head.appendChild(Object.assign(document.createElement('style'), { id: 'rm-ui-font-face' }));
    if (normalized.source === 'file') {
      // Replace the plain face in place: same family name, so --rm-ui-font stays as it is.
      faceStyle.textContent = buildBalancedFontFaceCss(UI_FONT_FILE_FAMILY, url, metrics);
    } else {
      faceStyle.textContent = buildBalancedFontFaceCss(UI_FONT_BALANCED_FAMILY, url, metrics);
      document.body?.style.setProperty('--rm-ui-font', `"${UI_FONT_BALANCED_FAMILY}", ${family}`);
    }
  });
};

/** Redraws the font chips in the settings from the stored choice. */
const refreshFontPicker = () => {
  const label = document.getElementById('rm-font-label');
  if (label) label.textContent = t('settings.font.label');
  syncFontPicker(document.getElementById('rm-font-picker'), {
    t,
    font: templateManager?.getUiFont?.(),
    onPick: async (font) => {
      await templateManager.setUiFont(font);
      applyUiFont(font, font.source === 'file' ? await loadUiFontFile() : null);
      refreshFontPicker();
    },
  });
};

/** Applies a whole palette to the live UI without persisting it (editor preview).
 *
 * Used for bulk changes (open, import, reset, toggling the site option) - not
 * for per-pointer-move edits, which go through `previewCustomThemeToken`.
 */
const previewCustomTheme = (colors, options = {}) => {
  applyCustomThemeVars(CUSTOM_LAYOUT_THEME, colors, options);
  document.dispatchEvent(new CustomEvent('bm-layout-theme-changed', { detail: { layoutTheme: CUSTOM_LAYOUT_THEME } }));
};

// Safe mode reaches the injected page script through the script tag's `bm-safe-mode` attribute,
// localStorage and SAFE_MODE_MESSAGE_TYPE messages. It used to be mirrored onto <html> as
// `data-bm-safe-mode` too, which FingerprintJS Pro collects (see setPageFlag in utils.js).
function readInjectedSafeModeBootstrap() {
  try {
    const storedValue = window.localStorage?.getItem(INJECTED_SAFE_MODE_STORAGE_KEY);
    if (storedValue === '1' || storedValue === 'true') {
      return 'true';
    }
    if (storedValue === '0' || storedValue === 'false') {
      return 'false';
    }
  } catch (_) {}
  return 'false';
}

function setInjectedSafeModeState(enabled, { broadcast = true } = {}) {
  try {
    window.localStorage?.setItem(INJECTED_SAFE_MODE_STORAGE_KEY, enabled ? '1' : '0');
  } catch (_) {}
  if (broadcast) {
    window.postMessage({
      source: 'blue-marble',
      type: SAFE_MODE_MESSAGE_TYPE,
      enabled: enabled === true
    }, '*');
  }
}

/** Injects code into the client
 * This code will execute outside of TamperMonkey's sandbox
 * @param {*} callback - The code to execute
 * @since 0.11.15
 */
function inject(callback) {
    const script = document.createElement('script');
    script.setAttribute('bm-name', name); // Passes in the name value
    script.setAttribute('bm-cStyle', consoleStyle); // Passes in the console style value
    script.setAttribute('bm-safe-mode', readInjectedSafeModeBootstrap());
    script.setAttribute('bm-safe-mode-storage-key', INJECTED_SAFE_MODE_STORAGE_KEY);
    script.textContent = `(${callback})();`;
    // script.textContent = `setTimeout(${callback}, 1000);`; // For debugging the case when there is delay when starting the script
    document.documentElement?.appendChild(script);
    script.remove();
}

function gmRequest(url, responseType = "json") {
  return new Promise((resolve, reject) => {
    GM_xmlhttpRequest({
      method: "GET",
      url,
      responseType,
      onload: (response) => resolve(response),
      onerror: (err) => reject(err)
    });
  });
}
function parseJsonResponse(response, fallback = {}) {
  const emptyFallback = fallback ?? {};
  if (!response) return emptyFallback;
  const raw = response.response ?? response.responseText;
  if (raw && typeof raw === 'object') {
    return raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return emptyFallback;
    try {
      return JSON.parse(trimmed);
    } catch (_) {
      return emptyFallback;
    }
  }
  return emptyFallback;
}

let notificationPollId = null;
let notificationRotateId = null;
let notificationQueue = [];
let notificationCurrent = null;
const NOTIFICATION_SHOWN_STORAGE_KEY = 'bmNotificationShownIds';
const NOTIFICATION_SHOWN_MAX = 500;
const notificationShownIds = new Set();
let notificationShownList = [];
let notificationShownInitPromise = null;
let overlayBuildInFlight = false;

function ensureMapCommentsManager() {
  if (isSafeModeActive()) return null;
  if (mapCommentManager) return mapCommentManager;
  try {
    mapCommentManager = createMapCommentManager();
  } catch (error) {
    mapCommentManager = null;
    consoleWarn('Map comments initialization failed; chat will continue without map comments.', error);
  }
  return mapCommentManager;
}

function destroyMapCommentsManager() {
  if (!mapCommentManager) return;
  try {
    mapCommentManager['destroy']?.();
  } catch (error) {
    consoleWarn('Failed to destroy map comments manager.', error);
  }
  mapCommentManager = null;
}

function ensureHqTemplateManager() {
  if (isSafeModeActive()) return null;
  if (hqTemplateManager) return hqTemplateManager;
  try {
    hqTemplateManager = createHqTemplateManager({
      getLanguage: () => currentLayoutLanguage,
      // Resolved lazily: the HQ manager can be created before templateSync exists.
      remote: {
        listEntries: () => templateSync.fetchRemoteTemplateEntries(),
        fetchFile: (templateName, stream) => templateSync.fetchRemoteTemplateFile(templateName, stream),
      },
    });
  } catch (error) {
    hqTemplateManager = null;
    consoleWarn('Headquarters template overlay initialization failed.', error);
  }
  return hqTemplateManager;
}

function destroyHqTemplateManager() {
  if (!hqTemplateManager) return;
  try {
    hqTemplateManager['destroy']?.();
  } catch (error) {
    consoleWarn('Failed to destroy headquarters template overlay.', error);
  }
  hqTemplateManager = null;
}

function setMapCommentsEnabled(enabled) {
  const manager = ensureMapCommentsManager();
  if (!manager) return;
  try {
    manager['setVisible']?.(Boolean(enabled));
  } catch (error) {
    consoleWarn('Failed to toggle map comments visibility.', error);
  }
}

let cachedArchiveBackgroundVersion = null;
let cachedArchiveBackgroundVersionAt = 0;
/** The archive publishes a new version once a day; re-check periodically so long-lived
 * tabs don't stay pinned to the version resolved at page load.
 * @since 0.87.71
 */
const ARCHIVE_VERSION_CACHE_MS = 30 * 60 * 1000;

function gmRequestWithTimeout(url, responseType, timeoutMs) {
  return new Promise((resolve, reject) => {
    const onTimeout = () => reject(new Error(`gmRequest timed out for ${url}`));
    GM_xmlhttpRequest({
      method: 'GET',
      url,
      responseType,
      timeout: timeoutMs,
      onload: resolve,
      onerror: (err) => reject(new Error(`gmRequest error for ${url}: ${err?.statusText || err}`)),
      ontimeout: onTimeout,
      onabort: () => reject(new Error(`gmRequest aborted for ${url}`)),
    });
  });
}

async function fetchLatestArchiveVersion() {
  const isFresh = Date.now() - cachedArchiveBackgroundVersionAt < ARCHIVE_VERSION_CACHE_MS;
  if (cachedArchiveBackgroundVersion && isFresh) return cachedArchiveBackgroundVersion;
  try {
    const response = await gmRequestWithTimeout(`${TEMPLATE_ARCHIVE_BASE_URL}/`, 'text', 15000);
    const html = String(response?.responseText || response?.response || '');
    const listMatch = html.match(/const\s+WPLACE_VERSIONS\s*=\s*\[([\s\S]*?)\];/);
    if (!listMatch) { consoleWarn('[archive bg] WPLACE_VERSIONS not found in index page'); return null; }
    const entryRegex = /\{[^{}]*version:\s*['"]([^'"]+)['"][^{}]*\}/g;
    let lastVersion = null, match;
    while ((match = entryRegex.exec(listMatch[1])) !== null) lastVersion = String(match[1]).trim();
    if (!lastVersion) { consoleWarn('[archive bg] version list was empty'); return null; }
    cachedArchiveBackgroundVersion = lastVersion;
    cachedArchiveBackgroundVersionAt = Date.now();
    return lastVersion;
  } catch (err) {
    consoleWarn('[archive bg] failed to fetch archive index:', err?.message || err);
    return cachedArchiveBackgroundVersion; // fall back to the last known version, if any
  }
}

async function applyArchiveBackground(enabled) {
  if (!enabled) {
    doAfterMapFound(() => {
      const map = resolveTemplateOverlayMapInstance();
      if (map) applyArchiveBgLayerToMap(map, null);
    });
    return;
  }
  const version = await fetchLatestArchiveVersion();
  if (!version) { consoleWarn('[archive bg] no archive version resolved, aborting'); return; }
  const tileUrl = `https://wplace.eralyon.net/tiles/${version}/{z}/{x}/{y}.png`;
  doAfterMapFound(() => {
    const map = resolveTemplateOverlayMapInstance();
    if (!map) return;
    applyArchiveBgLayerToMap(map, tileUrl);
  });
}

function setMapCommentsVisibleForReport(visible) {
  if (!mapCommentManager) return;
  try {
    mapCommentManager['setVisible']?.(Boolean(visible));
  } catch (error) {
    consoleWarn('Failed to set report-time map comments visibility.', error);
  }
}

function applyReportCommentsHidden() {
  if (reportCommentsState.isApplied) return;
  reportCommentsState.isApplied = true;
  setMapCommentsVisibleForReport(false);
  const chatDetails = document.getElementById('bm-contain-chat');
  if (chatDetails) {
    reportCommentsState.chatDisplayBeforeHide = chatDetails.style.display;
    chatDetails.style.display = 'none';
  }
}

function clearReportCommentsHidden() {
  if (!reportCommentsState.isApplied) return;
  reportCommentsState.isApplied = false;
  const mapCommentsEnabled = templateManagerRef?.isMapCommentsEnabled?.() ?? true;
  setMapCommentsVisibleForReport(mapCommentsEnabled);
  const chatDetails = document.getElementById('bm-contain-chat');
  if (chatDetails) {
    const chatShouldBeVisible = !(templateManagerRef?.isChatDisabled?.() ?? false);
    chatDetails.style.display = chatShouldBeVisible
      ? (reportCommentsState.chatDisplayBeforeHide ?? '')
      : 'none';
  }
  reportCommentsState.chatDisplayBeforeHide = null;
}

function syncReportCommentsHiddenState() {
  const shouldHide = reportCommentsState.clickActive
    || reportCommentsState.reportModalOpen
    || reportCommentsState.postSendHold
    || reportCommentsState.requestCount > 0;
  if (shouldHide) {
    applyReportCommentsHidden();
  } else {
    clearReportCommentsHidden();
  }
}

function markReportSubmitClicked() {
  ensureReportModalObserver();
  reportCommentsState.clickActive = true;
  if (reportCommentsState.clickTimer) {
    clearTimeout(reportCommentsState.clickTimer);
  }
  reportCommentsState.clickTimer = setTimeout(() => {
    reportCommentsState.clickTimer = null;
    reportCommentsState.clickActive = false;
    updateReportModalState();
    syncReportCommentsHiddenState();
  }, REPORT_CLICK_FALLBACK_MS);
  updateReportModalState();
  syncReportCommentsHiddenState();
}

function markReportSubmitCancelled() {
  if (reportCommentsState.clickTimer) {
    clearTimeout(reportCommentsState.clickTimer);
    reportCommentsState.clickTimer = null;
  }
  reportCommentsState.clickActive = false;
  reportCommentsState.reportModalOpen = false;
  updateReportModalState();
  syncReportCommentsHiddenState();
}

function clearReportPostSendHold() {
  if (reportCommentsState.postSendTimer) {
    clearTimeout(reportCommentsState.postSendTimer);
    reportCommentsState.postSendTimer = null;
  }
  reportCommentsState.postSendHold = false;
}

function startReportPostSendHold() {
  clearReportPostSendHold();
  reportCommentsState.postSendHold = true;
  reportCommentsState.postSendTimer = setTimeout(() => {
    reportCommentsState.postSendTimer = null;
    reportCommentsState.postSendHold = false;
    syncReportCommentsHiddenState();
  }, REPORT_POST_SEND_HIDE_MS);
}

function markReportRequestStarted() {
  clearReportPostSendHold();
  if (reportCommentsState.clickActive) {
    reportCommentsState.clickActive = false;
    if (reportCommentsState.clickTimer) {
      clearTimeout(reportCommentsState.clickTimer);
      reportCommentsState.clickTimer = null;
    }
  }
  reportCommentsState.requestCount += 1;
  syncReportCommentsHiddenState();
}

function markReportRequestFinished() {
  if (reportCommentsState.requestCount > 0) {
    reportCommentsState.requestCount -= 1;
  }
  updateReportModalState();
  if (reportCommentsState.requestCount === 0) {
    startReportPostSendHold();
  }
  syncReportCommentsHiddenState();
}

function getReportControlContext(control) {
  const dialog = control.closest('[role="dialog"],[aria-modal="true"],dialog');
  const formAction = control.closest('form')?.getAttribute('action') || '';
  return [
    control.textContent,
    control.getAttribute('value'),
    control instanceof HTMLInputElement ? control.value : '',
    control.getAttribute('aria-label'),
    control.getAttribute('title'),
    control.getAttribute('name'),
    control.id,
    control.className,
    formAction,
    dialog?.textContent,
    dialog?.getAttribute?.('aria-label'),
    dialog?.id,
    dialog?.className
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

function isReportDialogElement(dialogElement) {
  if (!(dialogElement instanceof HTMLElement)) return false;
  const combined = [
    dialogElement.textContent,
    dialogElement.getAttribute('aria-label'),
    dialogElement.id,
    dialogElement.className
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return combined.includes('report user') || combined.includes('/report-user');
}

function updateReportModalState() {
  const dialogs = Array.from(document.querySelectorAll('[role="dialog"],[aria-modal="true"],dialog'));
  reportCommentsState.reportModalOpen = dialogs.some(isReportDialogElement);
}

function queueReportModalStateUpdate() {
  if (reportModalStateCheckQueued) return;
  reportModalStateCheckQueued = true;
  requestAnimationFrame(() => {
    reportModalStateCheckQueued = false;
    updateReportModalState();
    syncReportCommentsHiddenState();
  });
}

function ensureReportModalObserver() {
  if (reportCommentsState.reportModalObserver) return;
  const root = document.body || document.documentElement;
  if (!root) return;
  reportCommentsState.reportModalObserver = new MutationObserver(() => {
    queueReportModalStateUpdate();
  });
  reportCommentsState.reportModalObserver.observe(root, {
    childList: true,
    subtree: true
  });
  updateReportModalState();
}

function isReportSubmitControl(target) {
  if (!(target instanceof Element)) return false;
  const control = target.closest('button,input[type="submit"],input[type="button"]');
  if (!(control instanceof HTMLElement)) return false;
  const formAction = control.closest('form')?.getAttribute('action') || '';
  if (String(formAction).toLowerCase().includes('/report-user')) {
    return true;
  }
  const combined = getReportControlContext(control);
  return combined.includes('report') && (combined.includes('send') || combined.includes('submit'));
}

function isReportOpenControl(target) {
  if (!(target instanceof Element)) return false;
  const control = target.closest('button,input[type="button"]');
  if (!(control instanceof HTMLElement)) return false;
  const combined = getReportControlContext(control);
  return combined.includes('report user');
}

function isReportCancelControl(target) {
  if (!(target instanceof Element)) return false;
  const control = target.closest('button,input[type="button"]');
  if (!(control instanceof HTMLElement)) return false;
  const combined = getReportControlContext(control);
  const isCancel = combined.includes('cancel') || combined.includes('close');
  const isReportContext = combined.includes('report') || combined.includes('/report-user');
  return isCancel && isReportContext;
}

function loadNotificationShownIds() {
  if (notificationShownInitPromise) return notificationShownInitPromise;
  notificationShownInitPromise = GM.getValue(NOTIFICATION_SHOWN_STORAGE_KEY, '[]')
    .then((raw) => {
      let list = [];
      try {
        list = Array.isArray(raw) ? raw : JSON.parse(raw ?? '[]');
      } catch (_) {
        list = [];
      }
      if (!Array.isArray(list)) return;
      notificationShownList = list
        .map((id) => normalizeNotificationId(id))
        .filter((id) => id);
      notificationShownList.forEach((id) => notificationShownIds.add(id));
    })
    .catch(() => {});
  return notificationShownInitPromise;
}

function persistNotificationShownIds() {
  if (notificationShownList.length > NOTIFICATION_SHOWN_MAX) {
    notificationShownList = notificationShownList.slice(-NOTIFICATION_SHOWN_MAX);
  }
  try {
    GM.setValue(NOTIFICATION_SHOWN_STORAGE_KEY, JSON.stringify(notificationShownList));
  } catch (_) {}
}

function normalizeNotificationId(id) {
  return id === undefined || id === null ? null : String(id);
}

setInjectedSafeModeState(readInjectedSafeModeBootstrap() === 'true', { broadcast: false });

function trackNotificationShown(id) {
  const normalized = normalizeNotificationId(id);
  if (!normalized) return;
  if (notificationShownIds.has(normalized)) return;
  notificationShownIds.add(normalized);
  notificationShownList.push(normalized);
  persistNotificationShownIds();
}

function appendLinkedText(target, rawText, options = {}) {
  const { enableTeleport = false, shortenWplace = true } = options;
  const text = String(rawText ?? '');
  target.textContent = '';
  const urlRegex = /https?:\/\/[^\s)]+/g;
  let lastIndex = 0;
  let hasMatch = false;
  for (const match of text.matchAll(urlRegex)) {
    hasMatch = true;
    const matchText = match[0];
    const matchIndex = match.index ?? 0;
    if (matchIndex > lastIndex) {
      target.appendChild(document.createTextNode(text.slice(lastIndex, matchIndex)));
    }
    const link = document.createElement('a');
    let linkLabel = matchText;
    let parsedCoords = null;
    try {
      const parsed = new URL(matchText);
      if (shortenWplace && parsed.hostname.endsWith('wplace.live')) {
        const lat = Number(parsed.searchParams.get('lat'));
        const lng = Number(parsed.searchParams.get('lng'));
        const zoom = Number(parsed.searchParams.get('zoom'));
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          parsedCoords = {
            lat,
            lng,
            zoom: Number.isFinite(zoom) ? zoom : null
          };
          const shortLat = lat.toFixed(3);
          const shortLng = lng.toFixed(3);
          linkLabel = `wplace@${shortLat},${shortLng}`;
        }
      }
    } catch (_) {}
    link.href = matchText;
    link.textContent = linkLabel;
    link.title = matchText;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    if (enableTeleport && parsedCoords) {
      link.dataset.lat = String(parsedCoords.lat);
      link.dataset.lng = String(parsedCoords.lng);
      if (Number.isFinite(parsedCoords.zoom)) {
        link.dataset.zoom = String(parsedCoords.zoom);
      }
      link.addEventListener('click', (event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.button === 1) {
          return;
        }
        event.preventDefault();
        const lat = Number(link.dataset.lat);
        const lng = Number(link.dataset.lng);
        const zoom = Number(link.dataset.zoom);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
        doAfterMapFound(async () => {
          await teleportToGeoCoords(lat, lng);
          if (Number.isFinite(zoom)) {
            setZoom(zoom);
          }
        });
      });
    }
    target.appendChild(link);
    lastIndex = matchIndex + matchText.length;
  }
  if (!hasMatch) {
    target.textContent = text;
    return;
  }
  if (lastIndex < text.length) {
    target.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
}

function ensureNotificationContainer() {
  let container = document.getElementById('bm-notification-container');
  if (container) return container;
  container = document.createElement('div');
  container.id = 'bm-notification-container';
  container.style.display = 'none';
  container.dataset.layoutTheme = normalizeLayoutTheme(templateManager?.getLayoutTheme?.());
  const card = document.createElement('div');
  card.id = 'bm-notification';
  const close = document.createElement('button');
  close.id = 'bm-notification-close';
  close.type = 'button';
  close.textContent = '×';
  close.title = 'Dismiss notification';
  close.addEventListener('click', () => {
    notificationCurrent = null;
    if (notificationQueue.length) {
      showNextNotification();
    } else {
      hideNotification();
      stopNotificationRotation();
    }
  });
  const text = document.createElement('span');
  text.id = 'bm-notification-text';
  const meta = document.createElement('span');
  meta.id = 'bm-notification-meta';
  card.appendChild(close);
  card.appendChild(text);
  card.appendChild(meta);
  container.appendChild(card);
  document.body?.appendChild(container);
  return container;
}

function renderNotification(notification) {
  const container = ensureNotificationContainer();
  const textEl = container.querySelector('#bm-notification-text');
  const metaEl = container.querySelector('#bm-notification-meta');
  if (!textEl || !metaEl) return;
  appendLinkedText(textEl, notification?.text ?? '', { enableTeleport: true, shortenWplace: true });
  const createdBy = notification?.created_by ? String(notification.created_by) : '';
  const createdAtRaw = notification?.created_at ? String(notification.created_at) : '';
  let createdAt = '';
  if (createdAtRaw) {
    const parsed = new Date(createdAtRaw);
    if (!Number.isNaN(parsed.getTime())) {
      createdAt = parsed.toLocaleString();
    }
  }
  const metaParts = [];
  if (createdBy) metaParts.push(`by ${createdBy}`);
  if (createdAt) metaParts.push(createdAt);
  if (metaParts.length > 0) {
    metaEl.textContent = metaParts.join(' • ');
    metaEl.style.display = 'block';
  } else {
    metaEl.textContent = '';
    metaEl.style.display = 'none';
  }
  container.style.display = 'flex';
}

function hideNotification() {
  const container = document.getElementById('bm-notification-container');
  if (container) {
    container.style.display = 'none';
  }
}

function showNextNotification() {
  if (!notificationQueue.length) {
    notificationCurrent = null;
    hideNotification();
    stopNotificationRotation();
    return;
  }
  const current = notificationQueue.shift();
  notificationCurrent = current;
  trackNotificationShown(current?.id);
  renderNotification(current);
}

function startNotificationRotation() {
  if (notificationRotateId) return;
  notificationRotateId = setInterval(showNextNotification, NOTIFICATION_ROTATE_MS);
  showNextNotification();
}

function stopNotificationRotation() {
  if (notificationRotateId) {
    clearInterval(notificationRotateId);
    notificationRotateId = null;
  }
}

async function fetchNotifications() {
  try {
    const response = await gmRequest(`${TEMPLATE_SYNC_BASE_URL}/notifications`, "json");
    const data = parseJsonResponse(response, {});
    const list = Array.isArray(data?.notifications) ? data.notifications : [];
    const cleaned = list.filter(item => item && item.text && item.id !== undefined && item.id !== null);
    const queuedIds = new Set(
      notificationQueue
        .map(item => normalizeNotificationId(item?.id))
        .filter(id => id)
    );
    const currentId = normalizeNotificationId(notificationCurrent?.id);
    let added = 0;
    for (const item of cleaned) {
      const id = normalizeNotificationId(item.id);
      if (!id) continue;
      if (id === currentId) continue;
      if (notificationShownIds.has(id)) continue;
      if (queuedIds.has(id)) continue;
      notificationQueue.push(item);
      queuedIds.add(id);
      added += 1;
    }
    if (notificationQueue.length) {
      startNotificationRotation();
      if (!notificationCurrent && added > 0) {
        showNextNotification();
      }
    } else if (!notificationCurrent) {
      hideNotification();
      stopNotificationRotation();
    }
  } catch (_) {
    // Ignore polling errors to avoid noisy UI
  }
}

function startNotificationPolling() {
  if (notificationPollId) return;
  loadNotificationShownIds()
    .finally(() => {
      if (notificationPollId) return;
      notificationPollId = setInterval(fetchNotifications, NOTIFICATION_POLL_MS);
      fetchNotifications();
    });
}

function initChat() {
  if (!isSafeModeActive() && templateManager.isMapCommentsEnabled()) {
    ensureMapCommentsManager();
  }
  const CHAT_USER_COLORS_STORAGE_KEY = 'bmChatUserColors';
  const CHAT_LAST_READ_ID_STORAGE_KEY = 'bmChatLastReadMessageId';
  const CHAT_NICKNAME_COLOR_VARIANTS = [
    '#ff6b6b', '#f97316', '#f59e0b', '#eab308', '#84cc16', '#22c55e',
    '#10b981', '#14b8a6', '#06b6d4', '#0ea5e9', '#3b82f6', '#6366f1',
    '#8b5cf6', '#a855f7', '#d946ef', '#ec4899', '#f43f5e', '#ef4444',
    '#fb7185', '#f472b6', '#60a5fa', '#2dd4bf', '#34d399', '#a3e635'
  ];
  const statusTextEl = document.getElementById('bm-chat-status-text');
  const messagesEl = document.getElementById('bm-chat-messages');
  const userInput = document.getElementById('bm-chat-user');
  const modCodeInput = document.getElementById('bm-chat-modcode');
  const modCodeRow = document.getElementById('bm-chat-modcode-row');
  const textInput = document.getElementById('bm-chat-text');
  const replyBar = document.getElementById('bm-chat-reply');
  const replyLabel = document.getElementById('bm-chat-reply-label');
  const replyText = document.getElementById('bm-chat-reply-text');
  const replyClear = document.getElementById('bm-chat-reply-clear');
  const modTools = document.getElementById('bm-chat-mod-tools');
  const banTypeSelect = document.getElementById('bm-chat-ban-type');
  const banTargetInput = document.getElementById('bm-chat-ban-target');
  const banReasonInput = document.getElementById('bm-chat-ban-reason');
  const chatDetails = document.getElementById('bm-contain-chat');
  if (!chatDetails) return;
  let reconnectTimer = null;
  let reconnectAttempts = 0;
  let replyToId = null;
  let chatConnectionNonce = 0;
  const chatUserColors = new Map();
  let chatUserColorsPersistTimer = null;
  const messageCache = new Map();
  let unreadBadge = null;
  let lastReadPersistTimer = null;
  let lastReadMessageId = null;
  const unreadMessageIds = new Set();
  const pendingReplies = [];
  const PENDING_REPLY_WINDOW_MS = 30000;
  let mapCommentsFaulted = false;
  const handleMapCommentsError = (context, error) => {
    if (mapCommentsFaulted) return;
    mapCommentsFaulted = true;
    consoleWarn(`Map comments disabled after runtime error (${context}).`, error);
    try {
      mapCommentManager?.['destroy']?.();
    } catch (_) {}
    mapCommentManager = null;
  };
  const upsertMapCommentSafe = (payload, context) => {
    if (!mapCommentManager || mapCommentsFaulted) return;
    try {
      mapCommentManager['upsertFromChatPayload']?.(payload);
    } catch (error) {
      handleMapCommentsError(context, error);
    }
  };
  const removeMapCommentSafe = (messageId, context) => {
    if (!mapCommentManager || mapCommentsFaulted) return;
    try {
      mapCommentManager['removeByMessageId']?.(messageId);
    } catch (error) {
      handleMapCommentsError(context, error);
    }
  };
  const normalizeColor = (value) => {
    const text = String(value ?? '').trim();
    if (!text) return null;
    if (/^#[0-9a-f]{6}$/i.test(text)) return text;
    if (/^hsl\(\s*\d{1,3}\s+[\d.]+%\s+[\d.]+%\s*\)$/i.test(text)) return text;
    return null;
  };
  const makeRandomChatColor = () => {
    const idx = Math.floor(Math.random() * CHAT_NICKNAME_COLOR_VARIANTS.length);
    return CHAT_NICKNAME_COLOR_VARIANTS[idx] || '#9cc8ff';
  };
  const schedulePersistChatColors = () => {
    if (chatUserColorsPersistTimer) return;
    chatUserColorsPersistTimer = setTimeout(() => {
      chatUserColorsPersistTimer = null;
      const payload = Object.fromEntries(chatUserColors.entries());
      GM.setValue(CHAT_USER_COLORS_STORAGE_KEY, JSON.stringify(payload));
    }, 300);
  };
  const loadChatUserColors = () => {
    GM.getValue(CHAT_USER_COLORS_STORAGE_KEY, '{}').then((raw) => {
      let parsed = {};
      try {
        parsed = typeof raw === 'string' ? JSON.parse(raw || '{}') : (raw ?? {});
      } catch (_) {
        parsed = {};
      }
      if (!parsed || typeof parsed !== 'object') return;
      Object.entries(parsed).forEach(([key, value]) => {
        const normalizedKey = String(key ?? '').trim().toLowerCase();
        const normalizedValue = normalizeColor(value);
        if (!normalizedKey || !normalizedValue) return;
        if (!chatUserColors.has(normalizedKey)) {
          chatUserColors.set(normalizedKey, normalizedValue);
        }
      });
    }).catch(() => {});
  };
  const getChatUserColor = (userValue) => {
    const key = normalizeUser(userValue).toLowerCase();
    if (!key) return '#9cc8ff';
    let color = chatUserColors.get(key);
    if (!color) {
      color = makeRandomChatColor();
      chatUserColors.set(key, color);
      schedulePersistChatColors();
    }
    return color;
  };
  loadChatUserColors();

  if (!messagesEl || !textInput) return;
  const normalizeMessageId = (value) => {
    const normalized = String(value ?? '').trim();
    if (!normalized) return null;
    if (/^[0-9]+$/.test(normalized)) {
      return normalized.replace(/^0+(?=\d)/, '');
    }
    return normalized;
  };
  const resolveIncomingMessageId = (payload) => normalizeMessageId(
    payload?.id
    ?? payload?.message_id
    ?? payload?.msg_id
    ?? payload?.messageId
  );
  const isNumericMessageId = (value) => /^[0-9]+$/.test(value);
  const compareMessageIds = (leftValue, rightValue) => {
    const left = normalizeMessageId(leftValue);
    const right = normalizeMessageId(rightValue);
    if (!left && !right) return 0;
    if (!left) return -1;
    if (!right) return 1;
    const leftIsNumeric = isNumericMessageId(left);
    const rightIsNumeric = isNumericMessageId(right);
    if (leftIsNumeric && rightIsNumeric) {
      if (left.length !== right.length) return left.length > right.length ? 1 : -1;
      if (left === right) return 0;
      return left > right ? 1 : -1;
    }
    if (left === right) return 0;
    return left > right ? 1 : -1;
  };
  const renderUnreadBadge = () => {
    if (!unreadBadge) return;
    const count = unreadMessageIds.size;
    if (count > 0) {
      unreadBadge.textContent = count > 99 ? '99+' : String(count);
      unreadBadge.style.display = 'inline-flex';
      unreadBadge.title = `${count} unread message${count === 1 ? '' : 's'}`;
      return;
    }
    unreadBadge.textContent = '';
    unreadBadge.style.display = 'none';
    unreadBadge.title = '';
  };
  const schedulePersistLastReadMessageId = () => {
    if (!lastReadMessageId) return;
    if (lastReadPersistTimer) return;
    lastReadPersistTimer = setTimeout(() => {
      lastReadPersistTimer = null;
      if (!lastReadMessageId) return;
      GM.setValue(CHAT_LAST_READ_ID_STORAGE_KEY, lastReadMessageId).catch(() => {});
    }, 200);
  };
  const pruneUnreadByLastRead = () => {
    if (!lastReadMessageId || !unreadMessageIds.size) return;
    for (const unreadId of Array.from(unreadMessageIds)) {
      if (compareMessageIds(unreadId, lastReadMessageId) <= 0) {
        unreadMessageIds.delete(unreadId);
      }
    }
  };
  const setLastReadMessageId = (messageId, options = {}) => {
    const normalized = normalizeMessageId(messageId);
    if (!normalized) return;
    if (compareMessageIds(normalized, lastReadMessageId) <= 0) return;
    lastReadMessageId = normalized;
    pruneUnreadByLastRead();
    renderUnreadBadge();
    if (options.persist !== false) {
      schedulePersistLastReadMessageId();
    }
  };
  const isChatVisibleAndOpen = () => Boolean(chatDetails.open && chatDetails.style.display !== 'none');
  const getLatestRenderedMessageId = () => {
    const rows = messagesEl.querySelectorAll('.bm-chat-message[data-msg-id]');
    for (let i = rows.length - 1; i >= 0; i--) {
      const id = normalizeMessageId(rows[i].getAttribute('data-msg-id'));
      if (id) return id;
    }
    return null;
  };
  const markChatAsRead = () => {
    const latest = getLatestRenderedMessageId();
    if (latest) {
      setLastReadMessageId(latest);
    }
    if (!unreadMessageIds.size) return;
    unreadMessageIds.clear();
    renderUnreadBadge();
  };
  const trackIncomingUnread = (messageId) => {
    const normalized = normalizeMessageId(messageId);
    if (!normalized) return;
    if (isChatVisibleAndOpen()) {
      setLastReadMessageId(normalized);
      if (!unreadMessageIds.size) return;
      unreadMessageIds.clear();
      renderUnreadBadge();
      return;
    }
    if (compareMessageIds(normalized, lastReadMessageId) <= 0) return;
    unreadMessageIds.add(normalized);
    renderUnreadBadge();
  };
  const setModCodeVisible = (visible) => {
    if (modCodeRow) {
      modCodeRow.style.display = visible ? 'flex' : 'none';
    }
    if (modCodeInput) {
      modCodeInput.style.display = visible ? '' : 'none';
    }
  };
  textInput.maxLength = CHAT_MAX_TEXT_LEN;
  if (userInput) {
    userInput.maxLength = CHAT_MAX_USER_LEN;
  }
  if (modCodeInput || modCodeRow) {
    setModCodeVisible(false);
  }
  // keep status row visible for connection indicator

  const chatSummary = chatDetails?.querySelector('summary');
  let chatFloatToggleBtn = null;
  let isChatFloating = false;
  let floatingResizeObserver = null;
  let floatingExpandedWidth = '360px';
  let floatingExpandedHeight = '420px';
  // Drawn as SVG rather than the ⧉ / ⇱ glyphs: those come from whatever symbol font the OS has,
  // whose metrics put them off-centre in the button (and differently on every platform).
  const CHAT_FLOAT_ICON = '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="1.75" y="4.75" width="5.5" height="5.5"/><path d="M4.75 4.75V1.75h5.5v5.5H7.25"/></svg>';
  const CHAT_DOCK_ICON = '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M1.5 1.75h9M3.75 9V4.75H8M4.25 4.25l6 6"/></svg>';
  const setChatFloatToggleIcon = (button, dock) => {
    button.innerHTML = dock ? CHAT_DOCK_ICON : CHAT_FLOAT_ICON;
    button.toggleAttribute('data-rm-dock', dock);
  };
  const originalChatParent = chatDetails.parentElement;
  const originalChatNextSibling = chatDetails.nextElementSibling;
  const overlayRoot = document.getElementById('bm-overlay');
  const floatingVarNames = [];
  let bansWindow = null;
  let bansWindowCount = null;
  let bansWindowList = null;
  const BANS_WINDOW_MIN_W = 280;
  const BANS_WINDOW_MIN_H = 220;
  const BANS_WINDOW_DEFAULT_W = 380;
  const BANS_WINDOW_DEFAULT_H = 360;

  const applyOverlayVarsToElement = (element, trackedNames = null) => {
    if (!overlayRoot || !element) return;
    if (trackedNames) {
      trackedNames.length = 0;
    }
    const computed = getComputedStyle(overlayRoot);
    for (let i = 0; i < computed.length; i++) {
      const propName = computed[i];
      if (!propName || !propName.startsWith('--bm-')) continue;
      const propValue = computed.getPropertyValue(propName);
      if (!propValue) continue;
      element.style.setProperty(propName, propValue);
      if (trackedNames) {
        trackedNames.push(propName);
      }
    }
  };

  const applyFloatingThemeVars = () => {
    applyOverlayVarsToElement(chatDetails, floatingVarNames);
  };

  const clearFloatingThemeVars = () => {
    while (floatingVarNames.length) {
      const propName = floatingVarNames.pop();
      chatDetails.style.removeProperty(propName);
    }
  };
  const refreshChatThemeFromOverlay = () => {
    if (!isChatFloating) return;
    clearFloatingThemeVars();
    applyFloatingThemeVars();
    updateFloatingMessagesHeight();
  };
  const refreshBansThemeFromOverlay = () => {
    if (!bansWindow || bansWindow.style.display === 'none') return;
    applyOverlayVarsToElement(bansWindow);
  };
  const hideBansWindow = () => {
    if (!bansWindow) return;
    bansWindow.style.display = 'none';
  };
  const ensureBansWindow = () => {
    if (bansWindow && bansWindow.isConnected) return bansWindow;
    const panel = document.createElement('section');
    panel.id = 'bm-chat-bans-window';
    panel.className = 'bm-chat-bans-window';
    panel.style.display = 'none';
    panel.style.width = `${BANS_WINDOW_DEFAULT_W}px`;
    panel.style.height = `${BANS_WINDOW_DEFAULT_H}px`;
    panel.style.minWidth = `${BANS_WINDOW_MIN_W}px`;
    panel.style.minHeight = `${BANS_WINDOW_MIN_H}px`;
    panel.style.right = '24px';
    panel.style.bottom = '24px';

    const head = document.createElement('div');
    head.className = 'bm-chat-bans-window-head';
    head.title = 'Drag to move';

    const title = document.createElement('span');
    title.className = 'bm-chat-bans-window-title';
    title.textContent = 'Active Bans';
    head.appendChild(title);

    bansWindowCount = document.createElement('span');
    bansWindowCount.className = 'bm-chat-bans-window-count';
    bansWindowCount.textContent = '0';
    head.appendChild(bansWindowCount);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'bm-chat-bans-window-close';
    closeBtn.textContent = '✖';
    closeBtn.title = 'Close bans window';
    closeBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      hideBansWindow();
    });
    head.appendChild(closeBtn);
    panel.appendChild(head);

    bansWindowList = document.createElement('div');
    bansWindowList.className = 'bm-chat-bans-window-list';
    panel.appendChild(bansWindowList);

    makePanelDraggable(head, panel);

    document.body.appendChild(panel);
    registerFloatingPanel(panel);
    bansWindow = panel;
    applyOverlayVarsToElement(bansWindow);
    return panel;
  };
  const showBansWindow = (bans) => {
    const isLikelyMessageId = (value) => {
      if (typeof value === 'number') return Number.isFinite(value);
      if (typeof value !== 'string') return false;
      const trimmed = value.trim();
      return /^[0-9]+$/.test(trimmed);
    };
    const parseBanMessageEntry = (value) => {
      if (Array.isArray(value)) {
        return {
          id: value.length > 0 ? value[0] : null,
          text: value.length > 1 ? String(value[1] ?? '').trim() : ''
        };
      }
      if (value && typeof value === 'object') {
        return {
          id: value.id ?? value.message_id ?? value.msg_id ?? null,
          text: String(value.text ?? value.message ?? value.body ?? '').trim()
        };
      }
      return { id: null, text: String(value ?? '').trim() };
    };
    const normalizeBanMessages = (rawMessages) => {
      if (!Array.isArray(rawMessages) || !rawMessages.length) return [];

      if (
        rawMessages.length === 2
        && !Array.isArray(rawMessages[0])
        && !Array.isArray(rawMessages[1])
        && (!(rawMessages[0] && typeof rawMessages[0] === 'object'))
        && (!(rawMessages[1] && typeof rawMessages[1] === 'object'))
        && isLikelyMessageId(rawMessages[0])
      ) {
        return [parseBanMessageEntry(rawMessages)];
      }

      if (rawMessages.every(item => item && typeof item === 'object')) {
        return rawMessages.map(parseBanMessageEntry);
      }

      if (
        rawMessages.length % 2 === 0
        && rawMessages.every((item, index) => (
          index % 2 === 0 ? isLikelyMessageId(item) : (typeof item === 'string' || typeof item === 'number')
        ))
      ) {
        const pairs = [];
        for (let i = 0; i < rawMessages.length; i += 2) {
          pairs.push(parseBanMessageEntry([rawMessages[i], rawMessages[i + 1]]));
        }
        return pairs;
      }

      return rawMessages.map(parseBanMessageEntry);
    };

    const panel = ensureBansWindow();
    applyOverlayVarsToElement(panel);
    const list = Array.isArray(bans) ? bans : [];
    if (bansWindowCount) {
      bansWindowCount.textContent = String(list.length);
    }
    if (bansWindowList) {
      bansWindowList.textContent = '';
      if (!list.length) {
        const empty = document.createElement('div');
        empty.className = 'bm-chat-bans-window-empty';
        empty.textContent = 'No active bans.';
        bansWindowList.appendChild(empty);
      } else {
        list.forEach((entry) => {
          const item = document.createElement('article');
          item.className = 'bm-chat-bans-window-item';

          const banId = Number.isFinite(Number(entry?.id)) ? Number(entry.id) : null;
          const typeLabel = String(entry?.type || 'unknown');
          const identifier = String(entry?.identifier || entry?.ip || entry?.device_id || '?');
          const reason = String(entry?.reason || '').trim();
          const tsRaw = String(entry?.banned_at || entry?.created_at || '').trim();
          const messages = normalizeBanMessages(entry?.messages);
          const firstText = String(messages[0]?.text || '').trim();

          const title = document.createElement('div');
          title.className = 'bm-chat-bans-window-item-title';
          title.textContent = `#${banId ?? '?'} ${typeLabel}`;
          item.appendChild(title);

          const ident = document.createElement('div');
          ident.className = 'bm-chat-bans-window-item-ident';
          ident.textContent = identifier;
          item.appendChild(ident);

          if (reason) {
            const reasonEl = document.createElement('div');
            reasonEl.className = 'bm-chat-bans-window-item-reason';
            reasonEl.textContent = reason;
            item.appendChild(reasonEl);
          }

          if (tsRaw) {
            const tsEl = document.createElement('div');
            tsEl.className = 'bm-chat-bans-window-item-time';
            tsEl.textContent = tsRaw;
            item.appendChild(tsEl);
          }

          const msgMeta = document.createElement('div');
          msgMeta.className = 'bm-chat-bans-window-item-meta';
          msgMeta.textContent = `Messages: ${messages.length}`;
          item.appendChild(msgMeta);

          if (firstText) {
            const sample = document.createElement('div');
            sample.className = 'bm-chat-bans-window-item-sample';
            sample.textContent = clipText(firstText, 90);
            item.appendChild(sample);
          }

          if (banId !== null) {
            const unbanBtn = document.createElement('button');
            unbanBtn.type = 'button';
            unbanBtn.className = 'bm-chat-bans-window-item-use';
            unbanBtn.textContent = 'Unban';
            unbanBtn.title = `Unban #${banId}`;
            unbanBtn.addEventListener('click', () => {
              moderateUnban(banId, () => {
                fetchBans();
              });
            });
            item.appendChild(unbanBtn);
          }

          bansWindowList.appendChild(item);
        });
      }
    }
    panel.style.display = '';
  };
  if (chatSummary) {
    chatSummary.classList.add('bm-chat-summary');
    if (!chatSummary.querySelector('.bm-chat-status-light')) {
      const light = document.createElement('span');
      light.className = 'bm-chat-status-light';
      light.title = 'Chat status';
      chatSummary.appendChild(light);
    }
    chatFloatToggleBtn = document.createElement('button');
    chatFloatToggleBtn.type = 'button';
    chatFloatToggleBtn.className = 'bm-chat-float-toggle';
    setChatFloatToggleIcon(chatFloatToggleBtn, false);
    chatFloatToggleBtn.setAttribute('aria-label', 'Float chat');
    chatFloatToggleBtn.title = 'Open chat in floating window';
    unreadBadge = chatSummary.querySelector('.bm-chat-unread-badge');
    if (!unreadBadge) {
      unreadBadge = document.createElement('span');
      unreadBadge.className = 'bm-chat-unread-badge';
      unreadBadge.style.display = 'none';
    }
    const statusLight = chatSummary.querySelector('.bm-chat-status-light');
    if (statusLight) {
      chatSummary.insertBefore(chatFloatToggleBtn, statusLight);
      chatSummary.insertBefore(unreadBadge, statusLight);
    } else {
      chatSummary.appendChild(chatFloatToggleBtn);
      chatSummary.appendChild(unreadBadge);
    }
  }
  renderUnreadBadge();

  const outerHeight = (element) => {
    if (!element) return 0;
    const computed = getComputedStyle(element);
    if (computed.display === 'none') return 0;
    const marginTop = parseFloat(computed.marginTop) || 0;
    const marginBottom = parseFloat(computed.marginBottom) || 0;
    return element.offsetHeight + marginTop + marginBottom;
  };

  const updateFloatingMessagesHeight = () => {
    if (!isChatFloating) return;
    if (!chatDetails?.open) return;
    const chatComputed = getComputedStyle(chatDetails);
    const paddingTop = parseFloat(chatComputed.paddingTop) || 0;
    const paddingBottom = parseFloat(chatComputed.paddingBottom) || 0;
    const totalHeight = chatDetails.clientHeight;
    const occupied =
      outerHeight(chatSummary) +
      outerHeight(modTools) +
      outerHeight(replyBar) +
      outerHeight(document.getElementById('bm-chat-input-row')) +
      outerHeight(modCodeRow) +
      paddingTop +
      paddingBottom;
    const nextHeight = Math.max(80, Math.floor(totalHeight - occupied - 6));
    messagesEl.style.height = `${nextHeight}px`;
  };

  const scrollChatToBottom = () => {
    messagesEl.scrollTop = messagesEl.scrollHeight;
  };
  const captureChatViewport = () => {
    const scrollTop = messagesEl.scrollTop;
    const clientHeight = messagesEl.clientHeight;
    const scrollHeight = messagesEl.scrollHeight;
    const nearBottom = (scrollHeight - (scrollTop + clientHeight)) <= 4;
    const rows = Array.from(messagesEl.querySelectorAll('.bm-chat-message'));
    let anchorId = null;
    let anchorElement = null;
    let anchorIndex = -1;
    let anchorOffset = 0;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rowTop = row.offsetTop;
      const rowBottom = rowTop + row.offsetHeight;
      if (rowBottom > scrollTop) {
        anchorId = row.getAttribute('data-msg-id');
        anchorElement = row;
        anchorIndex = i;
        anchorOffset = scrollTop - rowTop;
        break;
      }
    }
    return {
      scrollTop,
      nearBottom,
      anchorId,
      anchorElement,
      anchorIndex,
      anchorOffset
    };
  };
  const restoreChatViewport = (state) => {
    if (!state) return;
    if (state.nearBottom) {
      scrollChatToBottom();
      return;
    }
    if (state.anchorId) {
      const row = Array.from(messagesEl.querySelectorAll('.bm-chat-message'))
        .find(item => item.getAttribute('data-msg-id') === state.anchorId);
      if (row) {
        messagesEl.scrollTop = Math.max(0, row.offsetTop + state.anchorOffset);
        return;
      }
    }
    if (state.anchorElement && state.anchorElement.isConnected) {
      messagesEl.scrollTop = Math.max(0, state.anchorElement.offsetTop + state.anchorOffset);
      return;
    }
    if (Number.isInteger(state.anchorIndex) && state.anchorIndex >= 0) {
      const rows = Array.from(messagesEl.querySelectorAll('.bm-chat-message'));
      const row = rows[state.anchorIndex];
      if (row) {
        messagesEl.scrollTop = Math.max(0, row.offsetTop + state.anchorOffset);
        return;
      }
    }
    const maxTop = Math.max(0, messagesEl.scrollHeight - messagesEl.clientHeight);
    messagesEl.scrollTop = Math.min(Math.max(0, state.scrollTop), maxTop);
  };

  const syncFloatingCollapsedState = () => {
    if (!chatDetails) return;
    if (!isChatFloating) {
      chatDetails.classList.remove('bm-chat-floating-collapsed');
      return;
    }
    if (chatDetails.open) {
      chatDetails.classList.remove('bm-chat-floating-collapsed');
      chatDetails.style.width = floatingExpandedWidth;
      chatDetails.style.height = floatingExpandedHeight;
      updateFloatingMessagesHeight();
      return;
    }
    const rect = chatDetails.getBoundingClientRect();
    if (rect.width > 0) floatingExpandedWidth = `${Math.round(rect.width)}px`;
    if (rect.height > 0) floatingExpandedHeight = `${Math.round(rect.height)}px`;
    chatDetails.classList.add('bm-chat-floating-collapsed');
    chatDetails.style.width = '220px';
    chatDetails.style.height = 'auto';
    messagesEl.style.height = '';
  };

  const setChatFloating = (enabled) => {
    const viewportState = captureChatViewport();
    isChatFloating = Boolean(enabled);
    chatDetails.classList.toggle('bm-chat-floating', isChatFloating);
    if (chatFloatToggleBtn) {
      setChatFloatToggleIcon(chatFloatToggleBtn, isChatFloating);
      chatFloatToggleBtn.setAttribute('aria-label', isChatFloating ? 'Dock chat' : 'Float chat');
      chatFloatToggleBtn.title = isChatFloating ? 'Return chat to main layout' : 'Open chat in floating window';
    }
    if (isChatFloating) {
      if (chatDetails.parentElement !== document.body) {
        document.body.appendChild(chatDetails);
      }
      clearFloatingThemeVars();
      applyFloatingThemeVars();
      chatDetails.open = true;
      if (!chatDetails.style.width) chatDetails.style.width = floatingExpandedWidth;
      if (!chatDetails.style.height || chatDetails.style.height === 'auto') chatDetails.style.height = floatingExpandedHeight;
      if (!chatDetails.style.left && !chatDetails.style.right) chatDetails.style.right = '20px';
      if (!chatDetails.style.top && !chatDetails.style.bottom) chatDetails.style.bottom = '20px';
      syncFloatingCollapsedState();
      updateFloatingMessagesHeight();
      if (!floatingResizeObserver) {
        floatingResizeObserver = new ResizeObserver(() => updateFloatingMessagesHeight());
      }
      floatingResizeObserver.observe(chatDetails);
    } else {
      if (floatingResizeObserver) {
        floatingResizeObserver.disconnect();
      }
      if (originalChatParent) {
        if (originalChatNextSibling && originalChatNextSibling.parentElement === originalChatParent) {
          originalChatParent.insertBefore(chatDetails, originalChatNextSibling);
        } else {
          originalChatParent.appendChild(chatDetails);
        }
      }
      clearFloatingThemeVars();
      chatDetails.classList.remove('bm-chat-floating-collapsed');
      chatDetails.style.left = '';
      chatDetails.style.top = '';
      chatDetails.style.right = '';
      chatDetails.style.bottom = '';
      chatDetails.style.width = '';
      chatDetails.style.height = '';
      messagesEl.style.height = '';
    }
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        restoreChatViewport(viewportState);
      });
    });
  };

  if (chatFloatToggleBtn) {
    chatFloatToggleBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      setChatFloating(!isChatFloating);
    });
  }

  if (chatSummary) {
    makePanelDraggable(chatSummary, chatDetails, {
      // Only floating chat is draggable; docked chat lives inside the overlay.
      // On mobile the chat is a full-screen sheet, so dragging is pointless.
      enabled: () => isChatFloating && !isMobileLayout(),
      onEnd: (moved) => {
        if (!moved) return;
        // Swallow the click that ends the drag so it does not toggle the <details>.
        const blockClick = (clickEvent) => {
          clickEvent.preventDefault();
          clickEvent.stopPropagation();
          chatSummary.removeEventListener('click', blockClick, true);
        };
        chatSummary.addEventListener('click', blockClick, true);
      }
    });
    registerFloatingPanel(chatDetails);
  }

  chatDetails?.addEventListener('toggle', () => {
    syncFloatingCollapsedState();
    if (chatDetails.open) {
      markChatAsRead();
    }
  });
  document.addEventListener('bm-layout-theme-changed', () => {
    refreshChatThemeFromOverlay();
    refreshBansThemeFromOverlay();
  });

  window.addEventListener('resize', () => updateFloatingMessagesHeight());

  const setStatus = (text) => {
    if (statusTextEl) {
      statusTextEl.textContent = `Status: ${text}`;
    }
    if (!chatDetails) return;
    const lowered = String(text || '').toLowerCase();
    let nextState = null;
    if (lowered.includes('connecting') || lowered.includes('reconnecting')) {
      nextState = 'connecting';
    } else if (lowered.includes('disconnected')) {
      nextState = 'error';
    } else if (lowered.includes('banned')) {
      nextState = 'error';
    } else if (lowered === 'connected') {
      nextState = 'connected';
    } else if (lowered === 'error') {
      nextState = 'error';
    }
    if (!nextState) return;
    chatDetails.classList.remove('bm-chat-state-connected', 'bm-chat-state-connecting', 'bm-chat-state-error');
    if (nextState === 'connecting') {
      chatDetails.classList.add('bm-chat-state-connecting');
    } else if (nextState === 'connected') {
      chatDetails.classList.add('bm-chat-state-connected');
    } else {
      chatDetails.classList.add('bm-chat-state-error');
    }
    updateFloatingMessagesHeight();
  };

  const getModCode = () => modCodeInput?.value?.trim() || '';
  const getUserName = () => normalizeUser(userInput?.value || document.getElementById('bm-user-name')?.textContent);
  /* `device_id` in localStorage is wplace's own device identifier. The chat only needs a stable
   * per-device value for moderation, so it sends SHA-256("rusmarble-chat:" + id) instead and the
   * raw id never leaves the browser. The server hashes raw ids from older clients the same way. */
  let chatDeviceIdHash = null;
  const chatDeviceIdReady = (async () => {
    try {
      const raw = localStorage.getItem('device_id') || '';
      if (!raw || !crypto?.subtle) return;
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`rusmarble-chat:${raw}`));
      chatDeviceIdHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    } catch (_) {}
  })();
  const getDeviceId = () => chatDeviceIdHash || '';
  let rateLimitUntilTs = 0;
  let rateLimitTimer = null;
  let bannedInfo = null;
  let pendingSendRestore = null;
  const defaultChatTextPlaceholder = textInput.placeholder || 'Message';
  const clipText = (value, max = 120) => {
    const text = String(value ?? '');
    if (text.length <= max) return text;
    return `${text.slice(0, max - 3)}...`;
  };
  const normalizeUser = (value) => {
    const name = String(value ?? '').trim().slice(0, CHAT_MAX_USER_LEN);
    return name || 'anon';
  };
  const enforceInputLimit = (input, maxLength) => {
    if (!input) return;
    const value = String(input.value ?? '');
    if (value.length <= maxLength) return;
    const nextValue = value.slice(0, maxLength);
    const selectionStart = input.selectionStart;
    const selectionEnd = input.selectionEnd;
    input.value = nextValue;
    if (typeof selectionStart === 'number' && typeof selectionEnd === 'number') {
      const nextStart = Math.min(maxLength, selectionStart);
      const nextEnd = Math.min(maxLength, selectionEnd);
      try {
        input.setSelectionRange(nextStart, nextEnd);
      } catch (_) {}
    }
  };
  const prunePendingReplies = (now = Date.now()) => {
    while (pendingReplies.length && now - pendingReplies[0].ts > PENDING_REPLY_WINDOW_MS) {
      pendingReplies.shift();
    }
  };
  const queuePendingReply = (user, text, replyId) => {
    pendingReplies.push({
      user: normalizeUser(user),
      text: String(text ?? ''),
      replyToId: String(replyId),
      ts: Date.now()
    });
  };
  const applyPendingReply = (payload) => {
    if (payload?.reply_to !== undefined && payload?.reply_to !== null && payload?.reply_to !== '') return;
    const user = normalizeUser(payload?.user);
    const text = String(payload?.text ?? '');
    const now = Date.now();
    prunePendingReplies(now);
    const index = pendingReplies.findIndex((entry) => entry.user === user && entry.text === text);
    if (index === -1) return;
    payload.reply_to = pendingReplies[index].replyToId;
    pendingReplies.splice(index, 1);
  };

  const clearReply = () => {
    replyToId = null;
    if (replyBar) replyBar.style.display = 'none';
    updateFloatingMessagesHeight();
  };

  const setReplyTo = (id) => {
    if (id === undefined || id === null || id === '') return;
    replyToId = String(id);
    const cached = messageCache.get(replyToId);
    if (replyBar) {
      replyBar.style.display = '';
    }
    if (replyLabel) {
      replyLabel.textContent = cached?.user ? `Replying to ${cached.user}` : `Replying to #${replyToId}`;
    }
    if (replyText) {
      replyText.textContent = clipText(cached?.text || '');
    }
    updateFloatingMessagesHeight();
  };
  const isChatDisabled = () => templateManager?.isChatDisabled?.() ?? false;

  const moderateDelete = (messageId) => {
    const code = getModCode();
    if (!code) {
      setStatus('missing moderation code');
      return;
    }
    GM_xmlhttpRequest({
      method: "POST",
      url: `${TEMPLATE_SYNC_BASE_URL}/chat/moderate/delete`,
      headers: { "Content-Type": "application/json" },
      data: JSON.stringify({ code, id: messageId }),
      onload: (response) => {
        if (response.status >= 200 && response.status < 300) {
          setStatus('moderation delete sent');
        } else {
          setStatus(`moderation failed (${response.status})`);
        }
      },
      onerror: () => setStatus('moderation error')
    });
  };

  const parseBanTarget = (value) => {
    const raw = String(value ?? '').trim();
    if (!raw) return null;
    if (!/^\d+$/.test(raw)) return null;
    const id = Number(raw);
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    return { raw, id };
  };

  const postModerationAction = (endpoint, payload, successStatus = 'moderation ok', onSuccess = null) => {
    const requestPayload = { ...(payload || {}) };
    if (requestPayload.code !== undefined && requestPayload.secret_code === undefined) {
      requestPayload.secret_code = requestPayload.code;
    }
    GM_xmlhttpRequest({
      method: "POST",
      url: `${TEMPLATE_SYNC_BASE_URL}${endpoint}`,
      headers: { "Content-Type": "application/json" },
      data: JSON.stringify(requestPayload),
      onload: (response) => {
        if (response.status >= 200 && response.status < 300) {
          const data = parseJsonResponse(response, {});
          const suffix = data?.id !== undefined && data?.id !== null ? ` (#${data.id})` : '';
          setStatus(`${successStatus}${suffix}`);
          if (typeof onSuccess === 'function') {
            try {
              onSuccess(data);
            } catch (_) {}
          }
        } else {
          setStatus(`moderation failed (${response.status})`);
        }
      },
      onerror: () => setStatus('moderation error')
    });
  };

  const moderateBan = (target, type, reasonText = '') => {
    const code = getModCode();
    if (!code) {
      setStatus('missing moderation code');
      return;
    }
    const parsed = parseBanTarget(target);
    if (!parsed) {
      setStatus('invalid message id');
      return;
    }
    const normalizedType = type === 'device' ? 'device' : 'ip';
    const reason = String(reasonText ?? '').trim();
    if (!reason) {
      setStatus('ban reason required');
      banReasonInput?.focus();
      return;
    }
    const payload = {
      code,
      message_id: parsed.id,
      type: normalizedType,
      reason
    };
    postModerationAction('/chat/moderate/ban', payload, `ban sent (${normalizedType})`);
  };

  const moderateUnban = (target, onSuccess = null) => {
    const code = getModCode();
    if (!code) {
      setStatus('missing moderation code');
      return;
    }
    const parsed = parseBanTarget(target);
    if (!parsed) {
      setStatus('invalid ban id');
      return;
    }
    postModerationAction('/chat/moderate/unban', { code, ban_id: parsed.id }, 'unban sent', onSuccess);
  };

  const fetchBans = () => {
    const code = getModCode();
    if (!code) {
      setStatus('missing moderation code');
      return;
    }
    const requestBans = (path, fallbackPath = null) => {
      GM_xmlhttpRequest({
        method: "GET",
        url: `${TEMPLATE_SYNC_BASE_URL}${path}?code=${encodeURIComponent(code)}`,
        onload: (response) => {
          if (response.status < 200 || response.status >= 300) {
            if (fallbackPath) {
              requestBans(fallbackPath, null);
              return;
            }
            setStatus(`moderation failed (${response.status})`);
            return;
          }
          const data = parseJsonResponse(response, {});
          const list = Array.isArray(data?.banned)
            ? data.banned
            : Array.isArray(data)
              ? data
              : [];
          if (!list.length) {
            setStatus('no bans');
            showBansWindow([]);
            return;
          }
          setStatus(`active bans: ${list.length}`);
          showBansWindow(list);
        },
        onerror: () => {
          if (fallbackPath) {
            requestBans(fallbackPath, null);
            return;
          }
          setStatus('moderation error');
        }
      });
    };
    requestBans('/chat/moderate/banned', '/chat/banned');
  };

  const ensureDeleteButton = (row) => {
    const messageId = row.getAttribute('data-msg-id');
    const messageIdNum = messageId ? Number(messageId) : NaN;
    const existing = row.querySelector('.bm-chat-delete');
    const code = getModCode();
    if (!code || !Number.isFinite(messageIdNum)) {
      if (existing) existing.remove();
      row.style.position = '';
      row.style.paddingRight = '';
      row.removeAttribute('data-mod-message-id');
      row.removeAttribute('title');
      return;
    }
    row.style.position = 'relative';
    row.style.paddingRight = '18px';
    row.setAttribute('data-mod-message-id', `ID ${messageId}`);
    row.title = `Message ID: ${messageId}`;
    if (existing) return;
    const btn = document.createElement('button');
    btn.className = 'bm-chat-delete';
    btn.type = 'button';
    btn.textContent = '✖';
    btn.title = 'Delete message';
    btn.style.position = 'absolute';
    btn.style.top = '2px';
    btn.style.right = '2px';
    btn.style.marginLeft = '0';
    btn.style.background = 'transparent';
    btn.style.border = '1px solid var(--bm-border-strong)';
    btn.style.color = 'var(--bm-accent-strong)';
    btn.style.borderRadius = '50%';
    // Sized through a variable so the mobile stylesheet can grow the tap target.
    btn.style.width = 'var(--bm-chat-delete-size, 14px)';
    btn.style.height = 'var(--bm-chat-delete-size, 14px)';
    btn.style.minWidth = 'var(--bm-chat-delete-size, 14px)';
    btn.style.minHeight = 'var(--bm-chat-delete-size, 14px)';
    btn.style.padding = '0';
    btn.style.display = 'inline-flex';
    btn.style.alignItems = 'center';
    btn.style.justifyContent = 'center';
    btn.style.fontSize = '9px';
    btn.style.lineHeight = '1';
    btn.style.zIndex = '2';
    btn.style.pointerEvents = 'auto';
    btn.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
    });
    btn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      moderateDelete(messageIdNum);
    });
    row.appendChild(btn);
  };

  const renderModerationControls = () => {
    const rows = messagesEl.querySelectorAll('.bm-chat-message');
    rows.forEach(ensureDeleteButton);
    if (modTools) {
      modTools.style.display = getModCode() ? 'flex' : 'none';
    }
    updateFloatingMessagesHeight();
  };

  const isRateLimited = () => rateLimitUntilTs > Date.now();
  const getRateLimitSeconds = () => Math.max(0, (rateLimitUntilTs - Date.now()) / 1000);
  const isBanned = () => Boolean(bannedInfo);
  const clearRateLimitTimer = () => {
    if (rateLimitTimer) {
      clearInterval(rateLimitTimer);
      rateLimitTimer = null;
    }
  };
  const restoreChatInputState = () => {
    if (isBanned()) return;
    if (isRateLimited()) return;
    textInput.disabled = false;
    textInput.placeholder = defaultChatTextPlaceholder;
  };
  const clearRateLimitState = () => {
    rateLimitUntilTs = 0;
    clearRateLimitTimer();
    restoreChatInputState();
  };
  const restoreFailedSendDraft = () => {
    if (!pendingSendRestore) return;
    if (Date.now() - pendingSendRestore.ts > 15000) {
      pendingSendRestore = null;
      return;
    }
    if (String(textInput.value || '').trim()) return;
    textInput.value = pendingSendRestore.text;
    if (pendingSendRestore.replyToId) {
      setReplyTo(pendingSendRestore.replyToId);
    }
    pendingSendRestore = null;
  };
  const clearPendingSendRestoreIfMatch = (user, text, payloadReplyTo) => {
    if (!pendingSendRestore) return;
    const sameText = String(pendingSendRestore.text || '') === String(text || '');
    const sameUser = String(user || '') === String(getUserName() || '');
    const pendingReply = pendingSendRestore.replyToId ? String(pendingSendRestore.replyToId) : '';
    const incomingReply = payloadReplyTo ? String(payloadReplyTo) : '';
    const sameReply = pendingReply === incomingReply;
    if (sameText && sameUser && sameReply) {
      pendingSendRestore = null;
    }
  };

  const appendMessage = (payload, options = {}) => {
    const isSystem = Boolean(options?.isSystem);
    // Normalize user field from possible server keys for compatibility; prefer non-anon usernames when provided
    if (!isSystem) {
      const candidateUser = payload?.user ?? payload?.username ?? payload?.name ?? payload?.Lt;
      const fallbackUser = payload?.username ?? payload?.name ?? payload?.Lt;
      const resolvedUser = (candidateUser && candidateUser !== 'anon')
        ? candidateUser
        : (fallbackUser && fallbackUser !== 'anon')
          ? fallbackUser
          : 'anon';
      payload.user = normalizeUser(resolvedUser);
      applyPendingReply(payload);
    } else {
      payload.user = String(payload?.user || 'system').trim() || 'system';
    }
    const user = payload.user;
    const text = payload?.text || '';
    const ts = payload?.ts ? new Date(payload.ts) : new Date();
    const messageId = resolveIncomingMessageId(payload);
    if (messageId) {
      payload.id = messageId;
      if (messageCache.has(messageId)) {
        if (!isSystem) {
          upsertMapCommentSafe(payload, 'appendMessage:duplicate');
          clearPendingSendRestoreIfMatch(user, text, payload?.reply_to);
        }
        return;
      }
      messageCache.set(messageId, payload);
      const existingLine = Array.from(messagesEl.querySelectorAll('.bm-chat-message[data-msg-id]'))
        .find((item) => item.getAttribute('data-msg-id') === messageId);
      if (existingLine) {
        if (!isSystem) {
          upsertMapCommentSafe(payload, 'appendMessage:duplicate');
          clearPendingSendRestoreIfMatch(user, text, payload?.reply_to);
        }
        return;
      }
    }
    const line = document.createElement('div');
    line.className = 'bm-chat-message';
    if (isSystem) {
      line.classList.add('bm-chat-system');
      if (options?.systemKind === 'banned') {
        line.classList.add('bm-chat-system-banned');
      } else if (options?.systemKind === 'rate_limit') {
        line.classList.add('bm-chat-system-rate-limit');
      }
    }
    if (messageId) {
      line.setAttribute('data-msg-id', messageId);
    }
    if (!isSystem) {
      upsertMapCommentSafe(payload, 'appendMessage');
    }
    const replyId = !isSystem ? payload?.reply_to : null;
    if (replyId !== undefined && replyId !== null) {
      const replyBlock = document.createElement('div');
      replyBlock.className = 'bm-chat-reply-inline';
      const replySource = messageCache.get(String(replyId));
      const replyTitle = document.createElement('span');
      replyTitle.className = 'bm-chat-reply-title';
      replyTitle.textContent = replySource?.user ? `↪ Reply to ${replySource.user}` : `↪ Reply to #${replyId}`;
      const replySnippet = document.createElement('span');
      replySnippet.className = 'bm-chat-reply-snippet';
      replySnippet.textContent = clipText(replySource?.text || `Message #${replyId}`);
      replyBlock.appendChild(replyTitle);
      replyBlock.appendChild(replySnippet);
      line.appendChild(replyBlock);
    }
    const row = document.createElement('div');
    row.className = 'bm-chat-row';
    const meta = document.createElement('span');
    meta.className = 'bm-chat-meta';
    const timeLabel = ts.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    if (isSystem) {
      meta.textContent = `[${timeLabel}] System:`;
    } else {
      const metaColor = getChatUserColor(user);
      meta.style.color = metaColor;
      meta.style.fontWeight = '700';
      meta.textContent = `[${timeLabel}] ${user}:`;
    }
    const body = document.createElement('span');
    body.className = 'bm-chat-body';
    appendLinkedText(body, text, { enableTeleport: true, shortenWplace: true });
    row.appendChild(meta);
    row.appendChild(body);
    line.appendChild(row);
    messagesEl.appendChild(line);
    while (messagesEl.childElementCount > 200) {
      messagesEl.removeChild(messagesEl.firstChild);
    }
    messagesEl.scrollTop = messagesEl.scrollHeight;
    if (!isSystem && messageId) {
      trackIncomingUnread(messageId);
    }
    if (!isSystem) {
      clearPendingSendRestoreIfMatch(user, text, payload?.reply_to);
      ensureDeleteButton(line);
      line.addEventListener('dblclick', () => {
        const id = line.getAttribute('data-msg-id');
        if (id) {
          setReplyTo(id);
          textInput.focus();
        }
      });
    }
  };

  const appendSystemMessage = (message, ts, systemKind = 'notice') => {
    const text = String(message ?? '').trim();
    if (!text) return;
    appendMessage({
      user: 'system',
      text,
      ts: ts || new Date().toISOString()
    }, { isSystem: true, systemKind });
  };

  const applyRateLimitState = (payload) => {
    const retryAfter = Number(payload?.retry_after);
    if (!Number.isFinite(retryAfter) || retryAfter <= 0) return;
    const untilTs = Date.now() + retryAfter * 1000;
    rateLimitUntilTs = Math.max(rateLimitUntilTs, untilTs);
    if (payload?.message) {
      appendSystemMessage(payload.message, payload?.ts, 'rate_limit');
    }
    restoreFailedSendDraft();
    const tick = () => {
      if (!isRateLimited()) {
        clearRateLimitState();
        if (!isBanned() && chatSocket?.readyState === WebSocket.OPEN) {
          setStatus('connected');
        }
        return;
      }
      const remaining = getRateLimitSeconds();
      textInput.disabled = true;
      textInput.placeholder = `Wait ${remaining.toFixed(1)}s...`;
      setStatus(`slow mode ${remaining.toFixed(1)}s`);
    };
    tick();
    if (!rateLimitTimer) {
      rateLimitTimer = setInterval(tick, 200);
    }
  };

  const applyBannedState = (payload) => {
    const scope = payload?.scope === 'device'
      ? 'device'
      : payload?.scope === 'ip'
        ? 'ip'
        : 'chat';
    bannedInfo = {
      scope,
      ts: payload?.ts || null,
      message: String(payload?.message || 'You are banned from chat.').trim() || 'You are banned from chat.'
    };
    clearRateLimitState();
    textInput.disabled = true;
    textInput.placeholder = `Banned (${scope})`;
    clearReply();
    restoreFailedSendDraft();
    appendSystemMessage(bannedInfo.message, bannedInfo.ts, 'banned');
    setStatus(`banned (${scope})`);
    try { chatSocket?.close(); } catch (_) {}
  };

  const handleDeleted = (payload) => {
    const messageIdText = resolveIncomingMessageId(payload);
    if (!messageIdText) return;
    const row = messagesEl.querySelector(`.bm-chat-message[data-msg-id="${messageIdText}"]`);
    if (row) row.remove();
    if (unreadMessageIds.delete(messageIdText)) {
      renderUnreadBadge();
    }
    messageCache.delete(messageIdText);
    removeMapCommentSafe(messageIdText, 'handleDeleted');
    if (replyToId && messageIdText === replyToId) {
      clearReply();
    }
  };

  const scheduleReconnect = () => {
    const delay = reconnectAttempts === 0 ? 2000 : reconnectAttempts === 1 ? 4000 : 10000;
    reconnectAttempts = Math.min(reconnectAttempts + 1, 2);
    if (reconnectTimer) return;
    setStatus(`reconnecting in ${Math.round(delay / 1000)}s`);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
  };

  const connect = () => {
    if (chatSocket && (chatSocket.readyState === WebSocket.OPEN || chatSocket.readyState === WebSocket.CONNECTING)) {
      return;
    }
    if (chatDeviceIdHash === null) {
      // Hashing is async and takes a moment once; connect as soon as it is done (or failed).
      void chatDeviceIdReady.then(() => {
        if (chatDeviceIdHash === null) chatDeviceIdHash = '';
        connect();
      });
      return;
    }
    clearRateLimitState();
    bannedInfo = null;
    restoreChatInputState();
    setStatus('connecting');
    const buildChatUrl = () => {
      try {
        const url = new URL(CHAT_WS_URL);
        url.searchParams.set('user', getUserName());
        const deviceId = getDeviceId();
        if (deviceId) {
          url.searchParams.set('device_id', deviceId);
        }
        return url.toString();
      } catch (_) {
        const sep = CHAT_WS_URL.includes('?') ? '&' : '?';
        const deviceId = getDeviceId();
        const extra = deviceId ? `&device_id=${encodeURIComponent(deviceId)}` : '';
        return `${CHAT_WS_URL}${sep}user=${encodeURIComponent(getUserName())}${extra}`;
      }
    };
    const socket = new WebSocket(buildChatUrl());
    const connectionNonce = ++chatConnectionNonce;
    chatSocket = socket;
    socket.onopen = () => {
      if (socket !== chatSocket || connectionNonce !== chatConnectionNonce) return;
      reconnectAttempts = 0;
      clearRateLimitState();
      bannedInfo = null;
      restoreChatInputState();
      setStatus('connected');
    };
    socket.onclose = () => {
      if (socket !== chatSocket || connectionNonce !== chatConnectionNonce) return;
      if (isBanned()) {
        setStatus(`banned (${bannedInfo?.scope || 'chat'})`);
        return;
      }
      setStatus('disconnected');
      scheduleReconnect();
    };
    socket.onerror = () => {
      if (socket !== chatSocket || connectionNonce !== chatConnectionNonce) return;
      if (!isBanned()) {
        setStatus('error');
      }
    };
    socket.onmessage = (event) => {
      if (socket !== chatSocket || connectionNonce !== chatConnectionNonce) return;
      try {
        const payload = JSON.parse(event.data);
        if (payload?.type === 'chat') {
          appendMessage(payload);
        } else if (payload?.type === 'chat_deleted') {
          handleDeleted(payload);
        } else if (payload?.type === 'rate_limit') {
          applyRateLimitState(payload);
        } else if (payload?.type === 'banned') {
          applyBannedState(payload);
        }
      } catch (_) {}
    };
  };

  const sendMessage = () => {
    if (isBanned()) {
      setStatus(`banned (${bannedInfo?.scope || 'chat'})`);
      return;
    }
    if (isRateLimited()) {
      setStatus(`slow mode ${getRateLimitSeconds().toFixed(1)}s`);
      return;
    }
    let text = textInput.value.trim();
    if (!text) return;
    if (text.length > CHAT_MAX_TEXT_LEN) {
      text = text.slice(0, CHAT_MAX_TEXT_LEN);
      textInput.value = text;
    }
    const user = getUserName();
    if (userInput && userInput.value.trim() !== user) {
      userInput.value = user;
    }
    if (!chatSocket || chatSocket.readyState !== WebSocket.OPEN) {
      setStatus('disconnected');
      return;
    }
    const device_id = getDeviceId();
    const payload = {
      type: 'chat',
      text,
      user,
      username: user,
      name: user,
      Lt: user,
      ...(device_id ? { device_id } : {})
    };
    if (replyToId) {
      payload.reply_to = replyToId;
      queuePendingReply(user, text, replyToId);
    }
    pendingSendRestore = {
      text,
      replyToId: replyToId ? String(replyToId) : null,
      ts: Date.now()
    };
    try {
      chatSocket.send(JSON.stringify(payload));
    } catch (_) {
      setStatus('disconnected');
      restoreFailedSendDraft();
      return;
    }
    textInput.value = '';
    clearReply();
  };

  const setChatEnabled = (enabled) => {
    chatDetails.style.display = enabled ? '' : 'none';
    if (!enabled) {
      try { chatSocket?.close(); } catch (_) {}
      return;
    }
    connect();
  };

  window.setChatEnabled = setChatEnabled;

  if (chatInitialized) {
    setChatEnabled(!isChatDisabled());
    return;
  }
  chatInitialized = true;

  textInput.addEventListener('input', () => {
    enforceInputLimit(textInput, CHAT_MAX_TEXT_LEN);
  });
  userInput?.addEventListener('input', () => {
    enforceInputLimit(userInput, CHAT_MAX_USER_LEN);
  });

  textInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  });
  modCodeInput?.addEventListener('input', () => {
    GM.setValue('bmChatModCode', modCodeInput.value.trim());
    renderModerationControls();
  });
  messagesEl.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest('.bm-chat-delete') : null;
    if (!target) return;
    const row = target.closest('.bm-chat-message');
    const messageId = row?.getAttribute('data-msg-id');
    const messageIdNum = messageId ? Number(messageId) : NaN;
    if (!Number.isFinite(messageIdNum)) return;
    event.preventDefault();
    event.stopPropagation();
    moderateDelete(messageIdNum);
  });
  const banBtn = document.getElementById('bm-chat-ban-btn');
  const bansBtn = document.getElementById('bm-chat-bans-btn');
  banBtn?.addEventListener('click', () => {
    moderateBan(banTargetInput?.value, banTypeSelect?.value || 'ip', banReasonInput?.value);
  });
  bansBtn?.addEventListener('click', () => {
    fetchBans();
  });
  replyClear?.addEventListener('click', () => {
    clearReply();
    textInput.focus();
  });
  userInput?.addEventListener('change', () => {
    const user = getUserName();
    userInput.value = user;
    GM.setValue('bmChatUser', user);
    // Reconnect to apply new username via query params; server doesn't support identify frames
    try { chatSocket?.close(); } catch (_) {}
    connect();
  });

  Promise.all([
    GM.getValue('bmChatUser', '').catch(() => ''),
    GM.getValue('bmChatModCode', '').catch(() => ''),
    GM.getValue(CHAT_LAST_READ_ID_STORAGE_KEY, '').catch(() => '')
  ]).then(([savedUser, savedCode, savedLastReadId]) => {
    if (userInput && !userInput.value) {
      const fallback = document.getElementById('bm-user-name')?.textContent?.trim() || '';
      userInput.value = normalizeUser(savedUser || fallback);
    }
    if (modCodeInput && !modCodeInput.value) {
      modCodeInput.value = savedCode || '';
      renderModerationControls();
    }
    const normalizedLastReadId = normalizeMessageId(savedLastReadId);
    if (normalizedLastReadId) {
      lastReadMessageId = normalizedLastReadId;
      pruneUnreadByLastRead();
    }
    if (chatDetails.open) {
      markChatAsRead();
    } else {
      renderUnreadBadge();
    }
  }).finally(() => {
    setChatEnabled(!isChatDisabled());
  });

  document.addEventListener('keydown', (event) => {
    if (!event.altKey || event.key.toLowerCase() !== 'a') return;
    if (isChatDisabled()) return;
    const active = document.activeElement;
    if (active && active.tagName && ['INPUT', 'TEXTAREA'].includes(active.tagName) && active !== textInput && active !== userInput && active !== modCodeInput) {
      return;
    }
    const chatDetails = document.getElementById('bm-contain-chat');
    if (chatDetails && chatDetails.tagName === 'DETAILS') {
      chatDetails.open = true;
    }
    if (modCodeInput || modCodeRow) {
      const isHidden = modCodeRow ? modCodeRow.style.display === 'none' : modCodeInput.style.display === 'none';
      setModCodeVisible(isHidden);
      updateFloatingMessagesHeight();
      if (isHidden) {
        modCodeInput?.focus();
      } else {
        textInput.focus();
      }
    } else {
      textInput.focus();
    }
  });
}

/** What code to execute instantly in the client (webpage) to spy on fetch calls.
 * This code will execute outside of TamperMonkey's sandbox.
 * @since 0.11.15
 */
inject(() => {

  const script = document.currentScript; // Gets the current script HTML Script Element
  const consoleStyle = script?.getAttribute('bm-cStyle') || ''; // Gets the console style value that was passed in. Defaults to no styling if nothing was found
  const fetchedBlobQueue = new Map(); // Blobs being processed
  const REPORT_EVENT_TYPE = 'bm-report-request';
  const SAFE_MODE_EVENT_TYPE = 'bm-safe-mode';
  const safeModeStorageKey = script?.getAttribute('bm-safe-mode-storage-key') || 'bmSafeModeEnabled';
  let debugLoggingEnabled = script?.getAttribute('bm-debug') === 'true';
  let safeModeEnabled = false;
  const isDebugLoggingEnabledInjected = () => debugLoggingEnabled === true;
  const readSafeModeEnabled = () => {
    const scriptValue = script?.getAttribute('bm-safe-mode');
    if (scriptValue === 'true' || scriptValue === 'false') {
      return scriptValue === 'true';
    }
    try {
      const storedValue = window.localStorage?.getItem(safeModeStorageKey);
      return storedValue === '1' || storedValue === 'true';
    } catch (_) {
      return false;
    }
  };
  const syncSafeModeEnabled = (value) => {
    safeModeEnabled = value === true;
    try {
      window.localStorage?.setItem(safeModeStorageKey, safeModeEnabled ? '1' : '0');
    } catch (_) {}
  };
  syncSafeModeEnabled(readSafeModeEnabled());

  const postReportRequestPhase = (phase, endpoint) => {
    window.postMessage({
      source: 'blue-marble',
      type: REPORT_EVENT_TYPE,
      phase,
      endpoint: endpoint || ''
    }, '*');
  };

  const isReportUserEndpoint = (urlLike) => {
    if (!urlLike) return false;
    try {
      const parsed = new URL(String(urlLike), window.location.href);
      return parsed.pathname.includes('/report-user');
    } catch (_) {
      return String(urlLike).toLowerCase().includes('/report-user');
    }
  };

  // intercept 
  // const originalBroadcastChannel_onmessage = window.BroadcastChannel.prototype.onmessage;
  // function wrapped(...args) {
  //   console.log("BroadcastChannel onmessage", args);
  //   return originalBroadcastChannel_onmessage.apply(this, args);
  // }
  // window.BroadcastChannel.prototype.onmessage = wrapped;

  window.addEventListener('message', (event) => {
    const { source, endpoint, blobID, blobData, blink } = event.data ?? {};
    if (source === 'blue-marble' && event?.data?.type === SAFE_MODE_EVENT_TYPE) {
      syncSafeModeEnabled(event?.data?.enabled === true);
      return;
    }
    if (source === 'blue-marble' && event?.data?.type === 'bm-debug-logging') {
      debugLoggingEnabled = event?.data?.enabled === true;
      return;
    }
    if (source !== 'blue-marble' || !blobID || !blobData || endpoint) return;

    const elapsed = Number.isFinite(blink) ? (Date.now() - blink) : 0;

    if (isDebugLoggingEnabledInjected()) {
      console.groupCollapsed(`%c${name}%c: ${fetchedBlobQueue.size} Recieved IMAGE message about blob "${blobID}"`, consoleStyle, '');
      console.log(`Blob fetch took %c${String(Math.floor(elapsed/60000)).padStart(2,'0')}:${String(Math.floor(elapsed/1000) % 60).padStart(2,'0')}.${String(elapsed % 1000).padStart(3,'0')}%c MM:SS.mmm`, consoleStyle, '');
      console.log(fetchedBlobQueue);
      console.groupEnd();
    }

    const callback = fetchedBlobQueue.get(blobID); // Retrieves the blob based on the UUID

    // If the blobID is a valid function...
    if (typeof callback === 'function') {

      callback(blobData); // ...Retrieve the blob data from the blobID function
    } else {
      // ...else the blobID is unexpected. We don't know what it is, but we know for sure it is not a blob. This means we ignore it.

      console.warn(`%c${name}%c: Attempted to retrieve a blob (%s) from queue, but the blobID was not a function! Skipping...`, consoleStyle, '', blobID);
    }

    fetchedBlobQueue.delete(blobID); // Delete the blob from the queue, because we don't need to process it again
  });

  // Spys on "spontaneous" fetch requests made by the client
  const originalFetch = window.fetch; // Saves a copy of the original fetch

  // Archive tile CORS bypass: proxy requests to the archive tile server through the userscript.
  // MapLibre fetches raster tiles from Web Workers — we use BroadcastChannel so workers can
  // relay requests to the main thread, which posts to the TM side via window.postMessage.

  const BM_ARCHIVE_ORIGIN = 'https://wplace.eralyon.net';
  const BM_ARCHIVE_REQ = 'bm-archive-tile-req';
  const BM_ARCHIVE_DATA = 'bm-archive-tile-data';
  const BM_ARCHIVE_BC = 'bm-archive-bc';

  // Main-thread side of the BroadcastChannel relay: forward requests from any worker to TM
  const bmArchiveBc = new BroadcastChannel(BM_ARCHIVE_BC);
  bmArchiveBc.onmessage = (event) => {
    const d = event.data ?? {};
    if (d.type !== BM_ARCHIVE_REQ) return;
    console.error('[archive tile] BroadcastChannel relay: received req from worker, url=', d.url);
    window.postMessage({ source: 'blue-marble', type: BM_ARCHIVE_REQ, url: d.url, reqId: d.reqId }, '*');
  };
  // Forward TM responses back to all workers via BroadcastChannel
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const d = event.data ?? {};
    if (d.source !== 'blue-marble' || d.type !== BM_ARCHIVE_DATA) return;
    bmArchiveBc.postMessage({ type: BM_ARCHIVE_DATA, reqId: d.reqId, buffer: d.buffer, error: d.error });
  });

  // Main-thread bmArchiveFetch — used for Image.src intercept
  const bmArchiveFetch = (url) => new Promise((resolve, reject) => {
    const reqId = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    console.error('[archive tile] bmArchiveFetch requesting:', url);
    const handler = (event) => {
      if (event.source !== window) return;
      const d = event.data ?? {};
      if (d.source !== 'blue-marble' || d.type !== BM_ARCHIVE_DATA || d.reqId !== reqId) return;
      window.removeEventListener('message', handler);
      if (d.error) {
        console.error('[archive tile] bmArchiveFetch got error for:', url);
        reject(new Error('archive tile fetch failed'));
        return;
      }
      console.error('[archive tile] bmArchiveFetch got buffer, byteLength=', d.buffer?.byteLength, 'for:', url);
      resolve(d.buffer);
    };
    window.addEventListener('message', handler);
    window.postMessage({ source: 'blue-marble', type: BM_ARCHIVE_REQ, url, reqId }, '*');
  });

  // Inject fetch override into every Worker so MapLibre's tile workers are also covered
  (() => {
    const OriginalWorker = window.Worker;
    window.Worker = function(scriptURL, options) {
      // Build a blob that prepends the archive-tile fetch override before the real worker script
      const workerOverride = `
(function() {
  var BM_ARCHIVE_ORIGIN = '${BM_ARCHIVE_ORIGIN}';
  var BM_ARCHIVE_REQ = '${BM_ARCHIVE_REQ}';
  var BM_ARCHIVE_DATA = '${BM_ARCHIVE_DATA}';
  var BM_ARCHIVE_BC = '${BM_ARCHIVE_BC}';
  var bc = new BroadcastChannel(BM_ARCHIVE_BC);
  var pending = {};
  bc.onmessage = function(event) {
    var d = event.data || {};
    if (d.type !== BM_ARCHIVE_DATA) return;
    var p = pending[d.reqId];
    if (!p) return;
    delete pending[d.reqId];
    if (d.error) { p.reject(new Error('archive tile fetch failed')); return; }
    var blob = new Blob([d.buffer], { type: 'image/png' });
    var blobUrl = URL.createObjectURL(blob);
    originalFetch(blobUrl).then(function(res) { URL.revokeObjectURL(blobUrl); p.resolve(res); }).catch(p.reject);
  };
  var originalFetch = self.fetch;
  self.fetch = function() {
    var args = arguments;
    var url = (args[0] instanceof Request ? args[0].url : args[0]) || '';
    if (typeof url === 'string' && url.startsWith(BM_ARCHIVE_ORIGIN + '/tiles/')) {
      return new Promise(function(resolve, reject) {
        var reqId = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
        pending[reqId] = { resolve: resolve, reject: reject };
        bc.postMessage({ type: BM_ARCHIVE_REQ, url: url, reqId: reqId });
      });
    }
    return originalFetch.apply(self, args);
  };
})();
`;
      let workerScriptURL = scriptURL;
      const isModuleWorker = options && options.type === 'module';
      if (!isModuleWorker && (typeof scriptURL === 'string' || scriptURL instanceof URL)) {
        const scriptSrc = `${workerOverride}\nimportScripts(${JSON.stringify(String(scriptURL))});`;
        const blob = new Blob([scriptSrc], { type: 'application/javascript' });
        workerScriptURL = URL.createObjectURL(blob);
      }
      return new OriginalWorker(workerScriptURL, options);
    };
    window.Worker.prototype = OriginalWorker.prototype;
  })();

  // Hook Image.prototype src setter — fallback for non-worker tile loads
  (() => {
    const srcDescriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
    if (!srcDescriptor) return;
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      get: srcDescriptor.get,
      set(url) {
        if (typeof url === 'string' && url.startsWith(BM_ARCHIVE_ORIGIN + '/tiles/')) {
          console.error('[archive tile] Image.src intercepted:', url);
          const img = this;
          bmArchiveFetch(url).then((buffer) => {
            const blob = new Blob([buffer], { type: 'image/png' });
            const blobUrl = URL.createObjectURL(blob);
            srcDescriptor.set.call(img, blobUrl);
            img.addEventListener('load', () => URL.revokeObjectURL(blobUrl), { once: true });
            img.addEventListener('error', () => URL.revokeObjectURL(blobUrl), { once: true });
          }).catch(() => {
            img.dispatchEvent(new Event('error'));
          });
        } else {
          srcDescriptor.set.call(this, url);
        }
      },
      configurable: true,
    });
  })();

  // Pending paint check (see pendingPaintCheck.js). wplace draws each unsubmitted pixel into a
  // detached tile-sized canvas with a 1x1 putImageData, and removes it with a 1x1 clearRect. While
  // the check is on (an attribute on <html>), the box of pixels changed in each canvas is stored
  // on that canvas and one event per task tells the userscript side to read just that box.
  (() => {
    const PAINT_PREVIEW_DIRTY_EVENT = 'rusmarble-paint-preview-dirty';
    const PENDING_CHECK_ON_ATTRIBUTE = 'data-rusmarble-pending-check';
    const DIRTY_ATTRIBUTE = 'data-rusmarble-dirty';
    const proto = window.CanvasRenderingContext2D?.prototype;
    if (!proto) return;
    const boxes = new Map(); // canvas -> [minX, minY, maxX, maxY], flushed once per task
    let queued = false;
    const flush = () => {
      queued = false;
      for (const [canvas, box] of boxes) {
        // Not read yet by the userscript side: grow the box it will read.
        const pending = canvas.getAttribute(DIRTY_ATTRIBUTE)?.split(',').map(Number);
        if (pending?.length === 4 && pending.every(Number.isFinite)) {
          box[0] = Math.min(box[0], pending[0]);
          box[1] = Math.min(box[1], pending[1]);
          box[2] = Math.max(box[2], pending[2]);
          box[3] = Math.max(box[3], pending[3]);
        }
        canvas.setAttribute(DIRTY_ATTRIBUTE, box.join(','));
      }
      boxes.clear();
      document.dispatchEvent(new CustomEvent(PAINT_PREVIEW_DIRTY_EVENT));
    };
    const record = (context, x, y) => {
      if (!document.documentElement?.hasAttribute(PENDING_CHECK_ON_ATTRIBUTE)) return;
      const canvas = context?.canvas;
      if (!canvas || canvas.isConnected || canvas.width < 256 || canvas.width !== canvas.height) return;
      x = Math.trunc(Number(x)) || 0;
      y = Math.trunc(Number(y)) || 0;
      const box = boxes.get(canvas);
      if (box) {
        if (x < box[0]) box[0] = x;
        if (y < box[1]) box[1] = y;
        if (x > box[2]) box[2] = x;
        if (y > box[3]) box[3] = y;
      } else {
        boxes.set(canvas, [x, y, x, y]);
      }
      if (!queued) {
        queued = true;
        setTimeout(flush, 0);
      }
    };
    const originalPutImageData = proto.putImageData;
    proto.putImageData = function (imageData, dx, dy, ...rest) {
      const result = originalPutImageData.call(this, imageData, dx, dy, ...rest);
      if (imageData && imageData.width === 1 && imageData.height === 1) record(this, dx, dy);
      return result;
    };
    const originalClearRect = proto.clearRect;
    proto.clearRect = function (x, y, width, height) {
      const result = originalClearRect.call(this, x, y, width, height);
      if (width === 1 && height === 1) record(this, x, y);
      return result;
    };
  })();

  // Template colour picking. wplace's eyedropper reads its own overlay, then pending pixels, then
  // re-downloads the canvas tile on the main thread and reads the pixel from that. RusMarble's
  // crosses are a separate map layer, so the picker never saw them. The userscript side sees the
  // pick gesture first (capture phase) and arms the template colour under the pointer here with a
  // synchronous event; the next main-thread fetch of that tile gets that one pixel filled in, so
  // wplace's own picker selects the template colour. Map tiles load in workers and are untouched.
  const PICK_ARM_EVENT_TYPE = 'rusmarble-template-pick-arm';
  const PICK_ARM_TTL_MS = 1500;
  let armedTemplatePick = null; // {tileX, tileY, px, py, rgba: [r,g,b,a], expires}
  document.addEventListener(PICK_ARM_EVENT_TYPE, (event) => {
    try {
      const detail = typeof event.detail === 'string' ? JSON.parse(event.detail) : null;
      armedTemplatePick = detail && Array.isArray(detail.rgba)
        ? { ...detail, expires: Date.now() + PICK_ARM_TTL_MS }
        : null;
    } catch (_) {
      armedTemplatePick = null;
    }
  });
  const takeArmedTemplatePick = (url) => {
    const pick = armedTemplatePick;
    if (!pick || typeof url !== 'string') return null;
    if (Date.now() > pick.expires) {
      armedTemplatePick = null;
      return null;
    }
    const match = /\/tiles\/(\d+)\/(\d+)\.png(?:[?#]|$)/.exec(url);
    if (!match || Number(match[1]) !== pick.tileX || Number(match[2]) !== pick.tileY) return null;
    armedTemplatePick = null; // one fetch per pick
    return pick;
  };
  // wplace's picker fetches the tile as `fetch(url, {})` and reads just the one pixel from it (no
  // cache, no other use). For that exact call the network and the full-tile decode/re-encode are
  // skipped: a blank tile carrying only the template pixel is built directly. Any other caller
  // (progress scans pass a signal, other code passes no options) keeps the real tile below.
  const isWplacePickerTileFetch = (args) => {
    if (args.length !== 2 || typeof args[0] !== 'string') return false;
    const init = args[1];
    return !!init && typeof init === 'object' && Object.getPrototypeOf(init) === Object.prototype
      && Object.keys(init).length === 0;
  };
  let pickPngCrcTable = null;
  const pickPngCrc = (bytes) => {
    if (!pickPngCrcTable) {
      pickPngCrcTable = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        pickPngCrcTable[n] = c >>> 0;
      }
    }
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) crc = pickPngCrcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  };
  const pickPngChunk = (type, data) => {
    const chunk = new Uint8Array(12 + data.length);
    const view = new DataView(chunk.buffer);
    view.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) chunk[4 + i] = type.charCodeAt(i);
    chunk.set(data, 8);
    view.setUint32(8 + data.length, pickPngCrc(chunk.subarray(4, 8 + data.length)));
    return chunk;
  };
  /** A transparent RGBA PNG tile with one pixel set. Mostly zero bytes, so it deflates in a few ms. */
  const buildTemplatePickTile = async (pick, size = 1000) => {
    if (typeof CompressionStream !== 'function' || pick.px >= size || pick.py >= size) return null;
    const stride = 1 + size * 4; // filter byte (0 = None) + RGBA row
    const raw = new Uint8Array(size * stride);
    raw.set(pick.rgba, pick.py * stride + 1 + pick.px * 4);
    const idat = new Uint8Array(await new Response(
      new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))
    ).arrayBuffer());
    const ihdr = new Uint8Array(13);
    const ihdrView = new DataView(ihdr.buffer);
    ihdrView.setUint32(0, size);
    ihdrView.setUint32(4, size);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // RGBA
    const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const blob = new Blob([signature, pickPngChunk('IHDR', ihdr), pickPngChunk('IDAT', idat), pickPngChunk('IEND', new Uint8Array(0))], { type: 'image/png' });
    return new Response(blob, { status: 200, statusText: 'OK', headers: { 'content-type': 'image/png' } });
  };
  const applyTemplatePickToResponse = async (response, pick) => {
    const tileSize = 1000;
    let bitmap = null;
    if (response.ok) {
      bitmap = await createImageBitmap(await response.clone().blob());
    } else if (response.status !== 404) {
      return response; // let wplace see and handle the real error
    }
    const width = bitmap?.width || tileSize;
    const height = bitmap?.height || tileSize;
    if (pick.px >= width || pick.py >= height) {
      bitmap?.close?.();
      return response;
    }
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (bitmap) {
      context.drawImage(bitmap, 0, 0);
      bitmap.close?.();
    }
    const [r, g, b, a] = pick.rgba;
    context.clearRect(pick.px, pick.py, 1, 1);
    const pixel = context.createImageData(1, 1);
    pixel.data[0] = r;
    pixel.data[1] = g;
    pixel.data[2] = b;
    pixel.data[3] = a;
    context.putImageData(pixel, pick.px, pick.py);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    const headers = new Headers(response.headers);
    headers.set('content-type', 'image/png');
    headers.delete('content-length');
    headers.delete('content-encoding');
    return new Response(blob, { status: 200, statusText: 'OK', headers });
  };

  // Overrides fetch (main thread fallback — worker path above covers MapLibre workers)
  window.fetch = async function(...args) {

    const blink = Date.now(); // Current time
    const endpointName = ((args[0] instanceof Request) ? args[0]?.url : args[0]) || 'ignore';

    // Intercept archive tile requests and proxy through TM to bypass CORS
    if (typeof endpointName === 'string' && endpointName.startsWith(BM_ARCHIVE_ORIGIN + '/tiles/')) {
      console.error('[archive tile] main-thread fetch intercepted:', endpointName);
      return bmArchiveFetch(endpointName).then((buffer) => {
        console.error('[archive tile] main-thread fetch resolved, byteLength=', buffer?.byteLength);
        const blob = new Blob([buffer], { type: 'image/png' });
        const blobUrl = URL.createObjectURL(blob);
        return originalFetch(blobUrl).then((res) => { URL.revokeObjectURL(blobUrl); return res; });
      }).catch((err) => {
        console.error('[archive tile] main-thread fetch rejected:', err?.message);
        throw err;
      });
    }

    const templatePick = safeModeEnabled ? null : takeArmedTemplatePick(endpointName);
    if (templatePick) {
      if (isWplacePickerTileFetch(args)) {
        try {
          const quick = await buildTemplatePickTile(templatePick);
          if (quick) return quick;
        } catch (error) {
          console.error(`%c${name}%c: Failed to build the template pick tile: `, consoleStyle, '', error);
        }
      }
      const pickResponse = await originalFetch.apply(this, args);
      try {
        return await applyTemplatePickToResponse(pickResponse, templatePick);
      } catch (error) {
        console.error(`%c${name}%c: Failed to apply the template colour pick: `, consoleStyle, '', error);
        return pickResponse;
      }
    }

    const isReportRequest = !safeModeEnabled && isReportUserEndpoint(endpointName);
    if (isReportRequest) {
      postReportRequestPhase('start', endpointName);
    }

    let response;
    try {
      response = await originalFetch.apply(this, args); // Sends a fetch
    } catch (error) {
      if (isReportRequest) {
        postReportRequestPhase('end', endpointName);
      }
      throw error;
    }
    if (isReportRequest) {
      postReportRequestPhase('end', endpointName);
    }
    if (safeModeEnabled) {
      return response;
    }
    const cloned = response.clone(); // Makes a copy of the response

    // Check Content-Type to only process JSON
    const contentType = cloned.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      if (isDebugLoggingEnabledInjected()) {
        console.log(`%c${name}%c: Sending JSON message about endpoint "${endpointName}"`, consoleStyle, '');
      }
      // Sends a message about the endpoint it spied on
      if (endpointName.endsWith("/tile/random")) {
        // modify the response to send to desired coordinate

        return new Promise((resolve) => {
          const blobUUID = crypto.randomUUID(); // Generates a random UUID
          fetchedBlobQueue.set(blobUUID, (blobProcessed) => {
            // The response that triggers when the blob is finished processing

            // Creates a new response
            resolve(new Response(blobProcessed, {
              headers: cloned.headers,
              status: cloned.status,
              statusText: cloned.statusText
            }));

            if (isDebugLoggingEnabledInjected()) {
              console.log(`%c${name}%c: ${fetchedBlobQueue.size} Processed blob "${blobUUID}"`, consoleStyle, '');
            }
          });

          cloned.json()
          .then(jsonData => {
            window.postMessage({
              source: 'blue-marble',
              endpoint: endpointName,
              blobID: blobUUID,
              jsonData: jsonData,
              blink: blink
            }, '*');
          })
          .catch(err => {
            console.error(`%c${name}%c: Failed to parse JSON: `, consoleStyle, '', err);
          });
        });
      } if (endpointName.includes("/s0/pixel/") && endpointName.includes("?x=") && endpointName.includes("&y=") && cloned.status === 400) {
        // try to fix the JSON response
        return new Promise((resolve, reject) => {
          const cloned2 = response.clone();
          cloned2.text().then(text => {
            const errorPrefix = '{"error":"Invalid x","status":400}';
            if (text.startsWith(errorPrefix)) {
              const fixedPayload = text.slice(errorPrefix.length);
              console.error("Fixed", fixedPayload);
              try {
                const actualPayload = JSON.parse(fixedPayload);
                console.error("actualPayload", actualPayload);
                window.postMessage({
                  source: 'blue-marble',
                  endpoint: endpointName,
                  jsonData: actualPayload,
                  blink: blink
                }, '*');

                // Creates a new response
                resolve(new Response(fixedPayload, {
                  headers: cloned.headers,
                  status: 200,
                  statusText: 'OK'
                }));
              } catch (err) {
                console.error(`%c${name}%c: Failed to parse JSON: `, consoleStyle, '', err);
                // Return the original 400 response
                resolve(response);
              }
            } else {
              // Return the original 400 response
              resolve(response);
            }
          }).catch(err => {
            console.error(`%c${name}%c: Failed to get Content: `, consoleStyle, '', err);
            // Return the original 400 response
            resolve(response);
          });
        });
      } else {
        cloned.json()
        .then(jsonData => {
          window.postMessage({
            source: 'blue-marble',
            endpoint: endpointName,
            jsonData: jsonData,
            blink: blink
          }, '*');
        })
        .catch(err => {
          console.error(`%c${name}%c: Failed to parse JSON: `, consoleStyle, '', err);
        });
      }
    } else if (contentType.includes('image/') && (!endpointName.includes('openfreemap') && !endpointName.includes('maps'))) {
      // Fetch custom for all images but opensourcemap.
      // Read the clone in the background: awaiting it here held the page's own tile response
      // back until the whole body had downloaded, on every tile.
      cloned.blob().then((blob) => {
        if (isDebugLoggingEnabledInjected()) {
          console.log(`%c${name}%c: ${fetchedBlobQueue.size} Sending IMAGE message about endpoint "${endpointName}"`, consoleStyle, '');
        }

        // Send the received blob
        window.postMessage({
          source: 'blue-marble',
          endpoint: endpointName,
          lastModified: cloned.headers.get("Last-Modified"),
          blobData: blob,
          blink: blink
        });
      }).catch((err) => {
        console.error(`%c${name}%c: Failed to read image body: `, consoleStyle, '', err);
      });
    }

    return response; // Returns the original response
  };

  const originalXhrOpen = window.XMLHttpRequest?.prototype?.open;
  const originalXhrSend = window.XMLHttpRequest?.prototype?.send;
  if (originalXhrOpen && originalXhrSend) {
    window.XMLHttpRequest.prototype.open = function(method, url, ...rest) {
      if (safeModeEnabled) {
        this.__bmReportEndpoint = null;
        this.__bmIsReportRequest = false;
        return originalXhrOpen.call(this, method, url, ...rest);
      }
      this.__bmReportEndpoint = url;
      this.__bmIsReportRequest = isReportUserEndpoint(url);
      return originalXhrOpen.call(this, method, url, ...rest);
    };
    window.XMLHttpRequest.prototype.send = function(...rest) {
      if (safeModeEnabled || !this.__bmIsReportRequest) {
        return originalXhrSend.apply(this, rest);
      }
      if (this.__bmIsReportRequest) {
        const endpoint = this.__bmReportEndpoint;
        postReportRequestPhase('start', endpoint);
        const onLoadEnd = () => {
          this.removeEventListener('loadend', onLoadEnd);
          postReportRequestPhase('end', endpoint);
        };
        this.addEventListener('loadend', onLoadEnd);
      }
      return originalXhrSend.apply(this, rest);
    };
  }

  let mapPrototypeRestoreTimer = null;
  const hookedMapFuncs = {
    "values": Map.prototype.values
  };
  const hookedMapValues = function (...args) {
    // Wrap the iterator lazily so we inspect each value as wplace consumes it, without
    // exhausting the iterator we return (the old Array.from() approach returned a spent iterator).
    const iterator = hookedMapFuncs.values.apply(this, args);
    return {
      [Symbol.iterator]() { return this; },
      next() {
        const result = iterator.next();
        if (!result.done) {
          const value = result.value;
          if (value && value["maps"] instanceof Set) {
            // Legacy structure: a Set of maplibre maps.
            for (const y of value["maps"]) {
              if (y && y["flyTo"]) { document.head["__bmmap"] = y; restoreMapPrototype(); break; }
            }
          } else if (value && value["_map"] && value["_map"]["flyTo"]) {
            // Current wplace (Svelte 5) structure: a wrapper object exposing the map as `_map`.
            document.head["__bmmap"] = value["_map"];
            restoreMapPrototype();
          }
        }
        return result;
      },
    };
  };
  const restoreMapPrototype = function () {
    removeMapConstructionTrap();
    if (mapPrototypeRestoreTimer !== null) {
      clearTimeout(mapPrototypeRestoreTimer);
      mapPrototypeRestoreTimer = null;
    }
    for (const key in hookedMapFuncs) {
      // Only unpatch what is still ours. If another script layered its own hook on top after
      // us, blindly assigning the builtin back would silently clobber theirs.
      if (Map.prototype[key] === hookedMapValues) {
        Map.prototype[key] = hookedMapFuncs[key];
      }
    }
  };
  // Don't hook "set", "get", "has", some Proxy object doing something like "setDefault" may make it into infinite recursion
  // [].forEach(key => {
  //   hookedMapFuncs[key] = Map.prototype[key];
  //   Map.prototype[key] = function (...args) {
  //     this.values(); // call this once
  //     return hookedMapFuncs[key].call(this, ...args);
  //   };
  // });
  // Catches the maplibre map while it is being built. Its constructor creates the input handlers,
  // and each of them does `this._map = map` (plain assignment), which reaches this accessor on
  // Object.prototype for any object without its own `_map`. The value is stored as an own data
  // property right away, so every object behaves exactly as without the trap, and the trap is
  // removed the moment the map is seen. Needed because the Map.prototype.values hook below only
  // fires once wplace iterates its crosshair tiles, i.e. after the first click on the map.
  const MAP_TRAP_KEY = "_map";
  let mapConstructionTrapInstalled = false;
  function removeMapConstructionTrap() {
    if (!mapConstructionTrapInstalled) { return; }
    mapConstructionTrapInstalled = false;
    try { delete Object.prototype[MAP_TRAP_KEY]; } catch (_) {}
  }
  if (!Object.prototype.hasOwnProperty(MAP_TRAP_KEY)) {
    try {
      Object.defineProperty(Object.prototype, MAP_TRAP_KEY, {
        "configurable": true,
        "enumerable": false,
        "get": function () { return undefined; },
        "set": function (value) {
          try {
            Object.defineProperty(this, MAP_TRAP_KEY, { "value": value, "writable": true, "configurable": true, "enumerable": true });
          } catch (_) {}
          if (value && typeof value["flyTo"] === "function" && typeof value["addSource"] === "function" && !document.head?.["__bmmap"]) {
            document.head["__bmmap"] = value;
            restoreMapPrototype();
          }
        },
      });
      mapConstructionTrapInstalled = true;
    } catch (_) {}
  }
  Map.prototype.values = hookedMapValues;
  // Patching a builtin on Map.prototype disables SpiderMonkey's (and V8's) inline fast path for
  // Map iteration process-wide, and wplace is Svelte 5 — very Map-heavy. The hook normally
  // removes itself the moment it spots the maplibre instance, but if wplace ever changes shape
  // so that never matches, leaving it installed taxes every Map iteration for the whole session.
  // The map is constructed during page load, so anything past this deadline is a lost cause.
  // Only visible time counts: a tab opened in the background (session restore, middle-click) is
  // throttled and may not build the map for minutes. A wall-clock deadline expired there, the
  // hook came off before the map existed, and that whole session had no crosses.
  const MAP_HOOK_VISIBLE_DEADLINE_MS = 60000;
  let mapHookVisibleMsLeft = MAP_HOOK_VISIBLE_DEADLINE_MS;
  let mapHookArmedAt = 0;
  const disarmMapHookDeadline = () => {
    if (mapPrototypeRestoreTimer === null) { return; }
    clearTimeout(mapPrototypeRestoreTimer);
    mapPrototypeRestoreTimer = null;
    mapHookVisibleMsLeft = Math.max(0, mapHookVisibleMsLeft - (Date.now() - mapHookArmedAt));
  };
  const armMapHookDeadline = () => {
    if (mapPrototypeRestoreTimer !== null || document.head["__bmmap"] || Map.prototype.values !== hookedMapValues) { return; }
    mapHookArmedAt = Date.now();
    mapPrototypeRestoreTimer = setTimeout(() => {
      mapPrototypeRestoreTimer = null;
      document.removeEventListener('visibilitychange', onMapHookVisibilityChange);
      if (document.head["__bmmap"]) { return; }
      document.head["__bmMapHookExpired"] = new Date().toISOString();
      console.warn(`%c${name}%c: map handle not found before deadline; removing the Map.prototype.values hook.`, consoleStyle, '');
      restoreMapPrototype();
    }, mapHookVisibleMsLeft);
  };
  const onMapHookVisibilityChange = () => {
    if (document.head["__bmmap"] || Map.prototype.values !== hookedMapValues) {
      document.removeEventListener('visibilitychange', onMapHookVisibilityChange);
      return;
    }
    if (document.hidden) { disarmMapHookDeadline(); } else { armMapHookDeadline(); }
  };
  document.addEventListener('visibilitychange', onMapHookVisibilityChange);
  if (!document.hidden) { armMapHookDeadline(); }
});

// Bundled fonts are independent of the CSS delivery path, so register them first.
GM.addStyle(buildFontFaceCss());

// Imports the CSS file (inline build) or remote fallback
if (typeof __INLINE_CSS__ !== 'undefined' && __INLINE_CSS__) {
  GM.addStyle(__INLINE_CSS__);
} else {
  GM_xmlhttpRequest({
    method: "GET",
    url: CSS_BM_File,
    onload: (response) => {
      if (response.status >= 200 && response.status < 300) {
        GM.addStyle(response.responseText);
      } else {
        consoleWarn(`%c${name}%c: Failed to load CSS (${response.status}) from ${CSS_BM_File}`, consoleStyle, '');
        if (isDebugLoggingEnabled()) {
          console.log(`${name}: CSS load failed`, { status: response.status, url: CSS_BM_File });
        }
      }
    },
    onerror: (err) => {
      consoleWarn(`%c${name}%c: Failed to load CSS from ${CSS_BM_File}`, consoleStyle, '', err);
      if (isDebugLoggingEnabled()) {
        console.log(`${name}: CSS load error`, { url: CSS_BM_File, err });
      }
    }
  });
}

// CONSTRUCTORS
const overlayMain = new Overlay(name, version); // Constructs a new Overlay object for the main overlay
const templateManager = new TemplateManager(name, version, overlayMain); // Constructs a new TemplateManager object
templateManagerRef = templateManager;
templateManager.setLivePixelsFetcher(getLiveTilePixels);
const apiManager = new ApiManager(templateManager); // Constructs a new ApiManager object

/** The colour of the top enabled template at a world pixel, as `[r, g, b, a]` for wplace's tile
 * picker (#deface → alpha 0, i.e. Transparent), or `null` when no template pixel is there or its
 * colour is not on the palette. Reads the chunk samples already decoded for progress; a tile
 * whose samples are not in memory counts as empty.
 */
const getTemplatePickColorAt = (tileX, tileY, px, py) => {
  for (const template of templateManager.templatesArray ?? []) {
    if (!templateManager.isTemplateUserEnabled(template)) continue;
    for (const tileKey of template.getChunkKeys()) {
      const [tx, ty, cx, cy] = tileKey.split(',').map(Number);
      if (tx !== tileX || ty !== tileY || px < cx || py < cy) continue;
      let samples = null;
      try { samples = template.decodeStoredChunkSamples(tileKey); } catch (_) {}
      if (!samples) continue;
      const sx = px - cx;
      const sy = py - cy;
      for (let s = 0; s < samples.count; s++) {
        if (samples.x[s] !== sx || samples.y[s] !== sy) continue;
        if ((samples.flags[s] & 1) !== 0) return [0, 0, 0, 0]; // TEMPLATE_CHUNK_SAMPLE_FLAG_DEFACE
        if (samples.a[s] < 64) break; // the progress scan's transparency cut
        const rgb = [samples.r[s], samples.g[s], samples.b[s]];
        return rgbToMeta.has(rgb.join(',')) ? [...rgb, 255] : null;
      }
    }
  }
  return null;
};

/** Arms the page fetch hook (see PICK_ARM_EVENT_TYPE in the injected script) with the template
 * colour under a wplace colour-pick gesture: a click with the eyedropper tool, or the instant
 * eyedropper (middle click) while painting. Runs in the capture phase, before wplace's handlers
 * start the pick, and never touches the palette itself — wplace's own picker selects the colour.
 */
const installTemplateColorPick = () => {
  const PICK_ARM_EVENT_TYPE = 'rusmarble-template-pick-arm';
  const arm = (event) => {
    const canvas = getMapCanvasElement();
    if (!canvas || !(event.target instanceof Node) || !canvas.parentElement?.contains(event.target)) return;
    const isToolClick = event.type === 'click' && event.button === 0
      && String(canvas.style.cursor || '').includes('color-picker');
    const isInstantPick = event.type === 'mousedown' && event.button === 1
      && !!document.querySelector('.game-paint-panel, .rounded-t-box');
    if (!isToolClick && !isInstantPick) return;
    const rect = canvas.getBoundingClientRect();
    const geo = unprojectScreenToGeo(event.clientX - rect.left, event.clientY - rect.top);
    if (!geo) return;
    const [[tileX, tileY], [px, py]] = coordsGeoCoordsToTileCoords(geo[0], geo[1]);
    const rgba = getTemplatePickColorAt(tileX, tileY, px, py);
    // Always dispatched, so a pick with no template pixel clears an older armed one.
    document.dispatchEvent(new CustomEvent(PICK_ARM_EVENT_TYPE, {
      detail: JSON.stringify(rgba ? { tileX, tileY, px, py, rgba } : null),
    }));
  };
  document.addEventListener('mousedown', arm, true);
  document.addEventListener('click', arm, true);
};
installTemplateColorPick();
const pendingPaintCheck = installPendingPaintCheck({ getMap: () => resolveTemplateOverlayMapInstance(), templateManager });
// Effects that play when someone opens a pixel painted by a user who set them up.
const pixelEffectsStore = createPixelEffectsStore({
  baseUrl: TEMPLATE_SYNC_BASE_URL,
  onUpdate: () => {
    apiManager.refreshPixelEffects();
    prewarmPixelEffects(pixelEffectsStore.all());
  },
});
apiManager.getPixelEffects = (userId) => pixelEffectsStore.getFor(userId);
void pixelEffectsStore.refresh();
// Built-in configs are known right away; get their sprites ready before anyone opens a pixel.
prewarmPixelEffects(pixelEffectsStore.all());
let templateViewportOverlayRefreshBound = false;
let templateViewportOverlayRefreshMap = null;
let templateViewportOverlayRefreshHandler = null;

function isSafeModeActive() {
  return templateManager.isSafeModeEnabled?.() ?? false;
}

function resolveTemplateOverlayMapInstance() {
  const direct = document.head?.['__bmmap'];
  if (direct && typeof direct['on'] === 'function') return direct;
  const fallback = findMapHandleButton()?.['__click']?.[3]?.['v'];
  if (fallback && typeof fallback['on'] === 'function') return fallback;
  return null;
}

/** Grey out template-list rows whose template has no tile in view, whether it is ticked or not.
 * Only a class flip, so it is cheap enough to run on every moveend. Uses the same padded viewport
 * as the auto enable/disable, and skips templates kept on by hand, so a ticked row is never greyed.
 */
function markOffscreenTemplateRows() {
  const rows = document.querySelectorAll('#bm-templatefilter-list [data-sort-id]');
  if (!rows.length) return;
  const visiblePrefixes = templateManager?.isOffscreenCullingOn?.()
    ? templateManager.getVisibleTilePrefixes()
    : null;
  const bySortID = new Map((templateManager?.templatesArray ?? []).map((template) => [String(template.sortID), template]));
  rows.forEach((row) => {
    const template = bySortID.get(row.dataset.sortId);
    const offscreen = !!(visiblePrefixes?.size && template && template.keepOn !== true && !templateManager.isTemplateInPrefixes(template, visiblePrefixes));
    row.classList.toggle('bm-template-offscreen', offscreen);
  });
}

const OVERLAY_MIN_WIDTH = 220;
const OVERLAY_MIN_HEIGHT = 160;
let overlayResizeGrip = null;
let overlayResizeCleanup = null;

/** Apply a stored overlay size. The width/height live in custom properties read by the
 * `.bm-overlay-resized` rule, so the minimize toggle's inline width/max-width can't undo them.
 * @param {HTMLElement} overlay
 * @param {{width: number, height: number}|null} size
 */
function applyOverlaySize(overlay, size) {
  const width = Number(size?.width) || 0;
  const height = Number(size?.height) || 0;
  overlayWantedHeight = height;
  overlay.classList.toggle('bm-overlay-resized', width > 0);
  if (width > 0) overlay.style.setProperty('--bm-overlay-width', `${Math.round(width)}px`);
  else overlay.style.removeProperty('--bm-overlay-width');
  if (height > 0) overlay.style.setProperty('--bm-overlay-height', `${Math.round(height)}px`);
  else overlay.style.removeProperty('--bm-overlay-height');
  fitOverlayListsToHeight(overlay);
}

const OVERLAY_LIST_BASE_HEIGHT = 156;

// The height the user dragged to. The overlay itself may be shorter: it never outgrows its content.
let overlayWantedHeight = 0;

/** Hand the height a resized overlay has over its content to the scrolling lists, each only up to
 * what its content needs. Once nothing is left to show, the overlay stops growing: stretching a
 * section further would only add empty space. It grows on to the chosen height as content arrives.
 * @param {HTMLElement} overlay
 */
function fitOverlayListsToHeight(overlay) {
  const lists = ['bm-templatefilter-list', 'bm-colorfilter-list']
    .map((id) => document.getElementById(id))
    .filter(Boolean);
  // These two keep their own default heights, which the stylesheet sets per theme.
  const styledLists = ['bm-user_setting-list', 'bm-chat-messages']
    .map((id) => document.getElementById(id))
    .filter((list) => list && overlay.contains(list));
  for (const list of lists) list.style.maxHeight = `${OVERLAY_LIST_BASE_HEIGHT}px`;
  for (const list of styledLists) list.style.removeProperty('--rm-list-height');

  const target = overlayWantedHeight;
  if (!(target > 0) || overlay.classList.contains('bm-overlay-minimized') || isMobileLayout()) return;

  // Natural height with the lists at their base size.
  overlay.style.setProperty('--bm-overlay-height', 'auto');
  let spare = target - overlay.getBoundingClientRect().height;

  for (const list of [...lists, ...styledLists]) {
    if (spare <= 0) break;
    if (list.closest('details')?.open === false) continue;
    const need = list.scrollHeight - list.clientHeight;
    if (need <= 0) continue;
    const give = Math.min(spare, need);
    const height = `${Math.floor(list.getBoundingClientRect().height + give)}px`;
    if (styledLists.includes(list)) list.style.setProperty('--rm-list-height', height);
    else list.style.maxHeight = height;
    spare -= give;
  }
  if (spare <= 0) overlay.style.setProperty('--bm-overlay-height', `${Math.round(target)}px`);
}

/** Adds a bottom-right grip for resizing the main overlay; double-click it to reset.
 * The grip lives on <body> and tracks the overlay's corner: inside the overlay it would scroll
 * away with the content once a set height makes the overlay scroll.
 */
function initOverlayResize() {
  const overlay = document.getElementById('bm-overlay');
  if (!overlay) return;
  overlayResizeCleanup?.();

  applyOverlaySize(overlay, templateManager.getOverlaySize());

  const grip = document.createElement('div');
  grip.id = 'bm-overlay-resize-grip';
  grip.title = t('overlay.resizeTitle');
  document.body.appendChild(grip);
  overlayResizeGrip = grip;

  let frame = 0;
  const placeGrip = () => {
    frame = 0;
    if (!overlay.isConnected) { overlayResizeCleanup?.(); return; }
    // Not offsetParent: it is always null for a position:fixed element like the overlay.
    const rect = overlay.getBoundingClientRect();
    const hidden = overlay.classList.contains('bm-overlay-minimized')
      || isMobileLayout()
      || rect.width === 0
      || rect.height === 0;
    grip.style.display = hidden ? 'none' : '';
    if (hidden) return;
    grip.style.left = `${rect.right - 16}px`;
    grip.style.top = `${rect.bottom - 16}px`;
  };
  const schedulePlace = () => { if (!frame) frame = requestAnimationFrame(placeGrip); };

  // Dragging writes the overlay's transform every frame, minimize toggles a class, and the
  // content can change size at any time — all of which move the corner.
  const resizeObserver = new ResizeObserver(schedulePlace);
  resizeObserver.observe(overlay);
  const mutationObserver = new MutationObserver(schedulePlace);
  mutationObserver.observe(overlay, { attributes: true, attributeFilter: ['style', 'class'] });
  window.addEventListener('resize', schedulePlace);
  document.addEventListener('bm-overlay-minimized-changed', schedulePlace);

  // The lists' share of the height depends on how much they hold and which sections are open.
  let refitFrame = 0;
  const scheduleRefit = () => {
    if (refitFrame || resizing) return;
    refitFrame = requestAnimationFrame(() => { refitFrame = 0; fitOverlayListsToHeight(overlay); });
  };
  const contentObserver = new MutationObserver(scheduleRefit);
  for (const id of ['bm-templatefilter-list', 'bm-colorfilter-list', 'bm-chat-messages']) {
    const list = document.getElementById(id);
    if (list) contentObserver.observe(list, { childList: true, subtree: true });
  }
  overlay.addEventListener('toggle', scheduleRefit, true); // <details> open/close; doesn't bubble
  window.addEventListener('resize', scheduleRefit);
  document.addEventListener('bm-overlay-minimized-changed', scheduleRefit);
  document.addEventListener('bm-layout-theme-changed', scheduleRefit); // row heights differ per theme
  document.addEventListener('bm-status-shape-changed', scheduleRefit);
  document.addEventListener('rm-settings-filtered', scheduleRefit);

  let resizing = null;
  const onPointerDown = (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = overlay.getBoundingClientRect();
    // Pin the top-left corner the way the drag handler does, so a right-anchored overlay grows
    // towards the grip instead of away from it.
    overlay.style.transform = `translate(${rect.left}px, ${rect.top}px)`;
    overlay.style.left = '0px';
    overlay.style.top = '0px';
    overlay.style.right = '';
    overlay.classList.add('bm-overlay-resizing');
    resizing = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, width: rect.width, height: rect.height, left: rect.left, top: rect.top };
    try { grip.setPointerCapture(event.pointerId); } catch (_) {}
    document.body.style.userSelect = 'none';
  };
  const onPointerMove = (event) => {
    if (!resizing || event.pointerId !== resizing.pointerId) return;
    const maxWidth = Math.max(OVERLAY_MIN_WIDTH, window.innerWidth - resizing.left - 8);
    const maxHeight = Math.max(OVERLAY_MIN_HEIGHT, window.innerHeight - resizing.top - 8);
    const width = Math.min(maxWidth, Math.max(OVERLAY_MIN_WIDTH, resizing.width + event.clientX - resizing.startX));
    const height = Math.min(maxHeight, Math.max(OVERLAY_MIN_HEIGHT, resizing.height + event.clientY - resizing.startY));
    resizing.current = { width, height };
    applyOverlaySize(overlay, resizing.current);
  };
  const onPointerUp = (event) => {
    if (!resizing || event.pointerId !== resizing.pointerId) return;
    const size = resizing.current;
    resizing = null;
    overlay.classList.remove('bm-overlay-resizing');
    document.body.style.userSelect = '';
    try { grip.releasePointerCapture(event.pointerId); } catch (_) {}
    if (size) templateManager.setOverlaySize(size);
  };
  const onDoubleClick = (event) => {
    event.preventDefault();
    applyOverlaySize(overlay, null);
    templateManager.setOverlaySize(null);
  };
  grip.addEventListener('pointerdown', onPointerDown);
  grip.addEventListener('pointermove', onPointerMove);
  grip.addEventListener('pointerup', onPointerUp);
  grip.addEventListener('pointercancel', onPointerUp);
  grip.addEventListener('dblclick', onDoubleClick);

  overlayResizeCleanup = () => {
    resizeObserver.disconnect();
    mutationObserver.disconnect();
    contentObserver.disconnect();
    overlay.removeEventListener('toggle', scheduleRefit, true);
    window.removeEventListener('resize', schedulePlace);
    window.removeEventListener('resize', scheduleRefit);
    document.removeEventListener('bm-overlay-minimized-changed', schedulePlace);
    document.removeEventListener('bm-overlay-minimized-changed', scheduleRefit);
    document.removeEventListener('bm-layout-theme-changed', scheduleRefit);
    document.removeEventListener('bm-status-shape-changed', scheduleRefit);
    document.removeEventListener('rm-settings-filtered', scheduleRefit);
    if (frame) cancelAnimationFrame(frame);
    if (refitFrame) cancelAnimationFrame(refitFrame);
    grip.remove();
    if (overlayResizeGrip === grip) overlayResizeGrip = null;
    overlayResizeCleanup = null;
  };
  placeGrip();
}

function bindTemplateViewportOverlayRefresh() {
  if (templateViewportOverlayRefreshBound || isSafeModeActive()) return;
  doAfterMapFound(() => {
    if (templateViewportOverlayRefreshBound || isSafeModeActive()) return;
    const map = resolveTemplateOverlayMapInstance();
    if (!map || typeof map['on'] !== 'function') return;
    const refreshVisibleOverlay = () => {
      if (isSafeModeActive()) return;
      markOffscreenTemplateRows();
      if (!(templateManager?.templatesArray ?? []).some((template) => templateManager.isTemplateUserEnabled(template))) {
        return;
      }
      templateManager.createOverlayOnMapVisibleOnly();
    };
    ['moveend', 'zoomend', 'resize'].forEach((eventName) => {
      map['on'](eventName, refreshVisibleOverlay);
    });
    templateViewportOverlayRefreshMap = map;
    templateViewportOverlayRefreshHandler = refreshVisibleOverlay;
    templateViewportOverlayRefreshBound = true;
  });
}

function unbindTemplateViewportOverlayRefresh() {
  if (!templateViewportOverlayRefreshBound || !templateViewportOverlayRefreshMap || !templateViewportOverlayRefreshHandler) {
    templateViewportOverlayRefreshBound = false;
    templateViewportOverlayRefreshMap = null;
    templateViewportOverlayRefreshHandler = null;
    return;
  }
  if (typeof templateViewportOverlayRefreshMap['off'] === 'function') {
    ['moveend', 'zoomend', 'resize'].forEach((eventName) => {
      templateViewportOverlayRefreshMap['off'](eventName, templateViewportOverlayRefreshHandler);
    });
  }
  templateViewportOverlayRefreshBound = false;
  templateViewportOverlayRefreshMap = null;
  templateViewportOverlayRefreshHandler = null;
}

const { openCustomThemeEditor } = createCustomThemeUi({
  t,
  applyOverlayVarsToFloatingElement,
  previewCustomTheme,
  previewCustomThemeToken,
  getCustomTheme: () => templateManager?.getCustomTheme?.(),
  getCustomThemeApplyToSite: () => templateManager?.getCustomThemeApplyToSite?.() ?? false,
  saveCustomTheme: async (colors, applyToSite) => {
    await templateManager?.setCustomTheme?.(colors);
    await templateManager?.setCustomThemeApplyToSite?.(applyToSite);
    applyLayoutTheme(CUSTOM_LAYOUT_THEME);
  },
  getBaseThemes: () => Object.keys(layoutThemeOptions)
    .filter((key) => key !== CUSTOM_LAYOUT_THEME)
    .map((key) => ({ value: key, label: getLayoutThemeLabel(key) })),
  getBuiltInThemePalette,
  getUiFont: () => normalizeUiFont(templateManager?.getUiFont?.()),
  loadUiFontFile,
  previewUiFont: (font, file) => applyUiFont(font, file),
  saveUiFont: async (font, file) => {
    const normalized = normalizeUiFont(font);
    // Only touch the stored file when a new one was picked; switching to another source
    // keeps the old upload so flipping back does not require uploading it again.
    if (normalized.source === 'file' && file && file !== uiFontFile) {
      await GM.setValue(UI_FONT_FILE_STORAGE_KEY, JSON.stringify(file));
      uiFontFile = file;
      uiFontFileLoaded = Promise.resolve(file);
    }
    await templateManager?.setUiFont?.(normalized);
    applyUiFont(normalized);
    refreshFontPicker();
  },
});

const { openPixelEffectsEditor } = createPixelEffectsUi({
  t,
  store: pixelEffectsStore,
  getUserId: () => {
    const id = Number(templateManager?.userID);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  },
  getSelectedPixel: () => (apiManager.coordsTilePixel?.length === 4 ? [...apiManager.coordsTilePixel].map(Number) : null),
  getUserName: () => String(apiManager.lastMe?.name ?? ''),
  previewPixelEffects: (card, config) => apiManager.previewPixelEffects(card, config),
  stopPixelEffectsPreview: () => apiManager.stopPixelEffectsPreview(),
  applyOverlayVarsToFloatingElement,
});

const {
  openRemoteTemplateBuilder,
  openTemplatePaletteConversionPreview,
  openRussianFlagTemplateBuilder,
  openTextTemplateBuilder,
} = createTemplateCreationUi({
  t,
  applyOverlayVarsToFloatingElement,
  normalizeTemplatePaletteConversionOptions,
  templatePaletteConversionDefaults,
  convertTemplateImageFileToPaletteBlob,
  cleanUpCanvas,
  consoleWarn,
  TEMPLATE_PALETTE_PREVIEW_MAX_DIMENSION,
  ensureTemplateTextWebFontsLoaded,
  clampNumber,
  TEMPLATE_TEXT_MAX_CHARS,
  TEMPLATE_TEXT_FONT_SIZE,
  TEMPLATE_TEXT_FONT_SIZE_MIN,
  TEMPLATE_TEXT_FONT_SIZE_MAX,
  TEMPLATE_TEXT_FONT_DEFAULT_KEY,
  TEMPLATE_TEXT_PREVIEW_ZOOM_MIN,
  TEMPLATE_TEXT_PREVIEW_ZOOM_DEFAULT,
  TEMPLATE_TEXT_PREVIEW_MAX_TILE_REQUESTS,
  TEMPLATE_TEXT_PREVIEW_MIN_W,
  TEMPLATE_TEXT_PREVIEW_MIN_H,
  TEMPLATE_TEXT_WINDOW_DEFAULT_W,
  TEMPLATE_TEXT_WINDOW_DEFAULT_H,
  TEMPLATE_TEXT_WINDOW_MIN_W,
  TEMPLATE_TEXT_WINDOW_MIN_H,
  TEMPLATE_TILE_SIZE,
  templateTextFontMap,
  templateTextFontOptions,
  resolveTemplateTextColor,
  rgbToKey,
  rgbToCss,
  templateTextPaletteMap,
  templateTextPaletteOptions,
  normalizePreviewTileX,
  normalizePreviewTileY,
  normalizePreviewTilePixel,
  loadPreviewTileImage,
  createTextTemplateBlob,
  TEMPLATE_FLAG_WINDOW_DEFAULT_W,
  TEMPLATE_FLAG_WINDOW_DEFAULT_H,
  TEMPLATE_FLAG_WINDOW_MIN_W,
  TEMPLATE_FLAG_WINDOW_MIN_H,
  TEMPLATE_FLAG_DIMENSION_MIN,
  TEMPLATE_FLAG_DIMENSION_MAX,
  TEMPLATE_FLAG_DEFAULT_W,
  TEMPLATE_FLAG_DEFAULT_H,
  TEMPLATE_FLAG_IGNORE_BACKGROUND_COLOR_COUNT,
  TEMPLATE_FLAG_IGNORE_MODE_ALL_EXCEPT_SELECTED,
  TEMPLATE_FLAG_IGNORE_MODE_ONLY_SELECTED,
  TEMPLATE_FLAG_ORIENTATION_HORIZONTAL,
  TEMPLATE_FLAG_ORIENTATION_VERTICAL,
  TEMPLATE_FLAG_VERTICAL_ORDER_FIRST_LEFT,
  TEMPLATE_FLAG_VERTICAL_ORDER_FIRST_RIGHT,
  normalizeRussianFlagStyleKey,
  normalizeFlagIgnoreMode,
  normalizeFlagStripeOrientation,
  normalizeFlagVerticalOrder,
  normalizeFlagStripeColorKeys,
  normalizeFlagStripeWeights,
  normalizeFlagTemplateDimension,
  normalizeFlagPointCoords,
  computeFlagTemplateEndFromStartAndSize,
  parseFourCoordsFromAnyText,
  computeFlagTemplateRectFromPoints,
  getRussianFlagStyle,
  resolveTemplatePaletteNameByKey,
  getFlagDefaultStripeColorKeys,
  normalizeTemplatePaletteKey,
  templateRussianFlagStyles,
  TEMPLATE_RUSSIAN_FLAG_DEFAULT_PROTECTED_KEYS,
  buildRussianFlagTemplateImageData,
  buildRussianFlagTemplateName,
  loadLiveRegionImageDataForFlagMask,
  testCanvasSize,
});
// The template bot the remote templates come from: sign-in and "Update in bot".
const BOT_API_BASE_URL = 'https://wplace.zaebal.me/wplacebot/api';
const botAccount = createBotAccount({
  t,
  botApiBase: BOT_API_BASE_URL,
  palette: colorpalette,
  applyOverlayVarsToFloatingElement,
  makePanelDraggable,
  registerFloatingPanel,
});
/** Pulls the subscribed streams' templates, as the sync button does. Several quick edits in "My
 * streams" end in one sync. The server copies the bot's streams every ten seconds, so it waits longer. */
let streamsSyncTimer = null;
const syncStreamsSoon = () => {
  clearTimeout(streamsSyncTimer);
  streamsSyncTimer = setTimeout(() => {
    templateSync.syncTemplatesFromServer({
      onStatus: (message) => overlayMain.handleDisplayStatus(message, { quiet: true }),
      onError: (message) => overlayMain.handleDisplayError(message),
      syncToggleList: () => window.syncToggleList?.(),
      buildTemplateFilterList: () => window.buildTemplateFilterList?.(),
      buildColorFilterList: () => window.buildColorFilterList?.(),
    }).catch(() => {}); // already reported in the sync helper
  }, 14000);
};
const { openStreams } = createStreamsUi({
  t,
  botAccount,
  getSubscribed: () => templateManager.getTemplateSyncStreams(),
  setSubscribed: async (streams) => {
    const before = templateManager.getTemplateSyncStreams();
    await templateManager.setTemplateSyncStreams(streams);
    const now = templateManager.getTemplateSyncStreams();
    const input = document.getElementById('bm-template-sync-streams');
    if (input) input.value = now.join(', ');
    if (now.some((stream) => !before.includes(stream))) syncStreamsSoon();
  },
  fetchTemplateNames: () => templateSync.fetchRemoteTemplateNames(),
  onStreamChanged: syncStreamsSoon,
  applyOverlayVarsToFloatingElement,
  makePanelDraggable,
  registerFloatingPanel,
});
const {
  fetchArchiveTemplateVersions,
  openArchiveTemplateBuilder,
  startArchiveTemplatePointCapture,
  cancelArchiveTemplatePointCapture,
  handleArchiveTemplatePointCapture,
  isArchiveTemplatePointCaptureActive,
} = createArchiveTemplateUi({
  t,
  overlayMain,
  templateManager,
  applyOverlayVarsToFloatingElement,
  getTemplateTimeArchiveMeta,
  normalizeArchiveTemplateBaseUrl,
  normalizeTimeArchiveMeta,
  normalizeTilePixelCoords,
  formatTilePixelCoords,
  calculateTopLeftAndSize,
  TEMPLATE_TILE_SIZE,
  MAP_WORLD_WIDTH_PX,
  TEMPLATE_ARCHIVE_BASE_URL,
  TEMPLATE_ARCHIVE_PREVIEW_MAX_DIMENSION,
  TEMPLATE_ARCHIVE_PREVIEW_MAX_TILE_REQUESTS,
  TEMPLATE_ARCHIVE_PREVIEW_DOWNLOAD_CONCURRENCY,
  gmRequest,
  downloadTile,
  testCanvasSize,
  cleanUpCanvas,
  consoleWarn,
  downloadTemplateImageBlob,
});
const archiveMode = createArchiveMode({
  t,
  getLanguage: () => currentLayoutLanguage,
  fetchVersions: (force) => fetchArchiveTemplateVersions(TEMPLATE_ARCHIVE_BASE_URL, force),
  applyOverlayVars: applyOverlayVarsToFloatingElement,
  buildArchiveUrl: () => buildArchiveUrl(),
  onError: (message) => overlayMain.handleDisplayError(message),
  onEnter: () => {
    // Both wait for a click on the map, which the mode takes away.
    if (isArchiveTemplatePointCaptureActive()) cancelArchiveTemplatePointCapture(t('dialog.archive.capture.cancelled'));
    if (distanceMeasureState.active) setDistanceToolActive(false, overlayMain);
  },
});
apiManager.onCoordsUpdated = (rawCoords) => {
  handleDistanceToolCoordsUpdate(rawCoords);
  handleArchiveTemplatePointCapture(rawCoords);
};

/** Whether a loaded template whose name `matches` accepts has a pixel at `coords`. It counts while it is
 * switched off too: the art is on the map either way. */
const isPixelOfTemplate = async ([tileX, tileY, px, py], matches) => {
  for (const template of templateManager.templatesArray ?? []) {
    if (!matches(template.displayName) && !matches(template.remoteName)) continue;
    for (const tileKey of template.getChunkKeys()) {
      const [tx, ty, cx = 0, cy = 0] = tileKey.split(',').map(Number);
      if (tx !== tileX || ty !== tileY || px < cx || py < cy) continue;
      // Not decodeStoredChunkSamples: a chunk still stored as a PNG has to be read first.
      const samples = await template.getChunkSamples(tileKey, { memorySaving: true }).catch(() => null);
      for (let s = 0; s < (samples?.count ?? 0); s++) {
        if (samples.x[s] !== px - cx || samples.y[s] !== py - cy) continue;
        if (samples.a[s] >= 64 || (samples.flags[s] & 1) !== 0) return true;
        break;
      }
    }
  }
  return false;
};

apiManager.onPixelOpened = async (coords, painterId) => {
  const reaction = await pickReaction(pixelEffectsStore.getReactions(), painterId, (matches) => isPixelOfTemplate(coords, matches));
  if (reaction) playReaction(reaction);
};

overlayMain.setApiManager(apiManager); // Sets the API manager
const templateSync = createTemplateSync({
  name,
  consoleStyle,
  consoleLog,
  consoleWarn,
  gmRequest,
  templateManager,
  templateSyncBaseUrl: TEMPLATE_SYNC_BASE_URL,
  templateUpdatePollMs: TEMPLATE_UPDATE_POLL_MS,
  remoteFlagsRefreshMs: REMOTE_FLAGS_REFRESH_MS,
  buildTemplateFilterList: () => window.buildTemplateFilterList?.(),
  // Mostly the update check that runs every half minute: not worth waking anyone for.
  autoSyncOnStatus: (message) => overlayMain.handleDisplayStatus(message, { quiet: true }),
  autoSyncOnError: (message) => overlayMain.handleDisplayError(message),
  autoSyncSyncToggleList: () => window.syncToggleList?.(),
  autoSyncBuildTemplateFilterList: () => window.buildTemplateFilterList?.(),
  autoSyncBuildColorFilterList: () => window.buildColorFilterList?.(),
});

function stopNotificationPolling() {
  if (notificationPollId) {
    clearInterval(notificationPollId);
    notificationPollId = null;
  }
  stopNotificationRotation();
  notificationQueue = [];
  notificationCurrent = null;
  hideNotification();
}

function applySafeModeState() {
  const enabled = isSafeModeActive();
  setInjectedSafeModeState(enabled);
  setForcedTileRefreshSuppressed(enabled);

  const chatDetails = document.getElementById('bm-contain-chat');
  if (enabled) {
    stopNotificationPolling();
    templateSync.stopTemplateUpdatePolling?.();
    unbindTemplateViewportOverlayRefresh();
    stopObserveBlack();
    if (chatDetails) {
      chatDetails.style.display = 'none';
    }
    try {
      window.setChatEnabled?.(false);
    } catch (_) {}
    destroyMapCommentsManager();
    destroyHqTemplateManager();
    return;
  }

  bindTemplateViewportOverlayRefresh();
  observeBlack();
  initChat();
  if (chatDetails) {
    chatDetails.style.display = templateManager.isChatDisabled() ? 'none' : '';
  }
  try {
    window.setChatEnabled?.(!templateManager.isChatDisabled());
  } catch (_) {}
  if (templateManager.isMapCommentsEnabled()) {
    setMapCommentsEnabled(true);
  }
  ensureHqTemplateManager();
  templateSync.startTemplateUpdatePolling();
  startNotificationPolling();
}

document.addEventListener('click', (event) => {
  if (isReportCancelControl(event.target)) {
    markReportSubmitCancelled();
    return;
  }
  if (isReportSubmitControl(event.target) || isReportOpenControl(event.target)) {
    markReportSubmitClicked();
  }
}, true);

window.addEventListener('message', (event) => {
  const payload = event?.data;
  if (!payload || payload.source !== 'blue-marble' || payload.type !== REPORT_REQUEST_EVENT_TYPE) {
    return;
  }
  if (payload.phase === 'start') {
    markReportRequestStarted();
  } else if (payload.phase === 'end') {
    markReportRequestFinished();
  }
});

// Proxy archive tile requests from the injected fetch hook through GM_xmlhttpRequest (no CORS restriction)
window.addEventListener('message', (event) => {
  const d = event?.data;
  if (!d || d.source !== 'blue-marble' || d.type !== 'bm-archive-tile-req') return;
  const { url, reqId } = d;
  if (!url || !reqId) return;
  // loadArchiveTile resolves the base snapshot + cumulative diff and composites them; a raw
  // fetch of `url` would return only the diff's handful of changed pixels.
  loadArchiveTile(url).then(
    (buffer) => {
      window.postMessage(
        { source: 'blue-marble', type: 'bm-archive-tile-data', reqId, buffer },
        '*',
        buffer instanceof ArrayBuffer ? [buffer] : []
      );
    },
    (err) => {
      consoleWarn('[archive tile] failed for', url, err?.message || err);
      window.postMessage({ source: 'blue-marble', type: 'bm-archive-tile-data', reqId, error: true }, '*');
    }
  );
});

/** Reads a GM storage key without letting it strand boot.
 * Tampermonkey moves storage over Chrome's extension messaging channel, which rejects payloads
 * over 64MiB. An oversized template made that read reject (or hang) and, because every piece of
 * UI init lives in the continuation below, the whole script silently never loaded — the only way
 * out was clearing storage. Falling back to the default keeps the overlay (and the
 * getStorageReport diagnostic) reachable so the oversized data can be inspected and removed.
 * @since 0.87.79
 */
function readBootStorageValue(key, fallback, timeoutMs = 15000) {
  return Promise.race([
    GM.getValue(key, fallback),
    new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs)),
  ]).then((value) => {
    if (value === null || value === undefined) {
      bootStorageFailures.push(key);
      return fallback;
    }
    return value;
  }).catch(() => {
    bootStorageFailures.push(key);
    return fallback;
  });
}

/** Storage keys that failed or timed out during boot; surfaced to the user once the UI exists. */
const bootStorageFailures = [];

/** Pending from the first line of boot until the stored templates are parsed. The bridge answers
 * long before that (Tampermonkey's first boot after an update reads storage slowly), and
 * templateSync's waitForImport only waits when importPromise exists — so without this, a template
 * added by a bridge caller in that window was silently replaced by the stored list.
 * @since 0.87.143
 */
let resolveBootTemplateImport = () => {};
const bootTemplateImport = new Promise((resolve) => { resolveBootTemplateImport = resolve; });
templateManager.importPromise = bootTemplateImport;
let bootTemplatesLoaded = false;
// Templates moved by a build before 0.87.165 are stored with chunks off their tile grid; cut
// them again once, after boot has settled.
const scheduleMisalignedTemplateRepair = () => {
  setTimeout(() => {
    repairMisalignedTemplateChunks().catch((error) => consoleWarn('Template chunk repair failed.', error));
  }, 3000);
};
const settleBootTemplateImport = () => {
  const parsing = templateManager.importPromise;
  if (parsing && parsing !== bootTemplateImport) {
    parsing.finally(() => { bootTemplatesLoaded = true; scheduleMisalignedTemplateRepair(); });
    resolveBootTemplateImport(parsing);
  } else {
    bootTemplatesLoaded = true;
    resolveBootTemplateImport();
    scheduleMisalignedTemplateRepair();
  }
};

readBootStorageValue('bmTemplates', '{}').then(async storageTemplatesValue => {
  const userSettingsValue = await readBootStorageValue('bmUserSettings', '{}');
  let userSettings;
  try {
    userSettings = JSON.parse(userSettingsValue);
  } catch {
    userSettings = {};
  }
  consoleLog(userSettings);
  consoleLog(Object.keys(userSettings).length);
  if (Object.keys(userSettings).length == 0) {
    const uuid = crypto.randomUUID(); // Generates a random UUID
    consoleLog(uuid);
    templateManager.setUserSettings({
      'uuid': uuid,
      'hideLockedColors': false,
      'progressBarEnabled': true,
      'hideCompletedColors': false,
      'sortBy': 'total-desc',
      'transparentEraseColor': '#ff0000',
      ...ext.defaultUserSettings(),
      'memorySavingMode': false,
      'onlyCurrentColorShown': false,
      'themeOverridden': false,
      'currentTheme': '',
      'layoutLanguage': 'en',
      'layoutTheme': 'classic',
      'templateDisplay': 'cross',
      'templateListRemaining': true,
      'hideDroplets': false,
      'hideNextLevel': false,
      'hideStatus': false,
      'isLegacyDisplay': false,
      'showErrorMap': false,
      'markWrongPendingPixels': false,
      'showOnlyEnabledColorsErrorMap': false, // Hidden in settings
      'showIntegerZoom': false,
      'defaceDisplayMode': 'off',
      'enableKeybinds': false,
      'enableNextTemplatePixelShortcut': true,
      'ruspixelFlagEnabled': true,
      'historicalFlagsEnabled': true,
      'sovietFlagsEnabled': false,
      'austriaHungaryFlagEnabled': false,
      'autoSyncTemplates': true,
      'templateSyncStreams': ['root'],
      'chatDisabled': false,
      'mapCommentsDisabled': false,
      'safeMode': false,
      'debugLogging': false,
    });
    templateManager.storeUserSettings();
  } else {
    templateManager.setUserSettings(userSettings);
  }
  // The pending paint check was installed before the settings were read; let it pick its up.
  pendingPaintCheck.refresh();
  const _qp = new URLSearchParams(window.location.search);
  ext.onUserSettingsLoaded({ templateManager, searchParams: _qp });

  currentLayoutLanguage = normalizeLayoutLanguage(templateManager.getLayoutLanguage?.());
  setMapCommentsEnabled(templateManager.isMapCommentsEnabled());
  ensureHqTemplateManager();
  if (templateManager.isArchiveBackgroundEnabled()) applyArchiveBackground(true);
  applyWidePalette(templateManager.isWidePaletteEnabled());
  {
    const uiFont = normalizeUiFont(templateManager.getUiFont?.());
    if (uiFont.source === 'file') {
      loadUiFontFile().then((file) => applyUiFont(uiFont, file));
    } else {
      applyUiFont(uiFont);
    }
  }

  // load templates after user settings
  let storageTemplates;
  try {
    storageTemplates = JSON.parse(storageTemplatesValue);
  } catch {
    storageTemplates = {};
  }

  consoleLog(storageTemplates);
  templateManager.importJSON(storageTemplates); // Loads the templates
  settleBootTemplateImport();
  registerBmCanvasRestoreOnStyleChange(); // Re-adds overlay layers after any map style reload

  await waitForBody();
  initMobileLayout(); // Mirrors the mobile flag onto <html> before any UI is built
  installCanvasTintFilter();
  await loadHiddenAllianceHqIds();
  observeHiddenAllianceHqMarkers();
  observeWplaceTheme();
  await buildOverlayMain(); // Builds the main overlay
  applyLayoutLanguage(currentLayoutLanguage);
  applySafeModeState();

  overlayMain.handleDrag('#bm-overlay', '#bm-bar-drag'); // Creates dragging capability on the drag bar for dragging the overlay
  initOverlayResize();
  initOverlayDodge(); // Moves the overlay aside when a wplace panel would be hidden behind it
  initStoreFlagOrder(); // Store → Flags: favourite flags first
  initOwnedFlagGlow(() => apiManager.lastMe?.flagsBitmap); // Pixel info: owned region flag glows green
  applyFlagSwap(templateManager.userSettings); // Historical / Soviet flags instead of some flag emojis
  const rebuildOverlayIfMissing = async () => {
    if (overlayBuildInFlight || document.getElementById('bm-overlay')) return;
    overlayBuildInFlight = true;
    try {
      await buildOverlayMain();
      apiManager.renderUserData(); // The new fields start out empty
      overlayMain.handleDrag('#bm-overlay', '#bm-bar-drag');
      initOverlayResize();
      applyWplaceThemeState();
    } catch (err) {
      consoleWarn(`%c${name}%c: Failed to rebuild overlay`, consoleStyle, '', err);
    } finally {
      overlayBuildInFlight = false;
    }
  };
  setInterval(rebuildOverlayIfMissing, 2000);

  const keysPressed = new Set();
  let animationFrameId = null;
  const PAN_SPEED = 25; // pixels per frame

  function panLoop() {
    if (!templateManager.areKeybindsEnabled()) {
        keysPressed.clear();
    }

    if (keysPressed.size === 0) {
      animationFrameId = null;
      return;
    }

    let dx = 0;
    let dy = 0;

    if (keysPressed.has('w') || keysPressed.has('arrowup')) dy -= 1;
    if (keysPressed.has('s') || keysPressed.has('arrowdown')) dy += 1;
    if (keysPressed.has('a') || keysPressed.has('arrowleft')) dx -= 1;
    if (keysPressed.has('d') || keysPressed.has('arrowright')) dx += 1;

    if (dx !== 0 || dy !== 0) {
      if (dx !== 0 && dy !== 0) {
        // Normalize diagonal movement speed
        const length = Math.sqrt(dx * dx + dy * dy);
        dx /= length;
        dy /= length;
      }
      panMap([dx * PAN_SPEED, dy * PAN_SPEED]);
    }

    animationFrameId = requestAnimationFrame(panLoop);
  }

  document.addEventListener('keydown', (event) => {
    // Don't pan if user is typing in an input
    if (
      document.activeElement?.tagName === 'INPUT'
      || document.activeElement?.tagName === 'TEXTAREA'
      || document.activeElement?.isContentEditable
    ) {
        return;
    }

    const key = event.key.toLowerCase();
    if (
      (key === 'j' || key === 'о')
      && templateManager.isNextTemplatePixelShortcutEnabled()
      && !event.repeat
      && !event.ctrlKey
      && !event.metaKey
      && !event.altKey
    ) {
      event.preventDefault();
      void jumpToNextUnpaintedTemplatePixel();
      return;
    }
    if (
      (key === 'b' || key === 'и')
      && !event.repeat
      && !event.ctrlKey
      && !event.metaKey
      && event.altKey
    ) {
      event.preventDefault();
      const nextVal = !templateManager.isBackgroundModeEnabled();
      void templateManager.setBackgroundModeEnabled(nextVal).then(() => {
        templateManager.createOverlayOnMap();
        overlayMain.handleDisplayStatus(nextVal ? 'Background Mode: ON' : 'Background Mode: OFF');
        const checkbox = document.getElementById('bm-background-mode-enabled');
        if (checkbox) checkbox.checked = nextVal;
      });
      return;
    }
    // Don't pan if disabled
    if (!templateManager.areKeybindsEnabled()) {
        return;
    }
    const validKeys = ['w', 'a', 's', 'd']; //, 'arrowup', 'arrowdown', 'arrowleft', 'arrowright']; // also used by wplace to handle rotation, so not capturing these

    // Ignore invalid keys or repeated keydown events
    if (!validKeys.includes(key) || keysPressed.has(key)) {
        return;
    }

    keysPressed.add(key);

    // Start the loop if it's not already running
    if (!animationFrameId) {
      animationFrameId = requestAnimationFrame(panLoop);
    }
  }, true);

  document.addEventListener('keyup', (event) => {
    const key = event.key.toLowerCase();
    keysPressed.delete(key);
    // The loop will stop itself on the next frame if no keys are pressed
  }, true);
  // A key released while the page has no focus never sends keyup, which left WASD panning
  // forever.
  window.addEventListener('blur', () => keysPressed.clear());
  document.addEventListener('visibilitychange', () => { if (document.hidden) keysPressed.clear(); });

  // ------- Alt-hold: peek at the templates in fill mode -------
  // Held long enough to not fire on the Alt of an Alt+key shortcut, and cleared on any focus
  // loss because the browser swallows keyup when Alt moves focus to the menu bar.
  const ALT_FILL_PEEK_DELAY_MS = 350;
  let altFillPeekTimer = null;
  let altFillPeekActive = false;
  const startAltFillPeek = () => {
    if (altFillPeekActive) return;
    altFillPeekActive = true;
    if (templateManager.setTemplateDisplayOverride('fill')) templateManager.createOverlayOnMap();
  };
  const endAltFillPeek = () => {
    if (altFillPeekTimer !== null) { clearTimeout(altFillPeekTimer); altFillPeekTimer = null; }
    if (!altFillPeekActive) return;
    altFillPeekActive = false;
    if (templateManager.setTemplateDisplayOverride(null)) templateManager.createOverlayOnMap();
  };
  document.addEventListener('keydown', (event) => {
    // Alt plus anything else is a shortcut (Alt+P opens the profiler HUD, Alt+B toggles
    // background mode), so it must not arm or keep the peek.
    // Ctrl+Alt is the permanent fill toggle below, not a peek.
    if (event.key !== 'Alt' || event.ctrlKey) { endAltFillPeek(); return; }
    if (altFillPeekActive || altFillPeekTimer !== null) return;
    if (
      document.activeElement?.tagName === 'INPUT'
      || document.activeElement?.tagName === 'TEXTAREA'
      || document.activeElement?.isContentEditable
    ) return;
    altFillPeekTimer = setTimeout(() => {
      altFillPeekTimer = null;
      startAltFillPeek();
    }, ALT_FILL_PEEK_DELAY_MS);
  }, true);
  document.addEventListener('keyup', (event) => {
    // Any other key while Alt is down means this was a shortcut, not a peek.
    if (event.key === 'Alt' || !event.altKey) endAltFillPeek();
  }, true);
  window.addEventListener('blur', endAltFillPeek);

  // ------- Ctrl+Alt: switch the stored display mode between fill and crosses -------
  // Fires on release, and only when nothing but Ctrl and Alt was pressed, so Ctrl+Alt+<key>
  // shortcuts don't flip the mode. The cross mode in use before fill is remembered, so the
  // second press returns to it (cross, cross-z-9, dot...) rather than always plain cross.
  let ctrlAltToggleArmed = false;
  document.addEventListener('keydown', (event) => {
    const isModifierPair = (event.key === 'Alt' && event.ctrlKey) || (event.key === 'Control' && event.altKey);
    if (!isModifierPair || event.shiftKey || event.metaKey) { ctrlAltToggleArmed = false; return; }
    if (
      document.activeElement?.tagName === 'INPUT'
      || document.activeElement?.tagName === 'TEXTAREA'
      || document.activeElement?.isContentEditable
    ) return;
    ctrlAltToggleArmed = true;
  }, true);
  document.addEventListener('keyup', (event) => {
    if (event.key !== 'Alt' && event.key !== 'Control') return;
    if (!ctrlAltToggleArmed) return;
    ctrlAltToggleArmed = false;
    // Releasing Alt focuses the browser menu bar on some platforms; keep focus on the page.
    event.preventDefault();
    const settings = templateManager.userSettings ?? {};
    const current = String(settings.templateDisplay ?? '').toLowerCase() || 'cross';
    const next = current === 'fill' ? (settings.templateDisplayBeforeFill || 'cross') : 'fill';
    if (next === 'fill') settings.templateDisplayBeforeFill = current;
    void templateManager.setTemplateDisplayMode(next).then(() => {
      const select = document.getElementById('bm-template-display');
      if (select) select.value = templateManager.getTemplateDisplayMode();
      overlayMain.handleDisplayStatus(next === 'fill'
        ? 'Switched to the Fill Template Display (Ctrl+Alt to switch back).'
        : 'Switched back to the Cross Template Display.');
      templateManager.createOverlayOnMap();
    });
  }, true);
  window.addEventListener('blur', () => { ctrlAltToggleArmed = false; });

  apiManager.spontaneousResponseListener(overlayMain); // Reads spontaneous fetch responces

  consoleLog(`%c${name}%c (${version}) userscript has loaded!`, 'color: cornflowerblue;', '');

  if (bootStorageFailures.length > 0) {
    // The UI is up but some stored data never arrived — say so rather than silently showing
    // an empty template list, which reads as data loss.
    overlayMain.handleDisplayError(
      `Storage failed to load (${bootStorageFailures.join(', ')}). Run getStorageReport() in the console — a template may exceed the 64MiB browser storage limit. purgeStorage() removes buffer data no template still uses.`
    );
  }
}).catch((error) => {
  // Last resort: boot must never die silently, or the script simply "does not load".
  consoleWarn('[boot] initialisation failed', error?.message || error);
}).finally(() => {
  // Never leave template actions waiting on a boot that threw before the import.
  if (!bootTemplatesLoaded && templateManager.importPromise === bootTemplateImport) settleBootTemplateImport();
});

/** Add the zoom level buttons if they do not exist.
 * @since 0.86.15
 */
function createZoomButtons() {
  // The zoom buttons stack under wplace's own +/- map zoom controls on the left edge. That
  // used to be the *last* `.gap-1 > .btn[title]` in the document, but the paint panel redesign
  // added rows that match too (the pixel-info window's action row, most visibly), so the
  // buttons ended up wherever that row happened to be. Pin the anchor to the +/- column.
  // wplace's Oct 2026 UI labels these buttons with `data-tooltip` instead of `title`; accept both.
  const column = Array.from(document.querySelectorAll('div.flex-col.gap-1')).find((candidate) => {
    const buttons = Array.from(candidate.children).filter((child) => child.matches('button.btn:is([title], [data-tooltip])'));
    return buttons.length >= 2 && buttons.some((button) => button.textContent.trim() === '-');
  });
  if (!column) return;

  // If the 1x zoom button does not exist, we make new zoom level buttons
  const zoom1 = document.getElementById('BM-zoom-1x');
  if (zoom1 && column.contains(zoom1)) return;
  // Stale buttons from an earlier, wrong anchor: drop them so they are rebuilt in the column.
  if (zoom1) document.querySelectorAll('.bm-zoom-btn').forEach(btn => btn.remove());

  const ref = Array.from(column.children).filter((child) => child.matches('button.btn:is([title], [data-tooltip])')).slice(-1)[0];
  const container = column;

  const isShown = templateManager.areIntegerZoomButtonsShown();

  function createZoomButton(zoomLevel) {
    const zoomBtn = document.createElement('button');

    const label = zoomLevel === 0 ? "Min" : (zoomLevel + 'x');
    zoomBtn.id = `BM-zoom-${label}`;
    zoomBtn.textContent = label;

    zoomBtn.className = ref.className;
    zoomBtn.classList.add('bm-zoom-btn');
    if (!isShown) {
      zoomBtn.style.display = "none";
    };

    zoomBtn.onclick = function() {
      var actualZoomLevel = zoomLevel;
      if (zoomLevel === 0) {
        var currentTileSize = getCurrentTileSize();
        var epsilon = 1e-7; // Ensure no rounding issue but remain negligible
        setZoom(Math.log2(8 * currentTileSize * currentTileSize) / 2 + epsilon);
        return;
      }
      applyIntegerZoomLevel(actualZoomLevel);
    };

    container.appendChild(zoomBtn); // Adds the zoom level button
  };

  [0, 1, 2, 3, 4, 5, 10, 25].forEach( zoom => createZoomButton(zoom) );
}

/** Adds the hidden SVG filter overlay.css uses to recolour wplace's Paint-button charge counter.
 *
 * wplace draws those digits on a <canvas> with a hard-coded `#ffffff` fill, so no CSS colour
 * reaches them. `filter: url(#rm-canvas-tint)` floods the canvas with `--color-primary-content`
 * and keeps only the drawn pixels (their alpha, so the faded disabled state survives). The flood
 * colour is a CSS property on <feFlood>, so it follows the active theme live.
 */
function installCanvasTintFilter() {
  if (document.getElementById('rm-canvas-tint')) return;
  const svgNs = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNs, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none;';
  const filter = document.createElementNS(svgNs, 'filter');
  filter.id = 'rm-canvas-tint';
  filter.setAttribute('color-interpolation-filters', 'sRGB');
  const flood = document.createElementNS(svgNs, 'feFlood');
  flood.style.floodColor = 'var(--color-primary-content, #ffffff)';
  const composite = document.createElementNS(svgNs, 'feComposite');
  composite.setAttribute('in2', 'SourceAlpha');
  composite.setAttribute('operator', 'in');
  filter.append(flood, composite);
  svg.appendChild(filter);
  document.body.appendChild(svg);
}

/** Storage key holding the alliance ids whose HQ markers are hidden on the map.
 * Comma separated, so it can be edited by hand from the Tampermonkey storage tab.
 * @since 0.90.3
 */
const HIDDEN_ALLIANCE_HQ_STORAGE_KEY = 'bmHiddenAllianceHqIds';
/** Alliance ids hidden until the stored list is read. */
const HIDDEN_ALLIANCE_HQ_DEFAULT = '734624';
let hiddenAllianceHqIds = new Set();
let hiddenAllianceHqObserver = null;
/** Re-applies the hidden-HQ setting to the markers already in the DOM. Set once the observer
 * is installed; a no-op before that.
 * @type {(enabled: boolean) => void}
 */
let applyHiddenAllianceHqMarkers = () => {};

/** Load the hidden-HQ alliance ids from storage.
 * @returns {Promise<void>}
 * @since 0.90.3
 */
async function loadHiddenAllianceHqIds() {
  let raw = HIDDEN_ALLIANCE_HQ_DEFAULT;
  try {
    raw = await GM.getValue(HIDDEN_ALLIANCE_HQ_STORAGE_KEY, HIDDEN_ALLIANCE_HQ_DEFAULT);
  } catch (_) { /* storage unavailable: fall back to the default list */ }
  hiddenAllianceHqIds = new Set(
    String(raw ?? '')
      .split(/[^0-9]+/)
      .filter(Boolean)
  );
}

/** Alliance id carried by a map marker, if any.
 * The HQ marker itself has no dedicated attribute, so every url-ish attribute in its subtree
 * is checked for an `/alliance(s)/<id>` segment, which is how both the link and the flag image
 * address the alliance.
 * @param {Element} marker
 * @returns {string|null}
 * @since 0.90.3
 */
function getMarkerAllianceId(marker) {
  const nodes = [marker, ...marker.querySelectorAll('[href], [src], [data-alliance-id], [data-id]')];
  for (const node of nodes) {
    const direct = node.getAttribute?.('data-alliance-id') ?? node.getAttribute?.('data-id');
    if (direct && /^\d+$/.test(direct.trim())) return direct.trim();
    const url = node.getAttribute?.('href') || node.getAttribute?.('src') || '';
    const match = /\/alliances?\/(\d+)/.exec(url);
    if (match) return match[1];
  }
  return null;
}

/** Hide the HQ markers of the alliances on the hidden list.
 * They are plain MapLibre HTML markers, so the site re-creates them on every camera move and
 * style reload; hiding is therefore re-applied from a `MutationObserver` rather than once.
 * @since 0.90.3
 */
function observeHiddenAllianceHqMarkers() {
  if (hiddenAllianceHqObserver) return;
  const MARKER_SELECTOR = '.maplibregl-marker';
  const HIDDEN_CLASS = 'bm-hidden-alliance-hq';
  const prune = () => {
    if (hiddenAllianceHqIds.size === 0 || !templateManager.isAllianceHqHidden()) return;
    document.querySelectorAll(MARKER_SELECTOR).forEach((marker) => {
      if (marker.classList.contains(HIDDEN_CLASS)) return;
      const allianceId = getMarkerAllianceId(marker);
      if (!allianceId || !hiddenAllianceHqIds.has(allianceId)) return;
      marker.classList.add(HIDDEN_CLASS);
    });
  };
  // Turning the setting off has to bring back the markers that are already tagged; the site
  // only rebuilds them on the next camera move, so waiting for one would look like a no-op.
  applyHiddenAllianceHqMarkers = (enabled) => {
    if (enabled) { prune(); return; }
    document.querySelectorAll(`.${HIDDEN_CLASS}`).forEach((marker) => marker.classList.remove(HIDDEN_CLASS));
  };
  // The map mutates `document.body` constantly while tiles and markers stream in, so pruning
  // straight from the callback ran a full marker sweep hundreds of times during load. Coalesce
  // into one sweep per frame, and only when a mutation actually touched a marker.
  let pruneQueued = false;
  const queuePrune = (records) => {
    if (pruneQueued) return;
    const touchesMarker = records.some((record) => (
      (record.target instanceof Element && record.target.closest?.(MARKER_SELECTOR))
      || Array.from(record.addedNodes).some((node) => (
        node instanceof Element && (node.matches?.(MARKER_SELECTOR) || node.querySelector?.(MARKER_SELECTOR))
      ))
    ));
    if (!touchesMarker) return;
    pruneQueued = true;
    requestAnimationFrame(() => { pruneQueued = false; prune(); });
  };
  hiddenAllianceHqObserver = new MutationObserver(queuePrune);
  hiddenAllianceHqObserver.observe(document.body, { childList: true, subtree: true });
  prune();
}

/** Observe the black color, and add the "Move" button.
 * @since 0.66.3
 */
function observeBlack() {
  if (observeBlackObserver || isSafeModeActive()) {
    return;
  }
  let syncQueued = false;
  let anchorRetries = 0; // retries when the paint-panel <h2> anchor isn't rendered yet
  const hasObservedControls = () => {
    if (!document.getElementById('BM-zoom-1x')) return false;
    if (!document.getElementById('bm-button-move')) return false;
    if (!ext.hasPanelControls(hostContext)) return false;
    return true;
  };
  const isRelevantObserveBlackNode = (node) => (
    node instanceof Element
    && (
      node.matches?.('#color-1, .gap-1, .gap-1 > .btn:is([title], [data-tooltip]), #bm-button-move')
      || node.querySelector?.('#color-1, .gap-1 > .btn:is([title], [data-tooltip]), #bm-button-move')
    )
  );
  const queueObserveBlackSync = () => {
    if (syncQueued) return;
    syncQueued = true;
    requestAnimationFrame(() => {
      syncQueued = false;
      if (isSafeModeActive()) {
        return;
      }
      createZoomButtons();

      const black = document.querySelector('#color-1');
      // No swatches in the DOM means the palette is closed: drop any shift it caused.
      if (!black) { updateOverlayPaletteShift(null); return; }

      updateOverlayPaletteShift(black);

      // Re-run the shift whenever the panel resizes, i.e. whenever the palette expands/collapses.
      const palettePanel = getPaletteShiftPanel(black);
      if (palettePanel && typeof ResizeObserver === 'function' && !palettePanel.dataset.bmPaletteShiftObserved) {
        palettePanelResizeObserver?.disconnect();
        palettePanelResizeObserver = new ResizeObserver(() => updateOverlayPaletteShift(
          document.querySelector('#color-1')
        ));
        palettePanelResizeObserver.observe(palettePanel);
        palettePanel.dataset.bmPaletteShiftObserved = '1';
      }

      let move = document.querySelector('#bm-button-move');

      // If the move button does not exist, we make a new one
      if (!move) {
        move = document.createElement('button');
        move.id = 'bm-button-move';
        move.textContent = 'Move Up';
        move.className = 'btn btn-soft';
        move.onclick = function() {
          // Oct 2026 UI: the paint panel is a floating card positioned by wplace's CSS, so there
          // is no `bottom-*` class to swap; pin it to the top with inline styles instead.
          const floatingPanel = this.closest('.game-paint-panel');
          if (floatingPanel) {
            const shouldMoveUp = !floatingPanel.dataset.bmMovedUp;
            if (shouldMoveUp) {
              floatingPanel.dataset.bmMovedUp = '1';
              floatingPanel.style.setProperty('top', '0', 'important');
              floatingPanel.style.setProperty('bottom', 'auto', 'important');
            } else {
              delete floatingPanel.dataset.bmMovedUp;
              floatingPanel.style.removeProperty('top');
              floatingPanel.style.removeProperty('bottom');
            }
            this.textContent = shouldMoveUp ? 'Move Down' : 'Move Up';
            return;
          }
          const roundedBox = this.parentNode.parentNode.parentNode.parentNode; // Obtains the rounded box
          const shouldMoveUp = (this.textContent === 'Move Up');
          roundedBox.parentNode.className = roundedBox.parentNode.className.replace(shouldMoveUp ? 'bottom' : 'top', shouldMoveUp ? 'top' : 'bottom'); // Moves the rounded box to the top
          roundedBox.style.borderTopLeftRadius = shouldMoveUp ? '0px' : 'var(--radius-box)';
          roundedBox.style.borderTopRightRadius = shouldMoveUp ? '0px' : 'var(--radius-box)';
          roundedBox.style.borderBottomLeftRadius = shouldMoveUp ? 'var(--radius-box)' : '0px';
          roundedBox.style.borderBottomRightRadius = shouldMoveUp ? 'var(--radius-box)' : '0px';
          this.textContent = shouldMoveUp ? 'Move Down' : 'Move Up';
        }

        // Attempts to find the "Paint Pixel" element for anchoring
        const paintPixel = findPaintPanelHeading(black);

        // The <h2> is sometimes not rendered yet on the first open of the paint
        // panel. Bailing here without re-queuing used to leave the buttons missing
        // until the panel was closed and reopened. Retry (bounded) instead.
        if (!paintPixel || !paintPixel.parentNode) {
          if (anchorRetries++ < 30) setTimeout(queueObserveBlackSync, 100);
          return;
        }
        anchorRetries = 0;

        insertIntoPaintPanelToolbar(paintPixel, move); // Adds the move button
      }

      ext.onPanelSync({
        black,
        requeue: queueObserveBlackSync,
        getAnchorRetries: () => anchorRetries,
        setAnchorRetries: (value) => { anchorRetries = value; },
        main: hostContext,
      });


      // Hook color change to force refresh
      Array.from(black.parentNode.parentNode.getElementsByTagName('button')).forEach((button) => {
        // seems that the color selected button will remove all classes once clicked, so we hook the parent
        if (button.parentElement.classList.contains("bm-hooked")) {
          return;
        }
        button.addEventListener('click', function () {
          if (templateManager.isOnlyCurrentColorShown()) {
            // prevent lagging
            setTimeout(() => {
              templateManager.createOverlayOnMap()
              if (templateManager.isErrorMapShown() && templateManager.isErrorMapOnlyEnabledColorsShown()) {
                forceRefreshTiles();
              };
              // Just build the list (with the selected color toggled) as nothing has changed
              buildColorFilterList();
            }, 0);
          };
        });
        button.parentElement.classList.add("bm-hooked");
      });
    });
  };

  const observer = new MutationObserver((mutations, observer) => {
    if (!hasObservedControls()) {
      queueObserveBlackSync();
      return;
    }
    const hasRelevantMutation = mutations.some((mutation) => (
      [...mutation.addedNodes, ...mutation.removedNodes].some(isRelevantObserveBlackNode)
    ));
    if (hasRelevantMutation) {
      queueObserveBlackSync();
    }
  });

  // A resize changes whether the overlay still overlaps the panel, so re-measure.
  observeBlackResizeHandler = queueObserveBlackSync;
  window.addEventListener('resize', observeBlackResizeHandler);
  // So does minimizing or restoring the overlay: the shift was measured for its other size.
  document.addEventListener('bm-overlay-minimized-changed', observeBlackResizeHandler);

  queueObserveBlackSync();
  observeBlackObserver = observer;
  observer.observe(document.body, { childList: true, subtree: true });
}

function stopObserveBlack() {
  if (!observeBlackObserver) return;
  try {
    observeBlackObserver.disconnect();
  } catch (_) {}
  observeBlackObserver = null;
  if (observeBlackResizeHandler) {
    window.removeEventListener('resize', observeBlackResizeHandler);
    document.removeEventListener('bm-overlay-minimized-changed', observeBlackResizeHandler);
    observeBlackResizeHandler = null;
  }
  try { palettePanelResizeObserver?.disconnect(); } catch (_) {}
  palettePanelResizeObserver = null;
  document.querySelectorAll('[data-bm-palette-shift-observed]')
    .forEach((element) => { delete element.dataset.bmPaletteShiftObserved; });
  updateOverlayPaletteShift(null); // safe mode / teardown must not leave the overlay nudged
  ext.onPanelClosed();
}

function normalizeTilePixelCoords(rawCoords) {
  if (!Array.isArray(rawCoords) || rawCoords.length < 4) return null;
  const txRaw = Number(rawCoords[0]);
  const tyRaw = Number(rawCoords[1]);
  const pxRaw = Number(rawCoords[2]);
  const pyRaw = Number(rawCoords[3]);
  if (![txRaw, tyRaw, pxRaw, pyRaw].every(Number.isFinite)) return null;

  const tx = ((Math.trunc(txRaw) % 2048) + 2048) % 2048;
  const ty = Math.trunc(tyRaw);
  const px = ((Math.trunc(pxRaw) % 1000) + 1000) % 1000;
  const py = ((Math.trunc(pyRaw) % 1000) + 1000) % 1000;
  return [tx, ty, px, py];
}

/** Parse four tile/pixel coordinates out of a pasted string.
 * Accepts comma-separated, space-separated, and the site's own display format.
 * @param {string} text
 * @returns {number[] | null} [tileX, tileY, pixelX, pixelY]
 * @since 0.90.2
 */
function parseTilePixelCoordsText(text) {
  const match = [
    /^\s*([012]?\d{1,3}),\s*([012]?\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3})\s*$/, // comma-separated
    /^\s*([012]?\d{1,3})\s+([012]?\d{1,3})\s+(\d{1,3})\s+(\d{1,3})\s*$/, // space-separated
    /^\s*\(?Tl X: ([012]?\d{1,3}), Tl Y: ([012]?\d{1,3}), Px X: (\d{1,3}), Px Y: (\d{1,3})\)?\s*$/, // display format
  ].map((pattern) => pattern.exec(String(text ?? ''))).filter(Boolean).pop();
  return match ? match.slice(1).map(Number) : null;
}

function parseTemplateChunkKey(tileKey) {
  const parts = String(tileKey || '').split(',').map(Number);
  if (parts.length < 4 || !parts.slice(0, 4).every(Number.isFinite)) return null;
  return [Math.trunc(parts[0]), Math.trunc(parts[1]), Math.trunc(parts[2]), Math.trunc(parts[3])];
}

function formatTemplateChunkKey(coords) {
  if (!Array.isArray(coords) || coords.length < 4) return null;
  const tx = Math.trunc(Number(coords[0]) || 0);
  const ty = Math.trunc(Number(coords[1]) || 0);
  const px = ((Math.trunc(Number(coords[2]) || 0) % TEMPLATE_TILE_SIZE) + TEMPLATE_TILE_SIZE) % TEMPLATE_TILE_SIZE;
  const py = ((Math.trunc(Number(coords[3]) || 0) % TEMPLATE_TILE_SIZE) + TEMPLATE_TILE_SIZE) % TEMPLATE_TILE_SIZE;
  return `${tx.toString().padStart(4, '0')},${ty.toString().padStart(4, '0')},${px.toString().padStart(3, '0')},${py.toString().padStart(3, '0')}`;
}

function computeWrappedWorldDeltaX(currentWorldX, targetWorldX) {
  const world = MAP_WORLD_WIDTH_PX;
  let delta = Math.trunc(Number(targetWorldX) || 0) - Math.trunc(Number(currentWorldX) || 0);
  if (delta > world / 2) delta -= world;
  if (delta < -world / 2) delta += world;
  return delta;
}

function shiftTemplateChunkKey(tileKey, deltaWorldX, deltaWorldY) {
  const parsed = parseTemplateChunkKey(tileKey);
  if (!parsed) return null;
  const [tx, ty, px, py] = parsed;
  const rawShiftX = tx * TEMPLATE_TILE_SIZE + px + Math.trunc(Number(deltaWorldX) || 0);
  const wrappedX = ((rawShiftX % MAP_WORLD_WIDTH_PX) + MAP_WORLD_WIDTH_PX) % MAP_WORLD_WIDTH_PX;
  const nextTx = Math.floor(wrappedX / TEMPLATE_TILE_SIZE);
  const nextPx = wrappedX % TEMPLATE_TILE_SIZE;

  const shiftedY = ty * TEMPLATE_TILE_SIZE + py + Math.trunc(Number(deltaWorldY) || 0);
  const nextTy = Math.floor(shiftedY / TEMPLATE_TILE_SIZE);
  const nextPy = ((shiftedY % TEMPLATE_TILE_SIZE) + TEMPLATE_TILE_SIZE) % TEMPLATE_TILE_SIZE;
  return formatTemplateChunkKey([nextTx, nextTy, nextPx, nextPy]);
}

function rekeyTemplateChunkMap(sourceMap, deltaWorldX, deltaWorldY) {
  const entries = Object.entries(sourceMap || {});
  const result = {};
  entries.forEach(([oldKey, value]) => {
    const shiftedKey = shiftTemplateChunkKey(oldKey, deltaWorldX, deltaWorldY);
    if (!shiftedKey) return;
    result[shiftedKey] = value;
  });
  return result;
}

function shiftTilePixelCoordsByPixels(rawCoords, deltaPixelX, deltaPixelY) {
  const coords = normalizeTilePixelCoords(rawCoords);
  if (!coords) return null;
  const worldX = ((coords[0] * TEMPLATE_TILE_SIZE + coords[2] + Math.trunc(Number(deltaPixelX) || 0)) % MAP_WORLD_WIDTH_PX + MAP_WORLD_WIDTH_PX) % MAP_WORLD_WIDTH_PX;
  const unclampedY = coords[1] * TEMPLATE_TILE_SIZE + coords[3] + Math.trunc(Number(deltaPixelY) || 0);
  const worldY = Math.max(0, Math.min(MAP_WORLD_HEIGHT_PX - 1, unclampedY));
  const tx = Math.floor(worldX / TEMPLATE_TILE_SIZE);
  const ty = Math.floor(worldY / TEMPLATE_TILE_SIZE);
  const px = worldX % TEMPLATE_TILE_SIZE;
  const py = worldY % TEMPLATE_TILE_SIZE;
  return [tx, ty, px, py];
}

function resolveTemplateFocusCoords(rawCoords, imageWidth, imageHeight) {
  const coords = normalizeTilePixelCoords(rawCoords);
  if (!coords) return null;
  const width = Number(imageWidth);
  const height = Number(imageHeight);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return coords;
  }
  const shiftX = Math.floor((Math.max(1, Math.trunc(width)) - 1) / 2);
  const shiftY = Math.floor((Math.max(1, Math.trunc(height)) - 1) / 2);
  return shiftTilePixelCoordsByPixels(coords, shiftX, shiftY);
}

function resolveTemplateFocusZoom(imageWidth, imageHeight) {
  const width = Number(imageWidth);
  const height = Number(imageHeight);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }
  const usableViewportWidth = Math.max(240, Math.floor(window.innerWidth * TEMPLATE_FOCUS_VIEWPORT_RATIO));
  const usableViewportHeight = Math.max(180, Math.floor(window.innerHeight * TEMPLATE_FOCUS_VIEWPORT_RATIO));
  const fitScale = Math.min(
    usableViewportWidth / Math.max(1, Math.trunc(width)),
    usableViewportHeight / Math.max(1, Math.trunc(height))
  );
  if (!Number.isFinite(fitScale) || fitScale <= 0) return null;
  const targetScale = Math.max(TEMPLATE_FOCUS_SCALE_MIN, fitScale / TEMPLATE_FOCUS_SCALE_PADDING);
  const dpr = Math.max(0.25, Number(window.devicePixelRatio) || 1);
  const focusZoom = Math.log2((4000 * targetScale) / dpr);
  if (!Number.isFinite(focusZoom)) return null;
  return Math.max(TEMPLATE_FOCUS_ZOOM_MIN, Math.min(TEMPLATE_FOCUS_ZOOM_MAX, focusZoom));
}

function applyTemplateFocusZoom(imageWidth, imageHeight) {
  const focusZoom = resolveTemplateFocusZoom(imageWidth, imageHeight);
  if (!Number.isFinite(focusZoom)) return false;
  setZoom(focusZoom);
  return true;
}

function resolveIntegerZoomMapValue(zoomLevel) {
  const numericZoomLevel = Number(zoomLevel);
  if (!Number.isFinite(numericZoomLevel) || numericZoomLevel <= 0) return null;
  const dpr = Math.max(0.25, Number(window.devicePixelRatio) || 1);
  const zoomValue = Math.log2((4000 * numericZoomLevel) / dpr);
  return Number.isFinite(zoomValue) ? zoomValue : null;
}

function applyIntegerZoomLevel(zoomLevel) {
  const zoomValue = resolveIntegerZoomMapValue(zoomLevel);
  if (!Number.isFinite(zoomValue)) return false;
  setZoom(zoomValue);
  return true;
}

function isElementActuallyVisible(element) {
  if (!(element instanceof HTMLElement)) return false;
  if (!element.isConnected) return false;
  const style = window.getComputedStyle(element);
  if (
    style.display === 'none'
    || style.visibility === 'hidden'
    || style.pointerEvents === 'none'
    || Number(style.opacity || 1) <= 0
  ) {
    return false;
  }
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function getNormalizedElementText(element) {
  return String(element?.textContent || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Smallest number of colour swatches that identifies a palette container. */
const MIN_PALETTE_SWATCHES = 8;

function getPaintPaletteRoot() {
  const headings = Array.from(document.querySelectorAll('h1, h2, h3, [role="heading"]'))
    .filter((heading) => heading instanceof HTMLElement)
    .filter((heading) => isElementActuallyVisible(heading))
    .filter((heading) => getNormalizedElementText(heading).startsWith('paint pixel'));
  for (const heading of headings) {
    const root = heading.closest('.game-paint-panel, .rounded-t-box');
    if (root instanceof HTMLElement && isElementActuallyVisible(root)) {
      return root;
    }
  }
  return getPaintPaletteRootFromSwatches();
}

/** Locates the paint palette by its colour swatches.
 *
 * The heading lookup depends on wplace's copy ("Paint pixel") and on the
 * `.rounded-t-box` class, both of which move with their UI — when either
 * changes, the palette is open but undetectable, and opening paint mode fails
 * with "Paint palette did not open." The `#color-<id>` swatch ids are far more
 * stable: colour selection already clicks them by id, so anything that breaks
 * them breaks painting outright.
 *
 * Climbs from the first visible swatch to the nearest ancestor holding most of
 * them, preferring one that also contains the palette-expand row so
 * isExtendedPaintPaletteOpen() and the expand-button lookup keep working
 * against the returned element.
 * @returns {HTMLElement|null} The palette root, or null if not open.
 */
function getPaintPaletteRootFromSwatches() {
  const swatches = Array.from(document.querySelectorAll('[id^="color-"]'))
    .filter((swatch) => swatch instanceof HTMLElement)
    .filter((swatch) => isElementActuallyVisible(swatch));
  if (swatches.length < MIN_PALETTE_SWATCHES) return null;

  let candidate = null;
  let node = swatches[0];
  for (let depth = 0; depth < 10 && node instanceof HTMLElement; depth++, node = node.parentElement) {
    if (!isElementActuallyVisible(node)) continue;
    if (node.querySelectorAll('[id^="color-"]').length < MIN_PALETTE_SWATCHES) continue;
    candidate = node;
    if (node.querySelector('div.relative.h-12')) break;
  }
  if (!candidate) return null;
  return candidate.closest('.game-paint-panel, .rounded-t-box') ?? candidate;
}

function isExtendedPaintPaletteOpen(root = getPaintPaletteRoot()) {
  if (!(root instanceof HTMLElement)) return false;
  return ['color-32', 'color-33', 'color-34', 'color-35', 'color-63']
    .some((id) => {
      const swatch = root.querySelector(`#${id}`);
      return swatch instanceof HTMLElement && isElementActuallyVisible(swatch);
    });
}

function getPaintPaletteExpandButton(root = getPaintPaletteRoot()) {
  if (!(root instanceof HTMLElement)) return null;
  // Oct 2026 UI: a labelled expand/collapse toggle in `.paint-actions`.
  const paletteToggle = root.querySelector('.paint-actions button[aria-expanded="false"][aria-label*="palette" i]');
  if (paletteToggle instanceof HTMLButtonElement && !paletteToggle.disabled) return paletteToggle;
  const footerRow = Array.from(root.querySelectorAll('div.relative.h-12'))
    .find((row) => row instanceof HTMLElement && isElementActuallyVisible(row));
  if (!(footerRow instanceof HTMLElement)) return null;
  const candidates = Array.from(footerRow.querySelectorAll('button'))
    .filter((button) => button instanceof HTMLButtonElement)
    .filter((button) => isElementActuallyVisible(button))
    .filter((button) => !button.disabled)
    .map((button) => {
      const rect = button.getBoundingClientRect();
      let score = 0;
      if (button.classList.contains('btn-square')) score += 4;
      if (button.classList.contains('shadow-md')) score += 2;
      if (button.closest('.absolute.bottom-0.left-0')) score += 8;
      if (getNormalizedElementText(button).includes('eraser')) score -= 20;
      score -= rect.left / 1000;
      return { button, score };
    })
    .sort((left, right) => right.score - left.score);
  return candidates[0]?.button ?? null;
}

function normalizeTemplateJumpOriginMode(value) {
  const normalizedValue = String(value ?? 'center').trim().toLowerCase().replace(/[\s_]+/g, '-');
  switch (normalizedValue) {
    case 'center':
    case 'middle':
    case 'c':
      return 'center';
    case 'top-left':
    case 'left-top':
    case 'tl':
    case 'lt':
      return 'top-left';
    case 'top-right':
    case 'right-top':
    case 'tr':
    case 'rt':
      return 'top-right';
    case 'bottom-left':
    case 'left-bottom':
    case 'bl':
    case 'lb':
      return 'bottom-left';
    case 'bottom-right':
    case 'right-bottom':
    case 'br':
    case 'rb':
      return 'bottom-right';
    default:
      return 'center';
  }
}

function getTemplateJumpOriginLabel(originMode) {
  switch (normalizeTemplateJumpOriginMode(originMode)) {
    case 'top-left':
      return 'top-left';
    case 'top-right':
      return 'top-right';
    case 'bottom-left':
      return 'bottom-left';
    case 'bottom-right':
      return 'bottom-right';
    default:
      return 'center';
  }
}

function getTemplateJumpOriginGeoCoords(bounds, originMode) {
  if (!bounds?.sw || !bounds?.ne) return null;
  switch (normalizeTemplateJumpOriginMode(originMode)) {
    case 'top-left':
      return [bounds.ne[0], bounds.sw[1]];
    case 'top-right':
      return [bounds.ne[0], bounds.ne[1]];
    case 'bottom-left':
      return [bounds.sw[0], bounds.sw[1]];
    case 'bottom-right':
      return [bounds.sw[0], bounds.ne[1]];
    default:
      return null;
  }
}

function getTemplateJumpOriginCoords(originMode = 'center') {
  const normalizedOriginMode = normalizeTemplateJumpOriginMode(originMode);
  try {
    if (normalizedOriginMode !== 'center') {
      const cornerGeoCoords = getTemplateJumpOriginGeoCoords(getMapBounds(), normalizedOriginMode);
      if (Array.isArray(cornerGeoCoords) && cornerGeoCoords.length >= 2) {
        const [coordsTile, coordsPixel] = coordsGeoCoordsToTileCoords(cornerGeoCoords[0], cornerGeoCoords[1], true);
        return normalizeTilePixelCoords([coordsTile[0], coordsTile[1], coordsPixel[0], coordsPixel[1]]);
      }
    }
    const geoCoords = getCenterGeoCoords();
    const [coordsTile, coordsPixel] = coordsGeoCoordsToTileCoords(geoCoords[0], geoCoords[1], true);
    return normalizeTilePixelCoords([coordsTile[0], coordsTile[1], coordsPixel[0], coordsPixel[1]]);
  } catch (_) {
    return normalizeTilePixelCoords(apiManager?.coordsTilePixel ?? null);
  }
}

const ARCHIVE_BASE_URL = 'https://wplace.zaebal.me/korobka_archive/';

/** Builds an archive URL pointing at whatever the map is currently showing.
 * Falls back to the bare archive page if the map position cannot be read, so the button always
 * does something useful.
 * @returns {string}
 * @since 0.87.71
 */
function buildArchiveUrl() {
  try {
    const geoCoords = getCenterGeoCoords();
    const lat = Number(geoCoords?.[0]);
    const lng = Number(geoCoords?.[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return ARCHIVE_BASE_URL;
    const url = new URL(ARCHIVE_BASE_URL);
    url.searchParams.set('lat', lat.toFixed(6));
    url.searchParams.set('lng', lng.toFixed(6));
    const zoom = getZoom();
    if (Number.isFinite(zoom)) url.searchParams.set('zoom', zoom.toFixed(2));
    return url.toString();
  } catch (_) {
    return ARCHIVE_BASE_URL;
  }
}

function getWrappedRangeDistance(currentValue, minValue, maxValue, worldSize = null) {
  const current = Number(currentValue);
  const min = Number(minValue);
  const max = Number(maxValue);
  if (![current, min, max].every(Number.isFinite)) return Infinity;
  const calculateDistance = (value) => {
    if (value < min) return min - value;
    if (value > max) return value - max;
    return 0;
  };
  if (!Number.isFinite(worldSize) || worldSize <= 0) {
    return calculateDistance(current);
  }
  return Math.min(
    calculateDistance(current),
    calculateDistance(current - worldSize),
    calculateDistance(current + worldSize)
  );
}

function getTileLowerBoundDistanceSq(originPoint, tileX, tileY) {
  const minX = tileX * TEMPLATE_TILE_SIZE;
  const maxX = minX + TEMPLATE_TILE_SIZE - 1;
  const minY = tileY * TEMPLATE_TILE_SIZE;
  const maxY = minY + TEMPLATE_TILE_SIZE - 1;
  const dx = getWrappedRangeDistance(originPoint?.x, minX, maxX, MAP_WORLD_WIDTH_PX);
  const dy = getWrappedRangeDistance(originPoint?.y, minY, maxY);
  return dx * dx + dy * dy;
}

function getTilePixelDistanceSq(originPoint, rawCoords) {
  const coords = normalizeTilePixelCoords(rawCoords);
  if (!originPoint || !coords) return Infinity;
  const targetWorldX = coords[0] * TEMPLATE_TILE_SIZE + coords[2];
  const targetWorldY = coords[1] * TEMPLATE_TILE_SIZE + coords[3];
  const dx = computeWrappedWorldDeltaX(originPoint.x, targetWorldX);
  const dy = targetWorldY - originPoint.y;
  return dx * dx + dy * dy;
}

const templateJumpCycleState = {
  scopeKey: '',
  visitedCoordsKeys: new Set(),
};

function buildTemplateJumpCycleScopeKey(activeTemplates, displayedColors, originMode = 'center') {
  const templateKey = (activeTemplates ?? [])
    .map((template) => `${template?.storageKey ?? ''}:${template?.storageTimeString ?? ''}`)
    .sort()
    .join('|');
  const colorKey = (displayedColors ?? []).slice().sort().join('|');
  return `${templateKey}||${colorKey}||${normalizeTemplateJumpOriginMode(originMode)}`;
}

function syncTemplateJumpCycleState(scopeKey) {
  if (templateJumpCycleState.scopeKey === scopeKey) {
    return templateJumpCycleState.visitedCoordsKeys;
  }
  templateJumpCycleState.scopeKey = scopeKey;
  templateJumpCycleState.visitedCoordsKeys = new Set();
  return templateJumpCycleState.visitedCoordsKeys;
}

function findNearestCachedTemplatePixel(originPoint, displayedColorSet, excludedCoordsKeys) {
  let bestCandidate = null;
  for (const stats of templateManager.tileProgress.values()) {
    for (const [colorKey, content] of Object.entries(stats?.palette ?? {})) {
      if (!displayedColorSet.has(colorKey)) continue;
      const examples = content?.examplesEnabled ?? [];
      for (const example of examples) {
        if (!Array.isArray(example) || example.length < 2) continue;
        const coords = normalizeTilePixelCoords([
          example?.[0]?.[0],
          example?.[0]?.[1],
          example?.[1]?.[0],
          example?.[1]?.[1],
        ]);
        if (!coords) continue;
        const coordsKey = coords.join(',');
        if (excludedCoordsKeys?.has(coordsKey)) continue;
        const distanceSq = getTilePixelDistanceSq(originPoint, coords);
        if (!Number.isFinite(distanceSq)) continue;
        if (!bestCandidate || distanceSq < bestCandidate.distanceSq) {
          bestCandidate = { coords, coordsKey, distanceSq };
        }
      }
    }
  }
  return bestCandidate;
}

async function getLiveTilePixels(tileX, tileY) {
  const tileImage = await downloadTile(tileX, tileY);
  let canvas = new OffscreenCanvas(TEMPLATE_TILE_SIZE, TEMPLATE_TILE_SIZE);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) {
    cleanUpCanvas(canvas);
    canvas = null;
    throw new Error('Failed to initialize live tile canvas.');
  }
  context.imageSmoothingEnabled = false;
  context.clearRect(0, 0, TEMPLATE_TILE_SIZE, TEMPLATE_TILE_SIZE);
  context.drawImage(tileImage, 0, 0, TEMPLATE_TILE_SIZE, TEMPLATE_TILE_SIZE);
  const imageData = context.getImageData(0, 0, TEMPLATE_TILE_SIZE, TEMPLATE_TILE_SIZE).data;
  cleanUpCanvas(canvas);
  canvas = null;
  return imageData;
}

async function findNearestTemplatePixelInTile(tileCandidate, liveTilePixels, originPoint, displayedColorSet, excludedCoordsKeys, memorySavingMode) {
  // The worker matches 'r,g,b' keys. Packing them via Uint32Array.from turned every key into
  // NaN -> 0, so the live-tile search never matched a colour and always came back empty.
  const displayedColorKeys = typeof displayedColorSet?.values === 'function'
    ? [...displayedColorSet].filter((key) => typeof key === 'string')
    : [];
  const excludedCoordsKeySet = excludedCoordsKeys instanceof Set
    ? [...excludedCoordsKeys]
    : (Array.isArray(excludedCoordsKeys) ? excludedCoordsKeys : []);
  const liveTilePixelsClone = new Uint8ClampedArray(liveTilePixels);

  let bestCandidate = null;
  for (const entry of tileCandidate.entries) {
    const sampleData = await entry.template.getChunkSamples(entry.tileKey, { memorySaving: memorySavingMode });
    if (!sampleData) continue;
    const encodedSampleData = encodeChunkSampleBytes(sampleData);
    const liveTilePixelsCopy = new Uint8ClampedArray(liveTilePixelsClone);
    const entryBest = await templateWorkerManager.runTask('findNearestUnpainted', {
      sampleData: encodedSampleData,
      liveTilePixels: liveTilePixelsCopy,
      tileSize: TEMPLATE_TILE_SIZE,
      offsetX: entry.offsetX,
      offsetY: entry.offsetY,
      tileX: tileCandidate.tileX,
      tileY: tileCandidate.tileY,
      originPoint,
      displayedColorKeys,
      excludedCoordsKeySet,
      templateName: entry.template.displayName,
      mapWorldWidthPx: MAP_WORLD_WIDTH_PX,
    }, { transferList: [encodedSampleData.buffer, liveTilePixelsCopy.buffer] }).catch(() => null);
    if (entryBest && (!bestCandidate || entryBest.distanceSq < bestCandidate.distanceSq)) {
      bestCandidate = entryBest;
    }
  }
  return bestCandidate;
}

// Cluster centring for the jump (options.cluster): instead of parking the camera on the single
// nearest unpainted pixel, which often leaves most of the view on finished work, the camera
// moves to where the unpainted pixels around it are densest. A view-sized window starts on that
// pixel and walks to the centroid of what it covers (mean shift) until it settles. For a top or
// bottom start only the horizontal axis moves: the window is the band below (above) the pixel,
// and the caller frames that pixel at the edge of the screen afterwards.
const CLUSTER_JUMP_CELL_PX = 4;
const CLUSTER_JUMP_DEFAULT_PX_PER_PIXEL = 4;
const CLUSTER_JUMP_MAX_ITERATIONS = 8;
// How far, in views, the window may drift from the nearest pixel.
const CLUSTER_JUMP_REACH_VIEWS = 3;

async function findUnpaintedClusterCentre(anchorCoords, context) {
  const anchor = normalizeTilePixelCoords(anchorCoords);
  if (!anchor) return null;
  const rect = getMapCanvasElement()?.getBoundingClientRect?.();
  const pxPerPixel = context.pxPerPixel > 0 ? context.pxPerPixel : CLUSTER_JUMP_DEFAULT_PX_PER_PIXEL;
  // The visible width when the caller measured it (panels and button columns cover the sides).
  const viewWidth = Math.max(16, Math.round((context.viewWidthPx || rect?.width || 1280) / pxPerPixel));
  // The paintable height when the caller measured it (the paint drawer covers the bottom).
  const viewHeight = Math.max(16, Math.round((context.viewHeightPx || rect?.height || 720) / pxPerPixel));
  const anchorX = anchor[0] * TEMPLATE_TILE_SIZE + anchor[2];
  const anchorY = anchor[1] * TEMPLATE_TILE_SIZE + anchor[3];

  const cell = CLUSTER_JUMP_CELL_PX;
  const gridWidth = Math.ceil(viewWidth * CLUSTER_JUMP_REACH_VIEWS / cell);
  const gridHeight = Math.ceil(viewHeight * CLUSTER_JUMP_REACH_VIEWS / cell);
  const box = {
    x: Math.round(anchorX - gridWidth * cell / 2),
    y: Math.round(anchorY - gridHeight * cell / 2),
  };
  const grid = new Uint32Array(gridWidth * gridHeight);
  const displayedColorKeys = [...context.displayedColorSet].filter((key) => typeof key === 'string');
  let total = 0;
  for (const tileCandidate of context.tileCandidates) {
    const tileLeft = tileCandidate.tileX * TEMPLATE_TILE_SIZE;
    const tileTop = tileCandidate.tileY * TEMPLATE_TILE_SIZE;
    if (
      tileLeft >= box.x + gridWidth * cell || tileLeft + TEMPLATE_TILE_SIZE <= box.x
      || tileTop >= box.y + gridHeight * cell || tileTop + TEMPLATE_TILE_SIZE <= box.y
    ) {
      continue;
    }
    let liveTilePixels = context.liveTilePixelsByTile.get(tileCandidate);
    if (!liveTilePixels) {
      liveTilePixels = await getLiveTilePixels(tileCandidate.tileX, tileCandidate.tileY);
      context.liveTilePixelsByTile.set(tileCandidate, liveTilePixels);
    }
    for (const entry of tileCandidate.entries) {
      const sampleData = await entry.template.getChunkSamples(entry.tileKey, { memorySaving: context.memorySavingMode });
      if (!sampleData) continue;
      const encodedSampleData = encodeChunkSampleBytes(sampleData);
      const liveTilePixelsCopy = new Uint8ClampedArray(liveTilePixels);
      const result = await templateWorkerManager.runTask('unpaintedDensity', {
        sampleData: encodedSampleData,
        liveTilePixels: liveTilePixelsCopy,
        tileSize: TEMPLATE_TILE_SIZE,
        offsetX: entry.offsetX,
        offsetY: entry.offsetY,
        tileX: tileCandidate.tileX,
        tileY: tileCandidate.tileY,
        displayedColorKeys,
        box,
        cell,
        gridWidth,
        gridHeight,
      }, { transferList: [encodedSampleData.buffer, liveTilePixelsCopy.buffer] }).catch(() => null);
      if (!(result?.grid instanceof Uint32Array) || !result.count) continue;
      for (let index = 0; index < grid.length; index++) grid[index] += result.grid[index];
      total += result.count;
    }
  }
  if (!total) return null;

  const edge = String(context.originMode || 'center').split('-')[0];
  // freeVertical (a framed jump that centres its target): the view is centred on the work in
  // both axes instead of hanging below/above the nearest pixel's row.
  const verticalLocked = (edge === 'top' || edge === 'bottom') && context.freeVertical !== true;
  const bandTop = edge === 'top' ? anchorY : (edge === 'bottom' ? anchorY - viewHeight : 0);
  const toCell = (value, origin, size) => Math.min(size, Math.max(0, Math.floor((value - origin) / cell)));
  let centreX = anchorX;
  let centreY = anchorY;
  let covered = 0;
  // sparseOnly (fixed-origin jumps): never re-centre a view that already has enough unpainted
  // pixels — the origin decides the view — only leave a sparse one (below) for the nearest fuller one.
  const sparseOnly = context.sparseOnly === true;
  for (let iteration = 0; iteration < (sparseOnly ? 1 : CLUSTER_JUMP_MAX_ITERATIONS); iteration++) {
    const top = verticalLocked ? bandTop : centreY - viewHeight / 2;
    const left = centreX - viewWidth / 2;
    const fromX = toCell(left, box.x, gridWidth);
    const toX = toCell(left + viewWidth, box.x, gridWidth);
    const fromY = toCell(top, box.y, gridHeight);
    const toY = toCell(top + viewHeight, box.y, gridHeight);
    let weight = 0;
    let sumX = 0;
    let sumY = 0;
    for (let gridY = fromY; gridY < toY; gridY++) {
      for (let gridX = fromX; gridX < toX; gridX++) {
        const count = grid[gridY * gridWidth + gridX];
        if (!count) continue;
        weight += count;
        sumX += count * (box.x + (gridX + 0.5) * cell);
        sumY += count * (box.y + (gridY + 0.5) * cell);
      }
    }
    if (!weight) break;
    covered = weight;
    if (sparseOnly) break;
    const nextX = sumX / weight;
    const nextY = verticalLocked ? centreY : sumY / weight;
    const settled = Math.abs(nextX - centreX) < cell / 2 && Math.abs(nextY - centreY) < cell / 2;
    centreX = nextX;
    centreY = nextY;
    if (settled) break;
  }
  // minCount (set by the caller): a view around the nearest pixel that holds only a few
  // unpainted pixels is not worth the jump. Look over the whole reach for a view
  // holding at least minCount — the nearest such one, so the start side still goes first — else
  // the fullest one. For a top/bottom start the view stays in the band at the pixel's row.
  const minCount = Math.max(0, Math.floor(Number(context.minCount) || 0));
  let swapped = false;
  if (minCount > 0 && covered < minCount) {
    const sat = new Float64Array((gridWidth + 1) * (gridHeight + 1));
    for (let gridY = 0; gridY < gridHeight; gridY++) {
      let row = 0;
      for (let gridX = 0; gridX < gridWidth; gridX++) {
        row += grid[gridY * gridWidth + gridX];
        sat[(gridY + 1) * (gridWidth + 1) + gridX + 1] = sat[gridY * (gridWidth + 1) + gridX + 1] + row;
      }
    }
    const sum = (x0, y0, x1, y1) => sat[y1 * (gridWidth + 1) + x1] - sat[y0 * (gridWidth + 1) + x1]
      - sat[y1 * (gridWidth + 1) + x0] + sat[y0 * (gridWidth + 1) + x0];
    const windowW = Math.max(1, Math.min(gridWidth, Math.round(viewWidth / cell)));
    const windowH = Math.max(1, Math.min(gridHeight, Math.round(viewHeight / cell)));
    const lockedY0 = toCell(bandTop, box.y, gridHeight);
    let enough = null;
    let fullest = null;
    for (let y0 = verticalLocked ? Math.min(lockedY0, gridHeight - windowH) : 0; y0 + windowH <= gridHeight; y0++) {
      for (let x0 = 0; x0 + windowW <= gridWidth; x0++) {
        const count = sum(x0, y0, x0 + windowW, y0 + windowH);
        if (!count) continue;
        const midX = box.x + (x0 + windowW / 2) * cell;
        const midY = box.y + (y0 + windowH / 2) * cell;
        const distSq = (midX - anchorX) ** 2 + (verticalLocked ? 0 : (midY - anchorY) ** 2);
        if (count >= minCount && (!enough || distSq < enough.distSq)) enough = { count, midX, midY, distSq };
        if (!fullest || count > fullest.count) fullest = { count, midX, midY, distSq };
      }
      if (verticalLocked) break;
    }
    const pick = enough ?? fullest;
    if (pick && pick.count > covered) {
      covered = pick.count;
      centreX = pick.midX;
      if (!verticalLocked) centreY = pick.midY;
      swapped = true;
    }
  }
  if (!covered) return null;
  // The origin's own view has enough: keep the jump exactly on the nearest pixel.
  if (sparseOnly && !swapped) return null;
  const worldX = Math.round(centreX);
  const worldY = Math.round(centreY);
  const coords = normalizeTilePixelCoords([
    Math.floor(worldX / TEMPLATE_TILE_SIZE),
    Math.floor(worldY / TEMPLATE_TILE_SIZE),
    ((worldX % TEMPLATE_TILE_SIZE) + TEMPLATE_TILE_SIZE) % TEMPLATE_TILE_SIZE,
    ((worldY % TEMPLATE_TILE_SIZE) + TEMPLATE_TILE_SIZE) % TEMPLATE_TILE_SIZE,
  ]);
  return coords ? { coords, count: covered } : null;
}

/** The largest vertical run of the map's middle column that no interface covers (the paint
 * drawer above all), in canvas-relative CSS px. Sampled every 4 px with elementFromPoint.
 * @returns {{top: number, bottom: number, width: number, height: number} | null}
 */
function measurePaintableBand() {
  const canvas = getMapCanvasElement();
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const onMap = (el) => Boolean(el) && (el === canvas || canvas.contains(el) || el.contains(canvas));
  const step = 4;
  let best = null;
  let runStart = null;
  for (let y = rect.top + 1; y <= rect.bottom - 1 + step; y += step) {
    const exposed = y <= rect.bottom - 1 && onMap(document.elementFromPoint(x, y));
    if (exposed && runStart === null) runStart = y;
    if (!exposed && runStart !== null) {
      const run = { top: runStart, bottom: y - step };
      if (!best || run.bottom - run.top > best.bottom - best.top) best = run;
      runStart = null;
    }
  }
  const band = (!best || best.bottom - best.top < 40)
    ? { top: 0, bottom: rect.height, width: rect.width, height: rect.height }
    : { top: best.top - rect.top, bottom: best.bottom - rect.top, width: rect.width, height: rect.height };
  // Horizontal run along the band's middle row (wplace's side button columns), for left/right framing.
  const y = rect.top + (band.top + band.bottom) / 2;
  let bestX = null;
  let runStartX = null;
  for (let x = rect.left + 1; x <= rect.right - 1 + step; x += step) {
    const exposed = x <= rect.right - 1 && onMap(document.elementFromPoint(x, y));
    if (exposed && runStartX === null) runStartX = x;
    if (!exposed && runStartX !== null) {
      const run = { left: runStartX, right: x - step };
      if (!bestX || run.right - run.left > bestX.right - bestX.left) bestX = run;
      runStartX = null;
    }
  }
  if (!bestX || bestX.right - bestX.left < 40) {
    band.left = 0;
    band.right = rect.width;
  } else {
    band.left = bestX.left - rect.left;
    band.right = bestX.right - rect.left;
  }
  return band;
}

/** Places the camera in one jumpTo at `pxPerPixel` screen px per wplace pixel so that world point
 * (worldX, worldY) — continuous wplace pixel coordinates — sits in the paintable band: at its
 * centre, or `marginRatio` inside its top / bottom / left / right edge when frameEdge says so.
 * @returns {boolean} whether the camera was moved
 */
function jumpCameraFramed(worldX, worldY, pxPerPixel, frameEdge, marginRatio, band) {
  const currentPpp = Number(getPixelPerWplacePixel());
  const currentZoom = getZoom();
  if (!(currentPpp > 0) || !Number.isFinite(currentZoom) || !band) return false;
  const zoom = currentZoom + Math.log2(pxPerPixel / currentPpp);
  const bandHeight = band.bottom - band.top;
  const margin = Math.max(24, bandHeight * (Number.isFinite(marginRatio) ? marginRatio : 0.06));
  let wantY = band.top + bandHeight / 2;
  if (frameEdge === 'top') wantY = band.top + margin;
  else if (frameEdge === 'bottom') wantY = band.bottom - margin;
  const bandLeft = Number.isFinite(band.left) ? band.left : 0;
  const bandRight = Number.isFinite(band.right) ? band.right : band.width;
  const marginX = Math.max(24, (bandRight - bandLeft) * (Number.isFinite(marginRatio) ? marginRatio : 0.06));
  // Centre of the visible band, not of the canvas: the RusMarble panel and wplace's button
  // columns cover one side, so the canvas centre is off-centre in the visible map.
  let wantX = (bandLeft + bandRight) / 2;
  if (frameEdge === 'left') wantX = bandLeft + marginX;
  else if (frameEdge === 'right') wantX = bandRight - marginX;
  // The camera centre is the canvas centre; shift it so the point lands on (wantX, wantY).
  const centreX = worldX + (band.width / 2 - wantX) / pxPerPixel;
  const centreY = worldY + (band.height / 2 - wantY) / pxPerPixel;
  const tileX = Math.floor(centreX / TEMPLATE_TILE_SIZE);
  const tileY = Math.floor(centreY / TEMPLATE_TILE_SIZE);
  const [lat, lng] = coordsTileCoordsToGeoCoords(
    [tileX, tileY],
    [centreX - tileX * TEMPLATE_TILE_SIZE, centreY - tileY * TEMPLATE_TILE_SIZE],
    false
  );
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(zoom)) return false;
  return jumpCameraTo(lat, lng, zoom);
}

let isJumpToNextTemplatePixelRunning = false;
// What the last jump did, returned to bridge callers that pass `report: true` on the control
// action, so a jump that lands in the wrong place can be traced afterwards.
let lastTemplateJumpReport = null;

/** The camera right now as tile/pixel coords plus zoom and screen px per wplace pixel. */
function readTemplateJumpCamera() {
  try {
    const geo = getCenterGeoCoords();
    const [tile, pixel] = coordsGeoCoordsToTileCoords(geo[0], geo[1], true);
    return {
      coords: [tile[0], tile[1], pixel[0], pixel[1]],
      zoom: Number(getZoom()?.toFixed?.(3) ?? null),
      pxPerPixel: Number(Number(getPixelPerWplacePixel()).toFixed(3)),
    };
  } catch (_) {
    return null;
  }
}
/** Lists the search as a task when it takes long enough to notice. */
function jumpToNextUnpaintedTemplatePixel(options = null) {
  return runTask('status.task.jump', {}, () => runTemplatePixelJump(options));
}

async function runTemplatePixelJump(options = null) {
  if (isJumpToNextTemplatePixelRunning) {
    lastTemplateJumpReport = { jumped: false, reason: 'another jump is running' };
    return;
  }
  isJumpToNextTemplatePixelRunning = true;
  const report = {
    jumped: false,
    reason: '',
    templatesLoaded: (templateManager.templatesArray ?? []).length,
    cameraBefore: readTemplateJumpCamera(),
  };
  lastTemplateJumpReport = report;
  try {
    // originCoords ([tx, ty, px, py], builds with "jump-origin-coords") is an exact start pixel,
    // given by the caller: the search runs outward from it, wherever the camera is.
    const fixedOriginCoords = normalizeTilePixelCoords(options?.originCoords ?? null);
    const originMode = normalizeTemplateJumpOriginMode(options?.originMode);
    report.origin = fixedOriginCoords ? 'pixel' : originMode;
    const originLabel = fixedOriginCoords ? `start pixel ${fixedOriginCoords.join(',')}` : getTemplateJumpOriginLabel(originMode);
    const activeTemplates = (templateManager.templatesArray ?? []).filter((template) => templateManager.isTemplateUserEnabled(template));
    report.activeTemplates = activeTemplates.map((template) => template.displayName ?? template.storageKey ?? '?');
    if (!activeTemplates.length) {
      report.reason = 'no active templates enabled';
      overlayMain.handleDisplayStatus('No active templates enabled.');
      return;
    }

    const onlyColorIds = Array.isArray(options?.colorIds) && options.colorIds.length
      ? new Set(options.colorIds)
      : null;
    // ownedColorsOnly: skip colours the user has not unlocked. Otherwise a locked
    // premium-colour pixel kept being the "nearest unpainted pixel" jump after jump.
    // On by default (J key, panel jump): once /me has told us which colours the account owns,
    // a pixel of a premium colour it doesn't own is never a jump target. false opts out;
    // true filters even before /me arrived.
    const ownedOnly = options?.ownedColorsOnly === true
      || (options?.ownedColorsOnly !== false && apiManager?.lastMe != null);
    let lockedSkipped = 0;
    const displayedColors = templateManager.getDisplayedColorsSorted().filter((rgb) => {
      const meta = rgbToMeta.get(rgb);
      if (!(typeof meta?.id === 'number' && meta.id > 0 && (!onlyColorIds || onlyColorIds.has(meta.id)))) return false;
      if (ownedOnly && !templateManager.isColorUnlocked(meta.id)) {
        lockedSkipped++;
        return false;
      }
      return true;
    });
    report.colors = displayedColors.length;
    if (lockedSkipped) report.lockedColors = lockedSkipped;
    if (!displayedColors.length) {
      report.reason = 'no active template colours';
      overlayMain.handleDisplayStatus('No active template colors available for jump.');
      return;
    }

    const jumpCycleVisitedCoordsKeys = syncTemplateJumpCycleState(
      buildTemplateJumpCycleScopeKey(activeTemplates, displayedColors, fixedOriginCoords ? `pixel:${fixedOriginCoords.join(',')}` : originMode)
    );

    const originCoords = fixedOriginCoords ?? getTemplateJumpOriginCoords(originMode);
    const originPoint = tilePixelCoordsToWorldPoint(originCoords);
    report.originCoords = originPoint?.coords ?? null;
    report.visited = jumpCycleVisitedCoordsKeys.size;
    if (!originPoint) {
      report.reason = 'map position unavailable';
      overlayMain.handleDisplayError('Map position is unavailable.');
      return;
    }

    overlayMain.handleDisplayStatus(
      originMode === 'center' && !fixedOriginCoords
        ? 'Searching for the next unpainted template pixel...'
        : `Searching for the next unpainted template pixel from the ${originLabel}...`
    );
    const excludedCoordsKeys = new Set(jumpCycleVisitedCoordsKeys);
    excludedCoordsKeys.add(originPoint.coords.join(','));
    // Extra pixels to skip from the extension hook (e.g. ones whose tile has not refreshed yet
    // and would still read as unpainted).
    let extraSkipped = 0;
    for (const key of ext.jumpSkipCoordKeys()) {
      if (!excludedCoordsKeys.has(key)) { excludedCoordsKeys.add(key); extraSkipped++; }
    }
    if (extraSkipped) report.extraSkipped = extraSkipped;
    const displayedColorSet = new Set(displayedColors);
    let bestCandidate = profiler.measure('findNearestCachedTemplatePixel', () => findNearestCachedTemplatePixel(originPoint, displayedColorSet, excludedCoordsKeys));
    const tileCandidatesMap = new Map();
    for (const template of activeTemplates) {
      const tileKeys = template.getChunkKeys?.() ?? Object.keys(template.chunkedBuffer ?? template.chunked ?? {});
      for (const tileKey of tileKeys) {
        const parsedTileKey = parseTemplateChunkKey(tileKey);
        if (!parsedTileKey) continue;
        const tilePrefix = `${parsedTileKey[0].toString().padStart(4, '0')},${parsedTileKey[1].toString().padStart(4, '0')}`;
        if (!tileCandidatesMap.has(tilePrefix)) {
          tileCandidatesMap.set(tilePrefix, {
            tileX: parsedTileKey[0],
            tileY: parsedTileKey[1],
            lowerBoundDistanceSq: getTileLowerBoundDistanceSq(originPoint, parsedTileKey[0], parsedTileKey[1]),
            entries: [],
          });
        }
        tileCandidatesMap.get(tilePrefix).entries.push({
          template,
          tileKey,
          offsetX: parsedTileKey[2],
          offsetY: parsedTileKey[3],
        });
      }
    }

    const tileCandidates = [...tileCandidatesMap.values()]
      .sort((left, right) => left.lowerBoundDistanceSq - right.lowerBoundDistanceSq);
    const memorySavingMode = templateManager.isMemorySavingModeOn();
    const liveTilePixelsByTile = new Map();
    for (const tileCandidate of tileCandidates) {
      if (bestCandidate && tileCandidate.lowerBoundDistanceSq > bestCandidate.distanceSq) {
        break;
      }
      try {
        const liveTilePixels = await profiler.measureAsync('getLiveTilePixels', () => getLiveTilePixels(tileCandidate.tileX, tileCandidate.tileY));
        liveTilePixelsByTile.set(tileCandidate, liveTilePixels);
        const tileCandidateBest = await profiler.measureAsync('findNearestTemplatePixelInTile', () => findNearestTemplatePixelInTile(
          tileCandidate,
          liveTilePixels,
          originPoint,
          displayedColorSet,
          excludedCoordsKeys,
          memorySavingMode
        ));
        if (tileCandidateBest && (!bestCandidate || tileCandidateBest.distanceSq < bestCandidate.distanceSq)) {
          bestCandidate = tileCandidateBest;
        }
      } catch (error) {
        consoleWarn('Failed to inspect live tile for next template pixel jump.', {
          tileX: tileCandidate.tileX,
          tileY: tileCandidate.tileY,
          error,
        });
      }
    }

    report.tilesSearched = liveTilePixelsByTile.size;
    report.tilesTotal = tileCandidates.length;
    if (!bestCandidate) {
      report.reason = jumpCycleVisitedCoordsKeys.size > 0 ? 'cycle exhausted (restarted)' : 'no unpainted pixel found';
      if (jumpCycleVisitedCoordsKeys.size > 0) {
        jumpCycleVisitedCoordsKeys.clear();
        overlayMain.handleDisplayStatus(
          originMode === 'center' && !fixedOriginCoords
            ? 'Reached the last unfinished pixel. Press J again to restart the cycle.'
            : `Reached the last unfinished pixel for the ${originLabel} jump. Trigger it again to restart the cycle.`
        );
        return;
      }
      overlayMain.handleDisplayStatus('No other unpainted pixels found for active templates.');
      return;
    }

    jumpCycleVisitedCoordsKeys.add(bestCandidate.coordsKey);
    report.anchor = bestCandidate.coords;
    report.anchorTemplate = bestCandidate.templateName ?? '';
    report.anchorDistance = Math.round(Math.sqrt(bestCandidate.distanceSq));
    let targetCoords = bestCandidate.coords;
    let clusterSuffix = '';
    // Framed mode (zoomPxPerPixel): one camera move to the final zoom, with the paintable band
    // (measured now, paint drawer open) deciding where the target lands.
    const framedPxPerPixel = Number(options?.zoomPxPerPixel);
    const framed = Number.isFinite(framedPxPerPixel) && framedPxPerPixel > 0;
    const band = framed ? measurePaintableBand() : null;
    if (options?.cluster) {
      try {
        const cluster = await findUnpaintedClusterCentre(bestCandidate.coords, {
          originMode,
          tileCandidates,
          liveTilePixelsByTile,
          displayedColorSet,
          memorySavingMode,
          pxPerPixel: framed ? framedPxPerPixel : Number(options?.clusterPxPerPixel),
          viewHeightPx: band ? band.bottom - band.top : 0,
          viewWidthPx: band && Number.isFinite(band.left) && Number.isFinite(band.right) ? band.right - band.left : 0,
          minCount: Number(options?.clusterMinPixels) || 0,
          sparseOnly: options?.clusterSparseOnly === true,
          freeVertical: framed && !options?.frameEdge,
        });
        if (cluster) {
          targetCoords = cluster.coords;
          // A sparse origin view was swapped for a fuller one: frame that view's centre,
          // not the origin's nearest pixel at an edge.
          if (options?.clusterSparseOnly === true) {
            bestCandidate = { ...bestCandidate, coords: cluster.coords };
            report.sparseSwap = true;
          }
          clusterSuffix = ` (centred on ${cluster.count} unpainted px around it)`;
          report.cluster = { coords: cluster.coords, count: cluster.count };
        } else {
          report.cluster = null;
        }
      } catch (error) {
        report.clusterError = error?.message || String(error);
        consoleWarn('Failed to centre the jump on the unpainted cluster; using the nearest pixel.', error);
      }
    }
    // A swapped-in view is framed centred: its middle holds the work, not an edge.
    const frameEdge = report.sparseSwap ? '' : String(options?.frameEdge || '');
    let movedFramed = false;
    if (framed) {
      // Horizontal from the cluster (or the pixel); vertical from the pixel itself when it is
      // framed at an edge, so the edge start still begins exactly at it.
      const worldOf = (coords) => [coords[0] * TEMPLATE_TILE_SIZE + coords[2] + 0.5, coords[1] * TEMPLATE_TILE_SIZE + coords[3] + 0.5];
      const [targetX, targetY] = worldOf(targetCoords);
      const [anchorX, anchorY] = worldOf(bestCandidate.coords);
      const edgeFramed = frameEdge === 'top' || frameEdge === 'bottom';
      const sideFramed = frameEdge === 'left' || frameEdge === 'right';
      movedFramed = jumpCameraFramed(sideFramed ? anchorX : targetX, edgeFramed ? anchorY : targetY, framedPxPerPixel, frameEdge, Number(options?.frameMarginRatio), band);
      report.band = band ? { top: Math.round(band.top), bottom: Math.round(band.bottom), left: Math.round(band.left), right: Math.round(band.right), height: Math.round(band.height) } : null;
      report.frameEdge = frameEdge || 'centre';
    }
    report.framed = movedFramed;
    report.target = targetCoords;
    if (!movedFramed) {
      // revealPixelInfo: false opens no pixel-info window, so there is nothing to close.
      await teleportToTileCoords(targetCoords.slice(0, 2), targetCoords.slice(2, 4), {
        revealPixelInfo: false,
      });
      applyIntegerZoomLevel(NEXT_TEMPLATE_PIXEL_ZOOM_LEVEL);
    }
    const templateLabel = bestCandidate.templateName ? ` in "${bestCandidate.templateName}"` : '';
    const originSuffix = originMode === 'center' && !fixedOriginCoords ? '' : ` from ${originLabel}`;
    overlayMain.handleDisplayStatus(`Jumped to next unpainted pixel${originSuffix}${templateLabel}: ${formatTilePixelCoords(bestCandidate.coords)}${clusterSuffix}.`);
    report.jumped = true;
    report.cameraAfter = readTemplateJumpCamera();
    return true;
  } catch (error) {
    report.reason = `error: ${error?.message || String(error)}`;
    consoleWarn('Failed to jump to the next unpainted template pixel.', error);
    overlayMain.handleDisplayError('Failed to find the next unpainted template pixel.');
  } finally {
    isJumpToNextTemplatePixelRunning = false;
  }
}

function resolveDistanceMapInstance() {
  const direct = document.head?.['__bmmap'];
  if (direct && typeof direct['project'] === 'function') return direct;
  const myLocationButton = findMapHandleButton();
  const fallback = myLocationButton?.['__click']?.[3]?.['v'];
  if (fallback && typeof fallback['project'] === 'function') return fallback;
  return null;
}

function tilePixelCoordsToWorldPoint(rawCoords) {
  const coords = normalizeTilePixelCoords(rawCoords);
  if (!coords) return null;
  const [tx, ty, px, py] = coords;
  const [lat, lng] = coordsTileCoordsToGeoCoords([tx, ty], [px, py], true);
  return {
    coords,
    x: tx * 1000 + px,
    y: ty * 1000 + py,
    lat,
    lng,
  };
}

function formatTilePixelCoords(coords) {
  const normalized = normalizeTilePixelCoords(coords);
  if (!normalized) return 'Unavailable';
  const [tx, ty, px, py] = normalized;
  return `Tl X: ${tx}, Tl Y: ${ty}, Px X: ${px}, Px Y: ${py}`;
}

function getDistanceMetrics(startPoint, endPoint) {
  if (!startPoint || !endPoint) return null;
  let dx = endPoint.x - startPoint.x;
  if (Math.abs(dx) > MAP_WORLD_WIDTH_PX / 2) {
    dx += dx > 0 ? -MAP_WORLD_WIDTH_PX : MAP_WORLD_WIDTH_PX;
  }
  const dy = endPoint.y - startPoint.y;
  const width = Math.abs(dx) + 1;
  const height = Math.abs(dy) + 1;
  const area = width * height;
  const euclidean = Math.hypot(dx, dy);
  const chebyshev = Math.max(Math.abs(dx), Math.abs(dy));
  const manhattan = Math.abs(dx) + Math.abs(dy);
  return { dx, dy, width, height, area, euclidean, chebyshev, manhattan };
}

function formatDistanceMetrics(metrics) {
  if (!metrics) return t('distance.output.unavailable');
  const numberFmt = new Intl.NumberFormat();
  const euclideanText = metrics.euclidean.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const signed = (value) => `${value >= 0 ? '+' : ''}${numberFmt.format(value)}`;
  return t('distance.output', {
    euclidean: euclideanText,
    dx: signed(metrics.dx),
    dy: signed(metrics.dy),
    width: numberFmt.format(metrics.width),
    height: numberFmt.format(metrics.height),
    area: numberFmt.format(metrics.area),
    grid: numberFmt.format(metrics.chebyshev),
    manhattan: numberFmt.format(metrics.manhattan),
  });
}

function setDistanceToolOutput(text) {
  distanceMeasureState.lastOutput = text;
  const output = document.getElementById('bm-distance-output');
  if (output) {
    output.textContent = text;
  }
}

function syncDistanceToolUi() {
  const button = document.getElementById('bm-button-distance');
  if (button) {
    button.classList.toggle('bm-distance-active', distanceMeasureState.active);
    button.title = distanceMeasureState.active
      ? t('distance.button.on')
      : t('distance.button.off');
  }

  const output = document.getElementById('bm-distance-output');
  if (output) {
    output.textContent = distanceMeasureState.lastOutput;
  }
}

function ensureDistanceLineCanvas() {
  const map = distanceMeasureState.map;
  if (!map) return;
  if (!distanceMeasureState.lineCanvas || !distanceMeasureState.lineCanvas.isConnected) {
    const mapContainer =
      map['getCanvasContainer']?.() ||
      map['getContainer']?.() ||
      document.querySelector('#map');
    if (!mapContainer) return;

    distanceMeasureState.mapContainer = mapContainer;
    const canvas = document.createElement('canvas');
    canvas.id = 'bm-distance-line-layer';
    canvas.className = 'bm-distance-line-layer';
    mapContainer.appendChild(canvas);
    distanceMeasureState.lineCanvas = canvas;
    distanceMeasureState.lineContext = canvas.getContext('2d');
  }
  resizeDistanceLineCanvas();
}

function removeDistanceLineCanvas() {
  if (distanceMeasureState.lineCanvas) {
    distanceMeasureState.lineCanvas.width = 0;
    distanceMeasureState.lineCanvas.height = 0;
    distanceMeasureState.lineCanvas.remove();
  }
  distanceMeasureState.lineCanvas = null;
  distanceMeasureState.lineContext = null;
}

function resizeDistanceLineCanvas() {
  const canvas = distanceMeasureState.lineCanvas;
  const ctx = distanceMeasureState.lineContext;
  const map = distanceMeasureState.map;
  if (!canvas || !ctx || !map) return;
  const mapCanvas = map['getCanvas']?.();
  const width = mapCanvas?.clientWidth ?? mapCanvas?.width ?? 0;
  const height = mapCanvas?.clientHeight ?? mapCanvas?.height ?? 0;
  if (!(width > 0) || !(height > 0)) return;

  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const nextWidth = Math.round(width * dpr);
  const nextHeight = Math.round(height * dpr);
  if (canvas.width !== nextWidth || canvas.height !== nextHeight) {
    canvas.width = nextWidth;
    canvas.height = nextHeight;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    canvas.dataset.dpr = dpr.toString();
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

function clearDistanceLineDrawing() {
  const canvas = distanceMeasureState.lineCanvas;
  const ctx = distanceMeasureState.lineContext;
  if (!canvas || !ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

function projectDistancePoint(point) {
  if (!point || !distanceMeasureState.map || typeof distanceMeasureState.map['project'] !== 'function') return null;
  const projected = distanceMeasureState.map['project']([point.lng, point.lat]);
  if (!projected || !Number.isFinite(projected.x) || !Number.isFinite(projected.y)) return null;
  return { x: projected.x, y: projected.y };
}

function alignProjectedDistancePoints(startProjected, endProjected) {
  if (!startProjected) return null;
  if (!endProjected) return { start: startProjected, end: null };

  let startX = startProjected.x;
  let endX = endProjected.x;
  const worldSize = Number(distanceMeasureState.map?.['transform']?.['worldSize']);
  if (Number.isFinite(worldSize) && worldSize > 0) {
    while (endX - startX > worldSize / 2) endX -= worldSize;
    while (endX - startX < -worldSize / 2) endX += worldSize;

    const mapCanvas = distanceMeasureState.map?.['getCanvas']?.();
    const canvasWidth = mapCanvas?.clientWidth ?? mapCanvas?.width ?? 0;
    const centerX = canvasWidth / 2;
    while (startX - centerX > worldSize / 2) {
      startX -= worldSize;
      endX -= worldSize;
    }
    while (startX - centerX < -worldSize / 2) {
      startX += worldSize;
      endX += worldSize;
    }
  }

  return {
    start: { x: startX, y: startProjected.y },
    end: { x: endX, y: endProjected.y },
  };
}

function drawDistanceLineOverlay() {
  if (!distanceMeasureState.active) {
    clearDistanceLineDrawing();
    return;
  }
  ensureDistanceMapAttached();
  ensureDistanceLineCanvas();
  const canvas = distanceMeasureState.lineCanvas;
  const ctx = distanceMeasureState.lineContext;
  if (!canvas || !ctx) return;
  clearDistanceLineDrawing();

  if (!distanceMeasureState.startPoint) return;

  const startProjected = projectDistancePoint(distanceMeasureState.startPoint);
  const endProjected = projectDistancePoint(distanceMeasureState.hoverPoint);
  const projected = alignProjectedDistancePoints(startProjected, endProjected);
  if (!projected?.start) return;

  const dpr = Number(canvas.dataset.dpr || '1');
  const strokeColor = getComputedStyle(document.getElementById('bm-overlay') ?? document.documentElement).getPropertyValue('--bm-accent-strong').trim() || '#ffe8ee';
  const shadowColor = 'rgba(0, 0, 0, 0.55)';
  const lineOutlineColor = 'rgba(0, 0, 0, 0.88)';
  const lineInnerColor = 'rgba(255, 255, 255, 0.96)';

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (projected.end) {
    ctx.setLineDash([]);
    ctx.strokeStyle = lineOutlineColor;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(projected.start.x, projected.start.y);
    ctx.lineTo(projected.end.x, projected.end.y);
    ctx.stroke();

    ctx.strokeStyle = lineInnerColor;
    ctx.lineWidth = 4.25;
    ctx.beginPath();
    ctx.moveTo(projected.start.x, projected.start.y);
    ctx.lineTo(projected.end.x, projected.end.y);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 2.35;
    ctx.beginPath();
    ctx.moveTo(projected.start.x, projected.start.y);
    ctx.lineTo(projected.end.x, projected.end.y);
    ctx.stroke();

    const metrics = getDistanceMetrics(distanceMeasureState.startPoint, distanceMeasureState.hoverPoint);
    if (metrics) {
      const x0 = projected.start.x;
      const y0 = projected.start.y;
      const x1 = projected.end.x;
      const y1 = projected.end.y;
      const cornerX = x1;
      const cornerY = y0;

      const canvasW = canvas.width / dpr;
      const canvasH = canvas.height / dpr;
      const LABEL_MARGIN = 4;
      const clampToBounds = (cx, cy, w, h) => ({
        x: Math.max(w / 2 + LABEL_MARGIN, Math.min(canvasW - w / 2 - LABEL_MARGIN, cx)),
        y: Math.max(h / 2 + LABEL_MARGIN, Math.min(canvasH - h / 2 - LABEL_MARGIN, cy)),
      });
      const rectsOverlap = (ax, ay, aw, ah, bx, by, bw, bh, gap = 4) =>
        Math.abs(ax - bx) < (aw + bw) / 2 + gap && Math.abs(ay - by) < (ah + bh) / 2 + gap;

      // Returns bounding box { cx, cy, w, h } for later overlap checking.
      const drawGuideLabel = (text, rawX, rawY) => {
        const padX = 5;
        const padY = 2;
        ctx.font = '600 10px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const textWidth = ctx.measureText(text).width;
        const w = textWidth + padX * 2;
        const h = 12 + padY * 2;
        const { x: cx, y: cy } = clampToBounds(rawX, rawY, w, h);
        const boxLeft = cx - w / 2;
        const boxTop = cy - h / 2;
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
        ctx.fillRect(boxLeft, boxTop, w, h);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
        ctx.lineWidth = 1;
        ctx.strokeRect(boxLeft + 0.5, boxTop + 0.5, w - 1, h - 1);
        ctx.fillStyle = strokeColor;
        ctx.fillText(text, cx, cy);
        return { cx, cy, w, h };
      };

      const drawGuideSegment = (fromX, fromY, toX, toY) => {
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = lineOutlineColor;
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(fromX, fromY);
        ctx.lineTo(toX, toY);
        ctx.stroke();

        ctx.strokeStyle = lineInnerColor;
        ctx.lineWidth = 2.1;
        ctx.beginPath();
        ctx.moveTo(fromX, fromY);
        ctx.lineTo(toX, toY);
        ctx.stroke();

        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(fromX, fromY);
        ctx.lineTo(toX, toY);
        ctx.stroke();
      };

      ctx.globalAlpha = 0.85;
      const widthLabelOffsetY = y1 >= y0 ? -12 : 12;
      const heightLabelOffsetX = x1 >= x0 ? 12 : -12;
      let wBox = null;
      let hBox = null;
      if (metrics.width > 1) {
        drawGuideSegment(x0, y0, cornerX, cornerY);
        wBox = drawGuideLabel(`W: ${metrics.width}px`, (x0 + cornerX) / 2, y0 + widthLabelOffsetY);
      }
      if (metrics.height > 1) {
        drawGuideSegment(cornerX, cornerY, x1, y1);
        hBox = drawGuideLabel(`H: ${metrics.height}px`, x1 + heightLabelOffsetX, (cornerY + y1) / 2);
      }
      ctx.globalAlpha = 1;

      const labelText = `${metrics.euclidean.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} px | area ${metrics.area.toLocaleString()}`;
      const dxLine = projected.end.x - projected.start.x;
      const dyLine = projected.end.y - projected.start.y;
      const lineLen = Math.hypot(dxLine, dyLine);
      const nx = lineLen > 0 ? -dyLine / lineLen : 0;
      const ny = lineLen > 0 ? dxLine / lineLen : -1;
      const midX = (projected.start.x + projected.end.x) / 2;
      const midY = (projected.start.y + projected.end.y) / 2;

      const hypPadX = 6;
      const hypPadY = 3;
      ctx.font = '600 11px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const hypTextWidth = ctx.measureText(labelText).width;
      const hypW = hypTextWidth + hypPadX * 2;
      const hypH = 14 + hypPadY * 2;

      // Try perpendicular offsets on both sides until a non-overlapping position is found.
      let hypCX = midX;
      let hypCY = midY;
      let placed = false;
      const tryOffsets = [18, 28, 40, 56];
      const trySides = [1, -1];
      outer: for (const dist of tryOffsets) {
        for (const side of trySides) {
          const { x: cx, y: cy } = clampToBounds(midX + nx * dist * side, midY + ny * dist * side, hypW, hypH);
          const clearW = !wBox || !rectsOverlap(cx, cy, hypW, hypH, wBox.cx, wBox.cy, wBox.w, wBox.h);
          const clearH = !hBox || !rectsOverlap(cx, cy, hypW, hypH, hBox.cx, hBox.cy, hBox.w, hBox.h);
          if (clearW && clearH) {
            hypCX = cx;
            hypCY = cy;
            placed = true;
            break outer;
          }
        }
      }
      if (!placed) {
        const { x: cx, y: cy } = clampToBounds(midX + nx * 18, midY + ny * 18, hypW, hypH);
        hypCX = cx;
        hypCY = cy;
      }

      ctx.setLineDash([]);
      const hypBoxLeft = hypCX - hypW / 2;
      const hypBoxTop = hypCY - hypH / 2;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
      ctx.fillRect(hypBoxLeft, hypBoxTop, hypW, hypH);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 1;
      ctx.strokeRect(hypBoxLeft + 0.5, hypBoxTop + 0.5, hypW - 1, hypH - 1);
      ctx.fillStyle = strokeColor;
      ctx.fillText(labelText, hypCX, hypCY);
    }
  }

  const drawMarker = (x, y) => {
    ctx.beginPath();
    ctx.fillStyle = lineOutlineColor;
    ctx.arc(x, y, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.fillStyle = lineInnerColor;
    ctx.arc(x, y, 4.05, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.fillStyle = strokeColor;
    ctx.arc(x, y, 2.7, 0, Math.PI * 2);
    ctx.fill();
  };

  drawMarker(projected.start.x, projected.start.y);
  if (projected.end) {
    drawMarker(projected.end.x, projected.end.y);
  }
}

function mapEventToWorldPoint(event) {
  const lat = Number(event?.lngLat?.lat);
  const lng = Number(event?.lngLat?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const [coordsTile, coordsPixel] = coordsGeoCoordsToTileCoords(lat, lng, true);
  const point = tilePixelCoordsToWorldPoint([coordsTile[0], coordsTile[1], coordsPixel[0], coordsPixel[1]]);
  return point;
}

function updateDistanceOutputForPoint(point, announce = false) {
  const metrics = getDistanceMetrics(distanceMeasureState.startPoint, point);
  const message = formatDistanceMetrics(metrics);
  setDistanceToolOutput(message);
  if (announce) {
    overlayMain.handleDisplayStatus(message);
  }
}

function handleDistanceMapMouseMove(event) {
  if (!distanceMeasureState.active || !distanceMeasureState.startPoint) return;
  const point = mapEventToWorldPoint(event);
  if (!point) return;
  distanceMeasureState.hoverPoint = point;
  updateDistanceOutputForPoint(point, false);
  drawDistanceLineOverlay();
}

function handleDistanceMapMouseLeave() {
  if (!distanceMeasureState.active) return;
  distanceMeasureState.hoverPoint = null;
  if (distanceMeasureState.startPoint) {
    const startText = formatTilePixelCoords(distanceMeasureState.startPoint.coords);
    setDistanceToolOutput(t('distance.output.start', { coords: startText }));
  }
  drawDistanceLineOverlay();
}

function handleDistanceMapViewChanged() {
  if (!distanceMeasureState.active) return;
  drawDistanceLineOverlay();
}

function handleDistanceMapContextMenu(event) {
  if (!distanceMeasureState.active) return;
  event?.originalEvent?.preventDefault?.();
  event?.originalEvent?.stopPropagation?.();
  setDistanceToolActive(false, overlayMain);
}

function bindDistanceMapEvents() {
  const map = distanceMeasureState.map;
  if (!map || distanceMeasureState.mapEventsBound || typeof map['on'] !== 'function') return;
  map['on']('mousemove', handleDistanceMapMouseMove);
  map['on']('contextmenu', handleDistanceMapContextMenu);
  ['move', 'zoom', 'resize', 'moveend', 'zoomend', 'rotate', 'pitch'].forEach((eventName) => {
    map['on'](eventName, handleDistanceMapViewChanged);
  });
  const mapContainer =
    map['getCanvasContainer']?.() ||
    map['getContainer']?.() ||
    document.querySelector('#map');
  if (mapContainer) {
    distanceMeasureState.mapContainer = mapContainer;
    mapContainer.addEventListener('mouseleave', handleDistanceMapMouseLeave);
  }
  distanceMeasureState.mapEventsBound = true;
}

function unbindDistanceMapEvents() {
  const map = distanceMeasureState.map;
  if (!map || !distanceMeasureState.mapEventsBound || typeof map['off'] !== 'function') return;
  map['off']('mousemove', handleDistanceMapMouseMove);
  map['off']('contextmenu', handleDistanceMapContextMenu);
  ['move', 'zoom', 'resize', 'moveend', 'zoomend', 'rotate', 'pitch'].forEach((eventName) => {
    map['off'](eventName, handleDistanceMapViewChanged);
  });
  if (distanceMeasureState.mapContainer) {
    distanceMeasureState.mapContainer.removeEventListener('mouseleave', handleDistanceMapMouseLeave);
  }
  distanceMeasureState.mapEventsBound = false;
}

function ensureDistanceMapAttached() {
  if (!distanceMeasureState.map || typeof distanceMeasureState.map['project'] !== 'function') {
    const map = resolveDistanceMapInstance();
    if (!map) return false;
    distanceMeasureState.map = map;
  }
  if (distanceMeasureState.mapReadyPollId) {
    clearInterval(distanceMeasureState.mapReadyPollId);
    distanceMeasureState.mapReadyPollId = null;
  }
  if (distanceMeasureState.active) {
    bindDistanceMapEvents();
    ensureDistanceLineCanvas();
  }
  return true;
}

function startDistanceMapPolling() {
  if (distanceMeasureState.mapReadyPollId) return;
  distanceMeasureState.mapReadyPollId = setInterval(() => {
    if (ensureDistanceMapAttached()) {
      clearInterval(distanceMeasureState.mapReadyPollId);
      distanceMeasureState.mapReadyPollId = null;
      drawDistanceLineOverlay();
    }
  }, 2000);
}

function setDistanceToolActive(active, overlayInstance) {
  distanceMeasureState.active = Boolean(active);
  distanceMeasureState.startPoint = null;
  distanceMeasureState.hoverPoint = null;
  if (distanceMeasureState.active) {
    setDistanceToolOutput(t('distance.output.clickStart'));
    overlayInstance?.handleDisplayStatus('Distance tool enabled. Click one pixel to set start, then move the cursor to measure in real time.');
    doAfterMapFound(() => {
      if (distanceMeasureState.active && ensureDistanceMapAttached()) {
        drawDistanceLineOverlay();
      }
    });
    if (!ensureDistanceMapAttached()) {
      startDistanceMapPolling();
    } else {
      drawDistanceLineOverlay();
    }
  } else {
    unbindDistanceMapEvents();
    removeDistanceLineCanvas();
    if (distanceMeasureState.mapReadyPollId) {
      clearInterval(distanceMeasureState.mapReadyPollId);
      distanceMeasureState.mapReadyPollId = null;
    }
    setDistanceToolOutput('');
    overlayInstance?.handleDisplayStatus('Distance tool disabled.');
  }
  syncDistanceToolUi();
}

function handleDistanceToolCoordsUpdate(rawCoords) {
  if (!distanceMeasureState.active) return;
  const point = tilePixelCoordsToWorldPoint(rawCoords);
  if (!point) return;
  distanceMeasureState.hoverPoint = point;

  if (!distanceMeasureState.startPoint) {
    distanceMeasureState.startPoint = point;
    const startText = formatTilePixelCoords(point.coords);
    setDistanceToolOutput(t('distance.output.start', { coords: startText }));
    overlayMain.handleDisplayStatus(`Distance start point set at (${startText}).`);
    drawDistanceLineOverlay();
    syncDistanceToolUi();
    return;
  }

  updateDistanceOutputForPoint(point, true);
  drawDistanceLineOverlay();
  syncDistanceToolUi();
}

const persistCoords = () => {
  try {
    const [[tx, ty], [px, py]] = getOverlayCoords();
    const data = { tx, ty, px, py };
    GM.setValue('bmCoords', JSON.stringify(data));
  } catch (_) {}
};

const teleportCoords = () => {
  try {
    const [[tx, ty], [px, py]] = getOverlayCoords();
    teleportToTileCoords([tx, ty], [px, py]);
  } catch (_) {}
};

const setFirstTextNode = (element, text) => {
  if (!element) return;
  let textNode = Array.from(element.childNodes).find((node) => node.nodeType === Node.TEXT_NODE);
  if (!textNode) {
    textNode = document.createTextNode('');
    element.insertBefore(textNode, element.firstChild);
  }
  textNode.textContent = text;
};

const setSummaryText = (detailsId, text) => {
  const summary = document.querySelector(`#${detailsId} > summary`);
  if (!summary) return;
  setFirstTextNode(summary, text);
};

const setCheckboxLabelText = (inputId, text) => {
  const input = document.getElementById(inputId);
  const label = input?.parentElement;
  if (!(label instanceof HTMLLabelElement)) return;
  let textNode = Array.from(label.childNodes).find((node) => node.nodeType === Node.TEXT_NODE);
  if (!textNode) {
    textNode = document.createTextNode('');
    label.insertBefore(textNode, input.nextSibling);
  }
  textNode.textContent = text;
};

const replaceSelectOptions = (select, entries, selectedValue = null) => {
  if (!(select instanceof HTMLSelectElement)) return;
  const nextValue = selectedValue ?? select.value;
  select.textContent = '';
  entries.forEach(([value, label]) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    if (String(value) === String(nextValue)) {
      option.selected = true;
    }
    select.appendChild(option);
  });
  if (nextValue !== null && nextValue !== undefined) {
    select.value = String(nextValue);
  }
};

const getNextPixelPluralSuffix = (count) => {
  const numeric = Math.abs(Number(count));
  if (currentLayoutLanguage !== 'ru') {
    return Number.isFinite(numeric) && numeric === 1 ? '' : t('user.morePixelPlural');
  }
  if (!Number.isFinite(numeric)) {
    return 'ей';
  }
  const mod100 = numeric % 100;
  const mod10 = numeric % 10;
  if (mod100 >= 11 && mod100 <= 14) {
    return 'ей';
  }
  if (mod10 === 1) {
    return 'ь';
  }
  if (mod10 >= 2 && mod10 <= 4) {
    return 'я';
  }
  return 'ей';
};

const syncNextLevelRowLanguage = () => {
  const row = document.getElementById('bm-user-nextlevel-row');
  if (!row) return;
  const nodes = Array.from(row.childNodes);
  const morePixelNode = nodes.find((node, index) =>
    node.nodeType === Node.TEXT_NODE
    && nodes[index - 1] instanceof HTMLElement
    && nodes[index - 1].id === 'bm-user-nextpixel'
  );
  const toLevelNode = nodes.find((node, index) =>
    node.nodeType === Node.TEXT_NODE
    && nodes[index - 1] instanceof HTMLElement
    && nodes[index - 1].id === 'bm-user-nextpixel-plural'
  );
  if (morePixelNode) {
    morePixelNode.textContent = t('user.morePixel');
  }
  if (toLevelNode) {
    toLevelNode.textContent = t('user.toLevel');
  }
  const nextPixel = document.getElementById('bm-user-nextpixel');
  const plural = document.getElementById('bm-user-nextpixel-plural');
  if (!plural) return;
  const numeric = Number(String(nextPixel?.textContent || '').replace(/[^\d.-]/g, ''));
  plural.textContent = getNextPixelPluralSuffix(numeric);
};

const syncStatusBoxLanguage = () => setStatusLanguage(t, version);

const syncChatStaticLanguage = () => {
  const banTypeSelect = document.getElementById('bm-chat-ban-type');
  replaceSelectOptions(
    banTypeSelect,
    [
      ['ip', getChatBanTypeLabel(currentLayoutLanguage, 'ip')],
      ['device', getChatBanTypeLabel(currentLayoutLanguage, 'device')],
    ],
    banTypeSelect?.value || 'ip'
  );
  const banTarget = document.getElementById('bm-chat-ban-target');
  if (banTarget) banTarget.placeholder = t('chat.banTargetPlaceholder');
  const banReason = document.getElementById('bm-chat-ban-reason');
  if (banReason) banReason.placeholder = t('chat.banReasonPlaceholder');
  const banBtn = document.getElementById('bm-chat-ban-btn');
  if (banBtn) banBtn.textContent = t('chat.ban');
  const bansBtn = document.getElementById('bm-chat-bans-btn');
  if (bansBtn) bansBtn.textContent = t('chat.bans');
  const replyLabel = document.getElementById('bm-chat-reply-label');
  if (replyLabel) {
    const current = String(replyLabel.textContent || '').trim();
    const match = current.match(/^(?:Replying to|Ответ на)\s+(.*)$/);
    replyLabel.textContent = match ? `${t('chat.replyingTo')} ${match[1]}` : t('chat.replyingTo');
  }
  const userInput = document.getElementById('bm-chat-user');
  if (userInput) userInput.placeholder = t('chat.userPlaceholder');
  const textInput = document.getElementById('bm-chat-text');
  if (textInput && !/^Banned \(/.test(textInput.placeholder || '')) {
    textInput.placeholder = t('chat.messagePlaceholder');
  }
  const modCodeInput = document.getElementById('bm-chat-modcode');
  if (modCodeInput) modCodeInput.placeholder = t('chat.codePlaceholder');
  const statusLight = document.querySelector('.bm-chat-status-light');
  if (statusLight) statusLight.title = t('chat.statusLightTitle');
  const floatButton = document.querySelector('.bm-chat-float-toggle');
  if (floatButton instanceof HTMLButtonElement) {
    const isDock = floatButton.hasAttribute('data-rm-dock');
    floatButton.title = isDock ? t('chat.dockTitle') : t('chat.floatTitle');
    floatButton.setAttribute('aria-label', isDock ? t('chat.dockAria') : t('chat.floatAria'));
  }
};

const syncTemplatePositionJoystickLanguage = () => {
  const panel = document.getElementById('bm-template-position-joystick');
  if (!panel) return;
  const hint = panel.querySelector('.bm-template-position-joystick-hint');
  if (hint) hint.textContent = t('position.panel.hint');
  const dpadHint = panel.querySelector('[data-role="position-dpad-hint"]');
  if (dpadHint) dpadHint.textContent = t('joystick.hint');
  [['up', 'moveUp'], ['left', 'moveLeft'], ['right', 'moveRight'], ['down', 'moveDown']].forEach(([direction, key]) => {
    const button = panel.querySelector(`[data-role="position-dpad-${direction}"]`);
    if (button) button.title = t(`joystick.${key}`);
  });
  ['tx', 'ty', 'px', 'py'].forEach((role) => {
    const input = panel.querySelector(`[data-role="position-coord-${role}"]`);
    if (!input) return;
    const label = t(`coords.placeholder.${role}`);
    input.placeholder = label;
    input.title = label;
  });
  const applyBtn = panel.querySelector('[data-role="position-apply-btn"]');
  if (applyBtn) {
    applyBtn.textContent = t('position.panel.apply');
    applyBtn.title = t('position.panel.applyTitle');
  }
  const cancelBtn = panel.querySelector('[data-role="position-cancel-btn"]');
  if (cancelBtn) {
    cancelBtn.textContent = t('position.panel.cancel');
    cancelBtn.title = t('position.panel.cancelTitle');
  }
  const dropCard = document.querySelector('#bm-template-drop-overlay [data-role="drop-card"]');
  if (dropCard) dropCard.textContent = t('drop.hint');
  const archiveBtn = panel.querySelector('[data-role="archive-edit-btn"]');
  if (archiveBtn) {
    archiveBtn.textContent = t('joystick.archiveDate');
    archiveBtn.title = t('joystick.archiveDateTitle');
  }
  const downloadBtn = panel.querySelector('[data-role="template-download-btn"]');
  if (downloadBtn) {
    downloadBtn.textContent = t('joystick.download');
    downloadBtn.title = t('joystick.downloadTitle');
  }
};

const syncOverlayBrandLanguage = () => {
  const title = document.getElementById('bm-overlay-title');
  if (title) setFirstTextNode(title, t('brand.name'));
  const logo = document.getElementById('bm-overlay-logo');
  if (!logo) return;
  const overlay = document.getElementById('bm-overlay');
  if (!overlay) {
    logo.alt = t('brand.iconAlt');
    return;
  }
  logo.alt = overlay.classList.contains('bm-overlay-minimized') ? t('brand.iconAltMin') : t('brand.iconAltMax');
};

const applyLayoutLanguage = (value = null) => {
  currentLayoutLanguage = normalizeLayoutLanguage(value ?? templateManager.getLayoutLanguage?.());
  const overlayElement = document.getElementById('bm-overlay');
  if (overlayElement) {
    overlayElement.classList.toggle('bm-layout-language-ru', currentLayoutLanguage === 'ru');
  }
  syncOverlayBrandLanguage();
  ext.onLanguageChanged({ language: currentLayoutLanguage, host: hostContext });

  setSummaryText('bm-checkbox-container', t('settings.section'));
  const languageLabel = document.getElementById('bm-layout-language-label');
  if (languageLabel) languageLabel.textContent = t('settings.language.label');
  const languageSelect = document.getElementById('bm-layout-language');
  replaceSelectOptions(languageSelect, Object.entries(layoutLanguageOptions), currentLayoutLanguage);
  const templateStreamsLabel = document.getElementById('bm-template-sync-streams-label');
  if (templateStreamsLabel) templateStreamsLabel.textContent = t('settings.templateStreams.label');
  const templateStreamsInput = document.getElementById('bm-template-sync-streams');
  if (templateStreamsInput) templateStreamsInput.placeholder = t('settings.templateStreams.placeholder');
  const openStreamsButton = document.getElementById('rm-open-streams');
  if (openStreamsButton) openStreamsButton.textContent = t('settings.streams.open');
  const layoutThemeLabel = document.getElementById('bm-layout-theme-label');
  if (layoutThemeLabel) layoutThemeLabel.textContent = t('settings.layoutTheme.label');
  replaceSelectOptions(
    document.getElementById('bm-layout-theme'),
    Object.keys(layoutThemeOptions).map((valueKey) => [valueKey, getLayoutThemeLabel(valueKey)]),
    normalizeLayoutTheme(templateManager.getLayoutTheme())
  );
  syncThemePicker(document.getElementById('bm-layout-theme'));
  refreshFontPicker();
  setCheckboxLabelText('bm-theme-override-enabled', t('settings.themeOverride.label'));
  setCheckboxLabelText('bm-show-zoom-buttons', t('settings.showIntegerZoomButtons'));
  const defaceDisplayLabel = document.getElementById('bm-deface-display-label');
  if (defaceDisplayLabel) defaceDisplayLabel.textContent = t('settings.defaceDisplay.label');
  const defaceDisplaySelect = document.getElementById('bm-deface-display');
  replaceSelectOptions(
    defaceDisplaySelect,
    ['off', 'color', 'crossed'].map((value) => [value, t(`settings.defaceDisplay.${value}`)]),
    templateManager.getDefaceDisplayMode()
  );
  setCheckboxLabelText('bm-enable-keybinds', t('settings.enableKeybinds'));
  setCheckboxLabelText('bm-enable-next-template-pixel-shortcut', t('settings.enableNextTemplatePixelShortcut'));
  setCheckboxLabelText('bm-chat-enabled', t('settings.enableChat'));
  setCheckboxLabelText('bm-map-comments-enabled', t('settings.enableMapComments'));
  setCheckboxLabelText('bm-progress-bar-enabled', t('settings.showProgressBar'));
  setCheckboxLabelText('rm-wide-palette-enabled', t('settings.widePalette'));
  setCheckboxLabelText('bm-safe-mode-enabled', t('settings.safeMode'));
  setCheckboxLabelText('bm-archive-background-enabled', t('settings.archiveBackground'));
  setCheckboxLabelText('bm-hide-alliance-hq', t('settings.hideAllianceHq'));
  for (const [row, key] of [['pixel-effects', 'pixelEffects']]) {
    const label = document.getElementById(`rm-${row}-label`);
    if (label) label.textContent = t(`settings.${key}.label`);
    const button = document.getElementById(`rm-${row}-open`);
    if (!button) continue;
    button.textContent = t(`settings.${key}.open`);
    button.title = t(`settings.${key}.title`);
  }
  setCheckboxLabelText('bm-hide-user-droplets', t('settings.hideDroplets'));
  setCheckboxLabelText('bm-hide-user-nextlevel', t('settings.hideNextLevel'));
  setCheckboxLabelText('bm-status-hidden', t('settings.hideStatusDisplay'));
  const templateDisplayLabel = document.getElementById('bm-template-display-label');
  if (templateDisplayLabel) templateDisplayLabel.textContent = t('settings.templateDisplay.label');
  replaceSelectOptions(
    document.getElementById('bm-template-display'),
    Object.keys(templateDisplayOptions).map((valueKey) => [valueKey, getTemplateDisplayLabel(valueKey)]),
    normalizeTemplateDisplay(templateManager.getTemplateDisplayMode())
  );
  setCheckboxLabelText('bm-template-list-remaining', t('settings.showRemainingCount'));
  setCheckboxLabelText('bm-ruspixel-flag-enabled', t('settings.ruspixelFlag'));
  setCheckboxLabelText('bm-historical-flags-enabled', t('settings.historicalFlags'));
  setCheckboxLabelText('bm-soviet-flags-enabled', t('settings.sovietFlags'));
  setCheckboxLabelText('bm-austria-hungary-flag-enabled', t('settings.austriaHungaryFlag'));
  setCheckboxLabelText('bm-keep-deleted-remote', t('settings.keepDeletedRemote'));
  setCheckboxLabelText('bm-auto-sync-templates', t('settings.autoUpdateTemplates'));
  setCheckboxLabelText('bm-only-current-color-enabled', t('settings.showCurrentColorOnly'));
  setCheckboxLabelText('bm-checkbox-colors-unlocked', t('settings.hideLockedColors'));
  setCheckboxLabelText('bm-checkbox-colors-completed', t('settings.hideCompletedColors'));
  setCheckboxLabelText('bm-show-error-map', t('settings.showErrorMap'));
  setCheckboxLabelText('bm-mark-wrong-pending', t('settings.markWrongPending'));
  setCheckboxLabelText('bm-show-only-enabled-colors-on-error-map', t('settings.onlyEnabledColorsOnErrorMap'));
  setCheckboxLabelText('bm-background-mode-enabled', t('settings.backgroundMode'));
  setCheckboxLabelText('bm-memory-saving-enabled', t('settings.memorySaving'));
  setCheckboxLabelText('bm-offscreen-culling-enabled', t('settings.offscreenCulling'));
  setCheckboxLabelText('bm-gpu-overlay-enabled', t('settings.gpuOverlay'));
  if (overlayResizeGrip) overlayResizeGrip.title = t('overlay.resizeTitle');
  setCheckboxLabelText('bm-debug-logs-enabled', t('settings.debugLogs'));
  arrangeSettings(t);

  setSummaryText('bm-contain-colorfilter', t('section.colors'));
  const colorSortLabel = document.getElementById('bm-color-sort-label');
  if (colorSortLabel) setFirstTextNode(colorSortLabel, t('colors.sortBy'));
  replaceSelectOptions(
    document.getElementById('bm-color-sort'),
    Object.keys(sortByOptions).flatMap((key) => ([
      [`${key}-asc`, getColorSortLabel(currentLayoutLanguage, key, 'asc')],
      [`${key}-desc`, getColorSortLabel(currentLayoutLanguage, key, 'desc')],
    ])),
    templateManager.getSortBy()
  );
  const enableAllColorsButton = document.getElementById('bm-button-colors-enable-all');
  if (enableAllColorsButton) enableAllColorsButton.textContent = t('colors.enableAll');
  const disableAllColorsButton = document.getElementById('bm-button-colors-disable-all');
  if (disableAllColorsButton) disableAllColorsButton.textContent = t('colors.disableAll');
  const disablePaidColorsButton = document.getElementById('bm-button-colors-disable-paid');
  if (disablePaidColorsButton) disablePaidColorsButton.textContent = t('colors.disablePaid');
  const onlyPaidColorsButton = document.getElementById('bm-button-colors-only-paid');
  if (onlyPaidColorsButton) onlyPaidColorsButton.textContent = t('colors.onlyPaid');
  const onlyUnlockedPaidColorsButton = document.getElementById('bm-button-colors-only-unlocked-paid');
  if (onlyUnlockedPaidColorsButton) onlyUnlockedPaidColorsButton.textContent = t('colors.onlyUnlockedPaid');

  setSummaryText('bm-contain-templatefilter', t('section.templates'));
  replaceSelectOptions(
    document.getElementById('bm-template-create-mode'),
    [
      ['', getTemplateCreateModeLabel(currentLayoutLanguage, '')],
      [TEMPLATE_CREATE_MODE_IMAGE, getTemplateCreateModeLabel(currentLayoutLanguage, TEMPLATE_CREATE_MODE_IMAGE)],
      [TEMPLATE_CREATE_MODE_REMOTE_NAME, getTemplateCreateModeLabel(currentLayoutLanguage, TEMPLATE_CREATE_MODE_REMOTE_NAME)],
      [TEMPLATE_CREATE_MODE_TEXT, getTemplateCreateModeLabel(currentLayoutLanguage, TEMPLATE_CREATE_MODE_TEXT)],
      [TEMPLATE_CREATE_MODE_RUSSIAN_FLAG, getTemplateCreateModeLabel(currentLayoutLanguage, TEMPLATE_CREATE_MODE_RUSSIAN_FLAG)],
      [TEMPLATE_CREATE_MODE_TIME_ARCHIVE, getTemplateCreateModeLabel(currentLayoutLanguage, TEMPLATE_CREATE_MODE_TIME_ARCHIVE)],
    ],
    ''
  );
  const syncTemplatesButton = document.getElementById('bm-button-sync-templates');
  if (syncTemplatesButton) syncTemplatesButton.title = t('templates.syncTitle');

  setSummaryText('bm-contain-chat', t('section.chat'));
  syncChatStaticLanguage();

  const usernameRow = document.getElementById('bm-user-name-row');
  if (usernameRow) setFirstTextNode(usernameRow, t('user.username'));
  const chargesRow = document.getElementById('bm-user-charges');
  if (chargesRow) setFirstTextNode(chargesRow, t('user.fullChargesIn'));
  const suspendRow = document.getElementById('bm-user-suspend');
  if (suspendRow) setFirstTextNode(suspendRow, t('user.suspensionExpiresIn'));
  const suspendReasonRow = document.getElementById('bm-user-suspend-reason');
  if (suspendReasonRow) setFirstTextNode(suspendReasonRow, t('user.reason'));
  const dropletsRow = document.getElementById('bm-user-droplets-row');
  if (dropletsRow) setFirstTextNode(dropletsRow, t('user.droplets'));
  syncNextLevelRowLanguage();
  const txInput = document.getElementById('bm-input-tx');
  if (txInput) txInput.placeholder = t('coords.placeholder.tx');
  const tyInput = document.getElementById('bm-input-ty');
  if (tyInput) tyInput.placeholder = t('coords.placeholder.ty');
  const pxInput = document.getElementById('bm-input-px');
  if (pxInput) pxInput.placeholder = t('coords.placeholder.px');
  const pyInput = document.getElementById('bm-input-py');
  if (pyInput) pyInput.placeholder = t('coords.placeholder.py');
  const teleportButton = document.getElementById('bm-button-teleport');
  if (teleportButton) teleportButton.title = t('coords.teleportTitle');

  syncStatusBoxLanguage();
  const convertButton = document.getElementById('bm-button-convert');
  if (convertButton) convertButton.title = t('action.colorConverter');
  const websiteButton = document.getElementById('bm-button-website');
  if (websiteButton) websiteButton.title = t('action.website');
  const footerText = document.getElementById('bm-footer-text');
  if (footerText) {
    footerText.textContent = t('footer.forkedBy');
    footerText.title = t('footer.title');
  }
  syncTemplatePositionJoystickLanguage();
  if (distanceMeasureState.active) {
    if (distanceMeasureState.hoverPoint && distanceMeasureState.startPoint) {
      updateDistanceOutputForPoint(distanceMeasureState.hoverPoint, false);
    } else if (distanceMeasureState.startPoint) {
      setDistanceToolOutput(t('distance.output.start', {
        coords: formatTilePixelCoords(distanceMeasureState.startPoint.coords),
      }));
    } else {
      setDistanceToolOutput(t('distance.output.clickStart'));
    }
  }
  syncDistanceToolUi();
  try { window.buildColorFilterList?.(); } catch (_) {}
  try { window.buildTemplateFilterList?.(); } catch (_) {}
};
window.getBlueMarbleNextPixelPlural = (count) => getNextPixelPluralSuffix(count);

// Not a `bm-` name: the CSS mangler would rewrite it and add it to the class map.
const OVERLAY_SET_MINIMIZED_EVENT = 'rm-overlay-set-minimized';

/** Minimizes (true) or restores (false) the main panel, as its logo click does.
 * @param {boolean} minimized
 * @returns {boolean} whether it was minimized before
 */
function setOverlayMinimized(minimized) {
  const was = Boolean(document.querySelector('#bm-overlay')?.classList.contains('bm-overlay-minimized'));
  if (was !== Boolean(minimized)) {
    document.dispatchEvent(new CustomEvent(OVERLAY_SET_MINIMIZED_EVENT, { detail: { minimized: Boolean(minimized) } }));
  }
  return was;
}

/** Deploys the overlay to the page with minimize/maximize functionality.
 * Creates a responsive overlay UI that can toggle between full-featured and minimized states.
 * 
 * Parent/child relationships in the DOM structure below are indicated by indentation.
 * @since 0.58.3
 * Changed to async since 0.85.17
 */
async function buildOverlayMain() {
  let isMinimized = false; // Overlay state tracker (false = maximized, true = minimized)
  let runTemplateCreationFlowRef = null; // Set while building the create-template control; used by drag & drop
  // Load last saved coordinates (if any)
  let savedCoords = {};
  const savedCoordsValue = await GM.getValue('bmCoords', '{}');
  try {
    savedCoords = JSON.parse(savedCoordsValue) || {};
  } catch {
    savedCoords = {};
  }
  
  overlayMain.addDiv({'id': 'bm-overlay', 'style': 'top: 10px; right: 75px;'})
    .addDiv({'id': 'bm-contain-header'})
      .addDiv({'id': 'bm-bar-drag'}).buildElement()
      .addImg({'id': 'bm-overlay-logo', 'alt': t('brand.iconAlt'), 'src': 'https://raw.githubusercontent.com/korobkakonfet/rusmarble/custom-improve/dist/assets/logo_rusmarble.png', 'style': 'cursor: pointer;'},
        (instance, img) => {
          /** Click event handler for overlay minimize/maximize functionality.
           * 
           * Toggles between two distinct UI states:
           * 1. MINIMIZED STATE (60Ã—76px):
           *    - Shows only the Rus Marble icon and drag bar
           *    - Hides all input fields, buttons, and status information
           *    - Applies fixed dimensions for consistent appearance
           *    - Repositions icon with 3px right offset for visual centering
           * 
           * 2. MAXIMIZED STATE (responsive):
           *    - Restores full functionality with all UI elements
           *    - Removes fixed dimensions to allow responsive behavior
           *    - Resets icon positioning to default alignment
           *    - Shows success message when returning to maximized state
           * 
           * @param {Event} event - The click event object (implicit)
           */
          const toggleMinimized = () => {
            isMinimized = !isMinimized; // Toggle the current state

            const overlay = document.querySelector('#bm-overlay');
            overlay?.classList.toggle('bm-overlay-minimized', isMinimized);
            document.dispatchEvent(new CustomEvent('bm-overlay-minimized-changed', { detail: { minimized: isMinimized } }));
            const header = document.querySelector('#bm-contain-header');
            const dragBar = document.querySelector('#bm-bar-drag');
            const coordsContainer = document.querySelector('#bm-contain-coords');
            const coordsButton = document.querySelector('#bm-button-coords');
            const createButton = document.querySelector('#bm-button-create');
            const enableButton = document.querySelector('#bm-button-enable');
            const disableButton = document.querySelector('#bm-button-disable');
            const coordInputs = document.querySelectorAll('#bm-contain-coords input');
            const statusTextbox = document.getElementById(instance.outputStatusId); // Status box: tasks and messages
            
            // Pre-restore original dimensions when switching to maximized state
            // This ensures smooth transition and prevents layout issues
            if (!isMinimized) {
              overlay.style.width = "auto";
              overlay.style.maxWidth = "300px";
              overlay.style.minWidth = "200px";
              overlay.style.padding = "10px";
            }
            
            // Define elements that should be hidden/shown during state transitions
            // Each element is documented with its purpose for maintainability
            const elementsToToggle = [
              '#bm-overlay h1',                    // Main title "Rus Marble"
              '#bm-contain-userinfo',              // User information section (username, droplets, level)
              '#bm-overlay hr',                    // Visual separator lines
              '#bm-contain-actions > *:not(#bm-contain-coords)', // Main controls section excluding coordinates
              '#bm-contain-buttons-action',        // Action buttons container
            ];
            
            // Apply visibility changes to all toggleable elements
            elementsToToggle.forEach(selector => {
              const elements = document.querySelectorAll(selector);
              elements.forEach(element => {
                element.style.display = isMinimized ? 'none' : '';
              });
            });
            // Handle coordinate container and button visibility based on state
            if (isMinimized) {
              // ==================== MINIMIZED STATE CONFIGURATION ====================
              // In minimized state, we hide ALL interactive elements except the icon and drag bar
              // This creates a clean, unobtrusive interface that maintains only essential functionality
              
              // Hide coordinate input container completely
              if (coordsContainer) {
                coordsContainer.style.display = 'none';
              }
              
              // Hide coordinate button (pin icon)
              if (coordsButton) {
                coordsButton.style.display = 'none';
              }
              
              // Hide create template button
              if (createButton) {
                createButton.style.display = 'none';
              }

              // Hide enable templates button
              if (enableButton) {
                enableButton.style.display = 'none';
              }

              // Hide disable templates button
              if (disableButton) {
                disableButton.style.display = 'none';
              }

              // Hide status textarea
              if (!templateManager.isStatusHidden()) {
                statusTextbox.style.display = 'none';
              }

              // Hide all coordinate input fields individually (failsafe)
              coordInputs.forEach(input => {
                input.style.display = 'none';
              });
              
              // Apply fixed dimensions for consistent minimized appearance
              // These dimensions were chosen to accommodate the icon while remaining compact
              overlay.style.width = '60px';    // Fixed width for consistency
              overlay.style.height = '76px';   // Fixed height (60px + 16px for better proportions)
              overlay.style.maxWidth = '60px';  // Prevent expansion
              overlay.style.minWidth = '60px';  // Prevent shrinking
              overlay.style.padding = '8px';    // Comfortable padding around icon
              
              // Apply icon positioning for better visual centering in minimized state
              // The 3px offset compensates for visual weight distribution
              img.style.marginLeft = '3px';
              
              // Configure header layout for minimized state
              header.style.textAlign = 'center';
              header.style.margin = '0';
              header.style.marginBottom = '0';
              
              // Ensure drag bar remains visible and properly spaced
              if (dragBar) {
                dragBar.style.display = '';
                dragBar.style.marginBottom = '0.35em';
              }
            } else {
              // ==================== MAXIMIZED STATE RESTORATION ====================
              // In maximized state, we restore all elements to their default functionality
              // This involves clearing all style overrides applied during minimization
              
              // Restore coordinate container to default state
              if (coordsContainer) {
                coordsContainer.style.display = '';           // Show container
                coordsContainer.style.flexDirection = '';     // Reset flex layout
                coordsContainer.style.justifyContent = '';    // Reset alignment
                coordsContainer.style.alignItems = '';        // Reset alignment
                coordsContainer.style.gap = '';               // Reset spacing
                coordsContainer.style.textAlign = '';         // Reset text alignment
                coordsContainer.style.margin = '';            // Reset margins
              }
              
              // Restore coordinate button visibility
              if (coordsButton) {
                coordsButton.style.display = '';
              }
              
              // Restore create button visibility and reset positioning
              if (createButton) {
                createButton.style.display = '';
                createButton.style.marginTop = '';
              }

              // Restore enable button visibility and reset positioning
              if (enableButton) {
                enableButton.style.display = '';
                enableButton.style.marginTop = '';
              }

              // Restore disable button visibility and reset positioning
              if (disableButton) {
                disableButton.style.display = '';
                disableButton.style.marginTop = '';
              }

              // Restore status textarea
              if (!templateManager.isStatusHidden()) {
                statusTextbox.style.display = '';
              } else {
                statusTextbox.style.display = 'none'; // statusTextbox itself matches #bm-contain-actions > *:not(#bm-contain-coords)
              }
              
              // Restore all coordinate input fields
              coordInputs.forEach(input => {
                input.style.display = '';
              });
              
              // Reset icon positioning to default (remove minimized state offset)
              img.style.marginLeft = '';
              
              // Restore overlay to responsive dimensions
              overlay.style.padding = '10px';
              
              // Reset header styling to defaults
              header.style.textAlign = '';
              header.style.margin = '';
              header.style.marginBottom = '';
              
              // Reset drag bar spacing
              if (dragBar) {
                dragBar.style.marginBottom = '0.65em';
              }
              
              // Remove all fixed dimensions to allow responsive behavior
              // This ensures the overlay can adapt to content changes
              overlay.style.width = '';
              overlay.style.height = '';
            }
            
            // ==================== ACCESSIBILITY AND USER FEEDBACK ====================
            // Update accessibility information for screen readers and tooltips
            
            // Update alt text to reflect current state for screen readers and tooltips
            img.alt = isMinimized ? t('brand.iconAltMin') : t('brand.iconAltMax');
            
            // No status message needed - state change is visually obvious to users
          };
          img.addEventListener('click', toggleMinimized);
          // setOverlayMinimized(): lets a caller minimize or restore the panel without a click.
          document.addEventListener(OVERLAY_SET_MINIMIZED_EVENT, (event) => {
            if (Boolean(event.detail?.minimized) !== isMinimized) toggleMinimized();
          });
        }
      ).buildElement()
      .addHeader(1, {'id': 'bm-overlay-title', 'textContent': t('brand.name')})
        .addSmall({'textContent': ` v${version}`}).buildElement()
      .buildElement()
    .buildElement()

    .addHr().buildElement()

    .addDiv({'id': 'bm-contain-userinfo'})
      .addP({'id': 'bm-user-name-row', 'textContent': t('user.username')})
        .addB({'id': 'bm-user-name'}).buildElement()
      .buildElement()
      .addP({'id': 'bm-user-charges'}, (_, element) => {
        element.setAttribute('aria-live', 'polite');
      })
        .addText(t('user.fullChargesIn'))
        .addSpan({'className': 'bm-charge-countdown', 'textContent': '--:--'}, (_, element) => {
          element.dataset.role = 'countdown';
        }).buildElement()
        .addText(' ')
        .addSpan({'className': 'bm-charge-count', 'textContent': '(0 / 0)'}, (_, element) => {
          element.dataset.role = 'charge-count';
        }).buildElement()
      .buildElement()
      .addDiv({'id': 'bm-charge-gauge'}, (_, element) => {
        element.setAttribute('aria-hidden', 'true'); // The numbers above say the same
      }).buildElement()
      .addP({'id': 'bm-user-suspend', 'style': 'display: none;'}, (_, element) => {
        element.setAttribute('aria-live', 'polite');
      })
        .addText(t('user.suspensionExpiresIn'))
        .addSpan({'className': 'bm-suspend-countdown', 'textContent': '--:--'}, (_, element) => {
          element.dataset.role = 'suspend-countdown';
        }).buildElement()
      .buildElement()
      .addP({'id': 'bm-user-suspend-reason', 'textContent': t('user.reason'), 'style': 'display: none;'})
        .addB({'id': 'bm-suspend-reason', 'textContent': 'Unknown'}).buildElement()
      .buildElement()
        .addP({'id': 'bm-user-droplets-row', 'textContent': t('user.droplets')}, (_, element) => {
          if (templateManager.isDropletsHidden()) {
            element.style.display = 'none';
          }
        })
          .addB({'id': 'bm-user-droplets'}).buildElement()
        .buildElement()
        .addP({'id': 'bm-user-nextlevel-row'}, (_, element) => {
          if (templateManager.isNextLevelHidden()) {
            element.style.display = 'none';
          }
        })
          .addB({'id': 'bm-user-nextpixel', 'textContent': '--'}).buildElement()
          .addText(t('user.morePixel'))
        .addSpan({'id': 'bm-user-nextpixel-plural', 'textContent': t('user.morePixelPlural')}).buildElement()
        .addText(t('user.toLevel'))
        .addB({'id': 'bm-user-nextlevel', 'textContent': '--'}).buildElement()
      .buildElement()
    .buildElement()

    .addHr().buildElement()

    .addDiv({'id': 'bm-contain-actions'})
      // .addCheckbox({'id': 'bm-input-stealth', 'textContent': 'Stealth', 'checked': true}).buildElement()
      // .addButtonHelp({'title': 'Waits for the website to make requests, instead of sending requests.'}).buildElement()
      // .addBr().buildElement()
      // .addCheckbox({'id': 'bm-input-possessed', 'textContent': 'Possessed', 'checked': true}).buildElement()
      // .addButtonHelp({'title': 'Controls the website as if it were possessed.'}).buildElement()
      // .addBr().buildElement()
      .addDiv({'id': 'bm-contain-coords'})
        .addButton({'id': 'bm-button-coords', 'className': 'bm-help', 'style': 'margin-top: 0;', 'innerHTML': uiIcon('pin')},
          (instance, button) => {
            button.onclick = () => {
              const coords = instance.apiManager?.coordsTilePixel; // Retrieves the coords from the API manager
              const emptyIfUndefined = value => value ?? "";
              if (coords?.[0] === undefined) {
                instance.handleDisplayError('Coordinates are malformed! Did you try clicking on the canvas first?');
                return;
              }
              instance.updateInnerHTML('bm-input-tx', emptyIfUndefined(coords?.[0]));
              instance.updateInnerHTML('bm-input-ty', emptyIfUndefined(coords?.[1]));
              instance.updateInnerHTML('bm-input-px', emptyIfUndefined(coords?.[2]));
              instance.updateInnerHTML('bm-input-py', emptyIfUndefined(coords?.[3]));
              persistCoords();
            }
          }
        ).buildElement()
        .addInput({'type': 'number', 'id': 'bm-input-tx', 'placeholder': t('coords.placeholder.tx'), 'min': 0, 'max': 2047, 'step': 1, 'required': true, 'value': (savedCoords.tx ?? '')}, (instance, input) => {
          //if a paste happens on tx, split and format it into other coordinates if possible
          input.addEventListener("paste", (event) => {
            const clipboardText = (event.clipboardData || window.clipboardData).getData("text");

            const splitText = parseTilePixelCoordsText(clipboardText);

            if (!splitText) { // If we don't have 4 clean coordinates, end the function.
              return;
            }

            let coords = selectAllCoordinateInputs(document);

            for (let i = 0; i < coords.length; i++) {
              coords[i].value = splitText[i]; //add the split vales
            }

            persistCoords();
            // A paste while positioning should move the preview straight to those coordinates.
            syncTemplatePositionPreviewFromOverlayInputs();

            event.preventDefault(); //prevent the pasting of the original paste that would overide the split value
          })
          const handler = () => persistCoords();
          input.addEventListener('input', handler);
          input.addEventListener('change', handler);
        }).buildElement()
        .addInput({'type': 'number', 'id': 'bm-input-ty', 'placeholder': t('coords.placeholder.ty'), 'min': 0, 'max': 2047, 'step': 1, 'required': true, 'value': (savedCoords.ty ?? '')}, (instance, input) => {
          const handler = () => persistCoords();
          input.addEventListener('input', handler);
          input.addEventListener('change', handler);
        }).buildElement()
        .addInput({'type': 'number', 'id': 'bm-input-px', 'placeholder': t('coords.placeholder.px'), 'min': 0, 'max': 2047, 'step': 1, 'required': true, 'value': (savedCoords.px ?? '')}, (instance, input) => {
          const handler = () => persistCoords();
          input.addEventListener('input', handler);
          input.addEventListener('change', handler);
        }).buildElement()
        .addInput({'type': 'number', 'id': 'bm-input-py', 'placeholder': t('coords.placeholder.py'), 'min': 0, 'max': 2047, 'step': 1, 'required': true, 'value': (savedCoords.py ?? '')}, (instance, input) => {
          const handler = () => persistCoords();
          input.addEventListener('input', handler);
          input.addEventListener('change', handler);
        }).buildElement()
        .addButton({'id': 'bm-button-teleport', 'className': 'bm-help', 'style': 'margin-top: 0;', 'innerHTML': uiIcon('teleport'), 'title': t('coords.teleportTitle')},
          (instance, button) => {
            button.onclick = () => {
              teleportCoords();
            }
          }
        ).buildElement()
        .addDiv({'id': 'bm-distance-output', 'textContent': ''}).buildElement()
      .buildElement();

    ext.onSettingsSectionBuild({ host: hostContext });
    buildUserSettingsSection({
      overlay: overlayMain,
      templateManager,
      apiManager,
      layoutLanguageOptions,
      layoutThemeOptions,
      templateDisplayOptions,
      normalizeLayoutLanguage,
      normalizeLayoutTheme,
      normalizeTemplateDisplay,
      getLayoutThemeLabel,
      getTemplateDisplayLabel,
      applyLayoutLanguage: (value) => applyLayoutLanguage(value),
      applyLayoutTheme,
      applyAllianceHqHidden: (enabled) => applyHiddenAllianceHqMarkers(enabled),
      forceUpdateTheme: () => forceUpdateTheme(),
      buildColorFilterList: () => buildColorFilterList(),
      buildTemplateFilterList: () => buildTemplateFilterList(),
      forceRefreshTiles,
      removeLayer,
      setMapCommentsEnabled: (enabled) => setMapCommentsEnabled(enabled),
      applyArchiveBackground: (enabled) => applyArchiveBackground(enabled),
      applySafeMode: () => applySafeModeState(),
      themeList,
      openCustomThemeEditor,
      openPixelEffectsEditor,
      createBotAccountLine: () => botAccount.createAccountLine(),
      openStreams,
      outputStatusId: overlayMain.outputStatusId,
      t,
    });

    overlayMain
      .addDetails({'id': 'bm-contain-colorfilter', 'textContent': t('section.colors'), 'style': 'border: 1px solid var(--bm-border); padding: 4px; border-radius: 4px; margin-top: 4px;'}, (instance, summary, details) => {
        details.open = true;
      })
        // Color sorting
        .addP({
          'id': 'bm-color-sort-label',
          'textContent': t('colors.sortBy'),
          'style': 'font-size: small; margin-top: 3px; margin-left: 5px; display: flex; align-items: center; gap: 6px; flex-wrap: nowrap; white-space: nowrap;'
        })
          // Sorting UI
          .addSelect({'id': 'bm-color-sort', 'style': 'flex: 1 1 auto; min-width: 0; width: auto;'}, (instance, select) => {
            const order = [
              "Asc", "Desc"
            ]
            const currentSortBy = templateManager.getSortBy();
            Object.keys(sortByOptions).forEach(o => {
              order.forEach(o2 => {
                const option = document.createElement('option');
                option.value = `${o.toLowerCase()}-${o2.toLowerCase()}`;
                option.textContent = `${o[0].toUpperCase() + o.slice(1).toLowerCase()} (${o2}.)`;
                if (option.value === currentSortBy) { option.selected = true; }
                select.appendChild(option);
              })
            });
            select.addEventListener('change', () => {
              templateManager.setSortBy(select.value);
              buildColorFilterList();
              const parts = select.value.split('-');
              instance.handleDisplayStatus(`Changed the sort criteria to "${parts[0][0].toUpperCase() + parts[0].slice(1).toLowerCase()}" in ${parts[1]}ending order.`);
            })
          }).buildElement()
        .buildElement()
        // Color buttons
        .addDiv({'id': 'bm-button-colors-container', 'style': 'display: flex; flex-wrap: wrap; gap: 6px; margin-top: 3px; margin-bottom: 3px;'})
          .addButton({'id': 'bm-button-colors-enable-all', 'textContent': t('colors.enableAll')}, (instance, button) => {
            button.onclick = () => {
              templateManager.templatesArray.forEach(t => {
                if (!t?.colorPalette) { return; }
                Object.values(t.colorPalette).forEach(v => v.enabled = true);
              })
              syncToggleList();
              removeLayer("overlay");
              templateManager.createOverlayOnMapVisibleFirst();
              buildColorFilterList();
              instance.handleDisplayStatus('Enabled all colors');
              if (templateManager.isErrorMapShown() && templateManager.isErrorMapOnlyEnabledColorsShown()) {
                forceRefreshTiles();
              };
            };
          }).buildElement()
          .addButton({'id': 'bm-button-colors-disable-all', 'textContent': t('colors.disableAll')}, (instance, button) => {
            button.onclick = () => {
              templateManager.templatesArray.forEach(t => {
                if (!t?.colorPalette) { return; }
                Object.values(t.colorPalette).forEach(v => v.enabled = false);
              })
              syncToggleList();
              removeLayer("overlay");
              templateManager.createOverlayOnMapVisibleFirst();
              buildColorFilterList();
              instance.handleDisplayStatus('Disabled all colors');
              if (templateManager.isErrorMapShown() && templateManager.isErrorMapOnlyEnabledColorsShown()) {
                forceRefreshTiles();
              };
            };
          }).buildElement()
          .addButton({'id': 'bm-button-colors-disable-paid', 'textContent': t('colors.disablePaid')}, (instance, button) => {
            button.onclick = () => {
              templateManager.templatesArray.forEach(t => {
                if (!t?.colorPalette) { return; }
                Object.entries(t.colorPalette).forEach(([rgb, value]) => {
                  const meta = rgbToMeta.get(rgb);
                  const colorId = Number(meta?.id);
                  if (Number.isFinite(colorId) && colorId >= 32) {
                    value.enabled = false;
                  }
                });
              });
              syncToggleList();
              templateManager.createOverlayOnMapVisibleFirst();
              buildColorFilterList();
              instance.handleDisplayStatus('Disabled paid colors');
              if (templateManager.isErrorMapShown() && templateManager.isErrorMapOnlyEnabledColorsShown()) {
                forceRefreshTiles();
              };
            };
          }).buildElement()
          .addButton({'id': 'bm-button-colors-only-paid', 'textContent': t('colors.onlyPaid')}, (instance, button) => {
            button.onclick = () => {
              templateManager.templatesArray.forEach(t => {
                if (!t?.colorPalette) { return; }
                Object.entries(t.colorPalette).forEach(([rgb, value]) => {
                  const colorId = Number(rgbToMeta.get(rgb)?.id);
                  value.enabled = Number.isFinite(colorId) && colorId >= 32;
                });
              });
              syncToggleList();
              removeLayer("overlay");
              templateManager.createOverlayOnMapVisibleFirst();
              buildColorFilterList();
              instance.handleDisplayStatus('Enabled only paid colors');
              if (templateManager.isErrorMapShown() && templateManager.isErrorMapOnlyEnabledColorsShown()) {
                forceRefreshTiles();
              };
            };
          }).buildElement()
          .addButton({'id': 'bm-button-colors-only-unlocked-paid', 'textContent': t('colors.onlyUnlockedPaid')}, (instance, button) => {
            button.onclick = () => {
              templateManager.templatesArray.forEach(t => {
                if (!t?.colorPalette) { return; }
                Object.entries(t.colorPalette).forEach(([rgb, value]) => {
                  const colorId = Number(rgbToMeta.get(rgb)?.id);
                  value.enabled = Number.isFinite(colorId) && colorId >= 32 && templateManager.isColorUnlocked(colorId);
                });
              });
              syncToggleList();
              removeLayer("overlay");
              templateManager.createOverlayOnMapVisibleFirst();
              buildColorFilterList();
              instance.handleDisplayStatus('Enabled only unlocked paid colors');
              if (templateManager.isErrorMapShown() && templateManager.isErrorMapOnlyEnabledColorsShown()) {
                forceRefreshTiles();
              };
            };
          }).buildElement()
        .buildElement()
        .addDiv({'id': 'bm-colorfilter-list', 'style': 'max-height: 125px; overflow: auto; touch-action: pan-x pan-y; display: flex; flex-direction: column; gap: 4px;'}).buildElement()
      .buildElement()
      // Template filter UI
      .addDetails({'id': 'bm-contain-templatefilter', 'textContent': t('section.templates'), 'style': 'border: 1px solid var(--bm-border); padding: 4px; border-radius: 4px; margin-top: 4px;'}, (instance, summary, details) => {
        details.open = true;
      })
        // Template buttons
        .addDiv({'id': 'bm-contain-buttons-template', 'style': 'margin-bottom: 3px;'})
          .addInput({'type': 'file', 'id': 'bm-input-file-template', 'accept': 'image/png, image/jpeg, image/webp, image/bmp, image/gif', 'style': 'display: none;'}).buildElement()
          .addSelect({'id': 'bm-template-create-mode', 'style': 'margin: 0 0.5ch; min-width: 15ch;'}, (instance, select) => {
            const getTemplateFileInput = () => document.querySelector('#bm-input-file-template');
            let createFlowBusy = false;
            const runTemplateCreationFlow = runTemplateCreationFlowRef = async ({ mode, imageFile = null } = {}) => {
              const createMode = normalizeTemplateCreateMode(mode);
              if (createMode === TEMPLATE_CREATE_MODE_TIME_ARCHIVE) {
                startArchiveTemplatePointCapture(instance);
                return;
              }
              if (createFlowBusy) {
                instance.handleDisplayStatus('Template creation is already in progress.');
                return;
              }
              createFlowBusy = true;
              try {
                if (createMode === TEMPLATE_CREATE_MODE_REMOTE_NAME) {
                  const remoteTemplateConfig = await openRemoteTemplateBuilder({
                    fetchSuggestedNames: () => templateSync.fetchRemoteTemplateNames(),
                  });
                  if (!remoteTemplateConfig?.templateName) {
                    return;
                  }
                  const trimmedRemoteTemplateName = String(remoteTemplateConfig.templateName ?? '').trim();
                  let remoteTemplateExistedWarning = null;
                  const createdTemplate = await templateSync.importTemplateByName({
                    templateName: trimmedRemoteTemplateName,
                    onStatus: (message) => instance.handleDisplayStatus(message),
                    onError: (message) => instance.handleDisplayError(message),
                    syncToggleList: () => window.syncToggleList?.(),
                    buildTemplateFilterList: () => window.buildTemplateFilterList?.(),
                    buildColorFilterList: () => window.buildColorFilterList?.(),
                    defaultEnabled: true,
                    // Track it remotely so updates the author publishes later are pulled in by the
                    // update poll instead of leaving a frozen copy behind.
                    syncExisting: true,
                    remoteManual: true,
                    onExisting: ({ warning }) => { remoteTemplateExistedWarning = warning; },
                  });
                  if (createdTemplate) {
                    window.bmRevealTemplate?.(createdTemplate);
                    instance.handleDisplayStatus(
                      remoteTemplateExistedWarning
                        ?? `Template "${trimmedRemoteTemplateName}" added and tracked for remote updates.`
                    );
                  }
                  return;
                }
                const coordTlX = document.querySelector('#bm-input-tx');
                if (!coordTlX.checkValidity()) {coordTlX.reportValidity(); instance.handleDisplayError('Coordinates are malformed! Did you try clicking on the canvas first?'); return;}
                const coordTlY = document.querySelector('#bm-input-ty');
                if (!coordTlY.checkValidity()) {coordTlY.reportValidity(); instance.handleDisplayError('Coordinates are malformed! Did you try clicking on the canvas first?'); return;}
                const coordPxX = document.querySelector('#bm-input-px');
                if (!coordPxX.checkValidity()) {coordPxX.reportValidity(); instance.handleDisplayError('Coordinates are malformed! Did you try clicking on the canvas first?'); return;}
                const coordPxY = document.querySelector('#bm-input-py');
                if (!coordPxY.checkValidity()) {coordPxY.reportValidity(); instance.handleDisplayError('Coordinates are malformed! Did you try clicking on the canvas first?'); return;}

                let sourceFile = createMode === TEMPLATE_CREATE_MODE_IMAGE ? imageFile : null;
                const sourceIsUploadedImage = createMode === TEMPLATE_CREATE_MODE_IMAGE && Boolean(sourceFile);
                const originalUploadedFile = sourceIsUploadedImage ? sourceFile : null;
                let preConversionPromptShown = false;
                let createWithPaletteConversion = false;
                let paletteConversionOptions = null;
                let templateName = sourceFile?.name?.replace(/\.[^/.]+$/, '') || '';
                let flagCreateMeta = null;

                if (createMode === TEMPLATE_CREATE_MODE_IMAGE && !sourceFile) {
                  instance.handleDisplayError('Image file was not selected.');
                  return;
                }

                if (!sourceFile) {
                  if (createMode === TEMPLATE_CREATE_MODE_TEXT) {
                    const textTemplate = await openTextTemplateBuilder({
                      initialColorKey: getCurrentTemplateTextColorKey(),
                      initialFontSize: TEMPLATE_TEXT_FONT_SIZE,
                      previewTileX: Number(coordTlX.value),
                      previewTileY: Number(coordTlY.value),
                      previewPixelX: Number(coordPxX.value),
                      previewPixelY: Number(coordPxY.value),
                    });
                    if (!textTemplate) {
                      return;
                    }
                    sourceFile = textTemplate.blob;
                    templateName = buildTextTemplateName(textTemplate.text);
                    if (Number.isFinite(Number(textTemplate.previewPixelX))) {
                      coordPxX.value = String(normalizePreviewTilePixel(textTemplate.previewPixelX));
                    }
                    if (Number.isFinite(Number(textTemplate.previewPixelY))) {
                      coordPxY.value = String(normalizePreviewTilePixel(textTemplate.previewPixelY));
                    }
                    persistCoords();
                  } else if (createMode === TEMPLATE_CREATE_MODE_RUSSIAN_FLAG) {
                    const flagTemplate = await openRussianFlagTemplateBuilder({
                      initialStyleKey: templateFlagStyleTricolor.key,
                      initialStripeOrientation: TEMPLATE_FLAG_ORIENTATION_HORIZONTAL,
                      initialWidth: TEMPLATE_FLAG_DEFAULT_W,
                      initialHeight: TEMPLATE_FLAG_DEFAULT_H,
                      initialIgnoreArts: false,
                      initialProtectedColorKeys: TEMPLATE_RUSSIAN_FLAG_DEFAULT_PROTECTED_KEYS,
                      startCoords: {
                        tx: Number(coordTlX.value),
                        ty: Number(coordTlY.value),
                        px: Number(coordPxX.value),
                        py: Number(coordPxY.value),
                      },
                    });
                    if (!flagTemplate?.file) {
                      return;
                    }
                    sourceFile = flagTemplate.file;
                    flagCreateMeta = {
                      ignoreArts: Boolean(flagTemplate.ignoreArts),
                      ignoredPixelCount: Math.max(0, Number(flagTemplate.ignoredPixelCount) || 0),
                    };
                    if (Array.isArray(flagTemplate.createCoords) && flagTemplate.createCoords.length >= 4) {
                      coordTlX.value = String(Number(flagTemplate.createCoords[0]) || 0);
                      coordTlY.value = String(Number(flagTemplate.createCoords[1]) || 0);
                      coordPxX.value = String(normalizePreviewTilePixel(flagTemplate.createCoords[2]));
                      coordPxY.value = String(normalizePreviewTilePixel(flagTemplate.createCoords[3]));
                      persistCoords();
                    }
                    templateName = String(flagTemplate.templateName || '').trim() || buildRussianFlagTemplateName({
                      styleKey: flagTemplate.styleKey,
                      width: flagTemplate.width,
                      height: flagTemplate.height,
                      stripeOrientation: flagTemplate.stripeOrientation,
                    });
                  } else {
                    instance.handleDisplayError('Unsupported template mode.');
                    return;
                  }
                }

                if (sourceIsUploadedImage && sourceFile) {
                  try {
                    const otherScan = await runTask('status.task.scan', {}, () => detectTemplateImageOtherColors(sourceFile));
                    if (otherScan.skipped) {
                      const pixelCountText = new Intl.NumberFormat().format(otherScan.pixelCount || 0);
                      instance.handleDisplayStatus(
                        `Skipped pre-scan for large image (${pixelCountText} px > ${new Intl.NumberFormat().format(TEMPLATE_PRE_SCAN_MAX_PIXELS)} px).`
                      );
                    }
                    if (otherScan.otherPixelCount > 0) {
                      preConversionPromptShown = true;
                      const conversionChoice = await openTemplatePaletteConversionPreview({
                        sourceFile,
                        otherPixelCount: otherScan.otherPixelCount,
                        otherColorCount: otherScan.otherColorCount,
                      });
                      if (conversionChoice?.convert) {
                        createWithPaletteConversion = true;
                        paletteConversionOptions = conversionChoice.options || normalizeTemplatePaletteConversionOptions(templatePaletteConversionDefaults);
                        instance.handleDisplayStatus('Applying palette conversion with selected settings.');
                      } else {
                        instance.handleDisplayStatus('Keeping original image colors. Non-palette pixels will remain as "other".');
                      }
                    }
                  } catch (error) {
                    consoleWarn('Failed to convert non-palette colors during template creation.', error);
                    instance.handleDisplayStatus('Palette conversion failed. Creating template from original image.');
                  }
                }

                const createCoords = [
                  Number(coordTlX.value),
                  Number(coordTlY.value),
                  Number(coordPxX.value),
                  Number(coordPxY.value),
                ];
                const createdTemplate = await templateManager.createTemplate(
                  sourceFile,
                  templateName,
                  createCoords,
                  {
                    convertToPalette: createWithPaletteConversion,
                    convertOptions: paletteConversionOptions,
                  }
                );
                ext.onTemplateCreated({ template: createdTemplate, host: hostContext });

                if (sourceIsUploadedImage && !createWithPaletteConversion && !preConversionPromptShown) {
                  const createdOtherPixels = Number(createdTemplate?.colorPalette?.other?.count) || 0;
                  if (createdOtherPixels > 0) {
                    const conversionChoice = await openTemplatePaletteConversionPreview({
                      sourceFile: originalUploadedFile || sourceFile,
                      otherPixelCount: createdOtherPixels,
                      otherColorCount: 1,
                      postCreation: true,
                      initialOptions: paletteConversionOptions || templatePaletteConversionDefaults,
                    });
                    if (conversionChoice?.convert) {
                      try {
                        instance.handleDisplayStatus('Recreating template with nearest palette conversion...');
                        await templateManager.deleteTemplate(createdTemplate?.storageKey);
                        const recreatedTemplate = await templateManager.createTemplate(
                          originalUploadedFile || sourceFile,
                          templateName,
                          createCoords,
                          {
                            convertToPalette: true,
                            convertOptions: conversionChoice.options || normalizeTemplatePaletteConversionOptions(templatePaletteConversionDefaults),
                          }
                        );
                        instance.handleDisplayStatus('Converted non-palette colors and recreated the template.');
                        window.bmRevealTemplate?.(recreatedTemplate);
                        return recreatedTemplate;
                      } catch (error) {
                        consoleWarn('Failed to convert and recreate template after creation.', error);
                        instance.handleDisplayStatus('Could not convert and recreate template. Kept current template.');
                      }
                    }
                  }
                }
                if (createMode === TEMPLATE_CREATE_MODE_RUSSIAN_FLAG && flagCreateMeta?.ignoreArts) {
                  instance.handleDisplayStatus(
                    `Template created with Ignore Arts mask (${flagCreateMeta.ignoredPixelCount.toLocaleString()} pixel(s) transparent). Rendering visible crosses...`
                  );
                } else {
                  instance.handleDisplayStatus('Template created. Rendering visible crosses...');
                }
                window.bmRevealTemplate?.(createdTemplate);
                return createdTemplate;
              } finally {
                createFlowBusy = false;
                const input = getTemplateFileInput();
                if (input) input.value = '';
              }
            };

            [
              ['', 'Create template...'],
              [TEMPLATE_CREATE_MODE_IMAGE, 'Image template'],
              [TEMPLATE_CREATE_MODE_REMOTE_NAME, 'Remote template by name'],
              [TEMPLATE_CREATE_MODE_TEXT, 'Text template'],
              [TEMPLATE_CREATE_MODE_RUSSIAN_FLAG, 'Russian flag template'],
              [TEMPLATE_CREATE_MODE_TIME_ARCHIVE, 'Time-archive template'],
            ].forEach(([value, label]) => {
              const option = document.createElement('option');
              option.value = value;
              option.textContent = label;
              select.appendChild(option);
            });
            select.value = '';
            select.addEventListener('change', async () => {
              if (!select.value) {
                return;
              }
              const nextMode = normalizeTemplateCreateMode(select.value);
              if (nextMode !== TEMPLATE_CREATE_MODE_TIME_ARCHIVE && isArchiveTemplatePointCaptureActive()) {
                cancelArchiveTemplatePointCapture('Time-archive point capture cancelled.');
              }
              select.value = '';
              if (nextMode === TEMPLATE_CREATE_MODE_IMAGE) {
                const input = getTemplateFileInput();
                if (!input) {
                  instance.handleDisplayError('Template image picker is unavailable.');
                  return;
                }
                input.value = '';
                input.onchange = async () => {
                  const selectedFile = input?.files?.[0] ?? null;
                  input.onchange = null;
                  if (!selectedFile) return;
                  await runTemplateCreationFlow({
                    mode: TEMPLATE_CREATE_MODE_IMAGE,
                    imageFile: selectedFile,
                  });
                };
                input.click();
                return;
              }
              // The menu takes the focus back as it closes, right after this event: the window that opens
              // must come later, or its first input loses the focus.
              await new Promise((resolve) => setTimeout(resolve, 0));
              await runTemplateCreationFlow({ mode: nextMode });
            });
          }).buildElement()
          .addButton({'id': 'bm-button-sync-templates', 'innerHTML': uiIcon('sync'), 'title': t('templates.syncTitle')}, (instance, button) => {
            button.style.position = 'relative';
            button.style.overflow = 'visible';
            const badge = document.createElement('span');
            badge.id = 'bm-sync-templates-badge';
            badge.className = 'bm-sync-badge';
            badge.style.display = 'none';
            button.appendChild(badge);
            button.onclick = async () => {
              try {
                await templateSync.syncTemplatesFromServer({
                  onStatus: (message) => instance.handleDisplayStatus(message, { quiet: true }), // the task row shows it
                  onError: (message) => instance.handleDisplayError(message),
                  syncToggleList: () => window.syncToggleList?.(),
                  buildTemplateFilterList: () => window.buildTemplateFilterList?.(),
                  buildColorFilterList: () => window.buildColorFilterList?.(),
                });
              } catch (err) {
                // Error already reported in the sync helper.
              }
              };
            }).buildElement()
        .buildElement()
        .addDiv({'id': 'bm-templatefilter-list', 'style': 'max-height: 125px; overflow: auto; touch-action: pan-x pan-y; display: flex; flex-direction: column; gap: 4px;'}).buildElement()
        .buildElement()
        // Chat UI
      .addDetails({'id': 'bm-contain-chat', 'textContent': t('section.chat'), 'style': 'border: 1px solid var(--bm-border); padding: 4px; border-radius: 4px; margin-top: 4px;'}, (instance, summary, details) => {
          details.open = false;
        })
          .addDiv({'id': 'bm-chat-mod-tools', 'style': 'display: none; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 4px;'})
            .addSelect({'id': 'bm-chat-ban-type', 'style': 'width: 8ch;'}, (instance, select) => {
              const optIp = document.createElement('option');
              optIp.value = 'ip';
              optIp.textContent = 'IP';
              const optDevice = document.createElement('option');
              optDevice.value = 'device';
              optDevice.textContent = 'Device';
              select.appendChild(optIp);
              select.appendChild(optDevice);
            }).buildElement()
            .addInput({'type': 'text', 'id': 'bm-chat-ban-target', 'placeholder': 'Message ID', 'inputMode': 'numeric', 'maxLength': 20, 'style': 'width: 15ch;'}).buildElement()
            .addInput({'type': 'text', 'id': 'bm-chat-ban-reason', 'placeholder': 'Reason', 'maxLength': 120, 'style': 'flex: 1; min-width: 16ch;'}).buildElement()
            .addButton({'id': 'bm-chat-ban-btn', 'textContent': 'Ban', 'style': 'font-size: 11px; padding: 0 6px;'}).buildElement()
            .addButton({'id': 'bm-chat-bans-btn', 'textContent': 'Bans', 'style': 'font-size: 11px; padding: 0 6px;'}).buildElement()
          .buildElement()
          .addDiv({'id': 'bm-chat-messages', 'style': 'max-height: 120px; overflow-y: auto; border: 1px solid var(--bm-border); padding: 4px; border-radius: 4px; margin-bottom: 4px;'}).buildElement()
          .addDiv({'id': 'bm-chat-reply', 'style': 'display: none; border-left: 3px solid var(--bm-chat-reply-border); padding: 4px 6px; margin-bottom: 4px; border-radius: 4px; background: var(--bm-chat-reply-bg);'})
            .addSpan({'id': 'bm-chat-reply-label', 'textContent': 'Replying to'}).buildElement()
            .addSpan({'id': 'bm-chat-reply-text', 'style': 'display: block; font-size: 11px; color: var(--bm-muted);'}).buildElement()
            .addButton({'id': 'bm-chat-reply-clear', 'textContent': '✖', 'style': 'float: right; font-size: 10px; padding: 0 4px;'}).buildElement()
          .buildElement()
          .addDiv({'id': 'bm-chat-input-row', 'style': 'display: flex; gap: 4px; align-items: center;'})
            .addInput({'type': 'text', 'id': 'bm-chat-user', 'placeholder': 'User', 'maxLength': CHAT_MAX_USER_LEN, 'style': 'width: 15ch;'}).buildElement()
            .addInput({'type': 'text', 'id': 'bm-chat-text', 'placeholder': 'Message', 'maxLength': CHAT_MAX_TEXT_LEN, 'style': 'flex: 1;'}).buildElement()
          .buildElement()
          .addDiv({'id': 'bm-chat-modcode-row', 'style': 'display: none; margin-top: 4px;'})
            .addInput({'type': 'password', 'id': 'bm-chat-modcode', 'placeholder': 'Code', 'maxLength': 64, 'style': 'width: 100%;'}).buildElement()
          .buildElement()
        .buildElement()
      // Status
      .addDiv({'id': overlayMain.outputStatusId}, (instance, statusBox) => {
        setStatusLanguage(t, version);
        mountStatusBoard(statusBox);
        if (templateManager.isStatusHidden()) {
          statusBox.style.display = 'none';
        }
      }).buildElement()
      .addDiv({'id': 'bm-contain-buttons-action'})
        .addDiv()
          // .addButton({'id': 'bm-button-teleport', 'className': 'bm-help', 'textContent': '✈'}).buildElement()
          // .addButton({'id': 'bm-button-favorite', 'className': 'bm-help', 'innerHTML': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><polygon points="10,2 12,7.5 18,7.5 13.5,11.5 15.5,18 10,14 4.5,18 6.5,11.5 2,7.5 8,7.5" fill="white"></polygon></svg>'}).buildElement()
          // .addButton({'id': 'bm-button-templates', 'className': 'bm-help', 'innerHTML': '🖌'}).buildElement()
          .addButton({'id': 'bm-button-convert', 'className': 'bm-help', 'innerHTML': '<span class="bm-action-icon" aria-hidden="true">' + uiIcon('palette') + '</span>', 'title': t('action.colorConverter')}, 
            (instance, button) => {
            button.addEventListener('click', () => {
              window.open('https://pepoafonso.github.io/color_converter_wplace/', '_blank', 'noopener noreferrer');
            });
          }).buildElement()
          .addButton({'id': 'bm-button-distance', 'className': 'bm-help', 'innerHTML': '<span class="bm-action-icon" aria-hidden="true">' + uiIcon('ruler') + '</span>', 'title': t('distance.button.off')},
            (instance, button) => {
            button.onclick = () => {
              setDistanceToolActive(!distanceMeasureState.active, instance);
            };
            button.addEventListener('contextmenu', (event) => {
              event.preventDefault();
              if (distanceMeasureState.active) {
                setDistanceToolActive(false, instance);
              }
            });
            syncDistanceToolUi();
          }).buildElement()
          .addButton({'id': 'bm-button-archive', 'className': 'bm-help', 'innerHTML': '<span class="bm-action-icon" aria-hidden="true">' + uiIcon('history') + '</span>', 'title': t('action.archive')},
            (instance, button) => {
            button.addEventListener('click', () => {
              archiveMode.enter();
            });
          }).buildElement()
          .addButton({'id': 'bm-button-website', 'className': 'bm-help', 'innerHTML': '<span class="bm-action-icon" aria-hidden="true">' + uiIcon('globe') + '</span>', 'title': t('action.website')},
            (instance, button) => {
            button.addEventListener('click', () => {
              window.open('https://t.me/ruswplace', '_blank', 'noopener noreferrer');
            });
          }).buildElement()
        .buildElement()
        .addDiv({'id': 'bm-footer'})
          .addSmall({'id': 'bm-footer-text', 'textContent': t('footer.forkedBy'), 'title': t('footer.title'), 'style': 'margin-top: auto;'}).buildElement()
        .buildElement()
      .buildElement()
    .buildElement()
  .buildOverlay(document.body);
  arrangeSettings(t);
  initProfiler();

  // Console-reachable diagnostics. Must hang off document.head: @grant sandboxes the userscript
  // in its own window, so anything assigned to `window` here is invisible to the page's devtools
  // console. Run `document.head.__bmDiag()` to see whether templates failed to LOAD (storage) or
  // failed to RENDER (overlay) — the two produce the identical "no crosses" symptom.
  try {
    document.head['__bmDiag'] = () => {
      const templates = templateManager.templatesArray ?? [];
      // bmCanvas entries are recorded before addSource/addLayer is attempted, so they only prove
      // a render was tried. Ask the map itself what actually exists and whether it is visible.
      const attempted = Object.keys(document.head['__bmCanvas']?.overlay ?? {});
      const live = getMountedTemplateCanvasSourceIDs('overlay');
      const map = document.head['__bmmap'];
      const layerOrder = map?.['getLayersOrder']?.() ?? [];
      const artIndex = layerOrder.indexOf('pixel-art-layer');
      const layers = live.map((sourceID) => {
        let opacity = null;
        try { opacity = map?.['getPaintProperty']?.(sourceID, 'raster-opacity'); } catch (_) {}
        const index = layerOrder.indexOf(sourceID);
        // A mounted layer whose canvas was emptied (or never drawn) looks healthy on every other
        // field, so count what is actually on it. Copied through a scratch canvas because the
        // source canvas may hold a non-2d context.
        const canvas = document.getElementById(sourceID);
        let paintedPixels = null;
        try {
          if (canvas?.width && canvas?.height) {
            const scratch = document.createElement('canvas');
            scratch.width = canvas.width;
            scratch.height = canvas.height;
            const ctx = scratch.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(canvas, 0, 0);
            const data = ctx.getImageData(0, 0, scratch.width, scratch.height).data;
            paintedPixels = 0;
            for (let i = 3; i < data.length; i += 4) { if (data[i] !== 0) paintedPixels++; }
            scratch.width = 0;
          }
        } catch (_) {}
        let sourceCanvasMatches = null;
        try { sourceCanvasMatches = map?.['getSource']?.(sourceID)?.['canvas'] === canvas; } catch (_) {}
        return {
          sourceID, opacity, index, belowPixelArt: artIndex >= 0 && index >= 0 && index < artIndex,
          canvasSize: canvas ? [canvas.width, canvas.height] : null,
          paintedPixels,
          sourceCanvasMatches,
        };
      });
      const displayedColors = templateManager.getDisplayedColorsSorted();
      // Per-template breakdown. "No crosses" for ONE template while others draw fine is a different
      // failure from a global one, and the aggregate counts above cannot tell them apart.
      const visiblePrefixes = templateManager.getVisibleTilePrefixes?.() ?? null;
      const liveSet = new Set(live);
      const perTemplate = templates.map((template) => {
        const sortID = template?.sortID;
        let allTileKeys = [];
        try { allTileKeys = template?.getChunkKeys?.() ?? []; } catch (_) {}
        const visibleTileKeys = visiblePrefixes
          ? allTileKeys.filter((key) => visiblePrefixes.has(String(key).split(',').slice(0, 2).join(',')))
          : allTileKeys;
        const mounted = live.filter((sourceID) => sourceID.endsWith(`-${sortID}`));
        return {
          sortID,
          name: template?.displayName,
          enabled: template?.enabled === true,
          autoDisabled: template?.autoDisabled === true,
          coords: template?.coords,
          size: [template?.imageWidth, template?.imageHeight],
          tileKeys: allTileKeys.length,
          visibleTileKeys: visibleTileKeys.length,
          fullCanvasMounted: liveSet.has(`BM-overlay-full-${sortID}`),
          // Visible tiles with neither a per-tile source nor the full canvas = the blank areas.
          visibleTilesUnmounted: liveSet.has(`BM-overlay-full-${sortID}`)
            ? 0
            : visibleTileKeys.filter((key) => !liveSet.has(`BM-overlay-${key}-${sortID}`)).length,
          mountedSources: mounted.length,
        };
      });
      return {
        scriptVersion: templateManager.version,
        // false + mapHookExpired set = the map was never captured, so nothing can render this session.
        mapFound: !!map,
        mapHookExpired: document.head['__bmMapHookExpired'] ?? null,
        templatesLoaded: templates.length,
        templatesEnabled: templates.filter((template) => template?.enabled).length,
        storedTemplateKeys: Object.keys(templateManager.templatesJSON?.templates ?? {}).length,
        overlayRenderAttempted: attempted.length,
        overlayLayersLive: live.length,
        overlayLayersHidden: layers.filter((layer) => layer.opacity === 0).length,
        overlayLayersBelowPixelArt: layers.filter((layer) => layer.belowPixelArt).length,
        errorMapShown: templateManager.isErrorMapShown(),
        displayedColors: displayedColors.length,
        workersAvailable: templateWorkerManager.canUseWorkers(),
        archiveBackground: templateManager.isArchiveBackgroundEnabled?.() ?? null,
        archiveBackgroundLayer: getArchiveBgDiag(),
        visiblePrefixes: visiblePrefixes ? [...visiblePrefixes] : null,
        perTemplate,
        layers,
        renderIssues: document.head['__bmOverlayIssues'] ?? [],
      };
    };
  } catch (_) {}
  syncDistanceToolUi();

  applyLayoutTheme(templateManager.getLayoutTheme());
  applyLayoutLanguage(currentLayoutLanguage);

  // ------- Helper: Build the color filter list -------
  const syncToggleList = (options = null) => {
    const deferPersist = options?.deferPersist === true;
    try {
      (templateManager.templatesArray ?? []).forEach(t => {
        const key = t.storageKey;
        if (key && templateManager.templatesJSON?.templates?.[key]) {
          const templateJSON = templateManager.templatesJSON.templates[key]
          // Intent, not the live flag: a template off only for being off-screen stays on.
          templateJSON.enabled = templateManager.isTemplateUserEnabled(t);
          templateJSON.keepOn = t.keepOn === true;
          templateJSON.palette = t.colorPalette;
        }
      })
      // Persist. Callers on a UI hot path (checkbox toggles) defer it: the write re-serializes
      // every template's tile buffers, which is far too heavy to run inside a click handler.
      if (deferPersist) {
        templateManager.storeTemplatesDebounced();
      } else {
        templateManager.storeTemplates();
      }
    } catch (_) {};
  };
  window.syncToggleList = syncToggleList;
  // apiManager owns the pixel-info DOM but not the template data, so it calls back in here.
  window.bmOpenNearbyTemplates = (anchor, coords) => ext.openNearbyTemplates(anchor, coords, hostContext);
  let templatePositionEditStorageKey = null;
  const getOverlayCoordinateInputs = () => ({
    tx: document.querySelector('#bm-input-tx'),
    ty: document.querySelector('#bm-input-ty'),
    px: document.querySelector('#bm-input-px'),
    py: document.querySelector('#bm-input-py'),
  });
  const getOverlayCoordsFromInputsNormalized = () => {
    const { tx, ty, px, py } = getOverlayCoordinateInputs();
    if (!tx || !ty || !px || !py) return null;
    return normalizeTilePixelCoords([tx.value, ty.value, px.value, py.value]);
  };
  const setOverlayCoordsInputs = (coords) => {
    const normalized = normalizeTilePixelCoords(coords);
    if (!normalized) return false;
    const { tx, ty, px, py } = getOverlayCoordinateInputs();
    if (!tx || !ty || !px || !py) return false;
    tx.value = String(normalized[0]);
    ty.value = String(normalized[1]);
    px.value = String(normalized[2]);
    py.value = String(normalized[3]);
    persistCoords();
    return true;
  };
  const moveTemplateToCoords = async (template, targetCoords, options = {}) => {
    const refreshLists = options?.refreshLists !== false;
    const overlayMode = options?.overlayMode === 'single' ? 'single' : 'visible-first';
    // A remote template follows the server's position: moving it is either detaching it first
    // (detachRemoteTemplate) or moving it in the bot too (allowRemote, see applyTemplatePositionEdit).
    if (isTemplateRemote(template) && options?.allowRemote !== true) {
      return { ok: false, moved: false, message: t('templates.position.cannotRemote') };
    }
    const currentCoords = normalizeTilePixelCoords(template?.coords);
    const nextCoords = normalizeTilePixelCoords(targetCoords);
    if (!currentCoords || !nextCoords) {
      return { ok: false, moved: false, message: 'Template coordinates are malformed.' };
    }
    const currentWorldX = currentCoords[0] * TEMPLATE_TILE_SIZE + currentCoords[2];
    const nextWorldX = nextCoords[0] * TEMPLATE_TILE_SIZE + nextCoords[2];
    const currentWorldY = currentCoords[1] * TEMPLATE_TILE_SIZE + currentCoords[3];
    const nextWorldY = nextCoords[1] * TEMPLATE_TILE_SIZE + nextCoords[3];
    const deltaX = computeWrappedWorldDeltaX(currentWorldX, nextWorldX);
    const deltaY = nextWorldY - currentWorldY;
    if (deltaX === 0 && deltaY === 0) {
      return { ok: true, moved: false, message: 'Template is already at that position.' };
    }

    // Chunks are cut on tile boundaries (see isTemplateChunkGridMisaligned). Shifting their keys
    // keeps that only for a move by whole tiles; any other move cuts them again from the image,
    // or each chunk spills into the next tile and only the corner tile is counted.
    const tileAligned = ((deltaX % TEMPLATE_TILE_SIZE) + TEMPLATE_TILE_SIZE) % TEMPLATE_TILE_SIZE === 0
      && ((deltaY % TEMPLATE_TILE_SIZE) + TEMPLATE_TILE_SIZE) % TEMPLATE_TILE_SIZE === 0;
    let shifted = null;
    let sourceFile = null;
    if (tileAligned) {
      shifted = {
        chunked: rekeyTemplateChunkMap(template.chunked, deltaX, deltaY),
        chunkedBuffer: rekeyTemplateChunkMap(template.chunkedBuffer, deltaX, deltaY),
        chunkedSamples: rekeyTemplateChunkMap(template.chunkedSamples, deltaX, deltaY),
        chunkedSamplesBuffer: rekeyTemplateChunkMap(template.chunkedSamplesBuffer, deltaX, deltaY),
      };
      shifted.keys = [...new Set([
        ...Object.keys(shifted.chunked),
        ...Object.keys(shifted.chunkedBuffer),
        ...Object.keys(shifted.chunkedSamples),
        ...Object.keys(shifted.chunkedSamplesBuffer),
      ])];
      if (!shifted.keys.length) {
        return { ok: false, moved: false, message: 'Unable to move template: no chunks were shifted.' };
      }
    } else {
      try {
        sourceFile = await resolveTemplateSourceImage(template);
      } catch (error) {
        consoleWarn('Could not read the template image to move it.', error);
        return { ok: false, moved: false, message: `Unable to move template: ${error?.message || error}` };
      }
    }

    // A freshly created template (drag & drop) is usually still being rendered at its first
    // position when it is applied somewhere else. Left running, that render reads chunks under
    // keys that no longer exist and mounts a half-empty overlay after removeLayer below, so some
    // colours lose their crosses until a reload. Stop it, and drop the per-chunk caches that are
    // keyed by the old chunk keys.
    templateManager.cancelActiveOverlayRender();
    templateManager.invalidateOverlayRasterCacheForTemplate(template.sortID);
    template._chunkDefaceFlags?.clear?.();
    templateManager.clearTileProgress(template);
    removeLayer(null, template.sortID);

    if (shifted) {
      template.chunked = shifted.chunked;
      template.chunkedBuffer = shifted.chunkedBuffer;
      template.chunkedSamples = shifted.chunkedSamples;
      template.chunkedSamplesBuffer = shifted.chunkedSamplesBuffer;
      template.tilePrefixes = new Set(shifted.keys.map((key) => key.split(',').slice(0, 2).join(',')));
      template.coords = nextCoords;
      template.storageTimeString = Date.now().toString();
      template._tileKeysByPrefix = null;
      template._tileKeysByPrefixVersion = null;

      const templateJSON = templateManager.templatesJSON?.templates?.[template.storageKey];
      if (templateJSON) {
        templateJSON.coords = nextCoords.join(', ');
        templateJSON.tiles = rekeyTemplateChunkMap(templateJSON.tiles, deltaX, deltaY);
        templateJSON.samples = rekeyTemplateChunkMap(templateJSON.samples, deltaX, deltaY);
        templateJSON.tileKeys = shifted.keys;
      }
    } else {
      try {
        await templateManager.rebuildTemplateChunks(template, sourceFile, nextCoords);
      } catch (error) {
        consoleWarn('Failed to cut the moved template again.', error);
        // The old chunks are untouched unless createTemplateTiles got that far: redraw what is left.
        void templateManager.createOverlayOnMapVisibleFirst(template.sortID);
        return { ok: false, moved: false, message: `Unable to move template: ${error?.message || error}` };
      }
    }

    await templateManager.storeTemplates();
    if (overlayMode === 'single') {
      await templateManager.createOverlayOnMap(template.sortID, { immediate: true });
    } else {
      await templateManager.createOverlayOnMapVisibleFirst(template.sortID);
    }
    // clearTileProgress emptied the counts; recount at the new position, as a toggle-on does,
    // instead of leaving the colour list on zero until the tiles happen to be fetched again.
    forceRefreshTiles();
    if (refreshLists) {
      buildColorFilterList();
      buildTemplateFilterList();
    }
    return { ok: true, moved: true, message: 'Template position updated.' };
  };
  let templatePositionJoystickWindow = null;
  let templatePositionBotSection = null;
  /** Turns a remote template into a local one: it keeps its image and position but no longer
   * follows the server. The stream sync is told (remoteDetached) not to download the server's
   * copy again next to it; adding the template by name again re-tracks it.
   * @since 0.87.164
   */
  const REMOTE_TEMPLATE_KEYS = [
    'remoteName', 'remoteManual', 'remoteStream', 'remoteCoords', 'remoteUpdatedAt', 'remoteImageUpdatedAt',
    'remoteFlagsCheckedAt', 'remoteFlagsCheckedAtLocal', 'remoteFlagsAppliedAt', 'remoteToTop', 'remoteToTopAt',
    'remoteHighlighted', 'remoteHighlightedAt', 'remoteOrder', 'remotePaletteRebuiltFor', 'remoteListed',
  ];
  const detachRemoteTemplate = (template) => {
    if (!template || !isTemplateRemote(template)) return false;
    const templateStore = templateManager.templatesJSON?.templates?.[template.storageKey] ?? null;
    const detached = {
      name: template.remoteName || templateStore?.remoteName || template.displayName,
      stream: getTemplateRemoteStream(template),
      at: Date.now(),
    };
    template.isRemote = false;
    for (const key of REMOTE_TEMPLATE_KEYS) template[key] = null;
    template.remoteManual = false;
    if (templateStore) {
      templateStore.remote = false;
      for (const key of REMOTE_TEMPLATE_KEYS) delete templateStore[key];
      templateStore.remoteDetached = detached;
    }
    return true;
  };
  /** Makes a local template the remote copy of a bot template it was just uploaded as, so it
   * syncs from now on. Marked as added by name: the server only lists it once it has pulled it
   * from the bot, and until then the sync must not take it for a deleted one. The update time is
   * left unknown, so the next sync fetches the bot's own image (the same pixels, palette-snapped).
   * @since 0.87.164
   */
  const attachRemoteTemplate = (template, name, coords) => {
    if (!template || !name) return false;
    const templateStore = templateManager.templatesJSON?.templates?.[template.storageKey] ?? null;
    const remoteCoords = normalizeTilePixelCoords(coords);
    const values = {
      remoteName: name,
      remoteManual: true,
      remoteStream: DEFAULT_REMOTE_TEMPLATE_STREAM,
      remoteCoords,
      remoteUpdatedAt: null,
      remoteImageUpdatedAt: null,
      remoteFlagsCheckedAt: null,
      remoteFlagsAppliedAt: null,
    };
    template.isRemote = true;
    Object.assign(template, values);
    if (templateStore) {
      templateStore.remote = true;
      Object.assign(templateStore, values);
      delete templateStore.remoteDetached;
    }
    return true;
  };
  function isTemplateRemote(template) {
    if (!template) return false;
    const templateStore = templateManager.templatesJSON?.templates?.[template.storageKey] ?? {};
    return template.isRemote === true || templateStore.remote === true;
  }
  function getTemplateRemoteStream(template) {
    if (!template) return DEFAULT_REMOTE_TEMPLATE_STREAM;
    const templateStore = templateManager.templatesJSON?.templates?.[template.storageKey] ?? {};
    return normalizeTemplateRemoteStream(template.remoteStream ?? templateStore.remoteStream);
  }
  /** The four coordinate inputs inside the positioning panel, in [tx, ty, px, py] order.
   * @returns {HTMLInputElement[]} empty when the panel has not been built yet
   * @since 0.90.2
   */
  const getTemplatePositionPanelCoordInputs = () => {
    const panel = templatePositionJoystickWindow;
    if (!panel) return [];
    return ['tx', 'ty', 'px', 'py']
      .map((role) => panel.querySelector(`[data-role="position-coord-${role}"]`))
      .filter((input) => input instanceof HTMLInputElement);
  };
  const setTemplatePositionPanelCoordInputs = (coords) => {
    const normalized = normalizeTilePixelCoords(coords);
    const inputs = getTemplatePositionPanelCoordInputs();
    if (!normalized || inputs.length !== 4) return false;
    inputs.forEach((input, index) => { input.value = String(normalized[index]); });
    return true;
  };
  const positionTemplateJoystickWindow = () => {
    const panel = templatePositionJoystickWindow;
    if (!panel) return;
    if (panel.style.display === 'none') return;
    const overlayRoot = document.getElementById('bm-overlay');
    if (!overlayRoot) return;
    const rect = overlayRoot.getBoundingClientRect();
    const panelWidth = panel.offsetWidth || 128;
    const maxLeft = Math.max(8, window.innerWidth - panelWidth - 8);
    const preferredLeft = Math.round(rect.left - panelWidth - 10);
    const left = Math.min(maxLeft, Math.max(8, preferredLeft));
    const top = Math.min(Math.max(8, Math.round(rect.top)), Math.max(8, window.innerHeight - (panel.offsetHeight || 120) - 8));
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
  };
  const ensureTemplatePositionJoystickWindow = () => {
    if (templatePositionJoystickWindow) return templatePositionJoystickWindow;
    const panel = document.createElement('section');
    panel.id = 'bm-template-position-joystick';
    panel.className = 'bm-template-position-joystick';
    applyOverlayVarsToFloatingElement(panel);

    const title = document.createElement('div');
    title.className = 'bm-template-position-title';
    title.dataset.role = 'position-title';
    title.textContent = t('position.panel.title');
    panel.appendChild(title);

    const hint = document.createElement('div');
    hint.className = 'bm-template-position-joystick-hint';
    hint.textContent = t('position.panel.hint');
    panel.appendChild(hint);

    // D-pad for pixel-exact nudges. It only shifts the preview coordinates, so - like dragging
    // and the inputs below - nothing is committed to the template until Apply.
    const dpad = document.createElement('div');
    dpad.className = 'bm-template-position-dpad';

    const dpadHint = document.createElement('div');
    dpadHint.className = 'bm-template-position-dpad-hint';
    dpadHint.dataset.role = 'position-dpad-hint';
    dpadHint.textContent = t('joystick.hint');
    dpad.appendChild(dpadHint);

    const center = document.createElement('div');
    center.className = 'bm-template-position-joystick-center';
    center.textContent = '•';
    dpad.appendChild(center);

    const nudgePreview = (event, dx, dy) => {
      event.preventDefault();
      if (!templatePositionPreviewCoords) return;
      const step = event.ctrlKey ? 10 : 1;
      const next = shiftTilePixelCoordsByPixels(templatePositionPreviewCoords, dx * step, dy * step);
      if (!next) {
        overlayMain.handleDisplayError('Failed to update position from joystick.');
        return;
      }
      setTemplatePositionPreviewCoords(next);
    };
    // Class names must stay literal strings - the CSS mangler cannot rewrite ones built at runtime.
    [
      ['up', 'bm-template-position-joystick-btn bm-template-position-joystick-up', '▲', 'joystick.moveUp', 0, -1],
      ['left', 'bm-template-position-joystick-btn bm-template-position-joystick-left', '▲', 'joystick.moveLeft', -1, 0],
      ['right', 'bm-template-position-joystick-btn bm-template-position-joystick-right', '▲', 'joystick.moveRight', 1, 0],
      ['down', 'bm-template-position-joystick-btn bm-template-position-joystick-down', '▲', 'joystick.moveDown', 0, 1],
    ].forEach(([direction, className, glyph, titleKey, dx, dy]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = className;
      button.dataset.role = `position-dpad-${direction}`;
      button.textContent = glyph;
      button.title = t(titleKey);
      button.addEventListener('click', (event) => nudgePreview(event, dx, dy));
      dpad.appendChild(button);
    });
    panel.appendChild(dpad);

    // Same four numbers as the main overlay, editable without leaving the positioning panel.
    const coordRow = document.createElement('div');
    coordRow.className = 'bm-template-position-coords';
    const applyPanelCoordInputs = () => {
      const inputs = getTemplatePositionPanelCoordInputs();
      if (inputs.length !== 4) return;
      const coords = normalizeTilePixelCoords(inputs.map((input) => input.value));
      if (!coords) return;
      // Keep the panel's own fields untouched so a half-typed value is not rewritten mid-edit.
      setTemplatePositionPreviewCoords(coords, { syncPanelInputs: false });
    };
    [
      ['tx', t('coords.placeholder.tx'), 2047],
      ['ty', t('coords.placeholder.ty'), 2047],
      ['px', t('coords.placeholder.px'), 999],
      ['py', t('coords.placeholder.py'), 999],
    ].forEach(([role, placeholder, max]) => {
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '0';
      input.max = String(max);
      input.step = '1';
      input.placeholder = placeholder;
      input.title = placeholder;
      input.dataset.role = `position-coord-${role}`;
      input.className = 'bm-template-position-coord';
      input.addEventListener('input', applyPanelCoordInputs);
      input.addEventListener('change', applyPanelCoordInputs);
      // Pasting all four at once into any of the fields fills the row and moves the template.
      input.addEventListener('paste', (event) => {
        const clipboardText = (event.clipboardData || window.clipboardData)?.getData('text');
        const parsed = parseTilePixelCoordsText(clipboardText);
        if (!parsed) return;
        event.preventDefault();
        const coords = normalizeTilePixelCoords(parsed);
        if (!coords) return;
        setTemplatePositionPanelCoordInputs(coords);
        setTemplatePositionPreviewCoords(coords, { syncPanelInputs: false });
      });
      coordRow.appendChild(input);
    });
    panel.appendChild(coordRow);

    const actionRow = document.createElement('div');
    actionRow.className = 'bm-template-position-actions';

    const applyButton = document.createElement('button');
    applyButton.type = 'button';
    applyButton.dataset.role = 'position-apply-btn';
    applyButton.textContent = t('position.panel.apply');
    applyButton.title = t('position.panel.applyTitle');
    applyButton.addEventListener('click', () => { void applyTemplatePositionEdit(); });
    actionRow.appendChild(applyButton);

    const cancelButton = document.createElement('button');
    cancelButton.type = 'button';
    cancelButton.dataset.role = 'position-cancel-btn';
    cancelButton.textContent = t('position.panel.cancel');
    cancelButton.title = t('position.panel.cancelTitle');
    cancelButton.addEventListener('click', () => { void cancelTemplatePositionEdit(); });
    actionRow.appendChild(cancelButton);

    panel.appendChild(actionRow);

    // Update in bot: a synced template's new position goes to the bot for everyone; a local
    // one is created there under a name that must not be taken (as a name or an alias).
    const botSection = botAccount.createPositionSection({
      getTarget: () => {
        const template = getActivePositionTemplate();
        if (!template || !templatePositionPreviewCoords) return null;
        const templateStore = templateManager.templatesJSON?.templates?.[template.storageKey] ?? {};
        if (isTemplateRemote(template)) {
          return {
            remote: true,
            key: template.storageKey,
            name: template.remoteName || templateStore.remoteName || template.displayName,
            coords: templatePositionPreviewCoords,
          };
        }
        return {
          remote: false,
          key: template.storageKey,
          suggestedName: templateStore.remoteDetached?.name || template.displayName || '',
          coords: templatePositionPreviewCoords,
          getLocalImage: async () => (await createTemplateImageBlob(template)).blob,
        };
      },
      onDone: (result) => commitBotPositionResult(result),
    });
    templatePositionBotSection = botSection;
    panel.appendChild(botSection.element);

    const downloadButton = document.createElement('button');
    downloadButton.type = 'button';
    downloadButton.textContent = 'Download Image';
    downloadButton.title = 'Download this template as an image.';
    downloadButton.style.border = '1px solid var(--bm-border-strong)';
    downloadButton.style.borderRadius = '6px';
    downloadButton.style.background = 'var(--bm-subtle-bg)';
    downloadButton.style.color = 'var(--bm-fg)';
    downloadButton.style.fontSize = '10px';
    downloadButton.style.lineHeight = '1.2';
    downloadButton.style.padding = '3px 5px';
    downloadButton.style.cursor = 'pointer';
    downloadButton.dataset.role = 'template-download-btn';
    panel.appendChild(downloadButton);

    const archiveTools = document.createElement('div');
    archiveTools.style.display = 'none';
    archiveTools.style.flexDirection = 'column';
    archiveTools.style.gap = '3px';
    const archiveButton = document.createElement('button');
    archiveButton.type = 'button';
    archiveButton.textContent = 'Archive Date...';
    archiveButton.title = 'Change date/version for this time-archive template.';
    archiveButton.style.border = '1px solid var(--bm-border-strong)';
    archiveButton.style.borderRadius = '6px';
    archiveButton.style.background = 'var(--bm-subtle-bg)';
    archiveButton.style.color = 'var(--bm-fg)';
    archiveButton.style.fontSize = '10px';
    archiveButton.style.lineHeight = '1.2';
    archiveButton.style.padding = '3px 5px';
    archiveButton.style.cursor = 'pointer';
    archiveButton.dataset.role = 'archive-edit-btn';
    const archiveMeta = document.createElement('div');
    archiveMeta.style.fontSize = '9px';
    archiveMeta.style.color = 'var(--bm-muted)';
    archiveMeta.style.textAlign = 'center';
    archiveMeta.style.whiteSpace = 'nowrap';
    archiveMeta.style.overflow = 'hidden';
    archiveMeta.style.textOverflow = 'ellipsis';
    archiveMeta.dataset.role = 'archive-meta';
    archiveTools.appendChild(archiveButton);
    archiveTools.appendChild(archiveMeta);
    panel.appendChild(archiveTools);

    archiveButton.addEventListener('click', async () => {
      if (!templatePositionEditStorageKey) return;
      const activeTemplate = (templateManager.templatesArray ?? [])
        .find((template) => template.storageKey === templatePositionEditStorageKey);
      if (!activeTemplate) {
        overlayMain.handleDisplayError('No active template selected for archive edit.');
        return;
      }
      const archiveMetaValue = getTemplateTimeArchiveMeta(activeTemplate);
      if (!archiveMetaValue) {
        overlayMain.handleDisplayError('This template is not a time-archive template.');
        return;
      }
      const bounds = resolveTemplateArchiveBounds(activeTemplate);
      if (!bounds) {
        overlayMain.handleDisplayError('Could not resolve template size for archive update.');
        return;
      }
      const result = await openArchiveTemplateBuilder({
        firstPoint: bounds.topLeft,
        secondPoint: bounds.bottomRight,
        overlayInstance: overlayMain,
        targetTemplate: activeTemplate,
      });
      if (result?.updated && result?.storageKey) {
        const nextTemplate = (templateManager.templatesArray ?? [])
          .find((template) => template.storageKey === String(result.storageKey));
        exitTemplatePositionEdit();
        if (nextTemplate) {
          await startTemplatePositionEdit(nextTemplate, { focusMap: false });
        } else {
          buildTemplateFilterList();
        }
      }
    });
    downloadButton.addEventListener('click', async () => {
      if (!templatePositionEditStorageKey) return;
      const activeTemplate = (templateManager.templatesArray ?? [])
        .find((template) => template.storageKey === templatePositionEditStorageKey);
      if (!activeTemplate) {
        overlayMain.handleDisplayError('No active template selected for download.');
        return;
      }
      try {
        const result = await runTask('status.task.download', { name: activeTemplate.displayName }, () => downloadTemplateImage(activeTemplate));
        overlayMain.handleDisplayStatus(`Downloaded "${activeTemplate.displayName}" as ${result.fileName}.`);
      } catch (error) {
        consoleWarn('Failed to download template image.', error);
        overlayMain.handleDisplayError(`Could not download template: ${error?.message || error}`);
      }
    });

    panel.style.display = 'none';
    document.body.appendChild(panel);
    window.addEventListener('resize', positionTemplateJoystickWindow);
    templatePositionJoystickWindow = panel;
    return panel;
  };
  // ------- Drag-to-position -------
  // The template is previewed as a full-colour, pixel-perfect ghost element floating over the
  // map. Dragging only moves that element, so no chunk rekeying, persistence or overlay
  // re-render happens until the user applies the position.
  const TEMPLATE_MAP_DRAG_MIN_HIT_PX = 14;
  /** Relative change in scale that counts as a genuine zoom during a drag. */
  const TEMPLATE_DRAG_SCALE_EPSILON = 1e-3;
  let templatePositionPreviewCoords = null;
  /** Slack around the viewport kept in the position preview's clip box, so the outline around
   * the template stays visible when an edge sits just off screen.
   * @since 0.90.2
   */
  const TEMPLATE_GHOST_CLIP_MARGIN_PX = 64;
  let templatePositionGhostElement = null;
  let templatePositionGhostImage = null;
  let templatePositionGhostUrl = null;
  let templatePositionGhostSize = null;
  let templatePositionGhostFrame = null;
  let templatePositionGhostToken = 0;
  const templateMapDragState = {
    active: false,
    pointerId: null,
    startClientX: 0,
    startClientY: 0,
    startCoords: null,
    pixelPerWplacePixel: 1,
  };
  /** After the bot accepted the positioning panel's "Update in bot": the same change here.
   * A moved remote template keeps syncing at its new place; a created one takes the bot's
   * name so the next sync adopts it as that remote template.
   * @since 0.87.164
   */
  const commitBotPositionResult = async ({ kind, template: botTemplate, coords }) => {
    const template = getActivePositionTemplate();
    if (!template || !coords) return;
    exitTemplatePositionEdit();
    const moved = await moveTemplateToCoords(template, coords, { allowRemote: kind === 'moved' });
    const templateStore = templateManager.templatesJSON?.templates?.[template.storageKey];
    if (kind === 'moved') {
      template.remoteCoords = coords;
      if (templateStore) templateStore.remoteCoords = coords;
    } else if (botTemplate?.name) {
      template.displayName = botTemplate.name;
      if (templateStore) templateStore.name = botTemplate.name;
      attachRemoteTemplate(template, botTemplate.name, coords);
      // An archive snapshot uploaded to the bot is a fixed image there: here it becomes an
      // ordinary synced template, no longer re-dated from the archive.
      if (getTemplateTimeArchiveMeta(template)) {
        template.timeArchiveMeta = null;
        if (templateStore) delete templateStore.timeArchiveMeta;
      }
    }
    await templateManager.storeTemplates();
    buildTemplateFilterList();
    if (!moved.ok) {
      overlayMain.handleDisplayError(moved.message || 'Failed to reposition template.');
      return;
    }
    overlayMain.handleDisplayStatus(kind === 'moved'
      ? t('templates.remoteMove.botDone', { name: template.displayName, coords: coords.join(', ') })
      : t(kind === 'replaced' ? 'bot.position.updatedExisting' : 'bot.position.created', { name: botTemplate?.name ?? template.displayName }));
  };
  const getActivePositionTemplate = () => {
    if (!templatePositionEditStorageKey) return null;
    return (templateManager.templatesArray ?? [])
      .find((template) => template.storageKey === templatePositionEditStorageKey) ?? null;
  };
  const getTemplateSizePixels = (template) => {
    const templateStore = templateManager.templatesJSON?.templates?.[template?.storageKey] ?? {};
    const width = Number(template?.imageWidth) || Number(templateStore.width) || 0;
    const height = Number(template?.imageHeight) || Number(templateStore.height) || 0;
    return (width > 0 && height > 0) ? { width, height } : null;
  };
  /** Screen rectangle (client coordinates) the preview currently covers.
   * @returns {{left: number, top: number, width: number, height: number} | null}
   * @since 0.90.1
   */
  const getTemplatePreviewScreenRect = () => {
    const coords = templatePositionPreviewCoords;
    const size = templatePositionGhostSize;
    if (!coords || !size) return null;
    const pixelPerWplacePixel = Number(getPixelPerWplacePixel());
    if (!Number.isFinite(pixelPerWplacePixel) || pixelPerWplacePixel <= 0) return null;
    const worldX = coords[0] * TEMPLATE_TILE_SIZE + coords[2];
    const worldY = coords[1] * TEMPLATE_TILE_SIZE + coords[3];
    // Tile [0, 0] plus an absolute world-pixel offset: the conversion only ever sums the two,
    // so this addresses any point on the canvas without having to re-split it into a tile.
    const geo = coordsTileCoordsToGeoCoords([0, 0], [worldX, worldY], false);
    const projected = projectGeoToScreen(geo[0], geo[1]);
    if (!projected) return null;
    const canvasRect = getMapCanvasElement()?.getBoundingClientRect();
    // Measure the extent by projecting the far corner as well instead of multiplying by the
    // camera scale: the two disagree at low zoom (MapLibre's own projection is what the map is
    // actually drawn with), which left the ghost smaller than the area it covers.
    const farGeo = coordsTileCoordsToGeoCoords(
      [0, 0],
      [worldX + size.width, worldY + size.height],
      false,
    );
    const farProjected = projectGeoToScreen(farGeo[0], farGeo[1]);
    const projectedWidth = farProjected ? farProjected.x - projected.x : NaN;
    const projectedHeight = farProjected ? farProjected.y - projected.y : NaN;
    // Crossing the antimeridian wraps the far corner behind the near one; fall back to the
    // camera scale there rather than collapsing the ghost.
    const usable = (value) => Number.isFinite(value) && value > 0;
    return {
      left: projected.x + (canvasRect?.left ?? 0),
      top: projected.y + (canvasRect?.top ?? 0),
      width: usable(projectedWidth) ? projectedWidth : size.width * pixelPerWplacePixel,
      height: usable(projectedHeight) ? projectedHeight : size.height * pixelPerWplacePixel,
    };
  };
  /** Screen pixels per wplace pixel, measured from the preview rectangle so it always matches
   * what the map is drawn with; falls back to the camera scale before the preview exists.
   * @returns {number}
   * @since 0.90.3
   */
  const getPreviewPixelPerWplacePixel = () => {
    const rect = getTemplatePreviewScreenRect();
    const width = templatePositionGhostSize?.width;
    if (rect && width > 0 && Number.isFinite(rect.width) && rect.width > 0) return rect.width / width;
    return Number(getPixelPerWplacePixel());
  };
  const isPointOnTemplatePreview = (clientX, clientY) => {
    const rect = getTemplatePreviewScreenRect();
    if (!rect) return false;
    // Tiny templates at low zoom would be impossible to grab without a minimum hit area.
    const padX = Math.max(0, (TEMPLATE_MAP_DRAG_MIN_HIT_PX - rect.width) / 2);
    const padY = Math.max(0, (TEMPLATE_MAP_DRAG_MIN_HIT_PX - rect.height) / 2);
    return clientX >= rect.left - padX
      && clientX <= rect.left + rect.width + padX
      && clientY >= rect.top - padY
      && clientY <= rect.top + rect.height + padY;
  };
  const isMapSurfaceElement = (target) => {
    if (!(target instanceof Element)) return false;
    if (target.closest('#bm-overlay, #bm-template-position-joystick, .bm-overlay, dialog, .bm-modal')) return false;
    return Boolean(target.closest('.maplibregl-canvas-container, canvas.maplibregl-canvas, .maplibregl-map'));
  };
  const updateTemplateMapDragCursor = () => {
    const canvas = getMapCanvasElement();
    if (!canvas) return;
    if (templateMapDragState.active) {
      canvas.style.cursor = 'grabbing';
    } else if (templatePositionEditStorageKey) {
      canvas.style.cursor = 'grab';
    } else if (canvas.style.cursor === 'grab' || canvas.style.cursor === 'grabbing') {
      canvas.style.cursor = '';
    }
  };
  /** Reposition the ghost to match the preview coordinates and the current camera.
   * @since 0.90.1
   */
  const syncTemplatePositionGhost = () => {
    const ghost = templatePositionGhostElement;
    const image = templatePositionGhostImage;
    if (!ghost) return;
    const rect = getTemplatePreviewScreenRect();
    if (!rect) {
      ghost.style.display = 'none';
      return;
    }
    // Zooming in scales the preview exponentially (~2^zoom / 4000 screen px per wplace pixel),
    // so at high zoom the full extent runs into the compositor's max texture size and the
    // browser starts smearing one stretched texture over the whole layer. Only ever lay out
    // the part that is actually on screen: the clip box stays viewport-sized while the image
    // inside it keeps its true size and is offset negatively, so nothing shifts visually.
    const viewWidth = window.innerWidth;
    const viewHeight = window.innerHeight;
    // A margin keeps the outline visible when an edge sits just past the viewport.
    const margin = TEMPLATE_GHOST_CLIP_MARGIN_PX;
    const clipLeft = Math.max(rect.left, -margin);
    const clipTop = Math.max(rect.top, -margin);
    const clipRight = Math.min(rect.left + rect.width, viewWidth + margin);
    const clipBottom = Math.min(rect.top + rect.height, viewHeight + margin);
    const clipWidth = clipRight - clipLeft;
    const clipHeight = clipBottom - clipTop;
    if (clipWidth <= 0 || clipHeight <= 0) {
      ghost.style.display = 'none';
      return;
    }
    ghost.style.display = '';
    ghost.style.transform = `translate3d(${clipLeft}px, ${clipTop}px, 0)`;
    ghost.style.width = `${clipWidth}px`;
    ghost.style.height = `${clipHeight}px`;
    // The outline used to sit on the image itself; now that the box is a viewport-sized clip it
    // would trace the screen instead of the template, so only draw the sides that survived the
    // clip and are therefore genuine template edges.
    const edge = (clipped, actual) => (Math.abs(clipped - actual) < 0.5 ? 1 : 0);
    const borderTop = edge(clipTop, rect.top);
    const borderLeft = edge(clipLeft, rect.left);
    ghost.style.borderTopWidth = `${borderTop}px`;
    ghost.style.borderLeftWidth = `${borderLeft}px`;
    ghost.style.borderRightWidth = `${edge(clipRight, rect.left + rect.width)}px`;
    ghost.style.borderBottomWidth = `${edge(clipBottom, rect.top + rect.height)}px`;
    if (image) {
      // Scale rather than resize: the image keeps its natural layout size (a few hundred px),
      // so deep zoom never produces a layout box beyond what the engine can represent, and the
      // magnification happens at raster time inside the clip.
      const scale = templatePositionGhostSize?.width
        ? rect.width / templatePositionGhostSize.width
        : 1;
      // Absolute offsets are measured from the padding box, so undo any border on those sides.
      const offsetX = rect.left - clipLeft - borderLeft;
      const offsetY = rect.top - clipTop - borderTop;
      image.style.transform = `translate3d(${offsetX}px, ${offsetY}px, 0) scale(${scale})`;
    }
  };
  /** Keep the ghost glued to the map while the camera pans or zooms.
   * @since 0.90.1
   */
  const startTemplatePositionGhostLoop = () => {
    if (templatePositionGhostFrame !== null) return;
    const tick = () => {
      if (!templatePositionGhostElement) {
        templatePositionGhostFrame = null;
        return;
      }
      syncTemplatePositionGhost();
      templatePositionGhostFrame = requestAnimationFrame(tick);
    };
    templatePositionGhostFrame = requestAnimationFrame(tick);
  };
  const destroyTemplatePositionGhost = () => {
    templatePositionGhostToken++;
    if (templatePositionGhostFrame !== null) {
      cancelAnimationFrame(templatePositionGhostFrame);
      templatePositionGhostFrame = null;
    }
    templatePositionGhostElement?.remove();
    templatePositionGhostElement = null;
    templatePositionGhostImage = null;
    templatePositionGhostSize = null;
    if (templatePositionGhostUrl) {
      URL.revokeObjectURL(templatePositionGhostUrl);
      templatePositionGhostUrl = null;
    }
  };
  /** Build the full-colour preview element for the template being positioned.
   * The real overlay (crosses/dots) is hidden while it is up.
   * @since 0.90.1
   */
  const createTemplatePositionGhost = async (template) => {
    destroyTemplatePositionGhost();
    const token = templatePositionGhostToken;
    const size = getTemplateSizePixels(template);
    if (!size) return false;
    // Set the size up front: hit-testing needs it even if the preview image cannot be built,
    // in which case dragging still works against the normal overlay.
    templatePositionGhostSize = size;
    let blob = null;
    try {
      ({ blob } = await createTemplateImageBlob(template));
    } catch (error) {
      consoleWarn('Could not build the full-colour position preview.', error);
      return false;
    }
    if (!blob || token !== templatePositionGhostToken) return false;
    // The clip box is what gets laid out and composited; the image inside is only ever scaled.
    const clip = document.createElement('div');
    clip.className = 'bm-template-position-ghost';
    const image = document.createElement('img');
    image.className = 'bm-template-position-ghost-image';
    image.draggable = false;
    image.alt = '';
    image.width = size.width;
    image.height = size.height;
    // Explicit px sizing as well: the attributes alone lose to any author rule on `img`.
    image.style.width = `${size.width}px`;
    image.style.height = `${size.height}px`;
    templatePositionGhostUrl = URL.createObjectURL(blob);
    image.src = templatePositionGhostUrl;
    clip.appendChild(image);
    document.body.appendChild(clip);
    templatePositionGhostElement = clip;
    templatePositionGhostImage = image;
    templatePositionGhostSize = size;
    // Hide the cross/dot overlay so only the true colours are visible while positioning.
    setTemplateSortIDLayersOpacity(template.sortID, 0);
    syncTemplatePositionGhost();
    startTemplatePositionGhostLoop();
    return true;
  };
  const setTemplatePositionPreviewCoords = (coords, { syncInputs = true, syncPanelInputs = true } = {}) => {
    const normalized = normalizeTilePixelCoords(coords);
    if (!normalized) return false;
    templatePositionPreviewCoords = normalized;
    if (syncInputs) setOverlayCoordsInputs(normalized);
    // Skipped only while the user is typing in the panel itself, so their caret is left alone.
    if (syncPanelInputs) setTemplatePositionPanelCoordInputs(normalized);
    syncTemplatePositionGhost();
    return true;
  };
  /** Move the preview to whatever the main overlay's four coordinate inputs currently hold.
   * No-op outside position-edit mode, so callers do not have to check.
   * @since 0.90.2
   */
  function syncTemplatePositionPreviewFromOverlayInputs() {
    if (!templatePositionEditStorageKey) return false;
    const coords = getOverlayCoordsFromInputsNormalized();
    if (!coords) return false;
    return setTemplatePositionPreviewCoords(coords, { syncInputs: false });
  }
  function endTemplateMapDrag() {
    if (!templateMapDragState.active) return;
    templateMapDragState.active = false;
    templateMapDragState.pointerId = null;
    templateMapDragState.startCoords = null;
    updateTemplateMapDragCursor();
  }
  const handleTemplateMapDragPointerDown = (event) => {
    if (!templatePositionEditStorageKey || !templatePositionPreviewCoords) return;
    if (event.button !== 0 || event.isPrimary === false) return;
    if (!isMapSurfaceElement(event.target)) return;
    if (!isPointOnTemplatePreview(event.clientX, event.clientY)) return;
    const pixelPerWplacePixel = Number(getPreviewPixelPerWplacePixel());
    if (!Number.isFinite(pixelPerWplacePixel) || pixelPerWplacePixel <= 0) return;
    templateMapDragState.active = true;
    templateMapDragState.pointerId = event.pointerId;
    templateMapDragState.startClientX = event.clientX;
    templateMapDragState.startClientY = event.clientY;
    templateMapDragState.startCoords = templatePositionPreviewCoords;
    templateMapDragState.pixelPerWplacePixel = pixelPerWplacePixel;
    // Keep the drag away from the map so it moves the template instead of the camera.
    event.preventDefault();
    event.stopPropagation();
    updateTemplateMapDragCursor();
  };
  const handleTemplateMapDragPointerMove = (event) => {
    if (!templateMapDragState.active) return;
    if (templateMapDragState.pointerId !== null && event.pointerId !== templateMapDragState.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    // Re-read the scale every move: zooming mid-drag (pinch, wheel) otherwise leaves the ratio
    // captured at pointerdown in place and the template drifts away from the cursor. Re-anchor
    // the gesture when it changes, so the already-applied movement is not reinterpreted at the
    // new scale and made to jump.
    // Only a real zoom counts as a change. The scale is measured from the projected preview
    // rectangle, so it jitters by tiny amounts as the template moves; re-anchoring on that
    // jitter threw away the sub-pixel remainder of every move and made dragging feel sticky.
    const liveScale = Number(getPreviewPixelPerWplacePixel());
    const scaleChanged = Number.isFinite(liveScale) && liveScale > 0
      && Math.abs(liveScale / templateMapDragState.pixelPerWplacePixel - 1) > TEMPLATE_DRAG_SCALE_EPSILON;
    if (scaleChanged) {
      templateMapDragState.pixelPerWplacePixel = liveScale;
      templateMapDragState.startClientX = event.clientX;
      templateMapDragState.startClientY = event.clientY;
      templateMapDragState.startCoords = templatePositionPreviewCoords;
    }
    const scale = templateMapDragState.pixelPerWplacePixel;
    const deltaX = Math.round((event.clientX - templateMapDragState.startClientX) / scale);
    const deltaY = Math.round((event.clientY - templateMapDragState.startClientY) / scale);
    const nextCoords = shiftTilePixelCoordsByPixels(templateMapDragState.startCoords, deltaX, deltaY);
    if (!nextCoords) return;
    setTemplatePositionPreviewCoords(nextCoords);
  };
  const handleTemplateMapDragPointerUp = (event) => {
    if (!templateMapDragState.active) return;
    if (templateMapDragState.pointerId !== null && event.pointerId !== templateMapDragState.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    endTemplateMapDrag();
  };
  window.addEventListener('pointerdown', handleTemplateMapDragPointerDown, true);
  window.addEventListener('pointermove', handleTemplateMapDragPointerMove, true);
  window.addEventListener('pointerup', handleTemplateMapDragPointerUp, true);
  window.addEventListener('pointercancel', handleTemplateMapDragPointerUp, true);
  // Typing coordinates by hand should move the preview too.
  Object.values(getOverlayCoordinateInputs()).forEach((input) => {
    input?.addEventListener('input', () => {
      if (!templatePositionEditStorageKey || templateMapDragState.active) return;
      const typedCoords = getOverlayCoordsFromInputsNormalized();
      if (typedCoords) setTemplatePositionPreviewCoords(typedCoords, { syncInputs: false });
    });
  });

  /** Enter position-edit mode for a template and focus the map on it.
   * @since 0.90.1
   */
  const startTemplatePositionEdit = async (template, { focusMap = true, initialCoords = null } = {}) => {
    if (!template) return false;
    const startCoords = normalizeTilePixelCoords(initialCoords ?? template.coords);
    if (!startCoords || !setOverlayCoordsInputs(startCoords)) {
      overlayMain.handleDisplayError('Unable to load template coordinates into inputs.');
      return false;
    }
    templatePositionEditStorageKey = template.storageKey;
    templatePositionPreviewCoords = startCoords;
    syncTemplatePositionJoystickWindow();
    setTemplatePositionPanelCoordInputs(startCoords);
    const size = getTemplateSizePixels(template);
    if (focusMap) {
      const focusCoords = resolveTemplateFocusCoords(startCoords, size?.width, size?.height) || startCoords;
      await teleportToTileCoords(focusCoords.slice(0, 2), focusCoords.slice(2, 4));
      applyTemplateFocusZoom(size?.width, size?.height);
    }
    const hasGhost = await createTemplatePositionGhost(template);
    buildTemplateFilterList();
    overlayMain.handleDisplayStatus(hasGhost
      ? `Positioning "${template.displayName}". Drag it on the map, then press the check mark to apply.`
      : `Positioning "${template.displayName}". Drag it on the map (preview unavailable).`);
    return true;
  };
  /** Tear down positioning mode without touching the template.
   * @since 0.90.1
   */
  const exitTemplatePositionEdit = () => {
    const template = getActivePositionTemplate();
    endTemplateMapDrag();
    destroyTemplatePositionGhost();
    if (template) setTemplateSortIDLayersOpacity(template.sortID, 1);
    templatePositionEditStorageKey = null;
    templatePositionPreviewCoords = null;
    syncTemplatePositionJoystickWindow();
  };
  /** Commit the previewed position. This is the only point where the (expensive)
   * chunk rekey, persist and overlay re-render happen.
   * @since 0.90.1
   */
  const applyTemplatePositionEdit = async () => {
    const template = getActivePositionTemplate();
    if (!template) return;
    const templateName = template.displayName;
    const targetCoords = templatePositionPreviewCoords;
    exitTemplatePositionEdit();
    if (!targetCoords) {
      buildTemplateFilterList();
      return;
    }
    const unchanged = normalizeTilePixelCoords(template.coords)?.join(',') === normalizeTilePixelCoords(targetCoords)?.join(',');
    if (isTemplateRemote(template) && !unchanged) {
      // Apply moves only this copy: the server would put a synced template straight back, so it
      // becomes local. "Update in bot" in the panel is the move for everyone that keeps it synced.
      detachRemoteTemplate(template);
    }
    const moveResult = await moveTemplateToCoords(template, targetCoords);
    if (!moveResult.ok) {
      overlayMain.handleDisplayError(moveResult.message || 'Failed to reposition template.');
      buildTemplateFilterList();
      return;
    }
    buildTemplateFilterList();
    overlayMain.handleDisplayStatus(moveResult.moved
      ? `Template "${templateName}" placed at ${targetCoords.join(', ')}.`
      : `Template "${templateName}" position unchanged.`);
  };
  /** Discard the previewed position. Nothing was committed, so this is free.
   * @since 0.90.1
   */
  const cancelTemplatePositionEdit = async () => {
    const template = getActivePositionTemplate();
    exitTemplatePositionEdit();
    if (template) {
      setOverlayCoordsInputs(template.coords);
      buildTemplateFilterList();
      overlayMain.handleDisplayStatus(`Canceled position edit for "${template.displayName}".`);
    }
  };
  const syncTemplatePositionJoystickWindow = () => {
    const panel = ensureTemplatePositionJoystickWindow();
    const archiveButton = panel.querySelector('[data-role="archive-edit-btn"]');
    const archiveMetaLabel = panel.querySelector('[data-role="archive-meta"]');
    const archiveTools = archiveButton?.parentElement ?? null;
    let isActive = Boolean(templatePositionEditStorageKey);
    let activeTemplate = null;
    if (isActive) {
      activeTemplate = (templateManager.templatesArray ?? [])
        .find((template) => template.storageKey === templatePositionEditStorageKey);
      if (!activeTemplate) {
        // Inline teardown: exitTemplatePositionEdit() would recurse back into this function.
        templatePositionEditStorageKey = null;
        templatePositionPreviewCoords = null;
        endTemplateMapDrag();
        destroyTemplatePositionGhost();
        isActive = false;
        activeTemplate = null;
      }
    }
    panel.style.display = isActive ? 'flex' : 'none';
    panel.classList.toggle('bm-template-position-joystick-active', isActive);
    const titleLabel = panel.querySelector('[data-role="position-title"]');
    if (titleLabel) {
      titleLabel.textContent = activeTemplate?.displayName
        ? `${t('position.panel.title')}: ${activeTemplate.displayName}`
        : t('position.panel.title');
    }
    if (!isActive) {
      endTemplateMapDrag();
    }
    updateTemplateMapDragCursor();
    templatePositionBotSection?.refresh();
    if (archiveTools && archiveButton && archiveMetaLabel) {
      if (!isActive || !activeTemplate) {
        archiveTools.style.display = 'none';
        archiveMetaLabel.textContent = '';
      } else {
        const archiveMeta = getTemplateTimeArchiveMeta(activeTemplate);
        if (!archiveMeta) {
          archiveTools.style.display = 'none';
          archiveMetaLabel.textContent = '';
        } else {
          archiveTools.style.display = 'flex';
          archiveMetaLabel.textContent = archiveMeta.archiveDate
            ? `${archiveMeta.archiveDate} (${archiveMeta.archiveVersion})`
            : archiveMeta.archiveVersion;
        }
      }
    }
    if (isActive) {
      applyOverlayVarsToFloatingElement(panel);
      positionTemplateJoystickWindow();
    }
  };
  syncTemplatePositionJoystickWindow();

  // ------- Drag & drop an image anywhere on the page to create + position a template -------
  let templateDropOverlay = null;
  let templateDropDepth = 0;
  let templateDropBusy = false;
  const dragEventHasImageFile = (event) => {
    const items = event.dataTransfer?.items;
    if (items?.length) {
      return Array.from(items).some((item) => item.kind === 'file'
        && (!item.type || item.type.startsWith('image/')));
    }
    return Array.from(event.dataTransfer?.types ?? []).includes('Files');
  };
  const ensureTemplateDropOverlay = () => {
    if (templateDropOverlay) return templateDropOverlay;
    const overlay = document.createElement('div');
    overlay.id = 'bm-template-drop-overlay';
    overlay.className = 'bm-template-drop-overlay';
    applyOverlayVarsToFloatingElement(overlay);
    const card = document.createElement('div');
    card.className = 'bm-template-drop-card';
    card.dataset.role = 'drop-card';
    card.textContent = t('drop.hint');
    overlay.appendChild(card);
    overlay.style.display = 'none';
    document.body.appendChild(overlay);
    templateDropOverlay = overlay;
    return overlay;
  };
  const setTemplateDropOverlayVisible = (visible) => {
    const overlay = ensureTemplateDropOverlay();
    if (visible) {
      applyOverlayVarsToFloatingElement(overlay);
      const card = overlay.querySelector('[data-role="drop-card"]');
      if (card) card.textContent = t('drop.hint');
    }
    overlay.style.display = visible ? 'flex' : 'none';
  };
  /** Tile/pixel coordinates under a screen point, falling back to the map centre.
   * @since 0.90.1
   */
  const resolveDropTargetCoords = (clientX, clientY) => {
    const canvasRect = getMapCanvasElement()?.getBoundingClientRect();
    let geo = null;
    if (canvasRect && Number.isFinite(clientX) && Number.isFinite(clientY)) {
      geo = unprojectScreenToGeo(clientX - canvasRect.left, clientY - canvasRect.top);
    }
    if (!geo) {
      try { geo = getCenterGeoCoords(); } catch (_) { geo = null; }
    }
    if (!geo) return null;
    const [coordsTile, coordsPixel] = coordsGeoCoordsToTileCoords(geo[0], geo[1]);
    return normalizeTilePixelCoords([coordsTile[0], coordsTile[1], coordsPixel[0], coordsPixel[1]]);
  };
  const handleTemplateImageDrop = async (file, clientX, clientY) => {
    if (templateDropBusy) {
      overlayMain.handleDisplayStatus('Template creation is already in progress.');
      return;
    }
    if (typeof runTemplateCreationFlowRef !== 'function') {
      overlayMain.handleDisplayError('Template creation is not ready yet.');
      return;
    }
    const dropCoords = resolveDropTargetCoords(clientX, clientY);
    if (!dropCoords) {
      overlayMain.handleDisplayError('Could not resolve map coordinates for the dropped image.');
      return;
    }
    if (!setOverlayCoordsInputs(dropCoords)) {
      overlayMain.handleDisplayError('Could not apply the drop coordinates.');
      return;
    }
    templateDropBusy = true;
    try {
      overlayMain.handleDisplayStatus(`Creating template from "${file.name}" at ${dropCoords.join(', ')}...`);
      const createdTemplate = await runTemplateCreationFlowRef({
        mode: TEMPLATE_CREATE_MODE_IMAGE,
        imageFile: file,
      });
      if (!createdTemplate) return;
      // Drag & drop reads as "put the image here", so centre the preview on the drop point
      // regardless of the configured anchor. Nothing is committed until the user applies.
      const size = getTemplateSizePixels(createdTemplate);
      const centeredCoords = size
        ? shiftTilePixelCoordsByPixels(
          dropCoords,
          -Math.floor(size.width / 2),
          -Math.floor(size.height / 2)
        )
        : null;
      // The template already sits where it was dropped, so keep the camera as-is.
      await startTemplatePositionEdit(createdTemplate, {
        focusMap: false,
        initialCoords: centeredCoords ?? dropCoords,
      });
    } catch (error) {
      consoleWarn('Failed to create template from a dropped image.', error);
      overlayMain.handleDisplayError(`Could not create template from the dropped image: ${error?.message || error}`);
    } finally {
      templateDropBusy = false;
    }
  };
  window.addEventListener('dragenter', (event) => {
    if (!dragEventHasImageFile(event)) return;
    event.preventDefault();
    templateDropDepth++;
    setTemplateDropOverlayVisible(true);
  }, true);
  window.addEventListener('dragover', (event) => {
    if (!dragEventHasImageFile(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  }, true);
  window.addEventListener('dragleave', (event) => {
    if (templateDropDepth === 0) return;
    templateDropDepth = Math.max(0, templateDropDepth - 1);
    if (templateDropDepth === 0) setTemplateDropOverlayVisible(false);
  }, true);
  window.addEventListener('drop', (event) => {
    const files = Array.from(event.dataTransfer?.files ?? []);
    const imageFile = files.find((file) => file.type.startsWith('image/'));
    templateDropDepth = 0;
    setTemplateDropOverlayVisible(false);
    if (!imageFile) return;
    event.preventDefault();
    event.stopPropagation();
    void handleTemplateImageDrop(imageFile, event.clientX, event.clientY);
  }, true);

  // countTemplateStatus calls this once per tile it finishes counting. Coalescing on rAF alone
  // still allows a full teardown/rebuild of both filter lists on every single frame during a
  // tile-refresh burst (e.g. right after a template toggle), which is far more often than anyone
  // can read. Throttle to a readable rate, with a guaranteed trailing run so the numbers always
  // settle on the true final values.
  const PROGRESS_UI_REFRESH_MIN_INTERVAL_MS = 250;
  let progressUiRefreshTimer = null;
  let progressUiRefreshLastAt = 0;
  const scheduleProgressUiRefresh = () => {
    if (progressUiRefreshTimer) return;
    const sinceLast = performance.now() - progressUiRefreshLastAt;
    const wait = Math.max(0, PROGRESS_UI_REFRESH_MIN_INTERVAL_MS - sinceLast);
    progressUiRefreshTimer = setTimeout(() => {
      progressUiRefreshTimer = null;
      requestAnimationFrame(() => {
        progressUiRefreshLastAt = performance.now();
        const progressSnapshot = profiler.measure('getOverallPerColorProgress', () => templateManager.getOverallPerColorProgress());
        profiler.measure('buildColorFilterList', () => buildColorFilterList(progressSnapshot));
        profiler.measure('buildTemplateFilterList', () => buildTemplateFilterList(progressSnapshot));
      });
    }, wait);
  };
  window.scheduleProgressUiRefresh = scheduleProgressUiRefresh;

  // One formatter for both lists: toLocaleString() looks its locale up again on every call.
  const countFormat = new Intl.NumberFormat();
  const buildColorFilterList = (progressSnapshot = null) => {
    const listContainer = document.querySelector('#bm-colorfilter-list');
    const toggleStatus = templateManager.getPaletteToggledStatus();
    const hideCompleted = templateManager.areCompletedColorsHidden();
    const hideLocked = templateManager.areLockedColorsHidden();
    listContainer.innerHTML = '';

    const { paletteSum, combinedProgress } = progressSnapshot ?? templateManager.getOverallPerColorProgress();

    if (!listContainer || !(Object.keys(paletteSum).length)) {
      if (listContainer) { listContainer.innerHTML = `<small>${t('colors.empty.none')}</small>`; }
      return;
    }

    const sortBy = templateManager.getSortBy();
    const sortByParts = sortBy.split('-');
    const keyFunction = sortByOptions[sortByParts[0]];

    const compareFunction = (
      sortByParts[1] === "asc" ?
        (a,b) => keyFunction(a) - keyFunction(b) :
        (a,b) => keyFunction(b) - keyFunction(a)
    );

    const paletteSumSorted = Object.entries(paletteSum)
      .map(([rgb, count]) => [rgb, combinedProgress[rgb]?.paintedAndEnabled ?? 0, count])
      .sort(compareFunction); // sort by frequency desc

    let hasColors = false;
    for (const [rgb, paintedCount, totalCount] of paletteSumSorted) {
      if (hideLocked && rgb === 'other') continue;
      if (hideCompleted && paintedCount === totalCount) continue;
      let row = document.createElement('div');
      row.style.display = 'flex';
      row.style.alignItems = 'center';
      row.style.gap = '6px';

      let swatch = document.createElement('div');
      swatch.style.width = '14px';
      swatch.style.height = '14px';
      swatch.style.border = '1px solid var(--bm-border-strong)';

      let colorName = '';
      let colorKey = '';
      const tMeta = rgbToMeta.get(rgb);
      // Special handling for "other" and "transparent"
      if (rgb === 'other') {
        swatch.style.background = '#888'; // Neutral color for "Other"
        colorName = t('colors.other');
        colorKey = "other";
      } else if (rgb === '#deface') {
        swatch.style.background = '#deface';
        colorName = t('colors.transparent');
        colorKey = "transparent";
      } else {
        const [r, g, b] = rgb.split(',').map(Number);
        swatch.style.background = `rgb(${r},${g},${b})`;
        try {
          if (tMeta && typeof tMeta.id === 'number') {
            if (hideLocked && !templateManager.isColorUnlocked(tMeta.id)) continue;
            const displayName = tMeta?.name || `rgb(${r},${g},${b})`;
            // const starLeft = tMeta.premium ? '★ ' : '';
            // colorName = `#${tMeta.id} ${starLeft}${displayName}`;
            if (tMeta.premium) {
              swatch.style.borderColor = "gold";
              swatch.style.boxShadow = "0 0 2px yellow";
            }
            colorName = `${displayName}`;
            colorKey = `${r},${g},${b}`;
          }
        } catch (ignored) {}
      }

      let label = document.createElement('span');
      label.style.fontSize = '12px';

      const remainingCount = Math.max(0, totalCount - paintedCount);
      if (sortByParts[0] === "remaining" || (hideCompleted && sortByParts[0] !== "painted")) {
        const remainingLabelText = countFormat.format(remainingCount);
        label.textContent = `${colorName} • ${remainingLabelText} ${t('colors.leftSuffix')}`;
      } else {
        const labelText = countFormat.format(totalCount);
        const paintedLabelText = countFormat.format(paintedCount);
        label.textContent = `${colorName} • ${paintedLabelText} / ${labelText}`;
      }

      if (templateManager.isProgressBarEnabled()) {
        const percentageProgress = paintedCount / (totalCount === 0 ? 1 : totalCount) * 100;
        row.style.background = `linear-gradient(to right, var(--rm-progress-fill, rgb(0, 128, 0, 0.8)) 0%, var(--rm-progress-fill, rgb(0, 128, 0, 0.8)) ${percentageProgress}%, transparent ${percentageProgress}%, transparent 100%)`;
      }

      const paletteEntry = combinedProgress[colorKey];
      // exampleCount rather than examplesEnabled.length: the list itself is built lazily, on click.
      const paletteExampleCount = paletteEntry?.exampleCount ?? 0;
      if (remainingCount > 0 && paletteExampleCount === 0 && colorKey !== 'other') continue;
      let currentIndex = 0;
      swatch.addEventListener('click', () => {
        // if ((paletteEntry?.examples?.length ?? 0) > 0) {
        if ((paletteEntry?.examplesEnabled?.length ?? 0) > 0) {
          // const examples = paletteEntry.examples;
          const examples = paletteEntry.examplesEnabled;
          // const exampleIndex = Math.floor(Math.random() * examples.length);
          const exampleIndex = currentIndex % examples.length;
          teleportToTileCoords(examples[exampleIndex][0], examples[exampleIndex][1]);
          ++currentIndex;
        }
      });
      // if ((paletteEntry?.examples?.length ?? 0) > 0) {
      if (paletteExampleCount > 0) {
        swatch.style["cursor"] = "pointer";
      };

      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      if (templateManager.isOnlyCurrentColorShown()) {
        toggle.checked = tMeta?.id === getCurrentColor();
        toggle.disabled = true;
      } else {
        toggle.checked = toggleStatus[rgb] ?? true;
      }
      toggle.addEventListener('change', () => {
        (templateManager.templatesArray ?? []).forEach(template => {
          if (!template?.colorPalette) return;
          if (template.colorPalette[rgb] !== undefined) {
            template.colorPalette[rgb].enabled = toggle.checked;
          }
        })
        overlayMain.handleDisplayStatus(`${toggle.checked ? 'Enabled' : 'Disabled'} ${rgb}`);
        syncToggleList();
        templateManager.createOverlayOnMapVisibleFirst();
        if (templateManager.isErrorMapShown() && templateManager.isErrorMapOnlyEnabledColorsShown()) {
          forceRefreshTiles();
        };
      });

      row.appendChild(toggle);
      row.appendChild(swatch);
      row.appendChild(label);
      listContainer.appendChild(row);
      hasColors = true;
    }
    if (!hasColors && listContainer) {
      if (hideLocked) {
        if (hideCompleted) {
          listContainer.innerHTML = `<small>${t('colors.empty.allOwnedCompleted')}</small>`;
        } else {
          listContainer.innerHTML = `<small>${t('colors.empty.remainingLocked')}</small>`;
        }
      } else { // hideCompleted
        listContainer.innerHTML = `<small>${t('colors.empty.allCompleted')}</small>`;
      }
    }
  };
  window.buildColorFilterList = buildColorFilterList;

  // Disarms whichever template row currently shows its inline delete confirmation. At most one row
  // is ever armed, and it must be cleared when the list is rebuilt — otherwise the row's document
  // level keydown/pointerdown listeners outlive the DOM node they belong to.
  let armedDeleteDisarm = null;

  /** Added by name and not in a stream the user follows: shown as the user's own pick, outside the streams. */
  const isStandaloneRemote = (template, store = {}) => {
    if (!(template?.remoteManual === true || store.remoteManual === true)) return false;
    if (store.remoteListed !== true) return true;
    const followed = templateManager.getTemplateSyncStreams();
    return !followed.includes('all') && !followed.includes(getTemplateRemoteStream(template));
  };
  // The template just added: {key, since}. The list is rebuilt several times right after an add, so
  // every rebuild within TEMPLATE_REVEAL_MS shows its row again.
  const TEMPLATE_REVEAL_MS = 2500;
  let revealedTemplate = null;
  const showRevealedTemplate = () => {
    if (!revealedTemplate) return;
    const elapsed = performance.now() - revealedTemplate.since;
    if (elapsed > TEMPLATE_REVEAL_MS) { revealedTemplate = null; return; }
    const template = (templateManager.templatesArray ?? []).find((entry) => entry.storageKey === revealedTemplate.key);
    const list = document.querySelector('#bm-templatefilter-list');
    const row = template && list?.querySelector(`[data-sort-id="${template.sortID}"]`);
    if (!row) return;
    for (let node = row.parentElement; node && node.id !== 'bm-overlay'; node = node.parentElement) {
      if (node.tagName === 'DETAILS') node.open = true;
    }
    // The list, then whatever it scrolls in: on phones the whole panel scrolls, and the list can be
    // below its edge.
    for (let box = list; box; box = box.id === 'bm-overlay' ? null : box.parentElement) {
      if (box.scrollHeight <= box.clientHeight || !/auto|scroll/.test(getComputedStyle(box).overflowY)) continue;
      const view = box.getBoundingClientRect();
      const rowBox = row.getBoundingClientRect();
      if (box !== list && rowBox.top >= view.top && rowBox.bottom <= view.bottom) continue;
      box.scrollTop += rowBox.top - view.top - (view.height - rowBox.height) / 2;
    }
    row.classList.add('rm-template-added');
    row.style.animationDelay = `${-Math.round(elapsed)}ms`;
    // Never out of a field the user has moved on to.
    if (!document.activeElement?.matches('input:not([type="checkbox"]), textarea, [contenteditable="true"]')) {
      row.querySelector('input[type="checkbox"]')?.focus({ preventScroll: true });
    }
  };
  /** Scrolls the list to a template the user has just added, and marks its row for a moment. */
  window.bmRevealTemplate = (template) => {
    if (!template?.storageKey) return;
    revealedTemplate = { key: template.storageKey, since: performance.now() };
    buildTemplateFilterList();
  };
  const buildTemplateFilterList = (progressSnapshot = null) => {
    ext.onTemplateListBuild({ progressSnapshot, host: hostContext });
    armedDeleteDisarm?.();
    const listContainer = document.querySelector('#bm-templatefilter-list');
    consoleLog(templateManager);
    if (templateManager.templatesArray?.length === 0) {
      exitTemplatePositionEdit();
      if (listContainer) { listContainer.innerHTML = `<small>${t('templates.empty')}</small>`; }
      return;
    }
    const activePositionTemplate = templatePositionEditStorageKey
      ? (templateManager.templatesArray ?? []).find((template) => template.storageKey === templatePositionEditStorageKey)
      : null;
    if (templatePositionEditStorageKey && !activePositionTemplate) {
      exitTemplatePositionEdit();
    }

    // Rows out of sight are not laid out (overlayModern.css). Each new row starts at the height of the
    // one it replaces, or a scrolled list would jump on every refresh.
    const rowHeights = new Map([...listContainer.querySelectorAll('[data-sort-id]')]
      .map((row) => {
        const style = getComputedStyle(row);
        const frame = ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth']
          .reduce((sum, side) => sum + (parseFloat(style[side]) || 0), 0);
        return [row.dataset.sortId, row.getBoundingClientRect().height - frame];
      }));
    listContainer.innerHTML = '';
      const entries = templateManager.templatesArray;
      const entriesIndexed = entries.map((t, idx) => ({ t, idx }));
      entriesIndexed.sort((a, b) => {
        const aStore = templateManager.templatesJSON?.templates?.[a.t.storageKey] ?? {};
        const bStore = templateManager.templatesJSON?.templates?.[b.t.storageKey] ?? {};
        const aStoreRemote = aStore.remote === true;
        const bStoreRemote = bStore.remote === true;
        const aIsRemote = a.t.isRemote === true || aStoreRemote;
        const bIsRemote = b.t.isRemote === true || bStoreRemote;
        const aTop = normalizeFlag(a.t.remoteToTop) || normalizeFlag(aStore.remoteToTop);
        const bTop = normalizeFlag(b.t.remoteToTop) || normalizeFlag(bStore.remoteToTop);
        // Manually added remote templates are the user's own picks, so they keep the local
        // insertion order instead of being sorted into the server-ordered remote block.
        const aManual = isStandaloneRemote(a.t, aStore);
        const bManual = isStandaloneRemote(b.t, bStore);
        const aGroup = aTop ? 0 : ((aIsRemote && !aManual) ? 2 : 1);
        const bGroup = bTop ? 0 : ((bIsRemote && !bManual) ? 2 : 1);
        if (aGroup !== bGroup) return aGroup - bGroup;
        if (aGroup === 1) return a.idx - b.idx;
        const aOrder = normalizeRemoteOrder(
          Number.isFinite(a.t.remoteOrder) ? a.t.remoteOrder : aStore.remoteOrder
        );
        const bOrder = normalizeRemoteOrder(
          Number.isFinite(b.t.remoteOrder) ? b.t.remoteOrder : bStore.remoteOrder
        );
        const aOrderValue = aOrder === null ? Number.MAX_SAFE_INTEGER : aOrder;
        const bOrderValue = bOrder === null ? Number.MAX_SAFE_INTEGER : bOrder;
        if (aOrderValue !== bOrderValue) return aOrderValue - bOrderValue;
        return a.idx - b.idx;
      });
      const rootLevelEntries = [];
      const streamEntryGroups = new Map();
      const streamGroupContainers = new Map();
      const ensureStreamGroupContainer = (streamName, count = 0) => {
        const normalizedStream = normalizeTemplateRemoteStream(streamName);
        if (normalizedStream === DEFAULT_REMOTE_TEMPLATE_STREAM) {
          return listContainer;
        }
        if (streamGroupContainers.has(normalizedStream)) {
          return streamGroupContainers.get(normalizedStream);
        }
        const details = document.createElement('details');
        details.open = true;
        details.style.border = '1px solid var(--bm-border)';
        details.style.borderRadius = '6px';
        details.style.padding = '4px 6px';
        details.style.background = 'var(--bm-panel-bg, transparent)';

        const summary = document.createElement('summary');
        summary.textContent = count > 0
          ? t('templates.streamGroup', { stream: normalizedStream, count })
          : normalizedStream;
        summary.style.cursor = 'pointer';
        summary.style.fontSize = '12px';
        summary.style.fontWeight = '600';
        summary.style.textTransform = 'lowercase';

        const body = document.createElement('div');
        body.style.display = 'flex';
        body.style.flexDirection = 'column';
        body.style.gap = '4px';
        body.style.padding = '4px 0 0 12px';

        details.appendChild(summary);
        details.appendChild(body);
        listContainer.appendChild(details);
        streamGroupContainers.set(normalizedStream, body);
        return body;
      };
      for (const entry of entriesIndexed) {
        const template = entry.t;
        const templateStore = template?.storageKey
          ? (templateManager.templatesJSON?.templates?.[template.storageKey] ?? {})
          : {};
        const isRemote = isTemplateRemote(template);
        const remoteStream = isRemote ? getTemplateRemoteStream(template) : DEFAULT_REMOTE_TEMPLATE_STREAM;
        // Templates added by name aren't part of a stream's roster — the stream is just where the
        // name happened to resolve — so they belong at root level, not inside a stream folder.
        const isManualRemote = isStandaloneRemote(template, templateStore);
        if (!isRemote || isManualRemote || remoteStream === DEFAULT_REMOTE_TEMPLATE_STREAM) {
          rootLevelEntries.push(entry);
          continue;
        }
        if (!streamEntryGroups.has(remoteStream)) {
          streamEntryGroups.set(remoteStream, []);
        }
        streamEntryGroups.get(remoteStream).push(entry);
      }
      const entriesToRender = [
        ...rootLevelEntries,
        ...[...streamEntryGroups.keys()]
          .sort((a, b) => a.localeCompare(b))
          .flatMap((stream) => streamEntryGroups.get(stream) ?? []),
      ];
      const templateEnabledState = Object.fromEntries(
        (templateManager.templatesArray ?? []).map(t => [t.storageKey, t.enabled ?? true])
      );
      const {
        paletteSum: paletteSumForTemplateList,
        combinedProgress: combinedProgressForTemplateList,
      } = progressSnapshot ?? templateManager.getOverallPerColorProgress();
      const phantomColorKeys = new Set();
      Object.entries(paletteSumForTemplateList).forEach(([rgb, totalCount]) => {
        if (rgb === 'other') return;
        const paintedCount = Number(combinedProgressForTemplateList[rgb]?.paintedAndEnabled ?? 0);
        const remainingCount = Math.max(0, (Number(totalCount) || 0) - paintedCount);
        const exampleCount = Number(combinedProgressForTemplateList[rgb]?.exampleCount ?? 0);
        if (remainingCount > 0 && exampleCount === 0) {
          phantomColorKeys.add(rgb);
        }
      });
      // Use incremental running totals — O(templates) instead of O(tiles × templates).
      const combinedTemplate = {};
      const runningTemplate = templateManager._runningTemplate;
      for (const storageKey in runningTemplate) {
        if (templateEnabledState[storageKey] === false) continue;
        const data = runningTemplate[storageKey];
        const palette = {};
        for (const rgb in data.palette) {
          const v = Number(data.palette[rgb]) || 0;
          if (v !== 0) palette[rgb] = v;
        }
        combinedTemplate[storageKey] = { painted: Math.max(0, data.painted), palette };
      }

      for (const entry of entriesToRender) {
        const template = entry.t;
      const templateName = template["displayName"];
      const templateStore = templateManager.templatesJSON?.templates?.[template.storageKey] ?? {};
      const isRemote = isTemplateRemote(template);
      const remoteStream = isRemote ? getTemplateRemoteStream(template) : DEFAULT_REMOTE_TEMPLATE_STREAM;
      const timeArchiveMeta = getTemplateTimeArchiveMeta(template);
      const storedWidth = Number(templateStore.width);
      const storedHeight = Number(templateStore.height);
      const imageWidth = Number.isFinite(Number(template.imageWidth)) ? Number(template.imageWidth) : storedWidth;
      const imageHeight = Number.isFinite(Number(template.imageHeight)) ? Number(template.imageHeight) : storedHeight;
      const isPositionEditing = templatePositionEditStorageKey === template.storageKey;
      let row = document.createElement('div');
      row.dataset.sortId = String(template.sortID);
      const rowHeight = rowHeights.get(row.dataset.sortId);
      if (rowHeight) row.style.setProperty('--rm-row-height', `${rowHeight}px`);
      if (template.autoDisabled === true) row.title = t('templates.offscreenTitle');
      row.style.display = 'flex';
      row.style.alignItems = 'center';
      row.style.gap = '6px';

      let removeButton = document.createElement('a');
      removeButton.className = 'bm-icon-link';
      removeButton.title = t('templates.removeTitle');
      removeButton.innerHTML = uiIcon('trash');
      removeButton.style.fontSize = '12px';

      // Inline two-step confirm, in place of a native confirm(). The confirmation appears where the
      // cursor already is instead of at the top of the browser window, it is localized like the rest
      // of the UI, and it cannot be suppressed — Chrome's "prevent additional dialogs" checkbox makes
      // confirm() return false forever, which would silently break deletion entirely.
      // Anchor so the confirmation can be positioned directly beneath the trash icon. Absolute, not
      // fixed: the overlay sets will-change:transform, making it a containing block, so a fixed
      // popover would anchor to the overlay rather than the viewport.
      const deleteAnchor = document.createElement('span');
      deleteAnchor.className = 'bm-delete-anchor';

      const confirmWrap = document.createElement('span');
      confirmWrap.className = 'bm-delete-confirm';
      const confirmYes = document.createElement('a');
      confirmYes.className = 'bm-icon-link bm-delete-confirm-yes';
      confirmYes.textContent = '✓';
      confirmYes.title = t('templates.removeConfirmYes');
      const confirmNo = document.createElement('a');
      confirmNo.className = 'bm-icon-link bm-delete-confirm-no';
      confirmNo.textContent = '✕';
      confirmNo.title = t('templates.removeConfirmNo');
      confirmWrap.append(confirmYes, confirmNo);

      const disarmDelete = () => {
        confirmWrap.classList.remove('bm-delete-confirm-armed');
        removeButton.style.display = '';
        row.classList.remove('bm-template-row-danger');
        if (armedDeleteDisarm === disarmDelete) armedDeleteDisarm = null;
        clearTimeout(disarmTimer);
        document.removeEventListener('keydown', onDeleteKeydown, true);
        document.removeEventListener('pointerdown', onOutsidePointerDown, true);
      };
      let disarmTimer = null;
      const onDeleteKeydown = (event) => { if (event.key === 'Escape') disarmDelete(); };
      const onOutsidePointerDown = (event) => {
        if (!deleteAnchor.contains(event.target)) disarmDelete();
      };

      removeButton.onclick = () => {
        // Only one row armed at a time, so a stray click can never hit a confirm the user forgot about.
        armedDeleteDisarm?.();
        removeButton.style.display = 'none';
        confirmWrap.classList.add('bm-delete-confirm-armed');
        row.classList.add('bm-template-row-danger');
        armedDeleteDisarm = disarmDelete;
        // Auto-disarm so the list never sits in a destructive-looking state indefinitely.
        disarmTimer = setTimeout(disarmDelete, 5000);
        document.addEventListener('keydown', onDeleteKeydown, true);
        document.addEventListener('pointerdown', onOutsidePointerDown, true);
      };
      confirmNo.onclick = disarmDelete;
      confirmYes.onclick = () => {
        disarmDelete();
        templateManager.deleteTemplate(template?.storageKey);
      };

      let teleportButton = document.createElement('a');
      teleportButton.className = 'bm-icon-link';
      teleportButton.title = t('templates.teleportTitle');
      teleportButton.innerHTML = uiIcon('teleport');
      teleportButton.style.fontSize = '12px';
      teleportButton.onclick = () => {
        teleportToTileCoords(template.coords.slice(0, 2), template.coords.slice(2, 4));
      }

      let positionButton = document.createElement('a');
      positionButton.className = 'bm-icon-link bm-template-position-button';
      positionButton.title = isPositionEditing
        ? t('templates.position.apply')
        : (isRemote ? t('templates.position.adjustRemote') : t('templates.position.adjust'));
      positionButton.innerHTML = uiIcon(isPositionEditing ? 'check' : 'move');
      positionButton.style.fontSize = '12px';
      positionButton.onclick = async () => {
        if (templatePositionEditStorageKey !== template.storageKey) {
          await startTemplatePositionEdit(template);
          return;
        }
        await applyTemplatePositionEdit();
      };
      positionButton.addEventListener('contextmenu', (event) => {
        if (templatePositionEditStorageKey !== template.storageKey) return;
        event.preventDefault();
        void cancelTemplatePositionEdit();
      });

	        let label = document.createElement('span');
	        label.style.fontSize = '12px';
	        const paletteEntries = template?.colorPalette ? Object.entries(template.colorPalette) : [];
	        const paletteTotal = paletteEntries.length
	          ? paletteEntries.reduce((sum, [, meta]) => sum + (Number(meta?.count) || 0), 0)
	          : 0;
	        const paletteFilteredTotal = paletteEntries.length
	          ? paletteEntries.reduce((sum, [rgb, meta]) => (
	            phantomColorKeys.has(rgb) ? sum : sum + (Number(meta?.count) || 0)
	          ), 0)
	          : 0;
	        const totalFallback = Number(template.requiredPixelCount ?? template.pixelCount ?? paletteTotal) || 0;
	        const totalCount = paletteEntries.length ? paletteFilteredTotal : totalFallback;
	        const totalLabelText = countFormat.format(totalCount);

	        const isHighlighted = normalizeFlag(template.remoteHighlighted) || normalizeFlag(templateStore.remoteHighlighted);
	        const templatePaintedPalette = combinedTemplate[template.storageKey]?.palette || {};
	        const filledByFilteredPalette = paletteEntries.length
	          ? paletteEntries.reduce((sum, [rgb, meta]) => {
	            if (phantomColorKeys.has(rgb)) return sum;
	            const expectedCount = Number(meta?.count) || 0;
	            const paintedCountForColor = Number(templatePaintedPalette[rgb]) || 0;
	            return sum + Math.min(expectedCount, paintedCountForColor);
	          }, 0)
	          : 0;
	        const filledRaw = Number(combinedTemplate[template.storageKey]?.painted ?? 0);
	        const filledBase = paletteEntries.length ? filledByFilteredPalette : (Number.isFinite(filledRaw) ? filledRaw : 0);
	        const filledCount = Math.max(0, Math.min(totalCount, filledBase));
	        const filledLabelText = `${countFormat.format(filledCount)}`;
	        const remainingCount = Math.max(0, totalCount - filledCount);
        const remainingLabelText = `${countFormat.format(remainingCount)}`;
        const showRemaining = templateManager.isTemplateListRemainingEnabled();
        const shouldShowCount = !showRemaining || template.enabled;
        const renameElement = document.createElement('span');
        renameElement.textContent = templateName;
        renameElement.className = "bm-templatename";
        renameElement.style.cursor = isRemote ? 'not-allowed' : 'text';
        renameElement.title = isRemote ? t('templates.rename.cannotRemote') : t('templates.rename.click');
        renameElement.addEventListener('click', () => {
        if (isRemote) {
          overlayMain.handleDisplayStatus('Remote templates cannot be renamed.');
          return;
        }
        if (renameElement.dataset.editing === 'true') { return; }
        renameElement.dataset.editing = 'true';
        const currentName = template["displayName"];
        const input = document.createElement('input');
        input.type = 'text';
        input.value = currentName;
        input.className = 'bm-template-rename-input';
        let finished = false;
        const finish = (shouldSave) => {
          if (finished) { return; }
          finished = true;
          const nextName = input.value.trim();
          label.replaceChild(renameElement, input);
          renameElement.dataset.editing = '';
          if (!shouldSave || !nextName || nextName === currentName) { return; }
          template["displayName"] = nextName;
          renameElement.textContent = nextName;
          try {
            const templateJSON = templateManager.templatesJSON?.templates?.[template.storageKey];
            if (templateJSON) {
              templateJSON.name = nextName;
              templateManager.storeTemplates();
            }
          } catch (_) {}
          buildTemplateFilterList();
        };
        label.replaceChild(input, renameElement);
        input.focus();
        input.select();
        input.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            finish(true);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            finish(false);
          }
        });
        input.addEventListener('blur', () => finish(true));
      });
        if (isRemote) {
          row.classList.add('bm-template-remote');
          // The root group is its own thing: its rows carry just the Ruspix icon, since it already
          // implies remote. Manual adds are the user's own picks rather than part of the stream's
          // roster, so they stay plain remote.
          const isManualRemote = isStandaloneRemote(template, templateStore);
          const isRootGroup = remoteStream === DEFAULT_REMOTE_TEMPLATE_STREAM && !isManualRemote;
          const badge = document.createElement(isRootGroup ? 'img' : 'span');
          badge.className = isRootGroup ? 'bm-root-badge' : 'bm-remote-mark';
          if (isRootGroup) {
            badge.src = RUSPIX_ICON;
            badge.alt = badge.title = t('templates.badgeRoot');
            badge.draggable = false;
          } else {
            badge.innerHTML = uiIcon('cloud');
            badge.title = t('templates.remoteTitle');
            badge.setAttribute('role', 'img');
            badge.setAttribute('aria-label', badge.title);
          }
          label.appendChild(badge);
        }
        if (timeArchiveMeta) {
          const archiveBadge = document.createElement('span');
          archiveBadge.className = 'bm-remote-badge bm-archive-badge';
          archiveBadge.textContent = t('templates.badgeArchive');
          archiveBadge.title = timeArchiveMeta.regionName
            ? t('templates.archiveTitle.region', {
              region: timeArchiveMeta.regionName,
              date: timeArchiveMeta.archiveDate || timeArchiveMeta.archiveVersion,
              version: timeArchiveMeta.archiveVersion,
            })
            : (
              timeArchiveMeta.archiveDate
                ? t('templates.archiveTitle.date', {
                  date: timeArchiveMeta.archiveDate,
                  version: timeArchiveMeta.archiveVersion,
                })
                : t('templates.archiveTitle.version', { version: timeArchiveMeta.archiveVersion })
            );
          label.appendChild(archiveBadge);
        }
        if (isHighlighted) {
          row.classList.add('bm-template-highlight');
        }
      if (isPositionEditing) {
        row.classList.add('bm-template-position-editing');
      }
      label.appendChild(renameElement);
      if (shouldShowCount) {
        const countSpan = document.createElement('span');
        countSpan.className = 'bm-template-count';
        countSpan.textContent = showRemaining
          ? t('templates.count.left', { count: remainingLabelText })
          : ` • ${filledLabelText} / ${totalLabelText}`;
        label.appendChild(countSpan);
      }

      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      // Off only for being off-screen: ticked in intent, shown as a dash. Clicking the dash unticks
      // it, which the viewport won't undo; clicking again turns the template on for good (keepOn).
      toggle.checked = templateManager.isTemplateUserEnabled(template);
      toggle.indeterminate = template.autoDisabled === true;
      // Hovering the checkbox is a strong hint the user is about to enable it. Start extracting
      // samples for the visible tiles now so the render has less to do once the click lands.
      toggle.addEventListener('pointerenter', () => {
        if (templateManager.isTemplateUserEnabled(template)) return;
        try { templateManager.prewarmTemplateVisibleTiles(template); } catch (_) {}
      });
      toggle.addEventListener('change', async () => {
        template.enabled = toggle.checked;
        template.autoDisabled = false;
        // A manual choice: unticked stays off even when in view, and one ticked while off-screen
        // stays on until unticked. Ticked in view, it is left to the viewport.
        const visiblePrefixes = templateManager.isOffscreenCullingOn() ? templateManager.getVisibleTilePrefixes() : null;
        template.keepOn = toggle.checked && !!visiblePrefixes?.size
          && !templateManager.isTemplateInPrefixes(template, visiblePrefixes);
        markOffscreenTemplateRows();
        row.classList.toggle('bm-template-inactive', !toggle.checked);
        if (row.title === t('templates.offscreenTitle')) row.removeAttribute('title');
        overlayMain.handleDisplayStatus(
          toggle.checked
            ? `Enabled ${templateName}. Rendering visible crosses...`
            : `Disabled ${templateName}`
        );
        templateManager.clearTileProgress(template);
        syncToggleList({ deferPersist: true });

        // Crosses first. They are their own map layers, so nothing below is needed to show them.
        if (toggle.checked) {
          // Show existing layers instantly, then refresh to catch any newly-visible tiles.
          // If the mounted layers were rendered with the settings still in effect, they are
          // already correct — skipExisting then limits the render to tiles that aren't mounted
          // yet (e.g. the user panned somewhere new while this template was off).
          setTemplateSortIDLayersOpacity(template.sortID, 1);
          const layersStillValid = templateManager.isOverlaySortIDFresh(template.sortID);
          // Visible tiles only. A full mount would create a map source + raster layer for every
          // tile of the template, including off-screen ones, and MapLibre pays for each of those
          // on every rendered frame — that is what makes panning stutter after enabling. The
          // moveend/zoomend handler prunes back to visible anyway, so the off-screen layers get
          // thrown away at the first pan regardless; rendering them is cost with no payoff.
          await templateManager.createOverlayOnMapVisibleOnly(template.sortID, {
            skipExisting: layersStillValid,
          });
        } else {
          // Hide layers without removing them — re-enable is then instant (no re-registration)
          setTemplateSortIDLayersOpacity(template.sortID, 0);
        }

        // Counters and the error map only. countTemplateStatus decodes and scans every visible
        // wplace tile on the main thread, so it runs after the crosses are up rather than
        // competing with them. The total count also changed from clearTileProgress, and that may
        // involve a template outside the current view, so both lists need a refresh.
        forceRefreshTiles();
        scheduleProgressUiRefresh();
      });

      row.appendChild(toggle);
      deleteAnchor.appendChild(removeButton);
      deleteAnchor.appendChild(confirmWrap);
      row.appendChild(deleteAnchor);
      row.appendChild(teleportButton);
      row.appendChild(positionButton);
      row.appendChild(label);
      // Mirrors the grouping pass above: manual adds stay at root level.
      const isManualRemoteRow = isStandaloneRemote(template, templateStore);
      const targetContainer = isRemote && !isManualRemoteRow && remoteStream !== DEFAULT_REMOTE_TEMPLATE_STREAM
        ? ensureStreamGroupContainer(remoteStream, streamEntryGroups.get(remoteStream)?.length ?? 0)
        : listContainer;
      targetContainer.appendChild(row);
    }
    syncTemplatePositionJoystickWindow();
    markOffscreenTemplateRows();
    showRevealedTemplate();
  };
  window.buildTemplateFilterList = buildTemplateFilterList;

  const parseBooleanLike = (value) => {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') {
      if (value === 1) return true;
      if (value === 0) return false;
    }
    const normalizedValue = String(value ?? '').trim().toLowerCase();
    if (['true', '1', 'yes', 'on', 'enable', 'enabled'].includes(normalizedValue)) return true;
    if (['false', '0', 'no', 'off', 'disable', 'disabled'].includes(normalizedValue)) return false;
    return null;
  };

  // Exposed through hostContext; buildOverlayMain owns this closure.
  const findTemplatesByNames = (templateNames) => {
    const safeNames = Array.isArray(templateNames) ? templateNames : [];
    const uniqueNames = [...new Set(
      safeNames
        .map((templateName) => String(templateName ?? '').trim())
        .filter(Boolean)
    )];
    const matches = [];
    const missing = [];
    uniqueNames.forEach((templateName) => {
      const lookup = templateName.toLowerCase();
      const foundTemplates = (templateManager.templatesArray ?? []).filter((template) => {
        const candidates = [
          template?.displayName,
          template?.remoteName,
          template?.storageKey,
        ];
        return candidates.some((candidate) => String(candidate ?? '').trim().toLowerCase() === lookup);
      });
      if (!foundTemplates.length) {
        missing.push(templateName);
        return;
      }
      foundTemplates.forEach((template) => {
        if (!matches.includes(template)) {
          matches.push(template);
        }
      });
    });
    return { matches, missing };
  };
  hostContext.findTemplatesByNames = findTemplatesByNames;

  const getRusMarbleColorEntries = (progressSnapshot = null, options = {}) => {
    const visibleOnly = options?.visibleOnly === true;
    const toggleStatus = templateManager.getPaletteToggledStatus();
    const hideCompleted = templateManager.areCompletedColorsHidden();
    const hideLocked = templateManager.areLockedColorsHidden();
    const { paletteSum, combinedProgress } = progressSnapshot ?? templateManager.getOverallPerColorProgress();
    const sortBy = templateManager.getSortBy();
    const sortByParts = sortBy.split('-');
    const keyFunction = sortByOptions[sortByParts[0]];
    const compareFunction = (
      sortByParts[1] === 'asc'
        ? (a, b) => keyFunction(a) - keyFunction(b)
        : (a, b) => keyFunction(b) - keyFunction(a)
    );
    const paletteSumSorted = Object.entries(paletteSum)
      .map(([rgb, count]) => [rgb, combinedProgress[rgb]?.paintedAndEnabled ?? 0, count])
      .sort(compareFunction);
    const entries = [];
    for (const [rgb, paintedCount, totalCount] of paletteSumSorted) {
      const remainingCount = Math.max(0, totalCount - paintedCount);
      const examplesEnabledCount = combinedProgress[rgb]?.exampleCount ?? 0;
      const meta = (
        rgb === '#deface'
          ? (rgbToMeta.get('222,250,206') ?? { id: 0, premium: false, name: 'Transparent' })
          : rgbToMeta.get(rgb)
      );
      const rgbValue = rgb === '#deface'
        ? [222, 250, 206]
        : (/^\d{1,3},\d{1,3},\d{1,3}$/.test(rgb) ? rgb.split(',').map((channel) => Number(channel)) : null);
      const colorId = typeof meta?.id === 'number' ? meta.id : null;
      const colorName = rgb === 'other'
        ? t('colors.other')
        : (rgb === '#deface'
          ? t('colors.transparent')
          : (meta?.name || rgb));
      const isUnlocked = colorId === null ? null : templateManager.isColorUnlocked(colorId);
      const visibleInColorList = (() => {
        if (hideLocked && rgb === 'other') return false;
        if (hideCompleted && paintedCount === totalCount) return false;
        if (hideLocked && colorId !== null && !isUnlocked) return false;
        if (remainingCount > 0 && examplesEnabledCount === 0 && rgb !== 'other') return false;
        return true;
      })();
      if (visibleOnly && !visibleInColorList) continue;
      entries.push({
        key: rgb,
        rgb: rgbValue,
        rgbText: Array.isArray(rgbValue) ? rgbValue.join(',') : null,
        name: colorName,
        id: colorId,
        premium: meta?.premium === true,
        enabled: toggleStatus[rgb] ?? true,
        unlocked: isUnlocked,
        totalCount,
        paintedCount,
        remainingCount,
        examplesEnabledCount,
        visibleInColorList,
      });
    }
    return entries;
  };

  const getRusMarbleColorTargetsFromInfo = (info) => {
    if (!info || typeof info !== 'object') return [];
    const rawTargets = [
      ...(Array.isArray(info.colors) ? info.colors : []),
      ...(Array.isArray(info.colorNames) ? info.colorNames : []),
      ...(Array.isArray(info.colorIds) ? info.colorIds : []),
      ...(Array.isArray(info.rgbValues) ? info.rgbValues : []),
    ];
    if (rawTargets.length === 0) {
      rawTargets.push(
        info.color
        ?? info.colorName
        ?? info.colorId
        ?? info.rgb
        ?? info.name
        ?? ''
      );
    }
    return [...new Set(
      rawTargets
        .map((target) => String(target ?? '').trim())
        .filter(Boolean)
    )];
  };

  const getRusMarbleColorLookupTokens = (entry) => {
    const tokens = new Set();
    const addToken = (value) => {
      const token = String(value ?? '').trim().toLowerCase();
      if (token) tokens.add(token);
    };
    addToken(entry?.key);
    addToken(entry?.name);
    addToken(entry?.rgbText);
    if (typeof entry?.id === 'number') addToken(entry.id);
    if (entry?.key === '#deface') {
      addToken('transparent');
      addToken('#deface');
      addToken('222,250,206');
      addToken(0);
    }
    if (entry?.key === 'other') {
      addToken('other');
    }
    return tokens;
  };

  const findColorsByTargets = (colorTargets) => {
    const safeTargets = Array.isArray(colorTargets) ? colorTargets : [];
    const uniqueTargets = [...new Set(
      safeTargets
        .map((colorTarget) => String(colorTarget ?? '').trim())
        .filter(Boolean)
    )];
    const availableColors = getRusMarbleColorEntries();
    const matches = [];
    const missing = [];
    uniqueTargets.forEach((colorTarget) => {
      const lookup = colorTarget.toLowerCase();
      const foundColors = availableColors.filter((entry) => getRusMarbleColorLookupTokens(entry).has(lookup));
      if (!foundColors.length) {
        missing.push(colorTarget);
        return;
      }
      foundColors.forEach((entry) => {
        if (!matches.some((match) => match?.key === entry.key)) {
          matches.push(entry);
        }
      });
    });
    return { matches, missing };
  };

  const setMatchedTemplatesEnabledState = async (matchedTemplates, enabled) => {
    const safeTemplates = Array.isArray(matchedTemplates) ? matchedTemplates.filter(Boolean) : [];
    let changedCount = 0;
    for (const template of safeTemplates) {
      const nextEnabled = Boolean(enabled);
      if (templateManager.isTemplateUserEnabled(template) === nextEnabled) continue;
      template.enabled = nextEnabled;
      template.autoDisabled = false;
      template.keepOn = false;
      changedCount += 1;
      templateManager.clearTileProgress(template);
      if (!nextEnabled) {
        removeLayer(null, template.sortID);
      }
    }
    if (!changedCount) {
      return { matched: safeTemplates.length, changed: 0 };
    }
    syncToggleList();
    buildTemplateFilterList();
    buildColorFilterList();
    forceRefreshTiles();
    if (enabled) {
      await templateManager.createOverlayOnMapVisibleFirst();
    }
    return { matched: safeTemplates.length, changed: changedCount };
  };
  hostContext.setTemplatesEnabledState = setMatchedTemplatesEnabledState;

  // Switches every colour of every template back on and turns "Show current colour only" off.
  // Locked and completed colours stay hidden when those settings are on. Only touches what is
  // off, so a profile with everything on pays nothing.
  hostContext.enableAllTemplateColors = async () => {
    const reenabled = [];
    for (const template of templateManager.templatesArray ?? []) {
      if (!template?.colorPalette) continue;
      for (const [rgb, meta] of Object.entries(template.colorPalette)) {
        if (meta && meta.enabled === false) {
          meta.enabled = true;
          const id = rgbToMeta.get(rgb)?.id;
          if (Number.isFinite(id) && !reenabled.includes(id)) reenabled.push(id);
        }
      }
    }
    const wasCurrentOnly = templateManager.isOnlyCurrentColorShown();
    if (wasCurrentOnly) {
      await templateManager.setOnlyCurrentColorShown(false);
      const checkbox = document.getElementById('bm-only-current-color-enabled');
      if (checkbox instanceof HTMLInputElement) checkbox.checked = false;
    }
    if (reenabled.length) {
      syncToggleList();
      removeLayer('overlay');
      await templateManager.createOverlayOnMapVisibleFirst();
      buildColorFilterList();
      if (templateManager.isErrorMapShown() && templateManager.isErrorMapOnlyEnabledColorsShown()) forceRefreshTiles();
    } else if (wasCurrentOnly) {
      removeLayer('overlay');
      await templateManager.createOverlayOnMapVisibleFirst();
    }
    return { reenabledColors: reenabled.sort((a, b) => a - b), currentColorOnlyCleared: wasCurrentOnly };
  };

  const setMatchedColorsEnabledState = async (matchedColors, enabled) => {
    const colorKeys = [...new Set(
      (Array.isArray(matchedColors) ? matchedColors : [])
        .map((entry) => String(entry?.key ?? '').trim())
        .filter(Boolean)
    )];
    let changedCount = 0;
    for (const template of (templateManager.templatesArray ?? [])) {
      if (!template?.colorPalette) continue;
      for (const colorKey of colorKeys) {
        const paletteEntry = template.colorPalette[colorKey];
        if (!paletteEntry) continue;
        const nextEnabled = Boolean(enabled);
        if (paletteEntry.enabled === nextEnabled) continue;
        paletteEntry.enabled = nextEnabled;
        changedCount += 1;
      }
    }
    if (!changedCount) {
      return { matched: colorKeys.length, changed: 0 };
    }
    syncToggleList();
    buildColorFilterList();
    await templateManager.createOverlayOnMapVisibleFirst();
    if (templateManager.isErrorMapShown() && templateManager.isErrorMapOnlyEnabledColorsShown()) {
      forceRefreshTiles();
    }
    return { matched: colorKeys.length, changed: changedCount };
  };

  const normalizeRusMarbleControlAction = (info) => {
    if (!info || typeof info !== 'object') return null;
    const rawAction = String(
      info.bmAction
      ?? info.action
      ?? info.command
      ?? info.kind
      ?? ''
    ).trim().toLowerCase().replace(/[\s_]+/g, '-');
    const singleTemplateName = String(info.templateName ?? info.template ?? info.name ?? '').trim();
    const templateNames = Array.isArray(info.templateNames)
      ? info.templateNames.map((entry) => String(entry ?? '').trim()).filter(Boolean)
      : (singleTemplateName ? [singleTemplateName] : []);
    const colorTargets = getRusMarbleColorTargetsFromInfo(info);
    const enabledValue = parseBooleanLike(info.enabled ?? info.value ?? null);
    switch (rawAction) {
      case 'add-template':
      case 'add-template-by-name':
      case 'import-template':
      case 'import-template-by-name':
      case 'template-add':
      case 'template-add-by-name':
        if (!singleTemplateName) return null;
        return {
          kind: 'add-template-by-name',
          templateName: singleTemplateName,
          buttonText: 'Add',
          label: info.label ?? `Add template "${singleTemplateName}"`,
        };
      case 'enable-template':
      case 'enable-templates':
      case 'template-enable':
        if (!templateNames.length) return null;
        return {
          kind: 'set-template-enabled',
          enabled: true,
          templateNames,
          buttonText: 'Enable',
          label: info.label ?? `Enable template${templateNames.length === 1 ? '' : 's'}: ${templateNames.join(', ')}`,
        };
      case 'disable-template':
      case 'disable-templates':
      case 'template-disable':
        if (!templateNames.length) return null;
        return {
          kind: 'set-template-enabled',
          enabled: false,
          templateNames,
          buttonText: 'Disable',
          label: info.label ?? `Disable template${templateNames.length === 1 ? '' : 's'}: ${templateNames.join(', ')}`,
        };
      case 'toggle-template':
      case 'template-toggle':
        if (!templateNames.length || enabledValue === null) return null;
        return {
          kind: 'set-template-enabled',
          enabled: enabledValue,
          templateNames,
          buttonText: enabledValue ? 'Enable' : 'Disable',
          label: info.label ?? `${enabledValue ? 'Enable' : 'Disable'} template${templateNames.length === 1 ? '' : 's'}: ${templateNames.join(', ')}`,
        };
      case 'disable-all-templates':
      case 'template-disable-all':
      case 'templates-disable-all':
        return {
          kind: 'set-all-templates-enabled',
          enabled: false,
          buttonText: 'Disable All',
          label: info.label ?? 'Disable all templates',
        };
      case 'enable-all-templates':
      case 'template-enable-all':
      case 'templates-enable-all':
        return {
          kind: 'set-all-templates-enabled',
          enabled: true,
          buttonText: 'Enable All',
          label: info.label ?? 'Enable all templates',
        };
      case 'enable-color':
      case 'enable-colors':
      case 'color-enable':
        if (!colorTargets.length) return null;
        return {
          kind: 'set-color-enabled',
          enabled: true,
          colorTargets,
          buttonText: 'Enable Colors',
          label: info.label ?? `Enable color${colorTargets.length === 1 ? '' : 's'}: ${colorTargets.join(', ')}`,
        };
      case 'disable-color':
      case 'disable-colors':
      case 'color-disable':
        if (!colorTargets.length) return null;
        return {
          kind: 'set-color-enabled',
          enabled: false,
          colorTargets,
          buttonText: 'Disable Colors',
          label: info.label ?? `Disable color${colorTargets.length === 1 ? '' : 's'}: ${colorTargets.join(', ')}`,
        };
      case 'toggle-color':
      case 'toggle-colors':
      case 'color-toggle':
        if (!colorTargets.length || enabledValue === null) return null;
        return {
          kind: 'set-color-enabled',
          enabled: enabledValue,
          colorTargets,
          buttonText: enabledValue ? 'Enable Colors' : 'Disable Colors',
          label: info.label ?? `${enabledValue ? 'Enable' : 'Disable'} color${colorTargets.length === 1 ? '' : 's'}: ${colorTargets.join(', ')}`,
        };
      case 'disable-all-colors':
      case 'colors-disable-all':
      case 'color-disable-all':
        return {
          kind: 'set-all-colors-enabled',
          enabled: false,
          buttonText: 'Disable All Colors',
          label: info.label ?? 'Disable all colors',
        };
      case 'enable-all-colors':
      case 'colors-enable-all':
      case 'color-enable-all':
        return {
          kind: 'set-all-colors-enabled',
          enabled: true,
          buttonText: 'Enable All Colors',
          label: info.label ?? 'Enable all colors',
        };
      case 'jump':
      case 'j':
      case 'jump-next-template-pixel':
      case 'next-template-pixel':
      case 'template-jump':
      case 'j-functionality':
        return {
          kind: 'jump-next-template-pixel',
          // Return what the jump did (lastTemplateJumpReport) instead of a status line.
          report: info.report === true,
          // Centre on the densest unpainted area near the nearest pixel instead of on that pixel.
          cluster: info.cluster === true,
          // Zoom (screen px per wplace pixel) the caller views at; sizes the cluster window.
          clusterPxPerPixel: Number(info.clusterPxPerPixel) || 0,
          // Prefer a view holding at least this many unpainted pixels (0 = nearest cluster).
          clusterMinPixels: Math.max(0, Math.floor(Number(info.clusterMinPixels) || 0)),
          // Fixed-origin jumps: only leave a view with fewer than clusterMinPixels, never re-centre.
          clusterSparseOnly: info.clusterSparseOnly === true,
          // Search only colours the user has unlocked (default once /me is known; false opts out).
          ownedColorsOnly: typeof info.ownedColorsOnly === 'boolean' ? info.ownedColorsOnly : undefined,
          // One-move jump: final zoom (screen px per wplace pixel) and where in the paintable
          // band the target lands ('top' / 'bottom' edge, else its centre).
          zoomPxPerPixel: Number(info.zoomPxPerPixel) || 0,
          frameEdge: ['top', 'bottom', 'left', 'right'].includes(info.frameEdge) ? info.frameEdge : '',
          frameMarginRatio: Number(info.frameMarginRatio) || 0,
          // Optional palette ids: jump only to an unpainted pixel of these colours.
          colorIds: (Array.isArray(info.colorIds) ? info.colorIds : [])
            .map(Number).filter((id) => Number.isInteger(id) && id > 0),
          // Optional exact start pixel [tx, ty, px, py]; overrides originMode.
          originCoords: normalizeTilePixelCoords(info.originCoords ?? null),
          originMode: normalizeTemplateJumpOriginMode(
            info.origin
            ?? info.point
            ?? info.corner
            ?? info.from
            ?? 'center'
          ),
          buttonText: 'Jump',
          label: info.label ?? `Jump to next template pixel from ${getTemplateJumpOriginLabel(
            info.origin ?? info.point ?? info.corner ?? info.from ?? 'center'
          )}`,
        };
      default:
        // An extension may add its own action kinds.
        return ext.controlActions.parse(info, hostContext);
    }
  };

  const getRusMarbleTemplateList = () => (
    (templateManager.templatesArray ?? []).map((template, index) => {
      const store = template?.storageKey
        ? (templateManager.templatesJSON?.templates?.[template.storageKey] ?? {})
        : {};
      const isRemote = template?.isRemote === true || store?.remote === true;
      return {
        index,
        storageKey: template?.storageKey ?? null,
        displayName: template?.displayName ?? store?.name ?? null,
        remoteName: template?.remoteName ?? store?.remoteName ?? null,
        enabled: template ? templateManager.isTemplateUserEnabled(template) : (store?.enabled ?? true),
        isRemote,
        remoteStream: isRemote ? (template?.remoteStream ?? store?.remoteStream ?? null) : null,
        coords: Array.isArray(template?.coords) ? [...template.coords] : null,
        sortID: template?.sortID ?? null,
      };
    })
  );

  const getRusMarbleColorList = () => getRusMarbleColorEntries();

  const executeRusMarbleControlAction = async (controlAction) => {
    if (!controlAction) return;
    switch (controlAction.kind) {
      case 'add-template-by-name': {
        const createdTemplate = await templateSync.importTemplateByName({
          templateName: controlAction.templateName,
          onStatus: (message) => overlayMain.handleDisplayStatus(message),
          onError: (message) => overlayMain.handleDisplayError(message),
          syncToggleList: () => window.syncToggleList?.(),
          buildTemplateFilterList: () => window.buildTemplateFilterList?.(),
          buildColorFilterList: () => window.buildColorFilterList?.(),
          defaultEnabled: true,
          replaceExistingMatches: true,
          skipIfUnchanged: true,
        });
        if (createdTemplate) {
          const statusMessage = `Template "${controlAction.templateName}" added or updated as a tracked template from event control.`;
          overlayMain.handleDisplayStatus(statusMessage);
          return statusMessage;
        }
        return `Template "${controlAction.templateName}" add/update requested.`;
      }
      case 'set-template-enabled': {
        const { matches, missing } = findTemplatesByNames(controlAction.templateNames);
        if (!matches.length) {
          throw new Error(`Template${controlAction.templateNames.length === 1 ? '' : 's'} not found: ${controlAction.templateNames.join(', ')}.`);
        }
        const result = await setMatchedTemplatesEnabledState(matches, controlAction.enabled);
        const actionLabel = controlAction.enabled ? 'Enabled' : 'Disabled';
        let statusMessage = `${actionLabel} ${result.changed || result.matched} template${(result.changed || result.matched) === 1 ? '' : 's'}.`;
        if (missing.length) {
          statusMessage += ` Missing: ${missing.join(', ')}.`;
        }
        overlayMain.handleDisplayStatus(statusMessage);
        return statusMessage;
      }
      case 'set-all-templates-enabled': {
        const templates = templateManager.templatesArray ?? [];
        if (!templates.length) {
          throw new Error('No templates are loaded.');
        }
        const result = await setMatchedTemplatesEnabledState(templates, controlAction.enabled);
        const statusMessage = (
          `${controlAction.enabled ? 'Enabled' : 'Disabled'} all templates${result.changed ? ` (${result.changed} changed)` : ''}.`
        );
        overlayMain.handleDisplayStatus(statusMessage);
        return statusMessage;
      }
      case 'set-color-enabled': {
        const { matches, missing } = findColorsByTargets(controlAction.colorTargets);
        if (!matches.length) {
          throw new Error(`Color${controlAction.colorTargets.length === 1 ? '' : 's'} not found: ${controlAction.colorTargets.join(', ')}.`);
        }
        const result = await setMatchedColorsEnabledState(matches, controlAction.enabled);
        const actionLabel = controlAction.enabled ? 'Enabled' : 'Disabled';
        let statusMessage = `${actionLabel} ${result.changed || result.matched} color${(result.changed || result.matched) === 1 ? '' : 's'}.`;
        if (missing.length) {
          statusMessage += ` Missing: ${missing.join(', ')}.`;
        }
        overlayMain.handleDisplayStatus(statusMessage);
        return statusMessage;
      }
      case 'set-all-colors-enabled': {
        const colors = getRusMarbleColorEntries();
        if (!colors.length) {
          throw new Error('No colors are available.');
        }
        const result = await setMatchedColorsEnabledState(colors, controlAction.enabled);
        const statusMessage = (
          `${controlAction.enabled ? 'Enabled' : 'Disabled'} all colors${result.changed ? ` (${result.changed} changed)` : ''}.`
        );
        overlayMain.handleDisplayStatus(statusMessage);
        return statusMessage;
      }
      case 'jump-next-template-pixel':
      {
        const jumped = await jumpToNextUnpaintedTemplatePixel({
          originMode: controlAction.originMode,
          originCoords: controlAction.originCoords,
          colorIds: controlAction.colorIds,
          cluster: controlAction.cluster,
          clusterPxPerPixel: controlAction.clusterPxPerPixel,
          clusterMinPixels: controlAction.clusterMinPixels,
          clusterSparseOnly: controlAction.clusterSparseOnly,
          ownedColorsOnly: controlAction.ownedColorsOnly,
          zoomPxPerPixel: controlAction.zoomPxPerPixel,
          frameEdge: controlAction.frameEdge,
          frameMarginRatio: controlAction.frameMarginRatio,
        });
        if (controlAction.report) {
          return { ...(lastTemplateJumpReport ?? {}), jumped: jumped === true };
        }
        if (controlAction.colorIds?.length) {
          // A caller asking for specific colours needs to know whether any were found.
          return { jumped: jumped === true, status: `Jump requested from ${getTemplateJumpOriginLabel(controlAction.originMode)}.` };
        }
        return `Jump requested from ${getTemplateJumpOriginLabel(controlAction.originMode)}.`;
      }
      default:
        return await ext.controlActions.execute(controlAction, hostContext);
    }
  };

  // Two channels carry the same commands:
  //  - the console channel (bm-console-*) behind the window.bmControl helpers, only installed
  //    with ?bmconsole=1 because everything on the page's window is visible to wplace;
  //  - the bridge channel (BM_CHANNEL_*), for tooling that should not add anything to the
  //    page's window. Both directions carry a JSON string (an object detail does not survive
  //    the hop between JS worlds).
  const BM_CONSOLE_REQUEST_EVENT = 'bm-console-command';
  const BM_CONSOLE_RESPONSE_EVENT = 'bm-console-response';
  const BM_CHANNEL_REQUEST_EVENT = 'x-sync-q';
  const BM_CHANNEL_RESPONSE_EVENT = 'x-sync-a';

  const dispatchRusMarbleConsoleResponse = (requestId, payload = {}, viaChannel = false) => {
    if (!requestId) return;
    const detail = { requestId, ...payload };
    if (viaChannel) {
      let encoded;
      try {
        encoded = JSON.stringify(detail);
      } catch (error) {
        encoded = JSON.stringify({ requestId, ok: false, error: 'Result is not serialisable: ' + (error?.message || error) });
      }
      nativeDispatchEvent.call(document, new NativeCustomEvent(BM_CHANNEL_RESPONSE_EVENT, { detail: encoded }));
      return;
    }
    document.dispatchEvent(new CustomEvent(BM_CONSOLE_RESPONSE_EVENT, { detail }));
  };

  const handleRusMarbleConsoleCommand = async (rawDetail = {}, viaChannel = false) => {
    let detail = rawDetail;
    if (typeof detail === 'string') {
      try { detail = JSON.parse(detail); } catch (_) { return; }
    }
    const requestId = String(detail?.requestId ?? '').trim();
    const command = String(detail?.command ?? '').trim().toLowerCase();
    const respond = (payload) => dispatchRusMarbleConsoleResponse(requestId, payload, viaChannel);
    try {
      switch (command) {
        case 'ping':
          // Readiness probe. `features` lets a caller tell this build from older ones.
          respond({ ok: true, result: { version, features: ['hidden-channel', 'map-bounds', 'jump-cluster', 'jump-sparse-dot', 'jump-framed', 'jump-report', 'jump-origin-coords', 'edge-inset', ...ext.bridgeFeatures()] } });
          return;
        case 'control': {
          const controlAction = normalizeRusMarbleControlAction(detail?.payload);
          if (!controlAction) {
            throw new Error('Invalid RusMarble control payload.');
          }
          // Every action reads or changes templates; run none against the empty pre-boot list
          // (an add there is wiped by the stored list). Status stays a live read. Capped so a
          // stuck storage read can't hang the caller.
          if (controlAction.kind !== 'template-status' && !bootTemplatesLoaded) {
            await Promise.race([
              Promise.resolve(templateManager.importPromise).catch(() => {}),
              new Promise((resolve) => setTimeout(resolve, 30000)),
            ]);
          }
          const result = await executeRusMarbleControlAction(controlAction);
          respond({ ok: true, result });
          return;
        }
        case 'build-template-filter-list':
          buildTemplateFilterList();
          respond({ ok: true, result: 'Template list rebuild requested.' });
          return;
        case 'get-template-list':
        case 'list-templates':
          respond({ ok: true, result: getRusMarbleTemplateList() });
          return;
        case 'get-color-list':
        case 'list-colors':
          respond({ ok: true, result: getRusMarbleColorList() });
          return;
        case 'build-color-filter-list':
          buildColorFilterList();
          respond({ ok: true, result: 'Color list rebuild requested.' });
          return;
        case 'palette-shift-debug': {
          const diagnostics = { scriptVersion: version };
          updateOverlayPaletteShift(document.querySelector('#color-1'), diagnostics);
          respond({ ok: true, result: diagnostics });
          return;
        }
        case 'storage-report':
        case 'report-storage':
          respond({ ok: true, result: await templateManager.reportStorageUsage() });
          return;
        case 'storage-log':
          respond({ ok: true, result: getGmStorageLog() });
          return;
        case 'purge-storage':
        case 'purge-template-buffers':
          respond({ ok: true, result: await templateManager.purgeOrphanTemplateBuffers() });
          return;
        case 'sync-toggle-list':
          syncToggleList();
          respond({ ok: true, result: 'Template state synced.' });
          return;
        default:
          throw new Error(`Unknown RusMarble console command: ${command || '(empty)'}.`);
      }
    } catch (error) {
      consoleWarn('[BM bridge] ' + (viaChannel ? 'hidden-channel' : 'console') + ' command "' + command + '"'
        + (command === 'control' ? ' (' + (detail?.payload?.action ?? '?') + ')' : '') + ' failed:', error);
      respond({
        ok: false,
        error: error?.message || 'RusMarble console command failed.',
      });
    }
  };

  // The bridge channel only takes string requests; anything else on that name is not ours.
  document.addEventListener(BM_CHANNEL_REQUEST_EVENT, (event) => {
    if (typeof event?.detail === 'string') void handleRusMarbleConsoleCommand(event.detail, true);
  });
  if (consoleHelpersEnabled()) {
    document.addEventListener(BM_CONSOLE_REQUEST_EVENT, (event) => {
      void handleRusMarbleConsoleCommand(event?.detail ?? {});
    });
  }

  // Installed once per page; the injected script itself also returns if the helpers exist.
  let consoleBridgeInstalled = false;
  const installRusMarblePageConsoleBridge = () => {
    if (!document.documentElement || consoleBridgeInstalled) return;
    const script = document.createElement('script');
    script.textContent = `
      (() => {
        if (window.bmControl && window.buildTemplateFilterList && window.buildColorFilterList && window.getTemplateList && window.getColorList && window.getStorageReport) {
          return;
        }
        const requestEventName = ${JSON.stringify(BM_CONSOLE_REQUEST_EVENT)};
        const responseEventName = ${JSON.stringify(BM_CONSOLE_RESPONSE_EVENT)};
        let sequence = 0;
        const sendRusMarbleCommand = (command, payload, timeoutMs = 15000) => new Promise((resolve, reject) => {
          const requestId = 'bm-console-' + Date.now() + '-' + (++sequence);
          let settled = false;
          let timeoutId = null;
          const cleanup = () => {
            if (timeoutId !== null) {
              clearTimeout(timeoutId);
              timeoutId = null;
            }
            document.removeEventListener(responseEventName, onResponse);
          };
          const onResponse = (event) => {
            if (event?.detail?.requestId !== requestId || settled) return;
            settled = true;
            cleanup();
            if (event.detail.ok) {
              resolve(event.detail.result);
            } else {
              reject(new Error(event.detail.error || 'RusMarble command failed.'));
            }
          };
          document.addEventListener(responseEventName, onResponse);
          timeoutId = window.setTimeout(() => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(new Error('RusMarble did not respond to the console command.'));
          }, timeoutMs);
          document.dispatchEvent(new CustomEvent(requestEventName, {
            detail: {
              requestId,
              command,
              payload,
            },
          }));
        });
        // A long-running command can outlast the default window, so callers may widen it.
        // (No backticks in this comment: the block is injected as a template literal.)
        window.bmControl = (payload) => sendRusMarbleCommand(
          'control',
          payload,
          Number(payload?.timeoutMs) > 0 ? Number(payload.timeoutMs) : 15000,
        );
        window.buildTemplateFilterList = () => sendRusMarbleCommand('build-template-filter-list');
        window.getTemplateList = () => sendRusMarbleCommand('get-template-list');
        window.getColorList = () => sendRusMarbleCommand('get-color-list');
        window.buildColorFilterList = () => sendRusMarbleCommand('build-color-filter-list');
        window.syncToggleList = () => sendRusMarbleCommand('sync-toggle-list');
        window.getStorageReport = () => sendRusMarbleCommand('storage-report');
        window.purgeStorage = () => sendRusMarbleCommand('purge-storage');
        window.storageLog = () => sendRusMarbleCommand('storage-log');
        window.debugPaletteShift = () => sendRusMarbleCommand('palette-shift-debug');
      })();
    `;
    consoleBridgeInstalled = true;
    document.documentElement.appendChild(script);
    script.remove();
  };

  if (consoleHelpersEnabled()) installRusMarblePageConsoleBridge();


  const forceUpdateTheme = () => {
    if (templateManager.isThemeOverridden()) {
      setTheme(templateManager.getCurrentTheme());
    } else {
      setTheme(Object.keys(themeList)[0]);
    }
  };
  window.forceUpdateTheme = forceUpdateTheme;


  // Listen for template creation/import completion to (re)build palette list
  window.addEventListener('message', (event) => {
    if (event?.data?.bmEvent === 'bm-rebuild-color-list') {
      try { buildColorFilterList(); } catch (_) {}
    } else if (event?.data?.bmEvent === 'bm-rebuild-template-list') {
      try { buildTemplateFilterList(); } catch (_) {}
    }
  });

  // If a template was already loaded from storage, show the color UI and build list
  setTimeout(() => {
    try {
      if (templateManager.templatesArray?.length > 0) {
        // const colorUI = document.querySelector('#bm-contain-colorfilter');
        // if (colorUI) { colorUI.style.display = ''; }
        buildColorFilterList();
      }
      if (templateManager.templatesArray?.length > 0) {
        buildTemplateFilterList();
      }
    } catch (_) {}
    try {
      // this feature is currently broken by wplace
      if (templateManager.isThemeOverridden()) {
        doAfterMapFound(forceUpdateTheme);
      }
    } catch (_) {}
  }, 0);

  doAfterMapFound(() => { ext.onMapReady({ host: hostContext }); });
  ext.onOverlayReady({ templateManager, host: hostContext });
}
