/**
 * Flow Novelinha Automator v3.16 — Background Service Worker
 * Adiciona modo "Testar 1 Cena", opção "Parar ao dar erro" (evita loop de uploads em caso de falha)
 * e foco da aba do Flow antes de cada envio.
 */

const FLOW_DEFAULT_URL = 'https://labs.google/fx/tools/flow';

let state = {
  isRunning: false,
  activeRunId: 0,
  activeTabId: null,
  lockedTabId: null,
  queue: [],
  settings: {},
  uploadedRefs: {},
  pendingDownloadRename: null,
  pendingById: new Map(),
  pendingByUrl: new Map(),
  networkCapturedVideos: [],
  rejectedCandidateUrls: new Set()
};

// Mantém o Service Worker MV3 acordado enquanto o content.js estiver conectado na fila
if (chrome.runtime && chrome.runtime.onConnect) {
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name === 'flow-keepalive') {
      port.onMessage.addListener(() => {});
    }
  });
}

// Captura de rede no nível do navegador (funciona 100% mesmo quando você está em OUTRA JANELA ou janela coberta!)
if (chrome.webRequest && chrome.webRequest.onHeadersReceived) {
  chrome.webRequest.onHeadersReceived.addListener(
    (details) => {
      if (!state.isRunning || !state.activeTabId || details.tabId !== state.activeTabId) return;
      if (details.statusCode < 200 || details.statusCode >= 300) return;

      const url = details.url || '';
      if (!url.startsWith('http')) return;
      if (/\.(png|jpg|jpeg|webp|gif|svg|css|js|woff2?)(\?|$)/i.test(url)) return;

      const headers = details.responseHeaders || [];
      const ctHeader = headers.find((h) => h.name && h.name.toLowerCase() === 'content-type');
      const ct = ((ctHeader && ctHeader.value) || '').toLowerCase();

      const isVideoMime = ct.startsWith('video/');
      const isVideoUrl =
        /videoplayback|\.mp4(\?|$)|mime=video|video%2fmp4/i.test(url) &&
        !ct.startsWith('image/') &&
        !ct.includes('json') &&
        !ct.includes('html');

      if (isVideoMime || isVideoUrl) {
        state.networkCapturedVideos.push({
          url,
          contentType: ct,
          ts: Date.now()
        });
        if (state.networkCapturedVideos.length > 60) {
          state.networkCapturedVideos.shift();
        }
      }
    },
    { urls: ['https://*/*'] },
    ['responseHeaders']
  );
}

function buildTargetDownloadFilename(armed, downloadItem) {
  const safeFolder = normalizeFolderKey(armed.folder);
  const rawName = (downloadItem && downloadItem.filename) || '';
  const extFromItem = rawName.match(/\.([a-z0-9]{2,5})$/i)?.[1]?.toLowerCase();
  const mime = ((downloadItem && downloadItem.mime) || '').toLowerCase();
  const defaultExt = armed.mediaType === 'image' ? 'png' : 'mp4';

  let ext = defaultExt;
  if (extFromItem && ['mp4', 'webm', 'mov', 'png', 'jpg', 'jpeg', 'webp'].includes(extFromItem)) {
    ext = extFromItem;
  } else if (mime.includes('webm')) {
    ext = 'webm';
  } else if (mime.includes('png')) {
    ext = 'png';
  } else if (mime.includes('jpeg') || mime.includes('jpg')) {
    ext = 'jpg';
  } else if (mime.includes('mp4') || mime.includes('video')) {
    ext = 'mp4';
  }

  const baseName = armed.autoRename !== false
    ? (armed.fileId || `cena_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '_')
    : `flow_${Date.now()}`;

  return `${safeFolder}/${baseName}.${ext}`;
}

function isLikelyFlowMediaDownload(downloadItem) {
  if (!downloadItem) return false;
  if (downloadItem.byExtensionId && downloadItem.byExtensionId === chrome.runtime.id) return true;
  const urlStr = `${downloadItem.url || ''} ${downloadItem.finalUrl || ''} ${downloadItem.referrer || ''} ${downloadItem.filename || ''}`.toLowerCase();
  const mime = (downloadItem.mime || '').toLowerCase();
  if (urlStr.includes('.json') || mime.includes('json')) return false;
  return (
    urlStr.includes('videoplayback') ||
    urlStr.includes('googlevideo.com') ||
    urlStr.includes('googleusercontent.com') ||
    urlStr.includes('googleapis.com') ||
    urlStr.includes('labs.google') ||
    urlStr.includes('flow.google') ||
    urlStr.startsWith('blob:') ||
    mime.startsWith('video/') ||
    mime.startsWith('image/')
  );
}

function saveArmedToSession(armed) {
  if (chrome.storage && chrome.storage.session) {
    chrome.storage.session.set({ pendingDownloadRename: armed }).catch(() => {});
  }
}

function clearArmedFromSession() {
  if (chrome.storage && chrome.storage.session) {
    chrome.storage.session.remove('pendingDownloadRename').catch(() => {});
  }
}

function applyArmedSuggestion(armed, downloadItem, suggest) {
  const targetFilename = buildTargetDownloadFilename(armed, downloadItem);
  armed.consumed = true;
  armed.captured = true;
  armed.downloadId = downloadItem.id;
  armed.finalFilename = targetFilename;
  state.pendingById.delete(downloadItem.id);
  if (armed.sourceUrl) state.pendingByUrl.delete(armed.sourceUrl);
  clearArmedFromSession();

  suggest({ filename: targetFilename, conflictAction: 'uniquify' });
}

// Intercepta e FORÇA subpasta + nome da cena para TODOS os downloads de mídia do Flow (chrome.downloads, blob: ou botão nativo!)
if (chrome.downloads && chrome.downloads.onDeterminingFilename) {
  chrome.downloads.onDeterminingFilename.addListener((downloadItem, suggest) => {
    const now = Date.now();

    // 1. Match exato por downloadId (downloads disparados pelo nosso downloadMediaFile)
    const byId = state.pendingById.get(downloadItem.id);
    if (byId && now < byId.expiresAt) {
      applyArmedSuggestion(byId, downloadItem, suggest);
      return;
    }

    // 2. Match exato por URL (caso onDeterminingFilename dispare antes do callback do downloads.download)
    const byUrl =
      (downloadItem.url && state.pendingByUrl.get(downloadItem.url)) ||
      (downloadItem.finalUrl && state.pendingByUrl.get(downloadItem.finalUrl));
    if (byUrl && now < byUrl.expiresAt) {
      applyArmedSuggestion(byUrl, downloadItem, suggest);
      return;
    }

    // 3. Match pelo slot armado em memória (somente se for mídia do Flow/extensão, nunca backup .json!)
    const armed = state.pendingDownloadRename;
    if (armed && now < armed.expiresAt && !armed.consumed && isLikelyFlowMediaDownload(downloadItem)) {
      applyArmedSuggestion(armed, downloadItem, suggest);
      return;
    }

    // 4. Fallback assíncrono caso o Service Worker tenha reiniciado entre armar e receber o arquivo
    if (chrome.storage && chrome.storage.session && isLikelyFlowMediaDownload(downloadItem)) {
      let called = false;
      const safeSuggest = (opt) => {
        if (called) return;
        called = true;
        if (opt) suggest(opt);
        else suggest();
      };
      const timer = setTimeout(() => safeSuggest(null), 1200);

      chrome.storage.session
        .get('pendingDownloadRename')
        .then((res) => {
          clearTimeout(timer);
          const saved = res && res.pendingDownloadRename;
          if (saved && Date.now() < saved.expiresAt && !saved.consumed) {
            const targetFilename = buildTargetDownloadFilename(saved, downloadItem);
            clearArmedFromSession();
            safeSuggest({ filename: targetFilename, conflictAction: 'uniquify' });
          } else {
            safeSuggest(null);
          }
        })
        .catch(() => {
          clearTimeout(timer);
          safeSuggest(null);
        });
      return true; // Mantém suggest assíncrono aberto
    }

    suggest();
  });
}

if (chrome.downloads && chrome.downloads.onCreated) {
  chrome.downloads.onCreated.addListener((downloadItem) => {
    const armed = state.pendingDownloadRename;
    if (armed && Date.now() < armed.expiresAt && !armed.captured && isLikelyFlowMediaDownload(downloadItem)) {
      armed.captured = true;
      armed.downloadId = downloadItem.id;
      state.pendingById.set(downloadItem.id, armed);
    }
  });
}

function armDownloadRename(folder, fileId, mediaType = 'video', autoRename = true, ttlMs = 60000, sourceUrl = null) {
  const safeFolder = normalizeFolderKey(folder);
  const ext = mediaType === 'image' ? 'png' : 'mp4';
  const baseName = autoRename !== false
    ? (fileId || `cena_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '_')
    : `flow_${Date.now()}`;
  const entry = {
    folder: safeFolder,
    fileId: baseName,
    mediaType,
    autoRename,
    sourceUrl: sourceUrl || null,
    expectedFilename: `${safeFolder}/${baseName}.${ext}`,
    finalFilename: null,
    downloadId: null,
    captured: false,
    consumed: false,
    expiresAt: Date.now() + ttlMs
  };
  state.pendingDownloadRename = entry;
  if (sourceUrl) {
    state.pendingByUrl.set(sourceUrl, entry);
  }
  saveArmedToSession(entry);
  return entry;
}

if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
}

chrome.action.onClicked.addListener(async (tab) => {
  try {
    if (chrome.sidePanel && chrome.sidePanel.open) {
      await chrome.sidePanel.open({ windowId: tab.windowId });
    }
  } catch (err) {
    console.error('[FlowNovelinha] Erro ao abrir Side Panel:', err);
  }
});


// ============================================================
// PROGRESSO PERSISTENTE & VERIFICAÇÃO DE CENAS JÁ GERADAS (v3.16)
// ============================================================

function normalizeFolderKey(folder) {
  return (folder || 'Novelinha_Flow')
    .replace(/\\/g, '/')
    .replace(/[^a-zA-Z0-9_\/-]/g, '_')
    .replace(/^\/+|\/+$/g, '') || 'Novelinha_Flow';
}

// Extrai IDs normalizados de um nome de arquivo (ex: "cena_12 (1).mp4" -> "cena_12", "Cena 5.mp4" -> "cena_05")
function extractFileIdsFromFilename(rawFilename) {
  const normalizedPath = String(rawFilename || '').replace(/\\/g, '/');
  const baseWithExt = normalizedPath.split('/').pop() || '';
  const withoutExt = baseWithExt.replace(/\.[a-z0-9]{2,5}$/i, '');
  // Remove sufixos de duplicata do Chrome: " (1)", " (2)"
  const cleanBase = withoutExt.replace(/\s*\(\d+\)\s*$/, '').trim();
  const ids = new Set();

  if (cleanBase) {
    ids.add(cleanBase.toLowerCase());
  }

  // Reconhece padrões "cena_1", "cena_01", "cena 12", "scene_03"
  const sceneMatch = cleanBase.match(/(?:cena|scene)[_\s-]*(\d+)/i);
  if (sceneMatch) {
    const num = parseInt(sceneMatch[1], 10);
    if (!Number.isNaN(num)) {
      ids.add(`cena_${String(num).padStart(2, '0')}`);
      ids.add(`cena_${num}`);
    }
  }

  // Reconhece arquivos puramente numéricos ("01.mp4", "12.mp4")
  const pureNum = cleanBase.match(/^(\d{1,3})$/);
  if (pureNum) {
    const num = parseInt(pureNum[1], 10);
    if (!Number.isNaN(num)) {
      ids.add(`cena_${String(num).padStart(2, '0')}`);
      ids.add(`cena_${num}`);
    }
  }

  return Array.from(ids);
}

// Consulta o histórico real de downloads do Chrome (apenas arquivos que AINDA EXISTEM no disco!)
async function scanDownloadsForFolder(folder) {
  const folderKey = normalizeFolderKey(folder).toLowerCase();
  const folderParts = folderKey.split('/').filter(Boolean);
  const lastFolderSegment = folderParts[folderParts.length - 1] || folderKey;

  return new Promise((resolve) => {
    if (!chrome.downloads || !chrome.downloads.search) {
      resolve({ existingIds: [], matchedFiles: [] });
      return;
    }

    chrome.downloads.search({ state: 'complete', exists: true, limit: 2000 }, (items) => {
      if (chrome.runtime.lastError || !Array.isArray(items)) {
        resolve({ existingIds: [], matchedFiles: [] });
        return;
      }

      const existingIds = new Set();
      const matchedFiles = [];

      for (const item of items) {
        if (!item || !item.filename || !item.exists) continue;
        const normPath = item.filename.replace(/\\/g, '/').toLowerCase();
        const inFolder =
          normPath.includes(`/${folderKey}/`) ||
          normPath.includes(`/${lastFolderSegment}/`);

        if (!inFolder) continue;
        if (!/\.(mp4|webm|mov|png|jpg|jpeg|webp)$/i.test(normPath)) continue;

        const ids = extractFileIdsFromFilename(item.filename);
        ids.forEach((id) => existingIds.add(id));
        matchedFiles.push(item.filename.replace(/\\/g, '/').split('/').pop());
      }

      resolve({
        existingIds: Array.from(existingIds),
        matchedFiles
      });
    });
  });
}

async function getSavedProgressMap() {
  const res = await chrome.storage.local.get(['projectProgress']);
  return res.projectProgress && typeof res.projectProgress === 'object' ? res.projectProgress : {};
}

async function recordCompletedScene(folder, fileId, source = 'generated') {
  if (!fileId) return;
  const folderKey = normalizeFolderKey(folder);
  const progressMap = await getSavedProgressMap();
  if (!progressMap[folderKey]) {
    progressMap[folderKey] = { completedIds: [], localFolderIds: [], updatedAt: Date.now() };
  }
  const cleanId = String(fileId).toLowerCase();
  const list = new Set(progressMap[folderKey].completedIds || []);
  list.add(cleanId);
  progressMap[folderKey].completedIds = Array.from(list);
  progressMap[folderKey].updatedAt = Date.now();
  progressMap[folderKey].lastSource = source;
  await chrome.storage.local.set({ projectProgress: progressMap });
}

async function unmarkCompletedScene(folder, fileId) {
  if (!fileId) return;
  const folderKey = normalizeFolderKey(folder);
  const progressMap = await getSavedProgressMap();
  if (!progressMap[folderKey]) return;
  const cleanId = String(fileId).toLowerCase();
  progressMap[folderKey].completedIds = (progressMap[folderKey].completedIds || []).filter((id) => id !== cleanId);
  progressMap[folderKey].localFolderIds = (progressMap[folderKey].localFolderIds || []).filter((id) => id !== cleanId);
  progressMap[folderKey].updatedAt = Date.now();
  await chrome.storage.local.set({ projectProgress: progressMap });
}

// Verifica todas as cenas já prontas combinando: Downloads no disco + Pasta Local lida + Progresso salvo
async function getKnownCompletedSet(folder) {
  const folderKey = normalizeFolderKey(folder);
  const [dlScan, progressMap] = await Promise.all([
    scanDownloadsForFolder(folderKey),
    getSavedProgressMap()
  ]);

  const savedEntry = progressMap[folderKey] || { completedIds: [], localFolderIds: [] };
  const downloadSet = new Set(dlScan.existingIds || []);
  const localSet = new Set(savedEntry.localFolderIds || []);
  const savedSet = new Set(savedEntry.completedIds || []);

  const combined = new Set([...downloadSet, ...localSet, ...savedSet]);
  return {
    folderKey,
    combined,
    downloadSet,
    localSet,
    savedSet,
    matchedFiles: dlScan.matchedFiles || []
  };
}

function isTaskAlreadyDone(task, knownSets) {
  if (!task || !task.fileId) return { done: false, source: null };
  const fid = String(task.fileId).toLowerCase();
  const numMatch = fid.match(/(\d+)/);
  const altId = numMatch ? `cena_${String(parseInt(numMatch[1], 10)).padStart(2, '0')}` : '';

  if (knownSets.downloadSet.has(fid) || (altId && knownSets.downloadSet.has(altId))) {
    return { done: true, source: 'No disco' };
  }
  if (knownSets.localSet.has(fid) || (altId && knownSets.localSet.has(altId))) {
    return { done: true, source: 'Pasta local' };
  }
  if (knownSets.savedSet.has(fid) || (altId && knownSets.savedSet.has(altId))) {
    return { done: true, source: 'Salvo' };
  }
  return { done: false, source: null };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}


function suavizarPromptLocal(promptText, tentativa) {
  let texto = String(promptText || '');
  const subs = [
    [/\b(looking like|resembling|face of|estilo de rosto de|parecido com)\s+[A-ZÀ-Ú][a-zà-ú]+(?:\s+[A-ZÀ-Ú][a-zà-ú]+){0,2}/gi, 'an original fictional character'],
    [/\b(revolver|pistol|pistols|gun|guns|firearm|firearms|rifle|rifles|shotgun|machete|knife|knives|blade|blades|dagger|sword|weapon|weapons|holster|ammunition|grenade|explosive)\b/gi, 'vintage brass lantern'],
    [/\b(violent confrontation|violent fight|physical fight|brutal attack)\b/gi, 'tense dramatic conversation'],
    [/\b(angry|furious|enraged|wrathful)\b/gi, 'serious'],
    [/\b(threatening|menacing|intimidating|hostile)\b/gi, 'tense'],
    [/\b(screaming|yelling|shouting)\b/gi, 'speaking firmly'],
    [/\b(violent|brutal|aggressive|vicious)\b/gi, 'intense dramatic'],
    [/\b(blood|bloodshed|bleeding|gore|wound|wounded)\b/gi, 'dramatic shadow']
  ];
  for (const [rx, rep] of subs) {
    texto = texto.replace(rx, rep);
  }
  if (!/original fictional character faces only/i.test(texto)) {
    texto += ' Original fictional character faces only, hands clearly visible in natural expressive poses.';
  }
  if (tentativa >= 2 && !/calm cinematic lighting/i.test(texto)) {
    texto += ' Calm cinematic lighting, peaceful dramatic storytelling without any violence.';
  }
  return texto;
}

function getRandomDelaySec(minSec, maxSec) {
  const lo = Math.max(1, Number(minSec) || 4);
  const hi = Math.max(lo, Number(maxSec) || 10);
  return Math.floor(Math.random() * (hi - lo + 1)) + lo;
}

function addLog(level, message) {
  const entry = { level, message, timestamp: Date.now() };
  chrome.storage.local.get(['logs'], (res) => {
    const logs = res.logs || [];
    logs.push(entry);
    if (logs.length > 400) logs.splice(0, logs.length - 400);
    chrome.storage.local.set({ logs });
  });
  chrome.runtime.sendMessage({ type: 'LOG', data: entry }).catch(() => {});
}

function broadcastState(progressData = null) {
  chrome.storage.local.set({
    queue: state.queue,
    isRunning: state.isRunning
  });
  chrome.runtime
    .sendMessage({
      type: 'STATE_SYNC',
      data: {
        isRunning: state.isRunning,
        queue: state.queue,
        progress: progressData
      }
    })
    .catch(() => {});
}

function isLikelyFlowTab(tab) {
  if (!tab || !tab.url) return false;
  const url = tab.url.toLowerCase();
  const title = (tab.title || '').toLowerCase();
  if (!url.startsWith('http://') && !url.startsWith('https://')) return false;

  if (
    /labs\.google|flow\.google|aitestkitchen\.withgoogle\.com|withgoogle\.com/i.test(url) ||
    /google\.com\/.*(flow|fx|video-fx|veo|whisk)/i.test(url)
  ) {
    return true;
  }
  if (url.includes('google') && title.includes('flow')) {
    return true;
  }
  return false;
}

async function getCurrentActiveWebTab() {
  const queries = [
    { active: true, currentWindow: true },
    { active: true, lastFocusedWindow: true }
  ];
  for (const q of queries) {
    try {
      const tabs = await chrome.tabs.query(q);
      const valid = tabs.find((t) => t && t.url && /^https?:\/\//i.test(t.url));
      if (valid) return valid;
    } catch (_) {}
  }
  return null;
}

async function getActiveFlowTab() {
  if (state.lockedTabId) {
    try {
      const locked = await chrome.tabs.get(state.lockedTabId);
      if (locked && locked.url && /^https?:\/\//i.test(locked.url)) {
        return locked;
      }
    } catch (_) {
      state.lockedTabId = null;
    }
  }

  const activeTab = await getCurrentActiveWebTab();
  if (isLikelyFlowTab(activeTab)) {
    return activeTab;
  }

  try {
    const allTabs = await chrome.tabs.query({});
    const matched = allTabs.find(isLikelyFlowTab);
    if (matched) return matched;
  } catch (_) {}

  if (activeTab && /google/i.test(activeTab.url)) {
    try {
      const probe = await chrome.tabs.sendMessage(activeTab.id, { type: 'PING' });
      if (probe && probe.success && probe.looksLikeFlow) {
        return activeTab;
      }
    } catch (_) {}
  }

  return null;
}

async function ensureContentScript(tabId) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await Promise.race([
        chrome.tabs.sendMessage(tabId, { type: 'PING' }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Ping timeout')), 1500))
      ]);
      if (res && res.success && res.version === '3.16') {
        return true;
      }
    } catch (_) {
      await sleep(250);
    }
  }

  addLog('info', 'Injetando content script v3.16 na aba do Google Flow...');
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: false },
    files: ['content.js']
  });
  await sleep(800);
  return true;
}

async function sendToTab(tabId, payload) {
  return await chrome.tabs.sendMessage(tabId, payload);
}

async function sendToTabWithTimeout(tabId, payload, timeoutMs = 18000) {
  return await Promise.race([
    chrome.tabs.sendMessage(tabId, payload),
    new Promise((_, reject) => setTimeout(() => reject(new Error('TAB_CHECK_TIMEOUT')), timeoutMs))
  ]);
}

async function setPageFloatingStop(visible, label = '') {
  if (!state.activeTabId) return;
  try {
    await sendToTabWithTimeout(
      state.activeTabId,
      { type: 'SET_FLOATING_STOP', data: { visible, label } },
      4000
    );
  } catch (_) {}
}

async function setTabBackgroundMode(tabId, enabled, waitingVideo = false) {
  if (!tabId) return;
  try {
    await chrome.tabs.update(tabId, { autoDiscardable: !enabled });
  } catch (_) {}
  try {
    await sendToTabWithTimeout(
      tabId,
      { type: 'SET_BACKGROUND_MODE', data: { enabled, waitingVideo } },
      4000
    );
  } catch (_) {}
}

// Verifica rapidamente se uma URL candidata vinda de JSON da API realmente aponta para um vídeo (evita baixar thumbnail!)
async function isConfirmedVideoUrl(url) {
  if (!url || !url.startsWith('http')) return false;
  if (/videoplayback|\.mp4(\?|$)|mime=video/i.test(url)) return true;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const resp = await fetch(url, { method: 'HEAD', signal: ctrl.signal });
    clearTimeout(timer);
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (ct.startsWith('video/')) return true;
    if (ct.startsWith('image/') || ct.includes('text/') || ct.includes('json')) return false;
    // Se servidor não suportar HEAD (405), testa 1 byte via Range
    if (resp.status === 405 || resp.status === 403) {
      const ctrl2 = new AbortController();
      const timer2 = setTimeout(() => ctrl2.abort(), 5000);
      const r2 = await fetch(url, { headers: { Range: 'bytes=0-1' }, signal: ctrl2.signal });
      clearTimeout(timer2);
      const ct2 = (r2.headers.get('content-type') || '').toLowerCase();
      return ct2.startsWith('video/');
    }
    return false;
  } catch (_) {
    return false;
  }
}

async function downloadMediaFile(url, folder, fileId, mediaType, autoRename) {
  const safeFolder = normalizeFolderKey(folder);
  const ext = mediaType === 'image' ? 'png' : 'mp4';
  const baseName = autoRename
    ? (fileId || `midia_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '_')
    : `flow_${Date.now()}`;
  const filename = `${safeFolder}/${baseName}.${ext}`;

  // CRUCIAL (v3.16): Arma o interceptador onDeterminingFilename ANTES de chamar chrome.downloads.download!
  // Isso impede que redirecionamentos do Google (videoplayback) sobrescrevam o nome ou ignorem a subpasta.
  const armed = armDownloadRename(safeFolder, baseName, mediaType, autoRename, 60000, url);

  const startRes = await new Promise((resolve) => {
    chrome.downloads.download(
      {
        url,
        filename,
        conflictAction: 'uniquify',
        saveAs: false
      },
      (downloadId) => {
        if (chrome.runtime.lastError || typeof downloadId !== 'number') {
          resolve({ success: false, error: chrome.runtime.lastError?.message || 'Falha ao iniciar download' });
        } else {
          armed.downloadId = downloadId;
          state.pendingById.set(downloadId, armed);
          resolve({ success: true, downloadId, filename });
        }
      }
    );
  });

  if (!startRes.success) return startRes;

  // Aguarda até 2s para confirmar status e verificar o caminho REAL escolhido pelo Chrome
  await sleep(1500);
  const check = await new Promise((resolve) => {
    chrome.downloads.search({ id: startRes.downloadId }, (items) => {
      resolve(Array.isArray(items) && items[0] ? items[0] : null);
    });
  });

  if (check && check.state === 'interrupted') {
    return {
      success: false,
      error: `Download interrompido (${check.error || 'erro de rede/permissão'})`
    };
  }

  const actualPath = check && check.filename ? check.filename.replace(/\\/g, '/') : '';
  if (actualPath) {
    const lowerPath = actualPath.toLowerCase();
    const expectedFolderLower = safeFolder.toLowerCase();
    if (!lowerPath.includes(`/${expectedFolderLower}/`) || lowerPath.endsWith('/videoplayback')) {
      addLog(
        'warning',
        `Aviso: o Chrome salvou em "${actualPath}". Se você tiver outra extensão do Flow (ex: Auto Flow) instalada ou "Perguntar onde salvar" ativado no Chrome, desative para não sobrescrever a pasta.`
      );
    }
    return { success: true, downloadId: startRes.downloadId, filename: actualPath };
  }

  return startRes;
}

async function runQueue(runId, maxTasks = 0) {
  addLog('info', `Iniciando fila v3.16${maxTasks === 1 ? ' (MODO TESTE: 1 cena)' : ''} — Modo: ${state.settings.mode}`);

  let tab = await getActiveFlowTab();
  if (!tab) {
    const active = await getCurrentActiveWebTab();
    if (active && /google/i.test(active.url || '')) {
      tab = active;
    }
  }

  if (!tab) {
    addLog('error', 'Nenhuma aba do Google Flow encontrada. Abra o Flow ou clique no selo no topo para fixar a aba.');
    state.isRunning = false;
    broadcastState({ current: 0, total: state.queue.length, label: 'Aba do Flow não encontrada' });
    return;
  }

  state.activeTabId = tab.id;
  await chrome.tabs.update(tab.id, { active: true }).catch(() => {});

  try {
    await ensureContentScript(state.activeTabId);
  } catch (err) {
    addLog('error', `Falha ao conectar com a aba (${tab.url}): ${err.message}. Recarregue a aba (F5).`);
    state.isRunning = false;
    broadcastState();
    return;
  }

  const useBgMode = state.settings.backgroundMode !== false;
  await sendToTab(state.activeTabId, { type: 'RESET_SESSION' }).catch(() => {});
  await setTabBackgroundMode(state.activeTabId, useBgMode, false);
  await setPageFloatingStop(true, 'Automação iniciada...');
  if (useBgMode) {
    addLog('info', '🌙 Modo em segundo plano ATIVO (você pode usar outra janela sem pausar o Flow).');
  }

  // Pré-voo automático: verifica cenas já existentes em Downloads / Pasta Local / Progresso salvo
  const skipExisting = state.settings.skipExistingScenes !== false;
  if (skipExisting) {
    const known = await getKnownCompletedSet(state.settings.downloadFolder);
    let skippedPreCount = 0;
    for (const item of state.queue) {
      if (item.status === 'completed' || item.forceRegenerate) continue;
      const check = isTaskAlreadyDone(item, known);
      if (check.done) {
        item.status = 'completed';
        item.error = null;
        item.completedSource = check.source;
        skippedPreCount++;
      }
    }
    if (skippedPreCount > 0) {
      addLog('success', `[Verificação Automática] ${skippedPreCount} cena(s) já existente(s) marcada(s) como concluída(s) — pulando sem gastar créditos!`);
      broadcastState({ current: 0, total: state.queue.length, label: `${skippedPreCount} cena(s) já pronta(s) pulada(s)` });
    }
  }

  let pendingIndices = state.queue
    .map((item, idx) => ({ item, idx }))
    .filter(({ item }) => item.status !== 'completed');

  if (maxTasks > 0) {
    pendingIndices = pendingIndices.slice(0, maxTasks);
  }

  if (pendingIndices.length === 0) {
    addLog('warning', 'Todos os itens da fila já estão concluídos.');
    state.isRunning = false;
    broadcastState();
    return;
  }

  const firstItem = pendingIndices[0].item;
  const isFirstImage = firstItem.mode === 'create-image';
  addLog('info', `Verificando configurações no Flow (${firstItem.mode} | ${isFirstImage ? state.settings.imageModel : state.settings.videoModel})...`);

  try {
    const applyRes = await sendToTab(state.activeTabId, {
      type: 'APPLY_SETTINGS',
      data: {
        mode: firstItem.mode || state.settings.mode,
        settings: state.settings
      }
    });
    if (applyRes && applyRes.logs) {
      applyRes.logs.forEach((l) => addLog(l.level || 'info', l.text));
    }
    if (applyRes && !applyRes.success) {
      addLog('error', applyRes.error || 'Falha ao configurar o modelo no Flow.');
      state.isRunning = false;
      await setPageFloatingStop(false);
      broadcastState({ current: 0, total: pendingIndices.length, label: 'Bloqueado na configuração' });
      return;
    }
  } catch (err) {
    addLog('warning', `Aviso ao aplicar configurações iniciais: ${err.message}`);
  }

  const imageFallbackOrder = ['Nano Banana Pro', 'Nano Banana 2', 'Nano Banana', 'Imagen 4'];
  let currentFallbackIdx = Math.max(0, imageFallbackOrder.indexOf(state.settings.imageModel || 'Nano Banana Pro'));

  for (let p = 0; p < pendingIndices.length; p++) {
    if (!state.isRunning || state.activeRunId !== runId) {
      addLog('warning', 'Execução interrompida pelo usuário.');
      break;
    }

    const { idx } = pendingIndices[p];
    const task = state.queue[idx];
    const isImageTask = task.mode === 'create-image';

    task.status = 'processing';
    task.error = null;

    // Monta lista exata das fotos dos personagens desta cena (máximo 3, na ordem exata da cena)
    const refFiles = [];
    if (!isImageTask && state.settings.attachRefImages && Array.isArray(task.attachRefs)) {
      for (const key of task.attachRefs.slice(0, 3)) {
        if (state.uploadedRefs && state.uploadedRefs[key]) {
          refFiles.push({
            key,
            name: `${key.replace(/[^a-z0-9_]/gi, '_')}.png`,
            dataUrl: state.uploadedRefs[key]
          });
        }
      }
    }

    const charsSummary = (task.charLabels && task.charLabels.length > 0) ? task.charLabels.join(', ') : 'sem personagens';
    broadcastState({
      current: p + 1,
      total: pendingIndices.length,
      label: `Preparando ${task.label} (${refFiles.length} foto(s): ${charsSummary})...`
    });
    addLog('info', `--- [${p + 1}/${pendingIndices.length}] ${task.label} | Fotos: [${refFiles.map((r) => r.name).join(', ') || 'nenhuma'}] ---`);
    await setPageFloatingStop(true, `[${p + 1}/${pendingIndices.length}] ${task.label}`);

    let taskSucceeded = false;
    let attempts = 0;
    const maxAttempts = isImageTask && state.settings.imageFallback ? imageFallbackOrder.length : 3;

    while (!taskSucceeded && attempts < maxAttempts) {
      if (!state.isRunning || state.activeRunId !== runId) break;
      attempts++;

      try {
        const snapRes = await sendToTab(state.activeTabId, {
          type: 'SNAPSHOT_MEDIA',
          data: { mediaType: isImageTask ? 'image' : 'video' }
        });

        const execRes = await sendToTab(state.activeTabId, {
          type: 'EXECUTE_TASK',
          data: {
            task,
            refFiles,
            settings: state.settings
          }
        });

        if (execRes && execRes.logs) {
          execRes.logs.forEach((l) => addLog(l.level || 'info', l.text));
        }

        if (execRes && execRes.aborted) {
          throw new Error('USER_STOPPED');
        }

        if (!execRes || !execRes.success) {
          const errMsg = (execRes && execRes.error) || 'Falha ao enviar prompt.';
          if (execRes && execRes.fatal) {
            task.status = 'error';
            task.error = errMsg;
            addLog('error', errMsg);
            state.isRunning = false;
            await setPageFloatingStop(false);
            broadcastState({ current: p + 1, total: pendingIndices.length, label: 'Interrompido (Erro Crítico)' });
            return;
          }
          throw new Error(errMsg);
        }

        // Combina baseline pré e pós-upload para ignorar exatamente as fotos de referência recém-subidas
        const postBase = execRes.postUploadBaseline || {};
        const baselineUrls = Array.from(new Set([...((snapRes && snapRes.videoUrls) || (snapRes && snapRes.urls) || []), ...(postBase.videoUrls || [])]));
        const baselinePosters = Array.from(new Set([...((snapRes && snapRes.posterUrls) || []), ...(postBase.posterUrls || [])]));

        addLog('success', `Envio CONFIRMADO para ${task.label}! Aguardando renderização...`);

        const timeoutMs = Math.max(60, Number(state.settings.timeoutSec) || 300) * 1000;
        const waitStart = Date.now();
        const baselineUrlSet = new Set(baselineUrls);
        state.networkCapturedVideos = [];
        state.rejectedCandidateUrls.clear();
        if (useBgMode && !isImageTask) {
          await setTabBackgroundMode(state.activeTabId, true, true);
        }

        let newMediaUrl = null;
        let alreadyDownloaded = false;
        let downloadedFilename = null;

        const downloadMeta = {
          folder: state.settings.downloadFolder || 'Novelinha_Flow',
          fileId: task.fileId,
          autoRename: state.settings.autoRename !== false,
          autoDownload: state.settings.autoDownload !== false
        };

        while (Date.now() - waitStart < timeoutMs) {
          if (!state.isRunning || state.activeRunId !== runId) {
            throw new Error('USER_STOPPED');
          }

          await sleep(4000);
          const elapsed = Math.floor((Date.now() - waitStart) / 1000);

          broadcastState({
            current: p + 1,
            total: pendingIndices.length,
            label: `Renderizando ${task.label} (${elapsed}s)...`
          });

          // 1. Checa primeiro se o webRequest (nível de rede do Chrome) já interceptou o vídeo pronto em segundo plano!
          if (!isImageTask && state.networkCapturedVideos.length > 0) {
            const netHit = state.networkCapturedVideos
              .slice()
              .reverse()
              .find((entry) => entry.ts >= waitStart - 1500 && !baselineUrlSet.has(entry.url) && !state.rejectedCandidateUrls.has(entry.url));
            if (netHit) {
              newMediaUrl = netHit.url;
              addLog('success', `Vídeo capturado em segundo plano pela rede (${netHit.contentType || 'video/mp4'}) em ${elapsed}s!`);
              break;
            }
          }

          // 2. Checa status na aba com timeout de 18s (nunca congela se o Chrome desacelerar a aba oculta!)
          let statusRes = null;
          try {
            statusRes = await sendToTabWithTimeout(
              state.activeTabId,
              {
                type: 'CHECK_MEDIA_STATUS',
                data: {
                  mediaType: isImageTask ? 'image' : 'video',
                  baselineUrls,
                  baselinePosters,
                  forceDeepScan: false,
                  downloadMeta
                }
              },
              18000
            );
          } catch (tabErr) {
            if (tabErr.message === 'TAB_CHECK_TIMEOUT') {
              addLog('info', `Aba em segundo plano respondeu lento (${elapsed}s); mantendo monitoramento de rede...`);
              continue;
            }
            throw tabErr;
          }

          if (statusRes && statusRes.status === 'completed' && (statusRes.mediaUrl || statusRes.alreadyDownloaded)) {
            newMediaUrl = statusRes.mediaUrl || null;
            alreadyDownloaded = Boolean(statusRes.alreadyDownloaded);
            downloadedFilename = statusRes.filename || null;
            addLog('info', `Mídia detectada via ${statusRes.method || 'DOM'} em ${elapsed}s.`);
            break;
          }

          // Candidato vindo da resposta JSON do MAIN world bridge -> valida se é realmente vídeo!
          if (statusRes && statusRes.status === 'candidate_url' && statusRes.mediaUrl && !state.rejectedCandidateUrls.has(statusRes.mediaUrl)) {
            const validVid = await isConfirmedVideoUrl(statusRes.mediaUrl);
            if (validVid) {
              newMediaUrl = statusRes.mediaUrl;
              addLog('success', `Vídeo confirmado via API em segundo plano (${statusRes.method || 'bridge'}) em ${elapsed}s!`);
              break;
            } else {
              state.rejectedCandidateUrls.add(statusRes.mediaUrl);
            }
          }

          if (statusRes && statusRes.status === 'policy_block') {
            throw new Error(`POLICY_BLOCK: ${statusRes.error || 'Bloqueio de política no Flow'}`);
          }

          if (statusRes && statusRes.status === 'no_credits') {
            throw new Error(`NO_CREDITS: ${statusRes.error || 'Sem créditos no Flow'}`);
          }

          if (statusRes && statusRes.status === 'error') {
            throw new Error(`MODEL_ERROR: ${statusRes.error || 'Erro detectado no Flow'}`);
          }
        }

        // Varredura profunda final antes de desistir por timeout
        if (!newMediaUrl && !alreadyDownloaded && state.isRunning && state.activeRunId === runId) {
          addLog('info', `Executando varredura profunda final no topo da grade para ${task.label}...`);
          const finalRes = await sendToTab(state.activeTabId, {
            type: 'CHECK_MEDIA_STATUS',
            data: {
              mediaType: isImageTask ? 'image' : 'video',
              baselineUrls,
              baselinePosters,
              forceDeepScan: true,
              downloadMeta
            }
          }).catch(() => null);
          if (finalRes && finalRes.status === 'completed' && (finalRes.mediaUrl || finalRes.alreadyDownloaded)) {
            newMediaUrl = finalRes.mediaUrl || null;
            alreadyDownloaded = Boolean(finalRes.alreadyDownloaded);
            downloadedFilename = finalRes.filename || null;
            addLog('success', `Mídia recuperada na varredura final (${finalRes.method || 'deep-scan'})!`);
          }
        }

        if (!newMediaUrl && !alreadyDownloaded) {
          throw new Error(`Tempo limite (${Math.round(timeoutMs / 1000)}s) esgotado. Se o vídeo já apareceu no topo do Flow, clique em "⬇ Capturar" na cena para baixar SEM gastar créditos!`);
        }

        addLog('success', `Mídia concluída para ${task.label}!`);

        if (state.settings.autoDownload) {
          if (alreadyDownloaded) {
            addLog('success', `Baixado via botão nativo do Flow: ${downloadedFilename || task.fileId}`);
          } else if (newMediaUrl && newMediaUrl.startsWith('http')) {
            const dl = await downloadMediaFile(
              newMediaUrl,
              state.settings.downloadFolder,
              task.fileId,
              isImageTask ? 'image' : 'video',
              state.settings.autoRename !== false
            );
            if (dl.success) {
              addLog('success', `Baixado: ${dl.filename}`);
            } else {
              addLog('warning', `chrome.downloads falhou (${dl.error}). Tentando download via Blob autenticado na aba...`);
              armDownloadRename(
                state.settings.downloadFolder,
                task.fileId,
                isImageTask ? 'image' : 'video',
                state.settings.autoRename !== false
              );
              const pageDl = await sendToTab(state.activeTabId, {
                type: 'TRIGGER_PAGE_DOWNLOAD',
                data: { mediaUrl: newMediaUrl, fileId: task.fileId, mediaType: isImageTask ? 'image' : 'video' }
              }).catch(() => ({ success: false }));

              if (pageDl && pageDl.success) {
                addLog('success', `Baixado via Blob na pasta ${state.settings.downloadFolder}: ${task.fileId}`);
              } else {
                addLog('warning', `Blob bloqueado por CORS. Acionando botão Download nativo do card com renomeação automática...`);
                const nativeCap = await sendToTab(state.activeTabId, {
                  type: 'CAPTURE_LATEST_MEDIA',
                  data: {
                    mediaType: isImageTask ? 'image' : 'video',
                    downloadMeta,
                    preferNativeButton: true
                  }
                }).catch(() => null);
                if (nativeCap && nativeCap.alreadyDownloaded) {
                  addLog('success', `Baixado via menu nativo do Flow: ${nativeCap.filename || task.fileId}`);
                } else {
                  addLog('error', `Não foi possível baixar automaticamente ${task.fileId}. Use "⬇ Capturar" no card da cena.`);
                }
              }
            }
          } else if (newMediaUrl) {
            armDownloadRename(
              state.settings.downloadFolder,
              task.fileId,
              isImageTask ? 'image' : 'video',
              state.settings.autoRename !== false
            );
            await sendToTab(state.activeTabId, {
              type: 'TRIGGER_PAGE_DOWNLOAD',
              data: { mediaUrl: newMediaUrl, fileId: task.fileId, mediaType: isImageTask ? 'image' : 'video' }
            });
            addLog('success', `Download acionado na aba: ${task.fileId}`);
          }
        }

        if (useBgMode) await setTabBackgroundMode(state.activeTabId, true, false);
        task.status = 'completed';
        task.forceRegenerate = false;
        task.completedSource = 'Gerado';
        taskSucceeded = true;
        await recordCompletedScene(state.settings.downloadFolder, task.fileId, 'generated');
        broadcastState({
          current: p + 1,
          total: pendingIndices.length,
          label: `Concluído: ${task.label}`
        });
      } catch (err) {
        if (err.message === 'USER_STOPPED') {
          task.status = 'pending';
          break;
        }

        if (err.message.startsWith('POLICY_BLOCK:') && attempts < maxAttempts) {
          task.prompt = suavizarPromptLocal(task.prompt, attempts);
          task.id = `${task.fileId}_retry${attempts}_${Date.now()}`;
          addLog('warning', `[Auto-Retry ${attempts}/${maxAttempts - 1}] Bloqueio de política detectado. Prompt suavizado automaticamente para nova tentativa...`);
          broadcastState({
            current: p + 1,
            total: pendingIndices.length,
            label: `Auto-Retry (${attempts}) suavizando ${task.label}...`
          });
          await sleep(2500);
          continue;
        }

        if (isImageTask && state.settings.imageFallback && currentFallbackIdx < imageFallbackOrder.length - 1) {
          currentFallbackIdx++;
          const nextModel = imageFallbackOrder[currentFallbackIdx];
          state.settings.imageModel = nextModel;
          addLog('warning', `${err.message}. Trocando modelo de imagem para ${nextModel} e tentando novamente...`);
          await sendToTab(state.activeTabId, {
            type: 'APPLY_SETTINGS',
            data: { mode: 'create-image', settings: state.settings, force: true }
          }).catch(() => {});
          await sleep(2000);
          continue;
        }

        if (!isImageTask) {
          attempts = maxAttempts;
        }

        task.status = 'error';
        task.error = err.message;
        addLog('error', `Erro em ${task.label}: ${err.message}`);
        broadcastState({
          current: p + 1,
          total: pendingIndices.length,
          label: `Erro em ${task.label}`
        });

        // Se stopOnError estiver ativado (padrão), interrompe a fila para não desperdiçar uploads!
        if (state.settings.stopOnError !== false) {
          addLog('warning', 'Fila pausada automaticamente por segurança (opção "Parar fila se ocorrer erro").');
          state.isRunning = false;
          await setPageFloatingStop(false);
          broadcastState({
            current: p + 1,
            total: pendingIndices.length,
            label: `Pausado por erro em ${task.label}`
          });
          return;
        }
        break;
      }
    }

    if (state.isRunning && state.activeRunId === runId && p < pendingIndices.length - 1) {
      const waitSec = getRandomDelaySec(state.settings.delayMin, state.settings.delayMax);
      addLog('info', `Aguardando ${waitSec}s antes da próxima cena...`);
      for (let s = 0; s < waitSec; s++) {
        if (!state.isRunning || state.activeRunId !== runId) break;
        await sleep(1000);
      }
    }
  }

  await setTabBackgroundMode(state.activeTabId, false, false);
  await setPageFloatingStop(false);
  if (state.activeRunId === runId) {
    state.isRunning = false;
    addLog('success', maxTasks === 1 ? 'Teste de 1 cena finalizado!' : 'Processamento da fila finalizado.');
    broadcastState({ current: pendingIndices.length, total: pendingIndices.length, label: maxTasks === 1 ? 'Teste concluído!' : 'Fila finalizada!' });
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.type) {
    case 'START_QUEUE': {
      if (state.isRunning) {
        sendResponse({ success: false, error: 'A fila já está em execução.' });
        return true;
      }
      const runId = Date.now();
      state.isRunning = true;
      state.activeRunId = runId;
      state.queue = message.data.queue || [];
      state.settings = message.data.settings || {};
      state.uploadedRefs = message.data.uploadedRefs || {};

      broadcastState({ current: 0, total: state.queue.length, label: 'Iniciando...' });
      runQueue(runId, Number(message.data.maxTasks) || 0);
      sendResponse({ success: true });
      return true;
    }

    case 'STOP_QUEUE': {
      state.isRunning = false;
      state.activeRunId = 0;
      state.queue.forEach((item) => {
        if (item.status === 'processing') item.status = 'pending';
      });
      if (state.activeTabId) {
        setTabBackgroundMode(state.activeTabId, false, false);
        sendToTab(state.activeTabId, { type: 'ABORT_TASK' }).catch(() => {});
      }
      addLog('warning', 'Automação parada imediatamente pelo usuário.');
      broadcastState({ current: 0, total: state.queue.length, label: 'Parado pelo usuário' });
      sendResponse({ success: true });
      return true;
    }

    case 'LOCK_CURRENT_TAB': {
      (async () => {
        const active = await getCurrentActiveWebTab();
        if (!active) {
          sendResponse({ success: false, error: 'Nenhuma aba web ativa encontrada.' });
          return;
        }
        state.lockedTabId = active.id;
        addLog('success', `Aba fixada manualmente: ${active.url}`);
        sendResponse({ success: true, url: active.url, title: active.title });
      })();
      return true;
    }

    case 'SCAN_CHARACTERS': {
      (async () => {
        try {
          const tab = (await getActiveFlowTab()) || (await getCurrentActiveWebTab());
          if (!tab) return sendResponse({ success: false, error: 'Abra a aba do Google Flow primeiro.' });
          await ensureContentScript(tab.id);
          const res = await sendToTab(tab.id, { type: 'SCAN_CHARACTERS' });
          sendResponse(res || { success: false, error: 'Sem resposta da página.' });
        } catch (e) {
          sendResponse({ success: false, error: e.message });
        }
      })();
      return true;
    }

    case 'INSPECT_UI': {
      (async () => {
        try {
          const tab = (await getActiveFlowTab()) || (await getCurrentActiveWebTab());
          if (!tab) return sendResponse({ success: false, error: 'Nenhuma aba ativa encontrada.' });
          await ensureContentScript(tab.id);
          const res = await sendToTab(tab.id, { type: 'INSPECT_UI' });
          sendResponse(res || { success: false, error: 'Sem resposta da página.' });
        } catch (e) {
          sendResponse({ success: false, error: e.message });
        }
      })();
      return true;
    }

    case 'CHECK_FLOW_CONNECTION': {
      (async () => {
        const tab = await getActiveFlowTab();
        if (tab) {
          sendResponse({ connected: true, url: tab.url, title: tab.title || '' });
          return;
        }
        const active = await getCurrentActiveWebTab();
        sendResponse({
          connected: false,
          activeUrl: active ? active.url : '',
          activeTitle: active ? active.title : ''
        });
      })();
      return true;
    }

    case 'OPEN_FLOW_TAB': {
      (async () => {
        const existing = await getActiveFlowTab();
        if (existing) {
          await chrome.tabs.update(existing.id, { active: true });
          await chrome.windows.update(existing.windowId, { focused: true });
        } else {
          await chrome.tabs.create({ url: FLOW_DEFAULT_URL, active: true });
        }
        sendResponse({ success: true });
      })();
      return true;
    }

    case 'ARM_DOWNLOAD_RENAME': {
      const { folder, fileId, mediaType, autoRename } = message.data || {};
      const armed = armDownloadRename(
        folder || state.settings.downloadFolder || 'Novelinha_Flow',
        fileId,
        mediaType || 'video',
        autoRename !== false
      );
      sendResponse({ success: true, expectedFilename: armed.expectedFilename });
      return false;
    }

    case 'CHECK_ARMED_DOWNLOAD': {
      const armed = state.pendingDownloadRename;
      sendResponse({
        captured: Boolean(armed && armed.captured),
        filename: armed ? (armed.finalFilename || armed.expectedFilename) : null
      });
      return false;
    }

    case 'CAPTURE_EXISTING_MEDIA': {
      (async () => {
        try {
          const tab = (await getActiveFlowTab()) || (await getCurrentActiveWebTab());
          if (!tab) return sendResponse({ success: false, error: 'Aba do Google Flow não encontrada.' });
          await ensureContentScript(tab.id);
          const { fileId, mediaType, folder, autoRename } = message.data || {};
          const targetFolder = folder || state.settings.downloadFolder || 'Novelinha_Flow';
          const cap = await sendToTab(tab.id, {
            type: 'CAPTURE_LATEST_MEDIA',
            data: {
              mediaType: mediaType || 'video',
              downloadMeta: {
                folder: targetFolder,
                fileId,
                autoRename: autoRename !== false,
                autoDownload: true
              }
            }
          });
          if (!cap || !cap.success || (!cap.mediaUrl && !cap.alreadyDownloaded)) {
            return sendResponse({ success: false, error: (cap && cap.error) || 'Nenhum vídeo pronto encontrado no topo do Flow.' });
          }

          let filename = cap.filename || `${targetFolder}/${fileId || 'video'}.${mediaType === 'image' ? 'png' : 'mp4'}`;
          if (!cap.alreadyDownloaded && cap.mediaUrl) {
            if (cap.mediaUrl.startsWith('http')) {
              const dl = await downloadMediaFile(cap.mediaUrl, targetFolder, fileId, mediaType || 'video', autoRename !== false);
              if (dl.success) {
                filename = dl.filename;
              } else {
                armDownloadRename(targetFolder, fileId, mediaType || 'video', autoRename !== false);
                await sendToTab(tab.id, {
                  type: 'TRIGGER_PAGE_DOWNLOAD',
                  data: { mediaUrl: cap.mediaUrl, fileId, mediaType: mediaType || 'video' }
                });
              }
            } else {
              armDownloadRename(targetFolder, fileId, mediaType || 'video', autoRename !== false);
              await sendToTab(tab.id, {
                type: 'TRIGGER_PAGE_DOWNLOAD',
                data: { mediaUrl: cap.mediaUrl, fileId, mediaType: mediaType || 'video' }
              });
            }
          }
          await recordCompletedScene(targetFolder, fileId, 'captured');
          addLog('success', `[Captura Sem Créditos] Baixado vídeo pronto do Flow como ${filename} (${cap.method || 'auto'})`);
          sendResponse({ success: true, filename });
        } catch (err) {
          sendResponse({ success: false, error: err.message });
        }
      })();
      return true;
    }

    case 'VERIFY_EXISTING_SCENES': {
      (async () => {
        try {
          const folder = (message.data && message.data.folder) || state.settings.downloadFolder || 'Novelinha_Flow';
          const known = await getKnownCompletedSet(folder);
          sendResponse({
            success: true,
            folderKey: known.folderKey,
            existingIds: Array.from(known.combined),
            downloadIds: Array.from(known.downloadSet),
            localIds: Array.from(known.localSet),
            savedIds: Array.from(known.savedSet),
            matchedFilesCount: known.matchedFiles.length
          });
        } catch (err) {
          sendResponse({ success: false, error: err.message });
        }
      })();
      return true;
    }

    case 'RECORD_MANUAL_PROGRESS': {
      (async () => {
        try {
          const { folder, fileId, completed } = message.data || {};
          if (completed) {
            await recordCompletedScene(folder, fileId, 'manual');
          } else {
            await unmarkCompletedScene(folder, fileId);
          }
          sendResponse({ success: true });
        } catch (err) {
          sendResponse({ success: false, error: err.message });
        }
      })();
      return true;
    }

    case 'REGISTER_LOCAL_FOLDER_FILES': {
      (async () => {
        try {
          const { folder, filenames } = message.data || {};
          const folderKey = normalizeFolderKey(folder);
          const extracted = new Set();
          for (const fname of filenames || []) {
            if (!/\.(mp4|webm|mov|png|jpg|jpeg|webp)$/i.test(String(fname))) continue;
            extractFileIdsFromFilename(fname).forEach((id) => extracted.add(id));
          }
          const progressMap = await getSavedProgressMap();
          if (!progressMap[folderKey]) {
            progressMap[folderKey] = { completedIds: [], localFolderIds: [], updatedAt: Date.now() };
          }
          progressMap[folderKey].localFolderIds = Array.from(extracted);
          progressMap[folderKey].updatedAt = Date.now();
          await chrome.storage.local.set({ projectProgress: progressMap });
          addLog('success', `[Pasta Local] ${extracted.size} identificador(es) de cenas encontrados na pasta selecionada.`);
          sendResponse({ success: true, folderKey, foundIds: Array.from(extracted) });
        } catch (err) {
          sendResponse({ success: false, error: err.message });
        }
      })();
      return true;
    }

    case 'CLEAR_FOLDER_PROGRESS': {
      (async () => {
        try {
          const folderKey = normalizeFolderKey(message.data && message.data.folder);
          const progressMap = await getSavedProgressMap();
          delete progressMap[folderKey];
          await chrome.storage.local.set({ projectProgress: progressMap });
          addLog('info', `[Progresso] Histórico salvo limpo para a pasta "${folderKey}".`);
          sendResponse({ success: true, folderKey });
        } catch (err) {
          sendResponse({ success: false, error: err.message });
        }
      })();
      return true;
    }

    default:
      return false;
  }
});

