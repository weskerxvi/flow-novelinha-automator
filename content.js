/**
 * Flow Novelinha Automator v3.16 — Content Script
 * Correções definitivas:
 *  - Upload 1-a-1 de cada personagem da cena com confirmação de miniatura adicionada (nunca perde a 2ª e 3ª foto!)
 *  - Re-localiza o campo de prompt DEPOIS dos uploads (elimina bug de DOM remount do React!)
 *  - Inserção blindada de texto em 4 camadas (ClipboardEvent text/plain, beforeinput, React setter, execCommand)
 *    que funciona mesmo com o foco do SO estando no Chrome Side Panel!
 *  - Confirma texto preenchido + botão -> habilitado + envio efetivo antes de entrar na espera de renderização
 */

if (!window.__FLOW_NOVELINHA_V316_LOADED__) {
  window.__FLOW_NOVELINHA_V316_LOADED__ = true;
  window.__FN_PROCESSED_TASKS__ = new Set();
  window.__FN_SETTINGS_APPLIED__ = false;
  window.__FN_ABORTED__ = false;
  window.__FN_ACTIVE_SLEEPS__ = new Set();
  window.__FN_BRIDGE_VIDEOS__ = [];
  window.__FN_KEEPALIVE_PORT__ = null;
  window.__FN_KEEPALIVE_TIMER__ = null;
  const STOP_PILL_ID = 'flow-novelinha-stop-pill';

  // Escuta URLs de vídeo capturadas pelo bg_keepalive.js (MAIN world) mesmo com a janela em segundo plano!
  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.source !== 'FN_MAIN_BRIDGE') return;
    if (event.data.type === 'VIDEO_CANDIDATE' && event.data.url) {
      window.__FN_BRIDGE_VIDEOS__.push({
        url: event.data.url,
        via: event.data.via || 'main-bridge',
        ts: event.data.ts || Date.now()
      });
      if (window.__FN_BRIDGE_VIDEOS__.length > 80) {
        window.__FN_BRIDGE_VIDEOS__.shift();
      }
    }
  });

  function setBackgroundModeFlag(enabled, waitingVideo = false) {
    try {
      if (document.documentElement) {
        document.documentElement.dataset.fnBackgroundMode = enabled ? 'true' : 'false';
        document.documentElement.dataset.fnWaitingVideo = waitingVideo ? 'true' : 'false';
      }
    } catch (_) {}

    // Mantém porta persistente aberta com o Service Worker enquanto a fila está rodando
    if (enabled) {
      if (!window.__FN_KEEPALIVE_PORT__) {
        try {
          const port = chrome.runtime.connect({ name: 'flow-keepalive' });
          port.onDisconnect.addListener(() => {
            window.__FN_KEEPALIVE_PORT__ = null;
          });
          window.__FN_KEEPALIVE_PORT__ = port;
        } catch (_) {}
      }
      if (!window.__FN_KEEPALIVE_TIMER__) {
        window.__FN_KEEPALIVE_TIMER__ = setInterval(() => {
          try {
            if (window.__FN_KEEPALIVE_PORT__) {
              window.__FN_KEEPALIVE_PORT__.postMessage({ type: 'PING_SW', ts: Date.now() });
            }
          } catch (_) {}
        }, 20000);
      }
    } else {
      if (window.__FN_KEEPALIVE_TIMER__) {
        clearInterval(window.__FN_KEEPALIVE_TIMER__);
        window.__FN_KEEPALIVE_TIMER__ = null;
      }
      if (window.__FN_KEEPALIVE_PORT__) {
        try { window.__FN_KEEPALIVE_PORT__.disconnect(); } catch (_) {}
        window.__FN_KEEPALIVE_PORT__ = null;
      }
    }
  }

  function abortAllSleeps() {
    for (const entry of Array.from(window.__FN_ACTIVE_SLEEPS__)) {
      clearTimeout(entry.timer);
      window.__FN_ACTIVE_SLEEPS__.delete(entry);
      entry.reject(new Error('USER_ABORTED'));
    }
  }

  function checkAborted() {
    if (window.__FN_ABORTED__) {
      throw new Error('USER_ABORTED');
    }
  }

  // Sleep v3.16: 1 único setTimeout (sem micro-loops de 120ms que sofrem clamping em abas de segundo plano!)
  // e aborto instantâneo (0ms) via abortAllSleeps().
  function sleep(ms) {
    return new Promise((resolve, reject) => {
      if (window.__FN_ABORTED__) {
        reject(new Error('USER_ABORTED'));
        return;
      }
      const entry = { timer: null, reject };
      entry.timer = setTimeout(() => {
        window.__FN_ACTIVE_SLEEPS__.delete(entry);
        if (window.__FN_ABORTED__) {
          reject(new Error('USER_ABORTED'));
        } else {
          resolve();
        }
      }, Math.max(0, ms));
      window.__FN_ACTIVE_SLEEPS__.add(entry);
    });
  }

  function setFloatingStopPill(visible, label = '') {
    let pill = document.getElementById(STOP_PILL_ID);
    if (!visible) {
      if (pill) pill.remove();
      return;
    }
    if (!pill) {
      pill = document.createElement('div');
      pill.id = STOP_PILL_ID;
      Object.assign(pill.style, {
        position: 'fixed',
        top: '14px',
        right: '18px',
        zIndex: '2147483647',
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        padding: '8px 12px',
        background: 'rgba(15, 23, 42, 0.94)',
        border: '1px solid rgba(239, 68, 68, 0.75)',
        borderRadius: '999px',
        boxShadow: '0 8px 24px rgba(0,0,0,0.55)',
        fontFamily: 'Inter, Segoe UI, system-ui, sans-serif',
        fontSize: '12px',
        color: '#f8fafc',
        backdropFilter: 'blur(6px)'
      });
      pill.innerHTML = `
        <span style="width:8px;height:8px;border-radius:50%;background:#ef4444;display:inline-block;"></span>
        <span id="${STOP_PILL_ID}-label" style="max-width:210px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;"></span>
        <button id="${STOP_PILL_ID}-btn" type="button" style="background:#ef4444;color:#fff;border:none;border-radius:999px;padding:5px 12px;font-weight:800;font-size:11.5px;cursor:pointer;">⏹ Parar</button>
      `;
      document.body.appendChild(pill);
      const btn = document.getElementById(`${STOP_PILL_ID}-btn`);
      if (btn) {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          e.preventDefault();
          window.__FN_ABORTED__ = true;
          abortAllSleeps();
          setBackgroundModeFlag(false, false);
          setFloatingStopPill(false);
          chrome.runtime.sendMessage({ type: 'STOP_QUEUE' }).catch(() => {});
        });
      }
    }
    const lbl = document.getElementById(`${STOP_PILL_ID}-label`);
    if (lbl) lbl.textContent = label || 'Automação ativa';
  }

  function isVisible(el) {
    if (!el || !document.contains(el)) return false;
    if (el.closest && el.closest('#' + STOP_PILL_ID)) return false;
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      parseFloat(style.opacity || '1') > 0
    );
  }

  function queryAllDeep(selector, root = document) {
    let results = Array.from(root.querySelectorAll(selector)).filter(
      (el) => !(el.closest && el.closest('#' + STOP_PILL_ID))
    );
    const all = root.querySelectorAll('*');
    for (const el of all) {
      if (el.id === STOP_PILL_ID) continue;
      if (el.shadowRoot) {
        results = results.concat(queryAllDeep(selector, el.shadowRoot));
      }
    }
    return results;
  }

  function pageLooksLikeFlow() {
    const txt = (document.body?.innerText || '').toLowerCase();
    return (
      txt.includes('google flow') ||
      txt.includes('o que você quer criar') ||
      txt.includes('todas as mídias') ||
      Boolean(document.querySelector('#PINHOLE_TEXT_AREA_ELEMENT_ID'))
    );
  }

  async function simpleClick(el) {
    if (!el) return false;
    el.scrollIntoView({ behavior: 'instant', block: 'center' });
    await sleep(60);
    el.click();
    await sleep(250);
    return true;
  }

  async function radixClick(el) {
    if (!el) return false;
    el.scrollIntoView({ behavior: 'instant', block: 'center' });
    await sleep(80);
    const rect = el.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const ptrOpts = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1 };
    const mouseOpts = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 0, buttons: 1 };

    el.dispatchEvent(new PointerEvent('pointerdown', ptrOpts));
    el.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
    await sleep(40);
    el.dispatchEvent(new PointerEvent('pointerup', { ...ptrOpts, buttons: 0 }));
    el.dispatchEvent(new MouseEvent('mouseup', { ...mouseOpts, buttons: 0 }));
    el.click();
    await sleep(250);
    return true;
  }

  // Encontra o campo de prompt REAL na metade inferior da tela (jamais pega a barra de busca do topo!)
  function findPromptBox() {
    const pinhole = document.querySelector('#PINHOLE_TEXT_AREA_ELEMENT_ID');
    if (pinhole && isVisible(pinhole)) return pinhole;

    const minPromptTop = window.innerHeight * 0.22;

    // 1. Textareas visíveis fora do cabeçalho superior
    const textareas = queryAllDeep('textarea:not([disabled])').filter(
      (t) => isVisible(t) && t.getBoundingClientRect().top >= minPromptTop
    );
    if (textareas.length > 0) {
      return (
        textareas.find((t) =>
          /prompt|o que voc[êe] quer criar|describe|descreva|generate|gerar|video|v[íi]deo|imagem|image|criar|create/i.test(
            (t.placeholder || '') + ' ' + (t.getAttribute('aria-label') || '')
          )
        ) || textareas[textareas.length - 1]
      );
    }

    // 2. Editores ricos (Slate / Lexical / ProseMirror / div[contenteditable="true"])
    const editables = queryAllDeep('[contenteditable="true"], [role="textbox"]').filter(
      (e) => isVisible(e) && e.getBoundingClientRect().top >= minPromptTop && e.tagName !== 'INPUT'
    );
    if (editables.length > 0) {
      return (
        editables.find((e) =>
          /o que voc[êe] quer criar|prompt|create|criar|video|v[íi]deo/i.test(
            (e.getAttribute('aria-label') || '') + ' ' + (e.getAttribute('data-placeholder') || '') + ' ' + (e.innerText || '')
          )
        ) || editables[editables.length - 1]
      );
    }

    // 3. Fallback: input[type="text"] na parte inferior (nunca a busca do topo)
    const textInputs = queryAllDeep('input[type="text"]:not([disabled])').filter((inp) => {
      if (!isVisible(inp) || inp.getBoundingClientRect().top < minPromptTop) return false;
      const ph = (inp.placeholder || '') + ' ' + (inp.getAttribute('aria-label') || '');
      return /o que voc[êe] quer criar|prompt|create|criar|video|v[íi]deo/i.test(ph);
    });
    if (textInputs.length > 0) return textInputs[textInputs.length - 1];

    return null;
  }

  function getPromptValue(el) {
    if (!el || !document.contains(el)) return '';
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      return (el.value || '').trim();
    }
    const raw = (el.innerText || el.textContent || '').trim();
    // Ignora texto de placeholder interno do Slate/Lexical
    if (/^o que voc[êe] quer criar\??$/i.test(raw) || /^what do you want to create\??$/i.test(raw)) {
      return '';
    }
    return raw;
  }

  async function ensurePromptBoxOpen() {
    let box = findPromptBox();
    if (box) return box;

    const triggers = queryAllDeep('div, span, p, button').filter((el) => {
      if (!isVisible(el)) return false;
      const r = el.getBoundingClientRect();
      if (r.top < window.innerHeight * 0.25) return false;
      const txt = (el.innerText || '').trim();
      return txt.length < 45 && /o que voc[êe] quer criar|what do you want to create/i.test(txt);
    });

    if (triggers.length > 0) {
      await simpleClick(triggers[0]);
      await sleep(500);
      box = findPromptBox();
    }
    return box;
  }

  function getComposerContainer(promptBox) {
    if (!promptBox) return document.body;
    let cur = promptBox.parentElement;
    for (let i = 0; i < 11 && cur && cur !== document.body; i++) {
      const btns = cur.querySelectorAll('button');
      if (btns.length >= 2) {
        const hasComposerControls = Array.from(btns).some((b) =>
          /nano banana|omniflash|veo|imagen|v[íi]deo|720p|1080p|arrow_forward|create|criar|gerar|x1|x2|x3|x4/i.test(
            (b.innerText || '') + ' ' + (b.innerHTML || '') + ' ' + (b.getAttribute('aria-label') || '')
          )
        );
        if (hasComposerControls) return cur;
      }
      cur = cur.parentElement;
    }
    return promptBox.parentElement || document.body;
  }

  // INSERÇÃO DE TEXTO BLINDADA EM 4 CAMADAS (funciona em React textarea, Slate.js, Lexical e ProseMirror mesmo sem foco do SO!)
  async function setPromptTextVerified(promptBox, text, logs) {
    if (!promptBox || !document.contains(promptBox)) {
      return { ok: false, length: 0, method: 'detached' };
    }

    try { window.focus(); } catch (_) {}
    promptBox.click();
    promptBox.focus();
    await sleep(150);

    const expectedSnippet = text.slice(0, 18).toLowerCase();
    const isLoaded = () => {
      const val = getPromptValue(promptBox);
      return val.length >= Math.min(20, text.length) && val.toLowerCase().includes(expectedSnippet);
    };

    // === CAMADA 1: Textarea / Input via React Native Value Setter ===
    if (promptBox.tagName === 'TEXTAREA' || promptBox.tagName === 'INPUT') {
      const proto = promptBox.tagName === 'TEXTAREA'
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;

      if (setter) {
        setter.call(promptBox, '');
        promptBox.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        await sleep(60);
        setter.call(promptBox, text);
      } else {
        promptBox.value = text;
      }

      promptBox.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data: text, inputType: 'insertText' }));
      promptBox.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      await sleep(250);

      if (isLoaded()) {
        logs.push({ level: 'success', text: `Prompt preenchido via React setter (${getPromptValue(promptBox).length} chars).` });
        return { ok: true, length: getPromptValue(promptBox).length, method: 'react-setter' };
      }

      // Tentativa 1B: execCommand em textarea
      promptBox.focus();
      promptBox.select();
      document.execCommand('insertText', false, text);
      await sleep(250);
      if (isLoaded()) {
        logs.push({ level: 'success', text: `Prompt preenchido via execCommand (${getPromptValue(promptBox).length} chars).` });
        return { ok: true, length: getPromptValue(promptBox).length, method: 'execCommand-ta' };
      }
    }

    // === CAMADA 2: ContentEditable (Slate / Lexical / ProseMirror) via ClipboardEvent('paste') text/plain ===
    // (É o método que funciona mesmo quando o foco do SO está no Chrome Side Panel!)
    try {
      promptBox.click();
      promptBox.focus();
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(promptBox);
      sel.removeAllRanges();
      sel.addRange(range);
      await sleep(80);

      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      const pasteEvt = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        composed: true,
        clipboardData: dt
      });
      promptBox.dispatchEvent(pasteEvt);
      await sleep(350);

      if (isLoaded()) {
        logs.push({ level: 'success', text: `Prompt colado no editor via ClipboardEvent (${getPromptValue(promptBox).length} chars).` });
        return { ok: true, length: getPromptValue(promptBox).length, method: 'clipboard-paste' };
      }
    } catch (e) {
      logs.push({ level: 'warning', text: `ClipboardEvent paste falhou: ${e.message}` });
    }

    // === CAMADA 3: InputEvent('beforeinput') + execCommand('insertText') ===
    try {
      promptBox.click();
      promptBox.focus();
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(promptBox);
      sel.removeAllRanges();
      sel.addRange(range);
      await sleep(60);

      promptBox.dispatchEvent(
        new InputEvent('beforeinput', {
          bubbles: true,
          cancelable: true,
          composed: true,
          inputType: 'insertText',
          data: text
        })
      );
      await sleep(150);

      if (!isLoaded()) {
        document.execCommand('delete', false, null);
        document.execCommand('insertText', false, text);
        await sleep(250);
      }

      if (isLoaded()) {
        logs.push({ level: 'success', text: `Prompt inserido via beforeinput/execCommand (${getPromptValue(promptBox).length} chars).` });
        return { ok: true, length: getPromptValue(promptBox).length, method: 'beforeinput' };
      }
    } catch (_) {}

    // === CAMADA 4: Fallback DOM direto ===
    try {
      promptBox.focus();
      promptBox.textContent = text;
      promptBox.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data: text, inputType: 'insertText' }));
      promptBox.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      await sleep(300);

      if (isLoaded()) {
        logs.push({ level: 'info', text: `Prompt inserido via DOM textContent (${getPromptValue(promptBox).length} chars).` });
        return { ok: true, length: getPromptValue(promptBox).length, method: 'dom-fallback' };
      }
    } catch (_) {}

    return { ok: false, length: getPromptValue(promptBox).length, method: 'failed' };
  }

  function findModelPill(composer) {
    const scope = composer || document;
    const buttons = Array.from(scope.querySelectorAll('button')).filter(isVisible);
    return (
      buttons.find((b) =>
        /nano banana|omniflash|veo\s*\d|imagen\s*\d|v[íi]deo\s*[·•-]|720p|1080p/i.test(
          (b.innerText || '') + ' ' + (b.getAttribute('aria-label') || '')
        )
      ) ||
      buttons.find((b) => /\bx[1-4]\b/i.test(b.innerText || ''))
    );
  }

  function isCurrentlyImageModel(composer) {
    const pill = findModelPill(composer);
    if (!pill) return false;
    const txt = (pill.innerText || '').toLowerCase();
    return txt.includes('nano banana') || txt.includes('imagen') || /^imagem\b|^image\b/.test(txt.trim());
  }

  function isCurrentlyVideoModel(composer) {
    const pill = findModelPill(composer);
    if (!pill) return false;
    const txt = (pill.innerText || '').toLowerCase();
    return /v[íi]deo|720p|1080p|veo|omniflash/.test(txt) && !txt.includes('nano banana') && !txt.includes('imagen');
  }

  function findOptionInOpenMenus(regexList) {
    const menuRoots = queryAllDeep(
      '[role="dialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper], [class*="Popover"], [class*="popover"], [class*="dropdown"]'
    ).filter(isVisible);

    const searchScopes = menuRoots.length > 0 ? menuRoots : [document];

    for (const root of searchScopes) {
      const nodes = Array.from(
        root.querySelectorAll('[role="option"], [role="menuitem"], [role="menuitemradio"], [role="tab"], [role="radio"], button, li')
      ).filter(isVisible);

      for (const regex of regexList) {
        const matched = nodes.filter((el) => {
          const txt = (el.innerText || '').trim();
          const aria = (el.getAttribute('aria-label') || '').trim();
          if (txt.length > 90) return false;
          return regex.test(txt) || regex.test(aria);
        });
        if (matched.length > 0) {
          matched.sort((a, b) => (a.innerText || '').length - (b.innerText || '').length);
          return matched[0];
        }
      }
    }
    return null;
  }

  async function closeOpenMenus() {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
    await sleep(250);
  }

  async function applySettings(mode, settings, force = false) {
    const logs = [];
    if (window.__FN_SETTINGS_APPLIED__ && !force) {
      return { success: true, skipped: true, logs };
    }

    const promptBox = await ensurePromptBoxOpen();
    const composer = getComposerContainer(promptBox);
    const isImageMode = mode === 'create-image';
    const targetModel = isImageMode ? settings.imageModel || 'Nano Banana Pro' : settings.videoModel || 'MANUAL';
    const isPortrait = (settings.aspectRatio || 'portrait') === 'portrait';
    const targetCount = String(settings.outputCount || '1');

    const pillNow = findModelPill(composer);
    const pillTextNow = pillNow ? pillNow.innerText.replace(/\s+/g, ' ').trim() : '';

    if (!isImageMode && targetModel === 'MANUAL') {
      if (settings.blockNanoBanana !== false && isCurrentlyImageModel(composer)) {
        return {
          success: false,
          fatal: true,
          logs,
          error: `TRAVA DE SEGURANÇA: O Flow está em "${pillTextNow}" (Imagem). Troque manualmente para Vídeo no Flow antes de executar.`
        };
      }
      logs.push({ level: 'success', text: `Mantendo configuração atual do Flow: "${pillTextNow || 'Vídeo'}"` });
      window.__FN_SETTINGS_APPLIED__ = true;
      return { success: true, logs };
    }

    if (!isImageMode && isCurrentlyVideoModel(composer) && pillTextNow.toLowerCase().includes(targetModel.toLowerCase())) {
      logs.push({ level: 'success', text: `Flow já está configurado em "${pillTextNow}".` });
      window.__FN_SETTINGS_APPLIED__ = true;
      return { success: true, logs };
    }

    if (pillNow) {
      logs.push({ level: 'info', text: `Abrindo menu do modelo ("${pillTextNow}")...` });
      await radixClick(pillNow);
      await sleep(650);

      const mediaTabRegexes = isImageMode
        ? [/^imagens?$/i, /^images?$/i, /criar imagem/i, /create image/i]
        : [/^v[íi]deos?$/i, /^videos?$/i, /gerar v[íi]deo/i, /create video/i];

      const mediaTab = findOptionInOpenMenus(mediaTabRegexes);
      if (mediaTab && mediaTab !== pillNow) {
        await radixClick(mediaTab);
        logs.push({ level: 'info', text: `Aba clicada: "${mediaTab.innerText.trim()}"` });
        await sleep(550);
      }

      const targetRegex = new RegExp(targetModel.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&').replace(/\s+/g, '\\s*'), 'i');
      let modelOpt = findOptionInOpenMenus([targetRegex]);
      if (!modelOpt) {
        const subModelBtn = findOptionInOpenMenus([/nano banana/i, /omniflash/i, /veo/i, /imagen/i, /modelo/i, /model/i]);
        if (subModelBtn && subModelBtn !== pillNow) {
          await radixClick(subModelBtn);
          await sleep(550);
          modelOpt = findOptionInOpenMenus([targetRegex, isImageMode ? /nano banana/i : /omniflash|veo/i]);
        }
      }
      if (modelOpt && modelOpt !== pillNow) {
        await radixClick(modelOpt);
        logs.push({ level: 'success', text: `Modelo selecionado: "${modelOpt.innerText.replace(/\s+/g, ' ').trim()}"` });
        await sleep(500);
      }

      const ratioOpt = findOptionInOpenMenus(
        isPortrait ? [/9:16/i, /retrato/i, /portrait/i, /vertical/i] : [/16:9/i, /paisagem/i, /landscape/i, /horizontal/i]
      );
      if (ratioOpt && ratioOpt !== pillNow) {
        await radixClick(ratioOpt);
        await sleep(350);
      }

      const countOpt = findOptionInOpenMenus([new RegExp(`^x?${targetCount}$`, 'i')]);
      if (countOpt && countOpt !== pillNow) {
        await radixClick(countOpt);
        await sleep(350);
      }

      await closeOpenMenus();
      await sleep(350);
    }

    if (!isImageMode && settings.blockNanoBanana !== false && isCurrentlyImageModel(composer)) {
      const pillAfter = findModelPill(composer);
      return {
        success: false,
        fatal: true,
        logs,
        error: `TRAVA DE SEGURANÇA: O Flow ainda está em "${pillAfter ? pillAfter.innerText.replace(/\s+/g, ' ').trim() : 'Nano Banana'}" (Imagem). Troque manualmente para Vídeo e execute novamente.`
      };
    }

    window.__FN_SETTINGS_APPLIED__ = true;
    return { success: true, logs };
  }

  function findExactSubmitButton(composer) {
    const scope = composer || document;
    const allBtns = Array.from(scope.querySelectorAll('button')).filter(isVisible);
    if (allBtns.length === 0) return null;

    const explicit = allBtns.find((b) => {
      const html = (b.innerHTML || '').toLowerCase();
      const txt = (b.innerText || '').trim().toLowerCase();
      const aria = (b.getAttribute('aria-label') || '').toLowerCase();
      return (
        html.includes('arrow_forward') ||
        txt === 'arrow_forward' ||
        txt === 'create' ||
        txt === 'criar' ||
        txt === 'generate' ||
        txt === 'gerar' ||
        aria.includes('enviar') ||
        aria.includes('gerar') ||
        aria.includes('generate') ||
        aria.includes('submit') ||
        aria.includes('create') ||
        aria.includes('criar')
      );
    });
    if (explicit) return explicit;

    const compRect = scope.getBoundingClientRect();
    const bottomThreshold = compRect.top + compRect.height * 0.55;
    const bottomBtns = allBtns.filter((b) => {
      const r = b.getBoundingClientRect();
      return r.top >= bottomThreshold && r.width <= 120;
    });

    if (bottomBtns.length > 0) {
      bottomBtns.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
      return bottomBtns[0];
    }
    return null;
  }

  function isButtonEnabled(btn) {
    if (!btn || !document.contains(btn)) return false;
    if (btn.disabled) return false;
    if (btn.getAttribute('aria-disabled') === 'true') return false;
    const style = window.getComputedStyle(btn);
    if (style.pointerEvents === 'none') return false;
    if (parseFloat(style.opacity || '1') < 0.45) return false;
    return true;
  }

  function getAttachmentState(composer) {
    if (!composer || !document.contains(composer)) return { count: 0, uploading: false, hasErrorIcon: false };
    const compRect = composer.getBoundingClientRect();
    const topHalfLimit = compRect.top + compRect.height * 0.52;

    const thumbs = Array.from(composer.querySelectorAll('img')).filter((img) => {
      if (!isVisible(img)) return false;
      const r = img.getBoundingClientRect();
      return r.top <= topHalfLimit && r.width >= 20 && r.width <= 160;
    });

    let uploading = false;
    for (const img of thumbs) {
      const st = window.getComputedStyle(img);
      const filter = st.filter || '';
      const cls = (img.className || '') + ' ' + (img.parentElement?.className || '');
      if (!img.complete || img.naturalWidth === 0 || /blur/i.test(filter) || /blur|loading|pulse|animate/i.test(cls)) {
        uploading = true;
      }
    }

    const spinners = Array.from(
      composer.querySelectorAll('[role="progressbar"], [aria-busy="true"], [class*="spinner"], [class*="loading"], [class*="progress"]')
    ).filter(isVisible);
    if (spinners.length > 0) uploading = true;

    const topIcons = Array.from(composer.querySelectorAll('i, svg, span, button')).filter((el) => {
      if (!isVisible(el)) return false;
      const r = el.getBoundingClientRect();
      if (r.top > topHalfLimit) return false;
      const txt = (el.innerText || '').trim().toLowerCase();
      const aria = (el.getAttribute('aria-label') || '').toLowerCase();
      return txt === 'error' || txt === 'error_outline' || aria.includes('erro') || aria.includes('error');
    });

    return {
      count: thumbs.length,
      uploading,
      hasErrorIcon: topIcons.length > 0
    };
  }

  async function clearPreviousAttachments(composer, logs) {
    if (!composer) return;
    const compRect = composer.getBoundingClientRect();
    const topHalfLimit = compRect.top + compRect.height * 0.48;

    const initial = getAttachmentState(composer);
    if (initial.count === 0 && !initial.hasErrorIcon) return;

    // Clica no X no topo direito do composer (se existir) para limpar todos os anexos da cena anterior de forma limpa
    const closeBtns = Array.from(composer.querySelectorAll('button')).filter((b) => {
      if (!isVisible(b)) return false;
      const r = b.getBoundingClientRect();
      const isTopRight = r.top <= topHalfLimit && r.right >= compRect.right - 75;
      const txt = (b.innerText || '').trim().toLowerCase();
      const aria = (b.getAttribute('aria-label') || '').toLowerCase();
      return isTopRight && (txt === 'close' || txt === '×' || txt === 'x' || aria.includes('fechar') || aria.includes('close') || Boolean(b.querySelector('svg')));
    });

    if (closeBtns.length > 0) {
      logs.push({ level: 'info', text: `Limpando ${initial.count} anexo(s) antigo(s) via botão fechar do composer...` });
      await simpleClick(closeBtns[0]);
      await sleep(500);
      await ensurePromptBoxOpen();
      await sleep(400);
      return;
    }

    // Fallback: remove miniatura por miniatura
    for (let round = 0; round < 5; round++) {
      const imgs = Array.from(composer.querySelectorAll('img')).filter((img) => {
        if (!isVisible(img)) return false;
        const r = img.getBoundingClientRect();
        return r.top <= topHalfLimit && r.width >= 20 && r.width <= 160;
      });
      if (imgs.length === 0) break;
      let removed = false;
      for (const img of imgs) {
        const parent = img.parentElement;
        if (!parent) continue;
        parent.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
        await sleep(120);
        const rmBtn = Array.from(parent.querySelectorAll('button')).find(isVisible);
        if (rmBtn) {
          await simpleClick(rmBtn);
          removed = true;
          await sleep(250);
        }
      }
      if (!removed) break;
    }
  }

  function dataUrlToFile(dataUrl, filename) {
    const parts = dataUrl.split(',');
    const mime = (parts[0].match(/:(.*?);/) || [])[1] || 'image/png';
    const bin = atob(parts[1]);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new File([arr], filename, { type: mime });
  }

  // Anexa 1 ARQUIVO POR VEZ, re-localizando o composer/input a cada foto e confirmando que o Flow recebeu cada personagem!
  async function attachReferenceFilesOneByOne(refFiles, logs) {
    if (!refFiles || refFiles.length === 0) return 0;

    const limited = refFiles.slice(0, 3);
    let attachedCount = 0;

    for (let i = 0; i < limited.length; i++) {
      const rf = limited[i];
      const file = dataUrlToFile(rf.dataUrl, rf.name);

      // Re-localiza promptBox e composer FRESCOS antes de cada foto (React pode ter remontado o DOM!)
      let promptBox = await ensurePromptBoxOpen();
      let composer = getComposerContainer(promptBox);
      const beforeState = getAttachmentState(composer);
      const beforeCount = beforeState.count;

      logs.push({ level: 'info', text: `Anexando personagem ${i + 1}/${limited.length}: ${rf.name}...` });

      let fileInputs = Array.from(composer.querySelectorAll('input[type="file"]'));
      if (fileInputs.length === 0) {
        fileInputs = queryAllDeep('input[type="file"]').filter((inp) => {
          const acc = inp.getAttribute('accept') || '';
          return acc.includes('image') || acc === '' || acc.includes('*');
        });
      }

      let addedThisFile = false;

      // Tentativa A: via input[type="file"] (1 arquivo único + apenas evento 'change')
      if (fileInputs.length > 0) {
        const targetInput = fileInputs[0];
        try {
          // Reseta value para garantir que o evento 'change' dispare mesmo se reenviar o mesmo personagem
          targetInput.value = '';
        } catch (_) {}

        const dt = new DataTransfer();
        dt.items.add(file);
        targetInput.files = dt.files;
        targetInput.dispatchEvent(new Event('change', { bubbles: true, composed: true }));

        // Aguarda até 12s a contagem de miniaturas subir e o upload desta foto concluir
        const startA = Date.now();
        while (Date.now() - startA < 12000) {
          await sleep(800);
          promptBox = findPromptBox() || promptBox;
          composer = getComposerContainer(promptBox);
          const cur = getAttachmentState(composer);
          if (cur.count > beforeCount) {
            addedThisFile = true;
            if (!cur.uploading) break;
          }
          // Se após 4s não apareceu nenhuma miniatura nova, cai para o fallback Clipboard
          if (!addedThisFile && Date.now() - startA >= 4000) {
            break;
          }
        }
      }

      // Tentativa B (Fallback): ClipboardEvent('paste') da imagem direto no promptBox!
      if (!addedThisFile) {
        promptBox = await ensurePromptBoxOpen();
        composer = getComposerContainer(promptBox);
        if (promptBox) {
          promptBox.click();
          promptBox.focus();
          const dt = new DataTransfer();
          dt.items.add(file);
          promptBox.dispatchEvent(
            new ClipboardEvent('paste', {
              bubbles: true,
              cancelable: true,
              composed: true,
              clipboardData: dt
            })
          );

          const startB = Date.now();
          while (Date.now() - startB < 12000) {
            await sleep(800);
            promptBox = findPromptBox() || promptBox;
            composer = getComposerContainer(promptBox);
            const cur = getAttachmentState(composer);
            if (cur.count > beforeCount) {
              addedThisFile = true;
              if (!cur.uploading) break;
            }
          }
        }
      }

      if (addedThisFile) {
        attachedCount++;
        logs.push({ level: 'success', text: `Foto ${i + 1}/${limited.length} (${rf.name}) anexada com sucesso!` });
      } else {
        logs.push({ level: 'warning', text: `Não foi possível confirmar a miniatura de ${rf.name}.` });
      }

      // Pequena pausa entre um personagem e o próximo
      await sleep(700);
    }

    // Espera final: garante que NENHUMA miniatura ficou ainda em blur/uploading
    const waitUploadStart = Date.now();
    while (Date.now() - waitUploadStart < 25000) {
      const freshBox = findPromptBox();
      const freshComp = getComposerContainer(freshBox);
      const st = getAttachmentState(freshComp);
      if (!st.uploading) break;
      await sleep(900);
    }

    return attachedCount;
  }

  window.__FN_POSTER_ATTEMPTS__ = new Map();
  window.__FN_LAST_SUBMIT_TS__ = 0;

  function extractVideoSrc(videoEl) {
    if (!videoEl) return '';
    const candidates = [
      videoEl.currentSrc,
      videoEl.src,
      videoEl.getAttribute('src')
    ];
    const sources = videoEl.querySelectorAll('source');
    for (const s of sources) {
      candidates.push(s.src, s.getAttribute('src'));
    }
    for (const c of candidates) {
      if (c && (c.startsWith('http://') || c.startsWith('https://') || c.startsWith('blob:'))) {
        return c;
      }
    }
    return '';
  }

  function getAllVideoUrls() {
    const videos = queryAllDeep('video');
    const urls = [];
    for (const v of videos) {
      const src = extractVideoSrc(v);
      if (src) urls.push(src);
    }
    return Array.from(new Set(urls));
  }

  // Lê também recursos de vídeo carregados na rede pela página desde o envio (fallback extra para <video> oculto)
  function getRecentNetworkVideoUrls(sinceTs) {
    try {
      const entries = performance.getEntriesByType('resource') || [];
      const found = [];
      const minStart = Math.max(0, sinceTs - performance.timeOrigin);
      for (const e of entries) {
        if (!e || !e.name || e.startTime < minStart) continue;
        const url = e.name;
        if (!url.startsWith('http')) continue;
        if (
          /\.mp4(\?|$)|mime=video|video%2Fmp4|media\/video|generated_video|video-fx/i.test(url) &&
          !/thumbnail|poster|avatar|icon|logo/i.test(url)
        ) {
          found.push(url);
        }
      }
      return Array.from(new Set(found)).reverse();
    } catch (_) {
      return [];
    }
  }

  // Encontra TODOS os cards de mídia na grade do Flow (suporta tanto <img> quanto <video> cards!)
  function getGridCardEntries() {
    const promptBox = findPromptBox();
    const composer = promptBox ? getComposerContainer(promptBox) : null;
    const mediaNodes = queryAllDeep('img, video').filter((el) => {
      if (!isVisible(el)) return false;
      if (composer && composer.contains(el)) return false;
      const r = el.getBoundingClientRect();
      // Ignora ícones pequenos, avatares, cabeçalho e sidebar esquerda
      return r.width >= 95 && r.height >= 110 && r.left >= 110 && r.top >= 45;
    });

    const entries = [];
    const seenCardEls = new Set();

    for (const mediaEl of mediaNodes) {
      const isVideoTag = mediaEl.tagName === 'VIDEO';
      const posterSrc = isVideoTag
        ? (extractVideoSrc(mediaEl) || mediaEl.poster || mediaEl.getAttribute('poster') || `video_${Math.round(mediaEl.getBoundingClientRect().left)}_${Math.round(mediaEl.getBoundingClientRect().top)}`)
        : (mediaEl.src || mediaEl.currentSrc || '');
      if (!posterSrc) continue;

      const mediaRect = mediaEl.getBoundingClientRect();
      let cardEl = mediaEl.parentElement || mediaEl;
      let cur = mediaEl.parentElement;
      for (let i = 0; i < 6 && cur && cur !== document.body; i++) {
        const cr = cur.getBoundingClientRect();
        if (cr.width > 560 || cr.height > 720) break;
        if (cr.width >= mediaRect.width - 4 && cr.height >= mediaRect.height - 4) {
          cardEl = cur;
        }
        cur = cur.parentElement;
      }

      if (seenCardEls.has(cardEl)) continue;
      seenCardEls.add(cardEl);

      const cardRect = cardEl.getBoundingClientRect();
      const cardText = (cardEl.innerText || '').trim();

      const hasSpinner = Boolean(
        cardEl.querySelector('[role="progressbar"], [aria-busy="true"], [class*="spinner"], [class*="loading"], [class*="progress"]')
      );
      const isGenerating =
        hasSpinner ||
        /\b\d{1,3}%\b/.test(cardText) ||
        /generating|rendering|processing|queued|gerando|renderizando|em andamento|na fila/i.test(cardText);

      // Detecta card de vídeo: tag <video>, ícone play_arrow/play_circle, duração 0:10 ou badge circular no canto superior esquerdo
      let hasPlayIcon = isVideoTag || Boolean(cardEl.querySelector('video'));
      if (!hasPlayIcon) {
        const playNodes = cardEl.querySelectorAll('i, svg, span, div, button');
        for (const n of playNodes) {
          if (!isVisible(n)) continue;
          const nt = (n.textContent || '').trim().toLowerCase();
          const na = (n.getAttribute('aria-label') || '').toLowerCase();
          if (
            nt === 'play_arrow' ||
            nt === 'play_circle' ||
            nt === 'play_circle_filled' ||
            nt === 'videocam' ||
            na.includes('play') ||
            na.includes('reproduzir')
          ) {
            hasPlayIcon = true;
            break;
          }
          // Badge circular de play no canto superior esquerdo do card (exatamente como no layout atual do Flow)
          const nr = n.getBoundingClientRect();
          const relX = nr.left - cardRect.left;
          const relY = nr.top - cardRect.top;
          if (
            relX >= -2 && relX <= 48 &&
            relY >= -2 && relY <= 48 &&
            nr.width >= 10 && nr.width <= 42 &&
            nr.height >= 10 && nr.height <= 42 &&
            (n.tagName.toLowerCase() === 'svg' || n.tagName === 'I' || (n.querySelector && n.querySelector('svg')))
          ) {
            hasPlayIcon = true;
            break;
          }
        }
      }
      if (!hasPlayIcon && /\b0:\d{2}\b/.test(cardText)) {
        hasPlayIcon = true;
      }

      const looksLikeUploadedImage = /\.(png|jpg|jpeg|webp)\b|__default|__executivo|character sheet/i.test(cardText);

      entries.push({
        cardEl,
        img: mediaEl,
        isVideoTag,
        posterSrc,
        cardText,
        isGenerating,
        hasPlayIcon: hasPlayIcon && !looksLikeUploadedImage,
        looksLikeUploadedImage,
        top: cardRect.top,
        left: cardRect.left
      });
    }

    // Ordena do topo-esquerda para baixo-direita (mais recente primeiro!)
    entries.sort((a, b) => {
      if (Math.abs(a.top - b.top) > 40) return a.top - b.top;
      return a.left - b.left;
    });
    return entries;
  }

  function snapshotMedia(mediaType) {
    const videoUrls = getAllVideoUrls();
    const cards = getGridCardEntries();
    const posterUrls = Array.from(new Set(cards.map((c) => c.posterSrc).filter(Boolean)));
    if (mediaType === 'image') {
      return { urls: posterUrls, videoUrls, posterUrls };
    }
    return { urls: videoUrls, videoUrls, posterUrls };
  }

  function dispatchFullHover(el) {
    if (!el || !document.contains(el)) return;
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const ptrOpts = { bubbles: true, composed: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', isPrimary: true };
    const mouseOpts = { bubbles: true, composed: true, clientX: x, clientY: y };
    el.dispatchEvent(new PointerEvent('pointerover', ptrOpts));
    el.dispatchEvent(new PointerEvent('pointerenter', { ...ptrOpts, bubbles: false }));
    el.dispatchEvent(new MouseEvent('mouseover', mouseOpts));
    el.dispatchEvent(new MouseEvent('mouseenter', { ...mouseOpts, bubbles: false }));
    el.dispatchEvent(new MouseEvent('mousemove', mouseOpts));
  }

  // Clica exatamente no CENTRO da miniatura do card (NUNCA nos botões ♡ / ⋮ do canto superior direito!)
  async function clickCardCenter(card) {
    const target = card.img || card.cardEl;
    if (!target || !document.contains(target)) return false;
    target.scrollIntoView({ behavior: 'instant', block: 'center' });
    await sleep(100);

    const r = target.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;

    // Descobre o elemento exatamente sob o centro da imagem (garantindo que não é botão ♡/⋮/lixeira)
    let hitEl = document.elementFromPoint(cx, cy) || target;
    const hitBtn = hitEl.closest ? hitEl.closest('button') : null;
    if (hitBtn) {
      const btnInfo = ((hitBtn.innerText || '') + ' ' + (hitBtn.getAttribute('aria-label') || '')).toLowerCase();
      if (/favorite|heart|like|curtir|more|menu|delete|trash|lixeira|excluir|remover/.test(btnInfo)) {
        hitEl = target;
      }
    }

    const ptrOpts = { bubbles: true, cancelable: true, composed: true, clientX: cx, clientY: cy, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1 };
    const mouseOpts = { bubbles: true, cancelable: true, composed: true, clientX: cx, clientY: cy, button: 0, buttons: 1 };

    hitEl.dispatchEvent(new PointerEvent('pointerdown', ptrOpts));
    hitEl.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
    await sleep(40);
    hitEl.dispatchEvent(new PointerEvent('pointerup', { ...ptrOpts, buttons: 0 }));
    hitEl.dispatchEvent(new MouseEvent('mouseup', { ...mouseOpts, buttons: 0 }));
    hitEl.dispatchEvent(new MouseEvent('click', { ...mouseOpts, buttons: 0 }));
    await sleep(350);
    return true;
  }

  async function closeVideoViewerOverlay() {
    for (let i = 0; i < 2; i++) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
      await sleep(300);
    }

    const dialogs = queryAllDeep('[role="dialog"], [aria-modal="true"]').filter(isVisible);
    for (const dlg of dialogs) {
      const closeBtn = Array.from(dlg.querySelectorAll('button')).find((b) => {
        if (!isVisible(b)) return false;
        const txt = (b.innerText || '').trim().toLowerCase();
        const aria = (b.getAttribute('aria-label') || '').toLowerCase();
        return txt === 'close' || txt === 'arrow_back' || txt === '×' || aria.includes('close') || aria.includes('fechar') || aria.includes('back') || aria.includes('voltar');
      });
      if (closeBtn) {
        await simpleClick(closeBtn);
        await sleep(300);
      }
    }

    if (!findPromptBox()) {
      const topBackBtn = queryAllDeep('button').find((b) => {
        if (!isVisible(b)) return false;
        const r = b.getBoundingClientRect();
        if (r.top > 95 || r.left < 110) return false;
        const txt = (b.innerText || '').trim().toLowerCase();
        const html = (b.innerHTML || '').toLowerCase();
        const aria = (b.getAttribute('aria-label') || '').toLowerCase();
        return txt === 'arrow_back' || txt === 'close' || html.includes('arrow_back') || aria.includes('back') || aria.includes('voltar') || aria.includes('close') || aria.includes('fechar');
      });
      if (topBackBtn) {
        await simpleClick(topBackBtn);
        await sleep(450);
      }
    }
  }

  // Aciona o botão Download nativo (seja dentro do viewer aberto ou em um menu aberto) e aguarda o background renomear!
  async function triggerNativeDownloadButton(searchRoot, downloadMeta) {
    if (!downloadMeta || downloadMeta.autoDownload === false) return null;

    const scope = searchRoot || document;
    const candidates = Array.from(
      scope.querySelectorAll('button, a, [role="menuitem"], [role="option"]')
    ).filter(isVisible);

    const dlBtn = candidates.find((el) => {
      const txt = (el.innerText || '').trim().toLowerCase();
      const aria = (el.getAttribute('aria-label') || '').toLowerCase();
      const title = (el.getAttribute('title') || '').toLowerCase();
      const html = (el.innerHTML || '').toLowerCase();
      if (txt.length > 50) return false;
      return (
        txt === 'download' ||
        txt === 'baixar' ||
        txt === 'fazer download' ||
        txt === 'file_download' ||
        txt === 'save_alt' ||
        aria.includes('download') ||
        aria.includes('baixar') ||
        title.includes('download') ||
        title.includes('baixar') ||
        html.includes('>download<') ||
        html.includes('file_download')
      );
    });

    if (!dlBtn) return null;

    // Arma a renomeação automática no background.js ANTES de clicar!
    await chrome.runtime.sendMessage({
      type: 'ARM_DOWNLOAD_RENAME',
      data: {
        folder: downloadMeta.folder,
        fileId: downloadMeta.fileId,
        mediaType: 'video',
        autoRename: downloadMeta.autoRename
      }
    });

    await radixClick(dlBtn);
    await sleep(700);

    // Se abriu um submenu de resolução/formato (ex: "Original size (720p)", "720p", "1080p", "MP4") — nunca escolher GIF!
    const qualityOpt = findOptionInOpenMenus([
      /original\s*size/i,
      /tamanho\s*original/i,
      /720p/i,
      /1080p/i,
      /mp4/i,
      /v[íi]deo/i
    ]);
    if (qualityOpt && qualityOpt !== dlBtn && !/gif/i.test(qualityOpt.innerText || '')) {
      await radixClick(qualityOpt);
      await sleep(700);
    }

    // Aguarda até 6s pela confirmação de que o Chrome iniciou o download e aplicou o nome da cena
    const waitStart = Date.now();
    while (Date.now() - waitStart < 6000) {
      const chk = await chrome.runtime.sendMessage({ type: 'CHECK_ARMED_DOWNLOAD' }).catch(() => null);
      if (chk && chk.captured) {
        return { alreadyDownloaded: true, filename: chk.filename };
      }
      await sleep(500);
    }
    return null;
  }

  // Fallback via menu ⋮ (more_vert) no canto superior direito do próprio card!
  async function tryCardMenuNativeDownload(card, downloadMeta) {
    if (!card || !card.cardEl || !document.contains(card.cardEl) || !downloadMeta) return null;

    dispatchFullHover(card.cardEl);
    dispatchFullHover(card.img);
    await sleep(500);

    const cardRect = card.cardEl.getBoundingClientRect();
    const cardBtns = Array.from(card.cardEl.querySelectorAll('button')).filter(isVisible);

    // Encontra especificamente o botão ⋮ (more_vert) no topo direito do card (JAMAIS o ♡ favorite!)
    let moreBtn = cardBtns.find((b) => {
      const txt = (b.innerText || '').trim().toLowerCase();
      const aria = (b.getAttribute('aria-label') || '').toLowerCase();
      const html = (b.innerHTML || '').toLowerCase();
      return (
        txt === 'more_vert' ||
        txt === 'more_horiz' ||
        html.includes('more_vert') ||
        aria.includes('more') ||
        aria.includes('mais') ||
        aria.includes('menu') ||
        aria.includes('opções') ||
        aria.includes('options')
      );
    });

    // Fallback geométrico: se há 2 botões no topo direito (♡ e ⋮), pega o MAIS À DIREITA!
    if (!moreBtn) {
      const topRightBtns = cardBtns.filter((b) => {
        const r = b.getBoundingClientRect();
        const txt = ((b.innerText || '') + ' ' + (b.getAttribute('aria-label') || '')).toLowerCase();
        if (/favorite|heart|like|curtir/.test(txt)) return false;
        return r.top <= cardRect.top + 65 && r.right >= cardRect.right - 70;
      });
      if (topRightBtns.length > 0) {
        topRightBtns.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
        moreBtn = topRightBtns[0];
      }
    }

    if (!moreBtn) return null;

    await radixClick(moreBtn);
    await sleep(600);

    const menuRoots = queryAllDeep('[role="menu"], [role="dialog"], [data-radix-popper-content-wrapper], [class*="Popover"]').filter(isVisible);
    const dlResult = await triggerNativeDownloadButton(menuRoots[0] || document, downloadMeta);
    await closeOpenMenus();
    return dlResult;
  }

  // Motor Triplo de Extração/Download de Vídeo de um Card (v3.16):
  //   Camada A: Hover completo -> lê <video> montado
  //   Camada B: Clique no CENTRO da imagem -> abre player -> lê <video src> OU clica no Download nativo do player
  //   Camada C: Menu ⋮ do card -> clica no Download nativo do Flow (renomeado via onDeterminingFilename!)
  async function extractVideoFromCard(card, baselineVideoSet, allowModalOpen = true, downloadMeta = null) {
    if (!card || !card.cardEl || !document.contains(card.cardEl)) return null;

    // Se o próprio card já é um <video> com src válido
    if (card.isVideoTag) {
      const directSrc = extractVideoSrc(card.img);
      if (directSrc && !baselineVideoSet.has(directSrc)) {
        return { mediaUrl: directSrc, method: 'card-video-tag' };
      }
    }

    // CAMADA A: Hover no card para ativar preview <video> inline
    dispatchFullHover(card.cardEl);
    dispatchFullHover(card.img);
    await sleep(1200);

    for (const url of getAllVideoUrls()) {
      if (!baselineVideoSet.has(url)) {
        return { mediaUrl: url, method: 'hover' };
      }
    }

    const innerVid = card.cardEl.querySelector('video');
    if (innerVid) {
      const innerSrc = extractVideoSrc(innerVid);
      if (innerSrc && !baselineVideoSet.has(innerSrc)) {
        return { mediaUrl: innerSrc, method: 'card-inner-video' };
      }
    }

    if (!allowModalOpen) return null;

    // CAMADA B: Abre o player clicando no CENTRO da miniatura (NUNCA em ♡ ou ⋮!)
    const preOpenHasPrompt = Boolean(findPromptBox());
    await clickCardCenter(card);

    let foundUrl = null;
    let viewerOpened = false;
    const waitStart = Date.now();

    while (Date.now() - waitStart < 4800) {
      await sleep(450);

      // Verifica se abriu modal/viewer ou se navegou para a tela de detalhe
      const openDialog = queryAllDeep('[role="dialog"], [aria-modal="true"]').find((d) => isVisible(d) && d.getBoundingClientRect().width > 300);
      if (openDialog || (preOpenHasPrompt && !findPromptBox())) {
        viewerOpened = true;
      }

      const visibleVids = queryAllDeep('video').filter(isVisible);
      const allVids = visibleVids.length > 0 ? visibleVids : queryAllDeep('video');

      for (const v of allVids) {
        const src = extractVideoSrc(v);
        if (src && !baselineVideoSet.has(src)) {
          foundUrl = src;
          break;
        }
      }
      // Se abriu o viewer de um card de vídeo novo e há 1 <video> visível grande na tela, usa ele mesmo se baseline estava igual
      if (!foundUrl && viewerOpened && visibleVids.length > 0) {
        const bigVid = visibleVids.find((v) => v.getBoundingClientRect().width >= 180) || visibleVids[0];
        const src = extractVideoSrc(bigVid);
        if (src) {
          foundUrl = src;
          break;
        }
      }
      if (foundUrl) break;

      // Se após 1.8s o clique simples não abriu o player, tenta clique duplo no centro da imagem!
      if (!viewerOpened && Date.now() - waitStart > 1800 && Date.now() - waitStart < 2300) {
        await clickCardCenter(card);
      }
    }

    // Se o player abriu mas o Flow não expôs <video src> (ex: MediaSource), usa o botão Download nativo do próprio player!
    if (!foundUrl && viewerOpened && downloadMeta) {
      const openDialog = queryAllDeep('[role="dialog"], [aria-modal="true"]').find((d) => isVisible(d) && d.getBoundingClientRect().width > 300);
      const nativeDl = await triggerNativeDownloadButton(openDialog || document, downloadMeta);
      if (nativeDl && nativeDl.alreadyDownloaded) {
        await closeVideoViewerOverlay();
        return { alreadyDownloaded: true, filename: nativeDl.filename, method: 'viewer-native-download' };
      }
    }

    if (viewerOpened) {
      await closeVideoViewerOverlay();
    }

    if (foundUrl) {
      return { mediaUrl: foundUrl, method: 'modal-player' };
    }

    // CAMADA C: Fallback infalível — usa o menu ⋮ do próprio card na grade -> Download!
    if (card.hasPlayIcon && downloadMeta) {
      const menuDl = await tryCardMenuNativeDownload(card, downloadMeta);
      if (menuDl && menuDl.alreadyDownloaded) {
        return { alreadyDownloaded: true, filename: menuDl.filename, method: 'card-menu-download' };
      }
    }

    // Registra tentativa com cooldown (NUNCA bloqueia permanentemente um card com ícone de play na 1ª falha!)
    if (card.posterSrc) {
      const prev = window.__FN_POSTER_ATTEMPTS__.get(card.posterSrc) || { count: 0, lastTry: 0 };
      window.__FN_POSTER_ATTEMPTS__.set(card.posterSrc, {
        count: prev.count + 1,
        lastTry: Date.now()
      });
    }

    return null;
  }

  function detectFlowAlerts() {
    const alerts = queryAllDeep('[role="alert"], [class*="error"], [class*="toast"], [role="dialog"], [class*="warning"]').filter(isVisible);
    for (const a of alerts) {
      const txt = (a.innerText || '').trim();
      if (!txt || txt.length > 420) continue;
      if (/out of credits|insufficient credits|not enough credits|credit limit|sem cr[eé]ditos|cr[eé]ditos insuficientes|limite de cr[eé]ditos|limite di[aá]rio|daily limit|quota exceeded|cota atingida|limite atingido|monthly limit/i.test(txt)) {
        return { status: 'no_credits', error: txt.slice(0, 160) };
      }
      if (/couldn['’]?t generate|could not generate|unable to generate|policy|unsafe|violat|safety|harmful|guidelines|prominent people|public figure|celebrity|weapon|pol[ií]tica|inseguro|conte[uú]do bloqueado|diretrizes|n[ãa]o foi poss[íi]vel gerar|n[ãa]o pode ser gerado/i.test(txt)) {
        return { status: 'policy_block', error: txt.slice(0, 160) };
      }
      if (/something went wrong|failed to generate|erro ao gerar/i.test(txt)) {
        return { status: 'error', error: txt.slice(0, 160) };
      }
    }
    return null;
  }

  async function checkMediaStatus(mediaType, baselineUrls, baselinePosters = [], forceDeepScan = false, downloadMeta = null) {
    const baselineVideoSet = new Set(baselineUrls || []);
    const baselinePosterSet = new Set(baselinePosters || []);

    if (mediaType === 'image') {
      const imgs = queryAllDeep('img').filter((img) => {
        if (!isVisible(img)) return false;
        const rect = img.getBoundingClientRect();
        return rect.width >= 160 && rect.height >= 160 && rect.left >= 110;
      });
      for (const img of imgs) {
        const src = img.src || img.currentSrc;
        if (src && !baselineVideoSet.has(src) && !baselinePosterSet.has(src) && (src.startsWith('http') || src.startsWith('blob:') || src.startsWith('data:'))) {
          return { status: 'completed', mediaUrl: src };
        }
      }
      const alertStatus = detectFlowAlerts();
      return alertStatus || { status: 'processing' };
    }

    // === MODO VÍDEO (Detecção & Download Triplo v3.16) ===
    // 1. <video> ou <source> novo já no DOM
    for (const src of getAllVideoUrls()) {
      if (!baselineVideoSet.has(src)) {
        return { status: 'completed', mediaUrl: src, method: 'dom-video' };
      }
    }

    // 2. URLs de vídeo capturadas pelo MAIN world bridge (fetch / blob video/*) após o envio
    if (window.__FN_LAST_SUBMIT_TS__ > 0 && Array.isArray(window.__FN_BRIDGE_VIDEOS__)) {
      const recentBridge = window.__FN_BRIDGE_VIDEOS__
        .filter((item) => item && item.ts >= window.__FN_LAST_SUBMIT_TS__ - 2000 && item.url && !baselineVideoSet.has(item.url))
        .reverse();
      for (const item of recentBridge) {
        // Blobs video/* ou URLs explícitas videoplayback/.mp4 são vídeos garantidos
        if (item.via === 'blob-video' || item.via === 'fetch-video-response' || item.via === 'api-video-url') {
          return { status: 'completed', mediaUrl: item.url, method: item.via };
        }
        // Candidatos de campos JSON genéricos pedem confirmação de Content-Type no background.js
        return { status: 'candidate_url', mediaUrl: item.url, method: item.via };
      }
    }

    // 2b. Recursos .mp4 recém-carregados pela página após o submit (Performance API)
    if (window.__FN_LAST_SUBMIT_TS__ > 0) {
      const netVideos = getRecentNetworkVideoUrls(window.__FN_LAST_SUBMIT_TS__);
      for (const nv of netVideos) {
        if (!baselineVideoSet.has(nv)) {
          return { status: 'completed', mediaUrl: nv, method: 'network-resource' };
        }
      }
    }

    // 3. Alertas de política / créditos / erro
    const alertStatus = detectFlowAlerts();
    if (alertStatus) return alertStatus;

    // 4. Cards novos na grade (com respeito a cooldown em vez de blacklist permanente)
    const elapsedSinceSubmit = window.__FN_LAST_SUBMIT_TS__ ? Date.now() - window.__FN_LAST_SUBMIT_TS__ : 30000;
    const cards = getGridCardEntries();
    const now = Date.now();

    const isAllowedAttempt = (c) => {
      if (forceDeepScan) return true;
      const att = window.__FN_POSTER_ATTEMPTS__.get(c.posterSrc);
      if (!att) return true;
      const maxTries = c.hasPlayIcon ? 4 : 2;
      if (att.count >= maxTries) return false;
      return now - att.lastTry >= 12000; // Cooldown de 12s entre tentativas no mesmo card
    };

    const hasValidPoster = (c) =>
      c.isVideoTag ||
      (c.img.complete && c.img.naturalWidth > 0) ||
      Boolean(c.posterSrc && (c.posterSrc.startsWith('http') || c.posterSrc.startsWith('blob:')));

    // Prioridade 1: Card NOVO com ícone de play (funciona mesmo se Chrome adiou decode da miniatura em outra janela!)
    let candidates = cards.filter((c) => {
      if (c.isGenerating || !isAllowedAttempt(c)) return false;
      if (!hasValidPoster(c)) return false;
      const isNewPoster = baselinePosterSet.size > 0 ? !baselinePosterSet.has(c.posterSrc) : true;
      return isNewPoster && c.hasPlayIcon;
    });

    // Prioridade 2: Qualquer card NOVO que não pareça upload de Character Sheet (após 15s)
    if (candidates.length === 0 && (forceDeepScan || elapsedSinceSubmit >= 15000)) {
      candidates = cards.filter((c) => {
        if (c.isGenerating || c.looksLikeUploadedImage || !isAllowedAttempt(c)) return false;
        if (!hasValidPoster(c)) return false;
        const isNewPoster = baselinePosterSet.size > 0 ? !baselinePosterSet.has(c.posterSrc) : true;
        return isNewPoster;
      });
    }

    // Prioridade 3 (varredura profunda / após 25s): card com ícone de play mais no topo-esquerdo da grade
    if (candidates.length === 0 && (forceDeepScan || elapsedSinceSubmit >= 25000)) {
      candidates = cards
        .slice(0, 4)
        .filter((c) => !c.isGenerating && c.hasPlayIcon && isAllowedAttempt(c));
    }

    if (candidates.length > 0) {
      candidates.sort((a, b) => Number(b.hasPlayIcon) - Number(a.hasPlayIcon));
      const best = candidates[0];
      const allowModal = Boolean(best.hasPlayIcon || forceDeepScan || elapsedSinceSubmit >= 18000);
      const extracted = await extractVideoFromCard(best, baselineVideoSet, allowModal, downloadMeta);
      if (extracted && (extracted.mediaUrl || extracted.alreadyDownloaded)) {
        return {
          status: 'completed',
          mediaUrl: extracted.mediaUrl || null,
          alreadyDownloaded: Boolean(extracted.alreadyDownloaded),
          filename: extracted.filename || null,
          method: extracted.method
        };
      }
    }

    return { status: 'processing' };
  }

  // Captura o vídeo (ou imagem) mais recente já pronto no topo da grade SEM gastar créditos!
  async function captureLatestReadyMedia(mediaType, downloadMeta = null, preferNativeButton = false) {
    const cards = getGridCardEntries();
    if (mediaType === 'image') {
      const imgCard = cards.find((c) => !c.isGenerating && !c.hasPlayIcon && c.posterSrc);
      if (imgCard) return { success: true, mediaUrl: imgCard.posterSrc };
      return { success: false, error: 'Nenhuma imagem pronta encontrada no topo da grade do Flow.' };
    }

    window.__FN_POSTER_ATTEMPTS__.clear();

    const videoCards = cards.filter((c) => !c.isGenerating && c.hasPlayIcon);
    const targetCard = videoCards[0] || cards.find((c) => !c.isGenerating && !c.looksLikeUploadedImage);

    if (targetCard && preferNativeButton && downloadMeta) {
      const menuDl = await tryCardMenuNativeDownload(targetCard, downloadMeta);
      if (menuDl && menuDl.alreadyDownloaded) {
        return {
          success: true,
          alreadyDownloaded: true,
          filename: menuDl.filename || null,
          method: 'native-menu-fallback'
        };
      }
    }

    if (targetCard) {
      const extracted = await extractVideoFromCard(targetCard, new Set(), true, downloadMeta);
      if (extracted && (extracted.mediaUrl || extracted.alreadyDownloaded)) {
        return {
          success: true,
          mediaUrl: extracted.mediaUrl || null,
          alreadyDownloaded: Boolean(extracted.alreadyDownloaded),
          filename: extracted.filename || null,
          method: extracted.method
        };
      }
    }

    const existingVids = getAllVideoUrls();
    if (existingVids.length > 0) {
      return { success: true, mediaUrl: existingVids[0], method: 'existing-dom-video' };
    }

    return {
      success: false,
      error: 'Nenhum vídeo pronto encontrado no topo da grade. Role até o topo de "All media" ou clique na aba "Videos" e tente "⬇ Capturar" novamente.'
    };
  }

  async function downloadMediaFromPage(mediaUrl, fileId, mediaType) {
    const ext = mediaType === 'image' ? 'png' : 'mp4';
    const safeName = `${(fileId || 'flow_media').replace(/[^a-zA-Z0-9_-]/g, '_')}.${ext}`;

    // Nunca usa <a href="https://..." target="_blank"> cross-origin pois o Chrome ignora o atributo download e salva como 'videoplayback' na raiz!
    // Só baixa pela aba quando o fetch retornar Blob válido (blob: same-origin ou URL com CORS liberado).
    try {
      const fetchOpts = mediaUrl.startsWith('blob:') ? {} : { credentials: 'include' };
      const resp = await fetch(mediaUrl, fetchOpts);
      if (resp.ok) {
        const blob = await resp.blob();
        if (blob && blob.size > 1000) {
          const objUrl = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = objUrl;
          a.download = safeName;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(objUrl), 30000);
          return { success: true, filename: safeName, viaBlob: true };
        }
      }
    } catch (err) {
      return { success: false, error: `Fetch da aba bloqueado (${err.message})` };
    }

    return { success: false, error: 'Não foi possível converter mídia em Blob pela aba.' };
  }

  async function executeSingleTask(task, refFiles, settings) {
    const logs = [];
    if (task.id && window.__FN_PROCESSED_TASKS__.has(task.id)) {
      return { success: true, skipped: true, logs: [{ level: 'warning', text: `Tarefa ${task.id} já processada, pulando.` }] };
    }

    let promptBox = await ensurePromptBoxOpen();
    if (!promptBox) {
      return { success: false, fatal: true, logs, error: 'Caixa de prompt não encontrada. Clique em "O que você quer criar?" no Flow.' };
    }

    let composer = getComposerContainer(promptBox);
    const isImageTask = task.mode === 'create-image';

    if (!isImageTask && settings.blockNanoBanana !== false && isCurrentlyImageModel(composer)) {
      const pill = findModelPill(composer);
      return {
        success: false,
        fatal: true,
        logs,
        error: `TRAVA DE SEGURANÇA: O Flow está em "${pill ? pill.innerText.replace(/\s+/g, ' ').trim() : 'Nano Banana'}" (modo Imagem). Troque para Vídeo antes de executar.`
      };
    }

    // 1. Limpa anexos da cena anterior e sobe os personagens DESTA cena 1 a 1
    if (!isImageTask && settings.attachRefImages) {
      await clearPreviousAttachments(composer, logs);
      if (refFiles && refFiles.length > 0) {
        await attachReferenceFilesOneByOne(refFiles, logs);
      }
    }

    // 2. CRUCIAL: RE-LOCALIZA o promptBox e o composer FRESCOS depois dos uploads!
    promptBox = await ensurePromptBoxOpen();
    if (!promptBox) {
      return { success: false, fatal: false, logs, error: 'Campo de prompt desapareceu após anexar as fotos.' };
    }
    composer = getComposerContainer(promptBox);

    // 3. Insere o texto do prompt com verificação em 4 camadas (ClipboardEvent / React setter / beforeinput / DOM)
    const textResult = await setPromptTextVerified(promptBox, task.prompt, logs);
    if (!textResult.ok) {
      return {
        success: false,
        fatal: false,
        logs,
        error: `Não foi possível escrever o prompt na caixa do Flow (tag: ${promptBox.tagName}, chars: ${textResult.length}). Clique dentro da caixa "O que você quer criar?" e tente "🧪 Testar 1".`
      };
    }

    const typedLength = textResult.length;

    // 4. Aguarda o botão Enviar (->) ficar habilitado (até 25s)
    let submitBtn = findExactSubmitButton(composer);
    const waitBtnStart = Date.now();
    while (Date.now() - waitBtnStart < 25000) {
      promptBox = findPromptBox() || promptBox;
      composer = getComposerContainer(promptBox);
      submitBtn = findExactSubmitButton(composer);
      const attState = getAttachmentState(composer);
      if (submitBtn && isButtonEnabled(submitBtn) && !attState.uploading) {
        break;
      }
      await sleep(700);
    }

    if (!submitBtn) {
      return { success: false, fatal: false, logs, error: 'Botão de envio (->) não encontrado no canto inferior direito do composer.' };
    }

    if (!isButtonEnabled(submitBtn)) {
      return {
        success: false,
        fatal: false,
        logs,
        error: `Botão de envio (->) permaneceu desabilitado após 25s (texto atual: ${getPromptValue(promptBox).length} chars).`
      };
    }

    // 4.5. Captura snapshot da grade AGORA (PÓS-UPLOAD das fotos de referência e PRÉ-ENVIO)
    //      Assim as fotos de Character Sheet recém-enviadas já entram no baseline e NÃO confundem a detecção!
    const postUploadBaseline = snapshotMedia(isImageTask ? 'image' : 'video');
    window.__FN_POSTER_ATTEMPTS__ = new Map();

    // 5. Clica em Enviar (->) e confirma que o texto realmente foi submetido
    let confirmedSent = false;
    for (let attempt = 1; attempt <= 3; attempt++) {
      checkAborted();
      logs.push({ level: 'info', text: `Enviando prompt (->) — tentativa ${attempt}/3...` });

      if (attempt === 1) {
        await simpleClick(submitBtn);
      } else if (attempt === 2) {
        await radixClick(submitBtn);
      } else {
        promptBox.focus();
        promptBox.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
      }

      await sleep(2500);

      const currentBox = findPromptBox();
      const remainingText = getPromptValue(currentBox);

      if (!currentBox || remainingText.length === 0 || remainingText.length < typedLength * 0.3) {
        confirmedSent = true;
        logs.push({ level: 'success', text: `Envio CONFIRMADO na tentativa ${attempt}!` });
        break;
      }

      logs.push({ level: 'warning', text: `Tentativa ${attempt}: texto ainda na caixa (${remainingText.length} chars). Repetindo...` });
      submitBtn = findExactSubmitButton(getComposerContainer(currentBox)) || submitBtn;
    }

    if (!confirmedSent) {
      return {
        success: false,
        fatal: false,
        logs,
        error: 'O Flow não aceitou o clique no botão Enviar (->) após 3 tentativas. Abra Logs > Inspecionar UI e me envie o relatório.'
      };
    }

    if (task.id) {
      window.__FN_PROCESSED_TASKS__.add(task.id);
    }
    window.__FN_LAST_SUBMIT_TS__ = Date.now();
    window.__FN_BRIDGE_VIDEOS__ = [];
    if (settings && settings.backgroundMode !== false) {
      setBackgroundModeFlag(true, !isImageTask);
    }

    return { success: true, logs, postUploadBaseline };
  }

  function scanFlowCharacters() {
    const cards = queryAllDeep('img').filter((img) => {
      if (!isVisible(img)) return false;
      const rect = img.getBoundingClientRect();
      return rect.width >= 60 && rect.height >= 60;
    });

    const found = new Set();
    for (const img of cards) {
      const alt = (img.getAttribute('alt') || '').trim();
      const parentText = (img.closest('[class*="card"], [class*="item"], figure, li')?.innerText || '').trim().split('\n')[0];
      const label = (alt && alt.length < 40 ? alt : parentText || '').trim();
      if (label && label.length >= 2 && label.length <= 45) {
        found.add(label);
      }
    }
    return { success: true, characters: Array.from(found).slice(0, 30) };
  }

  function inspectFlowUI() {
    const promptBox = findPromptBox();
    const composer = getComposerContainer(promptBox);
    const pill = findModelPill(composer);
    const submitBtn = findExactSubmitButton(composer);
    const attState = getAttachmentState(composer);
    const composerBtns = Array.from((composer || document).querySelectorAll('button'))
      .filter(isVisible)
      .map((b) => {
        const r = b.getBoundingClientRect();
        return {
          text: (b.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 35),
          aria: (b.getAttribute('aria-label') || '').slice(0, 35),
          disabled: b.disabled || b.getAttribute('aria-disabled') === 'true',
          pos: `x:${Math.round(r.right)},y:${Math.round(r.top)}`
        };
      });

    return {
      success: true,
      report: {
        version: '3.16',
        url: window.location.href,
        looksLikeFlow: pageLooksLikeFlow(),
        promptFound: Boolean(promptBox),
        promptTag: promptBox ? `${promptBox.tagName} (contentEditable=${promptBox.isContentEditable}, role=${promptBox.getAttribute('role') || ''})` : 'N/A',
        promptLength: getPromptValue(promptBox).length,
        modelPillText: pill ? pill.innerText.replace(/\s+/g, ' ').trim() : 'Não encontrado',
        isImageModel: isCurrentlyImageModel(composer),
        submitBtnFound: Boolean(submitBtn),
        submitBtnEnabled: isButtonEnabled(submitBtn),
        attachments: attState,
        composerButtons: composerBtns.slice(0, 12),
        videosOnPage: queryAllDeep('video').length,
        fileInputsOnPage: queryAllDeep('input[type="file"]').length,
        topGridCards: getGridCardEntries().slice(0, 4).map((c, idx) => ({
          idx,
          tag: c.img?.tagName,
          hasPlayIcon: c.hasPlayIcon,
          isGenerating: c.isGenerating,
          looksLikeUpload: c.looksLikeUploadedImage,
          text: c.cardText.slice(0, 40),
          pos: `x:${Math.round(c.left)},y:${Math.round(c.top)}`
        }))
      }
    };
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    switch (message.type) {
      case 'PING':
        sendResponse({
          success: true,
          version: '3.16',
          url: window.location.href,
          looksLikeFlow: pageLooksLikeFlow()
        });
        return false;

      case 'RESET_SESSION':
        window.__FN_SETTINGS_APPLIED__ = false;
        window.__FN_PROCESSED_TASKS__.clear();
        window.__FN_ABORTED__ = false;
        sendResponse({ success: true });
        return false;

      case 'ABORT_TASK':
        window.__FN_ABORTED__ = true;
        abortAllSleeps();
        setBackgroundModeFlag(false, false);
        setFloatingStopPill(false);
        sendResponse({ success: true });
        return false;

      case 'SET_BACKGROUND_MODE':
        setBackgroundModeFlag(Boolean(message.data?.enabled), Boolean(message.data?.waitingVideo));
        sendResponse({ success: true });
        return false;

      case 'SET_FLOATING_STOP':
        setFloatingStopPill(Boolean(message.data?.visible), message.data?.label || '');
        sendResponse({ success: true });
        return false;

      case 'APPLY_SETTINGS':
        window.__FN_ABORTED__ = false;
        applySettings(message.data.mode, message.data.settings, Boolean(message.data.force))
          .then(sendResponse)
          .catch((e) =>
            sendResponse(
              e.message === 'USER_ABORTED'
                ? { success: false, aborted: true, error: 'Parado pelo usuário.' }
                : { success: false, error: e.message }
            )
          );
        return true;

      case 'SNAPSHOT_MEDIA': {
        const snap = snapshotMedia(message.data.mediaType);
        sendResponse({ success: true, urls: snap.urls, videoUrls: snap.videoUrls, posterUrls: snap.posterUrls });
        return false;
      }

      case 'EXECUTE_TASK':
        window.__FN_ABORTED__ = false;
        executeSingleTask(message.data.task, message.data.refFiles, message.data.settings)
          .then(sendResponse)
          .catch((e) =>
            sendResponse(
              e.message === 'USER_ABORTED'
                ? { success: false, aborted: true, error: 'Parado pelo usuário.' }
                : { success: false, error: e.message }
            )
          );
        return true;

      case 'CHECK_MEDIA_STATUS':
        checkMediaStatus(
          message.data.mediaType,
          message.data.baselineUrls,
          message.data.baselinePosters || [],
          Boolean(message.data.forceDeepScan),
          message.data.downloadMeta || null
        )
          .then(sendResponse)
          .catch((e) => sendResponse({ status: 'processing', error: e.message }));
        return true;

      case 'CAPTURE_LATEST_MEDIA':
        window.__FN_ABORTED__ = false;
        captureLatestReadyMedia(message.data?.mediaType || 'video', message.data?.downloadMeta || null, Boolean(message.data?.preferNativeButton))
          .then(sendResponse)
          .catch((e) => sendResponse({ success: false, error: e.message }));
        return true;

      case 'TRIGGER_PAGE_DOWNLOAD':
        downloadMediaFromPage(message.data.mediaUrl, message.data.fileId, message.data.mediaType)
          .then(sendResponse)
          .catch((e) => sendResponse({ success: false, error: e.message }));
        return true;

      case 'SCAN_CHARACTERS':
        sendResponse(scanFlowCharacters());
        return false;

      case 'INSPECT_UI':
        sendResponse(inspectFlowUI());
        return false;

      default:
        return false;
    }
  });
}
