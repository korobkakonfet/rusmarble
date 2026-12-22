import { CUSTOM_LAYOUT_THEME } from './customTheme.js';
import { applyWidePalette } from './utils.js';
import { applyFlagSwap, areHistoricalFlagsEnabled } from './flagSwap.js';
import { PENDING_CHECK_REFRESH_EVENT } from './pendingPaintCheck.js';

/**
 * Builds the User Settings section of the overlay.
 * @param {object} deps - Dependency bag used inside the settings UI.
 * @param {import('./Overlay.js').default} deps.overlay - Overlay builder instance.
 * @param {import('./templateManager.js').default} deps.templateManager - Template manager.
 * @param {import('./apiManager.js').default} deps.apiManager - API manager.
 * @param {object} deps.layoutLanguageOptions - Layout language options map.
 * @param {object} deps.layoutThemeOptions - Layout theme options map.
 * @param {object} deps.templateDisplayOptions - Template display options map.
 * @param {(value: string) => string} deps.normalizeLayoutLanguage - Normalizes layout language value.
 * @param {(value: string) => string} deps.normalizeLayoutTheme - Normalizes layout theme value.
 * @param {(value: string) => string} deps.normalizeTemplateDisplay - Normalizes template display value.
 * @param {(value: string) => string} deps.getLayoutThemeLabel - Returns localized layout theme label.
 * @param {(value: string) => string} deps.getTemplateDisplayLabel - Returns localized template display label.
 * @param {(value: string) => void} deps.applyLayoutLanguage - Applies layout language to DOM.
 * @param {(value: string) => void} deps.applyLayoutTheme - Applies layout theme to DOM.
 * @param {(enabled: boolean) => void} deps.applyAllianceHqHidden - Applies the hidden alliance HQ setting to the map markers.
 * @param {() => void} deps.forceUpdateTheme - Forces template theme update.
 * @param {() => void} deps.buildColorFilterList - Rebuilds the color filter list.
 * @param {() => void} deps.buildTemplateFilterList - Rebuilds the template filter list.
 * @param {(value?: boolean) => void} deps.forceRefreshTiles - Forces map tile refresh.
 * @param {(layer: string) => void} deps.removeLayer - Removes map layer by id.
 * @param {(enabled: boolean) => void} deps.setMapCommentsEnabled - Enables/disables map comments on the map layer.
 * @param {(enabled: boolean) => void} deps.applyArchiveBackground - Enables/disables archive background raster layer.
 * @param {() => void} deps.applySafeMode - Applies the persisted safe mode state to runtime hooks.
 * @param {object} deps.themeList - Available theme list.
 * @param {() => void} deps.openCustomThemeEditor - Opens the custom theme editor window.
 * @param {() => void} deps.openPixelEffectsEditor - Opens the "My pixel effects" window.
 * @param {() => void} deps.openBotAccount - Opens the Telegram/Discord bot window (sign-in, "Update in bot").
 * @param {() => {element: HTMLElement}} deps.createBotAccountLine - The signed-in account with Sign in / Sign out.
 * @param {string} deps.outputStatusId - Element id for the status output.
 * @returns {import('./Overlay.js').default} Overlay builder instance for chaining.
 */
export function buildUserSettingsSection({
  overlay,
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
  applyLayoutLanguage,
  applyLayoutTheme,
  applyAllianceHqHidden,
  forceUpdateTheme,
  buildColorFilterList,
  buildTemplateFilterList,
  forceRefreshTiles,
  removeLayer,
  setMapCommentsEnabled,
  applyArchiveBackground,
  applySafeMode,
  themeList,
  openCustomThemeEditor,
  openPixelEffectsEditor,
  openBotAccount,
  createBotAccountLine,
  outputStatusId,
  t,
}) {
  /** The "Customize..." button is only meaningful while the custom theme is active. */
  const syncCustomThemeButton = (theme) => {
    const button = document.getElementById('bm-layout-theme-customize');
    if (button) { button.style.display = theme === CUSTOM_LAYOUT_THEME ? '' : 'none'; }
  };

  const callBuildColorFilterList = () => buildColorFilterList?.();
  const callBuildTemplateFilterList = () => buildTemplateFilterList?.();

  return overlay
    .addDetails({'id': 'bm-checkbox-container', 'textContent': t('settings.section'), 'style': 'max-width: 100%; white-space: nowrap; border: 1px solid var(--bm-border); padding: 4px; border-radius: 4px; margin-top: 4px;'})
      .addDiv({'id': 'bm-user_setting-list', 'style': 'max-height: 125px; overflow-x: hidden; overflow-y: auto; touch-action: pan-x pan-y; display: flex; flex-direction: column; gap: 4px; margin-top: 3px;'})
        .addDiv({'className': 'bm-setting-row', 'style': 'align-items: center; gap: 6px;'})
          .addSpan({'id': 'bm-template-sync-streams-label', 'textContent': t('settings.templateStreams.label')}).buildElement()
          .addInput({
            'id': 'bm-template-sync-streams',
            'type': 'text',
            'value': (templateManager.getTemplateSyncStreams?.() ?? ['root']).join(', '),
            'placeholder': t('settings.templateStreams.placeholder'),
            'style': 'flex: 1; min-width: 0; padding: 3px 8px; border: 1px solid var(--bm-border-strong, var(--bm-border)); border-radius: 8px; background: var(--bm-subtle-bg, rgba(255,255,255,0.06)); color: var(--bm-fg); box-shadow: inset 0 0 0 1px rgba(255,255,255,0.04); font-size: small;'
          }, (instance, input) => {
            const persistStreams = async () => {
              const removedCount = await templateManager.setTemplateSyncStreams(input.value);
              input.value = (templateManager.getTemplateSyncStreams?.() ?? ['root']).join(', ');
              const removedSuffix = removedCount > 0
                ? ` Removed ${removedCount} template${removedCount === 1 ? '' : 's'} from disabled streams.`
                : '';
              instance.handleDisplayStatus(`Template streams set to: ${input.value}.${removedSuffix}`);
            };
            input.addEventListener('change', () => {
              void persistStreams();
            });
            input.addEventListener('keydown', (event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              input.blur();
            });
          }).buildElement()
        .buildElement()
        .addSmall({
          'id': 'bm-template-streams-help',
          'style': 'display: block; padding-left: 1.5em; white-space: normal; overflow-wrap: anywhere; line-height: 1.35;'
        }, (_, small) => {
          const betaLabel = document.createElement('b');
          betaLabel.textContent = t('settings.templateStreams.helpPrefix');
          small.appendChild(betaLabel);
          small.append(t('settings.templateStreams.helpBody'));
          const botLink = document.createElement('a');
          botLink.href = 'https://t.me/rusmarble_bot';
          botLink.textContent = '@rusmarble_bot';
          botLink.target = '_blank';
          botLink.rel = 'noopener noreferrer';
          botLink.style.color = 'var(--bm-link, #8ecbff)';
          botLink.style.textDecoration = 'underline';
          small.appendChild(botLink);
          small.append('.');
        }).buildElement()
        .addDiv({'className': 'bm-setting-row'})
          .addSpan({'id': 'bm-layout-language-label', 'textContent': t('settings.language.label')}).buildElement()
          .addSelect({'id': 'bm-layout-language'}, (instance, select) => {
            const currentLayoutLanguage = normalizeLayoutLanguage(templateManager.getLayoutLanguage?.());
            Object.entries(layoutLanguageOptions).forEach(([value, label]) => {
              const option = document.createElement('option');
              option.value = value;
              option.textContent = label;
              if (value === currentLayoutLanguage) {
                option.selected = true;
              }
              select.appendChild(option);
            });
            select.addEventListener('change', async () => {
              const nextLanguage = normalizeLayoutLanguage(select.value);
              await templateManager.setLayoutLanguage(nextLanguage);
              applyLayoutLanguage(nextLanguage);
              instance.handleDisplayStatus(t('settings.language.changed', { language: layoutLanguageOptions[nextLanguage] }));
            });
          }).buildElement()
        .buildElement()
        .addDiv({'className': 'bm-setting-row'})
          .addSpan({'id': 'bm-layout-theme-label', 'textContent': t('settings.layoutTheme.label')}).buildElement()
          .addSelect({'id': 'bm-layout-theme'}, (instance, select) => {
            const currentLayoutTheme = normalizeLayoutTheme(templateManager.getLayoutTheme());
            Object.keys(layoutThemeOptions).forEach((value) => {
              const option = document.createElement('option');
              option.value = value;
              option.textContent = getLayoutThemeLabel(value);
              if (value === currentLayoutTheme) {
                option.selected = true;
              }
              select.appendChild(option);
            });
            select.addEventListener('change', async () => {
              const nextTheme = normalizeLayoutTheme(select.value);
              await templateManager.setLayoutTheme(nextTheme);
              applyLayoutTheme(nextTheme);
              syncCustomThemeButton(nextTheme);
              instance.handleDisplayStatus(`Layout theme set to "${getLayoutThemeLabel(nextTheme)}".`);
              // Picking "Custom..." is itself the request to customize, so open the editor.
              if (nextTheme === CUSTOM_LAYOUT_THEME) { openCustomThemeEditor?.(); }
            });
          }).buildElement()
          .addButton({'id': 'bm-layout-theme-customize', 'className': 'bm-layout-theme-customize', 'textContent': t('settings.layoutTheme.customize')}, (instance, button) => {
            button.title = t('settings.layoutTheme.customizeTitle');
            if (normalizeLayoutTheme(templateManager.getLayoutTheme()) !== CUSTOM_LAYOUT_THEME) {
              button.style.display = 'none';
            }
            button.addEventListener('click', () => { openCustomThemeEditor?.(); });
          }).buildElement()
        .buildElement()
        .addDiv({'className': 'bm-setting-row', 'style': 'align-items: center; gap: 6px;'})
          .addSpan({'textContent': t('settings.pixelEffects.label')}).buildElement()
          .addButton({'textContent': t('settings.pixelEffects.open')}, (instance, button) => {
            button.title = t('settings.pixelEffects.title');
            button.addEventListener('click', () => { openPixelEffectsEditor?.(); });
          }).buildElement()
        .buildElement()
        .addDiv({'className': 'bm-setting-row', 'style': 'align-items: center; gap: 6px;'})
          .addSpan({'textContent': t('settings.botAccount.label')}).buildElement()
          .addButton({'textContent': t('settings.botAccount.open')}, (instance, button) => {
            button.title = t('settings.botAccount.title');
            button.addEventListener('click', () => { openBotAccount?.(); });
          }).buildElement()
        .buildElement()
        .addDiv({'className': 'bm-setting-row', 'style': 'align-items: center; gap: 6px;'}, (instance, row) => {
          const line = createBotAccountLine?.();
          if (line) row.appendChild(line.element);
          else row.style.display = 'none';
        }).buildElement()
        .addCheckbox({'id': 'bm-theme-override-enabled', 'textContent': t('settings.themeOverride.label'), 'checked': templateManager.isThemeOverridden()}, (instance, label, checkbox) => {
          checkbox.addEventListener('change', async () => {
            await templateManager.setThemeOverridden(checkbox.checked);
            const select = document.getElementById('bm-theme-setting');
            select.disabled = !checkbox.checked;
            forceUpdateTheme();
          });
        })
          .addSelect({'id': 'bm-theme-setting'}, (instance, select) => {
            const currentTheme = templateManager.getCurrentTheme();
            Object.entries(themeList).forEach(([themeValue, [displayText]]) => {
              const option = document.createElement('option');
              option.value = themeValue;
              option.textContent = displayText;
              if (themeValue === currentTheme) { option.selected = true; }
              select.appendChild(option);
            });
            select.addEventListener('change', async () => {
              await templateManager.setCurrentTheme(select.value);
              instance.handleDisplayStatus(`Changed the theme to "${themeList[select.value][0]}".`);
              forceUpdateTheme();
            })
          }).buildElement()
        .buildElement()
        .addCheckbox({'id': 'bm-show-zoom-buttons', 'textContent': t('settings.showIntegerZoomButtons'), 'checked': templateManager.areIntegerZoomButtonsShown()}, (instance, label, checkbox) => {
          checkbox.addEventListener('change', () => {
            templateManager.setIntegerZoomButtonsShown(checkbox.checked);
            const concernedElements = Array.from(document.getElementsByClassName('bm-zoom-btn'));
            if (checkbox.checked) {
              instance.handleDisplayStatus("Integer Zoom Buttons are now Displayed.");
              concernedElements.forEach(button => button.style.display = '');
            } else {
              instance.handleDisplayStatus("Integer Zoom Buttons are now Hidden.");
              concernedElements.forEach(button => button.style.display = 'none');
            };
          });
        }).buildElement()
        .addDiv({'className': 'bm-setting-row'})
          .addSpan({'id': 'bm-deface-display-label', 'textContent': t('settings.defaceDisplay.label')}).buildElement()
          .addSelect({'id': 'bm-deface-display'}, (instance, select) => {
            const currentMode = templateManager.getDefaceDisplayMode();
            ['off', 'color', 'crossed'].forEach((value) => {
              const option = document.createElement('option');
              option.value = value;
              option.textContent = t(`settings.defaceDisplay.${value}`);
              if (value === currentMode) { option.selected = true; }
              select.appendChild(option);
            });
            select.addEventListener('change', async () => {
              await templateManager.setDefaceDisplayMode(select.value);
              await templateManager.createOverlayOnMapVisibleOnly(null, { skipExisting: false });
              instance.handleDisplayStatus(`Transparent pixels: ${t(`settings.defaceDisplay.${select.value}`)}.`);
            });
          }).buildElement()
        .buildElement()
        .addCheckbox({'id': 'bm-enable-keybinds', 'textContent': t('settings.enableKeybinds'), 'checked': templateManager.areKeybindsEnabled()}, (instance, label, checkbox) => {
          checkbox.addEventListener('change', () => {
            templateManager.setKeybindsEnabled(checkbox.checked);
            if (checkbox.checked) {
              instance.handleDisplayStatus("WASD Keybinds are now Enabled.");
            } else {
              instance.handleDisplayStatus("WASD Keybinds are now Disabled.");
            };
          });
        }).buildElement()
        .addCheckbox({
          'id': 'bm-enable-next-template-pixel-shortcut',
          'textContent': t('settings.enableNextTemplatePixelShortcut'),
          'checked': templateManager.isNextTemplatePixelShortcutEnabled?.() ?? true
        }, (instance, label, checkbox) => {
          checkbox.addEventListener('change', () => {
            templateManager.setNextTemplatePixelShortcutEnabled?.(checkbox.checked);
            if (checkbox.checked) {
              instance.handleDisplayStatus('J shortcut for next template pixel is now Enabled.');
            } else {
              instance.handleDisplayStatus('J shortcut for next template pixel is now Disabled.');
            }
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-chat-enabled', 'textContent': t('settings.enableChat'), 'checked': !templateManager.isChatDisabled()}, (instance, label, checkbox) => {
          checkbox.addEventListener('change', () => {
            const enabled = checkbox.checked;
            templateManager.setChatDisabled(!enabled);
            instance.handleDisplayStatus(enabled ? "Chat is now Enabled." : "Chat is now Disabled.");
            if (typeof window.setChatEnabled === 'function') {
              window.setChatEnabled(enabled);
            }
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-map-comments-enabled', 'textContent': t('settings.enableMapComments'), 'checked': templateManager.isMapCommentsEnabled()}, (instance, label, checkbox) => {
          checkbox.addEventListener('change', async () => {
            const enabled = checkbox.checked;
            await templateManager.setMapCommentsEnabled(enabled);
            if (typeof setMapCommentsEnabled === 'function') {
              setMapCommentsEnabled(enabled);
            }
            instance.handleDisplayStatus(enabled ? "Map comments are now Enabled." : "Map comments are now Disabled.");
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-safe-mode-enabled', 'textContent': 'Safe mode (disable hooks)', 'checked': templateManager.isSafeModeEnabled?.() ?? false}, (instance, label, checkbox) => {
          checkbox.addEventListener('change', async () => {
            const enabled = checkbox.checked;
            await templateManager.setSafeModeEnabled?.(enabled);
            applySafeMode?.();
            instance.handleDisplayStatus(
              enabled
                ? 'Safe mode enabled. Chat, comments, notifications, sync polling, and map/body hooks were disabled.'
                : 'Safe mode disabled. Background features were restored.'
            );
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-progress-bar-enabled', 'textContent': t('settings.showProgressBar'), 'checked': templateManager.isProgressBarEnabled()}, (instance, label, checkbox) => {
          checkbox.addEventListener('change', () => {
            templateManager.setProgressBarEnabled(checkbox.checked);
            callBuildColorFilterList();
            if (checkbox.checked) {
              instance.handleDisplayStatus("Progress Bar Enabled.");
            } else {
              instance.handleDisplayStatus("Progress Bar Disabled.");
            }
          });
        }).buildElement()
        .addCheckbox({'id': 'rm-wide-palette-enabled', 'textContent': t('settings.widePalette'), 'checked': templateManager.isWidePaletteEnabled()}, (instance, label, checkbox) => {
          checkbox.addEventListener('change', async () => {
            await templateManager.setWidePaletteEnabled(checkbox.checked);
            applyWidePalette(checkbox.checked);
            instance.handleDisplayStatus(checkbox.checked ? 'Wide palette enabled.' : 'Wide palette disabled.');
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-archive-background-enabled', 'textContent': 'Show latest archive as background', 'checked': templateManager.isArchiveBackgroundEnabled()}, (instance, label, checkbox) => {
          checkbox.addEventListener('change', async () => {
            const enabled = checkbox.checked;
            await templateManager.setArchiveBackgroundEnabled(enabled);
            await applyArchiveBackground(enabled);
            instance.handleDisplayStatus(enabled ? 'Archive background enabled.' : 'Archive background disabled.');
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-hide-alliance-hq', 'textContent': 'Hide selected alliance HQ markers', 'checked': templateManager.isAllianceHqHidden()}, (instance, label, checkbox) => {
          checkbox.addEventListener('change', async () => {
            const enabled = checkbox.checked;
            await templateManager.setAllianceHqHidden(enabled);
            applyAllianceHqHidden?.(enabled);
            instance.handleDisplayStatus(enabled ? 'Alliance HQ markers hidden.' : 'Alliance HQ markers restored.');
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-hide-user-droplets', 'textContent': t('settings.hideDroplets'), 'checked': templateManager.isDropletsHidden()}, (instance, label, checkbox) => {
          checkbox.addEventListener('change', () => {
            templateManager.setDropletsHidden(checkbox.checked);
            const dropletsRow = document.getElementById('bm-user-droplets-row');
            if (dropletsRow) {
              dropletsRow.style.display = checkbox.checked ? 'none' : '';
            }
            if (checkbox.checked) {
              instance.handleDisplayStatus("Droplets Hidden.");
            } else {
              instance.handleDisplayStatus("Droplets Restored.");
            }
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-hide-user-nextlevel', 'textContent': t('settings.hideNextLevel'), 'checked': templateManager.isNextLevelHidden()}, (instance, label, checkbox) => {
          checkbox.addEventListener('change', () => {
            templateManager.setNextLevelHidden(checkbox.checked);
            const nextLevelRow = document.getElementById('bm-user-nextlevel-row');
            if (nextLevelRow) {
              nextLevelRow.style.display = checkbox.checked ? 'none' : '';
            }
            if (checkbox.checked) {
              instance.handleDisplayStatus("Next Level Hidden.");
            } else {
              instance.handleDisplayStatus("Next Level Restored.");
            }
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-status-hidden', 'textContent': t('settings.hideStatusDisplay'), 'checked': templateManager.isStatusHidden()}, (instance, label, checkbox) => {
          checkbox.addEventListener('change', () => {
            templateManager.setStatusHidden(checkbox.checked);
            const statusElement = document.getElementById(outputStatusId);
            if (checkbox.checked) {
              instance.handleDisplayStatus("Status Display Hidden.");
              if (statusElement) {
                statusElement.style.display = 'none';
              }
            } else {
              instance.handleDisplayStatus("Status Display Restored.");
              if (statusElement) {
                statusElement.style.display = '';
              }
            }
          });
        }).buildElement()
        .addDiv({'className': 'bm-setting-row'})
          .addSpan({'id': 'bm-template-display-label', 'textContent': t('settings.templateDisplay.label')}).buildElement()
          .addSelect({'id': 'bm-template-display'}, (instance, select) => {
            const currentDisplay = normalizeTemplateDisplay(templateManager.getTemplateDisplayMode());
            Object.keys(templateDisplayOptions).forEach((value) => {
              const option = document.createElement('option');
              option.value = value;
              option.textContent = getTemplateDisplayLabel(value);
              if (value === currentDisplay) {
                option.selected = true;
              }
              select.appendChild(option);
            });
            select.addEventListener('change', async () => {
              const nextMode = normalizeTemplateDisplay(select.value);
              await templateManager.setTemplateDisplayMode(nextMode);
              if (nextMode === 'dot') {
                instance.handleDisplayStatus("Switched to the Dot Template Display.");
              } else if (nextMode === 'fill') {
                instance.handleDisplayStatus("Switched to the Fill Template Display.");
              } else if (nextMode.startsWith('cross-z')) {
                instance.handleDisplayStatus("Switched to the Z-Cross Template Display.");
              } else {
                instance.handleDisplayStatus("Switched to the Cross Template Display.");
              }
              templateManager.createOverlayOnMap();
            });
          }).buildElement()
        .buildElement()
        .addCheckbox({'id': 'bm-template-list-remaining', 'textContent': t('settings.showRemainingCount'), 'checked': templateManager.isTemplateListRemainingEnabled()}, (instance, label, checkbox) => {
          checkbox.addEventListener('change', () => {
            templateManager.setTemplateListRemainingEnabled(checkbox.checked);
            callBuildTemplateFilterList();
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-keep-deleted-remote', 'textContent': t('settings.keepDeletedRemote'), 'checked': templateManager.userSettings?.keepDeletedRemoteTemplates !== false}, (instance, label, checkbox) => {
          label.title = t('settings.keepDeletedRemoteTitle');
          checkbox.addEventListener('change', async () => {
            templateManager.userSettings.keepDeletedRemoteTemplates = checkbox.checked;
            await templateManager.storeUserSettings();
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-ruspixel-flag-enabled', 'textContent': t('settings.ruspixelFlag'), 'checked': templateManager.isRuspixelFlagEnabled()}, (instance, label, checkbox) => {
          checkbox.addEventListener('change', () => {
            templateManager.setRuspixelFlagEnabled(checkbox.checked);
            apiManager.updatePixelInfoAllianceBackground();
            if (checkbox.checked) {
              instance.handleDisplayStatus("Ruspixel flag background enabled for Pixel Info.");
            } else {
              instance.handleDisplayStatus("Ruspixel flag background disabled for Pixel Info.");
            }
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-historical-flags-enabled', 'textContent': t('settings.historicalFlags'), 'checked': areHistoricalFlagsEnabled(templateManager.userSettings)}, (instance, label, checkbox) => {
          label.title = t('settings.historicalFlagsTitle');
          checkbox.addEventListener('change', async () => {
            templateManager.userSettings.historicalFlagsEnabled = checkbox.checked;
            if (checkbox.checked) { // Excludes the Soviet flags
              templateManager.userSettings.sovietFlagsEnabled = false;
              const sovietCheckbox = document.getElementById('bm-soviet-flags-enabled');
              if (sovietCheckbox) sovietCheckbox.checked = false;
            }
            applyFlagSwap(templateManager.userSettings);
            await templateManager.storeUserSettings();
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-soviet-flags-enabled', 'textContent': t('settings.sovietFlags'), 'checked': templateManager.userSettings?.sovietFlagsEnabled === true}, (instance, label, checkbox) => {
          label.title = t('settings.sovietFlagsTitle');
          checkbox.addEventListener('change', async () => {
            templateManager.userSettings.sovietFlagsEnabled = checkbox.checked;
            // Excludes the historical flags. Also when turned off: older settings can have both saved as on.
            templateManager.userSettings.historicalFlagsEnabled = false;
            const historicalCheckbox = document.getElementById('bm-historical-flags-enabled');
            if (historicalCheckbox) historicalCheckbox.checked = false;
            applyFlagSwap(templateManager.userSettings);
            await templateManager.storeUserSettings();
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-austria-hungary-flag-enabled', 'textContent': t('settings.austriaHungaryFlag'), 'checked': templateManager.userSettings?.austriaHungaryFlagEnabled === true}, (instance, label, checkbox) => {
          label.title = t('settings.austriaHungaryFlagTitle');
          checkbox.addEventListener('change', async () => {
            templateManager.userSettings.austriaHungaryFlagEnabled = checkbox.checked;
            applyFlagSwap(templateManager.userSettings);
            await templateManager.storeUserSettings();
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-auto-sync-templates', 'textContent': t('settings.autoUpdateTemplates'), 'checked': templateManager.isTemplateAutoSyncEnabled()}, (instance, label, checkbox) => {
          checkbox.addEventListener('change', () => {
            templateManager.setTemplateAutoSyncEnabled(checkbox.checked);
            if (checkbox.checked) {
              instance.handleDisplayStatus("Auto update enabled: templates will sync automatically.");
            } else {
              instance.handleDisplayStatus("Auto update disabled.");
            }
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-only-current-color-enabled', 'textContent': t('settings.showCurrentColorOnly'), 'checked': templateManager.isOnlyCurrentColorShown()}, (instance, label, checkbox) => {
          checkbox.addEventListener('change', () => {
            templateManager.setOnlyCurrentColorShown(checkbox.checked);
            if (checkbox.checked) {
              instance.handleDisplayStatus("Only the currently selected color will be shown.");
              callBuildColorFilterList();
            } else {
              instance.handleDisplayStatus("Color filter is restored.");
              callBuildColorFilterList();
            };
            templateManager.createOverlayOnMap();
            if (templateManager.isErrorMapShown() && templateManager.isErrorMapOnlyEnabledColorsShown()) {
              forceRefreshTiles();
            };
            callBuildColorFilterList();
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-checkbox-colors-unlocked', 'textContent': t('settings.hideLockedColors'), 'checked': templateManager.areLockedColorsHidden()}, (instance, label, checkbox) => {
          checkbox.addEventListener('change', () => {
            templateManager.setHideLockedColors(checkbox.checked);
            callBuildColorFilterList();
            templateManager.createOverlayOnMap();
            if (checkbox.checked) {
              instance.handleDisplayStatus("Hidden all locked colors.");
            } else {
              instance.handleDisplayStatus("Restored all colors.");
            }
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-checkbox-colors-completed', 'textContent': t('settings.hideCompletedColors'), 'checked': templateManager.areCompletedColorsHidden()}, (instance, label, checkbox) => {
          checkbox.addEventListener('change', () => {
            templateManager.setHideCompletedColors(checkbox.checked);
            callBuildColorFilterList();
            templateManager.createOverlayOnMap();
            if (checkbox.checked) {
              instance.handleDisplayStatus("Hidden all completed colors.");
            } else {
              instance.handleDisplayStatus("Restored all colors.");
            }
            if (templateManager.isErrorMapShown() && templateManager.isErrorMapOnlyEnabledColorsShown()) {
              forceRefreshTiles();
            }
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-show-error-map', 'textContent': t('settings.showErrorMap'), 'checked': templateManager.isErrorMapShown()}, (instance, label, checkbox) => {
          checkbox.addEventListener('change', () => {
            templateManager.setErrorMapShown(checkbox.checked);
            document.getElementById('bm-show-only-enabled-colors-on-error-map').parentElement.style.display = checkbox.checked ? '' : 'none';
            if (checkbox.checked) {
              instance.handleDisplayStatus("Error Map is now Displayed.");
              apiManager.tileCache = {};
              forceRefreshTiles();
            } else {
              instance.handleDisplayStatus("Error Map is now Hidden.");
              removeLayer("error");
            };
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-mark-wrong-pending', 'textContent': t('settings.markWrongPending'), 'title': t('settings.markWrongPending.title'), 'checked': templateManager.userSettings?.markWrongPendingPixels === true}, (instance, label, checkbox) => {
          label.title = t('settings.markWrongPending.title');
          checkbox.addEventListener('change', async () => {
            templateManager.userSettings.markWrongPendingPixels = checkbox.checked;
            document.dispatchEvent(new CustomEvent(PENDING_CHECK_REFRESH_EVENT));
            instance.handleDisplayStatus(checkbox.checked ? t('settings.markWrongPending.on') : t('settings.markWrongPending.off'));
            await templateManager.storeUserSettings();
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-show-only-enabled-colors-on-error-map', 'textContent': t('settings.onlyEnabledColorsOnErrorMap'), 'checked': templateManager.isErrorMapOnlyEnabledColorsShown()}, (instance, label, checkbox) => {
          label.style.paddingLeft = '1em';
          if (templateManager.isErrorMapShown()) {
            label.style.display = '';
          } else {
            label.style.display = 'none';
          }
          checkbox.addEventListener('change', () => {
            templateManager.setErrorMapOnlyEnabledColorsShown(checkbox.checked);
            if (checkbox.checked) {
              instance.handleDisplayStatus("Error Map now only shows enabled colors.");
            } else {
              instance.handleDisplayStatus("Error Map now shows every pixel involved in the template.");
            };
            apiManager.tileCache = {};
            forceRefreshTiles();
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-background-mode-enabled', 'textContent': t('settings.backgroundMode'), 'checked': templateManager.isBackgroundModeEnabled?.() ?? false}, (instance, label, checkbox) => {
          checkbox.addEventListener('change', async () => {
            await templateManager.setBackgroundModeEnabled?.(checkbox.checked);
            templateManager.createOverlayOnMap?.();
            if (checkbox.checked) {
              instance.handleDisplayStatus('Background Mode Enabled. Only unpainted pixels are shown.');
            } else {
              instance.handleDisplayStatus('Background Mode Disabled.');
            }
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-memory-saving-enabled', 'textContent': t('settings.memorySaving'), 'checked': templateManager.isMemorySavingModeOn()}, (instance, label, checkbox) => {
          checkbox.addEventListener('change', () => {
            templateManager.setMemorySavingMode(checkbox.checked);
            callBuildColorFilterList();
            if (checkbox.checked) {
              instance.handleDisplayStatus("Memory Saving Mode Enabled. The Effect will be Fully Active After a Page Refresh.");
            } else {
              instance.handleDisplayStatus("Memory Saving Mode Disabled. The Effect will be Fully Active After a Page Refresh.");
            }
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-offscreen-culling-enabled', 'textContent': t('settings.offscreenCulling'), 'title': t('settings.offscreenCulling.title'), 'checked': templateManager.isOffscreenCullingOn()}, (instance, label, checkbox) => {
          label.title = t('settings.offscreenCulling.title');
          checkbox.addEventListener('change', async () => {
            await templateManager.setOffscreenCulling(checkbox.checked);
            // Turning it off has to fill in everything that was skipped; turning it on drops the
            // off-screen layers on the next pass.
            templateManager.createOverlayOnMapVisibleFirst();
            window.buildTemplateFilterList?.();
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-gpu-overlay-enabled', 'textContent': t('settings.gpuOverlay'), 'title': t('settings.gpuOverlay.title'), 'checked': templateManager.isGpuOverlayEnabled()}, (instance, label, checkbox) => {
          label.title = t('settings.gpuOverlay.title');
          checkbox.addEventListener('change', async () => {
            await templateManager.setGpuOverlay(checkbox.checked);
            // Every mounted chunk belongs to the other mode now, so the whole overlay is redrawn.
            templateManager.createOverlayOnMapVisibleFirst();
          });
        }).buildElement()
        .addCheckbox({'id': 'bm-debug-logs-enabled', 'textContent': t('settings.debugLogs'), 'checked': templateManager.isDebugLoggingEnabled()}, (instance, label, checkbox) => {
          checkbox.addEventListener('change', () => {
            templateManager.setDebugLoggingEnabled(checkbox.checked);
            if (checkbox.checked) {
              instance.handleDisplayStatus("Debug logs enabled.");
            } else {
              instance.handleDisplayStatus("Debug logs disabled.");
            }
          });
        }).buildElement()
      .buildElement()
    .buildElement();
}
