/**
 * Flow Novelinha Automator v3.16 — Side Panel Controller
 */

const DEFAULT_SLOTS = [];

const DEFAULT_SETTINGS = {
  mode: 'ingredients',
  inputMode: 'script',
  delayMin: 4,
  delayMax: 10,
  outputCount: '1',
  downloadFolder: 'Novelinha_Flow',
  autoRename: true,
  videoModel: 'MANUAL',
  imageModel: 'Nano Banana Pro',
  aspectRatio: 'portrait',
  timeoutSec: 300,
  blockNanoBanana: true,
  imageFallback: true,
  stopOnError: true,
  backgroundMode: true,
  skipExistingScenes: true,
  autoDownload: true,
  attachRefImages: true,
  includeCharDesc: true,
  includeDialogue: true
};

let currentSettings = { ...DEFAULT_SETTINGS };
let charSlots = [...DEFAULT_SLOTS];
let uploadedRefs = {};
let queue = [];
let isRunning = false;
let overlayDismissed = false;
let editingCharKey = null;

const els = {
  notFlowOverlay: document.getElementById('notFlowOverlay'),
  overlayUrlInfo: document.getElementById('overlayUrlInfo'),
  lockCurrentTabBtn: document.getElementById('lockCurrentTabBtn'),
  goToFlowBtn: document.getElementById('goToFlowBtn'),
  dismissOverlayBtn: document.getElementById('dismissOverlayBtn'),
  connectionPill: document.getElementById('connectionPill'),
  connectionText: document.getElementById('connectionText'),
  globalStopBanner: document.getElementById('globalStopBanner'),
  globalStopText: document.getElementById('globalStopText'),
  globalStopBtn: document.getElementById('globalStopBtn'),
  modeGrid: document.getElementById('modeGrid'),
  delayMin: document.getElementById('delayMin'),
  delayMax: document.getElementById('delayMax'),
  outputCount: document.getElementById('outputCount'),
  downloadFolder: document.getElementById('downloadFolder'),
  savedProgressSummary: document.getElementById('savedProgressSummary'),
  verifyScenesBtn: document.getElementById('verifyScenesBtn'),
  scanLocalFolderInput: document.getElementById('scanLocalFolderInput'),
  exportProgressBtn: document.getElementById('exportProgressBtn'),
  importProgressInput: document.getElementById('importProgressInput'),
  resetProgressBtn: document.getElementById('resetProgressBtn'),
  autoRename: document.getElementById('autoRename'),
  inputModeScript: document.getElementById('inputModeScript'),
  inputModeRaw: document.getElementById('inputModeRaw'),
  inputHint: document.getElementById('inputHint'),
  importTxtInput: document.getElementById('importTxtInput'),
  scriptInput: document.getElementById('scriptInput'),
  parseToQueueBtn: document.getElementById('parseToQueueBtn'),
  extractCharsBtn: document.getElementById('extractCharsBtn'),
  clearAllCharsBtn: document.getElementById('clearAllCharsBtn'),
  scanCharsBtn: document.getElementById('scanCharsBtn'),
  addCustomCharBtn: document.getElementById('addCustomCharBtn'),
  charFormBox: document.getElementById('charFormBox'),
  charNameInput: document.getElementById('charNameInput'),
  charVariantInput: document.getElementById('charVariantInput'),
  saveCharFormBtn: document.getElementById('saveCharFormBtn'),
  cancelCharFormBtn: document.getElementById('cancelCharFormBtn'),
  scannedCharsInfo: document.getElementById('scannedCharsInfo'),
  charSlotsGrid: document.getElementById('charSlotsGrid'),
  progressBox: document.getElementById('progressBox'),
  progressLabel: document.getElementById('progressLabel'),
  progressCounter: document.getElementById('progressCounter'),
  progressBar: document.getElementById('progressBar'),
  queueCountBadge: document.getElementById('queueCountBadge'),
  queueList: document.getElementById('queueList'),
  clearQueueBtn: document.getElementById('clearQueueBtn'),
  testOneBtn: document.getElementById('testOneBtn'),
  runQueueBtn: document.getElementById('runQueueBtn'),
  stopQueueBtn: document.getElementById('stopQueueBtn'),
  videoModel: document.getElementById('videoModel'),
  imageModel: document.getElementById('imageModel'),
  aspectRatio: document.getElementById('aspectRatio'),
  timeoutSec: document.getElementById('timeoutSec'),
  blockNanoBanana: document.getElementById('blockNanoBanana'),
  imageFallback: document.getElementById('imageFallback'),
  stopOnError: document.getElementById('stopOnError'),
  backgroundMode: document.getElementById('backgroundMode'),
  skipExistingScenes: document.getElementById('skipExistingScenes'),
  autoDownload: document.getElementById('autoDownload'),
  attachRefImages: document.getElementById('attachRefImages'),
  includeCharDesc: document.getElementById('includeCharDesc'),
  includeDialogue: document.getElementById('includeDialogue'),
  inspectUiBtn: document.getElementById('inspectUiBtn'),
  copyLogsBtn: document.getElementById('copyLogsBtn'),
  clearLogsBtn: document.getElementById('clearLogsBtn'),
  logsContainer: document.getElementById('logsContainer')
};

function saveSettings() {
  chrome.storage.local.set({ settings: currentSettings });
}

function appendLogUI(entry) {
  const div = document.createElement('div');
  div.className = `log-entry ${entry.level || 'info'}`;
  const time = new Date(entry.timestamp || Date.now()).toLocaleTimeString('pt-BR');
  div.textContent = `[${time}] [${(entry.level || 'info').toUpperCase()}] ${entry.message}`;
  els.logsContainer.appendChild(div);
  els.logsContainer.scrollTop = els.logsContainer.scrollHeight;
}

function logLocal(level, message) {
  appendLogUI({ level, message, timestamp: Date.now() });
}

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach((c) => c.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
  });
});

els.modeGrid.querySelectorAll('.mode-card').forEach((card) => {
  card.addEventListener('click', () => {
    els.modeGrid.querySelectorAll('.mode-card').forEach((c) => c.classList.remove('active'));
    card.classList.add('active');
    currentSettings.mode = card.dataset.mode;
    saveSettings();
  });
});

function setInputMode(mode) {
  currentSettings.inputMode = mode;
  els.inputModeScript.classList.toggle('active', mode === 'script');
  els.inputModeRaw.classList.toggle('active', mode === 'raw');
  els.inputHint.textContent =
    mode === 'script'
      ? 'Extrai apenas os personagens de "Personagens na cena:", falas PT-BR e prompt.'
      : 'Separe cada prompt com uma linha em branco.';
  saveSettings();
}

els.inputModeScript.addEventListener('click', () => setInputMode('script'));
els.inputModeRaw.addEventListener('click', () => setInputMode('raw'));

els.importTxtInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    els.scriptInput.value = reader.result;
    chrome.storage.local.set({ lastRawScript: reader.result });
    syncSlotsFromScript(reader.result);
    logLocal('info', `Arquivo importado: ${file.name}`);
  };
  reader.readAsText(file);
});

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

function openCharForm(slotToEdit = null) {
  editingCharKey = slotToEdit ? slotToEdit.key : null;
  if (slotToEdit) {
    const paren = slotToEdit.displayName.match(/^(.+?)\s*\(([^)]+)\)$/);
    els.charNameInput.value = paren ? paren[1].trim() : slotToEdit.displayName;
    els.charVariantInput.value = paren ? paren[2].trim() : '';
  } else {
    els.charNameInput.value = '';
    els.charVariantInput.value = '';
  }
  els.charFormBox.classList.remove('hidden');
  els.charNameInput.focus();
}

function closeCharForm() {
  editingCharKey = null;
  els.charFormBox.classList.add('hidden');
  els.charNameInput.value = '';
  els.charVariantInput.value = '';
}

function renderCharSlots() {
  els.charSlotsGrid.innerHTML = '';

  if (!charSlots || charSlots.length === 0) {
    els.charSlotsGrid.innerHTML =
      '<div class="char-empty-state">Nenhum personagem cadastrado.<br>Cole seu roteiro acima e clique em <b>🔄 Do Roteiro</b> ou adicione manualmente em <b>+ Novo</b>.</div>';
    return;
  }

  charSlots.forEach((slot) => {
    const hasImg = Boolean(uploadedRefs[slot.key]);
    const div = document.createElement('div');
    div.className = `char-slot ${hasImg ? 'loaded' : ''}`;

    div.innerHTML = `
      <div class="char-slot-top">
        <span class="char-slot-name" title="${escapeHtml(slot.displayName)}">${escapeHtml(slot.displayName)}</span>
        <div class="char-slot-actions">
          <span title="${hasImg ? 'Foto carregada' : 'Sem foto'}">${hasImg ? '✅' : '⚠️'}</span>
          <button type="button" class="char-icon-btn edit" title="Renomear / editar personagem">✏️</button>
          ${hasImg ? '<button type="button" class="char-icon-btn clear-photo" title="Remover apenas a foto">🖼️✕</button>' : ''}
          <button type="button" class="char-icon-btn del" title="Excluir personagem">🗑️</button>
        </div>
      </div>
      <input type="file" accept="image/*" data-key="${escapeHtml(slot.key)}" />
      ${hasImg ? `<img class="char-thumb" src="${uploadedRefs[slot.key]}" />` : ''}
    `;

    const input = div.querySelector('input[type="file"]');
    input.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        uploadedRefs[slot.key] = reader.result;
        chrome.storage.local.set({ uploadedRefs });
        renderCharSlots();
        renderQueue();
        logLocal('success', `Foto salva para ${slot.displayName}`);
      };
      reader.readAsDataURL(file);
    });

    const editBtn = div.querySelector('.char-icon-btn.edit');
    if (editBtn) {
      editBtn.addEventListener('click', () => openCharForm(slot));
    }

    const clearPhotoBtn = div.querySelector('.char-icon-btn.clear-photo');
    if (clearPhotoBtn) {
      clearPhotoBtn.addEventListener('click', () => {
        delete uploadedRefs[slot.key];
        chrome.storage.local.set({ uploadedRefs });
        renderCharSlots();
        renderQueue();
        logLocal('info', `Foto removida de ${slot.displayName}.`);
      });
    }

    const delBtn = div.querySelector('.char-icon-btn.del');
    if (delBtn) {
      delBtn.addEventListener('click', () => {
        charSlots = charSlots.filter((s) => s.key !== slot.key);
        delete uploadedRefs[slot.key];
        chrome.storage.local.set({ charSlots, uploadedRefs, charSlotsInitialized: true });
        renderCharSlots();
        renderQueue();
        logLocal('info', `Personagem removido: ${slot.displayName}`);
      });
    }

    els.charSlotsGrid.appendChild(div);
  });
}

// Substitui a lista de personagens pelos do novo roteiro (preservando fotos de personagens com a mesma chave)
function replaceSlotsFromScript(rawText, silent = false) {
  const { slots } = window.FlowParser.extractCharactersFromScript(rawText);
  if (slots.length > 0) {
    charSlots = slots;
    chrome.storage.local.set({ charSlots, charSlotsInitialized: true });
    renderCharSlots();
    if (!silent) {
      logLocal('success', `${slots.length} personagem(ns) extraído(s) do roteiro atual: ${slots.map((s) => s.displayName).join(', ')}`);
    }
    return true;
  }
  if (!silent) {
    logLocal('warning', 'Nenhum personagem encontrado automaticamente no texto. Use "+ Novo" para cadastrar manualmente.');
  }
  return false;
}

function syncSlotsFromScript(rawText) {
  replaceSlotsFromScript(rawText, false);
}

els.addCustomCharBtn.addEventListener('click', () => openCharForm(null));
els.cancelCharFormBtn.addEventListener('click', closeCharForm);

els.saveCharFormBtn.addEventListener('click', () => {
  const rawName = window.FlowParser.cleanCharName(els.charNameInput.value);
  const rawVariant = (els.charVariantInput.value || '').trim();
  if (!rawName) {
    logLocal('warning', 'Informe o nome do personagem.');
    return;
  }

  const normName = window.FlowParser.normalizeName(rawName);
  const existingForSameName = charSlots.filter((s) => s.normName === normName && s.key !== editingCharKey);
  const variantKey = rawVariant
    ? window.FlowParser.makeVariantKey(rawVariant, existingForSameName.length === 0 && !/executivo|social|blazer/i.test(rawVariant))
    : 'default';
  const newKey = `${normName}__${variantKey}`;
  const displayName = rawVariant ? `${rawName} (${rawVariant})` : rawName;

  if (editingCharKey) {
    const idx = charSlots.findIndex((s) => s.key === editingCharKey);
    if (idx !== -1) {
      const oldKey = editingCharKey;
      if (oldKey !== newKey && uploadedRefs[oldKey]) {
        uploadedRefs[newKey] = uploadedRefs[oldKey];
        delete uploadedRefs[oldKey];
      }
      charSlots[idx] = { key: newKey, normName, displayName, variantKey };
      chrome.storage.local.set({ charSlots, uploadedRefs, charSlotsInitialized: true });
      logLocal('success', `Personagem atualizado: ${displayName}`);
    }
  } else {
    if (charSlots.some((s) => s.key === newKey)) {
      logLocal('warning', `Já existe um personagem com o mesmo nome/variante (${displayName}).`);
      return;
    }
    charSlots.push({ key: newKey, normName, displayName, variantKey });
    chrome.storage.local.set({ charSlots, charSlotsInitialized: true });
    logLocal('success', `Personagem adicionado: ${displayName}`);
  }

  closeCharForm();
  renderCharSlots();
  renderQueue();
});

els.charNameInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') els.saveCharFormBtn.click();
});
els.charVariantInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') els.saveCharFormBtn.click();
});

els.extractCharsBtn.addEventListener('click', () => {
  const rawText = els.scriptInput.value.trim();
  if (!rawText) {
    logLocal('warning', 'Cole o roteiro da sua história no campo acima primeiro.');
    return;
  }
  replaceSlotsFromScript(rawText, false);
  renderQueue();
});

els.clearAllCharsBtn.addEventListener('click', () => {
  if (isRunning) return;
  charSlots = [];
  uploadedRefs = {};
  chrome.storage.local.set({ charSlots, uploadedRefs, charSlotsInitialized: true });
  renderCharSlots();
  renderQueue();
  logLocal('info', 'Todos os personagens e fotos foram limpos. Pronto para uma nova história!');
});

els.scanCharsBtn.addEventListener('click', () => {
  els.scanCharsBtn.textContent = 'Escaneando...';
  chrome.runtime.sendMessage({ type: 'SCAN_CHARACTERS' }, (res) => {
    els.scanCharsBtn.textContent = '🔍 Escanear no Flow';
    if (res && res.success && res.characters && res.characters.length > 0) {
      els.scannedCharsInfo.classList.remove('hidden');
      els.scannedCharsInfo.textContent = `Encontrados no Flow (${res.characters.length}): ${res.characters.join(', ')}`;
      logLocal('success', `Mídias escaneadas no Flow: ${res.characters.join(', ')}`);
    } else {
      els.scannedCharsInfo.classList.remove('hidden');
      els.scannedCharsInfo.textContent = res?.error || 'Nenhuma mídia com nome identificada na tela atual do Flow.';
    }
  });
});


// ============================================================
// VERIFICAÇÃO E PERSISTÊNCIA DE PROGRESSO DAS CENAS (v3.16)
// ============================================================

function matchIdInSet(fileId, setObj) {
  if (!fileId || !setObj) return false;
  const fid = String(fileId).toLowerCase();
  if (setObj.has(fid)) return true;
  const m = fid.match(/(\d+)/);
  if (m) {
    const padded = `cena_${String(parseInt(m[1], 10)).padStart(2, '0')}`;
    if (setObj.has(padded)) return true;
  }
  return false;
}

function updateSavedProgressBanner(info = null) {
  if (!els.savedProgressSummary) return;
  const total = queue.length;
  const doneInQueue = queue.filter((q) => q.status === 'completed').length;
  const remaining = Math.max(0, total - doneInQueue);

  if (total > 0) {
    const extra = info && info.matchedFilesCount > 0 ? ` (${info.matchedFilesCount} arq. em Downloads)` : '';
    els.savedProgressSummary.textContent = `💾 Progresso: ${doneInQueue}/${total} pronta(s) · ${remaining} faltando${extra}`;
  } else if (info && info.existingIds) {
    els.savedProgressSummary.textContent = `💾 ${info.existingIds.length} cena(s) já registrada(s) nesta pasta (${info.folderKey})`;
  } else {
    els.savedProgressSummary.textContent = `💾 Progresso salvo por pasta: ${currentSettings.downloadFolder || 'Novelinha_Flow'}`;
  }
}

function verifyQueueAgainstSavedAndDisk(options = {}) {
  const { silent = false } = options;
  const folder = currentSettings.downloadFolder || 'Novelinha_Flow';

  return new Promise((resolve) => {
    chrome.runtime.sendMessage(
      { type: 'VERIFY_EXISTING_SCENES', data: { folder } },
      (res) => {
        if (chrome.runtime.lastError || !res || !res.success) {
          updateSavedProgressBanner();
          resolve(null);
          return;
        }

        const downloadSet = new Set(res.downloadIds || []);
        const localSet = new Set(res.localIds || []);
        const savedSet = new Set(res.savedIds || []);

        let newlyMarked = 0;
        let alreadyDone = 0;

        queue.forEach((item) => {
          if (item.forceRegenerate) return;
          if (item.status === 'completed') {
            alreadyDone++;
            if (matchIdInSet(item.fileId, downloadSet)) item.completedSource = 'No disco';
            else if (matchIdInSet(item.fileId, localSet)) item.completedSource = 'Pasta local';
            return;
          }

          if (matchIdInSet(item.fileId, downloadSet)) {
            item.status = 'completed';
            item.error = null;
            item.completedSource = 'No disco';
            newlyMarked++;
          } else if (matchIdInSet(item.fileId, localSet)) {
            item.status = 'completed';
            item.error = null;
            item.completedSource = 'Pasta local';
            newlyMarked++;
          } else if (matchIdInSet(item.fileId, savedSet)) {
            item.status = 'completed';
            item.error = null;
            item.completedSource = 'Salvo';
            newlyMarked++;
          }
        });

        if (newlyMarked > 0) {
          chrome.storage.local.set({ queue });
        }
        renderQueue();
        updateSavedProgressBanner(res);

        if (!silent) {
          const totalDone = alreadyDone + newlyMarked;
          logLocal(
            newlyMarked > 0 ? 'success' : 'info',
            `Verificação concluída (${res.folderKey}): ${totalDone}/${queue.length} cena(s) já pronta(s) (${newlyMarked} nova(s) identificada(s), ${res.matchedFilesCount} arquivo(s) no disco em Downloads).`
          );
        }
        resolve(res);
      }
    );
  });
}

function renderQueue() {
  const pendingCount = queue.filter((q) => q.status !== 'completed').length;
  els.queueCountBadge.textContent = `${pendingCount} ativo(s) / ${queue.length} total`;

  if (queue.length === 0) {
    els.queueList.innerHTML = '<div class="empty-queue">Nenhum prompt na fila. Cole seu roteiro e clique em "+ Adicionar à Fila".</div>';
    return;
  }

  const statusLabels = {
    pending: 'Aguardando',
    processing: 'Gerando...',
    completed: 'Concluído',
    error: 'Erro'
  };

  els.queueList.innerHTML = '';
  queue.forEach((item, idx) => {
    const div = document.createElement('div');
    div.className = `queue-item status-${item.status || 'pending'}`;

    const loadedFotos = (item.attachRefs || []).filter((k) => Boolean(uploadedRefs[k])).length;
    const totalFotos = (item.attachRefs || []).length;
    const refTag =
      item.mode !== 'create-image' && totalFotos > 0
        ? `<span class="pill-tag pill-ref">${loadedFotos}/${totalFotos} fotos</span>`
        : '';

    const charsBadge =
      item.charLabels && item.charLabels.length > 0
        ? `<div class="q-chars">👤 ${item.charLabels.join(' • ')}</div>`
        : '';

    const canRecover = item.status !== 'completed' && item.status !== 'processing';
    const isCompleted = item.status === 'completed';
    const recoverBtns = canRecover
      ? `<button class="q-act-btn capture" title="Se o vídeo já gerou no Flow, baixa o vídeo do topo SEM gastar créditos e marca como concluída">⬇ Capturar</button>
         <button class="q-act-btn mark-done" title="Marcar cena como concluída e salvar no progresso (pular sem gastar créditos)">✓</button>`
      : isCompleted
        ? `<button class="q-act-btn redo" title="Desmarcar e regerar esta cena novamente">↺</button>`
        : '';

    const sourceTag =
      isCompleted && item.completedSource
        ? `<span class="pill-tag pill-source">${escapeHtml(item.completedSource)}</span>`
        : '';

    div.innerHTML = `
      <div class="q-top">
        <span class="q-title">${idx + 1}. ${item.label}</span>
        <div class="q-badges">
          ${refTag}
          ${sourceTag}
          <span class="pill-tag pill-${item.status || 'pending'}">${statusLabels[item.status] || 'Aguardando'}</span>
          ${recoverBtns}
          <button class="q-del" data-idx="${idx}" title="Remover da fila">✕</button>
        </div>
      </div>
      ${charsBadge}
      <div class="q-preview">${item.prompt}</div>
      ${item.error ? `<div class="q-error-msg">⚠️ ${item.error}</div>` : ''}
    `;

    const captureBtn = div.querySelector('.q-act-btn.capture');
    if (captureBtn) {
      captureBtn.addEventListener('click', () => {
        if (isRunning) return;
        captureBtn.disabled = true;
        captureBtn.textContent = '⏳...';
        logLocal('info', `Capturando vídeo já pronto no topo do Flow para ${item.label} (sem gastar créditos)...`);
        chrome.runtime.sendMessage(
          {
            type: 'CAPTURE_EXISTING_MEDIA',
            data: {
              fileId: item.fileId,
              mediaType: item.mode === 'create-image' ? 'image' : 'video',
              folder: currentSettings.downloadFolder,
              autoRename: currentSettings.autoRename
            }
          },
          (res) => {
            if (res && res.success) {
              item.status = 'completed';
              item.error = null;
              item.forceRegenerate = false;
              item.completedSource = 'Capturado';
              chrome.storage.local.set({ queue });
              renderQueue();
              updateSavedProgressBanner();
              logLocal('success', `Vídeo capturado e baixado como ${res.filename || item.fileId}! (${item.label} marcada como Concluída)`);
            } else {
              captureBtn.disabled = false;
              captureBtn.textContent = '⬇ Capturar';
              logLocal('error', res?.error || 'Não foi possível capturar o vídeo pronto no Flow.');
            }
          }
        );
      });
    }

    const doneBtn = div.querySelector('.q-act-btn.mark-done');
    if (doneBtn) {
      doneBtn.addEventListener('click', () => {
        if (isRunning) return;
        item.status = 'completed';
        item.error = null;
        item.forceRegenerate = false;
        item.completedSource = 'Manual';
        chrome.storage.local.set({ queue });
        chrome.runtime.sendMessage({
          type: 'RECORD_MANUAL_PROGRESS',
          data: { folder: currentSettings.downloadFolder, fileId: item.fileId, completed: true }
        });
        renderQueue();
        updateSavedProgressBanner();
        logLocal('info', `${item.label} marcada como concluída e salva no progresso (pulada sem gastar créditos).`);
      });
    }

    const redoBtn = div.querySelector('.q-act-btn.redo');
    if (redoBtn) {
      redoBtn.addEventListener('click', () => {
        if (isRunning) return;
        item.status = 'pending';
        item.error = null;
        item.completedSource = null;
        item.forceRegenerate = true;
        chrome.storage.local.set({ queue });
        chrome.runtime.sendMessage({
          type: 'RECORD_MANUAL_PROGRESS',
          data: { folder: currentSettings.downloadFolder, fileId: item.fileId, completed: false }
        });
        renderQueue();
        updateSavedProgressBanner();
        logLocal('info', `${item.label} reaberta para regeração (forçar nova geração).`);
      });
    }

    div.querySelector('.q-del').addEventListener('click', () => {
      if (isRunning) return;
      queue.splice(idx, 1);
      chrome.storage.local.set({ queue });
      renderQueue();
    });

    els.queueList.appendChild(div);
  });
}

els.parseToQueueBtn.addEventListener('click', () => {
  const rawText = els.scriptInput.value.trim();
  if (!rawText) {
    logLocal('warning', 'Cole um roteiro ou prompts antes de adicionar à fila.');
    return;
  }

  chrome.storage.local.set({ lastRawScript: rawText });

  const parseOpts = {
    mode: currentSettings.mode,
    attachRefImages: currentSettings.attachRefImages,
    includeCharDesc: currentSettings.includeCharDesc,
    includeDialogue: currentSettings.includeDialogue,
    knownSlots: charSlots
  };

  const result =
    currentSettings.inputMode === 'script'
      ? window.FlowParser.parseNovelinhaScript(rawText, parseOpts)
      : window.FlowParser.parseRawPrompts(rawText, parseOpts);

  if (result.slots && result.slots.length > 0) {
    // Atualiza a lista para os personagens DESTE roteiro (mantendo fotos salvas se a chave coincidir)
    charSlots = result.slots;
    chrome.storage.local.set({ charSlots, charSlotsInitialized: true });
    renderCharSlots();
  }

  if (result.queue.length === 0) {
    logLocal('error', 'Nenhuma cena encontrada. Verifique se o roteiro contém "Cena 1" ou mude para "Prompts Livres".');
    return;
  }

  queue = result.queue;
  chrome.storage.local.set({ queue });
  renderQueue();
  logLocal('success', `${queue.length} cena(s) adicionada(s) à fila (${currentSettings.mode}). Verificando cenas que você já tem...`);
  if (currentSettings.skipExistingScenes !== false) {
    verifyQueueAgainstSavedAndDisk({ silent: false });
  } else {
    updateSavedProgressBanner();
  }
});

els.clearQueueBtn.addEventListener('click', () => {
  if (isRunning) return;
  queue = [];
  chrome.storage.local.set({ queue });
  els.progressBox.classList.add('hidden');
  renderQueue();
  logLocal('info', 'Fila limpa.');
});

function updateRunningUI(running, progress) {
  isRunning = running;
  els.runQueueBtn.classList.toggle('hidden', running);
  els.testOneBtn.classList.toggle('hidden', running);
  els.stopQueueBtn.classList.toggle('hidden', !running);
  if (els.globalStopBanner) {
    els.globalStopBanner.classList.toggle('hidden', !running);
  }

  if (progress && progress.total > 0) {
    els.progressBox.classList.remove('hidden');
    els.progressLabel.textContent = progress.label || 'Processando...';
    els.progressCounter.textContent = `${progress.current}/${progress.total}`;
    const pct = Math.min(100, Math.round((progress.current / progress.total) * 100));
    els.progressBar.style.width = `${pct}%`;
    if (els.globalStopText && running) {
      els.globalStopText.textContent = `[${progress.current}/${progress.total}] ${progress.label || 'Executando...'}`;
    }
  } else if (els.globalStopText && running) {
    els.globalStopText.textContent = 'Automação em andamento...';
  }
}

function startExecution(maxTasks = 0) {
  if (els.downloadFolder) {
    currentSettings.downloadFolder = els.downloadFolder.value.trim() || 'Novelinha_Flow';
    saveSettings();
  }
  if (queue.length === 0 && els.scriptInput.value.trim()) {
    els.parseToQueueBtn.click();
  }
  if (queue.length === 0) {
    logLocal('warning', 'A fila está vazia. Adicione cenas antes de executar.');
    return;
  }

  queue.forEach((item) => {
    if (item.status === 'pending' || item.status === 'error') {
      item.status = 'pending';
      item.error = null;
      item.mode = currentSettings.mode;
    }
  });
  renderQueue();

  chrome.runtime.sendMessage(
    {
      type: 'START_QUEUE',
      data: {
        queue,
        settings: currentSettings,
        uploadedRefs,
        maxTasks
      }
    },
    (res) => {
      if (res && res.success) {
        updateRunningUI(true, {
          current: 0,
          total: maxTasks === 1 ? 1 : queue.length,
          label: maxTasks === 1 ? 'Testando próxima cena...' : 'Conectando ao Flow...'
        });
      } else {
        logLocal('error', res?.error || 'Não foi possível iniciar a fila.');
      }
    }
  );
}

els.runQueueBtn.addEventListener('click', () => startExecution(0));
els.testOneBtn.addEventListener('click', () => startExecution(1));

function stopExecution() {
  if (els.globalStopText) els.globalStopText.textContent = 'Parando automação...';
  chrome.runtime.sendMessage({ type: 'STOP_QUEUE' }, () => {
    updateRunningUI(false);
  });
}

els.stopQueueBtn.addEventListener('click', stopExecution);
if (els.globalStopBtn) {
  els.globalStopBtn.addEventListener('click', stopExecution);
}

function bindSettingInputs() {
  const bindVal = (el, key, isNum = false) => {
    el.addEventListener('change', () => {
      currentSettings[key] = isNum ? Number(el.value) : el.value;
      saveSettings();
    });
  };
  const bindCheck = (el, key) => {
    el.addEventListener('change', () => {
      currentSettings[key] = el.checked;
      saveSettings();
    });
  };

  bindVal(els.delayMin, 'delayMin', true);
  bindVal(els.delayMax, 'delayMax', true);
  bindVal(els.outputCount, 'outputCount');
  els.downloadFolder.addEventListener('input', () => {
    currentSettings.downloadFolder = els.downloadFolder.value.trim() || 'Novelinha_Flow';
    saveSettings();
  });
  els.downloadFolder.addEventListener('change', () => {
    currentSettings.downloadFolder = els.downloadFolder.value.trim() || 'Novelinha_Flow';
    saveSettings();
    verifyQueueAgainstSavedAndDisk({ silent: false });
  });
  bindCheck(els.autoRename, 'autoRename');

  bindVal(els.videoModel, 'videoModel');
  bindVal(els.imageModel, 'imageModel');
  bindVal(els.aspectRatio, 'aspectRatio');
  bindVal(els.timeoutSec, 'timeoutSec', true);

  bindCheck(els.blockNanoBanana, 'blockNanoBanana');
  bindCheck(els.imageFallback, 'imageFallback');
  bindCheck(els.stopOnError, 'stopOnError');
  bindCheck(els.backgroundMode, 'backgroundMode');
  bindCheck(els.skipExistingScenes, 'skipExistingScenes');
  bindCheck(els.autoDownload, 'autoDownload');
  bindCheck(els.attachRefImages, 'attachRefImages');
  bindCheck(els.includeCharDesc, 'includeCharDesc');
  bindCheck(els.includeDialogue, 'includeDialogue');
}

function hydrateSettingsUI() {
  els.delayMin.value = currentSettings.delayMin;
  els.delayMax.value = currentSettings.delayMax;
  els.outputCount.value = currentSettings.outputCount;
  els.downloadFolder.value = currentSettings.downloadFolder;
  els.autoRename.checked = currentSettings.autoRename;
  els.videoModel.value = currentSettings.videoModel;
  els.imageModel.value = currentSettings.imageModel;
  els.aspectRatio.value = currentSettings.aspectRatio;
  els.timeoutSec.value = currentSettings.timeoutSec;
  els.blockNanoBanana.checked = currentSettings.blockNanoBanana;
  els.imageFallback.checked = currentSettings.imageFallback;
  els.stopOnError.checked = currentSettings.stopOnError !== false;
  els.backgroundMode.checked = currentSettings.backgroundMode !== false;
  els.skipExistingScenes.checked = currentSettings.skipExistingScenes !== false;
  els.autoDownload.checked = currentSettings.autoDownload;
  els.attachRefImages.checked = currentSettings.attachRefImages;
  els.includeCharDesc.checked = currentSettings.includeCharDesc;
  els.includeDialogue.checked = currentSettings.includeDialogue;

  els.modeGrid.querySelectorAll('.mode-card').forEach((c) => {
    c.classList.toggle('active', c.dataset.mode === currentSettings.mode);
  });
  setInputMode(currentSettings.inputMode || 'script');
}

els.inspectUiBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'INSPECT_UI' }, (res) => {
    if (res && res.success) {
      logLocal('info', 'DIAGNÓSTICO UI: ' + JSON.stringify(res.report, null, 2));
    } else {
      logLocal('error', res?.error || 'Falha ao inspecionar UI do Flow.');
    }
  });
});

els.copyLogsBtn.addEventListener('click', () => {
  const txt = Array.from(els.logsContainer.querySelectorAll('.log-entry'))
    .map((n) => n.textContent)
    .join('\n');
  navigator.clipboard.writeText(txt).then(() => logLocal('success', 'Logs copiados!'));
});

els.clearLogsBtn.addEventListener('click', () => {
  els.logsContainer.innerHTML = '';
  chrome.storage.local.set({ logs: [] });
});

function lockCurrentTab() {
  chrome.runtime.sendMessage({ type: 'LOCK_CURRENT_TAB' }, (res) => {
    if (res && res.success) {
      overlayDismissed = true;
      els.notFlowOverlay.classList.add('hidden');
      logLocal('success', `Conectado manualmente à aba: ${res.url}`);
      checkConnection();
    } else {
      logLocal('error', res?.error || 'Não foi possível fixar a aba atual.');
    }
  });
}

function checkConnection() {
  chrome.runtime.sendMessage({ type: 'CHECK_FLOW_CONNECTION' }, (res) => {
    if (chrome.runtime.lastError || !res) return;
    if (res.connected) {
      els.connectionPill.className = 'conn-pill online';
      els.connectionText.textContent = 'Conectado ao Flow';
      els.connectionPill.title = `Conectado em: ${res.url || 'Google Flow'}`;
      els.notFlowOverlay.classList.add('hidden');
    } else {
      els.connectionPill.className = 'conn-pill offline';
      els.connectionText.textContent = 'Fixar nesta aba';
      els.connectionPill.title = 'Clique aqui para conectar diretamente na aba aberta';
      if (res.activeUrl && els.overlayUrlInfo) {
        els.overlayUrlInfo.textContent = `Aba atual detectada: ${res.activeUrl}. Se esta for a página do Flow, clique em "Conectar nesta aba atual".`;
      }
      if (!overlayDismissed) {
        els.notFlowOverlay.classList.remove('hidden');
      }
    }
  });
}

els.connectionPill.addEventListener('click', lockCurrentTab);
els.lockCurrentTabBtn.addEventListener('click', lockCurrentTab);

els.goToFlowBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'OPEN_FLOW_TAB' }, () => {
    setTimeout(checkConnection, 1200);
  });
});

els.dismissOverlayBtn.addEventListener('click', () => {
  overlayDismissed = true;
  els.notFlowOverlay.classList.add('hidden');
});

chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'LOG' && message.data) {
    appendLogUI(message.data);
  } else if (message.type === 'STATE_SYNC' && message.data) {
    if (Array.isArray(message.data.queue)) {
      queue = message.data.queue;
      renderQueue();
      updateSavedProgressBanner();
    }
    updateRunningUI(Boolean(message.data.isRunning), message.data.progress);
  }
});


// Listeners da barra de Progresso Salvo & Verificação de Cenas (v3.16)
if (els.verifyScenesBtn) {
  els.verifyScenesBtn.addEventListener('click', () => {
    verifyQueueAgainstSavedAndDisk({ silent: false });
  });
}

if (els.scanLocalFolderInput) {
  els.scanLocalFolderInput.addEventListener('change', (e) => {
    const fileList = Array.from(e.target.files || []);
    if (fileList.length === 0) return;
    const filenames = fileList.map((f) => f.webkitRelativePath || f.name);
    chrome.runtime.sendMessage(
      {
        type: 'REGISTER_LOCAL_FOLDER_FILES',
        data: { folder: currentSettings.downloadFolder, filenames }
      },
      (res) => {
        if (res && res.success) {
          logLocal('success', `Pasta local escaneada (${fileList.length} arquivo(s) lido(s)). Atualizando fila...`);
          verifyQueueAgainstSavedAndDisk({ silent: false });
        } else {
          logLocal('error', res?.error || 'Falha ao ler pasta local.');
        }
      }
    );
    e.target.value = '';
  });
}

if (els.exportProgressBtn) {
  els.exportProgressBtn.addEventListener('click', () => {
    chrome.storage.local.get(['projectProgress'], (res) => {
      const folder = currentSettings.downloadFolder || 'Novelinha_Flow';
      const completedInQueue = queue.filter((q) => q.status === 'completed').map((q) => q.fileId);
      const payload = {
        version: '3.13',
        exportedAt: new Date().toISOString(),
        folder,
        completedInQueue,
        projectProgress: res.projectProgress || {}
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `progresso_${folder.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      logLocal('success', `Backup de progresso exportado (${completedInQueue.length} cena(s) concluída(s) na fila).`);
    });
  });
}

if (els.importProgressInput) {
  els.importProgressInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        chrome.storage.local.get(['projectProgress'], (cur) => {
          const merged = { ...(cur.projectProgress || {}), ...(parsed.projectProgress || {}) };
          if (parsed.folder && Array.isArray(parsed.completedInQueue)) {
            const key = parsed.folder.replace(/[^a-zA-Z0-9_\/-]/g, '_') || 'Novelinha_Flow';
            const existing = new Set((merged[key] && merged[key].completedIds) || []);
            parsed.completedInQueue.forEach((id) => existing.add(String(id).toLowerCase()));
            merged[key] = { ...(merged[key] || {}), completedIds: Array.from(existing), updatedAt: Date.now() };
          }
          chrome.storage.local.set({ projectProgress: merged }, () => {
            logLocal('success', `Backup "${file.name}" restaurado! Atualizando status das cenas...`);
            verifyQueueAgainstSavedAndDisk({ silent: false });
          });
        });
      } catch (err) {
        logLocal('error', `Arquivo de progresso inválido: ${err.message}`);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  });
}

if (els.resetProgressBtn) {
  els.resetProgressBtn.addEventListener('click', () => {
    if (isRunning) return;
    const folder = currentSettings.downloadFolder || 'Novelinha_Flow';
    chrome.runtime.sendMessage({ type: 'CLEAR_FOLDER_PROGRESS', data: { folder } }, () => {
      queue.forEach((item) => {
        item.status = 'pending';
        item.error = null;
        item.completedSource = null;
        item.forceRegenerate = false;
      });
      chrome.storage.local.set({ queue });
      renderQueue();
      updateSavedProgressBanner();
      logLocal('warning', `Progresso da pasta "${folder}" zerado. Todas as cenas voltaram para Aguardando.`);
    });
  });
}

bindSettingInputs();
chrome.storage.local.get(['settings', 'charSlots', 'uploadedRefs', 'queue', 'lastRawScript', 'logs', 'isRunning'], (res) => {
  if (res.settings) currentSettings = { ...DEFAULT_SETTINGS, ...res.settings };
  if (Array.isArray(res.charSlots)) charSlots = res.charSlots;
  if (res.uploadedRefs) uploadedRefs = res.uploadedRefs;
  if (Array.isArray(res.queue)) queue = res.queue;
  if (res.lastRawScript) els.scriptInput.value = res.lastRawScript;

  hydrateSettingsUI();
  renderCharSlots();
  renderQueue();
  updateRunningUI(Boolean(res.isRunning));

  if (Array.isArray(res.logs) && res.logs.length > 0) {
    els.logsContainer.innerHTML = '';
    res.logs.slice(-80).forEach(appendLogUI);
  }

  if (currentSettings.skipExistingScenes !== false) {
    verifyQueueAgainstSavedAndDisk({ silent: true });
  } else {
    updateSavedProgressBanner();
  }

  checkConnection();
  setInterval(checkConnection, 4000);
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;
  let needRender = false;
  if (changes.charSlots && Array.isArray(changes.charSlots.newValue)) {
    charSlots = changes.charSlots.newValue;
    needRender = true;
  }
  if (changes.uploadedRefs && changes.uploadedRefs.newValue) {
    uploadedRefs = changes.uploadedRefs.newValue;
    needRender = true;
  }
  if (needRender) {
    renderCharSlots();
    renderQueue();
  }
});
