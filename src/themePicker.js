/** @file Visual picker for the layout theme.
 *
 * Sits on top of the `#bm-layout-theme` <select>, which stays the source of truth: its options are
 * re-created on every language change, and its `change` handler stores and applies the theme. The
 * picker only draws the options and forwards clicks to it.
 */

/** Themes with a layout of their own, drawn as miniatures: [window, card, ink, action]. */
const DESIGNS = {
  glass: ['#8fb8c4', '#1b2a31', '#eef6f7', '#8fe0ff'],
  atlas: ['#f7fafb', '#d9ebf1', '#14323b', '#c2185b'],
  blocks: ['#ffd84a', '#8cc8ff', '#17131c', '#ff6a4d'],
  console: ['#2b2d31', '#b7c7b0', '#f0f0ec', '#ff6b2c'],
  wplace: ['#ffffff', '#e4e8f0', '#394e6a', '#0069ff'],
};

/** Colour-only themes: [window, action]. */
const PALETTES = {
  classic: ['#541824', '#b83a4c'],
  white: ['#f8f9fc', '#2b6cb0'],
  pink: ['#3e0e20', '#d24d7f'],
  blue: ['#0c2040', '#1e5bb8'],
  black: ['#0c0c0e', '#d9b0b6'],
  mint: ['#091e1a', '#1f8f74'],
  imperial: ['#121212', '#d7b13b'],
  tricolor: ['#ffffff', '#0039a6'],
  halloween: ['#180c20', '#e2691a'],
  custom: ['conic-gradient(#ff5d5d, #ffd84a, #4fd18b, #4aa8ff, #b57bff, #ff5d5d)', 'transparent'],
};

/** Draws the picker for the select's current options; safe to call on every theme or language change.
 * @param {HTMLSelectElement|null} select
 */
export const syncThemePicker = (select) => {
  if (!select) return;
  let picker = select.parentElement?.querySelector('.bm-theme-picker');
  if (!picker) {
    picker = document.createElement('div');
    picker.className = 'bm-theme-picker';
    picker.setAttribute('role', 'group');
    picker.addEventListener('click', (event) => {
      const button = event.target.closest?.('button[data-theme-value]');
      if (!button) return;
      const value = button.dataset.themeValue;
      // "Custom" has to fire even when it is already active: picking it opens the editor.
      if (select.value === value && value !== 'custom') return;
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    select.after(picker);
    select.classList.add('bm-theme-picker-source');
  }
  const focused = picker.contains(document.activeElement) ? document.activeElement.dataset.themeValue : null;
  const label = document.getElementById('bm-layout-theme-label');
  if (label) picker.setAttribute('aria-label', label.textContent.replace(/:\s*$/, ''));

  const designs = document.createElement('div');
  designs.className = 'bm-theme-designs';
  const palettes = document.createElement('div');
  palettes.className = 'bm-theme-palettes';
  for (const option of select.options) {
    const design = DESIGNS[option.value];
    const colors = design ?? PALETTES[option.value];
    if (!colors) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.themeValue = option.value;
    button.className = design ? 'bm-theme-design' : 'bm-theme-palette';
    button.setAttribute('aria-pressed', String(option.value === select.value));
    colors.forEach((color, index) => button.style.setProperty(`--rm-preview-${index}`, color));
    const preview = document.createElement('span');
    preview.className = 'bm-theme-preview';
    preview.setAttribute('aria-hidden', 'true');
    if (design) preview.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
    const name = document.createElement('span');
    name.className = 'bm-theme-name';
    name.textContent = option.textContent;
    button.append(preview, name);
    (design ? designs : palettes).appendChild(button);
  }
  picker.replaceChildren(designs, palettes);
  if (focused) picker.querySelector(`[data-theme-value="${focused}"]`)?.focus();
};
