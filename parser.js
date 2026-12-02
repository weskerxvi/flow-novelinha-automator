/**
 * Flow Novelinha Automator v3.11 — Parser Universal de Roteiros (Texto, Markdown e JSON)
 * - Funciona com QUALQUER história e QUALQUER elenco (zero personagens fixos/hardcoded)
 * - Suporta roteiros em Texto (Character Sheets + Cenas), somente Cenas ("Personagens na cena:"),
 *   ou JSON no formato do Flow Hub ({ "titulo": "...", "cenas": [...] })
 * - Suporta variantes de figurino para qualquer personagem (ex: "Visual Executivo", "Visual na Roça")
 */

window.FlowParser = (function () {
  function normalizeName(str) {
    return (str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  function cleanCharName(raw) {
    return (raw || '')
      .replace(/^\s*[\*#_`-]+\s*/, '')
      .replace(/\s*[\*#_`-]+\s*$/, '')
      .replace(/\([^)]*\)/g, '')
      .replace(/[.:;!?]+$/, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function makeVariantKey(label, isFirst) {
    const clean = normalizeName(label || '');
    if (!clean || clean === 'prompt' || clean === 'padrao' || clean === 'default') {
      return 'default';
    }
    if (/executivo|social|terno|blazer|final|rico|empresario/i.test(clean)) {
      return 'executivo';
    }
    if (isFirst) {
      return 'default';
    }
    return clean.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'alt';
  }

  function tryParseJsonScript(rawText) {
    if (!rawText) return null;
    let cleaned = rawText.trim();
    const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenceMatch) {
      cleaned = fenceMatch[1].trim();
    }
    if (!cleaned.startsWith('{') && !cleaned.startsWith('[')) {
      return null;
    }
    try {
      const parsed = JSON.parse(cleaned);
      if (parsed && Array.isArray(parsed.cenas)) {
        return parsed;
      }
      if (Array.isArray(parsed) && parsed.length > 0 && parsed[0] && (parsed[0].prompt_en || parsed[0].prompt)) {
        return { titulo: 'Novelinha JSON', cenas: parsed };
      }
    } catch (_) {
      return null;
    }
    return null;
  }

  // Extrai personagens de roteiro JSON ou Texto (Character Sheets e/ou linhas "Personagens na cena:")
  function extractCharactersFromScript(rawText) {
    const characterMap = {};
    const slots = [];
    const seenKeys = new Set();

    function addSlot(key, normName, displayName, variantKey) {
      if (!key || !normName || seenKeys.has(key)) return;
      seenKeys.add(key);
      slots.push({
        key,
        normName,
        displayName,
        variantKey: variantKey || 'default'
      });
    }

    // 1. Tenta formato JSON do Flow Hub
    const jsonObj = tryParseJsonScript(rawText);
    if (jsonObj && Array.isArray(jsonObj.cenas)) {
      // Primeiro coleta os itens do tipo personagem/sheet
      for (const cena of jsonObj.cenas) {
        const tipo = normalizeName(cena.tipo || 'video');
        const isSheet = ['personagem', 'imagem', 'image', 'create-image', 'character', 'sheet'].includes(tipo);
        const rawP = Array.isArray(cena.personagens) ? cena.personagens.join(', ') : String(cena.personagens || '');
        if (!rawP.trim()) continue;

        if (isSheet) {
          const baseName = cleanCharName(rawP.split(/[,;]/)[0]);
          const normName = normalizeName(baseName);
          if (!normName) continue;

          const promptText = String(cena.prompt_en || cena.prompt || '').trim();
          const hasParen = rawP.match(/\(([^)]+)\)/);
          const variantLabel = hasParen ? hasParen[1].trim() : (/executivo|blazer|executive|suit/i.test(promptText) ? 'Executivo' : '');
          const variantKey = variantLabel ? makeVariantKey(variantLabel, !characterMap[normName]) : (characterMap[normName] ? 'alt_' + (characterMap[normName].variants.length + 1) : 'default');
          const charKey = `${normName}__${variantKey}`;
          const displaySlotLabel = variantLabel ? `${baseName} (${variantLabel})` : baseName;

          let cleanDesc = promptText
            .replace(/^Character sheet of\s+/i, '')
            .replace(/Multiple angles\s*\([^)]+\)[.,\s]*/gi, '')
            .replace(/photorealistic,\s*8k,\s*(?:natural|studio)\s*(?:day)?lighting,\s*neutral background\.?/gi, '')
            .trim();

          if (!characterMap[normName]) {
            characterMap[normName] = { displayName: baseName, variants: [] };
          }
          characterMap[normName].variants.push({
            label: normalizeName(variantLabel || 'prompt'),
            variantKey,
            charKey,
            displaySlotLabel,
            desc: cleanDesc,
            fullPrompt: promptText
          });
          addSlot(charKey, normName, displaySlotLabel, variantKey);
        }
      }

      // Depois garante que qualquer personagem citado nas cenas de vídeo também tenha slot
      for (const cena of jsonObj.cenas) {
        const rawP = Array.isArray(cena.personagens) ? cena.personagens.join(', ') : String(cena.personagens || '');
        if (!rawP.trim()) continue;
        const names = rawP.split(/[,;]|\s+e\s+/i).map(cleanCharName).filter((n) => n.length >= 2 && n.length <= 40);
        for (const name of names) {
          const normName = normalizeName(name);
          if (!normName || characterMap[normName]) continue;
          const charKey = `${normName}__default`;
          characterMap[normName] = {
            displayName: name,
            variants: [{ label: 'default', variantKey: 'default', charKey, displaySlotLabel: name, desc: '', fullPrompt: '' }]
          };
          addSlot(charKey, normName, name, 'default');
        }
      }

      return { characterMap, slots, isJson: true };
    }

    // 2. Formato Texto: bloco "Character Sheets" (suporta Markdown **, ###, numeração 1., 2.)
    const charSectionMatch = rawText.match(
      /(?:Character Sheets|Fichas de Personagens|Personagens)[\s\S]*?(?=Roteiro Cena por Cena|🎬\s*Cena\s*1|\n#*\s*\*?\*?Cena\s*1\b|$)/i
    );

    if (charSectionMatch) {
      const charBlock = charSectionMatch[0];
      const charEntries = charBlock.split(/\n(?=\s*(?:#{1,4}\s*)?\*{0,2}\d+\.\s+)/);

      for (const entry of charEntries) {
        const headerMatch = entry.match(/^\s*(?:#{1,4}\s*)?\*{0,2}\d+\.\s+([^\n]+)/);
        if (!headerMatch) continue;

        const rawHeader = headerMatch[1].trim();
        const rawName = cleanCharName(rawHeader);
        const normName = normalizeName(rawName);
        if (!normName || normName.length < 2) continue;

        const lines = entry
          .split('\n')
          .slice(1)
          .map((l) => l.replace(/^\s*[-*•]\s*/, '').replace(/\*\*/g, '').trim())
          .filter(Boolean);

        const variants = [];

        for (const line of lines) {
          const labelMatch = line.match(/^([^:]{2,50}):\s*(.+)$/);
          if (!labelMatch) continue;

          const label = labelMatch[1].trim();
          const fullPrompt = labelMatch[2].trim();
          if (fullPrompt.length < 15) continue;

          const variantKey = makeVariantKey(label, variants.length === 0);
          const charKey = `${normName}__${variantKey}`;

          const shortLabel = label.replace(/^Visual\s*/i, '').trim();
          const displaySlotLabel =
            /^(prompt|descri[çc][ãa]o|padrao|padr[ãa]o)$/i.test(shortLabel)
              ? rawName
              : `${rawName} (${shortLabel})`;

          let cleanDesc = fullPrompt
            .replace(/^Character sheet of\s+/i, '')
            .replace(/Multiple angles\s*\([^)]+\)[.,\s]*/gi, '')
            .replace(/photorealistic,\s*8k,\s*(?:natural|studio)\s*(?:day)?lighting,\s*neutral background\.?/gi, '')
            .trim();

          variants.push({
            label: normalizeName(label),
            variantKey,
            charKey,
            displaySlotLabel,
            desc: cleanDesc,
            fullPrompt
          });

          addSlot(charKey, normName, displaySlotLabel, variantKey);
        }

        // Se o bloco de personagem não tinha sub-linhas "Prompt:", ainda cria um slot básico
        if (variants.length === 0) {
          const charKey = `${normName}__default`;
          variants.push({
            label: 'default',
            variantKey: 'default',
            charKey,
            displaySlotLabel: rawName,
            desc: '',
            fullPrompt: ''
          });
          addSlot(charKey, normName, rawName, 'default');
        }

        if (variants.length > 0) {
          characterMap[normName] = { displayName: rawName, variants };
        }
      }
    }

    // 3. Fallback Texto: se não havia bloco Character Sheets, extrai os nomes das linhas "Personagens na cena:"
    if (slots.length === 0) {
      const charLineMatches = rawText.matchAll(/Personagens(?:\s+na\s+cena)?:\s*([^\n]+)/gi);
      for (const m of charLineMatches) {
        const parts = m[1]
          .replace(/\([^)]*\)/g, '')
          .split(/[,;]|\s+e\s+/i)
          .map(cleanCharName)
          .filter((n) => n.length >= 2 && n.length <= 35 && !/^(sozinho|sozinha|ninguem|nenhum|apenas)$/i.test(normalizeName(n)));

        for (const name of parts) {
          const normName = normalizeName(name);
          if (!normName || characterMap[normName]) continue;
          const charKey = `${normName}__default`;
          characterMap[normName] = {
            displayName: name,
            variants: [{ label: 'default', variantKey: 'default', charKey, displaySlotLabel: name, desc: '', fullPrompt: '' }]
          };
          addSlot(charKey, normName, name, 'default');
        }
      }
    }

    return { characterMap, slots, isJson: false };
  }

  // Escolhe a variante certa de um personagem (ex: executivo se o texto mencionar escritório/blazer)
  function chooseVariantForContext(variants, contextText) {
    if (!variants || variants.length === 0) return null;
    if (variants.length === 1) return variants[0];

    const isExec = /executivo|escrit[oó]rio|blazer|terno|executive office|business suit/i.test(contextText || '');
    if (isExec) {
      const execVar = variants.find((v) => v.variantKey === 'executivo' || /executivo|social|blazer/i.test(v.label || v.displayName || ''));
      if (execVar) return execVar;
    }
    return variants[0];
  }

  function matchKnownSlotsInText(knownSlots, textToSearch, fullContext) {
    // Agrupa slots cadastrados por normName para suportar variantes de qualquer personagem
    const byNorm = new Map();
    for (const slot of knownSlots || []) {
      if (!slot || !slot.normName) continue;
      if (!byNorm.has(slot.normName)) byNorm.set(slot.normName, []);
      byNorm.get(slot.normName).push(slot);
    }

    const matched = [];
    for (const [normName, slotList] of byNorm.entries()) {
      const pos = textToSearch.indexOf(normName);
      if (pos !== -1) {
        const chosen = chooseVariantForContext(slotList, fullContext);
        if (chosen) {
          matched.push({
            pos,
            charKey: chosen.key,
            displayLabel: chosen.displayName,
            desc: null
          });
        }
      }
    }
    matched.sort((a, b) => a.pos - b.pos);
    return matched.slice(0, 3);
  }

  function parseJsonToQueue(jsonObj, characterMap, slots, options) {
    const queue = [];
    const now = Date.now();
    const isImageMode = options.mode === 'create-image';
    const knownSlots = slots.length > 0 ? slots : (options.knownSlots || []);

    for (let i = 0; i < jsonObj.cenas.length; i++) {
      const c = jsonObj.cenas[i];
      const tipo = normalizeName(c.tipo || 'video');
      const isSheet = ['personagem', 'imagem', 'image', 'create-image', 'character', 'sheet'].includes(tipo);

      // No modo Imagem gera apenas sheets; no modo Vídeo gera apenas cenas de vídeo (a menos que todas sejam de um só tipo)
      if (isImageMode && !isSheet) continue;
      if (!isImageMode && isSheet) continue;

      const numStr = String(c.numero ?? i + 1).padStart(2, '0');
      const charsRaw = Array.isArray(c.personagens) ? c.personagens.join(', ') : String(c.personagens || '').trim();
      const basePrompt = String(c.prompt_en || c.prompt || '').trim();
      if (!basePrompt) continue;

      const falaPt = String(c.fala_pt || '').trim();
      const fullContext = `${charsRaw} ${basePrompt} ${falaPt}`;
      const matchSource = normalizeName(charsRaw || basePrompt);

      let topEntries = [];
      if (!isSheet) {
        topEntries = matchKnownSlotsInText(knownSlots, matchSource, fullContext);
      }

      const finalParts = [basePrompt];
      if (isSheet && !/9:16/.test(basePrompt)) {
        finalParts.push('Vertical 9:16 portrait aspect ratio.');
      }
      if (!isSheet && options.includeCharDesc && Object.keys(characterMap).length > 0) {
        const activeDescs = [];
        for (const entry of topEntries) {
          const baseNorm = normalizeName(entry.charKey.split('__')[0]);
          const charObj = characterMap[baseNorm];
          if (charObj) {
            const v = charObj.variants.find((x) => x.charKey === entry.charKey) || charObj.variants[0];
            if (v && v.desc) activeDescs.push(`${charObj.displayName} appearance: ${v.desc}`);
          }
        }
        if (activeDescs.length > 0) {
          finalParts.push(`Character consistency details: ${activeDescs.join(' | ')}`);
        }
      }
      if (!isSheet && options.includeDialogue && falaPt) {
        finalParts.push(`Spoken dialogue in Brazilian Portuguese (PT-BR): ${falaPt}`);
      }

      queue.push({
        id: `${isSheet ? 'sheet' : 'cena'}_${numStr}_${now}_${i}`,
        fileId: isSheet ? `00_sheet_${numStr}` : `cena_${numStr}`,
        label: isSheet
          ? `Sheet 9:16: ${charsRaw || 'Personagem ' + numStr}`
          : `Cena ${numStr}${charsRaw ? ' (' + charsRaw + ')' : ''}`,
        type: isSheet ? 'create-image' : (options.mode || 'ingredients'),
        mode: isSheet ? 'create-image' : (options.mode || 'ingredients'),
        attachRefs: (!isSheet && options.attachRefImages) ? topEntries.map((e) => e.charKey) : [],
        charLabels: isSheet ? [charsRaw || 'Personagem'] : topEntries.map((e) => e.displayLabel),
        prompt: finalParts.join('\n\n'),
        status: 'pending',
        error: null
      });
    }

    return { queue, slots };
  }

  function parseNovelinhaScript(rawText, options) {
    const { characterMap, slots, isJson } = extractCharactersFromScript(rawText);

    // Se o usuário colou JSON no campo de roteiro, faz o parse nativo
    if (isJson) {
      const jsonObj = tryParseJsonScript(rawText);
      if (jsonObj) {
        return parseJsonToQueue(jsonObj, characterMap, slots, options);
      }
    }

    const queue = [];
    const now = Date.now();
    const isImageMode = options.mode === 'create-image';

    if (isImageMode && Object.keys(characterMap).length > 0) {
      let idx = 1;
      for (const charObj of Object.values(characterMap)) {
        for (const v of charObj.variants) {
          if (!v.fullPrompt) continue;
          queue.push({
            id: `sheet_${idx}_${now}`,
            fileId: `00_sheet_${v.charKey.replace(/[^a-z0-9_]/gi, '_')}`,
            label: `Sheet 9:16: ${v.displaySlotLabel}`,
            type: 'create-image',
            mode: 'create-image',
            attachRefs: [],
            charLabels: [v.displaySlotLabel],
            prompt: `${v.fullPrompt} Vertical 9:16 portrait aspect ratio.`,
            status: 'pending',
            error: null
          });
          idx++;
        }
      }
      if (queue.length > 0) {
        return { queue, slots };
      }
    }

    const sceneBlocks = rawText
      .split(/(?=🎬?\s*(?:#{1,4}\s*)?\*{0,2}Cena\s+\d+)/i)
      .filter((b) => /^🎬?\s*(?:#{1,4}\s*)?\*{0,2}Cena\s+\d+/i.test(b.trim()));

    const effectiveKnownSlots = slots.length > 0 ? slots : (options.knownSlots || []);

    for (let i = 0; i < sceneBlocks.length; i++) {
      const block = sceneBlocks[i];
      const numMatch = block.match(/Cena\s+(\d+)/i);
      const sceneNum = numMatch ? numMatch[1].padStart(2, '0') : String(i + 1).padStart(2, '0');

      const charsMatch = block.match(/Personagens(?:\s+na\s+cena)?:\s*([^\n]+)/i);
      const charsLine = charsMatch ? charsMatch[1].replace(/\*\*/g, '').trim() : '';
      const normCharsLine = normalizeName(charsLine);

      const speechMatch = block.match(/Fala(?:s)? em Portugu[êe]s:\s*([\s\S]*?)(?=Prompt em Ingl[êe]s:)/i);
      let speechLines = [];
      if (speechMatch) {
        speechLines = speechMatch[1]
          .split('\n')
          .map((l) => l.replace(/\*\*/g, '').trim())
          .filter((l) => l.length > 0);
      }

      const promptMatch = block.match(/Prompt em Ingl[êe]s:\s*([\s\S]*)$/i);
      const baseEnglishPrompt = promptMatch ? promptMatch[1].replace(/\*\*/g, '').trim() : '';
      if (!baseEnglishPrompt) continue;

      const matchSource = normCharsLine || normalizeName(baseEnglishPrompt);
      let topEntries = [];

      if (Object.keys(characterMap).length > 0) {
        const matchedEntries = [];
        for (const [normKey, charObj] of Object.entries(characterMap)) {
          const pos = matchSource.indexOf(normKey);
          if (pos !== -1) {
            const chosenVariant = chooseVariantForContext(charObj.variants, block);
            if (chosenVariant) {
              matchedEntries.push({
                pos,
                charKey: chosenVariant.charKey,
                displayLabel: chosenVariant.displaySlotLabel,
                desc: chosenVariant.desc ? `${charObj.displayName} appearance: ${chosenVariant.desc}` : null
              });
            }
          }
        }
        matchedEntries.sort((a, b) => a.pos - b.pos);
        topEntries = matchedEntries.slice(0, 3);
      } else {
        topEntries = matchKnownSlotsInText(effectiveKnownSlots, matchSource, block);
      }

      const finalParts = [baseEnglishPrompt];
      const activeDescs = topEntries.map((e) => e.desc).filter(Boolean);

      if (options.includeCharDesc && activeDescs.length > 0) {
        finalParts.push(`Character consistency details: ${activeDescs.join(' | ')}`);
      }

      if (options.includeDialogue && speechLines.length > 0) {
        finalParts.push(`Spoken dialogue in Brazilian Portuguese (PT-BR): ${speechLines.join(' / ')}`);
      }

      queue.push({
        id: `cena_${sceneNum}_${now}_${i}`,
        fileId: `cena_${sceneNum}`,
        label: `Cena ${sceneNum}${charsLine ? ' (' + charsLine.replace(/\.$/, '') + ')' : ''}`,
        type: options.mode || 'ingredients',
        mode: options.mode || 'ingredients',
        attachRefs: options.attachRefImages ? topEntries.map((e) => e.charKey) : [],
        charLabels: topEntries.map((e) => e.displayLabel),
        prompt: finalParts.join('\n\n'),
        status: 'pending',
        error: null
      });
    }

    return { queue, slots };
  }

  function parseRawPrompts(rawText, options) {
    const blocks = rawText
      .split(/\n\s*\n/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    const now = Date.now();
    const knownSlots = options.knownSlots || [];

    const queue = blocks.map((promptText, idx) => {
      const num = String(idx + 1).padStart(2, '0');
      const normPrompt = normalizeName(promptText);
      const top = matchKnownSlotsInText(knownSlots, normPrompt, promptText);

      return {
        id: `prompt_${num}_${now}_${idx}`,
        fileId: options.mode === 'create-image' ? `imagem_${num}` : `cena_${num}`,
        label: `${options.mode === 'create-image' ? 'Imagem' : 'Prompt'} ${num}`,
        type: options.mode || 'ingredients',
        mode: options.mode || 'ingredients',
        attachRefs: options.attachRefImages ? top.map((m) => m.charKey) : [],
        charLabels: top.map((m) => m.displayLabel),
        prompt: promptText,
        status: 'pending',
        error: null
      };
    });

    return { queue, slots: [] };
  }

  return {
    normalizeName,
    cleanCharName,
    makeVariantKey,
    extractCharactersFromScript,
    parseNovelinhaScript,
    parseRawPrompts
  };
})();
