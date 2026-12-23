/** @file "My streams": create your own template streams and fill them, without leaving wplace.
 *
 * Streams live in the template bot, which alone decides who may change what; the
 * RusMarble server copies them every ten seconds.
 */

import { uiIcon } from './uiIcons.js';

const SUGGESTIONS_MAX = 40;
/** Moves and marks made in a row are saved together, this long after the last one. */
const ARRANGE_SAVE_MS = 700;

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const makeButton = (text, className = '') => {
  const button = el('button', className, text);
  button.type = 'button';
  return button;
};
const makeInput = (placeholder) => {
  const input = el('input', 'bm-text-template-window-number');
  input.type = 'text';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.placeholder = placeholder;
  return input;
};

/**
 * @param {object} deps
 * @param {(key: string, values?: object) => string} deps.t
 * @param {object} deps.botAccount - Sign-in and `api` (botAccount.js)
 * @param {() => string[]} deps.getSubscribed - Streams shown on this user's map
 * @param {(streams: string[]) => Promise<void>} deps.setSubscribed
 * @param {() => Promise<string[]>} deps.fetchTemplateNames - Every template on the server
 * @param {() => void} deps.onStreamChanged - A stream shown on the map changed its templates
 */
export const createStreamsUi = ({
  t,
  botAccount,
  getSubscribed,
  setSubscribed,
  fetchTemplateNames,
  onStreamChanged,
  applyOverlayVarsToFloatingElement,
  makePanelDraggable,
  registerFloatingPanel,
}) => {
  let closeActive = null;

  const openStreams = () => {
    closeActive?.();

    const panel = el('section', 'bm-text-template-window');
    panel.id = 'rm-streams-window';
    Object.assign(panel.style, { width: '380px', minWidth: '320px', maxHeight: 'min(560px, 85vh)', right: '20px', bottom: '20px' });
    const head = el('div', 'bm-text-template-window-head');
    head.title = t('dialog.common.dragToMove');
    const closeBtn = makeButton('✖', 'bm-text-template-window-close');
    closeBtn.title = t('dialog.common.close');
    head.append(el('span', 'bm-text-template-window-title', t('streams.title')), closeBtn);

    const body = el('div', 'bm-text-template-window-body');
    const account = botAccount.createAccountLine();
    const intro = el('div', 'bm-text-template-window-meta', t('streams.intro'));
    const list = el('div', 'rm-streams-list');
    const createRow = el('div', 'rm-streams-row');
    const nameInput = makeInput(t('streams.newPlaceholder'));
    nameInput.maxLength = 32;
    const createBtn = makeButton(t('streams.create'));
    createRow.append(nameInput, createBtn);
    const status = el('div', 'bm-text-template-window-meta');
    status.setAttribute('role', 'status');
    const errorLine = el('div', 'bm-text-template-window-error');
    errorLine.setAttribute('role', 'alert');
    body.append(intro, account.element, list, createRow, status, errorLine);
    panel.append(head, body);

    let closed = false;
    let data = null; // {streams: [{name, reserved, templates}], limit}
    let user = null;
    let busy = false;
    let loadSeq = 0;
    let templateNames = null;
    const expanded = new Set();
    let focused = null; // [stream, template, action]: disabling a button while saving drops its focus

    const isShown = (name) => {
      const subscribed = getSubscribed();
      return subscribed.includes('all') || subscribed.includes(name.toLowerCase());
    };
    const showError = (error) => { errorLine.textContent = error ? botAccount.errorText(error) : ''; };

    /** Runs one change; every one answers with the whole new overview. */
    const change = async (work, doneText = '') => {
      if (busy) return false;
      const waiting = takeArranged(); // the answer to `work` would undo it otherwise
      busy = true;
      showError(null);
      status.textContent = t('streams.saving');
      syncBusy();
      try {
        const saved = await saveArranged(waiting);
        const next = await work() ?? saved;
        if (next?.streams) data = readOverview(next);
        status.textContent = doneText;
        return true;
      } catch (error) {
        status.textContent = '';
        showError(error);
        // An order that was not saved must not stay on screen.
        if (waiting.length) botAccount.api('streams').then((next) => { if (!closed && !busy) { data = readOverview(next); render(); } }, () => {});
        return false;
      } finally {
        busy = false;
        if (!closed) render();
      }
    };
    /** A bot older than the marks does not send them; without the lists the window would stay empty. */
    const readOverview = (next) => ({
      ...next,
      streams: next.streams.map((stream) => ({
        ...stream,
        templates: stream.templates ?? [],
        pinned: stream.pinned ?? [],
        highlighted: stream.highlighted ?? [],
      })),
    });
    const streamPath = (name, rest = '') => `streams/${encodeURIComponent(name)}${rest}`;

    // Order and marks: shown at once, saved a moment later.
    const arranged = new Set();
    let arrangeTimer = null;
    const takeArranged = () => {
      clearTimeout(arrangeTimer);
      const waiting = (data?.streams ?? []).filter((stream) => arranged.has(stream.name));
      arranged.clear();
      return waiting;
    };
    const saveArranged = async (streams) => {
      let answer = null;
      for (const stream of streams) {
        answer = await botAccount.api(streamPath(stream.name, '/order'), {
          method: 'PUT',
          json: {
            'templates': stream.templates.map((name) => ({
              'name': name,
              'to_top': stream.pinned.includes(name),
              'highlighted': stream.highlighted.includes(name),
            })),
          },
        });
        if (isShown(stream.name)) onStreamChanged();
      }
      return answer;
    };
    /** @param {string[]} templates - The new order; pinned ones always come first */
    const arrange = (stream, templates) => {
      const isPinned = (name) => stream.pinned.includes(name);
      stream.templates = [...templates.filter(isPinned), ...templates.filter((name) => !isPinned(name))];
      arranged.add(stream.name);
      showError(null);
      status.textContent = t('streams.saving');
      render();
      clearTimeout(arrangeTimer);
      // Any change saves what is waiting first; this one has nothing else to do.
      arrangeTimer = setTimeout(() => { void change(async () => null, t('streams.arranged')); }, ARRANGE_SAVE_MS);
    };
    const toggleMark = (stream, mark, name) => {
      const marked = stream[mark].includes(name);
      stream[mark] = marked ? stream[mark].filter((other) => other !== name) : [...stream[mark], name];
      arrange(stream, stream.templates);
    };
    const moveBy = (stream, name, step) => {
      const from = stream.templates.indexOf(name);
      const other = stream.templates[from + step];
      if (other === undefined || stream.pinned.includes(other) !== stream.pinned.includes(name)) return;
      const next = [...stream.templates];
      [next[from], next[from + step]] = [other, name];
      arrange(stream, next);
    };

    /** Drags a row by its handle, among the rows with the same pin. The neighbours move around the
     * row, never the row itself: taking it out of the page would end the drag. */
    const startDrag = (event, stream, item) => {
      if (event.button !== 0 || busy) return;
      event.preventDefault();
      const handle = event.currentTarget;
      const rows = item.parentElement;
      const before = stream.templates.join('\n');
      let y = event.clientY;
      let frame = 0;
      clearTimeout(arrangeTimer); // no save, and so no new list, while a row is held
      handle.focus();
      handle.setPointerCapture(event.pointerId);
      item.classList.add('rm-stream-dragged');
      const step = () => {
        const box = rows.getBoundingClientRect();
        if (y < box.top + 14) rows.scrollTop -= 5;
        else if (y > box.bottom - 14) rows.scrollTop += 5;
        const same = (row) => row && row.dataset.pinned === item.dataset.pinned;
        for (let row = item.previousElementSibling; same(row); row = item.previousElementSibling) {
          const rect = row.getBoundingClientRect();
          if (y >= rect.top + rect.height / 2) break;
          item.after(row);
        }
        for (let row = item.nextElementSibling; same(row); row = item.nextElementSibling) {
          const rect = row.getBoundingClientRect();
          if (y <= rect.top + rect.height / 2) break;
          item.before(row);
        }
        frame = requestAnimationFrame(step);
      };
      const onMove = (moved) => { y = moved.clientY; };
      const end = () => {
        cancelAnimationFrame(frame);
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('lostpointercapture', end);
        item.classList.remove('rm-stream-dragged');
        if (closed || !data?.streams.includes(stream)) return;
        const next = [...rows.children].map((row) => row.dataset.template);
        if (next.join('\n') !== before || arranged.size) arrange(stream, next);
      };
      handle.addEventListener('pointermove', onMove);
      handle.addEventListener('lostpointercapture', end);
      frame = requestAnimationFrame(step);
    };

    const setShown = async (name, shown) => {
      const key = name.toLowerCase();
      const others = getSubscribed().filter((entry) => entry !== key);
      await setSubscribed(shown ? [...others, key] : others);
    };

    const addTemplate = async (stream, template) => {
      const name = template.trim();
      if (!name) return;
      const done = await change(
        () => botAccount.api(streamPath(stream.name, `/templates/${encodeURIComponent(name)}`), { method: 'POST' }),
        t('streams.added', { name }),
      );
      if (done && isShown(stream.name)) onStreamChanged();
      if (done) focusAdd(stream.name);
    };
    const focusAdd = (name) => {
      [...list.querySelectorAll('[data-stream-add]')].find((input) => input.dataset.streamAdd === name)?.focus();
    };

    /** The add box with suggestions from every template on the server. */
    const buildAdd = (stream) => {
      const row = el('div', 'rm-streams-row');
      const wrap = el('div', 'bm-remote-autocomplete-wrap');
      const input = makeInput(t('streams.addPlaceholder'));
      input.dataset.streamAdd = stream.name;
      const dropdown = el('ul', 'bm-remote-autocomplete-list');
      wrap.append(input, dropdown);
      const addBtn = makeButton(t('streams.add'));
      row.append(wrap, addBtn);
      let active = -1;
      const options = () => [...dropdown.children];
      const hide = () => {
        dropdown.replaceChildren();
        dropdown.classList.remove('bm-remote-autocomplete-list--open');
        active = -1;
      };
      const suggest = () => {
        const query = input.value.trim().toLowerCase();
        const has = new Set(stream.templates);
        const matches = query
          ? (templateNames ?? []).filter((name) => !has.has(name) && name.toLowerCase().includes(query)).slice(0, SUGGESTIONS_MAX)
          : [];
        hide();
        if (!matches.length) return;
        dropdown.append(...matches.map((name) => {
          const item = el('li', 'bm-remote-autocomplete-item', name);
          item.addEventListener('pointerdown', (event) => {
            event.preventDefault(); // before the blur closes the list
            hide();
            void addTemplate(stream, name);
          });
          return item;
        }));
        dropdown.classList.add('bm-remote-autocomplete-list--open');
      };
      const move = (step) => {
        const items = options();
        if (!items.length) return;
        active = (active + step + items.length) % items.length;
        items.forEach((item, index) => item.classList.toggle('bm-remote-autocomplete-item--active', index === active));
        items[active].scrollIntoView({ block: 'nearest' });
      };
      input.addEventListener('input', suggest);
      input.addEventListener('focus', async () => {
        if (templateNames) return;
        try { templateNames = [...new Set(await fetchTemplateNames())]; } catch (_) { return; }
        if (document.activeElement === input) suggest();
      });
      input.addEventListener('blur', () => setTimeout(hide, 120));
      input.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          move(event.key === 'ArrowDown' ? 1 : -1);
        } else if (event.key === 'Enter') {
          event.preventDefault();
          const picked = options()[active]?.textContent ?? input.value;
          hide();
          void addTemplate(stream, picked);
        } else if (event.key === 'Escape' && options().length) {
          event.stopPropagation(); // closes the list, not the window
          hide();
        }
      });
      addBtn.addEventListener('click', () => { void addTemplate(stream, input.value); });
      return row;
    };

    const buildStream = (stream) => {
      const card = el('details', 'rm-stream');
      card.open = expanded.has(stream.name);
      card.addEventListener('toggle', () => { expanded[card.open ? 'add' : 'delete'](stream.name); });
      const summary = el('summary');
      summary.append(el('b', '', stream.name), el('span', 'bm-text-template-window-meta', t('streams.count', { count: stream.templates.length })));
      card.appendChild(summary);

      const shownLabel = el('label', 'rm-streams-row');
      const shown = el('input');
      shown.type = 'checkbox';
      shown.checked = isShown(stream.name);
      shown.disabled = getSubscribed().includes('all');
      shownLabel.append(shown, el('span', '', t('streams.show')));
      shown.addEventListener('change', async () => {
        const wanted = shown.checked;
        await change(() => setShown(stream.name, wanted));
      });
      card.appendChild(shownLabel);

      const templates = el('ul', 'rm-stream-templates');
      for (const name of stream.templates) {
        const item = el('li');
        const pinned = stream.pinned.includes(name);
        const highlighted = stream.highlighted.includes(name);
        item.dataset.template = name;
        item.dataset.pinned = String(pinned);
        item.classList.toggle('rm-stream-highlighted', highlighted);
        const iconButton = (action, icon, title) => {
          const button = makeButton('');
          button.innerHTML = uiIcon(icon);
          button.title = title;
          button.setAttribute('aria-label', title);
          button.dataset.action = action;
          return button;
        };
        const handle = iconButton('move', 'grip', t('streams.move', { name }));
        handle.addEventListener('pointerdown', (event) => startDrag(event, stream, item));
        handle.addEventListener('keydown', (event) => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
          event.preventDefault();
          moveBy(stream, name, event.key === 'ArrowUp' ? -1 : 1);
        });
        const pinBtn = iconButton('pin', 'toTop', t('streams.pin', { name }));
        pinBtn.setAttribute('aria-pressed', String(pinned));
        pinBtn.addEventListener('click', () => toggleMark(stream, 'pinned', name));
        const starBtn = iconButton('star', 'star', t('streams.highlight', { name }));
        starBtn.setAttribute('aria-pressed', String(highlighted));
        starBtn.addEventListener('click', () => toggleMark(stream, 'highlighted', name));
        const label = el('span', '', name);
        label.title = name;
        const removeBtn = makeButton('✖');
        removeBtn.dataset.action = 'remove';
        removeBtn.title = t('streams.remove', { name });
        removeBtn.setAttribute('aria-label', removeBtn.title);
        removeBtn.addEventListener('click', async () => {
          const done = await change(
            () => botAccount.api(streamPath(stream.name, `/templates/${encodeURIComponent(name)}`), { method: 'DELETE' }),
            t('streams.removed', { name }),
          );
          if (done && isShown(stream.name)) onStreamChanged();
        });
        item.append(handle, label, pinBtn, starBtn, removeBtn);
        templates.appendChild(item);
      }
      templates.dataset.stream = stream.name;
      card.append(stream.templates.length ? templates : el('div', 'bm-text-template-window-meta', t('streams.empty')), buildAdd(stream));

      const tools = el('div', 'rm-streams-row rm-streams-tools');
      if (!stream.reserved) {
        const deleteBtn = makeButton(t('streams.delete'));
        let armed = null;
        deleteBtn.addEventListener('click', async () => {
          if (!armed) { // the first click only asks
            deleteBtn.textContent = t('streams.deleteConfirm');
            armed = setTimeout(() => { armed = null; deleteBtn.textContent = t('streams.delete'); }, 4000);
            return;
          }
          clearTimeout(armed);
          const done = await change(
            () => botAccount.api(streamPath(stream.name), { method: 'DELETE' }),
            t('streams.deleted', { name: stream.name }),
          );
          if (done && !getSubscribed().includes('all') && isShown(stream.name)) await setShown(stream.name, false);
        });
        tools.appendChild(deleteBtn);
      }
      if (tools.children.length) card.appendChild(tools);
      return card;
    };

    const syncBusy = () => {
      body.setAttribute('aria-busy', String(busy));
      const own = data?.streams.filter((stream) => !stream.reserved).length ?? 0;
      nameInput.disabled = busy || !data || own >= data.limit;
      createBtn.disabled = nameInput.disabled || !nameInput.value.trim();
      list.querySelectorAll('button, input').forEach((node) => { if (busy) node.disabled = true; });
    };
    const render = () => {
      // The rows are built anew: keep the place in each list, and the focus for keyboard users.
      const bodyTop = body.scrollTop;
      const tops = new Map([...list.querySelectorAll('.rm-stream-templates')].map((rows) => [rows.dataset.stream, rows.scrollTop]));
      if (list.contains(document.activeElement)) {
        const { action } = document.activeElement.dataset;
        const row = document.activeElement.closest('li');
        focused = action && row ? [row.parentElement.dataset.stream, row.dataset.template, action] : null;
      } else if (document.activeElement !== document.body) focused = null;
      list.replaceChildren(...(data?.streams ?? []).map(buildStream));
      for (const rows of list.querySelectorAll('.rm-stream-templates')) {
        rows.scrollTop = tops.get(rows.dataset.stream) ?? 0;
        if (focused?.[0] !== rows.dataset.stream) continue;
        const row = [...rows.children].find((item) => item.dataset.template === focused[1]);
        const button = row?.querySelector(`[data-action="${focused[2]}"]`);
        button?.focus({ preventScroll: true });
        // Follow a row moved out of sight, inside this list only.
        if (button && row.offsetTop < rows.scrollTop) rows.scrollTop = row.offsetTop;
        else if (button) rows.scrollTop = Math.max(rows.scrollTop, row.offsetTop + row.offsetHeight - rows.clientHeight);
      }
      body.scrollTop = bodyTop;
      list.style.display = data?.streams.length ? '' : 'none';
      createRow.style.display = data ? '' : 'none';
      syncBusy();
    };

    const load = async () => {
      const seq = ++loadSeq;
      showError(null);
      data = null;
      status.textContent = t('bot.checking');
      render();
      try {
        const next = await botAccount.api('streams');
        if (closed || seq !== loadSeq) return;
        data = readOverview(next);
        if (data.streams.length === 1) expanded.add(data.streams[0].name);
        status.textContent = '';
      } catch (error) {
        if (closed || seq !== loadSeq) return;
        status.textContent = '';
        if (error?.code !== 'unauthorized') showError(error); // signed out: the account line says so
      }
      render();
    };

    const create = async () => {
      const name = nameInput.value.trim().toLowerCase();
      if (!name) return;
      const done = await change(async () => {
        const next = await botAccount.api(streamPath(name), { method: 'POST' });
        await setShown(name, true);
        return next;
      }, t('streams.created', { name }));
      if (!done || closed) return;
      nameInput.value = '';
      expanded.add(name);
      render();
      focusAdd(name);
    };
    nameInput.addEventListener('input', syncBusy);
    nameInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); void create(); } });
    createBtn.addEventListener('click', () => { void create(); });

    const applyTheme = () => applyOverlayVarsToFloatingElement(panel);
    const onKey = (event) => { if (event.key === 'Escape' && panel.contains(document.activeElement)) close(); };
    const offSession = botAccount.onSessionChange((next) => {
      if ((next?.id ?? null) === (user?.id ?? null)) return;
      user = next;
      if (user) void load();
      else { loadSeq++; data = null; status.textContent = ''; render(); }
    });
    const detachDrag = makePanelDraggable?.(head, panel);
    const close = () => {
      if (closed) return;
      closed = true;
      if (!busy) saveArranged(takeArranged()).catch(() => {});
      detachDrag?.();
      offSession();
      account.destroy();
      document.removeEventListener('bm-layout-theme-changed', applyTheme);
      window.removeEventListener('keydown', onKey);
      panel.remove();
      closeActive = null;
    };
    closeActive = close;
    closeBtn.addEventListener('click', close);
    document.addEventListener('bm-layout-theme-changed', applyTheme);
    window.addEventListener('keydown', onKey);
    document.body.appendChild(panel);
    registerFloatingPanel?.(panel);
    applyTheme();
    render();
    void botAccount.getCachedUser().then((cached) => {
      if (closed || user) return;
      user = cached;
      if (user) void load();
    });
  };

  return { openStreams };
};
