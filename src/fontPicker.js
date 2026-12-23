/** @file Font chips in the settings, under the theme picker. Each name is drawn in its own font.
 *
 * Shares the stored choice with the theme editor's Font section, which also offers installed and
 * uploaded fonts; those show up here as one extra chip while they are in use.
 */
import { buildUiFontFamily, normalizeUiFont } from './customTheme.js';
import { BUNDLED_FONTS } from './fonts.js';

const THEME_FONT = 'default';

/** Draws the chips; safe to call on every language or font change.
 * @param {HTMLElement|null} picker
 * @param {object} deps
 * @param {(key: string) => string} deps.t
 * @param {object} deps.font - The stored choice
 * @param {(font: object) => void} deps.onPick
 */
export const syncFontPicker = (picker, { t, font: stored, onPick }) => {
  if (!picker) return;
  const font = normalizeUiFont(stored);
  const choices = [
    { key: THEME_FONT, name: t('settings.font.theme'), choice: { source: 'default' } },
    ...BUNDLED_FONTS.map(({ family }) => ({ key: family, name: family, choice: { source: 'bundled', family } })),
  ];
  const isOwn = font.source === 'system' || font.source === 'file';
  if (isOwn) choices.push({ key: 'own', name: font.source === 'file' ? t('settings.font.uploaded') : font.family, choice: font });
  const active = isOwn ? 'own' : font.source === 'bundled' ? font.family : THEME_FONT;

  const focused = picker.contains(document.activeElement) ? document.activeElement.dataset.fontKey : null;
  picker.setAttribute('aria-label', t('settings.font.label').replace(/:\s*$/, ''));
  picker.replaceChildren(...choices.map(({ key, name, choice }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'bm-theme-palette';
    button.dataset.fontKey = key;
    button.setAttribute('aria-pressed', String(key === active));
    button.textContent = name;
    button.style.fontFamily = buildUiFontFamily(choice) || 'var(--bm-font, system-ui)';
    button.style.paddingInline = '8px';
    button.addEventListener('click', () => {
      if (key !== active) onPick(normalizeUiFont({ ...choice, applyToSite: font.applyToSite }));
    });
    return button;
  }));
  if (focused) [...picker.children].find((button) => button.dataset.fontKey === focused)?.focus();
};
