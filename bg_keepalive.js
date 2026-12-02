/**
 * Flow Novelinha Automator v3.16 — Background Keep-Alive & Media Bridge (MAIN World)
 * Impede que o Google Flow pause polling/renderização quando o usuário vai para outra janela
 * e captura URLs de vídeo concluídas diretamente das respostas da página (fetch / XHR / Blob).
 */
(function () {
  if (window.__FN_MAIN_BRIDGE_V316__) return;
  window.__FN_MAIN_BRIDGE_V316__ = true;

  const isBgModeActive = () =>
    document.documentElement && document.documentElement.dataset.fnBackgroundMode === 'true';
  const isWaitingVideo = () =>
    document.documentElement && document.documentElement.dataset.fnWaitingVideo === 'true';

  // 1. Page Visibility API Override (mantém o Google Flow ativo em outra janela)
  try {
    const origHiddenDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
    const origVisDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
    const origWebkitHiddenDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'webkitHidden');

    Object.defineProperty(Document.prototype, 'hidden', {
      configurable: true,
      get() {
        if (isBgModeActive()) return false;
        return origHiddenDesc && origHiddenDesc.get ? origHiddenDesc.get.call(this) : false;
      }
    });

    Object.defineProperty(Document.prototype, 'visibilityState', {
      configurable: true,
      get() {
        if (isBgModeActive()) return 'visible';
        return origVisDesc && origVisDesc.get ? origVisDesc.get.call(this) : 'visible';
      }
    });

    if (origWebkitHiddenDesc) {
      Object.defineProperty(Document.prototype, 'webkitHidden', {
        configurable: true,
        get() {
          if (isBgModeActive()) return false;
          return origWebkitHiddenDesc.get ? origWebkitHiddenDesc.get.call(this) : false;
        }
      });
    }

    const origHasFocus = Document.prototype.hasFocus;
    Document.prototype.hasFocus = function () {
      if (isBgModeActive()) return true;
      return origHasFocus ? origHasFocus.call(this) : true;
    };

    const blockVisibilityEvent = (evt) => {
      if (isBgModeActive()) {
        evt.stopImmediatePropagation();
      }
    };
    document.addEventListener('visibilitychange', blockVisibilityEvent, true);
    document.addEventListener('webkitvisibilitychange', blockVisibilityEvent, true);
    window.addEventListener('blur', (evt) => {
      if (isBgModeActive() && evt.target === window) {
        evt.stopImmediatePropagation();
      }
    }, true);
  } catch (_) {}

  // 2. Emissor de URLs de vídeo detectadas para o content.js (Isolated World)
  const emittedUrls = new Set();
  function emitVideoCandidate(url, source) {
    if (!url || typeof url !== 'string') return;
    if (!url.startsWith('http://') && !url.startsWith('https://') && !url.startsWith('blob:')) return;
    if (emittedUrls.has(url)) return;
    // Ignora imagens óbvias / thumbnails
    if (/\.(png|jpg|jpeg|webp|gif|svg)(\?|$)/i.test(url)) return;
    if (/thumbnail|poster|avatar|profile_photo|favicon/i.test(url)) return;

    emittedUrls.add(url);
    if (emittedUrls.size > 300) {
      const first = emittedUrls.values().next().value;
      emittedUrls.delete(first);
    }

    window.postMessage(
      {
        source: 'FN_MAIN_BRIDGE',
        type: 'VIDEO_CANDIDATE',
        url,
        via: source,
        ts: Date.now()
      },
      '*'
    );
  }

  // Varredura recursiva segura em respostas JSON do Google Flow para capturar URLs de vídeo recém-gerados
  function scanJsonForVideoUrls(node, depth = 0, parentKey = '') {
    if (!node || depth > 8) return;
    if (typeof node === 'string') {
      if (!node.startsWith('http://') && !node.startsWith('https://')) return;
      const lower = node.toLowerCase();
      const keyLower = (parentKey || '').toLowerCase();
      if (/\.(png|jpg|jpeg|webp|gif|svg)(\?|$)/i.test(lower)) return;
      if (/thumbnail|poster|avatar|icon|logo/i.test(keyLower) || /thumbnail|poster/i.test(lower)) return;

      const looksLikeVideoUrl =
        /videoplayback|\.mp4(\?|$)|\.webm(\?|$)|mime=video|video%2fmp4|googlevideo\.com/i.test(lower);
      const looksLikeVideoField =
        /^(videourl|video_url|fifeurl|fife_url|servingbaseuri|serving_base_uri|downloadurl|download_url|mediaurl|media_url|uri|url)$/.test(keyLower) &&
        /storage\.googleapis\.com|googleusercontent\.com|googlevideo\.com|labs\.google/i.test(lower);

      if (looksLikeVideoUrl || looksLikeVideoField) {
        emitVideoCandidate(node, looksLikeVideoUrl ? 'api-video-url' : 'api-json-field');
      }
      return;
    }

    if (Array.isArray(node)) {
      for (let i = 0; i < Math.min(node.length, 40); i++) {
        scanJsonForVideoUrls(node[i], depth + 1, parentKey);
      }
      return;
    }

    if (typeof node === 'object') {
      // Se o objeto claramente representa uma imagem/thumbnail, ignora os campos de URL dele
      const objType = String(node.mediaType || node.type || node.mimeType || '').toLowerCase();
      if (objType.startsWith('image/') || objType === 'image') return;

      const keys = Object.keys(node);
      for (let i = 0; i < Math.min(keys.length, 50); i++) {
        const k = keys[i];
        scanJsonForVideoUrls(node[k], depth + 1, k);
      }
    }
  }

  // 3. Intercepta URL.createObjectURL para blobs de vídeo
  try {
    const origCreateObjectURL = URL.createObjectURL;
    URL.createObjectURL = function (obj) {
      const result = origCreateObjectURL.apply(this, arguments);
      try {
        if (obj && typeof obj === 'object' && typeof obj.type === 'string' && obj.type.toLowerCase().startsWith('video/')) {
          emitVideoCandidate(result, 'blob-video');
        }
      } catch (_) {}
      return result;
    };
  } catch (_) {}

  // 4. Intercepta window.fetch para capturar vídeos finalizados nas respostas da API do Flow
  try {
    const origFetch = window.fetch;
    window.fetch = async function (...args) {
      const response = await origFetch.apply(this, args);
      try {
        const reqUrl = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || response.url || '';
        const ct = (response.headers && response.headers.get('content-type') || '').toLowerCase();

        if (ct.startsWith('video/')) {
          emitVideoCandidate(response.url || reqUrl, 'fetch-video-response');
        } else if (
          isWaitingVideo() &&
          (ct.includes('application/json') || ct.includes('text/plain')) &&
          /labs\.google|googleapis\.com|flow\.google/i.test(reqUrl)
        ) {
          response.clone().text().then((txt) => {
            if (!txt || txt.length < 30 || txt.length > 2500000) return;
            if (!/mp4|videoplayback|fifeUrl|videoUrl|servingBaseUri|googlevideo|storage\.googleapis/i.test(txt)) return;
            const cleaned = txt.replace(/^\)\]\}'\s*/, '');
            try {
              const parsed = JSON.parse(cleaned);
              scanJsonForVideoUrls(parsed, 0, '');
            } catch (_) {
              // Fallback regex para URLs de vídeo em respostas NDJSON/stream
              const matches = cleaned.match(/https?:\/\/[^"'\s\\]+(?:videoplayback|\.mp4)[^"'\s\\]*/gi);
              if (matches) {
                matches.slice(0, 6).forEach((u) => emitVideoCandidate(u.replace(/\\u0026/g, '&'), 'fetch-text-regex'));
              }
            }
          }).catch(() => {});
        }
      } catch (_) {}
      return response;
    };
  } catch (_) {}
})();
