/** @file Archive mode: the map shows a past snapshot of the canvas instead of the live one.
 *
 * While it is on, wplace's own canvas layer and the templates are hidden on the map, every other
 * piece of UI is hidden by the `data-rm-archive-mode` page flag (overlay.css), and a bar at the
 * bottom moves through the snapshots. Nothing is removed: leaving puts it all back.
 *
 * The map side (layers, double buffering) is in utilsMaptiler.js.
 */

import {
  cancelArchiveModeVersion, getCenterGeoCoords, isMapTilerLoaded, pollArchiveModeVersion, prefetchArchiveModeWeek,
  setArchiveModeMap, showArchiveModeVersion,
} from './utilsMaptiler.js';
import { archiveVersionToWeek } from './archiveTileCodec.js';
import { setPageFlag } from './utils.js';
import { uiIcon } from './uiIcons.js';

const PAGE_FLAG = 'data-rm-archive-mode';
/** Archive versions count hours since this moment. */
const ARCHIVE_EPOCH_MS = Date.UTC(2025, 0, 1);
const HOUR_MS = 60 * 60 * 1000;
const WEEK_HOURS = 7 * 24;
/** Dragging the timeline only loads the snapshot it rests on. */
const SCRUB_DELAY_MS = 150;
const POLL_MS = 20;
/** Loads faster than this show no loader, so it does not flash; playback allows more, as the
 * previous snapshot simply stays up a little longer. */
const LOADER_DELAY_MS = 120;
const PLAY_LOADER_DELAY_MS = 700;
/** A snapshot whose tiles are still not all here by then is shown with what it has. */
const LOAD_TIMEOUT_MS = 20000;
const VERSIONS_MAX_AGE_MS = 30 * 60 * 1000;
/** Playback speeds, in snapshots per second. */
const SPEEDS = [1, 2, 4, 8];

/**
 * @param {object} deps
 * @param {(key: string, params?: object) => string} deps.t
 * @param {() => string} deps.getLanguage - The language of the panel, for dates.
 * @param {(force: boolean) => Promise<{version: string, date: string}[]>} deps.fetchVersions
 * @param {(element: HTMLElement) => void} deps.applyOverlayVars - Copies the theme's colours.
 * @param {() => string} deps.buildArchiveUrl - The archive website at the current view.
 * @param {(message: string) => void} deps.onError - For errors shown outside the mode.
 * @param {() => void} [deps.onEnter]
 * @param {() => void} [deps.onExit]
 * @returns {{enter: () => void, exit: () => void, isActive: () => boolean}}
 */
export function createArchiveMode({ t, getLanguage, fetchVersions, applyOverlayVars, buildArchiveUrl, onError, onEnter, onExit }) {
  /** Everything that belongs to one visit; null while the mode is off. */
  let session = null;
  // Kept between visits.
  let lastVersion = '';
  let speed = 2;
  let versionsLoadedAt = 0;

  const hoursOf = (entry) => Number(entry.version);
  const dateOf = (entry) => new Date(ARCHIVE_EPOCH_MS + hoursOf(entry) * HOUR_MS);

  /** The local day, as a date field holds it: the label is in local time too. */
  const dayOf = (entry) => {
    const date = dateOf(entry);
    return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
  };

  const createButton = (className, content, title, onClick) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.innerHTML = content;
    button.title = title;
    button.setAttribute('aria-label', title);
    button.addEventListener('click', onClick);
    return button;
  };

  const buildBar = () => {
    const bar = document.createElement('section');
    bar.id = 'bm-archive-mode';
    bar.setAttribute('aria-label', t('archiveMode.title'));
    applyOverlayVars(bar);

    const round = 'bm-archive-mode-btn';
    const first = document.createElement('div');
    first.className = 'bm-archive-mode-info';
    const heading = document.createElement('div');
    heading.className = 'bm-archive-mode-heading';
    const dateText = document.createElement('strong');
    dateText.className = 'bm-archive-mode-date';
    dateText.textContent = t('archiveMode.title');
    const status = document.createElement('span');
    status.className = 'bm-archive-mode-status';
    status.setAttribute('role', 'status');
    heading.append(dateText, status);

    const dateInput = document.createElement('input');
    dateInput.type = 'date';
    dateInput.className = 'bm-archive-mode-date-input';
    dateInput.title = t('archiveMode.pickDate');
    dateInput.setAttribute('aria-label', t('archiveMode.pickDate'));
    dateInput.addEventListener('change', () => {
      const wanted = Date.parse(`${dateInput.value}T12:00:00`);
      if (Number.isFinite(wanted)) goToHours((wanted - ARCHIVE_EPOCH_MS) / HOUR_MS);
    });

    const website = createButton(round, uiIcon('globe'), t('archiveMode.website'), () => {
      window.open(buildArchiveUrl(), '_blank', 'noopener noreferrer');
    });
    const exitButton = createButton('bm-archive-mode-exit', '', t('archiveMode.exitHint'), exit);
    exitButton.textContent = t('archiveMode.exit');
    first.append(heading, dateInput, website, exitButton);

    const timeline = document.createElement('input');
    timeline.type = 'range';
    timeline.className = 'bm-archive-mode-timeline';
    timeline.min = '0';
    timeline.max = '0';
    timeline.step = '1';
    timeline.setAttribute('aria-label', t('archiveMode.timeline'));
    timeline.addEventListener('input', () => {
      setPlaying(false);
      select(Number(timeline.value), SCRUB_DELAY_MS);
    });

    const controls = document.createElement('div');
    controls.className = 'bm-archive-mode-controls';
    const weekBack = createButton(round, uiIcon('skipBack'), t('archiveMode.weekBack'), () => stepWeek(-1));
    const back = createButton(round, uiIcon('stepBack'), t('archiveMode.back'), () => step(-1));
    const play = createButton('bm-archive-mode-play', uiIcon('play'), t('archiveMode.play'), () => setPlaying(!session.playing));
    const forward = createButton(round, uiIcon('stepForward'), t('archiveMode.forward'), () => step(1));
    const weekForward = createButton(round, uiIcon('skipForward'), t('archiveMode.weekForward'), () => stepWeek(1));
    const speedSelect = document.createElement('select');
    speedSelect.className = 'bm-archive-mode-speed';
    speedSelect.title = t('archiveMode.speed');
    speedSelect.setAttribute('aria-label', t('archiveMode.speed'));
    SPEEDS.forEach((value) => {
      const option = document.createElement('option');
      option.value = String(value);
      option.textContent = `${value}×`;
      speedSelect.appendChild(option);
    });
    speedSelect.value = String(speed);
    speedSelect.addEventListener('change', () => { speed = Number(speedSelect.value); });
    controls.append(weekBack, back, play, forward, weekForward, speedSelect);

    const loader = document.createElement('div');
    loader.className = 'bm-archive-mode-loader';
    loader.setAttribute('role', 'status');
    loader.hidden = true;
    const spinner = document.createElement('span');
    spinner.className = 'bm-archive-mode-spinner';
    const loaderText = document.createElement('span');
    loader.append(spinner, loaderText);

    bar.append(loader, first, timeline, controls);
    return { bar, loader, loaderText, dateText, status, dateInput, timeline, weekBack, back, play, forward, weekForward, speedSelect };
  };

  const formatDate = (entry) => dateOf(entry).toLocaleString(getLanguage(), {
    'day': 'numeric', 'month': 'long', 'year': 'numeric', 'hour': '2-digit', 'minute': '2-digit',
  });

  const setStatus = (text, isError = false) => {
    session.ui.status.textContent = text;
    session.ui.status.classList.toggle('bm-archive-mode-status-error', isError);
  };

  const syncControls = () => {
    const { ui, versions, index } = session;
    const empty = !versions.length;
    const atStart = empty || index <= 0;
    const atEnd = empty || index >= versions.length - 1;
    ui.weekBack.disabled = atStart;
    ui.back.disabled = atStart;
    ui.forward.disabled = atEnd;
    ui.weekForward.disabled = atEnd;
    ui.play.disabled = empty;
    ui.timeline.disabled = empty;
    ui.dateInput.disabled = empty;
    if (empty) return;
    const entry = versions[index];
    const label = formatDate(entry);
    ui.dateText.textContent = label;
    ui.timeline.value = String(index);
    ui.timeline.setAttribute('aria-valuetext', label);
    ui.dateInput.value = dayOf(entry);
  };

  /** The loader over the bar, shown once loading has taken `delay` ms; '' hides it. */
  const setLoader = (text, delay = 0) => {
    const { loader, loaderText } = session.ui;
    clearTimeout(session.loaderTimer);
    if (!text) {
      loader.hidden = true;
      return;
    }
    const show = () => {
      loaderText.textContent = text;
      loader.hidden = false;
    };
    // Already up for the previous choice: only its text changes.
    if (delay && loader.hidden) session.loaderTimer = setTimeout(show, delay);
    else show();
  };

  /** Downloads the tile files of the coming weeks. One file per tile holds a week of snapshots, so
   * playback would otherwise stop for a download every week. */
  const prefetchWeeks = () => {
    const { versions, index } = session;
    let weeksLeft = speed >= 4 ? 2 : 1; // at 8 per second a week lasts under a second
    let week = archiveVersionToWeek(versions[index].version);
    for (let next = index + 1; next < versions.length && weeksLeft > 0; next++) {
      const nextWeek = archiveVersionToWeek(versions[next].version);
      if (nextWeek === week) continue;
      week = nextWeek;
      weeksLeft--;
      prefetchArchiveModeWeek(versions[index].version, versions[next].version);
    }
  };

  /** Loads a snapshot and puts it on the map; the previous one stays up until all its tiles are
   * in. During playback it loads as soon as the previous one is up, and the swap, the date and
   * the timeline wait for its turn. */
  const load = (index) => {
    const current = session;
    const entry = current.versions[index];
    const token = ++current.loadToken;
    const startedAt = performance.now();
    clearTimeout(current.scrubTimer);
    clearTimeout(current.pollTimer);
    current.loadingIndex = index;
    current.failedTiles = 0;
    setLoader(t('archiveMode.loadingDate', { date: formatDate(entry) }), current.playing ? 1000 / speed + PLAY_LOADER_DELAY_MS : LOADER_DELAY_MS);
    showArchiveModeVersion(entry.version, () => {
      if (session === current && token === current.loadToken) current.failedTiles++;
    });
    const poll = () => {
      if (session !== current || token !== current.loadToken) return;
      const early = current.playing ? current.shownAt + 1000 / speed - performance.now() : 0;
      if (early > 0) {
        current.pollTimer = setTimeout(poll, early);
        return;
      }
      if (!pollArchiveModeVersion(performance.now() - startedAt > LOAD_TIMEOUT_MS)) {
        current.pollTimer = setTimeout(poll, POLL_MS);
        return;
      }
      current.loadingIndex = -1;
      current.shownAt = performance.now();
      // A picked date is already set, and the user may be dragging on to another one by now.
      if (current.playing) setIndex(index);
      setLoader('');
      setStatus(current.failedTiles ? t('archiveMode.tilesFailed') : '', current.failedTiles > 0);
      if (current.playing) {
        prefetchWeeks();
        playNext();
      }
    };
    current.pollTimer = setTimeout(poll, POLL_MS);
  };

  const setIndex = (index) => {
    session.index = index;
    lastVersion = session.versions[index].version;
    syncControls();
  };

  /** Goes to a snapshot the user picked: the date changes at once, the map when it has loaded. */
  const select = (index, delay = 0) => {
    const { versions } = session;
    if (!versions.length) return;
    const next = Math.max(0, Math.min(versions.length - 1, index));
    if (next === session.index) {
      syncControls();
      return;
    }
    setIndex(next);
    clearTimeout(session.scrubTimer);
    if (delay) session.scrubTimer = setTimeout(() => load(next), delay);
    else load(next);
  };

  const playNext = () => {
    if (!session?.playing) return;
    if (session.index >= session.versions.length - 1) setPlaying(false);
    else load(session.index + 1);
  };

  function setPlaying(playing) {
    if (!session || session.playing === playing || (playing && !session.versions.length)) return;
    session.playing = playing;
    const title = t(playing ? 'archiveMode.pause' : 'archiveMode.play');
    session.ui.play.innerHTML = uiIcon(playing ? 'pause' : 'play');
    session.ui.play.title = title;
    session.ui.play.setAttribute('aria-label', title);
    if (!playing) {
      // Paused while the next snapshot was loading: stay on the one shown.
      if (session.loadingIndex >= 0 && session.loadingIndex !== session.index) {
        session.loadToken++;
        session.loadingIndex = -1;
        cancelArchiveModeVersion();
        setLoader('');
      }
      return;
    }
    // Pressed on the newest snapshot: there is nothing ahead, so play from the start.
    if (session.index >= session.versions.length - 1) load(0);
    else if (session.loadingIndex < 0) playNext(); // otherwise the running load carries on playing
  }

  function step(direction) {
    setPlaying(false);
    select(session.index + direction);
  }

  /** Selects the snapshot nearest to a moment. */
  function goToHours(hours) {
    setPlaying(false);
    let best = 0;
    session.versions.forEach((entry, index) => {
      if (Math.abs(hoursOf(entry) - hours) < Math.abs(hoursOf(session.versions[best]) - hours)) best = index;
    });
    select(best);
  }

  function stepWeek(direction) {
    const { versions, index } = session;
    if (!versions.length) return;
    goToHours(hoursOf(versions[index]) + direction * WEEK_HOURS);
    // Snapshots can be more than two weeks apart, the nearest one then being the current one.
    if (session.index === index) step(direction);
  }

  const loadVersions = async () => {
    const current = session;
    setLoader(t('archiveMode.loadingDates'));
    try {
      const stale = Date.now() - versionsLoadedAt > VERSIONS_MAX_AGE_MS;
      const versions = await fetchVersions(stale);
      if (stale) versionsLoadedAt = Date.now();
      if (session !== current) return;
      current.versions = versions
        .filter((entry) => Number.isFinite(hoursOf(entry)))
        .sort((a, b) => hoursOf(a) - hoursOf(b));
      if (!current.versions.length) throw new Error(t('archiveMode.noDates'));
    } catch (error) {
      if (session !== current) return;
      setLoader('');
      setStatus(t('archiveMode.datesFailed', { error: error?.message || error }), true);
      return;
    }
    const { ui, versions } = current;
    ui.timeline.max = String(versions.length - 1);
    ui.dateInput.min = dayOf(versions[0]);
    ui.dateInput.max = dayOf(versions[versions.length - 1]);
    const remembered = versions.findIndex((entry) => entry.version === lastVersion);
    select(remembered >= 0 ? remembered : versions.length - 1);
  };

  const onKeyDown = (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const { target } = event;
    const inBar = session.ui.bar.contains(target);
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      exit();
      return;
    }
    // The date field and the speed list use the arrows and the space bar themselves.
    if (inBar && (target === session.ui.dateInput || target === session.ui.speedSelect)) return;
    const isButton = inBar && target.tagName === 'BUTTON';
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const direction = event.key === 'ArrowLeft' ? -1 : 1;
      if (event.shiftKey) stepWeek(direction);
      else step(direction);
    } else if (event.key === ' ' && !isButton) {
      event.preventDefault();
      if (!event.repeat) setPlaying(!session.playing);
    } else if (inBar || /^[wasd]$/i.test(event.key)) {
      return; // Tab, Enter; and RusMarble's own map panning
    }
    // wplace paints with the space bar held: its shortcuts must not act on a hidden canvas.
    event.stopImmediatePropagation();
  };

  /** A click would open wplace's pixel card for the live canvas, or paint on it. Dragging and
   * zooming the map use other events. */
  const onClick = (event) => {
    if (!event.target?.closest?.('.maplibregl-canvas-container')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  function enter() {
    if (session) return;
    if (!isMapTilerLoaded() || !getCenterGeoCoords()) {
      onError(t('archiveMode.noMap'));
      return;
    }
    onEnter?.();
    session = {
      ui: null, versions: [], index: -1, playing: false, loadingIndex: -1, loadToken: 0, failedTiles: 0,
      scrubTimer: 0, loaderTimer: 0, pollTimer: 0, shownAt: 0, focusBefore: document.activeElement,
    };
    session.ui = buildBar();
    document.body.appendChild(session.ui.bar);
    setPageFlag(PAGE_FLAG, true);
    setArchiveModeMap(true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('click', onClick, true);
    session.ui.bar.tabIndex = -1;
    session.ui.bar.focus({ preventScroll: true });
    syncControls();
    void loadVersions();
  }

  function exit() {
    if (!session) return;
    const { ui, scrubTimer, loaderTimer, pollTimer, focusBefore } = session;
    session = null;
    [scrubTimer, loaderTimer, pollTimer].forEach(clearTimeout);
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('click', onClick, true);
    ui.bar.remove();
    setPageFlag(PAGE_FLAG, false);
    setArchiveModeMap(false);
    focusBefore?.focus?.({ preventScroll: true });
    onExit?.();
  }

  return { enter, exit, isActive: () => session !== null };
}
