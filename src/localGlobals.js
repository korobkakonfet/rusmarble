/** @file Built-ins as module locals, imported into the hot files by build/build.js (localGlobalsPlugin).
 *
 * Tampermonkey runs a userscript inside `with (proxy)`, so every bare `Math`, `Map` or `Date` goes
 * through the proxy's `has` and `get` traps, which allocate property descriptors on each call.
 * Per-pixel loops spent nearly all their time there (a 100k-pixel sort: 7.4 s instead of 0.5 s).
 * esbuild replaces the bare names with these constants, which are ordinary local variables.
 * @since 0.87.154
 */
const g = globalThis;
const LocalMath = g.Math;
const LocalNumber = g.Number;
const LocalDate = g.Date;
const LocalMap = g.Map;
const LocalSet = g.Set;
const LocalWeakMap = g.WeakMap;
const LocalArray = g.Array;
const LocalObject = g.Object;
const LocalString = g.String;
const LocalJSON = g.JSON;
const LocalFloat32Array = g.Float32Array;
const LocalFloat64Array = g.Float64Array;
const LocalInt32Array = g.Int32Array;
const LocalUint32Array = g.Uint32Array;
const LocalUint16Array = g.Uint16Array;
const LocalUint8Array = g.Uint8Array;
const LocalUint8ClampedArray = g.Uint8ClampedArray;
export {
  LocalMath as Math,
  LocalNumber as Number,
  LocalDate as Date,
  LocalMap as Map,
  LocalSet as Set,
  LocalWeakMap as WeakMap,
  LocalArray as Array,
  LocalObject as Object,
  LocalString as String,
  LocalJSON as JSON,
  LocalFloat32Array as Float32Array,
  LocalFloat64Array as Float64Array,
  LocalInt32Array as Int32Array,
  LocalUint32Array as Uint32Array,
  LocalUint16Array as Uint16Array,
  LocalUint8Array as Uint8Array,
  LocalUint8ClampedArray as Uint8ClampedArray,
};
