import { ARCHIVE_CONTAINER_CACHE_LIMIT, consoleLog, consoleError, consoleWarn, fetchArchiveContainer, setPageFlag } from "./utils.js";
import { profiler } from './profiler.js';
import { archiveTileUrl, decodeArchiveTile } from './archiveTileCodec.js';

let suppressForcedTileRefresh = false;
let hoverGhostLayerAdded = false;

export function setForcedTileRefreshSuppressed(value) {
  suppressForcedTileRefresh = Boolean(value);
}

/** Selector for the wplace map control buttons whose Svelte click closure captures the map.
 * Wplace dropped the `.right-3` wrapper around the control column, so probe the current markup too.
 * @since 0.87.81
 */
export const MAP_HANDLE_BUTTON_SELECTOR = ".right-3>button, .flex.flex-col.items-center>button.btn.btn-square";

/** Finds a map control button, preferring one that already carries a `__click` payload.
 * @returns {HTMLElement | null}
 * @since 0.87.81
 */
export function findMapHandleButton() {
  const candidates = document.querySelectorAll(MAP_HANDLE_BUTTON_SELECTOR);
  for (const candidate of candidates) {
    if (candidate["__click"] !== undefined) { return candidate; }
  }
  return candidates[0] ?? null;
}

export function isMapTilerLoaded() {
  if (isMapFound) return true;
  // The cached map handle installed by the Map.prototype hook is authoritative. Check it before
  // the DOM probe, otherwise a wplace layout change that drops the control button makes this
  // report "no map" even though we are holding one.
  if (document.head["__bmmap"] !== undefined) {
    isMapFound = true;
    mapFoundHandlers.forEach(handler => handler());
    return true;
  }
  const myLocationButton = findMapHandleButton();
  if ( myLocationButton === null ) {
    return false;
  }
  if (myLocationButton["__click"] !== undefined) {
    isMapFound = (
      typeof myLocationButton["__click"] === "object" && // not a function yet
      myLocationButton["__click"][3] !== undefined &&
      myLocationButton["__click"][3]["v"] !== undefined &&
      myLocationButton["__click"][3]["v"]["addSource"] !== undefined
    ) || document.head["__bmmap"] !== undefined;
  } else {
    const injector = () => {
      const script = document.currentScript;
      if (document.head["__bmmap"]) {
        script.setAttribute('bm-result', 'true');
        return;
      }
      try {
        const mapAddSource = [...document.querySelectorAll("__BM_MAP_BTN_SELECTOR__")]
          .map(button => button["__click"]?.[3]?.["v"]?.["addSource"])
          .find(addSource => addSource !== undefined);
        if (mapAddSource !== undefined) {
          script.setAttribute('bm-result', 'true');
        } else {
          script.setAttribute('bm-result', 'false');
        }
      } catch (e) {
        if (e instanceof TypeError) {
          script.setAttribute('bm-result', 'false');
        }
      }
    }
    const script = document.createElement('script');
    script.textContent = `(${String(injector).replace('"__BM_MAP_BTN_SELECTOR__"', JSON.stringify(MAP_HANDLE_BUTTON_SELECTOR))})();`;
    document.documentElement?.appendChild(script);
    const result = script.getAttribute('bm-result') === 'true';
    script.remove();
    isMapFound = result;
  }
  if (isMapFound) {
    mapFoundHandlers.forEach(handler => handler());
  }
  return isMapFound;
}

/** Returns true only when the map is found AND its style has finished loading.
 * Safe to call even before the map object is found.
 */
export function isMapStyleLoaded() {
  if (!isMapTilerLoaded()) return false;
  try {
    return controlMapTiler(map => map['isStyleLoaded']?.() ?? true) === true;
  } catch (_) {
    return false;
  }
}

/** Wplace like breaking things
 * @since 0.85.43
 * @deprecated Not in use since 0.86.1
 */
export function isWplaceDoingBadThing() {
  const myLocationButton = document.querySelector(".right-3>button");
  if ( myLocationButton === null ) {
    return false;
  }
  if (myLocationButton["__click"] !== undefined) {
    return (
      typeof myLocationButton["__click"] !== "object"
    ) && document.head["__bmmap"] === undefined;
  } else {
    const injector = () => {
      const script = document.currentScript;
      if (document.head["__bmmap"]) {
        script.setAttribute('bm-result', 'false');
        return;
      }
      try {
        const myLocationButton = document.querySelector(".right-3>button");
        if (myLocationButton !== undefined && myLocationButton["__click"] !== "object") {
          script.setAttribute('bm-result', 'true');
        } else {
          script.setAttribute('bm-result', 'false');
        }
      } catch (e) {
        if (e instanceof TypeError) {
          script.setAttribute('bm-result', 'false');
        }
      }
    }
    const script = document.createElement('script');
    script.textContent = `(${injector})();`;
    document.documentElement?.appendChild(script);
    const result = script.getAttribute('bm-result') === 'true';
    script.remove();
    return result;
  }
}

/** Remove Template from Maptiler's Source
 * @since 0.85.27
 */
function controlMapTiler(func, ...args) {
  if (!isMapTilerLoaded()) {
    doAfterMapFound(() => controlMapTiler(func, ...args));
    return;
  };
  // Check the cached map handle before touching the DOM. This function runs once per tile on
  // the render path, and the querySelector below is pure overhead once __bmmap is populated.
  if (document.head["__bmmap"]) {
    const map = document.head["__bmmap"];
    return func(map, ...args);
  }
  const myLocationButton = findMapHandleButton();
  if ( myLocationButton !== null ) {
    if (myLocationButton["__click"]) {
      const map = myLocationButton["__click"][3]["v"];
      return func(map, ...args);
    } else {
      const getMap = () => {
          return document.head["__bmmap"] || [...document.querySelectorAll("__BM_MAP_BTN_SELECTOR__")]
            .map(button => button["__click"]?.[3]?.["v"])
            .find(map => map?.["addSource"] !== undefined);
      };
      const injector = result => {
          const script = document.currentScript;
          script.setAttribute('bm-result', JSON.stringify(result ?? null));
      }
      const passArgs = args.map(arg => JSON.stringify(arg)).join(',');
      const script = document.createElement('script');
      script.textContent = `(${injector})((${func})((${String(getMap).replace('"__BM_MAP_BTN_SELECTOR__"', JSON.stringify(MAP_HANDLE_BUTTON_SELECTOR))})(), ${passArgs}));`;
      document.documentElement?.appendChild(script);
      const result = JSON.parse(script.getAttribute('bm-result'));
      script.remove();
      return result;
    }
  } else {
    throw new Error("Could not find the \"My location\" button.");
  }
}


/** Get coordinates from the map center
 * @returns {number[]} [latitude, longitude]
 * @since 0.85.20
 */
export function getCenterGeoCoords() {
  return controlMapTiler(map => {
    const center = map["transform"]["center"];
    return [center['lat'], center['lng']];
  })
}

/** Get the displacement in pixels per wplace pixel
 * @returns {number}
 * @since 0.85.37
 */
export function getPixelPerWplacePixel() {
  return controlMapTiler(map => {
    // scale: 1 means (tileSize = 512) pixel on canvas covers the full longitude (i.e. 2048000 wplace pixels)
    return map["transform"]["tileSize"] * map["transform"]["scale"] / 2048000;
  });
}

/** Whether the map camera is currently animating (pan, zoom or rotate).
 * Readings of the camera centre and scale are only meaningful while it is still.
 * @returns {boolean}
 * @since 0.90.0
 */
export function isMapMoving() {
  try {
    return controlMapTiler(map => Boolean(
      map["isMoving"]?.() || map["isZooming"]?.() || map["isRotating"]?.()
    )) === true;
  } catch (_) {
    return false;
  }
}

/** Get the current map bounds.
 * @returns {{sw: number[], ne: number[]} | null}
 * @since 0.90.0
 */
export function getMapBounds() {
  return controlMapTiler(map => {
    const bounds = map["getBounds"]?.();
    if (!bounds) return null;
    const sw = bounds.getSouthWest ? bounds.getSouthWest() : bounds._sw;
    const ne = bounds.getNorthEast ? bounds.getNorthEast() : bounds._ne;
    if (!sw || !ne) return null;
    return { sw: [sw.lat, sw.lng], ne: [ne.lat, ne.lng] };
  });
}
/** Project geographic coordinates to screen (CSS) pixels of the map canvas.
 * @param {number} latitude
 * @param {number} longitude
 * @returns {{x: number, y: number} | null}
 * @since 0.90.1
 */
export function projectGeoToScreen(latitude, longitude) {
  try {
    return controlMapTiler((map, lat, lng) => {
      const point = map["project"]?.([lng, lat]);
      if (!point) return null;
      return { x: point.x, y: point.y };
    }, latitude, longitude);
  } catch (_) {
    return null;
  }
}

/** Unproject a point given in map-canvas (CSS) pixels back to geographic coordinates.
 * @param {number} x
 * @param {number} y
 * @returns {number[] | null} [latitude, longitude]
 * @since 0.90.1
 */
export function unprojectScreenToGeo(x, y) {
  try {
    return controlMapTiler((map, px, py) => {
      const lngLat = map["unproject"]?.([px, py]);
      if (!lngLat) return null;
      return [lngLat.lat, lngLat.lng];
    }, x, y);
  } catch (_) {
    return null;
  }
}

/** Get the map canvas element, when the map is available.
 * @returns {HTMLCanvasElement | null}
 * @since 0.90.1
 */
export function getMapCanvasElement() {
  return document.querySelector('canvas.maplibregl-canvas')
    ?? document.querySelector('.maplibregl-canvas')
    ?? null;
}

export var bmCanvas = {

}; // sourceID => coords

let cachedMaxGpuTextureSize = null;

/** Largest square texture this GPU/driver will accept, used to decide how big a merged overlay
 * canvas may get before it has to be split into per-tile sources.
 * @returns {number} MAX_TEXTURE_SIZE in pixels, or a conservative 4096 if it cannot be probed.
 * @since 0.87.79
 */
export function getMaxGpuTextureSize() {
  if (cachedMaxGpuTextureSize !== null) return cachedMaxGpuTextureSize;
  let size = 4096; // WebGL's guaranteed floor — safe if every probe below fails
  try {
    // Prefer MapLibre's own canvas: whatever context it already holds is the one our merged
    // canvas will actually be uploaded into. getContext() returns the existing context when the
    // type matches and null when it does not, hence trying both.
    const mapCanvas = getMapCanvasElement();
    let gl = null;
    try { gl = mapCanvas?.getContext('webgl2') ?? mapCanvas?.getContext('webgl') ?? null; } catch (_) {}
    if (!gl) {
      const probe = document.createElement('canvas');
      probe.width = 1;
      probe.height = 1;
      gl = probe.getContext('webgl2') ?? probe.getContext('webgl') ?? null;
    }
    const reported = gl?.getParameter?.(gl.MAX_TEXTURE_SIZE);
    if (Number.isFinite(reported) && reported >= 4096) size = reported;
  } catch (_) {}
  cachedMaxGpuTextureSize = size;
  return size;
}

function resolveCanvasSourceSize(source) {
  if (!source || typeof source !== 'object') return null;
  if (typeof ImageData !== 'undefined' && source instanceof ImageData) {
    return [source.width, source.height];
  }
  const width = Number(source.width ?? source.videoWidth ?? source.naturalWidth);
  const height = Number(source.height ?? source.videoHeight ?? source.naturalHeight);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
    return null;
  }
  return [Math.max(1, Math.trunc(width)), Math.max(1, Math.trunc(height))];
}

function ensureTemplateCanvasElement(sourceID, width, height) {
  let canvas = document.getElementById(sourceID);
  if (!(canvas instanceof HTMLCanvasElement)) {
    canvas = document.createElement("canvas");
    canvas.id = sourceID;
    canvas.style.display = "none";
    document.body.appendChild(canvas);
  }
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  return canvas;
}

/** Height to store a raster canvas source at. MapLibre gives a square power-of-two texture a
 * mipmap filter but never builds mipmaps for canvas sources, and WebGL samples such a texture as
 * opaque black: a 512x512 template zoomed out below 1:1 was a black square. Storing every row
 * twice makes the canvas non-square; the source's corners are set apart from its size, so it
 * looks the same on the map.
 * @since 0.87.167
 */
function getRasterSourceHeight(width, height) {
  const mipmapFiltered = width === height && (width & (width - 1)) === 0;
  return mipmapFiltered && height * 2 <= getMaxGpuTextureSize() ? height * 2 : height;
}

/** Draws `source` into the canvas element a map source or the GPU overlay reads.
 * @param {{id: string}} targetCanvas
 * @param {ImageData|CanvasImageSource} source
 * @param {{rasterSource?: boolean}} [options] - rasterSource: read by a MapLibre canvas source
 *   (see getRasterSourceHeight) rather than by the GPU overlay layer.
 */
async function syncTemplateCanvasSource(targetCanvas, source, { rasterSource = false } = {}) {
  const size = resolveCanvasSourceSize(source);
  if (!size) {
    throw new Error("Unsupported template canvas source.");
  }
  const [width, sourceHeight] = size;
  const height = rasterSource ? getRasterSourceHeight(width, sourceHeight) : sourceHeight;
  const canvas = ensureTemplateCanvasElement(targetCanvas.id, width, height);
  // No willReadFrequently: this canvas is only ever written to, then read by MapLibre as a
  // texture. Asking for a CPU-backed surface here forces a readback + re-upload on every map
  // repaint, which is exactly the wrong trade for a canvas source.
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Could not initialize template source canvas context.");
  }
  context.imageSmoothingEnabled = false;
  if (typeof ImageData !== 'undefined' && source instanceof ImageData) {
    // putImageData used to go straight in here, and profiling on Firefox measured it at ~51ms
    // per tile against ~11ms for a drawImage of a *larger* merged surface — it forces the
    // accelerated canvas backend to sync rather than blitting. Staging through an ImageBitmap
    // turns the upload into a GPU-side blit and moves the decode off the main thread.
    // Timed as two separate rows on purpose. An awaited call measured with measureAsync reports
    // wall-clock, which includes event-loop scheduling and off-thread work — that is not
    // comparable to the synchronous putImageData figure it replaced. Only :bitmapBlit is
    // main-thread blocking time, so that is the row to compare against the old ~51ms baseline.
    // :bitmapDecode is mostly off-thread wait and inflates wall-clock without causing jank.
    let bitmap = null;
    try {
      bitmap = await profiler.measureAsync('canvasUpload:bitmapDecode', () => createImageBitmap(source));
    } catch (_) {
      // Some hardened/anti-fingerprinting builds refuse createImageBitmap on raw ImageData.
      profiler.measure('canvasUpload:putImageDataFallback', () => {
        context.putImageData(source, 0, 0);
        if (height === sourceHeight) return;
        // putImageData cannot stretch: do it from a copy.
        const copy = new OffscreenCanvas(width, sourceHeight);
        copy.getContext('2d').putImageData(source, 0, 0);
        context.clearRect(0, 0, width, height);
        context.drawImage(copy, 0, 0, width, height);
      });
      return canvas;
    }
    profiler.measure('canvasUpload:bitmapBlit', () => {
      // drawImage does not clear what it covers the way putImageData does, and a partially
      // transparent template would otherwise composite over the previous frame's pixels.
      context.clearRect(0, 0, width, height);
      context.drawImage(bitmap, 0, 0, width, height);
    });
    bitmap.close?.();
  } else {
    profiler.measure('canvasUpload:drawImage', () => {
      context.clearRect(0, 0, width, height);
      context.drawImage(source, 0, 0, width, height);
    });
  }
  return canvas;
}

/** add Template to Maptiler's Source
 * @since 0.85.27
 */
export async function addTemplateCanvas(sortID, tileName, templateSize, source, usage) {
  // templateSize is for coordinate calculation only
  const tileCoords = tileName.split(',').map(Number);
  const [tileWidth, tileHeight] = templateSize;
  const geoCoords1 = coordsTileCoordsToGeoCoords(
    [tileCoords[0], tileCoords[1]],
    [tileCoords[2], tileCoords[3]],
    false
  );
  const geoCoords2 = coordsTileCoordsToGeoCoords(
    [tileCoords[0], tileCoords[1]],
    [tileCoords[2] + tileWidth, tileCoords[3] + tileHeight],
    false
  );
  if (!bmCanvas[usage]) {
    bmCanvas[usage] = {};
  };
  let prefix = "BM"; // avoid that mangleSelectors
  const sourceID = `${prefix}-${usage}-${tileName}-${sortID}`; // tileName before sortID so startsWith() works
  // Back from GPU mode: take it off the GPU layer, or it would be drawn twice.
  if (gpuOverlayIds.has(sourceID)) removeGpuOverlayIds([sourceID]);
  bmCanvas[usage][sourceID] = [geoCoords1, geoCoords2];
  await syncTemplateCanvasSource({ id: sourceID }, source, { rasterSource: true });

  return controlMapTiler((map, sourceID, geoCoords1, geoCoords2, usage, bmCanvas, initialOpacity) => {
    document.head["__bmCanvas"] = bmCanvas; // sync bmCanvas to document

    // Unmounted while its pixels were being decoded (a teleport prunes what it left behind at
    // once). A canvas source without its canvas makes MapLibre throw on every frame: the map
    // freezes until the page is reloaded.
    if (!document.getElementById(sourceID)) return;

    // Fast path: source + layer already registered. Canvas content was already updated by
    // syncTemplateCanvasSource above, and the refresh below re-uploads it, so no remove/re-add
    // cycle is needed.
    if (map["getSource"](sourceID) && map["getLayer"](sourceID)) {
      // Fix ordering if layer ended up below pixel-art-layer (e.g. after wplace setStyle calls)
      const currentLayers = map["getLayersOrder"]?.() ?? [];
      const artIdx = currentLayers.indexOf("pixel-art-layer");
      const thisIdx = currentLayers.indexOf(sourceID);
      if (artIdx >= 0 && thisIdx < artIdx) {
        const hoverLayerName2 = "pixel-hover";
        const fixNextLayer = currentLayers.find(l => (
          (usage === "overlay" && l.startsWith("BM-error-")) ||
          l === hoverLayerName2 + "-ghost"
        ));
        map["moveLayer"](sourceID, fixNextLayer);
      }
      const canvasSource = map["getSource"](sourceID);
      // The same source ID can come back covering a different area: a chunk's first overlay cell
      // carries the chunk's own key, and a chunk switches between one whole canvas and a grid of
      // cells as the zoom and viewport change. Without this the new canvas was stretched over
      // the old area. Only set when it changed, since setCoordinates re-places the source.
      const nextCoordinates = [
        [geoCoords1[1], geoCoords1[0]],
        [geoCoords2[1], geoCoords1[0]],
        [geoCoords2[1], geoCoords2[0]],
        [geoCoords1[1], geoCoords2[0]],
      ];
      const currentCoordinates = canvasSource?.["coordinates"];
      if (canvasSource && typeof canvasSource["setCoordinates"] === "function"
        && JSON.stringify(currentCoordinates) !== JSON.stringify(nextCoordinates)) {
        canvasSource["setCoordinates"](nextCoordinates);
      }
      // animate:false means MapLibre uploads the canvas texture once and never again, so a
      // content update has to be pushed by hand. pause() runs prepare() while _playing is still
      // true, which re-uploads exactly once instead of once per frame.
      if (canvasSource && typeof canvasSource["play"] === "function") {
        canvasSource["play"]();
        canvasSource["pause"]();
      }
      map["triggerRepaint"]?.();
      return;
    }

    // Slow path: first-time registration (or partially torn-down state).
    if (map["getLayer"](sourceID)) {
      map["removeLayer"](sourceID);
    };
    if (map["getSource"](sourceID)) {
      map["removeSource"](sourceID);
    };
    map["addSource"](sourceID, {
      "type": "canvas",
      // animate:false — without it MapLibre re-uploads this canvas to a GPU texture on
      // *every* frame and keeps the map in a permanent render loop. Firefox has no zero-copy
      // canvas->texture path, so that cost is what makes large templates crawl there. Content
      // updates are pushed explicitly via the play()/pause() refresh below.
      "animate": false,
      "canvas": sourceID,
      "coordinates": [
        [ geoCoords1[1], geoCoords1[0] ],
        [ geoCoords2[1], geoCoords1[0] ],
        [ geoCoords2[1], geoCoords2[0] ],
        [ geoCoords1[1], geoCoords2[0] ],
      ],
    });
    // Find the insertion point before calling addLayer so we can use beforeId
    // and skip a separate moveLayer call.
    const hoverLayerName = "pixel-hover";
    const allLayers = map["getLayersOrder"]();
    const nextLayer = allLayers.find(layer => (
      (usage === "overlay" && layer.startsWith("bm-error-")) ||
      layer === hoverLayerName + "-ghost"
    ));
    map["addLayer"]({
      "id": sourceID,
      "source": sourceID,
      "type": "raster",
      "paint": {
          "raster-resampling": "nearest",
          "raster-opacity": initialOpacity
      }
    }, nextLayer);
    // add ghost layer once per session to prevent wplace inserting paint-preview
    // and paint-crosshair right before the hover layer
    if (!hoverGhostLayerAdded) {
      if (!map["getLayer"](hoverLayerName + "-ghost")) {
        map["addLayer"]({
          "id": hoverLayerName + "-ghost",
          "type": "raster",
          "source": hoverLayerName,
          "paint": {
              "raster-resampling": "nearest",
              "raster-opacity": 0.4
          }
        });
      }
      hoverGhostLayerAdded = true;
    } else {
      const currentLayers = map["getLayersOrder"]();
      if (currentLayers && currentLayers.length && currentLayers[currentLayers.length - 1] !== hoverLayerName + "-ghost") {
        map["moveLayer"](hoverLayerName + "-ghost");
      }
    }
  }, sourceID, geoCoords1, geoCoords2, usage, bmCanvas, getUsageLayersOpacity(usage));
}

/** Register a single canvas covering the full template extent (one MapTiler source+layer per template).
 * coords = [tileX, tileY, offsetX, offsetY] of the template's top-left pixel.
 * size = [width, height] in template pixels (before drawMultResult scaling).
 * source can be OffscreenCanvas or ImageBitmap.
 */
export async function addTemplateFullCanvas(sortID, coords, [width, height], source, usage) {
  const geoCoords1 = coordsTileCoordsToGeoCoords([coords[0], coords[1]], [coords[2], coords[3]], false);
  const geoCoords2 = coordsTileCoordsToGeoCoords([coords[0], coords[1]], [coords[2] + width, coords[3] + height], false);
  if (!bmCanvas[usage]) bmCanvas[usage] = {};
  let prefix = "BM";
  const sourceID = `${prefix}-${usage}-full-${sortID}`;
  bmCanvas[usage][sourceID] = [geoCoords1, geoCoords2];
  await syncTemplateCanvasSource({ id: sourceID }, source, { rasterSource: true });
  return controlMapTiler((map, sourceID, geoCoords1, geoCoords2, usage, bmCanvas, initialOpacity) => {
    document.head["__bmCanvas"] = bmCanvas;
    if (!document.getElementById(sourceID)) return; // unmounted meanwhile, see addTemplateCanvas
    if (map["getSource"](sourceID) && map["getLayer"](sourceID)) {
      const currentLayers = map["getLayersOrder"]?.() ?? [];
      const artIdx = currentLayers.indexOf("pixel-art-layer");
      const thisIdx = currentLayers.indexOf(sourceID);
      if (artIdx >= 0 && thisIdx < artIdx) {
        const hoverLayerName2 = "pixel-hover";
        const fixNextLayer = currentLayers.find(l => (
          (usage === "overlay" && l.startsWith("BM-error-")) ||
          l === hoverLayerName2 + "-ghost"
        ));
        map["moveLayer"](sourceID, fixNextLayer);
      }
      // animate:false means MapLibre uploads the canvas texture once and never again, so a
      // content update has to be pushed by hand. pause() runs prepare() while _playing is still
      // true, which re-uploads exactly once instead of once per frame.
      const canvasSource = map["getSource"](sourceID);
      if (canvasSource && typeof canvasSource["play"] === "function") {
        canvasSource["play"]();
        canvasSource["pause"]();
      }
      map["triggerRepaint"]?.();
      return;
    }
    if (map["getLayer"](sourceID)) map["removeLayer"](sourceID);
    if (map["getSource"](sourceID)) map["removeSource"](sourceID);
    const hoverLayerName = "pixel-hover";
    const allLayers = map["getLayersOrder"]();
    const nextLayer = allLayers.find(layer => (
      (usage === "overlay" && layer.startsWith("bm-error-")) ||
      layer === hoverLayerName + "-ghost"
    ));
    map["addSource"](sourceID, {
      "type": "canvas",
      // animate:false — without it MapLibre re-uploads this canvas to a GPU texture on
      // *every* frame and keeps the map in a permanent render loop. Firefox has no zero-copy
      // canvas->texture path, so that cost is what makes large templates crawl there. Content
      // updates are pushed explicitly via the play()/pause() refresh below.
      "animate": false,
      "canvas": sourceID,
      "coordinates": [
        [geoCoords1[1], geoCoords1[0]],
        [geoCoords2[1], geoCoords1[0]],
        [geoCoords2[1], geoCoords2[0]],
        [geoCoords1[1], geoCoords2[0]],
      ],
    });
    map["addLayer"]({
      "id": sourceID,
      "source": sourceID,
      "type": "raster",
      "paint": { "raster-resampling": "nearest", "raster-opacity": initialOpacity },
    }, nextLayer);
    if (!hoverGhostLayerAdded) {
      if (!map["getLayer"](hoverLayerName + "-ghost")) {
        map["addLayer"]({
          "id": hoverLayerName + "-ghost",
          "type": "raster",
          "source": hoverLayerName,
          "paint": { "raster-resampling": "nearest", "raster-opacity": 0.4 },
        });
      }
      hoverGhostLayerAdded = true;
    }
  }, sourceID, geoCoords1, geoCoords2, usage, bmCanvas, getUsageLayersOpacity(usage));
}

/** Register a styledata listener that re-adds any bmCanvas sources/layers after a style change.
 * Must be called once after the map is found (via doAfterMapFound).
 * Without this, wplace's map.setStyle() calls during initialization wipe custom overlay layers.
 */
export function registerBmCanvasRestoreOnStyleChange() {
  if (!isMapTilerLoaded()) {
    doAfterMapFound(registerBmCanvasRestoreOnStyleChange);
    return;
  }
  controlMapTiler((map, bmCanvas) => {
    document.head["__bmCanvas"] = bmCanvas;
    const handlerName = "bmCanvasRestore";
    const existing = (map["_listeners"]?.["styledata"] ?? []).find(l => l.name === handlerName);
    if (existing) return;
    const bmCanvasRestore = () => {
      const canvas = document.head["__bmCanvas"];
      if (!canvas) return;
      const hoverLayerName = "pixel-hover";
      ["overlay", "error"].forEach(usage => {
        if (!canvas[usage]) return;
        let prefix = "BM";
        const layers = map["getLayersOrder"]?.() ?? [];
        const nextLayer = layers.find(layer => (
          (usage === "overlay" && layer.startsWith(prefix + "-error-")) ||
          layer === hoverLayerName + "-ghost"
        ));
        const layerOrder = map["getLayersOrder"]?.() ?? [];
        const artLayerIdx = layerOrder.indexOf("pixel-art-layer");
        // Disabled templates keep their layers mounted at opacity 0; restoring them at 1 would make
        // a disabled template's crosses reappear on every style change.
        const hiddenSortIDs = document.head["__bmHiddenSortIDs"];
        const isHidden = (sourceID) => {
          if (!hiddenSortIDs || usage !== "overlay") return false;
          const sortID = sourceID.slice(sourceID.lastIndexOf("-") + 1);
          return hiddenSortIDs.has(sortID);
        };
        Object.entries(canvas[usage]).forEach(([sourceID, [geoCoords1, geoCoords2, kind]]) => {
          if (kind === "gpu") return; // drawn by the GPU layer, re-added below
          if (!document.getElementById(sourceID)) return; // a source without its canvas breaks the map
          const restoredOpacity = isHidden(sourceID) ? 0 : 1;
          if (!map["getSource"](sourceID)) {
            map["addSource"](sourceID, {
              "type": "canvas",
      // animate:false — without it MapLibre re-uploads this canvas to a GPU texture on
      // *every* frame and keeps the map in a permanent render loop. Firefox has no zero-copy
      // canvas->texture path, so that cost is what makes large templates crawl there. Content
      // updates are pushed explicitly via the play()/pause() refresh below.
      "animate": false,
              "canvas": sourceID,
              "coordinates": [
                [geoCoords1[1], geoCoords1[0]],
                [geoCoords2[1], geoCoords1[0]],
                [geoCoords2[1], geoCoords2[0]],
                [geoCoords1[1], geoCoords2[0]],
              ],
            });
          }
          if (!map["getLayer"](sourceID)) {
            map["addLayer"]({
              "id": sourceID,
              "type": "raster",
              "source": sourceID,
              "paint": { "raster-resampling": "nearest", "raster-opacity": restoredOpacity },
            }, nextLayer);
          } else if (artLayerIdx >= 0) {
            // Layer exists but may be below pixel-art-layer — fix ordering
            const currentOrder = map["getLayersOrder"]?.() ?? [];
            const thisIdx = currentOrder.indexOf(sourceID);
            const currentArtIdx = currentOrder.indexOf("pixel-art-layer");
            if (currentArtIdx >= 0 && thisIdx < currentArtIdx) {
              map["moveLayer"](sourceID, nextLayer);
            }
          }
        });
      });
    };
    // The GPU overlay layer is part of the style too. Its layer object is kept on
    // document.head.__bmGpuOverlay, so re-adding it needs nothing from outside this function.
    const restoreGpuLayer = (attempt = 0) => {
      const gpu = document.head["__bmGpuOverlay"];
      if (!gpu?.layer || gpu.failed || !gpu.order?.length) return;
      if (map["getLayer"](gpu.layer.id)) { try { gpu.fixOrder?.(); } catch (_) {} return; }
      const order = map["getLayersOrder"]?.() ?? [];
      const before = order.find((id) => id.startsWith("BM" + "-error-") || id === "pixel-hover-ghost");
      try {
        map["addLayer"](gpu.layer, before);
        if (gpu.diag) gpu.diag.restored = (gpu.diag.restored ?? 0) + 1;
      } catch (error) {
        // Rejected while the new style is still loading; try again shortly rather than leaving
        // the overlay gone until the next chunk happens to be mounted.
        if (gpu.diag) gpu.diag.lastRestoreError = String(error?.message || error);
        if (attempt < 20) setTimeout(() => restoreGpuLayer(attempt + 1), 250);
      }
    };
    const restoreAll = bmCanvasRestore;
    const bmCanvasRestoreWithGpu = () => { restoreAll(); restoreGpuLayer(0); };
    Object.defineProperty(bmCanvasRestoreWithGpu, "name", { value: handlerName });
    map["on"]("styledata", bmCanvasRestoreWithGpu);
  }, bmCanvas);
}


/** remove layers from a specified template from Maptiler's Source
 * @param {string?} usage
 * @param {string?} sortID
 * @since 0.86.1
 */
export function removeLayer(usage = null, sortID = null) {
  // sourceID = null: remove all
  const matchSuffix = sortID ? "-" + sortID : "";
  const toRemove = [];
  const removeUsages = usage ? [usage] : ["overlay", "error"];
  removeUsages.forEach(usage => {
    Object.keys(bmCanvas[usage] ?? {}).forEach(sourceID => {
      if (sourceID.endsWith(matchSuffix)) {
        delete bmCanvas[usage][sourceID];
        toRemove.push(sourceID);
      }
    });
  })
  removeGpuOverlayIds(toRemove);
  return controlMapTiler((map, toRemove, bmCanvas) => {
    document.head["__bmCanvas"] = bmCanvas; // sync bmCanvas to document
    toRemove.forEach(sourceID => {
      if (map["getLayer"](sourceID)) {
        map["removeLayer"](sourceID);
      };
      if (map["getSource"](sourceID)) {
        map["removeSource"](sourceID);
      };
      const canvas = document.getElementById(sourceID);
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
        canvas.remove();
      };
    })
  }, toRemove, bmCanvas);
}

// Opacity last applied per usage, so layers created afterwards start at it (error map on = the
// overlay layers are hidden) instead of flashing at 1 until the next setUsageLayersOpacity.
const usageLayersOpacity = Object.create(null);
export function getUsageLayersOpacity(usage) {
  return usageLayersOpacity[usage] ?? 1;
}

export function setUsageLayersOpacity(usage, opacity) {
  usageLayersOpacity[usage] = opacity;
  if (usage === 'overlay') {
    // Always, even with nothing on the GPU layer right now: its opacity outlives its chunks, so
    // a skipped "back to 1" would leave every later chunk invisible.
    try { controlMapTiler(bmGpuOverlayPageOp, 'usageOpacity', opacity); } catch (_) {}
  }
  const sourceIDs = Object.keys(bmCanvas[usage] ?? {});
  if (!sourceIDs.length) return;
  controlMapTiler((map, sourceIDs, opacity) => {
    sourceIDs.forEach(sourceID => {
      if (map['getLayer'](sourceID)) {
        map['setPaintProperty'](sourceID, 'raster-opacity', opacity);
      }
    });
  }, sourceIDs, opacity);
}

/** Set opacity for all overlay layers belonging to a specific template sortID.
 * Used to show/hide a template without removing and re-registering its layers.
 */
export function setTemplateSortIDLayersOpacity(sortID, opacity) {
  const suffix = `-${sortID}`;
  // Record which templates are hidden so the styledata restore can re-create their layers at the
  // right opacity. Disabling never removes layers, so without this a style change re-adds a
  // disabled template's layers at the hardcoded opacity 1 and its crosses reappear.
  // On document.head because the restore callback is serialized into the page context.
  try {
    const hidden = document.head['__bmHiddenSortIDs'] instanceof Set
      ? document.head['__bmHiddenSortIDs']
      : new Set();
    if (opacity === 0) hidden.add(String(sortID)); else hidden.delete(String(sortID));
    document.head['__bmHiddenSortIDs'] = hidden;
  } catch (_) {}
  try { controlMapTiler(bmGpuOverlayPageOp, 'hidden', { sortID: String(sortID), hidden: opacity === 0 }); } catch (_) {}
  // matches both per-tile IDs (BM-overlay-tileKey-sortID) and full-canvas IDs (BM-overlay-full-sortID)
  const sourceIDs = Object.keys(bmCanvas['overlay'] ?? {}).filter(id => id.endsWith(suffix));
  if (!sourceIDs.length) return;
  controlMapTiler((map, sourceIDs, opacity) => {
    sourceIDs.forEach(sourceID => {
      if (map['getLayer'](sourceID)) {
        map['setPaintProperty'](sourceID, 'raster-opacity', opacity);
      }
    });
  }, sourceIDs, opacity);
}

export function removeTemplateCanvasSources(sourceIDs, usage = "overlay") {
  const safeSourceIDs = Array.isArray(sourceIDs)
    ? sourceIDs.filter((sourceID) => typeof sourceID === 'string' && sourceID)
    : [];
  if (!safeSourceIDs.length) return;
  removeGpuOverlayIds(safeSourceIDs);

  safeSourceIDs.forEach((sourceID) => {
    if (bmCanvas[usage]?.[sourceID] !== undefined) {
      delete bmCanvas[usage][sourceID];
    }
  });

  return controlMapTiler((map, sourceIDs, bmCanvas) => {
    document.head["__bmCanvas"] = bmCanvas;
    sourceIDs.forEach((sourceID) => {
      if (map["getLayer"](sourceID)) {
        map["removeLayer"](sourceID);
      }
      if (map["getSource"](sourceID)) {
        map["removeSource"](sourceID);
      }
      const canvas = document.getElementById(sourceID);
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
        canvas.remove();
      }
    });
  }, safeSourceIDs, bmCanvas);
}

export function getMountedTemplateCanvasSourceIDs(usage = "overlay", sourceIDs = null) {
  const safeSourceIDs = Array.isArray(sourceIDs)
    ? sourceIDs.filter((sourceID) => typeof sourceID === 'string' && sourceID)
    : Object.keys(bmCanvas[usage] ?? {});
  if (!safeSourceIDs.length) return [];
  // GPU-drawn IDs have no map source or layer of their own; their canvas is what is mounted.
  const gpuMounted = safeSourceIDs.filter((id) => gpuOverlayIds.has(id) && document.getElementById(id));
  if (gpuMounted.length) {
    const rest = safeSourceIDs.filter((id) => !gpuOverlayIds.has(id));
    return rest.length ? [...gpuMounted, ...getMountedTemplateCanvasSourceIDs(usage, rest)] : gpuMounted;
  }

  try {
    return controlMapTiler((map, sourceIDs) => {
      return sourceIDs.filter((sourceID) => {
        const canvas = document.getElementById(sourceID);
        return !!canvas && !!map["getSource"](sourceID) && !!map["getLayer"](sourceID);
      });
    }, safeSourceIDs) ?? [];
  } catch (_) {
    return safeSourceIDs.filter((sourceID) => document.getElementById(sourceID));
  }
}

/** Try to force the on-screen tiles to be refreshed
 * @since 0.85.37
 */
export function forceRefreshTiles() {
  if (suppressForcedTileRefresh) {
    return;
  }
  profiler.start('forceRefreshTiles');
  try {
    return controlMapTiler(map => {
      return map["refreshTiles"]("pixel-art-layer");
    });
  } catch (ignored) {
  } finally {
    profiler.end('forceRefreshTiles');
  }
}

/** The theme list used by wplace.live
 * Format: themeName: [label, darkUI, skin]
 *
 * `darkUI` must be a value wplace itself accepts. Its theme store validates the
 * stored value with `theme !== "dark" && theme !== "custom-winter" -> "custom-winter"`
 * and re-writes `data-theme` on <html>, so any other value we set there is thrown
 * away and the site UI falls back to the light theme.
 *
 * `skin` is our own extra flavour, applied as `data-rm-theme` (an attribute wplace
 * never touches) so overlay.css can restyle on top of a valid wplace theme.
 * @since 0.85.40
 */
export const themeList = {
  "liberty": ["Liberty (Default)", "custom-winter"],
  "bright": ["Bright", "custom-winter"],
  "positron": ["Positron", "custom-winter"],
  "dark": ["Dark", "dark"],
  "fiord": ["Fiord (Dark)", "dark"],
  "halloween": ["Fiord (Halloween)", "dark", "halloween"],
};

/** Layout themes that also restyle wplace's own UI with the skin of the same name. */
const LAYOUT_THEME_SKINS = { halloween: 'halloween' };

/** The skin the map theme asked for (setTheme), '' for none. */
let mapThemeSkin = '';

/** Sets the `data-rm-theme` page flag (the wplace skin overlay.css keys on) from the two places
 * that can ask for one: the map theme (setTheme) and RusMarble's layout theme (`data-layout-theme`
 * on #bm-overlay). The map theme's skin wins when both are set.
 */
export function syncSiteSkin() {
  const layoutTheme = document.getElementById('bm-overlay')?.dataset?.layoutTheme ?? '';
  const skin = mapThemeSkin || LAYOUT_THEME_SKINS[layoutTheme] || '';
  setPageFlag('data-rm-theme', skin || null);
}

const DEFERRED_THEME_RETRY_MS = 500;
let deferredThemeTimer = 0;

/** Override the map theme
 * @since 0.85.40
 */
export function setTheme(themeName) {
  if (!themeList[themeName]) return;
  const dataTheme = themeList[themeName][1];
  const skin = themeList[themeName][2];
  document.documentElement.dataset["theme"] = dataTheme; // wplace's own attribute
  mapThemeSkin = skin || '';
  syncSiteSkin();
  // Don't change the map style while drawing: the style is applied once the paint panel is closed.
  // The latest request wins. The site's own controls are never pressed for this.
  clearTimeout(deferredThemeTimer);
  if (!document.querySelector(".flex>.btn.btn-square.relative.shadow-md")) {
    deferredThemeTimer = setTimeout(() => { void setTheme(themeName); }, DEFERRED_THEME_RETRY_MS);
    return Promise.resolve(null);
  }
  return controlMapTiler((map, themeName, bmCanvas) => {
    document.head["__bmCanvas"] = bmCanvas; // sync bmCanvas to document
    // The default pixel-hover styledata callback only triggers once that we cannot reset
    // May try to somehow get the current source / layer as reference, but that is also not reliable enough.
    const artLayerName = "pixel-art-layer";
    const hoverLayerName = "pixel-hover";
    let hoverLayerSource = map["getSource"](hoverLayerName); // prevent recreation
    const restoreLayers = async () => { // one problem: pixel-hover may has a lower order than pixel-art-layer, need to make sure pixel-art-layer exists before recreating pixel-hover
      if (!map["getSource"](artLayerName)) {
        map["addSource"](artLayerName, {
          "type": "raster",
          "tiles": ['https://backend.wplace.live/files/s0/tiles/{x}/{y}.png'],
          "minzoom": 11,
          "maxzoom": 11,
          "tileSize": window.innerWidth > 640 ? 550 : 400
        });
      };
      if (!map["getLayer"](artLayerName)) {
        map["addLayer"]({
          "id": artLayerName,
          "type": "raster",
          "source": artLayerName,
          "paint": {
              "raster-resampling": "nearest",
              "raster-opacity": 1
          }
        });
      };
      if (!map["getSource"](hoverLayerName)) {
        if (hoverLayerSource) { 
          map["addSource"](hoverLayerName, {
            "type": "canvas",
      // animate:false — without it MapLibre re-uploads this canvas to a GPU texture on
      // *every* frame and keeps the map in a permanent render loop. Firefox has no zero-copy
      // canvas->texture path, so that cost is what makes large templates crawl there. Content
      // updates are pushed explicitly via the play()/pause() refresh below.
      "animate": false,
            "canvas": hoverLayerSource.canvas,
            "coordinates": hoverLayerSource.coordinates
          });
        } else {
          const hoverCanvas = document.createElement("canvas");
          const hoverImg = document.createElement("img");
          hoverImg.src = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAAAAACoWZBhAAAAAXNSR0IArs4c6QAAACpJREFUeNpj+AsEZ86ASIa/DAwMZ84ACRDzDBigMs/AARITq1oUwxBWAADaREUdDMswKwAAAABJRU5ErkJggg==";
          await new Promise(resolve => hoverImg.addEventListener("load", () => resolve(hoverImg)));
          hoverCanvas.width = hoverImg.naturalWidth,
          hoverCanvas.height = hoverImg.naturalHeight;
          const hoverContext = hoverCanvas.getContext("2d");
          hoverContext.drawImage(hoverImg, 0, 0);
          const epsilon = 1e-5;
          const bounds = [
            [0, 0],
            [epsilon, 0],
            [epsilon, -epsilon],
            [0, -epsilon]
          ];
          
          hoverLayerSource = {
            "type": "canvas",
      // animate:false — without it MapLibre re-uploads this canvas to a GPU texture on
      // *every* frame and keeps the map in a permanent render loop. Firefox has no zero-copy
      // canvas->texture path, so that cost is what makes large templates crawl there. Content
      // updates are pushed explicitly via the play()/pause() refresh below.
      "animate": false,
            "canvas": hoverCanvas,
            "coordinates": bounds
          };
          map["addSource"](hoverLayerName, hoverLayerSource);
        };
      };
      if (!map["getLayer"](hoverLayerName)) {
        map["addLayer"]({
          "id": hoverLayerName,
          "type": "raster",
          "source": hoverLayerName,
          "paint": {
              "raster-resampling": "nearest",
              "raster-opacity": 0.4
          }
        });
      } else {
        // check layer order
        let prefix = "BM"; // avoid that mangleSelectors
        const layers = map["getLayersOrder"]();
        const nextLayer = layers.find(layer => (
          layer.startsWith(prefix + "-overlay-") ||
          layer.startsWith(prefix + "-error-") ||
          layer === hoverLayerName + "-ghost"
        ));
        const thisIndex = layers.indexOf(hoverLayerName);
        const nextIndex = nextLayer === undefined ? layers.length : layers.indexOf(nextLayer);
        if (thisIndex + 1 !== nextIndex) {
          consoleLog("moveLayer", hoverLayerName, nextLayer);
          map["moveLayer"](hoverLayerName, nextLayer);
        }
      };
      // add ghost layer to prevent wplace inserting paint-preview and paint-crosshair right before the hover layer
      if (!map["getLayer"](hoverLayerName + "-ghost")) {
        map["addLayer"]({
          "id": hoverLayerName + "-ghost",
          "type": "raster",
          "source": hoverLayerName,
          "paint": {
              "raster-resampling": "nearest",
              "raster-opacity": 0.4
          }
        });
      } else {
        const layers = map["getLayersOrder"]();
        if (layers && layers.length && layers[layers.length - 1] !== hoverLayerName + "-ghost") {
          consoleLog("moveLayer", hoverLayerName + "-ghost");
          map["moveLayer"](hoverLayerName + "-ghost"); // move to top
        }
      }
      // fix layer order:
      // art-layer -> preview -> crosshair -> hover -> bm-overlay -> bm-error -> hover-ghost
      const bmCanvas = document.head["__bmCanvas"];
      if (bmCanvas) {
        ["overlay", "error"].forEach(usage => {
          if (bmCanvas[usage]) {
            let prefix = "BM"; // avoid that mangleSelectors
            const layers = map["getLayersOrder"]();
            const nextLayer = layers.find(layer => (
              (usage === "overlay" && layer.startsWith(prefix + "-error-")) ||
              layer === hoverLayerName + "-ghost"
            ));
            consoleLog("nextLayer", nextLayer);
            Object.entries(bmCanvas[usage]).forEach(([sourceID, [geoCoords1, geoCoords2, kind]]) => {
              // Drawn by the GPU overlay layer. Its canvas holds the 1x texture, so mounting it
              // as a canvas source showed every template pixel as a filled block over the crosses.
              if (kind === "gpu") return;
              if (!map["getSource"](sourceID)) {
                map["addSource"](sourceID, {
                  "type": "canvas",
      // animate:false — without it MapLibre re-uploads this canvas to a GPU texture on
      // *every* frame and keeps the map in a permanent render loop. Firefox has no zero-copy
      // canvas->texture path, so that cost is what makes large templates crawl there. Content
      // updates are pushed explicitly via the play()/pause() refresh below.
      "animate": false,
                  "canvas": sourceID,
                  "coordinates": [
                    [ geoCoords1[1], geoCoords1[0] ],
                    [ geoCoords2[1], geoCoords1[0] ],
                    [ geoCoords2[1], geoCoords2[0] ],
                    [ geoCoords1[1], geoCoords2[0] ],
                  ],
                });
              };
              consoleLog("layers", layers.slice(-5));
              if (!map["getLayer"](sourceID)) {
                map["addLayer"]({
                  "id": sourceID,
                  "type": "raster",
                  "source": sourceID,
                  "paint": {
                      "raster-resampling": "nearest",
                      "raster-opacity": 1
                  }
                });
                // Notice that moveLayer itself also fires pixeldata event from _layerOrderChanged
                consoleLog("moveLayer", sourceID, nextLayer);
                map["moveLayer"](sourceID, nextLayer);
              } else {
                // check index order — move if above ghost OR below pixel-art-layer
                const currentLayers2 = map["getLayersOrder"]?.() ?? [];
                const thisIndex = currentLayers2.indexOf(sourceID);
                const nextIndex = nextLayer === undefined ? currentLayers2.length : currentLayers2.indexOf(nextLayer);
                const artIndex = currentLayers2.indexOf(artLayerName);
                const belowArt = artIndex >= 0 && thisIndex < artIndex;
                const aboveGhost = thisIndex > nextIndex;
                if (belowArt || aboveGhost) {
                  consoleLog("moveLayer", sourceID, nextLayer);
                  map["moveLayer"](sourceID, nextLayer);
                }
              };
            })
          };
        })
      }
    }
    const restoreLayersName = "restoreLayers";
    const existingRestoreLayers = (map["_listeners"]["styledata"] ?? []).find(listener => listener.name === restoreLayersName);
    if (!existingRestoreLayers) { // only need to register once
      // map.once would not work, since there may be race condition stealing the event before pixel-data is removed
      restoreLayers.name = restoreLayersName;
      map["on"]("styledata", restoreLayers);
    };
    map["setStyle"]("https://maps.wplace.live/styles/" + themeName, {});
    return null;
  }, themeName === "halloween" ? "fiord" : themeName, bmCanvas);
}

export var overrideRandom = {
  "data": null
}; // The coordinates to override teleportation

const TELEPORT_MARKER_MS = 10000;
const TELEPORT_MARKER_FADE_MS = 1500;
/** Extra px around the marker that still counts as clicking on it. */
const TELEPORT_MARKER_HIT_SLOP_PX = 6;
const TELEPORT_MARKER_MIN_PX = 14;
/** @type {{el: HTMLElement, raf: number, onPointerDown: (event: PointerEvent) => void} | null} */
let teleportMarker = null;

/** Removes the teleport target marker, if one is shown. */
export function hideTeleportMarker() {
  if (!teleportMarker) return;
  cancelAnimationFrame(teleportMarker.raf);
  window.removeEventListener('pointerdown', teleportMarker.onPointerDown, true);
  teleportMarker.el.remove();
  teleportMarker = null;
}

/** Outlines a teleport target on the map: our own overlay element, following the map while it
 * moves. It replaces the pixel-info window the site used to open there, so nothing on the site
 * is pressed. Gone after TELEPORT_MARKER_MS or once the user presses on it; it never takes
 * pointer input itself (the press goes on to the site unchanged, it is only looked at).
 * @param {number[]} northWest - [lat, lng] of the area's top-left corner
 * @param {number[]} [southEast] - [lat, lng] of its bottom-right corner; a point when omitted
 */
export function showTeleportMarker(northWest, southEast = northWest) {
  hideTeleportMarker();
  const el = document.createElement('div');
  el.setAttribute('aria-hidden', 'true');
  Object.assign(el.style, {
    position: 'fixed', left: '0px', top: '0px', width: '0px', height: '0px', display: 'none',
    boxSizing: 'border-box', pointerEvents: 'none', zIndex: '10', borderRadius: '3px',
    border: '2px solid #ff2d55', outline: '2px solid rgba(255, 255, 255, 0.95)', outlineOffset: '0px',
  });
  document.body.appendChild(el);
  const started = performance.now();
  const marker = {
    el,
    raf: 0,
    onPointerDown: (event) => {
      if (el.style.display === 'none') return;
      const rect = el.getBoundingClientRect();
      const slop = TELEPORT_MARKER_HIT_SLOP_PX;
      if (event.clientX >= rect.left - slop && event.clientX <= rect.right + slop
        && event.clientY >= rect.top - slop && event.clientY <= rect.bottom + slop) {
        hideTeleportMarker();
      }
    },
  };
  // Passive and capture-phase: sees the press first, never stops or alters it.
  window.addEventListener('pointerdown', marker.onPointerDown, { capture: true, passive: true });
  const tick = () => {
    if (teleportMarker !== marker) return;
    const elapsed = performance.now() - started;
    if (elapsed > TELEPORT_MARKER_MS) { hideTeleportMarker(); return; }
    const canvas = getMapCanvasElement();
    const a = canvas ? projectGeoToScreen(northWest[0], northWest[1]) : null;
    const b = a ? projectGeoToScreen(southEast[0], southEast[1]) : null;
    if (a && b) {
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(TELEPORT_MARKER_MIN_PX, Math.abs(b.x - a.x));
      const height = Math.max(TELEPORT_MARKER_MIN_PX, Math.abs(b.y - a.y));
      const centreX = rect.left + (a.x + b.x) / 2;
      const centreY = rect.top + (a.y + b.y) / 2;
      el.style.left = `${centreX - width / 2}px`;
      el.style.top = `${centreY - height / 2}px`;
      el.style.width = `${width}px`;
      el.style.height = `${height}px`;
      // A slow pulse, fading out at the end.
      const pulse = 0.5 + 0.5 * Math.sin(elapsed / 180);
      el.style.boxShadow = `0 0 ${6 + 8 * pulse}px ${2 + 3 * pulse}px rgba(255, 45, 85, 0.75)`;
      el.style.opacity = String(Math.min(1, (TELEPORT_MARKER_MS - elapsed) / TELEPORT_MARKER_FADE_MS));
      el.style.display = 'block';
    } else {
      el.style.display = 'none';
    }
    marker.raf = requestAnimationFrame(tick);
  };
  teleportMarker = marker;
  marker.raf = requestAnimationFrame(tick);
}

/** Teleport user to coordinate
 * @param {*} lat - latitude
 * @param {*} lng - longitude
 * @param {{ revealPixelInfo?: boolean }?} options
 * @since 0.85.9
 */
export async function teleportToGeoCoords(lat, lng, options = null) {
  // Without the map handle yet (early in boot, before the site has called into the map), wait
  // for it rather than reloading: the jump keeps the page, its state and the session.
  if (isMapTilerLoaded() || await waitForMapHandle(TELEPORT_MAP_WAIT_MS)) {
    controlMapTiler((map, lat, lng) => {
      map["jumpTo"]({'center': [lng, lat], 'zoom': 16});
    }, lat, lng);
    // Marks the target where the site's pixel info used to open (revealPixelInfo: false = none).
    if (options?.revealPixelInfo !== false) {
      showTeleportMarker(options?.markNorthWest ?? [lat, lng], options?.markSouthEast ?? options?.markNorthWest ?? [lat, lng]);
    }
    return;
  }
  // Still no map: try the registered fallback, if any, before reloading the page.
  if (teleportPressFallback) {
    try {
      if (await teleportPressFallback(lat, lng)) return;
    } catch (_) {}
  }
  // The final resort.
  window.location.href = `https://wplace.live/?lat=${lat}&lng=${lng}&zoom=16`;
}

/** How long a teleport waits for the map handle before falling back. */
const TELEPORT_MAP_WAIT_MS = 8000;

/** Polls for the map handle for up to `ms`; resolves whether it was found. */
async function waitForMapHandle(ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    if (isMapTilerLoaded()) return true;
  }
  return false;
}

/** @type {((lat: number, lng: number) => Promise<boolean>) | null} */
let teleportPressFallback = null;

/** Registers an optional no-map teleport fallback. It resolves true when it moved the camera.
 * @param {((lat: number, lng: number) => Promise<boolean>) | null} fn
 */
export function setTeleportPressFallback(fn) {
  teleportPressFallback = typeof fn === 'function' ? fn : null;
}


/** Teleport user to coordinate
 * @param {number[]} coordsTile
 * @param {number[]} coordsPixel
 * @param {{ revealPixelInfo?: boolean }?} options
 * @since 0.85.9
 */
export async function teleportToTileCoords(coordsTile, coordsPixel, options = null) {
  const geoCoords = coordsTileCoordsToGeoCoords(coordsTile, coordsPixel);
  // The marker outlines the whole pixel, not just its centre.
  const markNorthWest = coordsTileCoordsToGeoCoords(coordsTile, coordsPixel, false);
  const markSouthEast = coordsTileCoordsToGeoCoords(coordsTile, [coordsPixel[0] + 1, coordsPixel[1] + 1], false);
  await teleportToGeoCoords(geoCoords[0], geoCoords[1], { ...(options ?? {}), markNorthWest, markSouthEast });
}

/** Returns the real World coordinates
 * @param {number[]} coordsTile
 * @param {number[]} coordsPixel
 * @param {boolean} center
 * @returns {number[]} [latitude, longitude]
 * @since 0.85.4
 */
export function coordsTileCoordsToGeoCoords(coordsTile, coordsPixel, center = true) {
  const offset = center ? 0.5 : 0;
  const relX = (coordsTile[0] * 1000 + coordsPixel[0] + offset) / (2048 * 1000); // Relative X
  const relY = 1 - (coordsTile[1] * 1000 + coordsPixel[1] + offset) / (2048 * 1000); // Relative Y
  return [
    360 * Math.atan(Math.exp((relY * 2 - 1) * Math.PI)) / Math.PI - 90,
    relX * 360 - 180
  ];
}

/** Returns the tile World coordinates
 * @param {number} latitude
 * @param {number} longitude
 * @param {boolean} truncate
 * @returns {number[][]} [coordsTile, coordsPixel]
 * @since 0.85.4
 */
export function coordsGeoCoordsToTileCoords(latitude, longitude, truncate = true) {
  const relX = (longitude + 180) / 360;
  const relY = (Math.log(Math.tan((90 + latitude) * Math.PI / 360)) / Math.PI + 1) / 2;
  const tileX = relX * 2048 * 1000;
  const tileY = (1 - relY) * 2048 * 1000;
  const coordsPixel = truncate ? [
    Math.floor(tileX % 1000),
    Math.floor(tileY % 1000)
  ] : [
    tileX % 1000,
    tileY % 1000
  ]
  return [
    [
      Math.floor(tileX / 1000),
      Math.floor(tileY / 1000)
    ], coordsPixel
  ];
}

/** Zooms the map as one wheel event over a viewport point would, through the map API: the map
 * itself is sent no event. Uses MapLibre's own wheel curve (wheel 1/450, trackpad 1/100).
 * @param {number} deltaY
 * @param {number} deltaMode - WheelEvent.deltaMode (0 px, 1 line, 2 page)
 * @param {number} clientX
 * @param {number} clientY
 */
export function wheelZoomMap(deltaY, deltaMode, clientX, clientY) {
  return controlMapTiler((map, deltaY, deltaMode, clientX, clientY) => {
    const rect = map["getCanvas"]()["getBoundingClientRect"]();
    const delta = deltaY * (deltaMode === 1 ? 40 : deltaMode === 2 ? 800 : 1);
    if (!delta) return null;
    const rate = Math.abs(delta) < 4.000244140625 ? 1 / 100 : 1 / 450;
    const zoomDelta = Math.log2(2 / (1 + Math.exp(-Math.abs(delta * rate)))) * (delta > 0 ? -1 : 1);
    const around = map["unproject"]([clientX - rect.left, clientY - rect.top]);
    map["zoomTo"](map["getZoom"]() + zoomDelta, { "around": around, "duration": 0 });
    return null;
  }, deltaY, deltaMode, clientX, clientY);
}

/** Get the displacement in pixels per wplace pixel
 * @param {number} zoom
 * @since 0.86.10
 */
export function setZoom(zoom) {
  return controlMapTiler((map, zoom) => {
    return map["setZoom"](zoom);
  }, zoom);
}

/** Reads the map's current zoom level.
 * @returns {number|null} the zoom level, or null if the map is unavailable
 * @since 0.87.71
 */
export function getZoom() {
  try {
    const zoom = controlMapTiler(map => map["getZoom"]());
    return Number.isFinite(zoom) ? zoom : null;
  } catch (_) {
    return null;
  }
}

var isMapFound = false;
var mapFoundHandlers = [];

/** Set up function to be called when map is found
 * @since 0.86.1
 */
export function doAfterMapFound(func) {
  if (isMapFound) return func();
  mapFoundHandlers.push(func);
}

/** Moves the camera to a centre and zoom in one step, without animation.
 * @param {number} lat
 * @param {number} lng
 * @param {number} zoom
 * @returns {boolean} whether the map was reachable
 * @since 0.87.138
 */
export function jumpCameraTo(lat, lng, zoom) {
  if (!isMapTilerLoaded()) return false;
  controlMapTiler((map, lat, lng, zoom) => {
    map["jumpTo"]({ "center": [lng, lat], "zoom": zoom });
  }, lat, lng, zoom);
  return true;
}

/** Pan the map by a given offset
 * @param {number[]} offset - The offset to pan the map by, in pixels.
 * @since 0.86.5
 */
export function panMap(offset) {
  controlMapTiler((map, offset) => {
    map["panBy"](offset, {
      "duration": 0
    });
  }, offset);
}


const ARCHIVE_ORIGIN = 'https://wplace.eralyon.net';
const ARCHIVE_BACKGROUND_LAYER_ID = 'bm-archive-background';
const ARCHIVE_PROTOCOL = 'wpa'; // custom MapLibre protocol — not prefixed bm- to avoid CSS mangler
let archiveProtocolRegistered = false;
let archiveBgRestoreRegistered = false;
/** Last source tile URL applied, so the styledata handler can rebuild the layer after
 * wplace replaces the map style. Null while the background is disabled.
 * @since 0.87.71
 */
let archiveBgActiveTileUrl = null;
/** The archive serves a standard z0-11 XYZ pyramid with 512px tiles (same config the
 * wplace.eralyon.net viewer itself uses), unlike wplace's own single-zoom art layer.
 * @since 0.87.70
 */
const ARCHIVE_MAX_ZOOM = 11;
/** Above this map zoom the live canvas is what matters, so the archive layer stops drawing
 * entirely — MapLibre renders a layer only while `zoom < maxzoom`. Below it wplace shows no
 * live canvas at all, which is where the archive background is actually useful.
 * @since 0.87.71
 */
const ARCHIVE_BACKGROUND_LAYER_MAX_ZOOM = 10.603287908412021;
const ARCHIVE_TILE_SIZE = 512;

/** The archive has no z10 pyramid level; see loadMissingZoomTile.
 * @since 0.87.81
 */
const ARCHIVE_MISSING_ZOOM = 10;

/** z9 tiles being loaded for loadMissingZoomTile, by URL. */
const missingZoomParents = new Map();

/** Stands in for a tile of the missing level: its quarter of the z9 tile, enlarged. Failing the
 * request instead makes MapLibre count the tile as done while it still has to fetch the z9 one,
 * and archive mode would swap to a snapshot that is not there yet.
 */
async function loadMissingZoomTile(origin, version, x, y) {
  const parentUrl = `${origin}/tiles/${version}/${ARCHIVE_MISSING_ZOOM - 1}/${x >> 1}/${y >> 1}.png`;
  // Its four quarters are asked for together: decode it once for all of them.
  let request = missingZoomParents.get(parentUrl);
  if (!request) {
    request = loadArchiveTile(parentUrl).finally(() => missingZoomParents.delete(parentUrl));
    missingZoomParents.set(parentUrl, request);
  }
  const parent = await request;
  const image = await createImageBitmap(new Blob([parent], { type: 'image/png' }));
  const { width, height } = image;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  context.imageSmoothingEnabled = false;
  context.drawImage(image, (x & 1) * width / 2, (y & 1) * height / 2, width / 2, height / 2, 0, 0, width, height);
  image.close();
  return (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer();
}

/** Resolve one archive tile, as PNG bytes.
 *
 * Used by both tile paths: the MapLibre protocol handler (when `addProtocol` is reachable)
 * and the GM_xmlhttpRequest proxy in main.js that serves the plain-https fallback. The
 * incoming URL still looks like `.../tiles/<version>/<z>/<x>/<y>.png` — that is the shape
 * the map source and the fetch hooks are keyed on — but no such file exists any more, so
 * it is only an address here: the bytes come from the weekly `.zst` bundle and are decoded
 * for `<version>` locally.
 * @since 0.87.70
 */
export async function loadArchiveTile(url) {
  const match = url.match(/^(https?:\/\/[^/]+)\/tiles\/([^/]+)\/(\d+)\/(\d+)\/(\d+)\.png/);
  if (!match) throw new Error(`unrecognized archive tile url: ${url}`);
  const [, origin, version, z, x, y] = match;
  if (Number(z) === ARCHIVE_MISSING_ZOOM) return loadMissingZoomTile(origin, version, Number(x), Number(y));

  archiveModeTiles?.onRequest(version, `${z}/${x}/${y}`);
  let container;
  try {
    container = await fetchArchiveContainer(archiveTileUrl(origin, version, z, x, y));
  } catch (error) {
    archiveModeTiles?.onError(version);
    throw error;
  }
  if (!container) throw new Error('archive tile unavailable');
  // Archive mode moved on to another snapshot while this one downloaded: decoding is the slow
  // part and blocks the page, so skip it.
  if (archiveModeTiles && !archiveModeTiles.isWanted(version)
    && !archiveBgActiveTileUrl?.includes(`/tiles/${version}/`)) throw new Error('archive snapshot no longer shown');
  return await decodeArchiveTile(version, container);
}

/** Resolve the layer the archive background must be inserted before, so it renders *above*
 * wplace's live canvas but still below BlueMarble's own template/error overlays and the hover
 * layer. At low zoom `pixel-art-layer` is absent entirely — there the archive is simply drawn
 * under the BM overlays, or on top if none exist yet.
 * @since 0.87.71
 */
function findArchiveBgBeforeLayer(map) {
  const layers = map['getLayersOrder']?.() ?? [];
  const isAboveArchive = (layer) => layer.startsWith('BM-') || layer.startsWith('pixel-hover');
  const artIdx = layers.indexOf('pixel-art-layer');
  const searchFrom = artIdx >= 0 ? artIdx + 1 : 0;
  return layers.slice(searchFrom).find(isAboveArchive);
}

/** (Re)create the archive source + layer for a tile URL. Recreates rather than calling
 * `setTiles` when the URL changed, because `setTiles` leaves already-rendered tiles of the
 * previous archive version on screen.
 * @since 0.87.71
 */
function addArchiveBgLayer(map, sourceTileUrl) {
  const id = ARCHIVE_BACKGROUND_LAYER_ID;
  const existing = map['getSource'](id);
  const urlChanged = existing && existing['tiles']?.[0] !== sourceTileUrl;

  if (!existing || urlChanged) {
    if (existing) {
      if (map['getLayer'](id)) map['removeLayer'](id);
      map['removeSource'](id);
    }
    map['addSource'](id, {
      'type': 'raster',
      'tiles': [sourceTileUrl],
      'minzoom': 0,
      'maxzoom': ARCHIVE_MAX_ZOOM,
      'tileSize': ARCHIVE_TILE_SIZE,
    });
  }

  const beforeLayer = findArchiveBgBeforeLayer(map);
  if (!map['getLayer'](id)) {
    map['addLayer']({
      'id': id,
      'type': 'raster',
      'source': id,
      'minzoom': 0,
      'maxzoom': ARCHIVE_BACKGROUND_LAYER_MAX_ZOOM,
      'paint': {
        'raster-resampling': 'nearest',
        'raster-opacity': 1,
      },
    }, beforeLayer);
  } else {
    // A layer that survived a style rebuild may predate the zoom cap — reassert it.
    map['setLayerZoomRange']?.(id, 0, ARCHIVE_BACKGROUND_LAYER_MAX_ZOOM);
    // Layer survived but may have drifted below pixel-art-layer after a style rebuild.
    const order = map['getLayersOrder']?.() ?? [];
    const artIdx = order.indexOf('pixel-art-layer');
    if (artIdx >= 0 && order.indexOf(id) < artIdx) map['moveLayer'](id, beforeLayer);
  }
  map['setLayoutProperty'](id, 'visibility', 'visible');
}

/** wplace rebuilds the map style (dropping every custom source/layer) on theme and locale
 * changes; mirror the bmCanvas restore handler so the archive background comes back.
 * @since 0.87.71
 */
function registerArchiveBgRestoreOnStyleChange(map) {
  if (archiveBgRestoreRegistered) return;
  archiveBgRestoreRegistered = true;
  map['on']('styledata', () => {
    if (!archiveBgActiveTileUrl || archiveModeTiles) return;
    try {
      addArchiveBgLayer(map, archiveBgActiveTileUrl);
    } catch (err) {
      consoleWarn('[archive bg] restore after style change failed:', err?.message || err);
    }
  });
}

/**
 * Apply the archive background raster layer directly to an already-resolved map instance.
 * The caller is responsible for obtaining the map (e.g. via resolveTemplateOverlayMapInstance).
 * @param {object} map - MapLibre Map instance
 * @param {string|null} tileUrl - Tile URL template, or null to hide.
 * @since 0.87.57
 */
export function applyArchiveBgLayerToMap(map, tileUrl) {
  const id = ARCHIVE_BACKGROUND_LAYER_ID;
  try {
    if (!tileUrl) {
      archiveBgActiveTileUrl = null;
      if (map['getLayer'](id)) map['setLayoutProperty'](id, 'visibility', 'none');
      return;
    }

    // Register custom MapLibre protocol once — handles tile fetches directly via GM_xmlhttpRequest,
    // bypassing CORS and avoiding the fetch-override/message-passing chain entirely.
    if (!archiveProtocolRegistered) {
      const MapClass = Object.getPrototypeOf(map).constructor;
      if (typeof MapClass['addProtocol'] === 'function') {
        MapClass['addProtocol'](ARCHIVE_PROTOCOL, (params, callback) => {
          const url = params.url.replace(ARCHIVE_PROTOCOL + '://', 'https://');
          loadArchiveTile(url).then(
            (buffer) => callback(null, buffer, null, null),
            (err) => callback(err instanceof Error ? err : new Error(String(err)))
          );
          return { cancel: () => {} };
        });
        archiveProtocolRegistered = true;
      } else {
        consoleWarn('[archive bg] addProtocol not found on MapClass — falling back to https tiles');
      }
    }

    // Convert tile URL to use custom protocol if registered, otherwise use https directly
    const sourceTileUrl = archiveProtocolRegistered
      ? tileUrl.replace('https://', ARCHIVE_PROTOCOL + '://')
      : tileUrl;

    archiveBgActiveTileUrl = sourceTileUrl;
    registerArchiveBgRestoreOnStyleChange(map);
    // Archive mode hides this layer; leaving it fires `styledata`, which adds it then.
    if (!archiveModeTiles) addArchiveBgLayer(map, sourceTileUrl);
  } catch (err) {
    consoleError('[archive bg] ERROR:', err?.message || err);
  }
}

// ── Archive mode ─────────────────────────────────────────────────────────────────────────────
// See archiveMode.js. The snapshot is a raster source like the archive background, above
// wplace's canvas at every zoom. Changing the snapshot adds a second, transparent source and swaps
// once its tiles are in, so stepping and playback never blink to the bare map.

/** Which snapshots archive mode still wants tiles of; null while the mode is off. */
let archiveModeTiles = null;
/** Tiles (`z/x/y`) requested for the shown and the loading snapshot, by version. */
const archiveModeTilePaths = new Map();

/** Runs on the page side, like bmGpuOverlayPageOp: it must reference nothing from this module.
 * State lives on document.head.__rmArchiveMode.
 * @param {object} map - MapLibre map
 * @param {string} op - 'enter' | 'show' | 'cancel' | 'poll' | 'liveReady' | 'exit'
 * @param {*} payload - enter: id of the archive background layer; show: { id, tiles, maxzoom,
 *   tileSize }; poll: whether to show the snapshot even if it is still loading
 * @returns {*} For 'poll': whether the last requested snapshot is on screen. For 'liveReady':
 *   whether the live canvas, invisible under it, has loaded.
 */
function archiveModePageOp(map, op, payload) {
  const head = document.head;
  const layerOrder = () => map["getLayersOrder"]?.() ?? [];
  const removeSnapshot = (snapshot) => {
    if (!snapshot) return;
    if (map["getLayer"](snapshot["id"])) map["removeLayer"](snapshot["id"]);
    if (map["getSource"](snapshot["id"])) map["removeSource"](snapshot["id"]);
  };

  if (op === "enter") {
    if (head["__rmArchiveMode"]) return true;
    head["__rmArchiveModeCleanup"]?.(); // entered again right after leaving
    const state = { "shown": null, "pending": null, "hidden": {}, "apply": null };
    const belongsToLiveCanvas = (id) => {
      if (id === payload) return true;
      const names = [id, String(map["getLayer"](id)?.["source"] ?? "")];
      return names.some((name) => ["pixel-", "paint-", "BM" + "-"].some((prefix) => name.startsWith(prefix)));
    };
    const addSnapshot = (snapshot, opacity) => {
      const id = snapshot["id"];
      if (!map["getSource"](id)) {
        map["addSource"](id, {
          "type": "raster",
          "tiles": [snapshot["tiles"]],
          "minzoom": 0,
          "maxzoom": snapshot["maxzoom"],
          "tileSize": snapshot["tileSize"],
        });
      }
      if (!map["getLayer"](id)) {
        map["addLayer"]({
          "id": id,
          "type": "raster",
          "source": id,
          "paint": {
            "raster-resampling": "nearest",
            "raster-fade-duration": 0,
            "raster-opacity": opacity,
            // MapLibre eases opacity over 300ms by default: the swap would blink to the bare map.
            "raster-opacity-transition": { "duration": 0, "delay": 0 },
          },
        }, layerOrder().find(belongsToLiveCanvas));
      }
    };
    // wplace's canvas and the templates stay loaded and up to date while covered, only drawn at
    // opacity 0: leaving is then a matter of one frame. Hidden by `visibility`, their tiles would be
    // dropped and come back one by one. Layers that are not rasters have nothing to load.
    const hideLayer = (id) => {
      if (map["getLayer"](id)["type"] !== "raster") {
        if (map["getLayoutProperty"](id, "visibility") === "none") return;
        state["hidden"][id] = { "raster": false };
        map["setLayoutProperty"](id, "visibility", "none");
        return;
      }
      const opacity = map["getPaintProperty"](id, "raster-opacity");
      if (opacity === 0) return;
      const saved = { "raster": true, "opacity": opacity };
      for (const name of ["raster-opacity-transition", "raster-fade-duration"]) {
        saved[name] = state["hidden"][id]?.[name] ?? map["getPaintProperty"](id, name);
      }
      state["hidden"][id] = saved;
      map["setPaintProperty"](id, "raster-opacity-transition", { "duration": 0, "delay": 0 });
      map["setPaintProperty"](id, "raster-fade-duration", 0);
      map["setPaintProperty"](id, "raster-opacity", 0);
    };
    // Runs on every style change: wplace adds its layers back (theme, zoom) and rebuilds the
    // whole style, which drops ours. Each write is skipped when already in place, or the change
    // it causes would call this again without end.
    state["apply"] = () => {
      try {
        if (state["shown"]) addSnapshot(state["shown"], 1);
        if (state["pending"]) addSnapshot(state["pending"], state["shown"] ? 0 : 1);
        for (const id of layerOrder()) {
          if (belongsToLiveCanvas(id)) hideLayer(id);
        }
      } catch (_) {} // the style is still loading; its own event calls this again
    };
    head["__rmArchiveMode"] = state;
    map["on"]("styledata", state["apply"]);
    state["apply"]();
    return true;
  }

  const state = head["__rmArchiveMode"];
  if (!state) return true;

  if (op === "liveReady") {
    return Object.keys(state["hidden"]).every((id) => {
      const source = map["getLayer"](id)?.["source"];
      return !source || !map["getSource"](source) || map["isSourceLoaded"](source);
    });
  }

  if (op === "show") {
    removeSnapshot(state["pending"]);
    state["pending"] = payload;
    state["apply"]();
    return true;
  }

  if (op === "cancel") {
    if (state["shown"]) {
      removeSnapshot(state["pending"]);
      state["pending"] = null;
    }
    return true;
  }

  if (op === "poll") {
    const next = state["pending"];
    if (!next) return true;
    if (!map["getLayer"](next["id"])) { state["apply"](); return false; }
    if (!payload && !map["isSourceLoaded"](next["id"])) return false;
    const previous = state["shown"];
    state["shown"] = next;
    state["pending"] = null;
    map["setPaintProperty"](next["id"], "raster-opacity", 1);
    removeSnapshot(previous);
    return true;
  }

  // exit: everything changes in the same frame
  delete head["__rmArchiveMode"];
  map["off"]("styledata", state["apply"]);
  const hidden = Object.entries(state["hidden"]).filter(([id]) => map["getLayer"](id));
  for (const [id, saved] of hidden) {
    try {
      if (saved["raster"]) map["setPaintProperty"](id, "raster-opacity", saved["opacity"]);
      else map["setLayoutProperty"](id, "visibility", "visible");
    } catch (_) {}
  }
  try {
    removeSnapshot(state["pending"]);
    removeSnapshot(state["shown"]);
  } catch (_) {}
  // The layers' own easing comes back once this change is drawn, or it would ease it.
  const cleanup = () => {
    clearTimeout(timer);
    delete head["__rmArchiveModeCleanup"];
    for (const [id, saved] of hidden) {
      if (!saved["raster"] || !map["getLayer"](id)) continue;
      try {
        for (const name of ["raster-opacity-transition", "raster-fade-duration"]) {
          map["setPaintProperty"](id, name, saved[name]);
        }
      } catch (_) {}
    }
  };
  const timer = setTimeout(cleanup, 1000);
  head["__rmArchiveModeCleanup"] = cleanup;
  return true;
}

/** The last snapshot stays up while the live canvas loads, but no longer than this. */
const ARCHIVE_EXIT_TIMEOUT_MS = 8000;
let archiveModeExitTimer = 0;

/** Switches to the live canvas: at once, unless it is still loading, as after a quick pan. */
function leaveArchiveModeMap() {
  const startedAt = performance.now();
  const poll = () => {
    if (performance.now() - startedAt < ARCHIVE_EXIT_TIMEOUT_MS
      && controlMapTiler(archiveModePageOp, 'liveReady', null) !== true) {
      archiveModeExitTimer = setTimeout(poll, 20);
      return;
    }
    controlMapTiler(archiveModePageOp, 'exit', null);
    archiveModeTiles = null;
  };
  poll();
}

/** Turns the map side of archive mode on (live canvas and templates hidden) or off.
 * @param {boolean} enabled
 */
export function setArchiveModeMap(enabled) {
  clearTimeout(archiveModeExitTimer);
  if (enabled) {
    archiveModeTiles = { shown: null, requested: null, onError: () => {}, onRequest: () => {}, isWanted: () => true };
    archiveModeTilePaths.clear();
    controlMapTiler(archiveModePageOp, 'enter', ARCHIVE_BACKGROUND_LAYER_ID);
    return;
  }
  leaveArchiveModeMap();
}

let archiveModeSnapshotCount = 0;

/** Starts loading a snapshot; pollArchiveModeVersion() puts it on screen.
 * @param {string} version
 * @param {() => void} onTileError - Called for each tile whose download failed.
 */
export function showArchiveModeVersion(version, onTileError) {
  if (!archiveModeTiles) return;
  const previous = archiveModeTiles.shown;
  for (const known of archiveModeTilePaths.keys()) {
    if (known !== previous && known !== version) archiveModeTilePaths.delete(known);
  }
  archiveModeTiles = {
    shown: previous,
    requested: version,
    isWanted: (tileVersion) => tileVersion === version || tileVersion === previous,
    onError: (tileVersion) => { if (tileVersion === version) onTileError(); },
    onRequest: (tileVersion, path) => {
      if (tileVersion !== version && tileVersion !== previous) return;
      if (!archiveModeTilePaths.has(tileVersion)) archiveModeTilePaths.set(tileVersion, new Set());
      archiveModeTilePaths.get(tileVersion).add(path);
    },
  };
  controlMapTiler(archiveModePageOp, 'show', {
    // Not prefixed bm-, which the CSS mangler would rename.
    'id': `rm-archive-snapshot-${++archiveModeSnapshotCount}`,
    // https, not a custom protocol: main.js answers these requests (see loadArchiveTile).
    'tiles': `${ARCHIVE_ORIGIN}/tiles/${version}/{z}/{x}/{y}.png`,
    'maxzoom': ARCHIVE_MAX_ZOOM,
    'tileSize': ARCHIVE_TILE_SIZE,
  });
}

/** Drops a snapshot still waiting to be shown. */
export function cancelArchiveModeVersion() {
  if (!archiveModeTiles) return;
  controlMapTiler(archiveModePageOp, 'cancel', null);
  archiveModeTiles.requested = archiveModeTiles.shown;
}

/** Downloads, for the tiles one snapshot uses, the files another one will need. They land in the
 * container cache, where loadArchiveTile finds them.
 * @param {string} shownVersion
 * @param {string} nextVersion - Of another week: one file covers a week.
 */
export function prefetchArchiveModeWeek(shownVersion, nextVersion) {
  const paths = archiveModeTilePaths.get(shownVersion);
  // Three weeks must fit in the cache, or prefetching would push out the files in use.
  if (!paths || paths.size * 3 > ARCHIVE_CONTAINER_CACHE_LIMIT) return;
  for (const path of paths) {
    const [z, x, y] = path.split('/');
    // A failed download is dropped from the cache and tried again when the tile is needed.
    fetchArchiveContainer(archiveTileUrl(ARCHIVE_ORIGIN, nextVersion, z, x, y)).catch(() => {});
  }
}

/** Puts the requested snapshot on screen once its tiles are loaded.
 * @param {boolean} force - Show it with the tiles it has.
 * @returns {boolean} whether it is on screen
 */
export function pollArchiveModeVersion(force) {
  const done = controlMapTiler(archiveModePageOp, 'poll', Boolean(force)) === true;
  if (done && archiveModeTiles) archiveModeTiles.shown = archiveModeTiles.requested;
  return done;
}

/** Reports the live state of the archive background layer for console diagnostics.
 * Answers the question the code alone cannot: was the layer actually created, is it visible,
 * and is the current zoom inside the range where MapLibre will draw it.
 * @since 0.87.71
 */
export function getArchiveBgDiag() {
  const id = ARCHIVE_BACKGROUND_LAYER_ID;
  try {
    return controlMapTiler((map) => {
      const layer = map['getLayer'](id);
      const source = map['getSource'](id);
      const zoom = map['getZoom']?.();
      const order = map['getLayersOrder']?.() ?? [];
      let visibility = null;
      try { visibility = map['getLayoutProperty']?.(id, 'visibility'); } catch (_) {}
      return {
        activeTileUrl: archiveBgActiveTileUrl,
        protocolRegistered: archiveProtocolRegistered,
        sourceExists: !!source,
        sourceTiles: source?.['tiles']?.[0] ?? null,
        layerExists: !!layer,
        visibility,
        layerMinZoom: layer?.['minzoom'] ?? null,
        layerMaxZoom: layer?.['maxzoom'] ?? null,
        currentZoom: zoom,
        drawnAtCurrentZoom: !!layer && Number.isFinite(zoom)
          && zoom >= (layer['minzoom'] ?? 0) && zoom < (layer['maxzoom'] ?? Infinity),
        layerIndex: order.indexOf(id),
        pixelArtIndex: order.indexOf('pixel-art-layer'),
      };
    }) ?? null;
  } catch (err) {
    return { error: err?.message || String(err) };
  }
}

/** Check the current tileSize
 * @since 0.86.15
 */
export function getCurrentTileSize() {
  var tileSize = controlMapTiler((map) => {
    var source = map["getSource"]("pixel-art-layer");
    if (!source) return;
    return source["tileSize"];
  });
  // fallback
  if (tileSize === null) {
    return window.innerWidth > 640 ? 550 : 400;
  }
  return tileSize;
}




// ── GPU overlay ──────────────────────────────────────────────────────────────────────────────
// One MapLibre custom layer draws every overlay chunk as a textured quad from a 1x texture (one
// texel per template pixel). The fragment shader draws the cross/dot/fill mask per sub-pixel, so
// crosses are crisp at every zoom without the 25x-larger rasters the canvas sources needed, and
// zooming never re-renders anything. Chunk pixels travel through hidden <canvas> elements (shared
// DOM, like the canvas sources); everything else is small JSON passed to bmGpuOverlayPageOp.

/** Runs on the page side, with wplace's map. It must stay self-contained -- controlMapTiler may
 * stringify it into a page script -- so it references nothing from this module, only its
 * arguments and browser globals. State lives on document.head.__bmGpuOverlay.
 * @param {object} map - MapLibre map
 * @param {string} op - 'upsert' | 'remove' | 'mask' | 'hidden' | 'usageOpacity' | 'ensure' | 'status'
 * @param {*} payload
 * @returns {*} For 'upsert'/'ensure': whether the layer is up and working.
 */
function bmGpuOverlayPageOp(map, op, payload) {
  const layerId = "BM" + "-overlay-gpu";
  const head = document.head;
  let state = head["__bmGpuOverlay"];
  if (!state) {
    state = {
      entries: {}, // sourceID -> { x, y, w, h, sortID, version, texVersion, tex }
      order: [], // sourceIDs in mount order (later ones draw on top)
      mask: { draw: 5, bits: [1], lowAlpha: 0.35, version: 1 },
      hidden: {},
      usageOpacity: 1,
      failed: false,
      error: null,
      layer: null,
      glState: null,
    };
    head["__bmGpuOverlay"] = state;
  }
  const repaint = () => { try { map["triggerRepaint"]?.(); } catch (_) {} };
  const deleteTexture = (entry) => {
    if (entry?.tex && state.glState?.gl) {
      try { state.glState.gl.deleteTexture(entry.tex); } catch (_) {}
    }
    if (entry) { entry.tex = null; entry.texVersion = -1; }
  };

  /** Keep the layer above wplace's pixel layer. wplace re-adds that layer (style changes, its own
   * refreshes) after ours exists, which leaves the overlay drawn underneath opaque canvas pixels:
   * it renders every frame and nothing shows. Canvas overlays have the same guard. */
  const fixOrder = () => {
    const order = map["getLayersOrder"]?.() ?? [];
    const index = order.indexOf(layerId);
    const artIndex = order.indexOf("pixel-art-layer");
    if (index < 0 || artIndex < 0 || index > artIndex) return false;
    const before = order.slice(artIndex + 1).find((id) => id.startsWith("BM" + "-error-") || id === "pixel-hover-ghost");
    try { map["moveLayer"](layerId, before); } catch (_) { return false; }
    if (state.diag) state.diag.reordered = (state.diag.reordered ?? 0) + 1;
    return true;
  };
  state.fixOrder = fixOrder;

  const createLayer = () => {
    const vertexSource = [
      "attribute vec2 a_pos;",
      "uniform mat4 u_matrix;",
      "uniform vec2 u_size;",
      "varying vec2 v_px;",
      "void main() {",
      "  v_px = a_pos * u_size;",
      "  gl_Position = u_matrix * vec4(v_px, 0.0, 1.0);",
      "}",
    ].join("\n");
    const fragmentSource = [
      "#ifdef GL_FRAGMENT_PRECISION_HIGH",
      "precision highp float;",
      "#else",
      "precision mediump float;",
      "#endif",
      "uniform sampler2D u_tex;",
      // The mask as bit rows (bit x of row y = sub-pixel x,y), up to 11x11. Uniforms rather than a
      // mask texture: a texture that is incomplete or unbound on some driver samples as alpha 1,
      // which silently turns every cross into a filled block.
      "uniform float u_maskRows[11];",
      "uniform vec2 u_size;",
      "uniform float u_draw;",
      "uniform float u_subPx;",
      "uniform float u_lowAlpha;",
      "uniform float u_opacity;",
      "varying vec2 v_px;",
      "float maskAt(vec2 s) {",
      "  float row = 0.0;",
      "  for (int i = 0; i < 11; i++) { if (float(i) == s.y) row = u_maskRows[i]; }",
      "  return mod(floor(row / exp2(s.x)), 2.0);",
      "}",
      // Premultiplied colour of one sub-pixel cell, given in chunk sub-pixel coordinates.
      "vec4 subCell(vec2 cellPos) {",
      "  vec2 texel = floor(cellPos / u_draw);",
      "  if (texel.x < 0.0 || texel.y < 0.0 || texel.x >= u_size.x || texel.y >= u_size.y) return vec4(0.0);",
      "  vec4 c = texture2D(u_tex, (texel + 0.5) / u_size);",
      "  if (c.a <= 0.0) return vec4(0.0);",
      "  vec2 s = cellPos - texel * u_draw;",
      "  if (c.a < 1.5 / 255.0) {",
      // Alpha 1 marks an erase pixel in 'crossed' style: an X along both diagonals, alternating
      // dark and light so it reads over any canvas colour.
      "    bool onCross = abs(s.x - s.y) < 0.5 || abs(s.x + s.y - (u_draw - 1.0)) < 0.5;",
      "    float light = mod(s.x + s.y, 2.0);",
      "    return onCross ? vec4(vec3(light) * (200.0 / 255.0), 200.0 / 255.0) : vec4(0.0);",
      "  }",
      "  float a = c.a * maskAt(s);",
      "  return vec4(c.rgb * a, a);",
      "}",
      "void main() {",
      "  vec2 cell = clamp(floor(v_px), vec2(0.0), u_size - 1.0);",
      "  vec4 c = texture2D(u_tex, (cell + 0.5) / u_size);",
      "  if (c.a <= 0.0) discard;",
      // How much of the mask this screen pixel covers. A cross sub-pixel is often smaller than a
      // screen pixel; sampling one point per pixel then hits or misses the arms at random and the
      // crosses break up. Averaging the cells under the pixel's footprint (a box filter) keeps
      // them readable, and is the same as point sampling once a sub-pixel spans several pixels.
      "  float footprint = 1.0 / max(u_subPx, 0.001);",
      "  vec4 sharp = vec4(0.0);",
      // Below ~0.45 screen px per sub-pixel even the box filter beats against the cross period
      // (moire), so the average takes over there; full crosses from 0.65.
      "  float sharpness = clamp((u_subPx - 0.45) / 0.2, 0.0, 1.0);",
      "  if (sharpness > 0.0) {",
      "    vec2 g = v_px * u_draw;",
      "    vec2 lo = g - 0.5 * footprint;",
      "    vec2 hi = g + 0.5 * footprint;",
      "    vec2 start = floor(lo);",
      "    for (int j = 0; j < 4; j++) {",
      "      float cy = start.y + float(j);",
      "      if (cy >= hi.y) break;",
      "      float oy = min(hi.y, cy + 1.0) - max(lo.y, cy);",
      "      for (int i = 0; i < 4; i++) {",
      "        float cx = start.x + float(i);",
      "        if (cx >= hi.x) break;",
      "        float ox = min(hi.x, cx + 1.0) - max(lo.x, cx);",
      "        sharp += subCell(vec2(cx, cy)) * (ox * oy);",
      "      }",
      "    }",
      "    sharp /= footprint * footprint;",
      "  }",
      // Well under a screen pixel per sub-pixel: the pixel's average (the old zoomed-out look).
      "  vec4 soft = c.a < 1.5 / 255.0",
      "    ? vec4(vec3(0.5) * (200.0 / 255.0) * u_lowAlpha, (200.0 / 255.0) * u_lowAlpha)",
      "    : vec4(c.rgb * c.a * u_lowAlpha, c.a * u_lowAlpha);",
      "  vec4 o = mix(soft, sharp, sharpness) * u_opacity;",
      "  if (o.a <= 0.0) discard;",
      "  gl_FragColor = o;",
      "}",
    ].join("\n");
    const compile = (gl, type, source) => {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        throw new Error("shader: " + log);
      }
      return shader;
    };
    return {
      "id": layerId,
      "type": "custom",
      "renderingMode": "2d",
      "onAdd": (_map, gl) => {
        try {
          const program = gl.createProgram();
          gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, vertexSource));
          gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, fragmentSource));
          gl.linkProgram(program);
          if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            throw new Error("link: " + gl.getProgramInfoLog(program));
          }
          const buffer = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
          gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
          state.glState = {
            gl, program, buffer, maskVersion: -1, maskRows: new Float32Array(11),
            aPos: gl.getAttribLocation(program, "a_pos"),
            uMatrix: gl.getUniformLocation(program, "u_matrix"),
            uSize: gl.getUniformLocation(program, "u_size"),
            uTex: gl.getUniformLocation(program, "u_tex"),
            uMaskRows: gl.getUniformLocation(program, "u_maskRows"),
            uDraw: gl.getUniformLocation(program, "u_draw"),
            uSubPx: gl.getUniformLocation(program, "u_subPx"),
            uLowAlpha: gl.getUniformLocation(program, "u_lowAlpha"),
            uOpacity: gl.getUniformLocation(program, "u_opacity"),
            matrix: new Float32Array(16),
            maxAttribs: Math.min(16, gl.getParameter(gl.MAX_VERTEX_ATTRIBS) | 0),
            vaoExt: typeof gl.bindVertexArray === "function" ? null : gl.getExtension("OES_vertex_array_object"),
          };
          // Textures belong to the context; a re-added layer (style change) uploads them again.
          Object.values(state.entries).forEach((entry) => { entry.tex = null; entry.texVersion = -1; });
        } catch (error) {
          state.failed = true;
          state.error = String(error?.message || error);
          state.glState = null;
        }
      },
      "onRemove": (_map, gl) => {
        const g = state.glState;
        if (!g || g.gl !== gl) return;
        Object.values(state.entries).forEach(deleteTexture);
        try { gl.deleteBuffer(g.buffer); gl.deleteProgram(g.program); } catch (_) {}
        state.glState = null;
      },
      "render": (gl, args) => {
        const g = state.glState;
        const diag = (state.diag ??= { renders: 0, drawn: 0, uploads: 0, matrix: null, glError: 0, centerClip: null });
        diag.renders++;
        // Checked from here because wplace can re-add its layer at any moment. Moving a layer
        // mid-frame is not safe, so the move runs right after this frame.
        if ((diag.renders & 31) === 1 && !state.orderCheckPending) {
          state.orderCheckPending = true;
          setTimeout(() => {
            state.orderCheckPending = false;
            try {
              const order = map["getLayersOrder"]?.() ?? [];
              diag.layerIndex = order.indexOf(layerId);
              diag.artLayerIndex = order.indexOf("pixel-art-layer");
              diag.layerCount = order.length;
              if (state.fixOrder?.()) repaint();
            } catch (_) {}
          }, 0);
        }
        if (!g || g.gl !== gl || state.usageOpacity <= 0 || !state.order.length) return;
        // Which matrix maps mercator coordinates (0..1) to clip space differs by MapLibre version:
        // <5 passes it directly, 5 passes an object whose fields are in different units. Rather
        // than trust a version, take the candidate that puts the map centre in the middle of the
        // screen. `scale` is what mercator coordinates must be multiplied by for that matrix.
        const zoomNow = Number(map["getZoom"]?.()) || 0;
        const worldSize = 512 * Math.pow(2, zoomNow);
        const candidates = [];
        if (Array.isArray(args) || ArrayBuffer.isView(args)) {
          candidates.push(["matrix", args, 1]);
        } else if (args) {
          const projectionData = args["defaultProjectionData"];
          // The transform's own matrix first: MapLibre keeps it in float64, while mainMatrix is a
          // float32 copy made for uniforms, which puts crosses up to half a screen pixel off the
          // canvas grid at street zoom.
          candidates.push(
            ["modelViewProjectionMatrix", args["modelViewProjectionMatrix"], 1],
            ["modelViewProjectionMatrix*worldSize", args["modelViewProjectionMatrix"], worldSize],
            ["mainMatrix", projectionData?.["mainMatrix"], 1],
            ["fallbackMatrix", projectionData?.["fallbackMatrix"], 1],
          );
        }
        let projection = null;
        let projectionScale = 1;
        let chosen = null;
        try {
          const center = map["getCenter"]?.();
          const centerX = (center["lng"] + 180) / 360;
          const centerY = (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + center["lat"] * Math.PI / 360))) / 360;
          for (const [kind, matrix, scale] of candidates) {
            if (!matrix || matrix.length !== 16) continue;
            const x = matrix[0] * centerX * scale + matrix[4] * centerY * scale + matrix[12];
            const y = matrix[1] * centerX * scale + matrix[5] * centerY * scale + matrix[13];
            const w = matrix[3] * centerX * scale + matrix[7] * centerY * scale + matrix[15];
            if (w > 0 && Math.abs(x / w) < 0.75 && Math.abs(y / w) < 0.75) {
              projection = matrix; projectionScale = scale; chosen = kind;
              diag.centerClip = [x / w, y / w];
              break;
            }
          }
        } catch (_) {}
        if (!projection) {
          const first = candidates.find(([, matrix]) => matrix && matrix.length === 16);
          if (!first) { diag.matrix = "none"; return; }
          [chosen, projection, projectionScale] = first;
          chosen += " (unverified)";
        }
        diag.matrix = chosen;
        const mask = state.mask;
        // The context is MapLibre's and arrives in whatever state its last draw left. A vertex
        // array object still bound would have our attribute written into it (breaking that
        // MapLibre layer), and any other attribute left enabled without a buffer makes our draws
        // fail outright -- crosses then vanish depending on what was drawn just before.
        if (typeof gl.bindVertexArray === "function") gl.bindVertexArray(null);
        else g.vaoExt?.bindVertexArrayOES(null);
        for (let i = 0; i < g.maxAttribs; i++) if (i !== g.aPos) gl.disableVertexAttribArray(i);
        gl.useProgram(g.program);
        gl.bindBuffer(gl.ARRAY_BUFFER, g.buffer);
        gl.enableVertexAttribArray(g.aPos);
        gl.vertexAttribPointer(g.aPos, 2, gl.FLOAT, false, 0, 0);
        gl.disable(gl.SCISSOR_TEST);
        gl.colorMask(true, true, true, true);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.STENCIL_TEST);
        gl.disable(gl.CULL_FACE);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        if (g.maskVersion !== mask.version) {
          const size = Math.max(1, Math.min(11, mask.draw | 0));
          g.maskRows.fill(0);
          for (let y = 0; y < size; y++) {
            let row = 0;
            for (let x = 0; x < size; x++) if (mask.bits[y * size + x]) row += Math.pow(2, x);
            g.maskRows[y] = row;
          }
          g.maskVersion = mask.version;
        }
        // Device pixels per wplace pixel: the world is 512 * 2^zoom CSS px wide, 2048000 pixels.
        const zoom = Number(map["getZoom"]?.()) || 0;
        const devicePxPerPixel = 512 * Math.pow(2, zoom) / 2048000 * (window.devicePixelRatio || 1);
        gl.uniform1i(g.uTex, 0);
        gl.uniform1fv(g.uMaskRows, g.maskRows);
        gl.uniform1f(g.uDraw, Math.max(1, mask.draw));
        gl.uniform1f(g.uSubPx, devicePxPerPixel / Math.max(1, mask.draw));
        diag.zoom = zoom;
        diag.devicePxPerPixel = devicePxPerPixel;
        diag.subPx = devicePxPerPixel / Math.max(1, mask.draw);
        diag.sharpness = Math.min(1, Math.max(0, (diag.subPx - 0.45) / 0.2));
        diag.mask = { draw: mask.draw, rows: Array.from(g.maskRows.slice(0, Math.max(1, mask.draw | 0))), lowAlpha: mask.lowAlpha, version: mask.version };
        gl.uniform1f(g.uLowAlpha, mask.lowAlpha);
        gl.uniform1f(g.uOpacity, state.usageOpacity);
        gl.activeTexture(gl.TEXTURE0);
        const scale = projectionScale / 2048000; // wplace pixels -> the chosen matrix's units
        const m = g.matrix;
        let drawn = 0;
        for (const id of state.order) {
          const entry = state.entries[id];
          if (!entry || state.hidden[entry.sortID]) continue;
          if (entry.texVersion !== entry.version || !entry.tex) {
            const canvas = document.getElementById(id);
            if (!canvas || !canvas.width || !canvas.height) continue;
            if (!entry.tex) entry.tex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, entry.tex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
            diag.uploads++;
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            entry.texVersion = entry.version;
          } else {
            gl.bindTexture(gl.TEXTURE_2D, entry.tex);
          }
          // projection * translate(origin) * scale: vertices stay chunk-local pixels, so the shader
          // never sees full-size mercator coordinates, whose float32 precision is coarser than a
          // sub-pixel at high zoom. The product is formed here in float64.
          const ox = entry.x * scale;
          const oy = entry.y * scale;
          for (let i = 0; i < 4; i++) {
            m[i] = projection[i] * scale;
            m[4 + i] = projection[4 + i] * scale;
            m[8 + i] = projection[8 + i];
            m[12 + i] = ox * projection[i] + oy * projection[4 + i] + projection[12 + i];
          }
          gl.uniformMatrix4fv(g.uMatrix, false, m);
          gl.uniform2f(g.uSize, entry.w, entry.h);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          drawn++;
        }
        diag.drawn = drawn;
        diag.entries = state.order.length;
        diag.glError = gl.getError();
        if (diag.glError) { diag.glErrorFrames = (diag.glErrorFrames ?? 0) + 1; diag.lastGlError = diag.glError; }
      },
    };
  };

  const ensureLayer = () => {
    if (state.failed) return false;
    if (!map["getLayer"](layerId)) {
      state.layer ??= createLayer();
      const order = map["getLayersOrder"]?.() ?? [];
      const before = order.find((id) => id.startsWith("BM" + "-error-") || id === "pixel-hover-ghost");
      try {
        map["addLayer"](state.layer, before);
      } catch (error) {
        const message = String(error?.message || error);
        // A style mid-reload rejects every addLayer; that is not "this map cannot do it".
        if (/not done loading|style is not/i.test(message)) {
          state.error = message;
          return undefined;
        }
        state.failed = true;
        state.error = message;
        return false;
      }
    }
    fixOrder();
    return !state.failed;
  };

  if (op === "upsert") {
    const id = payload.id;
    // Unmounted while its pixels were being decoded: nothing to draw, and nothing would remove it.
    if (!document.getElementById(id)) return null;
    // The same ID may still be a canvas source from canvas mode; two copies would double-draw.
    try {
      if (map["getLayer"](id)) map["removeLayer"](id);
      if (map["getSource"](id)) map["removeSource"](id);
    } catch (_) {}
    const previous = state.entries[id];
    state.entries[id] = {
      x: payload.x, y: payload.y, w: payload.w, h: payload.h, sortID: String(payload.sortID),
      version: payload.version, texVersion: previous?.texVersion ?? -1, tex: previous?.tex ?? null,
    };
    if (!previous) state.order.push(id);
    const ok = ensureLayer();
    repaint();
    return ok;
  }
  if (op === "remove") {
    const ids = new Set(payload);
    ids.forEach((id) => { deleteTexture(state.entries[id]); delete state.entries[id]; });
    state.order = state.order.filter((id) => !ids.has(id));
    repaint();
    return true;
  }
  if (op === "mask") {
    state.mask = { draw: payload.draw, bits: payload.bits, lowAlpha: payload.lowAlpha, version: (state.mask?.version ?? 0) + 1 };
    repaint();
    return true;
  }
  if (op === "hidden") {
    if (payload.hidden) state.hidden[String(payload.sortID)] = true;
    else delete state.hidden[String(payload.sortID)];
    repaint();
    return true;
  }
  if (op === "usageOpacity") {
    state.usageOpacity = Number(payload) || 0;
    repaint();
    return true;
  }
  if (op === "ensure") return ensureLayer();
  if (op === "status") {
    return {
      failed: state.failed, error: state.error, entries: state.order.length, layer: !!map["getLayer"](layerId),
      layerIndex: (map["getLayersOrder"]?.() ?? []).indexOf(layerId), layerCount: (map["getLayersOrder"]?.() ?? []).length,
      diag: state.diag ?? null,
    };
  }
  return null;
}

/** Source IDs currently drawn by the GPU layer rather than by a canvas source. */
const gpuOverlayIds = new Set();
let gpuOverlayVersion = 0;

/** Mount one overlay chunk (or cell) on the GPU layer. Same ID scheme and bmCanvas bookkeeping as
 * addTemplateCanvas, so pruning, culling and the skip checks treat it alike.
 * @param {number|string} sortID
 * @param {string} tileName - "tileX,tileY,pixelX,pixelY"
 * @param {number[]} templateSize - [width, height] in template pixels
 * @param {ImageData|CanvasImageSource} source - the 1x pixels (one per template pixel)
 * @returns {Promise<boolean>} false when the GPU layer could not be set up
 */
export async function addTemplateGpuCanvas(sortID, tileName, templateSize, source) {
  const tileCoords = tileName.split(',').map(Number);
  const [width, height] = templateSize;
  const sourceID = `${"BM"}-overlay-${tileName}-${sortID}`;
  const geoCoords1 = coordsTileCoordsToGeoCoords([tileCoords[0], tileCoords[1]], [tileCoords[2], tileCoords[3]], false);
  const geoCoords2 = coordsTileCoordsToGeoCoords([tileCoords[0], tileCoords[1]], [tileCoords[2] + width, tileCoords[3] + height], false);
  if (!bmCanvas.overlay) bmCanvas.overlay = {};
  // Third element marks it for the style-change restore, which must not turn it into a canvas source.
  bmCanvas.overlay[sourceID] = [geoCoords1, geoCoords2, 'gpu'];
  gpuOverlayIds.add(sourceID);
  await syncTemplateCanvasSource({ id: sourceID }, source);
  return controlMapTiler(bmGpuOverlayPageOp, 'upsert', {
    id: sourceID,
    x: tileCoords[0] * 1000 + tileCoords[2],
    y: tileCoords[1] * 1000 + tileCoords[3],
    w: width,
    h: height,
    sortID: String(sortID),
    version: ++gpuOverlayVersion,
  }) !== false;
}

/** The mask the GPU layer draws each template pixel with.
 * @param {{draw: number, bits: number[], lowAlpha: number}} mask - bits is draw*draw, row-major
 */
export function setGpuOverlayMask(mask) {
  return controlMapTiler(bmGpuOverlayPageOp, 'mask', mask);
}

/** Sets up the GPU layer without drawing anything, to learn whether this map supports it.
 * @returns {boolean|undefined} undefined while the map is not found yet (the call is deferred)
 */
export function ensureGpuOverlayLayer() {
  try { return controlMapTiler(bmGpuOverlayPageOp, 'ensure', null); } catch (_) { return false; }
}

/** Whether the GPU layer is up, for diagnostics and fallback. */
export function getGpuOverlayStatus() {
  try { return controlMapTiler(bmGpuOverlayPageOp, 'status', null) ?? null; } catch (_) { return null; }
}

/** Drop IDs from the GPU layer (their canvases are removed by the caller). */
function removeGpuOverlayIds(sourceIDs) {
  const ids = sourceIDs.filter((id) => gpuOverlayIds.has(id));
  if (!ids.length) return;
  ids.forEach((id) => gpuOverlayIds.delete(id));
  try { controlMapTiler(bmGpuOverlayPageOp, 'remove', ids); } catch (_) {}
}
