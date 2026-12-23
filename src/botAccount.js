/** Rus Marble ↔ template bot account and "Update in bot".
 *
 * The bot the remote templates are synced from serves the pixel editor's API at
 * `/wplacebot/api/editor/v1/`. A user signs in with a one-time code the bot gives them:
 * in Telegram (`/editor`, or t.me/<bot>?start=editor) or in Discord (`/editor`, or `editor`
 * in a DM with the bot). The code buys a 30-day bearer token, kept in GM storage. The bot
 * alone decides who may change a template; nothing here is a check.
 *
 * Requests go through GM_xmlhttpRequest: the API serves no CORS headers on purpose, and
 * the token travels only in the Authorization header.
 * @since 0.87.164
 */

const TOKEN_STORAGE_KEY = 'bmBotEditorToken';
const USER_STORAGE_KEY = 'bmBotEditorUser';
const REQUEST_TIMEOUT_MS = 30000;
// #deface: Blue Marble's "paint this transparent" colour. The bot has no such colour.
const DEFACE_PACKED = 0xDEFACE;
// Refusals that are the user's to solve; anything else is shown with its code.
const KNOWN_ERRORS = new Set([
  'unauthorized', 'bad_code', 'banned', 'forbidden', 'not_found', 'conflict', 'empty',
  'starting', 'too_large', 'offline', 'off_palette', 'bad_position', 'bad_image',
  'bad_name', 'name_taken', 'too_many', 'composite', 'outdated',
  // The RusMarble server, about streams
  'stream_not_found', 'bad_stream_name', 'too_many_streams', 'stream_taken', 'stream_reserved',
  'template_not_found', 'template_removed',
]);

const gmStorageGet = async (key, fallback) => {
  try { return await GM.getValue(key, fallback); } catch (_) { return fallback; }
};
const gmStorageSet = async (key, value) => {
  try { await GM.setValue(key, value); } catch (_) {}
};
const gmStorageDelete = async (key) => {
  try { await GM.deleteValue(key); } catch (_) {}
};

const botError = (code, message, status = 0) => Object.assign(new Error(message || code), { code, status });

/** One GM request. Resolves with the raw response; network failures reject as `offline`. */
const gmXhr = ({ method = 'GET', url, headers = {}, data, responseType = 'text' }) => new Promise((resolve, reject) => {
  if (typeof GM_xmlhttpRequest !== 'function') {
    reject(botError('offline', 'GM_xmlhttpRequest is unavailable'));
    return;
  }
  GM_xmlhttpRequest({
    method,
    url,
    headers,
    data,
    responseType,
    anonymous: true,
    timeout: REQUEST_TIMEOUT_MS,
    onload: resolve,
    onerror: () => reject(botError('offline', 'network error')),
    ontimeout: () => reject(botError('offline', 'timed out')),
    onabort: () => reject(botError('offline', 'aborted')),
  });
});

/** Normalizes [tx, ty, px, py] (strings or numbers); null when malformed. */
const normalizeCoords = (coords) => {
  if (!Array.isArray(coords) || coords.length < 4) return null;
  const values = coords.slice(0, 4).map((value) => Math.trunc(Number(value)));
  return values.every(Number.isFinite) ? values : null;
};

export const createBotAccount = ({
  t,
  botApiBase,
  palette,
  applyOverlayVarsToFloatingElement,
  makePanelDraggable,
  registerFloatingPanel,
}) => {
  const apiBase = String(botApiBase || '').replace(/\/+$/, '');
  let tokenCache;
  let botNameCache = null;
  let activeDialog = null;
  let userCache;
  const sessionListeners = new Set();
  const emitSession = () => { for (const listener of sessionListeners) { try { listener(userCache ?? null); } catch (_) {} } };

  const getToken = async () => {
    if (tokenCache === undefined) tokenCache = String(await gmStorageGet(TOKEN_STORAGE_KEY, '') || '');
    return tokenCache;
  };
  const setSession = async (token, user) => {
    tokenCache = token || '';
    userCache = token ? (user ?? null) : null;
    if (token) {
      await gmStorageSet(TOKEN_STORAGE_KEY, token);
      await gmStorageSet(USER_STORAGE_KEY, JSON.stringify(user ?? null));
    } else {
      await gmStorageDelete(TOKEN_STORAGE_KEY);
      await gmStorageDelete(USER_STORAGE_KEY);
    }
    emitSession();
  };
  /** Calls listener(user|null) whenever someone signs in or out (or the token is refused). */
  const onSessionChange = (listener) => {
    sessionListeners.add(listener);
    return () => sessionListeners.delete(listener);
  };
  /** The signed-in user as last seen, without asking the bot; null when signed out. */
  const getCachedUser = async () => {
    if (userCache !== undefined) return userCache;
    if (!(await getToken())) { userCache = null; return null; }
    try { userCache = JSON.parse(String(await gmStorageGet(USER_STORAGE_KEY, 'null'))) ?? null; } catch (_) { userCache = null; }
    return userCache;
  };
  /** "@name (Telegram)" / "name (Discord)". */
  const describeUser = (user) => {
    if (!user) return '';
    const platform = user.discord ? 'Discord' : 'Telegram';
    const who = user.username ? (user.discord ? user.username : `@${user.username}`) : String(user.id ?? '');
    return t('bot.signedIn', { user: who, platform });
  };

  /** Calls the editor API; rejects with `{code}` the way the pixel editor's botApi does. */
  const api = async (path, { method = 'GET', json, body } = {}) => {
    const headers = {};
    const token = await getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    let data;
    if (json !== undefined) {
      headers['Content-Type'] = 'application/json';
      data = JSON.stringify(json);
    } else if (body) {
      headers['Content-Type'] = 'image/png';
      data = body;
    }
    const response = await gmXhr({ method, url: `${apiBase}/editor/v1/${path}`, headers, data });
    let payload = null;
    try { payload = JSON.parse(response.responseText || ''); } catch (_) { /* a proxy's HTML error page */ }
    const status = Number(response.status) || 0;
    if (status < 200 || status >= 300 || !payload) {
      let code = payload?.code || (status === 413 ? 'too_large' : 'offline');
      // An older bot without this route (e.g. names/, or creating templates).
      if (code === 'not_found' && payload?.error === 'no such route') code = 'outdated';
      if (code === 'unauthorized') await setSession('', null);
      throw botError(code, payload?.error || `HTTP ${status}`, status);
    }
    return payload;
  };

  const getBotName = async () => {
    if (botNameCache) return botNameCache;
    const data = await api('config');
    botNameCache = String(data?.bot || '').trim() || null;
    return botNameCache;
  };

  /** The signed-in user, checked against the bot; null when signed out. */
  const getSignedInUser = async () => {
    if (!(await getToken())) return null;
    const data = await api('me');
    const user = data?.user ?? null;
    if (JSON.stringify(user) !== JSON.stringify(userCache ?? null)) {
      userCache = user;
      await gmStorageSet(USER_STORAGE_KEY, JSON.stringify(user));
      emitSession();
    }
    return user;
  };

  const signIn = async (code) => {
    const data = await api('login', { method: 'POST', json: { code: String(code || '').trim() } });
    await setSession(data.token, data.user);
    return data.user;
  };

  const signOut = async () => {
    try { if (await getToken()) await api('logout', { method: 'POST' }); } catch (_) { /* forget it here regardless */ }
    await setSession('', null);
  };

  const lookupTemplate = async (name) => {
    const data = await api(`templates/${encodeURIComponent(String(name || '').trim())}`);
    return data?.template ?? null;
  };

  const fetchBotImage = async (botTemplate) => {
    const url = `${apiBase}/templates/${encodeURIComponent(botTemplate.id)}/image?v=${encodeURIComponent(botTemplate.updatedAt)}`;
    const response = await gmXhr({ url, responseType: 'blob' });
    const status = Number(response.status) || 0;
    if (status < 200 || status >= 300 || !(response.response instanceof Blob)) {
      throw botError('offline', `image HTTP ${status}`, status);
    }
    return response.response;
  };

  // Palette colours as packed RGB (Transparent, id 0, excluded).
  const paletteRgb = (palette ?? [])
    .filter((entry) => entry && entry.id !== 0 && Array.isArray(entry.rgb))
    .map((entry) => entry.rgb);
  const palettePacked = new Set(paletteRgb.map(([r, g, b]) => (r << 16) | (g << 8) | b));

  /** What the bot stores: palette colours only, fully opaque or fully transparent. Snapping
   * also undoes canvas fingerprint noise, which the bot would refuse as off_palette.
   * @returns {Promise<{blob: Blob, width: number, height: number, empty: boolean}>}
   */
  const toBotPng = async (sourceBlob) => {
    const bitmap = await createImageBitmap(sourceBlob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const { width, height } = bitmap;
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.imageSmoothingEnabled = false;
    context.drawImage(bitmap, 0, 0);
    bitmap.close?.();
    const imageData = context.getImageData(0, 0, width, height);
    const data = imageData.data;
    const snapped = new Map();
    let painted = 0;
    for (let i = 0; i < data.length; i += 4) {
      const packed = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
      if (data[i + 3] < 128 || packed === DEFACE_PACKED) {
        data[i] = data[i + 1] = data[i + 2] = data[i + 3] = 0;
        continue;
      }
      let rgb = palettePacked.has(packed) ? null : snapped.get(packed);
      if (!palettePacked.has(packed) && !rgb) {
        let best = paletteRgb[0];
        let bestDistance = Infinity;
        for (const candidate of paletteRgb) {
          const dr = candidate[0] - data[i];
          const dg = candidate[1] - data[i + 1];
          const db = candidate[2] - data[i + 2];
          const distance = dr * dr + dg * dg + db * db;
          if (distance < bestDistance) { bestDistance = distance; best = candidate; }
        }
        rgb = best;
        snapped.set(packed, rgb);
      }
      if (rgb) { data[i] = rgb[0]; data[i + 1] = rgb[1]; data[i + 2] = rgb[2]; }
      data[i + 3] = 255;
      painted++;
    }
    context.putImageData(imageData, 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    return { blob, width, height, empty: painted === 0 };
  };

  const coordsQuery = (coords, extra = {}) => new URLSearchParams({
    tileX: String(coords[0]), tileY: String(coords[1]), coordX: String(coords[2]), coordY: String(coords[3]), ...extra,
  });

  /** Whether `name` is free for a new template in the bot.
   * @returns {Promise<{name: string, free: boolean, existing?: string, alias?: boolean, problem?: string}>}
   */
  const checkName = async (name) => {
    const data = await api(`names/${encodeURIComponent(String(name || '').trim())}`);
    return data?.check ?? null;
  };

  /** Moves an existing bot template, keeping the bot's own image. */
  const pushPosition = async (name, rawCoords) => {
    const coords = normalizeCoords(rawCoords);
    if (!coords) throw botError('bad_position', 'bad coordinates');
    const botTemplate = await lookupTemplate(name);
    if (!botTemplate?.canEdit) throw botError(botTemplate?.composite ? 'composite' : 'forbidden', 'may not edit');
    const pngBlob = await fetchBotImage(botTemplate);
    const query = coordsQuery(coords, { base: String(botTemplate.updatedAt) });
    const data = await api(`templates/${encodeURIComponent(botTemplate.name)}?${query}`, { method: 'PUT', body: pngBlob });
    return data?.template ?? botTemplate;
  };

  /** Creates a new bot template from a local image. */
  const createTemplate = async (name, rawCoords, sourceBlob) => {
    const coords = normalizeCoords(rawCoords);
    if (!coords) throw botError('bad_position', 'bad coordinates');
    if (!sourceBlob) throw botError('bad_image', 'no local image');
    const converted = await toBotPng(sourceBlob);
    if (converted.empty) throw botError('empty', 'empty image');
    const data = await api(`templates/${encodeURIComponent(String(name || '').trim())}?${coordsQuery(coords)}`, { method: 'POST', body: converted.blob });
    return data?.template ?? null;
  };

  /** Replaces an existing bot template's image and position (one the user may edit). */
  const replaceTemplate = async (botTemplate, rawCoords, sourceBlob) => {
    const coords = normalizeCoords(rawCoords);
    if (!coords) throw botError('bad_position', 'bad coordinates');
    if (!sourceBlob) throw botError('bad_image', 'no local image');
    const converted = await toBotPng(sourceBlob);
    if (converted.empty) throw botError('empty', 'empty image');
    const query = coordsQuery(coords, { base: String(botTemplate.updatedAt) });
    const data = await api(`templates/${encodeURIComponent(botTemplate.name)}?${query}`, { method: 'PUT', body: converted.blob });
    return data?.template ?? botTemplate;
  };

  const errorText = (error) => {
    const code = typeof error?.code === 'string' ? error.code : 'internal';
    if (KNOWN_ERRORS.has(code)) return t(`bot.err.${code}`);
    return `${t('bot.err.internal')} (${code === 'internal' ? (error?.message || code) : code})`;
  };

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  /** Opens the "Update in bot" window.
   * @param {Object} options
   * @param {string} options.templateName - name to look up in the bot (editable in the window)
   * @param {number[]} options.coords - where the template should be: [tx, ty, px, py] (its top-left)
   * @param {() => Promise<Blob|null>} [options.getLocalImage] - this template's image, when it has one
   * @param {'position'|'image'} [options.mode='image'] - what is sent by default
   * @param {string} [options.note] - an extra line under the title (why the window opened)
   * @param {{id: string, label: string}[]} [options.templates] - offer a template picker (opened from Settings)
   * @param {(id: string) => {templateName: string, coords: number[], getLocalImage?: Function, mode?: string}|null} [options.resolveTemplate] - what a picked template sends
   * @param {boolean} [options.signInOnly] - only sign in: resolves with `{user}` once signed in
   * @returns {Promise<{template: Object, coords: number[], mode: string}|null>} the bot's template after a successful update
   */
  const openUpdateDialog = (options = {}) => {
    activeDialog?.close(null);
    let coords = normalizeCoords(options.coords);
    let getLocalImage = typeof options.getLocalImage === 'function' ? options.getLocalImage : null;
    let mode = options.mode === 'position' || !getLocalImage ? 'position' : 'image';
    const pickable = Array.isArray(options.templates) && typeof options.resolveTemplate === 'function';

    return new Promise((resolve) => {
      const panel = el('section', 'bm-text-template-window');
      panel.id = 'bm-bot-update-window';
      panel.style.width = '380px';
      panel.style.minWidth = '320px';
      panel.style.right = '20px';
      panel.style.bottom = '20px';

      const head = el('div', 'bm-text-template-window-head');
      head.title = t('dialog.common.dragToMove');
      const closeBtn = el('button', 'bm-text-template-window-close', '✖');
      closeBtn.type = 'button';
      closeBtn.title = t('dialog.common.close');
      head.append(el('span', 'bm-text-template-window-title', t(options.signInOnly ? 'bot.signIn.title' : 'bot.update.title')), closeBtn);
      panel.appendChild(head);

      const body = el('div', 'bm-text-template-window-body');
      panel.appendChild(body);
      if (options.note) body.appendChild(el('div', 'bm-text-template-window-meta', options.note));

      // Signed out.
      const outBox = el('div', 'bm-text-template-window-control');
      outBox.appendChild(el('div', 'bm-text-template-window-meta', t('bot.signIn.why')));
      const linkRow = el('div', 'bm-text-template-window-actions');
      const telegramBtn = el('button', '', t('bot.signIn.telegram'));
      telegramBtn.type = 'button';
      linkRow.appendChild(telegramBtn);
      outBox.appendChild(linkRow);
      outBox.appendChild(el('div', 'bm-text-template-window-meta', t('bot.signIn.discord')));
      outBox.appendChild(el('label', 'bm-text-template-window-label', t('bot.signIn.code')));
      const codeInput = el('input', 'bm-text-template-window-number');
      codeInput.type = 'text';
      codeInput.placeholder = 'XXXX-XXXX';
      codeInput.autocomplete = 'one-time-code';
      codeInput.spellcheck = false;
      outBox.appendChild(codeInput);
      body.appendChild(outBox);

      // Signed in.
      const inBox = el('div', 'bm-text-template-window-control');
      const userRow = el('div', 'bm-text-template-window-actions');
      userRow.style.alignItems = 'center';
      const userLabel = el('span', 'bm-text-template-window-meta');
      userLabel.style.flex = '1';
      const signOutBtn = el('button', '', t('bot.signOut'));
      signOutBtn.type = 'button';
      userRow.append(userLabel, signOutBtn);
      inBox.appendChild(userRow);
      let picker = null;
      if (pickable) {
        inBox.appendChild(el('label', 'bm-text-template-window-label', t('bot.update.pick')));
        picker = el('select', 'bm-text-template-window-select');
        const placeholder = el('option', '', options.templates.length ? t('bot.update.pickPlaceholder') : t('bot.update.pickNone'));
        placeholder.value = '';
        picker.appendChild(placeholder);
        for (const entry of options.templates) {
          const option = el('option', '', entry.label);
          option.value = entry.id;
          picker.appendChild(option);
        }
        inBox.appendChild(picker);
      }
      inBox.appendChild(el('label', 'bm-text-template-window-label', t('bot.update.template')));
      const nameInput = el('input', 'bm-text-template-window-number');
      nameInput.type = 'text';
      nameInput.autocomplete = 'off';
      nameInput.spellcheck = false;
      nameInput.value = String(options.templateName || '').trim();
      inBox.appendChild(nameInput);
      const botInfo = el('div', 'bm-text-template-window-meta');
      botInfo.style.whiteSpace = 'pre-line';
      inBox.appendChild(botInfo);

      const modeBox = el('div', 'bm-text-template-window-control');
      const makeModeOption = (value, label, disabled) => {
        const wrap = el('label', 'bm-text-template-window-meta');
        wrap.style.display = 'flex';
        wrap.style.gap = '6px';
        wrap.style.alignItems = 'center';
        const radio = el('input');
        radio.type = 'radio';
        radio.name = 'bm-bot-update-mode';
        radio.value = value;
        radio.checked = mode === value;
        radio.disabled = disabled;
        radio.addEventListener('change', () => { if (radio.checked) { mode = value; render(); } });
        wrap.append(radio, document.createTextNode(label));
        return wrap;
      };
      modeBox.append(
        makeModeOption('position', t('bot.update.modePosition'), false),
        makeModeOption('image', t('bot.update.modeImage'), !getLocalImage),
      );
      inBox.appendChild(modeBox);
      const targetInfo = el('div', 'bm-text-template-window-meta');
      inBox.appendChild(targetInfo);
      body.appendChild(inBox);

      const statusLine = el('div', 'bm-text-template-window-meta');
      const errorLine = el('div', 'bm-text-template-window-error');
      body.append(statusLine, errorLine);

      const actions = el('div', 'bm-text-template-window-actions');
      const cancelBtn = el('button', '', t('dialog.common.cancel'));
      cancelBtn.type = 'button';
      const primaryBtn = el('button', '', '');
      primaryBtn.type = 'button';
      actions.append(cancelBtn, primaryBtn);
      body.appendChild(actions);

      let auth = 'checking'; // 'checking' | 'out' | 'in'
      let user = null;
      let botTemplate = null;
      let looking = false;
      let busy = false;
      let done = null;
      let lookupSeq = 0;
      let lookupTimer = null;
      let closed = false;
      let detachDrag = null;

      const render = () => {
        outBox.style.display = auth === 'out' ? '' : 'none';
        inBox.style.display = auth === 'in' ? '' : 'none';
        codeInput.disabled = busy;
        if (picker) picker.disabled = busy || !!done;
        nameInput.disabled = busy || !!done;
        signOutBtn.disabled = busy;
        const platform = user?.discord ? 'Discord' : 'Telegram';
        const who = user?.username ? (user.discord ? user.username : `@${user.username}`) : String(user?.id ?? '');
        userLabel.textContent = t('bot.signedIn', { user: who, platform });
        modeBox.querySelectorAll('input').forEach((radio) => {
          radio.checked = radio.value === mode;
          radio.disabled = busy || !!done || (radio.value === 'image' && !getLocalImage);
        });
        if (botTemplate) {
          botInfo.textContent = t('bot.update.now', {
            name: botTemplate.name,
            size: `${botTemplate.width}×${botTemplate.height}`,
            coords: `${botTemplate.tileX}, ${botTemplate.tileY}, ${botTemplate.coordX}, ${botTemplate.coordY}`,
          });
        } else {
          botInfo.textContent = looking ? t('bot.update.looking') : '';
        }
        targetInfo.textContent = coords ? t('bot.update.target', { coords: coords.join(', ') }) : '';
        if (done) {
          statusLine.textContent = t('bot.update.done');
        } else if (auth === 'checking') {
          statusLine.textContent = t('bot.checking');
        } else if (botTemplate && !botTemplate.canEdit) {
          statusLine.textContent = '';
          errorLine.textContent = t(botTemplate.composite ? 'bot.err.composite' : 'bot.err.forbidden');
        } else {
          statusLine.textContent = '';
        }
        cancelBtn.textContent = done ? t('dialog.common.close') : t('dialog.common.cancel');
        cancelBtn.disabled = busy;
        if (auth === 'out') {
          primaryBtn.style.display = '';
          primaryBtn.textContent = t('bot.signIn.submit');
          primaryBtn.disabled = busy || !codeInput.value.trim();
        } else if (auth === 'in' && !done) {
          primaryBtn.style.display = '';
          primaryBtn.textContent = busy ? t('bot.update.sending') : t('bot.update.send');
          primaryBtn.disabled = busy || !coords || !botTemplate || !botTemplate.canEdit;
        } else {
          primaryBtn.style.display = 'none';
        }
      };

      const showError = (error) => { errorLine.textContent = error ? errorText(error) : ''; };

      const lookup = async () => {
        const seq = ++lookupSeq;
        const wanted = nameInput.value.trim();
        botTemplate = null;
        showError(null);
        looking = !!wanted;
        render();
        if (!wanted) return;
        try {
          const found = await lookupTemplate(wanted);
          if (seq !== lookupSeq || closed) return;
          botTemplate = found;
        } catch (error) {
          if (seq !== lookupSeq || closed) return;
          if (error?.code === 'unauthorized') { auth = 'out'; user = null; }
          showError(error);
        }
        looking = false;
        render();
      };
      const scheduleLookup = (delay = 400) => {
        clearTimeout(lookupTimer);
        lookupSeq++;
        botTemplate = null;
        looking = !!nameInput.value.trim();
        render();
        lookupTimer = setTimeout(() => { void lookup(); }, delay);
      };

      const close = (result = null) => {
        if (closed) return;
        closed = true;
        clearTimeout(lookupTimer);
        detachDrag?.();
        detachDrag = null;
        window.removeEventListener('keydown', handleKeyDown, true);
        document.removeEventListener('bm-layout-theme-changed', applyTheme);
        panel.remove();
        if (activeDialog?.panel === panel) activeDialog = null;
        resolve(result);
      };

      const submitSignIn = async () => {
        if (busy || !codeInput.value.trim()) return;
        busy = true;
        showError(null);
        render();
        try {
          user = await signIn(codeInput.value);
          codeInput.value = '';
          if (options.signInOnly) { busy = false; close({ user }); return; }
          auth = 'in';
          busy = false;
          scheduleLookup(0);
          return;
        } catch (error) {
          showError(error);
        }
        busy = false;
        render();
      };

      const submitUpdate = async () => {
        if (busy || !botTemplate?.canEdit || !coords) return;
        busy = true;
        showError(null);
        render();
        try {
          let pngBlob;
          if (mode === 'image') {
            const source = await getLocalImage();
            if (!source) throw botError('bad_image', 'no local image');
            const converted = await toBotPng(source);
            if (converted.empty) throw botError('empty', 'empty image');
            pngBlob = converted.blob;
          } else {
            pngBlob = await fetchBotImage(botTemplate);
          }
          const query = new URLSearchParams({
            tileX: String(coords[0]),
            tileY: String(coords[1]),
            coordX: String(coords[2]),
            coordY: String(coords[3]),
            base: String(botTemplate.updatedAt),
          });
          const data = await api(`templates/${encodeURIComponent(botTemplate.name)}?${query}`, { method: 'PUT', body: pngBlob });
          botTemplate = data?.template ?? botTemplate;
          done = { template: botTemplate, coords, mode };
        } catch (error) {
          showError(error);
          if (error?.code === 'unauthorized') { auth = 'out'; user = null; }
          // Show what is there now; sending again is then a decision about that.
          if (error?.code === 'conflict') {
            busy = false;
            await lookup();
            return;
          }
        }
        busy = false;
        render();
      };

      const handleKeyDown = (event) => {
        if (!panel.contains(document.activeElement) && document.activeElement !== document.body) return;
        if (event.key === 'Escape' && !busy) {
          event.preventDefault();
          close(done);
        } else if (event.key === 'Enter' && (event.target === codeInput || event.target === nameInput)) {
          event.preventDefault();
          if (event.target === codeInput) void submitSignIn();
          else scheduleLookup(0);
        }
      };
      const applyTheme = () => applyOverlayVarsToFloatingElement?.(panel);

      closeBtn.addEventListener('click', (event) => { event.preventDefault(); if (!busy) close(done); });
      cancelBtn.addEventListener('click', () => { if (!busy) close(done); });
      primaryBtn.addEventListener('click', () => { void (auth === 'out' ? submitSignIn() : submitUpdate()); });
      codeInput.addEventListener('input', render);
      picker?.addEventListener('change', () => {
        const picked = picker.value ? options.resolveTemplate(picker.value) : null;
        coords = normalizeCoords(picked?.coords);
        getLocalImage = typeof picked?.getLocalImage === 'function' ? picked.getLocalImage : null;
        mode = picked?.mode === 'position' || !getLocalImage ? 'position' : 'image';
        nameInput.value = String(picked?.templateName || '').trim();
        done = null;
        scheduleLookup(0);
      });
      nameInput.addEventListener('input', () => scheduleLookup());
      signOutBtn.addEventListener('click', async () => {
        busy = true;
        render();
        await signOut();
        busy = false;
        auth = 'out';
        user = null;
        botTemplate = null;
        showError(null);
        render();
      });
      telegramBtn.addEventListener('click', async () => {
        let botName = null;
        try { botName = await getBotName(); } catch (error) { showError(error); }
        if (botName) window.open(`https://t.me/${encodeURIComponent(botName)}?start=editor`, '_blank', 'noopener,noreferrer');
        codeInput.focus();
      });

      if (makePanelDraggable) detachDrag = makePanelDraggable(head, panel);
      document.body.appendChild(panel);
      registerFloatingPanel?.(panel);
      applyTheme();
      document.addEventListener('bm-layout-theme-changed', applyTheme);
      window.addEventListener('keydown', handleKeyDown, true);
      activeDialog = { panel, close };
      render();

      (async () => {
        try {
          user = await getSignedInUser();
          auth = user ? 'in' : 'out';
        } catch (error) {
          auth = 'out';
          if (error?.code !== 'unauthorized') showError(error);
        }
        if (closed) return;
        if (auth === 'in' && options.signInOnly) { close({ user }); return; }
        render();
        if (auth === 'in') scheduleLookup(0);
        else codeInput.focus();
      })();
    });
  };

  const makeButton = (text, className = '') => {
    const button = el('button', className, text);
    button.type = 'button';
    return button;
  };

  /** "Signed in: @x (Telegram) [Sign out]", or a "Sign in" button; follows sign-in/out.
   * @param {{compact?: boolean}} [options]
   * @returns {{element: HTMLElement, destroy: () => void}}
   */
  const createAccountLine = ({ compact = false } = {}) => {
    const line = el('div', 'bm-bot-account-line');
    const label = el('span', 'bm-bot-account-user');
    const signInBtn = makeButton(t('bot.signIn.short'));
    const signOutBtn = makeButton(t('bot.signOut'));
    line.append(label, signInBtn, signOutBtn);
    const render = (user) => {
      label.textContent = user ? describeUser(user) : (compact ? '' : t('bot.signedOut'));
      label.title = label.textContent;
      label.style.display = label.textContent ? '' : 'none';
      signInBtn.style.display = user ? 'none' : '';
      signOutBtn.style.display = user ? '' : 'none';
    };
    signInBtn.addEventListener('click', () => { void openUpdateDialog({ signInOnly: true }); });
    signOutBtn.addEventListener('click', async () => {
      signOutBtn.disabled = true;
      await signOut();
      signOutBtn.disabled = false;
    });
    const off = onSessionChange(render);
    void getCachedUser().then(render);
    return { element: line, destroy: off };
  };

  /** The positioning panel's bot section. `getTarget()` describes the template being moved:
   * `{remote: true, name, coords}` for one synced from the bot, or
   * `{remote: false, suggestedName, coords, getLocalImage}` for a local one.
   * `onDone({kind: 'moved'|'created', template, coords})` runs after the bot accepted it.
   * @returns {{element: HTMLElement, refresh: () => void}}
   */
  const createPositionSection = ({ getTarget, onDone }) => {
    const section = el('div', 'bm-bot-position-section');
    const account = createAccountLine({ compact: true });
    const nameInput = el('input', 'bm-bot-position-name');
    nameInput.type = 'text';
    nameInput.autocomplete = 'off';
    nameInput.spellcheck = false;
    nameInput.placeholder = t('bot.position.namePlaceholder');
    nameInput.title = t('bot.position.nameTitle');
    const nameStatus = el('div', 'bm-bot-position-status');
    const sendBtn = makeButton('');
    sendBtn.dataset.role = 'position-bot-btn';
    const message = el('div', 'bm-bot-position-status');
    section.append(account.element, nameInput, nameStatus, sendBtn, message);

    let user = null;
    let target = null;
    let targetKey = null;
    let busy = false;
    let check = null; // last name check for nameInput.value
    let existing = null; // the bot's template under a taken name, when the user may edit it
    let checking = false;
    let checkSeq = 0;
    let checkTimer = null;

    const setMessage = (text, isError = false) => {
      message.textContent = text || '';
      message.classList.toggle('bm-bot-position-error', !!isError);
    };
    const render = () => {
      const remote = !!target?.remote;
      section.style.display = target ? '' : 'none';
      nameInput.style.display = user && target && !remote ? '' : 'none';
      nameStatus.style.display = nameInput.style.display;
      sendBtn.style.display = user && target ? '' : 'none';
      nameInput.disabled = busy;
      nameStatus.classList.remove('bm-bot-position-error', 'bm-bot-position-ok');
      if (!remote && user) {
        if (checking) {
          nameStatus.textContent = t('bot.position.checking');
        } else if (!check) {
          nameStatus.textContent = '';
        } else if (check.problem) {
          nameStatus.textContent = t('bot.err.bad_name');
          nameStatus.classList.add('bm-bot-position-error');
        } else if (existing) {
          nameStatus.textContent = t('bot.position.nameYours', { name: existing.name });
          nameStatus.classList.add('bm-bot-position-ok');
        } else if (check.alias) {
          nameStatus.textContent = t('bot.position.aliasTaken', { name: check.name, existing: check.existing });
          nameStatus.classList.add('bm-bot-position-error');
        } else if (!check.free) {
          nameStatus.textContent = t('bot.position.nameTaken', { name: check.existing });
          nameStatus.classList.add('bm-bot-position-error');
        } else {
          nameStatus.textContent = t('bot.position.nameFree', { name: check.name });
          nameStatus.classList.add('bm-bot-position-ok');
        }
      }
      const replacing = !remote && !!existing;
      sendBtn.textContent = busy
        ? t('bot.update.sending')
        : replacing
          ? t('bot.position.updateExisting', { name: existing.name })
          : t(remote ? 'bot.position.update' : 'bot.position.create');
      sendBtn.title = t(remote ? 'bot.position.updateTitle' : replacing ? 'bot.position.updateExistingTitle' : 'bot.position.createTitle');
      sendBtn.disabled = busy || !target?.coords || (!remote && !((check?.free || existing) && !checking));
    };
    const runCheck = async () => {
      const seq = ++checkSeq;
      const wanted = nameInput.value.trim();
      check = null;
      existing = null;
      checking = !!wanted;
      render();
      if (!wanted) return;
      try {
        const result = await checkName(wanted);
        if (seq !== checkSeq) return;
        // A taken name may be the user's own template (e.g. created from here before it synced):
        // then the choice is to update it, not a conflict.
        if (result && !result.free && !result.problem && result.existing) {
          const found = await lookupTemplate(result.existing).catch(() => null);
          if (seq !== checkSeq) return;
          if (found?.canEdit && !found.composite) existing = found;
        }
        check = result;
      } catch (error) {
        if (seq !== checkSeq) return;
        checking = false;
        setMessage(errorText(error), true);
      }
      checking = false;
      render();
    };
    const scheduleCheck = (delay = 350) => {
      clearTimeout(checkTimer);
      checkSeq++;
      check = null;
      existing = null;
      checking = !!nameInput.value.trim() && !!user;
      render();
      if (user) checkTimer = setTimeout(() => { void runCheck(); }, delay);
    };
    const refresh = () => {
      target = getTarget?.() ?? null;
      const key = target ? `${target.remote ? 'r' : 'l'}:${target.key ?? ''}` : null;
      if (key !== targetKey) {
        targetKey = key;
        busy = false;
        setMessage('');
        if (target && !target.remote) {
          nameInput.value = String(target.suggestedName || '').trim();
          scheduleCheck(0);
          return;
        }
      }
      render();
    };
    sendBtn.addEventListener('click', async () => {
      target = getTarget?.() ?? target;
      if (busy || !target?.coords) return;
      busy = true;
      setMessage('');
      render();
      try {
        if (target.remote) {
          const template = await pushPosition(target.name, target.coords);
          busy = false;
          setMessage(t('bot.position.moved', { name: template?.name ?? target.name }));
          await onDone?.({ kind: 'moved', template, coords: normalizeCoords(target.coords) });
        } else if (existing) {
          const template = await replaceTemplate(existing, target.coords, await target.getLocalImage?.());
          existing = template;
          busy = false;
          setMessage(t('bot.position.updatedExisting', { name: template?.name ?? '' }));
          await onDone?.({ kind: 'replaced', template, coords: normalizeCoords(target.coords) });
        } else {
          const template = await createTemplate(nameInput.value, target.coords, await target.getLocalImage?.());
          busy = false;
          setMessage(t('bot.position.created', { name: template?.name ?? '' }));
          await onDone?.({ kind: 'created', template, coords: normalizeCoords(target.coords) });
        }
      } catch (error) {
        busy = false;
        setMessage(errorText(error), true);
        if (error?.code === 'name_taken' || error?.code === 'conflict') void runCheck();
      }
      render();
    });
    nameInput.addEventListener('input', () => { setMessage(''); scheduleCheck(); });
    onSessionChange((next) => {
      user = next;
      if (user && target && !target.remote) scheduleCheck(0);
      render();
    });
    void getCachedUser().then((cached) => { user = cached; refresh(); });
    render();
    return { element: section, refresh };
  };

  return {
    openUpdateDialog, getSignedInUser, getCachedUser, signOut, onSessionChange,
    checkName, pushPosition, createTemplate, createAccountLine, createPositionSection,
    api, errorText,
  };
};
