/** @file The comic speech bubble of the RusMarble girl.
 *
 * It hangs on the page rather than in the overlay, which would clip it, and follows her portrait while
 * the window is dragged. It opens to the left of her; without room there, above her.
 */

/** Screen pixels per bubble pixel. */
const PIXEL = 3;
const TAIL = 27;
const SCREEN_MARGIN = 6;
const INK = '#14121c';

let bubble = null; // { root, canvas, text }
let anchor = null;
let shouting = false;
let frame = 0;
let drawn = '';

const build = () => {
  const root = document.createElement('div');
  root.className = 'rm-bubble';
  root.setAttribute('aria-hidden', 'true');
  const canvas = document.createElement('canvas');
  const text = document.createElement('div');
  text.className = 'rm-bubble-text';
  root.append(canvas, text);
  return { root, canvas, text };
};

/** Draws the bubble for a text box of `width` x `height`, with the tail's tip at `tip` (all in screen
 * pixels, relative to the box). The canvas is larger than the box by TAIL on each side. */
const draw = (width, height, tip, isAbove) => {
  const columns = Math.ceil((width + TAIL * 2) / PIXEL);
  const rows = Math.ceil((height + TAIL * 2) / PIXEL);
  const halfWidth = width / PIXEL / 2;
  const halfHeight = height / PIXEL / 2;
  const centerX = columns / 2;
  const centerY = rows / 2;
  const tipX = (tip.x + TAIL) / PIXEL;
  const tipY = (tip.y + TAIL) / PIXEL;
  // The tail grows out of the body's nearest point, a little inside it.
  const rootX = isAbove ? Math.min(Math.max(tipX, centerX - halfWidth + 9), centerX + halfWidth - 9) : centerX + halfWidth - 3;
  const rootY = isAbove ? centerY + halfHeight - 3 : Math.min(Math.max(tipY, centerY - halfHeight + 6), centerY + halfHeight - 6);

  const isInBody = (x, y) => {
    const dx = Math.abs(x - centerX);
    const dy = Math.abs(y - centerY);
    if (!shouting) {
      const radius = 5;
      const cornerX = Math.max(0, dx - (halfWidth - radius));
      const cornerY = Math.max(0, dy - (halfHeight - radius));
      return cornerX * cornerX + cornerY * cornerY <= radius * radius;
    }
    // A burst: the reach of an ellipse, going up and down in a zigzag around it.
    const turn = (Math.atan2((y - centerY) / halfHeight, (x - centerX) / halfWidth) / (Math.PI * 2) + 1) * 14;
    const zigzag = Math.abs((turn % 1) * 2 - 1);
    const reach = Math.hypot(dx / halfWidth, dy / halfHeight);
    return reach <= 0.86 + zigzag * (Math.floor(turn) % 2 ? 0.2 : 0.3);
  };
  const isInTail = (x, y) => {
    const along = isAbove ? (y - rootY) / (tipY - rootY) : (x - rootX) / (tipX - rootX);
    if (along < 0 || along > 1) return false;
    const middle = isAbove ? rootX + (tipX - rootX) * along : rootY + (tipY - rootY) * along;
    return Math.abs((isAbove ? x : y) - middle) <= 3.6 * (1 - along) + 0.3;
  };

  const { canvas } = bubble;
  canvas.width = columns;
  canvas.height = rows;
  canvas.style.width = `${columns * PIXEL}px`;
  canvas.style.height = `${rows * PIXEL}px`;
  const context = canvas.getContext('2d');
  const isInside = (x, y) => isInBody(x + 0.5, y + 0.5) || isInTail(x + 0.5, y + 0.5);
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < columns; x += 1) {
      if (isInside(x, y)) context.fillStyle = shouting ? '#ffe14d' : '#ffffff';
      else if (isInside(x - 1, y) || isInside(x + 1, y) || isInside(x, y - 1) || isInside(x, y + 1)) context.fillStyle = INK;
      else continue;
      context.fillRect(x, y, 1, 1);
    }
  }
};

const place = () => {
  frame = 0;
  if (!bubble || !anchor) return;
  const target = anchor.getBoundingClientRect();
  // Minimised, or the status box is switched off.
  if (!target.width) { hideBubble(); return; }
  const { root } = bubble;
  const width = root.offsetWidth;
  const height = root.offsetHeight;
  const isAbove = target.left - TAIL - width < SCREEN_MARGIN;
  const clamp = (value, size, room) => Math.max(SCREEN_MARGIN, Math.min(value, room - size - SCREEN_MARGIN));
  const left = Math.round(isAbove
    ? clamp(target.left + target.width / 2 - 36, width, window.innerWidth)
    : target.left - TAIL + 6 - width);
  const top = Math.round(isAbove
    ? Math.max(SCREEN_MARGIN, target.top - TAIL + 9 - height)
    : clamp(target.top + target.height / 2 - height * 0.62, height, window.innerHeight));
  const tip = isAbove
    ? { x: Math.round(target.left + target.width / 2 - left), y: Math.round(target.top + 6 - top) }
    : { x: Math.round(target.left + 3 - left), y: Math.round(target.top + target.height * 0.7 - top) };
  root.style.left = `${left}px`;
  root.style.top = `${top}px`;
  root.style.transformOrigin = `${tip.x}px ${tip.y}px`;
  const shape = [width, height, tip.x, tip.y, isAbove, shouting].join();
  if (shape !== drawn) {
    drawn = shape;
    draw(width, height, tip, isAbove);
  }
  frame = requestAnimationFrame(place);
};

/** @param {HTMLElement} element - Her portrait
 * @param {string} line
 * @param {number} heat - 0-5; from 4 on the bubble is a burst
 */
export const showBubble = (element, line, heat) => {
  bubble ??= build();
  const { root, text } = bubble;
  if (root.isConnected && text.textContent === line && anchor === element) return;
  anchor = element;
  shouting = heat >= 4;
  text.textContent = line;
  root.setAttribute('data-heat', String(heat));
  root.style.fontFamily = getComputedStyle(element).fontFamily;
  document.body.append(root); // again for every line, which replays the pop
  cancelAnimationFrame(frame);
  place();
};

export const hideBubble = () => {
  cancelAnimationFrame(frame);
  frame = 0;
  bubble?.root.remove();
};
