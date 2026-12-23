/** @file What the RusMarble girl does when someone opens certain pixels: those of a painter, or those
 * of a template. The rules come from the backend with the pixel effects (`GET /effects`, key
 * `reactions`); until it has answered there are none.
 *
 * A rule names a `painter` (wplace user ID) or a `template` (its name, or a whole word of it), the
 * `chance` that it plays at all, and the `lines` one is picked from. The lines are always Russian, like
 * everything she says.
 */

const ACTS = new Set(['joy', 'dreamy', 'exorcise']);
const MAX_RULES = 100;
const MAX_LINES = 20;
const MAX_LINE_LENGTH = 80;

/** Keeps the well-formed rules of a server answer.
 * @param {unknown} raw
 * @returns {{painter: number, template: string, chance: number, lines: {text: string, act: string}[]}[]}
 */
export const normalizeReactions = (raw) => (Array.isArray(raw) ? raw : []).slice(0, MAX_RULES).flatMap((rule) => {
  const painter = Number.isSafeInteger(rule?.['painter']) && rule['painter'] > 0 ? rule['painter'] : 0;
  const template = typeof rule?.['template'] === 'string' ? rule['template'].trim().toLowerCase() : '';
  const lines = (Array.isArray(rule?.['lines']) ? rule['lines'] : []).slice(0, MAX_LINES)
    .filter((line) => typeof line?.['text'] === 'string' && line['text'].trim() && line['text'].length <= MAX_LINE_LENGTH)
    .map((line) => ({ text: line['text'].trim(), act: ACTS.has(line['act']) ? line['act'] : 'joy' }));
  if ((!painter && !template) || !lines.length) return [];
  const chance = typeof rule['chance'] === 'number' ? Math.min(1, Math.max(0, rule['chance'])) : 1;
  return [{ painter, template, chance, lines }];
});

const isWordOf = (word, name) => {
  const text = String(name ?? '').toLowerCase();
  const isLetter = (character) => /[\p{L}\p{N}]/u.test(character ?? '');
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
    if (!isLetter(text[at - 1]) && !isLetter(text[at + word.length])) return true;
  }
  return false;
};

/** Rolls the dice for an opened pixel.
 * @param {ReturnType<typeof normalizeReactions>} rules
 * @param {number} painterId - 0 when nobody painted it
 * @param {(matches: (name: string) => boolean) => Promise<boolean>} isOnTemplate - Whether the pixel belongs to a
 *   template whose name `matches` accepts
 * @returns {Promise<{text: string, act: string} | null>}
 */
export const pickReaction = async (rules, painterId, isOnTemplate) => {
  for (const rule of rules) {
    if (Math.random() >= rule.chance) continue;
    const applies = rule.painter
      ? rule.painter === painterId
      : await isOnTemplate((name) => isWordOf(rule.template, name));
    if (applies) return rule.lines[Math.floor(Math.random() * rule.lines.length)];
  }
  return null;
};
