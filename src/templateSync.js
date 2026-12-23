import { runTask } from './statusBoard.js';

const normalizeUpdatedAt = (value) => {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? `n:${value}` : null;
  }
  const text = String(value).trim();
  if (!text) return null;
  if (/^\d+$/.test(text)) {
    return `n:${Number(text)}`;
  }
  const parsed = Date.parse(text);
  if (!Number.isNaN(parsed)) {
    return `n:${parsed}`;
  }
  return `s:${text}`;
};

export const normalizeRemoteOrder = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
};

const DEFAULT_TEMPLATE_STREAM = 'root';
const normalizeRemoteStream = (value) => {
  const text = String(value ?? '').trim().toLowerCase();
  return text || DEFAULT_TEMPLATE_STREAM;
};

const safeCall = (fn) => {
  if (typeof fn !== 'function') return;
  try { fn(); } catch (_) {}
};

const normalizeFlag = (value) => value === true || value === 'true' || value === 1 || value === '1';
const SYNC_TIMEOUT_MS = 180000;

// Metas of templates added by name are read before anything is updated, so one that never answers
// must not hold all the others up for the full timeout.
const MANUAL_META_TIMEOUT_MS = 20000;
// The background check runs for everyone every half minute, so it does not ask for all at once.
const MANUAL_META_POLL_CONCURRENCY = 24;

/** Promise.all over `items` with at most `limit` calls of `fn` running at once. */
const mapWithLimit = async (items, limit, fn) => {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  }));
  return results;
};

const withTimeout = (promise, label, timeoutMs = SYNC_TIMEOUT_MS) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => {
    reject(new Error(`${label} timed out after ${timeoutMs}ms`));
  }, timeoutMs);
  promise.then((result) => {
    clearTimeout(timer);
    resolve(result);
  }).catch((err) => {
    clearTimeout(timer);
    reject(err);
  });
});

const getResponseData = (response, label) => {
  if (!response) {
    throw new Error(`${label} failed: empty response`);
  }
  if (response.response !== undefined && response.response !== null) {
    return response.response;
  }
  const text = response.responseText || '';
  if (!text) {
    throw new Error(`${label} failed: empty response body`);
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`${label} failed: invalid JSON`);
  }
};

export function createTemplateSync({
  name,
  consoleStyle,
  consoleLog,
  consoleWarn,
  gmRequest,
  templateManager,
  templateSyncBaseUrl,
  templateUpdatePollMs = 30000,
  remoteFlagsRefreshMs = 60000,
  buildTemplateFilterList,
  autoSyncOnStatus,
  autoSyncOnError,
  autoSyncSyncToggleList,
  autoSyncBuildTemplateFilterList,
  autoSyncBuildColorFilterList,
} = {}) {
  const logSync = (message, options = {}) => {
    const { level = 'log', statusHandler = autoSyncOnStatus, err = null } = options;
    const fullMessage = `Template Sync: ${message}`;
    if (level === 'warn') {
      consoleWarn(`%c${name}%c: ${fullMessage}`, consoleStyle, '', err ?? '');
    } else {
      consoleLog(`%c${name}%c: ${fullMessage}`, consoleStyle, '');
    }
    if (typeof statusHandler === 'function') {
      try { statusHandler(fullMessage); } catch (_) {}
    }
  };
  const gmRequestWithTimeout = (url, responseType, label, timeoutMs) =>
    withTimeout(gmRequest(url, responseType), label ?? `Request ${url}`, timeoutMs);
  const assertResponseOk = (response, label) => {
    const status = response?.status;
    if (Number.isFinite(status) && status >= 400) {
      throw new Error(`${label} failed with HTTP ${status}`);
    }
    if (!response) {
      throw new Error(`${label} failed: empty response`);
    }
  };
  const getConfiguredStreams = () => {
    const streams = typeof templateManager?.getTemplateSyncStreams === 'function'
      ? templateManager.getTemplateSyncStreams()
      : null;
    if (!Array.isArray(streams) || streams.length === 0) {
      return [DEFAULT_TEMPLATE_STREAM];
    }
    const uniqueStreams = [];
    const seen = new Set();
    for (const entry of streams) {
      const stream = normalizeRemoteStream(entry);
      if (seen.has(stream)) continue;
      seen.add(stream);
      uniqueStreams.push(stream);
    }
    return uniqueStreams.length ? uniqueStreams : [DEFAULT_TEMPLATE_STREAM];
  };
  const buildStreamUrl = (pathname, stream = DEFAULT_TEMPLATE_STREAM) => {
    const url = new URL(`${templateSyncBaseUrl}${pathname}`);
    url.searchParams.set('stream', normalizeRemoteStream(stream));
    return url.toString();
  };
  const hasTrackedRemoteTemplates = () => (
    (templateManager?.templatesArray ?? []).some((template) => {
      const store = template?.storageKey
        ? templateManager?.templatesJSON?.templates?.[template.storageKey]
        : null;
      return template?.isRemote === true || store?.remote === true;
    })
  );
  const shouldPollTemplateUpdates = () => (
    hasTrackedRemoteTemplates()
    || (templateManager?.isTemplateAutoSyncEnabled?.() ?? false)
  );
  const getTemplateListUrl = (stream) => buildStreamUrl('/templates', stream);
  const getTemplateMetaUrl = (templateName, stream) => buildStreamUrl(`/templates/${encodeURIComponent(templateName)}`, stream);
  const getTemplateImageUrl = (templateName, stream) => buildStreamUrl(`/templates/${encodeURIComponent(templateName)}/image`, stream);
  const getRemoteTemplateStream = (template, store = null) => normalizeRemoteStream(
    template?.remoteStream ?? store?.remoteStream
  );
  /** Which stream a listed template is tracked under. The server reports a template's first
   * membership as `stream`, so one in both "z" and "крым" said "z" even in the "крым" listing; a
   * user subscribed only to "крым" stored it as "z", and the next save of the stream setting
   * deleted it as belonging to an unsubscribed stream. The first membership the user subscribes
   * to is used instead: the same for every listing it appears in (no duplicate imports) and
   * always one the user keeps.
   */
  const pickEntryStream = (entryMeta, fallbackStream) => {
    const memberships = (Array.isArray(entryMeta?.['streams']) ? entryMeta['streams'] : [entryMeta?.['stream']])
      .filter((name) => typeof name === 'string' && name.trim())
      .map(normalizeRemoteStream);
    if (memberships.length) {
      const subscribed = new Set(getConfiguredStreams());
      const preferred = memberships.find((name) => subscribed.has(name));
      if (preferred) return preferred;
      const listing = normalizeRemoteStream(fallbackStream);
      if (memberships.includes(listing)) return listing;
      return memberships[0];
    }
    return normalizeRemoteStream(entryMeta?.['stream'] ?? fallbackStream);
  };
  const parseTemplateEntry = (entry, fallbackStream = DEFAULT_TEMPLATE_STREAM) => {
    let entryMeta = typeof entry === 'object' && entry !== null ? entry : null;
    const templateName = typeof entry === 'string' ? entry : entry?.['name'];
    const remoteStream = entryMeta ? pickEntryStream(entryMeta, fallbackStream) : normalizeRemoteStream(fallbackStream);
    // Downstream code reads entryMeta.stream directly, so it has to carry the same choice.
    if (entryMeta && entryMeta['stream'] !== remoteStream) entryMeta = { ...entryMeta, 'stream': remoteStream };
    return { entryMeta, templateName, remoteStream };
  };
  const isSameRemoteTemplate = (template, templateName, remoteStream) => {
    if (!template || !templateName) return false;
    const store = template.storageKey
      ? templateManager.templatesJSON?.templates?.[template.storageKey]
      : null;
    const isRemote = template.isRemote === true || store?.remote === true;
    if (!isRemote) return false;
    if (getRemoteTemplateStream(template, store) !== normalizeRemoteStream(remoteStream)) return false;
    return template.displayName === templateName || template.remoteName === templateName;
  };
  /** Templates saved before the stream choice in pickEntryStream are tagged with the server's
   * first membership. Re-tag them to the stream they are now listed under, so they are updated
   * in place rather than imported a second time.
   * @returns {boolean} whether any template was re-tagged
   */
  const retagMembershipStreams = (templateItems, listingStream) => {
    if (!Array.isArray(templateItems) || templateItems.length === 0) return false;
    let changed = false;
    for (const entry of templateItems) {
      if (typeof entry !== 'object' || entry === null) continue;
      const memberships = new Set(
        (Array.isArray(entry['streams']) ? entry['streams'] : [entry['stream']])
          .filter((name) => typeof name === 'string' && name.trim())
          .map(normalizeRemoteStream)
      );
      if (memberships.size < 2) continue;
      const { templateName, remoteStream } = parseTemplateEntry(entry, listingStream);
      if (!templateName) continue;
      for (const template of templateManager.templatesArray ?? []) {
        if (!template || (template.remoteName || template.displayName) !== templateName) continue;
        const store = template.storageKey ? templateManager.templatesJSON?.templates?.[template.storageKey] : null;
        if (!(template.isRemote === true || store?.remote === true)) continue;
        const current = getRemoteTemplateStream(template, store);
        if (current === remoteStream || !memberships.has(current)) continue;
        template.remoteStream = remoteStream;
        if (store) store.remoteStream = remoteStream;
        changed = true;
      }
    }
    return changed;
  };
  /** Records which templates added by name are in this stream's listing now. The list then shows
   * them as the stream's own; they stay "added by name", so leaving the stream does not delete them.
   * @returns {boolean} whether any template changed
   */
  const markListedManualTemplates = (templateItems, stream) => {
    if (!Array.isArray(templateItems)) return false;
    const listed = new Set();
    for (const entry of templateItems) {
      const { entryMeta, templateName, remoteStream } = parseTemplateEntry(entry, stream);
      if (templateName && entryMeta?.['deleted'] !== true) listed.add(`${remoteStream}:${templateName}`);
    }
    let changed = false;
    for (const template of templateManager.templatesArray ?? []) {
      const store = template?.storageKey ? templateManager.templatesJSON?.templates?.[template.storageKey] : null;
      if (!store || !(template.remoteManual === true || store.remoteManual === true)) continue;
      const current = getRemoteTemplateStream(template, store);
      if (current !== normalizeRemoteStream(stream)) continue;
      const isListed = listed.has(`${current}:${template.remoteName || template.displayName}`);
      if ((store.remoteListed === true) === isListed) continue;
      store.remoteListed = isListed;
      changed = true;
    }
    return changed;
  };
  /** Whether the user detached a local copy from this server template (moved it away from the
   * server's position). Such a copy stands in for the template in stream syncs. */
  const hasDetachedCopy = (templateName, remoteStream) => {
    const stream = normalizeRemoteStream(remoteStream);
    return (templateManager.templatesArray ?? []).some((template) => {
      const detached = template?.storageKey ? templateManager.templatesJSON?.templates?.[template.storageKey]?.remoteDetached : null;
      return !!detached && detached.name === templateName && normalizeRemoteStream(detached.stream) === stream;
    });
  };
  const findRemoteTemplateByIdentity = (templateName, remoteStream) => (
    (templateManager.templatesArray ?? []).find((template) => isSameRemoteTemplate(template, templateName, remoteStream))
  );
  const fetchTemplateListForStream = async (stream, label = 'Template list') => {
    const normalizedStream = normalizeRemoteStream(stream);
    const labelWithStream = `${label} (${normalizedStream})`;
    const response = await gmRequestWithTimeout(
      getTemplateListUrl(normalizedStream),
      'json',
      labelWithStream
    );
    assertResponseOk(response, labelWithStream);
    const data = getResponseData(response, labelWithStream) ?? {};
    const rawItems = Array.isArray(data)
      ? data
      : (Array.isArray(data?.['templates']) ? data['templates'] : []);
    // A template in several subscribed streams is tracked under one of them (pickEntryStream)
    // and handled by that stream's listing only. Order / to-top / highlight differ per stream,
    // so taking it from every listing made its flags flip on each poll.
    const subscribed = new Set(getConfiguredStreams());
    const templateItems = (Array.isArray(rawItems) ? rawItems : []).filter((entry) => {
      if (typeof entry !== 'object' || entry === null) return true;
      const { remoteStream } = parseTemplateEntry(entry, normalizedStream);
      return remoteStream === normalizedStream || !subscribed.has(remoteStream);
    });
    return {
      stream: normalizedStream,
      templateItems,
    };
  };

  /** Templates added by name can resolve through /templates/<name> while being absent from the
   * stream listing, so the listing-driven update check never sees them. Collect them so they can
   * be polled by name instead.
   * @param {Set<string>} listedKeys - `stream:name` keys already covered by a stream listing.
   */
  /** Whether a synced template deleted in the bot stays here as a local template (default)
   * instead of being deleted too. */
  const keepsDeletedRemoteTemplates = () => templateManager.userSettings?.keepDeletedRemoteTemplates !== false;
  const REMOTE_KEYS = [
    'remoteName', 'remoteManual', 'remoteStream', 'remoteCoords', 'remoteUpdatedAt', 'remoteImageUpdatedAt',
    'remoteFlagsCheckedAt', 'remoteFlagsCheckedAtLocal', 'remoteFlagsAppliedAt', 'remoteToTop', 'remoteToTopAt',
    'remoteHighlighted', 'remoteHighlightedAt', 'remoteOrder', 'remotePaletteRebuiltFor', 'remoteListed',
  ];
  /** Turns a synced template whose bot template was deleted into a local one: image, position
   * and name stay; it just stops syncing. */
  const convertRemoteToLocal = (template) => {
    const store = template?.storageKey ? templateManager.templatesJSON?.templates?.[template.storageKey] : null;
    const remoteName = template?.remoteName || store?.remoteName || template?.displayName;
    template.isRemote = false;
    for (const key of REMOTE_KEYS) template[key] = null;
    template.remoteManual = false;
    if (store) {
      store.remote = false;
      for (const key of REMOTE_KEYS) delete store[key];
      store.remoteDeletedInBot = { name: remoteName, at: Date.now() };
    }
    consoleLog(`%c${name}%c: Remote template "%s" was deleted in the bot. Kept as a local template.`, consoleStyle, '', remoteName);
  };
  const collectUnlistedManualTemplates = (listedKeys) => (
    (templateManager.templatesArray ?? []).reduce((accumulator, template) => {
      if (!template) return accumulator;
      const store = template.storageKey
        ? templateManager.templatesJSON?.templates?.[template.storageKey]
        : null;
      const isRemote = template.isRemote === true || store?.remote === true;
      if (!isRemote) return accumulator;
      if (!(template.remoteManual === true || store?.remoteManual === true)) return accumulator;
      const templateName = template.remoteName || template.displayName || store?.remoteName || store?.name;
      if (!templateName) return accumulator;
      const stream = getRemoteTemplateStream(template, store);
      if (listedKeys.has(`${stream}:${templateName}`)) return accumulator;
      accumulator.push({ template, store, templateName, stream });
      return accumulator;
    }, [])
  );

  const manualEntryKey = ({ templateName, stream }) => `${stream}:${templateName}`;

  /** Entries of several manual templates, in order: `{ manual, entryMeta }`, entryMeta null when
   * unavailable. `known` holds entries read a moment ago, which are not asked for again.
   */
  const fetchManualTemplateEntries = (manuals, { known = null, limit = manuals.length } = {}) => mapWithLimit(
    manuals,
    limit,
    async (manual) => ({
      manual,
      entryMeta: known?.has(manualEntryKey(manual))
        ? known.get(manualEntryKey(manual))
        : await fetchManualTemplateEntry(manual, MANUAL_META_TIMEOUT_MS),
    })
  );

  /** Reads a manual template's meta and shapes it like a stream-listing entry, so the regular
   * timestamp comparison and sync path can consume it unchanged. Returns null when unavailable.
   */
  const fetchManualTemplateEntry = async ({ templateName, stream }, timeoutMs) => {
    const label = `Template meta "${templateName}" (${stream})`;
    try {
      const response = await gmRequestWithTimeout(getTemplateMetaUrl(templateName, stream), 'json', label, timeoutMs);
      assertResponseOk(response, label);
      const meta = getResponseData(response, label) ?? {};
      // Deleted in the bot: the server keeps its record, marked deleted.
      if (meta?.['deleted'] === true) return { 'name': templateName, 'stream': stream, 'deleted': true };
      return {
        'name': templateName,
        'stream': stream,
        'updated_at': meta?.['updated_at'] ?? null,
        'image_updated_at': meta?.['image_updated_at'] ?? meta?.['updated_at'] ?? null,
        'order': meta?.['order'] ?? null,
        'to_top': meta?.['to_top'] ?? false,
        'highlighted': meta?.['highlighted'] ?? false,
        'to_top_at': meta?.['to_top_at'] ?? null,
        'highlighted_at': meta?.['highlighted_at'] ?? null,
        // With coords present the import uses this entry as its meta instead of fetching it again.
        'coords': meta?.['coords'] ?? null,
      };
    } catch (err) {
      logSync(`Failed to read meta for manual template "${templateName}" (${stream}).`, { level: 'warn', err });
      return null;
    }
  };

  const waitForImport = async () => {
    if (!templateManager?.importPromise) return;
    try {
      await templateManager.importPromise;
    } catch (_) {}
  };
  const dedupeRemoteTemplatesOnce = async () => {};

  const parseCoordsValue = (value) => {
    const parts = Array.isArray(value)
      ? value
      : String(value ?? '').split(',');
    if (parts.length !== 4) return null;
    const coords = parts.map((part) => Number(String(part).trim()));
    return coords.some((n) => !Number.isFinite(n)) ? null : coords;
  };

  /** Names already examined for adoption, so a rejected candidate isn't re-fetched every poll. */
  const legacyAdoptionChecked = new Set();

  /** Older builds added templates by name as detached local copies, invisible to the update poll.
   * When a server entry matches such a copy by name *and* coords, adopt it as a tracked remote
   * template so the author's later edits reach it. The coords check keeps a user's own local
   * artwork that happens to share a name from being hijacked.
   */
  const adoptLegacyLocalTemplates = async (templateItems, stream = DEFAULT_TEMPLATE_STREAM) => {
    if (!Array.isArray(templateItems) || templateItems.length === 0) return 0;
    const normalizedStream = normalizeRemoteStream(stream);
    const localCandidates = (templateManager.templatesArray ?? []).filter((template) => {
      if (!template) return false;
      const store = template.storageKey
        ? templateManager.templatesJSON?.templates?.[template.storageKey]
        : null;
      if (template.isRemote === true || store?.remote === true) return false;
      if (store?.timeArchiveMeta) return false;
      // Detached on purpose (moved away from the server's position): never re-track it under
      // that name. Created in the bot afterwards under another name, it is adopted as that one.
      if (store?.remoteDetached && store.remoteDetached.name === (template.displayName ?? store?.name)) return false;
      return true;
    });
    if (localCandidates.length === 0) return 0;

    const serverEntries = new Map();
    for (const entry of templateItems) {
      const { entryMeta, templateName, remoteStream } = parseTemplateEntry(entry, normalizedStream);
      if (!templateName) continue;
      if (entryMeta?.['deleted'] === true) continue;
      if (remoteStream !== normalizedStream) continue;
      serverEntries.set(templateName, entryMeta);
    }
    if (serverEntries.size === 0) return 0;

    let adopted = 0;
    for (const template of localCandidates) {
      const store = template.storageKey
        ? templateManager.templatesJSON?.templates?.[template.storageKey]
        : null;
      const templateName = template.displayName ?? store?.name ?? null;
      if (!templateName || !serverEntries.has(templateName)) continue;
      const checkKey = `${normalizedStream}:${templateName}`;
      if (legacyAdoptionChecked.has(checkKey)) continue;
      legacyAdoptionChecked.add(checkKey);

      let meta = null;
      try {
        const label = `Template meta "${templateName}" (${normalizedStream})`;
        const response = await gmRequestWithTimeout(getTemplateMetaUrl(templateName, normalizedStream), 'json', label);
        assertResponseOk(response, label);
        meta = getResponseData(response, label) ?? {};
      } catch (err) {
        // Leave the copy alone and allow a retry on a later poll.
        legacyAdoptionChecked.delete(checkKey);
        logSync(`Could not check legacy template "${templateName}" for adoption.`, { level: 'warn', err });
        continue;
      }

      const remoteCoords = parseCoordsValue(meta?.['coords']);
      const localCoords = parseCoordsValue(template.coords ?? store?.coords);
      if (!remoteCoords || !localCoords || remoteCoords.some((n, i) => n !== localCoords[i])) {
        continue;
      }

      const entryMeta = serverEntries.get(templateName);
      template.isRemote = true;
      template.remoteName = templateName;
      template.remoteManual = true;
      template.remoteStream = normalizedStream;
      template.remoteCoords = remoteCoords;
      // Left null on purpose: the update check then sees the template as stale and pulls the
      // current image on the next sync.
      template.remoteUpdatedAt = null;
      template.remoteImageUpdatedAt = null;
      template.remoteFlagsCheckedAt = null;
      template.remoteFlagsAppliedAt = null;
      template.remoteToTop = normalizeFlag(meta?.['to_top'] ?? entryMeta?.['to_top']);
      template.remoteToTopAt = meta?.['to_top_at'] ?? null;
      template.remoteHighlighted = normalizeFlag(meta?.['highlighted'] ?? entryMeta?.['highlighted']);
      template.remoteHighlightedAt = meta?.['highlighted_at'] ?? null;
      template.remoteOrder = normalizeRemoteOrder(meta?.['order'] ?? entryMeta?.['order']);
      if (store) {
        store.remote = true;
        store.remoteName = template.remoteName;
        store.remoteManual = true;
        store.remoteStream = template.remoteStream;
        store.remoteCoords = template.remoteCoords;
        store.remoteUpdatedAt = null;
        store.remoteImageUpdatedAt = null;
        store.remoteFlagsCheckedAt = null;
        store.remoteFlagsAppliedAt = null;
        store.remoteToTop = template.remoteToTop;
        store.remoteToTopAt = template.remoteToTopAt;
        store.remoteHighlighted = template.remoteHighlighted;
        store.remoteHighlightedAt = template.remoteHighlightedAt;
        store.remoteOrder = template.remoteOrder;
      }
      adopted += 1;
      logSync(`Adopted local template "${templateName}" (${normalizedStream}) for remote updates.`);
    }

    if (adopted > 0) {
      await templateManager.storeTemplates();
      templateManager.requestListRebuild?.();
    }
    return adopted;
  };
  let templateUpdatePollId = null;
  let deferredTemplateUpdateCheckId = null;
  let templateUpdatePollInFlight = false;
  let templateUpdatePendingCount = 0;
  let templateFlagSyncInFlight = false;
  let autoSyncPromptKey = null;
  let autoSyncInFlight = false;
  // Serialization for template import. syncTemplateByName decides whether a template already exists
  // locally, then awaits several network round trips before creating it — so two overlapping syncs
  // (auto-update poll + manual sync button) both see "missing" and both create it. These keep any
  // two imports of the same template, and any two full server syncs, from ever overlapping.
  let serverSyncChain = Promise.resolve();
  const inFlightTemplateImports = new Map();

  const setTemplateUpdateBadge = (count) => {
    const badge = document.getElementById('bm-sync-templates-badge');
    if (!badge) return;
    if (count > 0) {
      badge.textContent = count > 99 ? '99+' : String(count);
      badge.style.display = 'inline-flex';
    } else {
      badge.textContent = '';
      badge.style.display = 'none';
    }
  };

  // Marks a tracked template as added by name, so the stream-listing prune leaves it alone.
  const markTemplateManual = (template, stream) => {
    if (!template) return;
    const store = template.storageKey ? templateManager.templatesJSON?.templates?.[template.storageKey] : null;
    const normalizedStream = normalizeRemoteStream(stream ?? template.remoteStream ?? store?.remoteStream);
    template.isRemote = true;
    template.remoteManual = true;
    template.remoteStream = normalizedStream;
    if (store) {
      store.remote = true;
      store.remoteManual = true;
      store.remoteStream = normalizedStream;
    }
  };

  const pruneMissingRemoteTemplates = async (templateItems, stream = DEFAULT_TEMPLATE_STREAM) => {
    if (!Array.isArray(templateItems)) return;
    const normalizedStream = normalizeRemoteStream(stream);
    const serverNames = new Set(
      templateItems
        .map(entry => {
          const { entryMeta, templateName, remoteStream } = parseTemplateEntry(entry, normalizedStream);
          if (entryMeta?.['deleted'] === true) return null;
          if (remoteStream !== normalizedStream) return null;
          return templateName;
        })
        .filter(name => name)
    );
    const unlisted = (templateManager.templatesArray ?? []).filter(template => {
      if (!template) return false;
      const store = templateManager.templatesJSON?.templates?.[template.storageKey];
      const isRemote = template.isRemote === true || store?.remote === true;
      if (!isRemote) return false;
      if (template.remoteManual === true || store?.remoteManual === true) return false;
      if (getRemoteTemplateStream(template, store) !== normalizedStream) return false;
      const templateName = template.remoteName || template.displayName;
      return !!templateName && !serverNames.has(templateName);
    });
    // Not in the listing is not the same as gone: a template can be served by name only. Ask for
    // it by name before deleting; one that still resolves is kept and marked as added by name,
    // so later polls skip it without asking again.
    const missing = [];
    let marked = false;
    for (const template of unlisted) {
      const templateName = template.remoteName || template.displayName;
      const entry = await fetchManualTemplateEntry({ templateName, stream: normalizedStream });
      if (entry && entry['deleted'] !== true) {
        markTemplateManual(template, normalizedStream);
        marked = true;
        logSync(`Template "${templateName}" is not in the "${normalizedStream}" listing but still exists by name; keeping it.`);
        continue;
      }
      missing.push(template);
    }
    if (marked && !missing.length) {
      await templateManager.storeTemplates();
    }
    if (missing.length) {
      logSync(`Pruning ${missing.length} remote template${missing.length === 1 ? '' : 's'} missing from server list...`);
    }
    for (const template of missing) {
      if (keepsDeletedRemoteTemplates()) {
        convertRemoteToLocal(template);
        continue;
      }
      const templateName = template.remoteName || template.displayName || template.storageKey;
      consoleLog(
        `%c${name}%c: Remote template "%s" missing from server list. Deleting local copy.`,
        consoleStyle,
        '',
        templateName
      );
      await templateManager.deleteTemplate(template.storageKey, {
        deferPersist: true,
        deferListRebuild: true,
        suppressStatus: true,
      });
    }
    if (missing.length) {
      await templateManager.storeTemplates();
      templateManager.requestListRebuild?.();
    }
  };

  const syncRemoteTemplateFlags = async (templateItems, stream = DEFAULT_TEMPLATE_STREAM) => {
    if (templateFlagSyncInFlight) return;
    if (!Array.isArray(templateItems) || templateItems.length === 0) return;
    const normalizedStream = normalizeRemoteStream(stream);
    templateFlagSyncInFlight = true;
    try {
      logSync('Syncing remote template flags...');
      let anyChanged = false;
      for (const entry of templateItems) {
        const { entryMeta, templateName, remoteStream } = parseTemplateEntry(entry, normalizedStream);
        if (entryMeta?.['deleted'] === true) { continue; }
        if (!templateName) { continue; }
        const existingTemplate = findRemoteTemplateByIdentity(templateName, remoteStream);
        if (!existingTemplate) { continue; }
        const store = templateManager.templatesJSON?.templates?.[existingTemplate.storageKey];
        const isRemote = existingTemplate.isRemote === true || store?.remote === true;
        if (!isRemote) { continue; }
        const storedRemoteCoords = Array.isArray(store?.remoteCoords)
          ? store.remoteCoords
          : (Array.isArray(existingTemplate.remoteCoords) ? existingTemplate.remoteCoords : null);

        const entryUpdatedAt = entryMeta?.['updated_at'] ?? null;
        const prevFlagsCheckedAt =
          store?.remoteFlagsCheckedAt ??
          existingTemplate.remoteFlagsCheckedAt ??
          null;
        const normalizedEntryUpdatedAt = normalizeUpdatedAt(entryUpdatedAt);
        const normalizedPrevFlagsCheckedAt = normalizeUpdatedAt(prevFlagsCheckedAt);

        const fetchMeta = async (reason) => {
          if (reason) {
            consoleLog(
              `%c${name}%c: Fetching template meta for "%s" (reason: %s)`,
              consoleStyle,
              '',
              templateName,
              reason
            );
          }
          const metaResponse = await gmRequestWithTimeout(
            getTemplateMetaUrl(templateName, remoteStream),
            "json",
            `Template meta "${templateName}" (${remoteStream})`
          );
          return getResponseData(metaResponse, `Template meta "${templateName}" (${remoteStream})`) ?? {};
        };

        const entryHasMeta = !!entryMeta && (
          entryMeta?.['to_top'] !== undefined ||
          entryMeta?.['to_top_at'] !== undefined ||
          entryMeta?.['highlighted'] !== undefined ||
          entryMeta?.['highlighted_at'] !== undefined ||
          entryMeta?.['order'] !== undefined
        );
        const lastFlagsCheckedMs =
          store?.remoteFlagsCheckedAtLocal ??
          existingTemplate.remoteFlagsCheckedAtLocal ??
          0;
        const shouldThrottle = !entryHasMeta
          && lastFlagsCheckedMs
          && (Date.now() - lastFlagsCheckedMs) < remoteFlagsRefreshMs;
        if (shouldThrottle) {
          continue;
        }
        if (!entryHasMeta && normalizedEntryUpdatedAt && normalizedPrevFlagsCheckedAt && normalizedEntryUpdatedAt === normalizedPrevFlagsCheckedAt) {
          continue;
        }
        let meta = entryHasMeta ? entryMeta : await fetchMeta('list entry missing flags/coords');
        let metaFetched = !entryHasMeta;

        const prevToTop = existingTemplate.remoteToTop ?? store?.remoteToTop ?? false;
        const prevToTopAt = existingTemplate.remoteToTopAt ?? store?.remoteToTopAt ?? null;
        const prevHighlighted = existingTemplate.remoteHighlighted ?? store?.remoteHighlighted ?? false;
        const prevHighlightedAt = existingTemplate.remoteHighlightedAt ?? store?.remoteHighlightedAt ?? null;
        const prevOrder = normalizeRemoteOrder(
          Number.isFinite(existingTemplate.remoteOrder) ? existingTemplate.remoteOrder : store?.remoteOrder
        );

        const readMeta = (metaValue) => {
          const hasToTop = !!metaValue && Object.prototype.hasOwnProperty.call(metaValue, 'to_top');
          const hasToTopAt = !!metaValue && Object.prototype.hasOwnProperty.call(metaValue, 'to_top_at');
          const hasHighlighted = !!metaValue && Object.prototype.hasOwnProperty.call(metaValue, 'highlighted');
          const hasHighlightedAt = !!metaValue && Object.prototype.hasOwnProperty.call(metaValue, 'highlighted_at');
          const hasOrder = !!metaValue && Object.prototype.hasOwnProperty.call(metaValue, 'order');
          const nextToTop = hasToTop ? normalizeFlag(metaValue['to_top']) : prevToTop;
          const nextToTopAt = hasToTopAt ? metaValue['to_top_at'] ?? null : (hasToTop ? null : prevToTopAt);
          const nextHighlighted = hasHighlighted ? normalizeFlag(metaValue['highlighted']) : prevHighlighted;
          const nextHighlightedAt = hasHighlightedAt ? metaValue['highlighted_at'] ?? null : (hasHighlighted ? null : prevHighlightedAt);
          const nextUpdatedAt = metaValue?.['updated_at'] ?? entryMeta?.['updated_at'] ?? null;
          const nextOrder = hasOrder ? normalizeRemoteOrder(metaValue?.['order']) : prevOrder;
          const coordsMeta = Array.isArray(metaValue?.['coords']) ? metaValue['coords'].map(Number) : null;
          return { nextToTop, nextToTopAt, nextHighlighted, nextHighlightedAt, nextUpdatedAt, nextOrder, coordsMeta };
        };

        let {
          nextToTop,
          nextToTopAt,
          nextHighlighted,
          nextHighlightedAt,
          nextUpdatedAt,
          nextOrder,
          coordsMeta
        } = readMeta(meta);
        if (!coordsMeta && Array.isArray(storedRemoteCoords) && storedRemoteCoords.length === 4) {
          coordsMeta = storedRemoteCoords.map(Number);
        }

        let flagsChanged =
          prevToTop !== nextToTop ||
          prevToTopAt !== nextToTopAt ||
          prevHighlighted !== nextHighlighted ||
          prevHighlightedAt !== nextHighlightedAt ||
          prevOrder !== nextOrder;

        if (flagsChanged && nextUpdatedAt && !coordsMeta && !metaFetched) {
          meta = await fetchMeta('flags changed; coords missing in list meta');
          metaFetched = true;
          ({
            nextToTop,
            nextToTopAt,
            nextHighlighted,
            nextHighlightedAt,
            nextUpdatedAt,
            nextOrder,
            coordsMeta
          } = readMeta(meta));
          flagsChanged =
            prevToTop !== nextToTop ||
            prevToTopAt !== nextToTopAt ||
            prevHighlighted !== nextHighlighted ||
            prevHighlightedAt !== nextHighlightedAt ||
            prevOrder !== nextOrder;
        }

        // remoteCoords is deliberately not updated here: it records where the local copy was
        // built, and a move is only applied by re-importing. Overwriting it made a moved template
        // look current, so it stayed at its old position.

        if (!flagsChanged) { continue; }

        const coordsMatch = !!coordsMeta
          && coordsMeta.length === 4
          && Array.isArray(existingTemplate.coords)
          && existingTemplate.coords.length === 4
          && coordsMeta.every((value, index) => Number(value) === Number(existingTemplate.coords[index]));

        existingTemplate.remoteToTop = nextToTop;
        existingTemplate.remoteToTopAt = nextToTopAt;
        existingTemplate.remoteHighlighted = nextHighlighted;
        existingTemplate.remoteHighlightedAt = nextHighlightedAt;
        existingTemplate.remoteOrder = nextOrder;
        if (flagsChanged && nextUpdatedAt && (coordsMatch || !coordsMeta)) {
          existingTemplate.remoteFlagsAppliedAt = nextUpdatedAt;
          if (store) {
            store.remoteFlagsAppliedAt = nextUpdatedAt;
          }
        }
        if (nextUpdatedAt && (!coordsMeta || coordsMatch)) {
          if (prevFlagsCheckedAt !== nextUpdatedAt) {
            existingTemplate.remoteFlagsCheckedAt = nextUpdatedAt;
            if (store) {
              store.remoteFlagsCheckedAt = nextUpdatedAt;
            }
            anyChanged = true;
          }
        }
        if (metaFetched) {
          const flagsCheckNow = Date.now();
          existingTemplate.remoteFlagsCheckedAtLocal = flagsCheckNow;
          if (store) {
            store.remoteFlagsCheckedAtLocal = flagsCheckNow;
          }
          anyChanged = true;
        }
        if (store) {
          store.remoteToTop = nextToTop;
          store.remoteToTopAt = nextToTopAt;
          store.remoteHighlighted = nextHighlighted;
          store.remoteHighlightedAt = nextHighlightedAt;
          store.remoteOrder = nextOrder;
        }
        if (flagsChanged) {
          anyChanged = true;
        }
      }
      if (anyChanged) {
        await templateManager.storeTemplates();
        safeCall(buildTemplateFilterList);
        logSync('Remote template flags updated.');
      }
    } catch (_) {
      logSync('Remote template flag sync failed.', { level: 'warn', err: _ });
    } finally {
      templateFlagSyncInFlight = false;
    }
  };

  const checkTemplateUpdates = async () => {
    if (templateUpdatePollInFlight) return;
    if (!shouldPollTemplateUpdates()) {
      if (templateUpdatePendingCount !== 0) {
        resetTemplateUpdateBadge();
      }
      return;
    }
    templateUpdatePollInFlight = true;
    try {
      logSync('Checking server for template updates...');
      await waitForImport();
      await dedupeRemoteTemplatesOnce();
      let changedCount = 0;
      const promptPieces = [];
      // Same as syncTemplatesFromServer: overlap the per-stream listing requests, then process
      // the results in order since the handlers below mutate shared template state.
      const polledListings = await Promise.all(
        getConfiguredStreams().map(async (stream) => ({
          stream,
          templateItems: (await fetchTemplateListForStream(stream, 'Template list (poll)'))?.templateItems,
        }))
      );
      const listedKeys = new Set();
      const entriesToCheck = [];
      for (const { stream, templateItems } of polledListings) {
        if (retagMembershipStreams(templateItems, stream)) await templateManager.storeTemplates();
        if (markListedManualTemplates(templateItems, stream)) {
          await templateManager.storeTemplates();
          templateManager.requestListRebuild?.();
        }
        await adoptLegacyLocalTemplates(templateItems, stream);
        await syncRemoteTemplateFlags(templateItems, stream);
        await pruneMissingRemoteTemplates(templateItems, stream);
        for (const entry of templateItems) {
          const parsed = parseTemplateEntry(entry, stream);
          if (parsed.templateName) {
            listedKeys.add(`${parsed.remoteStream}:${parsed.templateName}`);
          }
          entriesToCheck.push(parsed);
        }
      }
      // Manually added templates may be missing from the listing while still resolving by name;
      // poll those individually so their updates aren't invisible here.
      let convertedDeleted = false;
      const polledManualEntries = await fetchManualTemplateEntries(
        collectUnlistedManualTemplates(listedKeys),
        { limit: MANUAL_META_POLL_CONCURRENCY }
      );
      for (const { manual, entryMeta: entry } of polledManualEntries) {
        if (entry?.['deleted'] === true) {
          if (keepsDeletedRemoteTemplates()) {
            convertRemoteToLocal(manual.template);
            convertedDeleted = true;
          }
          continue;
        }
        if (entry) {
          entriesToCheck.push(parseTemplateEntry(entry, manual.stream));
        }
      }
      if (convertedDeleted) {
        await templateManager.storeTemplates();
        templateManager.requestListRebuild?.();
      }
      {
        let metadataDirty = false;
        for (const parsed of entriesToCheck) {
          const { entryMeta, templateName, remoteStream } = parsed;
          const updatedAt = entryMeta?.['updated_at'] ?? null;
          const imageUpdatedAt = entryMeta?.['image_updated_at'] ?? null;
          if (!templateName) { continue; }
          if (entryMeta?.['deleted'] === true) { continue; }
          const existingTemplate = findRemoteTemplateByIdentity(templateName, remoteStream);
          // Same decision as the import itself: only a new image or position is an update.
          // Anything else that moved updated_at is applied here, without a download.
          const state = existingTemplate ? getLocalSyncState(templateName, remoteStream, entryMeta) : null;
          if (!existingTemplate && hasDetachedCopy(templateName, remoteStream)) { continue; }
          if (state?.upToDate) {
            if (state.metadataOnly) {
              for (const template of state.matchingRemoteTemplates) {
                const store = template?.storageKey ? templateManager.templatesJSON?.templates?.[template.storageKey] : null;
                metadataDirty = applyEntryMetadata(template, store, entryMeta) || metadataDirty;
              }
            }
            continue;
          }
          const normalizedUpdatedAt = normalizeUpdatedAt(updatedAt);
          const normalizedImageUpdatedAt = normalizeUpdatedAt(imageUpdatedAt ?? updatedAt);
          promptPieces.push(`${remoteStream}:${templateName}::${normalizedUpdatedAt ?? 'missing'}::${normalizedImageUpdatedAt ?? 'missing'}`);
          const updateReasons = [];
          if (!existingTemplate) { updateReasons.push('missing-local'); }
          if (state?.reasons?.imageChanged) { updateReasons.push('image_updated_at-changed'); }
          if (state?.reasons?.coordsChanged) { updateReasons.push('coords-changed'); }
          if (state?.reasons?.needsPaletteRebuild) { updateReasons.push('palette-rebuild'); }
          if (state && !updateReasons.length && state.reasons?.updatedChanged) { updateReasons.push('updated_at-changed'); }
          consoleLog(
            `%c${name}%c: Template update flagged for "%s" (stream: %s, reason: %s). updated_at=%s, image_updated_at=%s`,
            consoleStyle,
            '',
            templateName,
            remoteStream,
            updateReasons.length ? updateReasons.join(', ') : 'unknown',
            updatedAt,
            imageUpdatedAt
          );
          changedCount += 1;
        }
        if (metadataDirty) {
          await templateManager.storeTemplates();
          safeCall(buildTemplateFilterList);
        }
      }
      const nextPromptKey = promptPieces.length ? promptPieces.join('|') : null;
      const autoSyncEnabled = templateManager?.isTemplateAutoSyncEnabled?.() ?? false;
      if (
        autoSyncEnabled &&
        nextPromptKey &&
        nextPromptKey !== autoSyncPromptKey &&
        !autoSyncInFlight
      ) {
        autoSyncPromptKey = nextPromptKey;
        autoSyncInFlight = true;
        try {
          await syncTemplatesFromServer({
            knownManualEntries: new Map(polledManualEntries.map(({ manual, entryMeta }) => [manualEntryKey(manual), entryMeta])),
            onStatus: autoSyncOnStatus,
            onError: autoSyncOnError,
            syncToggleList: autoSyncSyncToggleList,
            buildTemplateFilterList: autoSyncBuildTemplateFilterList,
            buildColorFilterList: autoSyncBuildColorFilterList,
          });
        } finally {
          autoSyncInFlight = false;
        }
      }
      if (changedCount !== templateUpdatePendingCount) {
        templateUpdatePendingCount = changedCount;
        setTemplateUpdateBadge(changedCount);
      }
      logSync(`Template update check finished. Pending updates: ${changedCount}.`);
    } catch (err) {
      logSync('Template update check failed.', { level: 'warn', err });
    } finally {
      templateUpdatePollInFlight = false;
    }
  };

  /** Runs the update poll once the current burst of work has settled.
   * The poll re-fetches every stream listing, walks legacy-adoption and flag-sync passes, and can
   * cascade into a full auto-sync — running it the instant an import finishes makes it compete
   * with the overlay render that import just started. The badge it maintains is informational, so
   * a short delay costs nothing and repeated requests collapse into one run.
   */
  const scheduleTemplateUpdateCheck = (delayMs = 1500) => {
    if (deferredTemplateUpdateCheckId) { clearTimeout(deferredTemplateUpdateCheckId); }
    deferredTemplateUpdateCheckId = setTimeout(() => {
      deferredTemplateUpdateCheckId = null;
      checkTemplateUpdates();
    }, delayMs);
  };

  const startTemplateUpdatePolling = () => {
    if (templateUpdatePollId) return;
    templateUpdatePollId = setInterval(checkTemplateUpdates, templateUpdatePollMs);
    checkTemplateUpdates();
  };

  const stopTemplateUpdatePolling = () => {
    if (templateUpdatePollId) {
      clearInterval(templateUpdatePollId);
      templateUpdatePollId = null;
    }
    if (deferredTemplateUpdateCheckId) {
      clearTimeout(deferredTemplateUpdateCheckId);
      deferredTemplateUpdateCheckId = null;
    }
    templateUpdatePollInFlight = false;
    resetTemplateUpdateBadge();
  };

  const resetTemplateUpdateBadge = () => {
    templateUpdatePendingCount = 0;
    setTemplateUpdateBadge(0);
  };

  const readTemplatePayloadFromStream = async ({
    templateName,
    remoteStream = DEFAULT_TEMPLATE_STREAM,
    entryMeta = null,
    statusHandler,
  } = {}) => {
    const trimmedName = String(templateName ?? '').trim();
    if (!trimmedName) {
      throw new Error('Template name is required.');
    }
    const normalizedStream = normalizeRemoteStream(entryMeta?.['stream'] ?? remoteStream);
    const updatedAt = entryMeta?.['updated_at'] ?? null;
    const imageUpdatedAt = entryMeta?.['image_updated_at'] ?? null;
    const listOrder = normalizeRemoteOrder(entryMeta?.['order']);

    // A stream-listing entry already carries every meta field read below (coords, timestamps,
    // flags, order), so the separate meta request is only needed for entries without coords
    // (templates added by name, whose entry is built from partial data). Each request costs the
    // server a scan of every template dir, so dropping it halves that load per template.
    const listingCoords = parseCoordsValue(entryMeta?.['coords']);
    const needsMetaRequest = !listingCoords;
    logSync(`Fetching template ${needsMetaRequest ? 'meta and image' : 'image'} for "${trimmedName}" from stream "${normalizedStream}"...`, { statusHandler });
    // Meta and image are independent — the image URL only needs the name and stream — so fire
    // both and let them overlap instead of paying two serial round trips per template.
    const metaRequest = needsMetaRequest
      ? gmRequestWithTimeout(
        getTemplateMetaUrl(trimmedName, normalizedStream),
        "json",
        `Template meta "${trimmedName}" (${normalizedStream})`
      )
      : null;
    const imageRequest = gmRequestWithTimeout(
      getTemplateImageUrl(trimmedName, normalizedStream),
      "blob",
      `Template image "${trimmedName}" (${normalizedStream})`
    );
    // The meta checks below can throw before the image is awaited; without this the in-flight
    // image request would surface as an unhandled rejection.
    imageRequest.catch(() => {});

    let meta = entryMeta;
    if (metaRequest) {
      const metaResponse = await metaRequest;
      assertResponseOk(metaResponse, `Template meta "${trimmedName}" (${normalizedStream})`);
      meta = getResponseData(metaResponse, `Template meta "${trimmedName}" (${normalizedStream})`) ?? {};
    }
    const coords = Array.isArray(meta?.['coords']) ? meta['coords'].map(Number) : null;
    if (!coords || coords.length !== 4 || coords.some((n) => !Number.isFinite(n))) {
      throw new Error(`Skipped "${trimmedName}": invalid coords.`);
    }
    const metaUpdatedAt = meta?.['updated_at'] ?? null;
    const metaImageUpdatedAt = meta?.['image_updated_at'] ?? imageUpdatedAt ?? null;
    const toTop = normalizeFlag(meta?.['to_top'] ?? entryMeta?.['to_top']);
    const toTopAt = meta?.['to_top_at'] ?? null;
    const highlighted = normalizeFlag(meta?.['highlighted'] ?? entryMeta?.['highlighted']);
    const highlightedAt = meta?.['highlighted_at'] ?? null;
    const metaOrder = normalizeRemoteOrder(meta?.['order']);
    const order = metaOrder !== null ? metaOrder : listOrder;

    const imageResponse = await imageRequest;
    assertResponseOk(imageResponse, `Template image "${trimmedName}" (${normalizedStream})`);
    const imageBlob = imageResponse.response;
    if (!imageBlob) {
      throw new Error(`Template image "${trimmedName}" failed: empty blob`);
    }
    const file = new File([imageBlob], `${trimmedName}.png`, { type: imageBlob?.type || "image/png" });

    return {
      trimmedName,
      normalizedStream,
      file,
      coords,
      updatedAt: updatedAt || metaUpdatedAt,
      imageUpdatedAt: imageUpdatedAt || metaImageUpdatedAt || updatedAt || metaUpdatedAt,
      toTop,
      toTopAt,
      highlighted,
      highlightedAt,
      order,
    };
  };

  /** Local copies matching a remote entry, and whether the newest of them is already current.
   * Shared by the import itself and by the prefetcher, so both agree on what needs downloading.
   */
  const getLocalSyncState = (trimmedName, normalizedStream, entryMeta) => {
    const updatedAt = entryMeta?.['updated_at'] ?? null;
    const imageUpdatedAt = entryMeta?.['image_updated_at'] ?? null;
    const matchingTemplates = (templateManager.templatesArray ?? []).filter(t => {
      if (!t) return false;
      const sameName = t.displayName === trimmedName || t.remoteName === trimmedName;
      if (!sameName) return false;
      const store = t.storageKey
        ? templateManager.templatesJSON?.templates?.[t.storageKey]
        : null;
      const isRemote = t.isRemote === true || store?.remote === true;
      if (!isRemote) return sameName;
      return getRemoteTemplateStream(t, store) === normalizedStream;
    });
    const matchingRemoteTemplates = matchingTemplates.filter(t => {
      const store = t.storageKey
        ? templateManager.templatesJSON?.templates?.[t.storageKey]
        : null;
      if (!(t.isRemote === true || store?.remote === true)) return false;
      return getRemoteTemplateStream(t, store) === normalizedStream;
    });
    // A copy the user detached from this server template (moved it locally) stands in for it:
    // the stream sync must not download the server's copy again next to it. Adding the
    // template by name again is explicit, and goes through the forced path, which re-tracks it.
    if (!matchingRemoteTemplates.length) {
      const detachedCopy = matchingTemplates.find((t) => {
        const detached = t.storageKey ? templateManager.templatesJSON?.templates?.[t.storageKey]?.remoteDetached : null;
        return !!detached
          && detached.name === trimmedName
          && normalizeRemoteStream(detached.stream) === normalizedStream;
      });
      if (detachedCopy) {
        return {
          matchingTemplates,
          matchingRemoteTemplates,
          preferredTemplate: detachedCopy,
          upToDate: true,
          metadataOnly: false,
          reasons: { detached: true },
        };
      }
    }
    const preferredTemplate =
      matchingRemoteTemplates.find(t => t.enabled) ??
      matchingRemoteTemplates[0] ??
      matchingTemplates[0];
    const existingStore = preferredTemplate?.storageKey
      ? templateManager.templatesJSON?.templates?.[preferredTemplate.storageKey]
      : null;
    const existingUpdatedAt =
      existingStore?.remoteUpdatedAt ??
      preferredTemplate?.remoteUpdatedAt ??
      null;
    const existingImageUpdatedAt =
      existingStore?.remoteImageUpdatedAt ??
      preferredTemplate?.remoteImageUpdatedAt ??
      existingUpdatedAt ??
      null;
    const flagsAppliedAt =
      existingStore?.remoteFlagsAppliedAt ??
      preferredTemplate?.remoteFlagsAppliedAt ??
      null;
    const normalizedExistingUpdatedAt = normalizeUpdatedAt(existingUpdatedAt);
    const normalizedUpdatedAt = normalizeUpdatedAt(updatedAt);
    const normalizedExistingImageUpdatedAt = normalizeUpdatedAt(existingImageUpdatedAt);
    const normalizedImageUpdatedAt = normalizeUpdatedAt(imageUpdatedAt ?? updatedAt);
    const normalizedFlagsAppliedAt = normalizeUpdatedAt(flagsAppliedAt);
    const imageChanged = !!normalizedImageUpdatedAt && normalizedImageUpdatedAt !== normalizedExistingImageUpdatedAt;
    const updatedChanged = !!normalizedUpdatedAt && normalizedUpdatedAt !== normalizedExistingUpdatedAt;
    const flagsOnlyAlreadyApplied = updatedChanged
      && !!normalizedFlagsAppliedAt
      && normalizedUpdatedAt === normalizedFlagsAppliedAt;
    const existingOtherCount = Number(
      preferredTemplate?.colorPalette?.other?.count
      ?? existingStore?.palette?.other?.count
      ?? 0
    );
    // Old remote templates may contain non-palette "other" colors due browser decode variance.
    // Rebuild once per image version to normalize them -- recorded, so a template whose colours
    // stay outside the palette is not rebuilt again on every single sync.
    const needsPaletteRebuild = existingOtherCount > 0
      && (existingStore?.remotePaletteRebuiltFor ?? preferredTemplate?.remotePaletteRebuiltFor ?? null)
        !== normalizedImageUpdatedAt;
    // Only the image and the position need a new download. updated_at also moves for order /
    // to-top / highlight edits, for a stream editor save of every template in the stream, and
    // when the server's sync puts upstream's timestamp back; those are applied in place
    // (applyEntryMetadata). Templates saved before remoteCoords existed fall back to the old
    // timestamp rule.
    const entryCoords = parseCoordsValue(entryMeta?.['coords']);
    const storedCoords = parseCoordsValue(existingStore?.remoteCoords ?? preferredTemplate?.remoteCoords);
    const coordsKnown = !!entryCoords && !!storedCoords;
    const coordsChanged = coordsKnown && entryCoords.some((value, index) => value !== storedCoords[index]);
    const metadataCurrent = coordsKnown ? !coordsChanged : (!updatedChanged || flagsOnlyAlreadyApplied);
    const upToDate = !imageChanged && metadataCurrent && !needsPaletteRebuild;
    return {
      matchingTemplates,
      matchingRemoteTemplates,
      preferredTemplate,
      upToDate,
      metadataOnly: upToDate && updatedChanged,
      reasons: { imageChanged, updatedChanged, coordsChanged, needsPaletteRebuild },
    };
  };

  /** Brings a local copy's server metadata (timestamp, to-top, highlight, order) up to date
   * without downloading anything.
   * @returns {boolean} whether anything changed
   */
  const applyEntryMetadata = (template, store, entryMeta) => {
    if (!template || !entryMeta) return false;
    const has = (key) => Object.prototype.hasOwnProperty.call(entryMeta, key);
    const next = {};
    if (has('updated_at')) {
      next.remoteUpdatedAt = entryMeta['updated_at'] ?? null;
      // Marks the flags as current for this timestamp (read by the update poll).
      next.remoteFlagsAppliedAt = entryMeta['updated_at'] ?? null;
    }
    if (has('to_top')) next.remoteToTop = normalizeFlag(entryMeta['to_top']);
    if (has('to_top_at')) next.remoteToTopAt = entryMeta['to_top_at'] ?? null;
    if (has('highlighted')) next.remoteHighlighted = normalizeFlag(entryMeta['highlighted']);
    if (has('highlighted_at')) next.remoteHighlightedAt = entryMeta['highlighted_at'] ?? null;
    if (has('order')) next.remoteOrder = normalizeRemoteOrder(entryMeta['order']);
    let changed = false;
    for (const [key, value] of Object.entries(next)) {
      if (template[key] !== value) { template[key] = value; changed = true; }
      if (store && store[key] !== value) { store[key] = value; changed = true; }
    }
    return changed;
  };
  /** Set by applyEntryMetadata calls during a full sync, so it persists them once at the end. */
  let syncMetadataDirty = false;

  /** Downloads started ahead of the sequential import loop, keyed `stream:name`.
   * Template creation (palette conversion, chunking) has to stay sequential, but the network part
   * doesn't: while one template is being built, the next ones' images are already in flight.
   */
  const prefetchedPayloads = new Map();
  const PREFETCH_CONCURRENCY = 4;
  // Downloaded-but-unbuilt payloads held at once, so a first sync of a large stream doesn't pull
  // every image into memory before the slow build loop catches up.
  const PREFETCH_MAX_AHEAD = 8;
  let prefetchTakeListeners = [];
  const takePrefetchedPayload = (stream, templateName) => {
    const key = `${stream}:${templateName}`;
    const pending = prefetchedPayloads.get(key);
    if (!pending) return null;
    prefetchedPayloads.delete(key);
    const listeners = prefetchTakeListeners;
    prefetchTakeListeners = [];
    listeners.forEach((notify) => notify());
    return pending;
  };
  const waitForPrefetchTake = () => new Promise((resolve) => { prefetchTakeListeners.push(resolve); });
  /** Starts downloading every entry that the import loop will need, at most
   * PREFETCH_CONCURRENCY at a time. Entries already current locally are skipped, so a routine
   * sync with nothing new costs no image requests. A failed prefetch is retried by the import
   * itself, which reports the error.
   */
  const prefetchTemplatePayloads = (entries) => {
    const queue = [];
    for (const { templateName, entryMeta, remoteStream } of entries) {
      const trimmedName = String(templateName ?? '').trim();
      if (!trimmedName || entryMeta?.['deleted'] === true) continue;
      const normalizedStream = normalizeRemoteStream(entryMeta?.['stream'] ?? remoteStream);
      const key = `${normalizedStream}:${trimmedName}`;
      if (prefetchedPayloads.has(key)) continue;
      if (getLocalSyncState(trimmedName, normalizedStream, entryMeta).upToDate) continue;
      queue.push({ key, trimmedName, normalizedStream, entryMeta });
    }
    if (queue.length === 0) return () => {};
    let cancelled = false;
    let next = 0;
    // Each queued entry gets a promise right away so the import loop can await one that hasn't
    // started yet; the workers below resolve them in order as slots free up.
    const deferred = queue.map((item) => {
      let resolve;
      let reject;
      const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
      promise.catch(() => {});
      prefetchedPayloads.set(item.key, promise);
      return { item, promise, resolve, reject };
    });
    // Counts this batch's payloads that are fetched (or fetching) and not yet taken by the loop.
    const countAhead = () => deferred
      .slice(0, next)
      .filter(({ item, promise }) => prefetchedPayloads.get(item.key) === promise)
      .length;
    const worker = async () => {
      while (!cancelled && next < deferred.length) {
        if (countAhead() >= PREFETCH_MAX_AHEAD) {
          await waitForPrefetchTake();
          continue;
        }
        const { item, resolve, reject } = deferred[next++];
        try {
          resolve(await readTemplatePayloadFromStream({
            templateName: item.trimmedName,
            remoteStream: item.normalizedStream,
            entryMeta: item.entryMeta,
            statusHandler: null,
          }));
        } catch (err) {
          reject(err);
        }
      }
    };
    for (let i = 0; i < Math.min(PREFETCH_CONCURRENCY, deferred.length); i++) {
      worker();
    }
    // Drops whatever the import loop didn't consume (an early failure, or entries it decided to
    // skip after all), so stale payloads never leak into a later sync.
    return () => {
      cancelled = true;
      // Wake workers parked on the look-ahead limit so they see `cancelled` and exit.
      const listeners = prefetchTakeListeners;
      prefetchTakeListeners = [];
      listeners.forEach((notify) => notify());
      for (const { item, promise, reject } of deferred) {
        if (prefetchedPayloads.get(item.key) === promise) {
          prefetchedPayloads.delete(item.key);
        }
        // Settles any never-started entry; a no-op for those already settled.
        reject(new Error('Prefetch cancelled.'));
      }
    };
  };

  const runSyncTemplateByName = async ({
    templateName,
    entryMeta = null,
    remoteStream = DEFAULT_TEMPLATE_STREAM,
    onStatus,
    onError,
    defaultEnabled = true,
    remoteManual = false,
    syncToggleList,
    buildTemplateFilterList: buildTemplateFilterListOverride,
    buildColorFilterList: buildColorFilterListOverride,
    force = true,
    refreshUi = true,
    replaceExistingMatches = false,
  } = {}) => {
    const statusHandler = typeof onStatus === 'function' ? onStatus : autoSyncOnStatus;
    const trimmedName = String(templateName ?? '').trim();
    if (!trimmedName) {
      const errorMessage = 'Template name is required.';
      if (typeof onError === 'function') {
        onError(errorMessage);
      }
      throw new Error(errorMessage);
    }
    try {
      const normalizedStream = normalizeRemoteStream(entryMeta?.['stream'] ?? remoteStream);
      const {
        matchingTemplates,
        matchingRemoteTemplates,
        preferredTemplate,
        upToDate,
        metadataOnly,
      } = getLocalSyncState(trimmedName, normalizedStream, entryMeta);
      const existingStore = preferredTemplate?.storageKey
        ? templateManager.templatesJSON?.templates?.[preferredTemplate.storageKey]
        : null;
      const existingPalette = preferredTemplate?.colorPalette ? { ...preferredTemplate.colorPalette } : null;
      const existingRemoteManual = preferredTemplate?.remoteManual === true || existingStore?.remoteManual === true;
      const existingEnabled = matchingRemoteTemplates.length
        ? matchingRemoteTemplates.some(t => t.enabled || t.autoDisabled === true)
        : ((preferredTemplate ? (preferredTemplate.enabled || preferredTemplate.autoDisabled === true) : undefined) ?? existingStore?.enabled ?? defaultEnabled);
      if (!force && upToDate) {
        // Release a payload prefetched for it anyway, or it holds a look-ahead slot forever.
        takePrefetchedPayload(normalizedStream, trimmedName);
        if (metadataOnly) {
          let changed = false;
          for (const template of matchingRemoteTemplates) {
            const store = template?.storageKey ? templateManager.templatesJSON?.templates?.[template.storageKey] : null;
            changed = applyEntryMetadata(template, store, entryMeta) || changed;
          }
          if (changed) {
            syncMetadataDirty = true;
            if (refreshUi) {
              await templateManager.storeTemplates();
              safeCall(buildTemplateFilterListOverride ?? buildTemplateFilterList);
            }
          }
        }
        return null;
      }
      const fetchPayload = () => readTemplatePayloadFromStream({
        templateName: trimmedName,
        remoteStream: normalizedStream,
        entryMeta,
        statusHandler,
      });
      // A prefetch that failed (or was cancelled) falls back to a fresh fetch, which reports
      // its own error.
      const prefetched = takePrefetchedPayload(normalizedStream, trimmedName);
      const payload = await (prefetched ? prefetched.catch(fetchPayload) : fetchPayload());
      const templatesToReplace = replaceExistingMatches ? matchingTemplates : matchingRemoteTemplates;
      const remoteFields = {
        remoteName: trimmedName,
        remoteManual: remoteManual || existingRemoteManual,
        remoteStream: normalizedStream,
        remoteCoords: payload.coords,
        remoteUpdatedAt: payload.updatedAt,
        remoteImageUpdatedAt: payload.imageUpdatedAt,
        remoteToTop: payload.toTop,
        remoteToTopAt: payload.toTopAt,
        remoteHighlighted: payload.highlighted,
        remoteHighlightedAt: payload.highlightedAt,
        remoteOrder: payload.order,
      };
      // A new image at the same position goes into the template already there, which touches only
      // the tiles that changed. Anything else is built anew and replaces the old copies.
      const updateTarget = templatesToReplace.length === 1
        && matchingRemoteTemplates[0] === templatesToReplace[0]
        && templatesToReplace[0].displayName === trimmedName
        && Array.isArray(templatesToReplace[0].coords)
        && payload.coords.every((value, index) => value === Number(templatesToReplace[0].coords[index]))
        ? templatesToReplace[0]
        : null;
      let updated = null;
      if (updateTarget) {
        try {
          updated = await templateManager.updateTemplateImage(updateTarget, payload.file, remoteFields);
        } catch (err) {
          logSync(`Could not update "${trimmedName}" in place; rebuilding it.`, { level: 'warn', err });
        }
      }
      const created = updated ?? await templateManager.createTemplate(
        payload.file,
        trimmedName,
        payload.coords,
        {
          convertToPalette: true,
          normalizeSamplesToPalette: true,
          remote: true,
          ...remoteFields,
          enabled: preferredTemplate ? existingEnabled : defaultEnabled,
          keepOn: matchingRemoteTemplates.some((t) => t.keepOn === true),
          reuseChunksFrom: templatesToReplace,
          deferPersist: true,
          deferListRebuild: true,
          deferOverlayRefresh: true,
          suppressStatus: true,
        }
      );
      const createdStore = created?.storageKey
        ? templateManager.templatesJSON?.templates?.[created.storageKey]
        : null;
      // The image version this build normalized; see needsPaletteRebuild.
      if (created) created.remotePaletteRebuiltFor = normalizeUpdatedAt(payload.imageUpdatedAt);
      if (createdStore) createdStore.remotePaletteRebuiltFor = normalizeUpdatedAt(payload.imageUpdatedAt);
      if (!updated && created && existingPalette) {
        Object.entries(existingPalette).forEach(([rgb, metaValue]) => {
          if (created.colorPalette?.[rgb]) {
            created.colorPalette[rgb].enabled = !!metaValue?.enabled;
          }
        });
        if (createdStore) {
          createdStore.palette = created.colorPalette;
        }
      }

      for (const template of templatesToReplace) {
        if (template?.storageKey && template !== created) {
          await templateManager.deleteTemplate(template.storageKey, {
            deferPersist: true,
            deferListRebuild: true,
            suppressStatus: true,
          });
        }
      }
      if (refreshUi) {
        await templateManager.storeTemplates();
        safeCall(syncToggleList);
        // An in-place update cancels a render in flight, which may have been drawing others too.
        templateManager.createOverlayOnMapVisibleOnly(updated ? null : (created?.sortID ?? null));
        safeCall(buildTemplateFilterListOverride ?? buildTemplateFilterList);
        safeCall(buildColorFilterListOverride ?? autoSyncBuildColorFilterList);
        resetTemplateUpdateBadge();
        scheduleTemplateUpdateCheck();
      }
      return created;
    } catch (err) {
      logSync(`Failed to sync template "${trimmedName}".`, { level: 'warn', err, statusHandler });
      const errorMessage = err?.message
        ? `Failed to sync template "${trimmedName}": ${err.message}`
        : `Failed to sync template "${trimmedName}".`;
      if (typeof onError === 'function') {
        onError(errorMessage);
      }
      throw err;
    }
  };

  /** Serializing wrapper: one import per (stream, name) at a time.
   * Concurrent callers await the in-flight import instead of starting a second one, which is what
   * produced duplicate templates when the auto-update poll and a manual sync overlapped.
   */
  const syncTemplateByName = async (options = {}) => {
    const trimmedName = String(options?.templateName ?? '').trim();
    if (!trimmedName) return runSyncTemplateByName(options);
    const normalizedStream = normalizeRemoteStream(
      options?.entryMeta?.['stream'] ?? options?.remoteStream ?? DEFAULT_TEMPLATE_STREAM
    );
    const key = `${normalizedStream}:${trimmedName}`;
    const pending = inFlightTemplateImports.get(key);
    if (pending) {
      // Await the in-flight import, then re-run so this caller's own options (force, UI refresh,
      // replaceExistingMatches) still apply — by then the existence check sees the imported copy.
      try { await pending; } catch (_) {}
    }
    const run = runSyncTemplateByName(options);
    inFlightTemplateImports.set(key, run);
    try {
      return await run;
    } finally {
      if (inFlightTemplateImports.get(key) === run) inFlightTemplateImports.delete(key);
    }
  };

  /** Every local template whose name matches, regardless of stream or remote/local origin. */
  const findLocalTemplatesByName = (trimmedName) => (
    (templateManager.templatesArray ?? []).filter((template) => {
      if (!template) return false;
      const store = template.storageKey
        ? templateManager.templatesJSON?.templates?.[template.storageKey]
        : null;
      return (
        template.displayName === trimmedName
        || template.remoteName === trimmedName
        || store?.name === trimmedName
        || store?.remoteName === trimmedName
      );
    })
  );

  const importTemplateByName = (options = {}) => runTask(
    'status.task.import',
    { name: String(options?.templateName ?? '').trim() },
    () => runImportTemplateByName(options)
  );

  const runImportTemplateByName = async ({
    templateName,
    onStatus,
    onError,
    defaultEnabled = true,
    syncToggleList,
    buildTemplateFilterList: buildTemplateFilterListOverride,
    buildColorFilterList: buildColorFilterListOverride,
    refreshUi = true,
    syncExisting = false,
    remoteManual = false,
    replaceExistingMatches = false,
    onExisting,
    skipIfUnchanged = false,
  } = {}) => {
    const statusHandler = typeof onStatus === 'function' ? onStatus : autoSyncOnStatus;
    const trimmedName = String(templateName ?? '').trim();
    if (!trimmedName) {
      const errorMessage = 'Template name is required.';
      if (typeof onError === 'function') {
        onError(errorMessage);
      }
      throw new Error(errorMessage);
    }
    try {
      let payload = null;
      // The page's own template load (GM storage → importJSON) replaces templatesJSON wholesale;
      // an add that lands before it finishes is silently dropped, and a template that is already
      // stored would look missing and be downloaded again.
      await waitForImport();
      const streams = getConfiguredStreams();
      // A template with this name may already exist locally — possibly imported from a different
      // stream. Never create a second copy: update the existing one in place and warn the caller.
      const existingMatches = findLocalTemplatesByName(trimmedName);
      const existingRemoteMatch = existingMatches.find((template) => {
        const store = template?.storageKey
          ? templateManager.templatesJSON?.templates?.[template.storageKey]
          : null;
        return template?.isRemote === true || store?.remote === true;
      }) ?? null;
      if (existingMatches.length > 0) {
        replaceExistingMatches = true;
        // Always re-sync as a tracked remote template: a tracked copy must stay tracked, and a
        // detached local copy (added by an older build) has to become tracked so the author's
        // later edits on the server reach it through the update poll.
        syncExisting = true;
        const warning = existingRemoteMatch
          ? `Template "${trimmedName}" already exists — updating the existing remote template instead of creating a new one.`
          : `Template "${trimmedName}" already exists — updating the existing local copy and tracking it for remote updates.`;
        logSync(warning, { statusHandler });
        if (typeof onExisting === 'function') {
          try { onExisting({ warning, templates: existingMatches, isRemote: !!existingRemoteMatch }); } catch (_) {}
        }
      }
      // A bridge add (skipIfUnchanged) must leave a tracked copy carrying the server's timestamps.
      // The local-copy path below stores none, so the next launch's skip check had nothing to
      // compare and downloaded the image again — on every launch while the add raced the boot load.
      if (skipIfUnchanged) {
        syncExisting = true;
        remoteManual = true;
      }
      if (syncExisting) {
        let syncedTemplate = null;
        let syncedStream = null;
        // Try the stream the existing copy came from first so a same-named template in another
        // stream can't hijack it.
        const existingStream = existingRemoteMatch
          ? getRemoteTemplateStream(
            existingRemoteMatch,
            existingRemoteMatch.storageKey
              ? templateManager.templatesJSON?.templates?.[existingRemoteMatch.storageKey]
              : null
          )
          : null;
        const syncStreams = existingStream
          ? [existingStream, ...streams.filter((stream) => normalizeRemoteStream(stream) !== existingStream)]
          : streams;
        // Probing the streams in parallel first turns "N serial full import attempts, each paying
        // its own round trip to a 404" into one cheap fan-out plus a single import. Priority order
        // is preserved: the first stream in syncStreams that answers wins, exactly as the serial
        // loop below would have picked it. A probe that finds nothing falls through to that loop,
        // so a probe failure can only cost time, never correctness.
        const orderedSyncStreams = syncStreams.length > 1
          ? await (async () => {
            const probes = await Promise.all(syncStreams.map((stream) => (
              fetchManualTemplateEntry({ templateName: trimmedName, stream })
                .then((entry) => (entry ? stream : null))
                .catch(() => null)
            )));
            const owningStream = probes.find((stream) => stream !== null) ?? null;
            return owningStream
              ? [owningStream, ...syncStreams.filter((stream) => stream !== owningStream)]
              : syncStreams;
          })()
          : syncStreams;
        for (const stream of orderedSyncStreams) {
          try {
            // skipIfUnchanged: one small meta request decides whether the remote image changed;
            // an unchanged template is kept as is (no image download, no chunk rebuild, no cold
            // tileProgress) — a bridge caller may re-add the same template on every launch.
            const entryMeta = skipIfUnchanged
              ? await fetchManualTemplateEntry({ templateName: trimmedName, stream })
              : null;
            if (skipIfUnchanged && !entryMeta) continue;
            syncedTemplate = await syncTemplateByName({
              templateName: trimmedName,
              remoteStream: stream,
              entryMeta,
              onStatus,
              onError,
              defaultEnabled,
              remoteManual,
              syncToggleList,
              buildTemplateFilterList: buildTemplateFilterListOverride,
              buildColorFilterList: buildColorFilterListOverride,
              force: !skipIfUnchanged,
              refreshUi,
              replaceExistingMatches,
            });
            if (!syncedTemplate && skipIfUnchanged) {
              syncedTemplate = existingRemoteMatch ?? existingMatches[0] ?? null;
              if (syncedTemplate) {
                // The kept copy must count as added by name, like a fresh add would: a copy stored
                // as stream-listed (remoteManual false) is pruned by the next poll whenever the
                // server serves the template by name only, not in the stream's listing.
                markTemplateManual(syncedTemplate, stream);
                await templateManager.storeTemplates();
                logSync(`Template "${trimmedName}" is unchanged on stream "${stream}"; kept the loaded copy.`, { statusHandler });
              }
            }
            syncedStream = stream;
            break;
          } catch (err) {
            if (/HTTP 404/.test(String(err?.message || ''))) {
              continue;
            }
            throw err;
          }
        }
        if (!syncedTemplate) {
          throw new Error(`Template "${trimmedName}" was not found on the server.`);
        }
        if (typeof statusHandler === 'function') {
          statusHandler(`Synced "${trimmedName}" from stream "${syncedStream}" as a tracked template.`);
        }
        return syncedTemplate;
      }
      for (const stream of streams) {
        try {
          payload = await readTemplatePayloadFromStream({
            templateName: trimmedName,
            remoteStream: stream,
            statusHandler,
          });
          break;
        } catch (err) {
          if (/HTTP 404/.test(String(err?.message || ''))) {
            continue;
          }
          throw err;
        }
      }
      if (!payload) {
        throw new Error(`Template "${trimmedName}" was not found on the server.`);
      }

      const matchingTemplates = replaceExistingMatches ? findLocalTemplatesByName(trimmedName) : [];
      const preferredTemplate = matchingTemplates.find((template) => template?.enabled || template?.autoDisabled === true) ?? matchingTemplates[0] ?? null;
      const preferredStore = preferredTemplate?.storageKey
        ? templateManager.templatesJSON?.templates?.[preferredTemplate.storageKey]
        : null;
      const existingPalette = preferredTemplate?.colorPalette ? { ...preferredTemplate.colorPalette } : null;
      // autoDisabled = switched off only for being off-screen, so the user still wants it on.
      const nextEnabled = (preferredTemplate ? (preferredTemplate.enabled || preferredTemplate.autoDisabled === true) : undefined)
        ?? preferredStore?.enabled ?? defaultEnabled;

      const created = await templateManager.createTemplate(
        payload.file,
        trimmedName,
        payload.coords,
        {
          convertToPalette: true,
          normalizeSamplesToPalette: true,
          enabled: nextEnabled,
          keepOn: preferredTemplate?.keepOn === true,
        }
      );
      if (created && existingPalette) {
        Object.entries(existingPalette).forEach(([rgb, metaValue]) => {
          if (created.colorPalette?.[rgb]) {
            created.colorPalette[rgb].enabled = !!metaValue?.enabled;
          }
        });
        const createdStore = created?.storageKey
          ? templateManager.templatesJSON?.templates?.[created.storageKey]
          : null;
        if (createdStore) {
          createdStore.palette = created.colorPalette;
        }
      }
      for (const template of matchingTemplates) {
        if (template?.storageKey) {
          await templateManager.deleteTemplate(template.storageKey, {
            deferPersist: true,
            deferListRebuild: true,
            suppressStatus: true,
          });
        }
      }
      if (refreshUi) {
        if (matchingTemplates.length > 0) {
          await templateManager.storeTemplates();
        }
        safeCall(syncToggleList);
        safeCall(buildTemplateFilterListOverride ?? buildTemplateFilterList);
        safeCall(buildColorFilterListOverride ?? autoSyncBuildColorFilterList);
      }
      if (typeof statusHandler === 'function') {
        statusHandler(
          matchingTemplates.length > 0
            ? `Updated existing template "${trimmedName}" from stream "${payload.normalizedStream}".`
            : `Imported "${trimmedName}" from stream "${payload.normalizedStream}" as a local template.`
        );
      }
      return created;
    } catch (err) {
      logSync(`Failed to import template "${trimmedName}" by name.`, { level: 'warn', err, statusHandler });
      const errorMessage = err?.message
        ? `Failed to import template "${trimmedName}": ${err.message}`
        : `Failed to import template "${trimmedName}".`;
      if (typeof onError === 'function') {
        onError(errorMessage);
      }
      throw err;
    }
  };

  const runSyncTemplatesFromServer = async ({
    onStatus,
    onError,
    syncToggleList,
    buildTemplateFilterList: buildTemplateFilterListOverride,
    buildColorFilterList: buildColorFilterListOverride,
    knownManualEntries = null,
    task = null,
  } = {}) => {
    const statusHandler = typeof onStatus === 'function' ? onStatus : autoSyncOnStatus;
    try {
      logSync('Starting template sync...', { statusHandler });
      await waitForImport();
      await dedupeRemoteTemplatesOnce();
      if (typeof statusHandler === 'function') statusHandler('Syncing templates from server...');
      const streams = getConfiguredStreams();
      let importedCount = 0;
      let hasServerTemplates = false;
      // Stream listings don't depend on each other — fetch them together rather than one
      // round trip after another. Template creation below stays sequential because it mutates
      // shared manager state (sortID allocation, templatesArray).
      const streamListings = await Promise.all(
        streams.map(async (stream) => ({
          stream,
          templateItems: (await fetchTemplateListForStream(stream, 'Template list'))?.templateItems,
        }))
      );
      const listedKeys = new Set();
      const cancelPrefetches = [];
      syncMetadataDirty = false;
      try {
        const total = streamListings.reduce((sum, { templateItems }) => sum + (templateItems?.length ?? 0), 0);
        let checked = 0;
        const reportProgress = (templateName) => {
          task?.say('status.task.syncOne', { name: templateName });
          task?.step(checked++, total);
        };
        for (const { stream, templateItems } of streamListings) {
          if (!Array.isArray(templateItems) || templateItems.length === 0) {
            continue;
          }
          hasServerTemplates = true;
          if (retagMembershipStreams(templateItems, stream)) await templateManager.storeTemplates();
          await adoptLegacyLocalTemplates(templateItems, stream);
          const parsedEntries = templateItems.map((entry) => parseTemplateEntry(entry, stream));
          // Downloads for this stream run ahead while the loop below builds templates one by one.
          cancelPrefetches.push(prefetchTemplatePayloads(parsedEntries));
          for (const { entryMeta, templateName, remoteStream } of parsedEntries) {
            reportProgress(templateName);
            if (!templateName) { continue; }
            listedKeys.add(`${remoteStream}:${templateName}`);
            if (entryMeta?.['deleted'] === true) { continue; }
            const created = await syncTemplateByName({
              templateName,
              entryMeta,
              remoteStream,
              onStatus: statusHandler,
              defaultEnabled: false,
              remoteManual: false,
              force: false,
              refreshUi: false,
            });
            if (created) {
              importedCount += 1;
            }
          }
        }
        task?.say('status.task.sync');
        task?.step(total, total);
        // Templates added by name may not appear in any listing, so refresh them from their meta.
        // Their metas are independent reads, so fetch them together.
        const manualEntries = (await fetchManualTemplateEntries(
          collectUnlistedManualTemplates(listedKeys),
          { known: knownManualEntries }
        )).filter(({ entryMeta }) => !!entryMeta && entryMeta['deleted'] !== true);
        cancelPrefetches.push(prefetchTemplatePayloads(manualEntries.map(({ manual, entryMeta }) => ({
          templateName: manual.templateName,
          entryMeta,
          remoteStream: manual.stream,
        }))));
        for (const { manual, entryMeta } of manualEntries) {
          hasServerTemplates = true;
          const created = await syncTemplateByName({
            templateName: manual.templateName,
            entryMeta,
            remoteStream: manual.stream,
            onStatus: statusHandler,
            defaultEnabled: false,
            remoteManual: true,
            force: false,
            refreshUi: false,
          });
          if (created) {
            importedCount += 1;
          }
        }
      } finally {
        cancelPrefetches.forEach((cancel) => cancel());
      }
      if (!hasServerTemplates) {
        if (typeof statusHandler === 'function') statusHandler('No server templates found.');
        logSync('No server templates found.', { statusHandler });
        return 0;
      }
      if (importedCount > 0) {
        await templateManager.storeTemplates();
        safeCall(syncToggleList);
        templateManager.createOverlayOnMapVisibleOnly();
        safeCall(buildTemplateFilterListOverride ?? buildTemplateFilterList);
        safeCall(buildColorFilterListOverride ?? autoSyncBuildColorFilterList);
      } else if (syncMetadataDirty) {
        await templateManager.storeTemplates();
        safeCall(buildTemplateFilterListOverride ?? buildTemplateFilterList);
      }
      syncMetadataDirty = false;
      if (typeof statusHandler === 'function') {
        statusHandler(`Synced ${importedCount} template${importedCount === 1 ? '' : 's'}.`);
      }
      logSync(`Sync finished. Imported ${importedCount} template${importedCount === 1 ? '' : 's'}.`, { statusHandler });
      resetTemplateUpdateBadge();
      scheduleTemplateUpdateCheck();
      return importedCount;
    } catch (err) {
      logSync('Failed to sync server templates.', { level: 'warn', err, statusHandler });
      const errorMessage = err?.message
        ? `Failed to sync server templates: ${err.message}`
        : 'Failed to sync server templates.';
      if (typeof onError === 'function') {
        onError(errorMessage);
      }
      throw err;
    }
  };

  /** Serializing wrapper: full server syncs run one at a time.
   * Chained rather than dropped, so a manual sync clicked mid-auto-sync still runs (and still
   * reports its own status) — it just waits its turn, by which point there is nothing left to
   * import and it finishes immediately.
   */
  const syncTemplatesFromServer = async (options = {}) => {
    const sync = () => runTask('status.task.sync', {}, (task) => runSyncTemplatesFromServer({ ...options, task }));
    const run = serverSyncChain.then(sync, sync);
    // Keep the chain alive regardless of this run's outcome; the caller still sees the rejection.
    serverSyncChain = run.catch(() => {});
    return run;
  };

  const fetchRemoteTemplateNames = async () => {
    const url = `${templateSyncBaseUrl}/templates?stream=all`;
    const response = await gmRequestWithTimeout(url, 'json', 'Autocomplete');
    assertResponseOk(response, 'Autocomplete');
    const data = getResponseData(response, 'Autocomplete') ?? {};
    const items = Array.isArray(data) ? data : (Array.isArray(data?.['templates']) ? data['templates'] : []);
    return items
      .map((entry) => parseTemplateEntry(entry, DEFAULT_TEMPLATE_STREAM).templateName)
      .filter((name) => !!name);
  };

  /** Lists every remote template together with the stream it lives in.
   * `fetchRemoteTemplateNames` drops the stream, which callers need to fetch the image.
   * @returns {Promise<Array<{name: string, stream: string}>>} The remote template entries.
   */
  const fetchRemoteTemplateEntries = async () => {
    const url = `${templateSyncBaseUrl}/templates?stream=all`;
    const response = await gmRequestWithTimeout(url, 'json', 'Template entries');
    assertResponseOk(response, 'Template entries');
    const data = getResponseData(response, 'Template entries') ?? {};
    const items = Array.isArray(data) ? data : (Array.isArray(data?.['templates']) ? data['templates'] : []);
    const entries = [];
    for (const item of items) {
      const { templateName, remoteStream } = parseTemplateEntry(item, DEFAULT_TEMPLATE_STREAM);
      if (templateName) entries.push({ name: templateName, stream: remoteStream });
    }
    return entries;
  };

  /** Downloads a remote template's image without registering it as a map template.
   * @param {string} templateName - The remote template name.
   * @param {string} [remoteStream] - The stream the template lives in.
   * @returns {Promise<File>} The template image as a PNG file.
   */
  const fetchRemoteTemplateFile = async (templateName, remoteStream = DEFAULT_TEMPLATE_STREAM) => {
    const trimmedName = String(templateName ?? '').trim();
    if (!trimmedName) throw new Error('Template name is required.');
    const normalizedStream = normalizeRemoteStream(remoteStream);
    const label = `Template image "${trimmedName}" (${normalizedStream})`;
    const response = await gmRequestWithTimeout(
      getTemplateImageUrl(trimmedName, normalizedStream),
      'blob',
      label
    );
    assertResponseOk(response, label);
    const imageBlob = response.response;
    if (!imageBlob) throw new Error(`${label} failed: empty blob`);
    return new File([imageBlob], `${trimmedName}.png`, { type: imageBlob?.type || 'image/png' });
  };

  return {
    checkTemplateUpdates,
    importTemplateByName,
    waitForImport,
    fetchRemoteTemplateNames,
    fetchRemoteTemplateEntries,
    fetchRemoteTemplateFile,
    startTemplateUpdatePolling,
    stopTemplateUpdatePolling,
    resetTemplateUpdateBadge,
    syncTemplateByName,
    syncTemplatesFromServer
  };
}

