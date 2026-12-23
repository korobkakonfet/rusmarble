/** @file Groups and search for the settings list.
 *
 * userSettings.js builds one flat list. Here its rows are sorted under headings, still as direct
 * children of the list, so their styles and handlers stay as they are.
 */

/** Element ids found in each row, by group, in the order they are shown. */
const GROUPS = [
  ['templates', [
    'bm-template-sync-streams', 'rm-open-streams', 'rm-bot-account-line', 'bm-auto-sync-templates',
    'bm-keep-deleted-remote', 'bm-template-display', 'bm-deface-display', 'bm-template-list-remaining',
  ]],
  ['appearance', [
    'bm-layout-language', 'bm-layout-theme', 'rm-font-picker', 'bm-progress-bar-enabled', 'bm-hide-user-droplets',
    'bm-hide-user-nextlevel', 'bm-status-hidden',
  ]],
  ['painting', [
    'bm-mark-wrong-pending', 'bm-show-error-map', 'bm-show-only-enabled-colors-on-error-map', 'bm-only-current-color-enabled',
    'bm-checkbox-colors-unlocked', 'bm-checkbox-colors-completed', 'bm-enable-next-template-pixel-shortcut', 'rm-wide-palette-enabled',
  ]],
  ['map', [
    'bm-theme-override-enabled', 'bm-show-zoom-buttons', 'bm-enable-keybinds', 'bm-map-comments-enabled',
    'bm-archive-background-enabled', 'bm-hide-alliance-hq',
  ]],
  ['social', [
    'bm-chat-enabled', 'rm-pixel-effects-open', 'bm-ruspixel-flag-enabled', 'bm-historical-flags-enabled',
    'bm-soviet-flags-enabled', 'bm-austria-hungary-flag-enabled',
  ]],
  ['performance', ['bm-gpu-overlay-enabled', 'bm-offscreen-culling-enabled', 'bm-memory-saving-enabled', 'bm-background-mode-enabled']],
  ['troubleshooting', ['bm-safe-mode-enabled', 'bm-debug-logs-enabled']],
];

const HIDDEN_CLASS = 'rm-setting-filtered';

const normalize = (text) => text.toLowerCase().replace(/ё/g, 'е');

/** What a setting can be found by: its texts, options and hints. */
const searchTextOf = (row) => normalize([
  row.title, row.textContent,
  ...[...row.querySelectorAll('[title], [placeholder]')].map((node) => `${node.title} ${node.placeholder ?? ''}`),
].join(' '));

/** Shows the rows that contain every word of the search, and the headings that still have rows. A search
 * no setting answers itself is tried on the names of the groups, which then show whole. */
const filterSettings = (list, input, empty) => {
  const words = normalize(input.value).split(/\s+/).filter(Boolean);
  const hasAll = (text) => words.every((word) => text.includes(word));
  const isHeading = (row) => row.classList.contains('rm-setting-group');
  const own = new Set([...list.children].filter((row) => !isHeading(row) && hasAll(searchTextOf(row))));
  let heading = null;
  let found = 0;
  let shown = 0;
  const closeGroup = () => heading?.classList.toggle(HIDDEN_CLASS, !shown);
  for (const row of list.children) {
    if (isHeading(row)) {
      closeGroup();
      heading = row;
      shown = 0;
      continue;
    }
    const matches = !words.length || (own.size ? own.has(row) : hasAll(normalize(heading?.textContent ?? '')));
    row.classList.toggle(HIDDEN_CLASS, !matches);
    // Some rows hide themselves while they do not apply.
    if (matches && row.style.display !== 'none') {
      shown += 1;
      found += 1;
    }
  }
  closeGroup();
  empty.hidden = found > 0;
  list.scrollTop = 0;
  document.dispatchEvent(new CustomEvent('rm-settings-filtered')); // a stretched window shares its height anew
};

/** Sorts the settings into groups and adds the search box. Safe to call again: after a language change
 * it only renames things.
 * @param {(key: string) => string} t */
export const arrangeSettings = (t) => {
  const list = document.getElementById('bm-user_setting-list');
  if (!list) return;
  let input = document.getElementById('rm-settings-search');
  let empty = document.getElementById('rm-settings-empty');
  if (!input) {
    const others = new Set(list.children);
    for (const [group, ids] of GROUPS) {
      const heading = document.createElement('div');
      heading.className = 'rm-setting-group';
      heading.dataset.group = group;
      heading.setAttribute('role', 'heading');
      heading.setAttribute('aria-level', '3');
      const rows = ids.map((id) => [...others].find((row) => row.id === id || row.querySelector(`[id="${id}"]`))).filter(Boolean);
      rows.forEach((row) => others.delete(row));
      // Settings no group knows yet end up under the last heading.
      if (group === GROUPS[GROUPS.length - 1][0]) rows.push(...others);
      list.append(heading, ...rows);
    }
    input = document.createElement('input');
    input.id = 'rm-settings-search';
    input.type = 'search';
    input.autocomplete = 'off';
    input.spellcheck = false;
    empty = document.createElement('div');
    empty.id = 'rm-settings-empty';
    empty.hidden = true;
    empty.setAttribute('role', 'status');
    list.before(input, empty);
    input.addEventListener('input', () => filterSettings(list, input, empty));
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !input.value) return;
      event.preventDefault();
      event.stopPropagation(); // clears the search, closes nothing
      input.value = '';
      filterSettings(list, input, empty);
    });
  }
  input.placeholder = t('settings.search');
  input.setAttribute('aria-label', t('settings.search'));
  empty.textContent = t('settings.search.empty');
  for (const heading of list.querySelectorAll('.rm-setting-group')) heading.textContent = t(`settings.group.${heading.dataset.group}`);
  if (input.value) filterSettings(list, input, empty);
};
