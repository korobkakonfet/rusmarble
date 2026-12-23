/** @file The status box: running tasks with loaders, the last message, and the RusMarble
 * girl, who sleeps while nothing happens.
 *
 * Any module can report work with `runTask` / `startTask`; several tasks run side by side. The state
 * lives here rather than in the overlay, so work started before the overlay exists still shows.
 */

import {
  MASCOT_BLINKING_FACES, MASCOT_EYES_SHUT, MASCOT_FACES, MASCOT_FACE_SHEET, MASCOT_HAIR_SHEET,
} from './mascotArt.js';
import { hideBubble, showBubble } from './mascotBubble.js';
import { createCross } from './mascotCross.js';
import { createGlass } from './mascotGlass.js';
import {
  AFTER_SMASH_MS, CALM_DOWN_MS, MAKING_UP, MAKING_UP_FROM_STAGE, MAKING_UP_MS, PATIENT_CLICKS, SULK_MS, TEMPER_STAGES,
} from './mascotTemper.js';

/** How long a message keeps the girl awake, then she falls asleep with the message still readable. */
const NOTICE_MS = 7000;
const ERROR_NOTICE_MS = 15000;
/** Quick work never gets a row: it would only flicker. */
const DEFAULT_SHOW_DELAY_MS = 250;
const DONE_LINGER_MS = 1800;
const FAIL_LINGER_MS = 5000;

/** The faces she goes through, and how long each stays (ms, from - to). Repeats make one likelier. */
const SLEEPING_FACES = ['peaceful', 'peaceful', 'deep', 'deep', 'dreamy', 'nightmare', 'peek'];
const SLEEPING_FACE_MS = [5000, 9000];
const WORKING_FACES = ['focused', 'focused', 'look', 'tongue', 'neutral'];
const WORKING_FACE_MS = [2200, 4000];
const PRAYING_FACES = ['praying', 'murmuring'];
const PRAYING_FACE_MS = [450, 900];
/** A task running longer than this starts to worry her. */
const LONG_TASK_MS = 12000;

/** Faster clicks than this shake her, but don't skip a line nobody could have read. */
const MIN_STAGE_MS = 450;

/** What she does for each `act` of mascotReactions.js, step by step. The line is said in the first. */
const REACTION_ACTS = {
  joy: [{ face: 'happy', heat: 0, ms: 5000 }],
  dreamy: [{ face: 'dreamy', heat: 0, ms: 5000 }],
  exorcise: [{ face: 'shouting', heat: 4, cross: 'raised', ms: 3000 }, { face: 'praying', heat: 0, cross: 'praying', ms: 5500 }],
};

const Z_SVG = '<svg class="rm-status-z" viewBox="-1 -1 7 7" shape-rendering="crispEdges"><path fill="#181e42" d="M-1-1h7v4h-1v1h1v2h-7v-4h1v-1h-1z"/><path fill="#fff" d="M0 0h5v2h-1v1h-1v1h2v1h-5v-2h1v-1h1v-1h-2z"/></svg>';
const PORTRAIT_HTML = `<div class="rm-status-girl"><div class="rm-status-hair"><img src="${MASCOT_HAIR_SHEET}" alt="" draggable="false"></div><div class="rm-status-face"></div>`
  + `<img class="rm-status-lids" src="${MASCOT_EYES_SHUT}" alt="" draggable="false"></div>${Z_SVG.repeat(3)}`;

let translate = (key) => key;
let version = '';
let root = null;
let elements = null;
let last = null; // { text, isError }
let noticeUntil = 0;
let noticeTimer = 0;
let frame = 0;
let lastShape = '';
let face = '';
let mood = '';
let faceTimer = 0;
let pokes = 0;
let scene = null; // the stage being played: { face, heat, line, glass?, cross? }
let sceneTimer = 0;
let lastPokeAt = 0;
const tasks = new Set();

const label = ({ key, vars }) => translate(key, vars);

const makeElement = (tag, className) => {
  const element = document.createElement(tag);
  element.className = className;
  return element;
};

const buildRow = () => {
  const row = makeElement('div', 'rm-task');
  const loader = makeElement('span', 'rm-task-loader');
  loader.setAttribute('aria-hidden', 'true');
  loader.innerHTML = '<i></i><i></i><i></i><i></i>';
  const name = makeElement('span', 'rm-task-name');
  const count = makeElement('span', 'rm-task-count');
  const bar = makeElement('span', 'rm-task-bar');
  row.append(loader, name, count, bar);
  return { row, name, count, bar };
};

const setText = (element, text) => {
  if (element.textContent !== text) element.textContent = text;
};

const showFace = (name) => {
  face = name;
  elements.face.style.backgroundPositionX = `${-60 * MASCOT_FACES.indexOf(name)}px`;
  elements.lids.hidden = !MASCOT_BLINKING_FACES.has(name);
};

/** Shows another face of the current mood, and keeps doing so while the mood has several. */
const changeFace = () => {
  clearTimeout(faceTimer);
  let faces;
  let range;
  if (mood === 'asleep') {
    faces = SLEEPING_FACES;
    range = SLEEPING_FACE_MS;
  } else if (mood === 'working') {
    const longRunning = [...tasks].some((task) => task.state === 'running' && Date.now() - task.startedAt > LONG_TASK_MS);
    faces = longRunning ? [...WORKING_FACES, 'worried', 'worried'] : WORKING_FACES;
    range = WORKING_FACE_MS;
  } else if (mood === 'praying') {
    faces = PRAYING_FACES;
    range = PRAYING_FACE_MS;
  } else {
    showFace(mood);
    return;
  }
  const isCalm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  // She always falls asleep, and starts to work, with the first face of the list.
  const others = faces.filter((name) => name !== face);
  showFace(faces.includes(face) ? others[Math.floor(Math.random() * others.length)] : faces[0]);
  if (!isCalm) faceTimer = setTimeout(changeFace, range[0] + Math.random() * (range[1] - range[0]));
};

/** @param {string} next - 'asleep', 'working', or the one face to show */
const setMood = (next) => {
  if (mood === next) return;
  mood = next;
  changeFace();
};

const isSulking = () => pokes >= PATIENT_CLICKS + TEMPER_STAGES.length;

/** The state of the glass after `count` clicks: that of the last stage which touched it. */
const glassAfter = (count) => TEMPER_STAGES.slice(0, Math.max(0, count - PATIENT_CLICKS))
  .reduce((level, stage) => stage.glass || level, 0);

/** Whether this stage of the glass is her own doing: the first crack, or the smash. */
const isStriking = () => scene?.glass === 1 || scene?.glass === 4;

const calmDown = () => {
  if (!isSulking() && scene?.glass === 4) {
    nextStage();
    return;
  }
  const wasLoud = pokes - PATIENT_CLICKS >= MAKING_UP_FROM_STAGE;
  // The glass stays as it is until she has made up.
  scene = wasLoud ? { ...MAKING_UP, glass: glassAfter(pokes) } : null;
  pokes = 0;
  if (wasLoud) sceneTimer = setTimeout(() => { scene = null; scheduleRender(); }, MAKING_UP_MS);
  scheduleRender();
};

/** Puts her into the state `pokes` stands for. */
const enterStage = () => {
  scene = pokes > PATIENT_CLICKS
    ? { ...TEMPER_STAGES[pokes - PATIENT_CLICKS - 1], glass: glassAfter(pokes) }
    : { face: pokes === 1 ? 'peek' : 'neutral', heat: 0, line: '' };
};

const waitForCalm = () => {
  clearTimeout(sceneTimer);
  sceneTimer = setTimeout(calmDown, isSulking() ? SULK_MS : scene?.glass === 4 ? AFTER_SMASH_MS : CALM_DOWN_MS);
  scheduleRender();
};

const nextStage = () => {
  pokes += 1;
  lastPokeAt = Date.now();
  enterStage();
  waitForCalm();
};

/** A click on her. The first ones only wake her; each one after that is a stage of her temper. */
const poke = () => {
  if (isSulking()) return;
  const reach = 1 + (scene?.heat ?? 0);
  const now = Date.now();
  if (pokes < PATIENT_CLICKS || now - lastPokeAt >= MIN_STAGE_MS) {
    nextStage();
  } else {
    waitForCalm();
  }
  // When she strikes, the blow does the shaking.
  if (isStriking() || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  elements.mascot.animate(
    [0, -reach, reach, -reach, 0].map((x) => ({ transform: `translateX(${x}px)` })),
    { duration: 180 },
  );
};

/** Lets her react to something on the map. Her own temper goes first: while a scene is playing, nothing
 * happens.
 * @param {{text: string, act: string}} reaction
 * @returns {boolean} whether she reacts
 */
export const playReaction = ({ text, act }) => {
  if (!root?.isConnected || scene) return false;
  const steps = REACTION_ACTS[act] ?? REACTION_ACTS.joy;
  const next = (index) => {
    const step = steps[index];
    scene = step ? { ...step, line: index ? '' : text } : null;
    // A click on her replaces this timer, and with it the rest of the act.
    if (step) sceneTimer = setTimeout(next, step.ms, index + 1);
    scheduleRender();
  };
  clearTimeout(sceneTimer);
  next(0);
  if (act !== 'exorcise' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    elements.mascot.animate(
      [0, -4, 0, -3, 0].map((y) => ({ transform: `translateY(${y}px)`, easing: 'ease-in-out' })),
      { duration: 520 },
    );
  }
  return true;
};

const render = () => {
  frame = 0;
  if (!root) return;
  const visible = [...tasks].filter((task) => task.visible);
  for (const task of visible) {
    task.view ??= buildRow();
    const { row, name, count, bar } = task.view;
    if (!row.isConnected) elements.tasks.append(row);
    if (row.dataset.state !== task.state) row.dataset.state = task.state;
    const text = label(task);
    setText(name, text);
    if (name.title !== text) name.title = text;
    const known = task.total > 0;
    setText(count, known ? `${task.done.toLocaleString()} / ${task.total.toLocaleString()}` : '');
    bar.hidden = !known;
    if (known) bar.style.setProperty('--rm-task-progress', `${Math.min(100, (task.done / task.total) * 100).toFixed(1)}%`);
  }

  const awake = Date.now() < noticeUntil;
  const working = visible.some((task) => task.state === 'running');
  const mode = working ? 'working' : (visible.length || awake ? 'awake' : 'asleep');
  if (root.dataset.mode !== mode) root.dataset.mode = mode;
  const heat = String(scene?.heat ?? '');
  if (root.getAttribute('data-heat') !== heat) root.setAttribute('data-heat', heat);
  root.classList.toggle('rm-status-sulking', isSulking());
  if (scene) setMood(scene.face);
  else if (visible.some((task) => task.state === 'failed') || (mode === 'awake' && last?.isError)) setMood('upset');
  else if (mode === 'awake' && visible.length) setMood('happy');
  else setMood(mode === 'awake' ? 'neutral' : mode);
  // While tasks are listed, only a message that has just arrived is worth the room.
  if (scene?.line) showBubble(elements.mascot, scene.line, scene.heat);
  else hideBubble();
  elements.cross.show(scene?.cross ?? '');
  elements.glass.show(scene?.glass ?? 0, isStriking());
  const showMessage = !visible.length || awake;
  elements.sleep.hidden = mode !== 'asleep' || Boolean(scene);
  setText(elements.sleep, translate('status.sleeping'));
  elements.message.hidden = !showMessage;
  if (showMessage) {
    const text = last ? (last.isError ? `${translate('error.label')}: ${last.text}` : last.text) : translate('status.version', { version });
    setText(elements.message, text);
    elements.message.title = text;
    elements.message.classList.toggle('rm-status-error', Boolean(last?.isError));
  }

  // A window stretched by the user shares its height out between the lists; see initOverlayResize.
  const shape = `${visible.length}|${showMessage}`;
  if (shape !== lastShape) {
    lastShape = shape;
    document.dispatchEvent(new CustomEvent('bm-status-shape-changed'));
  }
};

const scheduleRender = () => {
  if (!frame && root) frame = requestAnimationFrame(render);
};

/** Fills the status element. Called whenever the overlay is (re)built.
 * @param {HTMLElement} element
 */
export const mountStatusBoard = (element) => {
  root = element;
  root.classList.add('rm-status');
  const mascot = makeElement('div', 'rm-status-mascot');
  mascot.setAttribute('aria-hidden', 'true');
  mascot.innerHTML = PORTRAIT_HTML;
  const body = makeElement('div', 'rm-status-body');
  elements = {
    mascot,
    cross: createCross(mascot),
    glass: createGlass(mascot),
    tasks: makeElement('div', 'rm-status-tasks'),
    sleep: makeElement('div', 'rm-status-sleep'),
    message: makeElement('div', 'rm-status-message'),
    face: mascot.querySelector('.rm-status-face'),
    lids: mascot.querySelector('.rm-status-lids'),
  };
  elements.face.style.backgroundImage = `url("${MASCOT_FACE_SHEET}")`;
  mood = '';
  mascot.addEventListener('click', poke);
  elements.message.setAttribute('role', 'status');
  body.append(elements.tasks, elements.sleep, elements.message);
  root.replaceChildren(mascot, body);
  render();
};

/** Sets the language source, and redraws the texts in it.
 * @param {(key: string, vars?: object) => string} t
 * @param {string} scriptVersion
 */
export const setStatusLanguage = (t, scriptVersion) => {
  translate = t;
  version = scriptVersion;
  scheduleRender();
};

/** Shows a one-line message.
 * @param {string} text
 * @param {{isError?: boolean, quiet?: boolean}} [options] - quiet: background chatter. It doesn't wake
 *   the girl and never pushes out a message the user may still be reading.
 */
export const postStatusMessage = (text, { isError = false, quiet = false } = {}) => {
  const now = Date.now();
  if (quiet && now < noticeUntil) return;
  last = { text: String(text), isError };
  if (!quiet) {
    const duration = isError ? ERROR_NOTICE_MS : NOTICE_MS;
    noticeUntil = now + duration;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(scheduleRender, duration + 20);
  }
  scheduleRender();
};

/** Adds a task to the list.
 * @param {string} key - Translation key of its label
 * @param {object} [vars] - Values for the label
 * @param {{delay?: number}} [options] - delay: ms of work before the row appears
 * @returns {{step: (done: number, total: number) => void, say: (key: string, vars?: object) => void, finish: (ok?: boolean) => void}}
 */
export const startTask = (key, vars = {}, { delay = DEFAULT_SHOW_DELAY_MS } = {}) => {
  const task = { key, vars, startedAt: Date.now(), done: 0, total: 0, state: 'running', visible: delay <= 0, view: null };
  tasks.add(task);
  const showTimer = task.visible ? 0 : setTimeout(() => { task.visible = true; scheduleRender(); }, delay);
  scheduleRender();
  const remove = () => {
    tasks.delete(task);
    task.view?.row.remove();
    scheduleRender();
  };
  return {
    step(done, total) {
      task.done = Number(done) || 0;
      task.total = Number(total) || 0;
      scheduleRender();
    },
    say(nextKey, nextVars = {}) {
      task.key = nextKey;
      task.vars = nextVars;
      scheduleRender();
    },
    finish(ok = true) {
      if (task.state !== 'running') return;
      clearTimeout(showTimer);
      task.state = ok ? 'done' : 'failed';
      if (!task.visible) { remove(); return; }
      scheduleRender();
      setTimeout(remove, ok ? DONE_LINGER_MS : FAIL_LINGER_MS);
    },
  };
};

/** Lists `work` as a task for as long as it runs. Its result and errors pass through untouched.
 * @template T
 * @param {string} key
 * @param {object} vars
 * @param {(task: ReturnType<typeof startTask>) => T | Promise<T>} work
 * @param {{delay?: number}} [options]
 * @returns {Promise<T>}
 */
export const runTask = async (key, vars, work, options) => {
  const task = startTask(key, vars, options);
  try {
    const result = await work(task);
    task.finish(true);
    return result;
  } catch (error) {
    task.finish(false);
    throw error;
  }
};
