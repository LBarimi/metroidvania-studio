import { palettePlacementControls } from './palette-groups.js';
import type { EditorPaletteGroup } from './types.js';
import type { Command, Material } from './types.js';
import type { Locale } from './locale.js';
import { folderStartIn, openTextureFolder, workspaceFolder } from './workspace-folders.js';
import { composeTileset, defaultTile, drawTilesetExample, TILESET_MASKS } from './tileset-preview.js';
import type { TilesetMode, TilesetSettings, TilesetVariant, TilesetAutoRule } from './tileset-preview.js';

const maxFilesPerImport = 51;

export function openPaletteDialog(material: Material, displayName: string, locale: Locale, command: Command, groups?: EditorPaletteGroup[]): void {
  const t = (key: string) => locale.t(key);
  const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', label = '') => {
    const node = document.createElement(tag); node.className = className; node.textContent = label; return node;
  };
  const button = (label: string, action: () => void, className = '') => { const b = element('button', className, label); b.type = 'button'; b.onclick = action; return b; };
  const label = (caption: string, input: HTMLElement) => { const field = element('label'); field.append(element('span', '', caption), input); return field; };
  const errorText = (error: unknown) => { const message = error instanceof Error ? error.message : String(error); return message.startsWith('@') ? t(message.slice(1)) : message; };
  const saved = (material as Material & { editorTileset?: TilesetSettings }).editorTileset;
  // New palettes carry explicit four-tile settings. Preserve older authored sprite atlases as-is.
  let settings: TilesetSettings = saved ? structuredClone(saved) : { mode: 'blob47', source: material.sprites[0]?.asset || '', slots: Array(51).fill(null) };
  type Source = { image: HTMLImageElement; blob: Blob; name: string; png?: string };
  const sources = new Map<string, Source>();
  let currentSource = settings.source, selected = 0, generation = 0, disposed = false, locked = false, loading = false;
  let colorTimer = 0, previewKey = '';
  const dialog = element('dialog', 'tileset-dialog'); dialog.id = 'tileset-dialog';
  const placement = groups?.length ? palettePlacementControls(material.id, groups, locale) : undefined;
  let configurationBaseline: string | undefined;
  const heading = element('div', 'dialog-title', t('tilesetTitle'));
  dialog.setAttribute('aria-label', t('tilesetTitle'));
  const close = button('×', () => { if (!locked) dialog.close(); }, 'icon ghost');
  close.title = t('close'); close.setAttribute('aria-label', close.title);
  heading.append(close);
  const body = element('div', 'dialog-body'), footer = element('div', 'dialog-footer');
  const name = element('input'); name.id = 'tileset-name'; name.value = displayName; name.maxLength = 80;
  const color = element('input'); color.id = 'tileset-color'; color.type = 'color'; color.value = /^#[a-f0-9]{6}$/i.test(material.color) ? material.color : '#9655cf';
  const originalColor = color.value;
  const mode = element('select'); mode.id = 'tileset-mode';
  for (const [value, key] of [['four','tilesetFour'], ['blob47','tileset47'], ['template','tilesetTemplate']]) { const o = element('option', '', t(key)); o.value = value; mode.append(o); }
  mode.value = settings.mode;
  const fields = element('div', 'tileset-fields'); fields.append(label(t('name'), name), label(t('paletteColor'), color), label(t('tilesetMethod'), mode));
  const hint = element('p', 'hint'), columns = element('div', 'tileset-columns'), sourcePane = element('section', 'tileset-source'), slotsPane = element('section', 'tileset-target');
  const tools = element('div', 'tileset-actions'), file = element('input'); file.type = 'file'; file.multiple = true; file.accept = 'image/png,.png'; file.hidden = true; file.id = 'tileset-file';
  const importButton = button(t('tilesetImport'), () => {
    const picker = window as Window & { showOpenFilePicker?: (options: object) => Promise<{ getFile(): Promise<File> }[]> };
    if (!picker.showOpenFilePicker) { file.click(); return; }
    void picker.showOpenFilePicker({ id: 'studio-texture', multiple: true, types: [{ description: 'PNG', accept: { 'image/png': ['.png'] } }], ...folderStartIn('textures') })
      .then(async handles => { if (handles.length && !disposed) await importFiles(await Promise.all(handles.map(h => h.getFile()))); })
      .catch(e => { if (e?.name !== 'AbortError') error.textContent = errorText(e); });
  }); importButton.id = 'tileset-import';
  const templateButton = button(t('tilesetLoadTemplate'), () => void template()); templateButton.id = 'tileset-load-template';
  const downloadButton = button(t('tilesetDownload'), () => {
    const source = sources.get(currentSource); if (!source) return;
    const picker = window as Window & { showSaveFilePicker?: (options: object) => Promise<{ createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void>; abort(): Promise<void> }> }> };
    if (picker.showSaveFilePicker) {
      void picker.showSaveFilePicker({ id: 'studio-texture', suggestedName: source.name.split('/').pop() || 'tileset.png', types: [{ description: 'PNG', accept: { 'image/png': ['.png'] } }], ...folderStartIn('textures') })
        .then(async handle => { const writer = await handle.createWritable(); try { await writer.write(source.blob); await writer.close(); } catch (e) { try { await writer.abort(); } catch {} throw e; } })
        .catch(e => { if (e?.name !== 'AbortError') error.textContent = errorText(e); });
      return;
    }
    const url = URL.createObjectURL(source.blob), link = element('a'); link.href = url; link.download = source.name.split('/').pop() || 'tileset.png'; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  const openFolder = button(t('storageOpen'), () => {
    void openTextureFolder(currentSource.startsWith('Textures/') ? currentSource : undefined).catch(e => { error.textContent = errorText(e); });
  }); openFolder.id = 'tileset-open-folder';
  tools.append(importButton, templateButton, downloadButton, openFolder, file);
  const sourcePath = element('input', 'tileset-path'); sourcePath.readOnly = true; sourcePath.setAttribute('aria-label', t('tilesetSource'));
  const sourceSelect = element('select'); sourceSelect.id = 'tileset-image'; sourceSelect.setAttribute('aria-label', t('tilesetSource'));
  sourceSelect.onchange = () => { currentSource = sourceSelect.value; render(); };
  const drop = element('div', 'tileset-drop', t('tilesetDrop')); drop.id = 'tileset-drop';
  sourcePane.append(tools, sourceSelect, sourcePath, drop);
  const tabs = element('div', 'tileset-tabs'), slotGrid = element('div', 'tileset-slots'); slotGrid.id = 'tileset-slots';
  let slopes = false;
  const solidTab = button(t('tilesetSolidSlots'), () => { slopes = false; selected = 0; render(); }); solidTab.id = 'tileset-solid-tab';
  const slopeTab = button(t('tilesetSlopeSlots'), () => { slopes = true; selected = settings.mode === 'four' ? 4 : 47; render(); }); slopeTab.id = 'tileset-slope-tab';
  const clear = button(t('tilesetClearSlot'), () => { settings.slots[selected] = null; render(); }); clear.id = 'tileset-clear-slot';
  tabs.append(solidTab, slopeTab, clear);
  const counter = element('div', 'hint'), example = element('canvas', 'tileset-example'); example.id = 'tileset-example';
  const extras = element('details', 'tileset-extras'); extras.id = 'tileset-extras';
  const extrasSummary = element('summary', '', t('tilesetVariantsAndRules'));
  const extrasBody = element('div', 'tileset-extras-body');
  extras.append(extrasSummary, extrasBody);
  slotsPane.append(tabs, counter, slotGrid, element('div', 'section-title', t('tilesetPreview')), example, extras);
  columns.append(sourcePane, slotsPane);
  const error = element('div', 'modal-error'); error.id = 'tileset-error'; error.setAttribute('role', 'status');
  const apply = button(t('apply'), () => void save(), 'accent'); apply.id = 'tileset-apply';
  footer.append(button(t('cancel'), () => dialog.close()), apply);
  body.append(fields); if (placement) body.append(placement.element);
  body.append(hint, columns, error); dialog.append(heading, body, footer); document.body.append(dialog); dialog.showModal();
  dialog.addEventListener('close', () => { disposed = true; generation++; window.clearTimeout(colorTimer); dialog.remove(); });
  dialog.addEventListener('cancel', e => { if (locked) e.preventDefault(); });
  mode.onchange = () => {
    if (settings.mode === mode.value) return;
    const previous = structuredClone(settings), previousSource = currentSource;
    const priorSource = settings.source;
    generation++; loading = false; apply.disabled = false;
    settings.mode = mode.value as TilesetMode; settings.slots = Array(settings.mode === 'four' ? 8 : settings.mode === 'blob47' ? 51 : 0).fill(null);
    settings.variants = [];
    if (settings.mode === 'template') settings.autoRules = [];
    selected = 0; slopes = false;
    const source = pairedSource(priorSource, settings.mode);
    if (source) {
      const operation = loadBundled(source), token = generation;
      void operation.then(loaded => {
        if (!loaded && !disposed && token === generation) {
          settings = previous; currentSource = previousSource; mode.value = settings.mode; render();
        }
      });
    } else render();
  };
  // Native color picking emits many input events. Keep its pointer path free of atlas/DOM work.
  color.oninput = () => { window.clearTimeout(colorTimer); colorTimer = window.setTimeout(() => { if (!disposed) render(); }, 120); };
  color.onchange = () => { window.clearTimeout(colorTimer); render(); };
  file.onchange = () => { const next = Array.from(file.files || []); file.value = ''; if (next.length) void importFiles(next); };
  drop.addEventListener('dragover', e => { if (!locked) { e.preventDefault(); drop.classList.add('drop-target'); } });
  drop.addEventListener('dragleave', () => drop.classList.remove('drop-target'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('drop-target'); if (!locked && e.dataTransfer?.files.length) void importFiles(Array.from(e.dataTransfer.files)); });
  function autoAssign(keys = [currentSource], start = 0): void {
    if (settings.mode === 'template') return;
    let index = start;
    for (const asset of keys) {
      const image = sources.get(asset)?.image; if (!image) continue;
      const cols = Math.floor(image.naturalWidth / 16), rows = Math.floor(image.naturalHeight / 16);
      for (let i = 0; i < cols * rows && index < settings.slots.length; i++) settings.slots[index++] = { x: i % cols * 16, y: Math.floor(i / cols) * 16, asset };
    }
  }
  async function decode(blob: Blob, uploaded: boolean, name: string): Promise<Source> {
    let url = '';
    try {
      if (blob.size > 8 * 1024 * 1024) throw new Error('@tilesetImageLimit');
      const signature = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
      if (signature.join(',') !== '137,80,78,71,13,10,26,10') throw new Error('@tilesetInvalidPng');
      url = URL.createObjectURL(blob); const next = new Image(); next.src = url;
      try { await next.decode(); } catch { throw new Error('@tilesetInvalidPng'); }
      if (next.naturalWidth < 16 || next.naturalHeight < 16 || next.naturalWidth * next.naturalHeight > 2048 * 2048) throw new Error('@tilesetImageLimit');
      const data = uploaded ? await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1]); reader.onerror = reject; reader.readAsDataURL(blob); }) : '';
      return { image: next, blob, name, png: data || undefined };
    } finally { if (url) URL.revokeObjectURL(url); }
  }
  async function importFiles(blobs: Blob[], token = ++generation): Promise<void> {
    error.textContent = ''; loading = true; apply.disabled = true;
    try {
      if (blobs.length > maxFilesPerImport) throw new Error(locale.format('tilesetTooManyFiles', String(maxFilesPerImport)));
      if (blobs.reduce((n,b) => n + b.size, 0) > 8 * 1024 * 1024) throw new Error('@tilesetImageLimit');
      const loaded = new Map<string, Source>(); let pixels = 0;
      for (const blob of blobs) {
        const source = await decode(blob, true, blob instanceof File ? blob.name : 'tileset-' + settings.mode + '.png');
        pixels += source.image.naturalWidth * source.image.naturalHeight;
        if (pixels > 2048 * 2048) throw new Error('@tilesetImageLimit');
        if (disposed || token !== generation) return;
        loaded.set('upload-' + crypto.randomUUID(), source);
      }
      if (settings.mode === 'template') { settings.mode = 'four'; mode.value = 'four'; settings.slots = Array(8).fill(null); }
      for (const [key,value] of loaded) sources.set(key, value);
      currentSource = loaded.keys().next().value!;
      // A single tile replaces the selected slot. An atlas or a batch fills slots in order.
      const one = loaded.get(currentSource)!.image;
      const start = blobs.length === 1 && one.naturalWidth === 16 && one.naturalHeight === 16 ? selected : slopes ? settings.mode === 'four' ? 4 : 47 : 0;
      if (start === 0) { settings.slots.fill(null); settings.source = currentSource; }
      autoAssign([...loaded.keys()], start);
      pruneSources(); render();
    } catch (e) { if (!disposed && token === generation) error.textContent = errorText(e); }
    finally { if (!disposed && token === generation) { loading = false; apply.disabled = false; } }
  }
  function pruneSources(): void {
    if (settings.slots.every(s => !s || s.asset)) settings.source = settings.slots.find(s => s)?.asset || currentSource;
    const used = new Set([
      settings.source, currentSource,
      ...settings.slots.map(s => s?.asset).filter(Boolean),
      ...(settings.variants || []).map(v => v.asset).filter(Boolean),
      ...(settings.autoRules || []).map(r => r.asset).filter(Boolean)
    ]);
    for (const key of sources.keys()) if (!used.has(key)) sources.delete(key);
  }
  function pairedSource(asset: string, target: TilesetMode): string | undefined {
    if (target === 'template' || !/^Textures\/(default|biomes)\/(4-tiles|47-tiles)\/[^/]+\.png$/.test(asset)) return;
    return asset.replace(/\/(4-tiles|47-tiles)\//, target === 'four' ? '/4-tiles/' : '/47-tiles/');
  }
  async function loadBundled(asset: string): Promise<boolean> {
    const token = ++generation; loading = true; apply.disabled = true; error.textContent = '';
    try {
      const response = await fetch('/api/asset?path=' + encodeURIComponent(asset), { cache: 'no-store' });
      if (!response.ok) throw new Error('@tilesetChooseImage');
      const source = await decode(await response.blob(), false, asset);
      if (disposed || token !== generation) return false;
      sources.set(asset, source); currentSource = settings.source = asset; settings.slots.fill(null);
      autoAssign(); pruneSources(); render(); return true;
    } catch (e) { if (!disposed && token === generation) error.textContent = errorText(e); return false; }
    finally { if (!disposed && token === generation) { loading = false; apply.disabled = false; } }
  }
  async function template(): Promise<void> {
    const bundled = pairedSource(settings.source, settings.mode);
    if (bundled) { slopes = false; selected = 0; await loadBundled(bundled); return; }
    const token = ++generation; loading = true; apply.disabled = true;
    try {
      if (settings.mode === 'template') { settings.mode = 'four'; mode.value = 'four'; settings.slots = Array(8).fill(null); }
      const targetMode = settings.mode;
      const response = await fetch('/api/palette-template?mode=' + targetMode + '&color=' + encodeURIComponent(color.value));
      if (!response.ok) throw new Error((await response.json()).error);
      const blob = await response.blob(); if (disposed || generation !== token || settings.mode !== targetMode) return;
      slopes = false; selected = 0; await importFiles([blob], token);
    } catch (e) { if (!disposed && token === generation) error.textContent = errorText(e); }
    finally { if (!disposed && token === generation) { loading = false; apply.disabled = false; } }
  }
  function render(): void {
    sourceSelect.replaceChildren();
    for (const [key,value] of sources) { const o = element('option', '', value.name.split('/').pop() || value.name); o.value = key; sourceSelect.append(o); }
    sourceSelect.value = currentSource; sourcePath.value = sources.get(currentSource)?.name || '';
    if (sourcePath.value.startsWith('Textures/') && workspaceFolder('textures')) sourcePath.value = workspaceFolder('textures').replace(/\\/g, '/') + '/' + sourcePath.value.slice(9);
    sourcePath.title = sourcePath.value;
    const templateOnly = settings.mode === 'template', firstSlope = settings.mode === 'four' ? 4 : 47;
    hint.textContent = t(templateOnly ? 'tilesetTemplateHelp' : settings.mode === 'four' ? 'tilesetFourHelp' : 'tileset47Help');
    sourcePane.hidden = templateOnly; tabs.hidden = templateOnly; slotGrid.hidden = templateOnly;
    solidTab.classList.toggle('active', !slopes); slopeTab.classList.toggle('active', slopes);
    const missing = settings.slots.filter(s => !s).length;
    counter.textContent = templateOnly ? '' : t('tilesetAssigned').replace('{0}', String(settings.slots.length - missing)).replace('{1}', String(settings.slots.length))
      + (missing ? ' · ' + t('tilesetFallback') : '');
    slotGrid.replaceChildren(); slotGrid.classList.toggle('four-slots', settings.mode === 'four' || slopes);
    for (let i = slopes ? firstSlope : 0; !templateOnly && i < (slopes ? settings.slots.length : firstSlope); i++) {
      const index = i, tile = element('canvas'); tile.width = tile.height = 32; const ctx = tile.getContext('2d')!; ctx.imageSmoothingEnabled = false;
      const slot = settings.slots[i], shape = slopes ? i - firstSlope + 1 : 0;
      const caption = slopes ? locale.enum('TileShape', ['Solid','BottomLeft','BottomRight','TopLeft','TopRight'][shape], shape)
        : settings.mode === 'four' ? t(['tilesetEdge','tilesetOuter','tilesetInner','tilesetFill'][i]) : String(i + 1).padStart(2,'0');
      const b = button('', () => { selected = index; if (settings.slots[index]) currentSource = settings.slots[index]!.asset || settings.source; render(); }, 'tileset-slot'); b.dataset.slot = String(i);
      b.classList.toggle('active', i === selected); b.classList.toggle('unassigned', !slot); b.setAttribute('aria-label', caption);
      const image = sources.get(slot?.asset || settings.source)?.image;
      if (image && slot && slot.x + 16 <= image.naturalWidth && slot.y + 16 <= image.naturalHeight) ctx.drawImage(image, slot.x,slot.y,16,16,0,0,32,32);
      else ctx.drawImage(defaultTile(slopes ? 0 : settings.mode === 'four' ? [124,112,127,255][i] : TILESET_MASKS[i],shape,color.value),0,0,32,32);
      b.title = caption + (slot ? ' · ' + slot.x / 16 + ', ' + slot.y / 16 : ' · ' + t('tilesetUnassigned'));
      b.append(tile, element('span','',caption), element('small','',slot ? slot.x / 16 + ',' + slot.y / 16 : '—')); slotGrid.append(b);
    }
    const nextPreview = JSON.stringify([settings, color.value, generation, [...sources.keys()]]);
    if (nextPreview !== previewKey) {
      drawTilesetExample(example, composeTileset(new Map([...sources].map(([k,v]) => [k,v.image])),settings,color.value));
      previewKey = nextPreview;
    }
    downloadButton.disabled = !sources.has(currentSource);
    extras.hidden = templateOnly;
    renderExtras();
  }
  function renderExtras(): void {
    extrasBody.replaceChildren();
    if (settings.mode === 'template') return;
    const variants: TilesetVariant[] = settings.variants || [];
    const rules: TilesetAutoRule[] = settings.autoRules || [];

    const maxGridFor = (assetKey?: string): { maxCol: number; maxRow: number } => {
      const img = sources.get(assetKey || settings.source)?.image;
      const maxCol = img ? Math.max(0, Math.floor(img.naturalWidth / 16) - 1) : 1024;
      const maxRow = img ? Math.max(0, Math.floor(img.naturalHeight / 16) - 1) : 1024;
      return { maxCol, maxRow };
    };
    const clampInt = (raw: string, min: number, max: number, fallback: number): number => {
      const n = Number(raw);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n))) : fallback;
    };

    const varHeader = element('div', 'row');
    varHeader.append(element('strong', '', t('tilesetVariants')));
    const addVar = button('+ ' + t('tilesetAddVariant'), () => {
      if (variants.length >= 256) return;
      const slot = settings.slots[selected];
      const next: TilesetVariant = { slot: selected, x: slot?.x || 0, y: slot?.y || 0, weight: 1, asset: currentSource || settings.source };
      settings.variants = [...variants, next];
      render();
    });
    addVar.id = 'tileset-add-variant';
    addVar.disabled = variants.length >= 256;
    varHeader.append(addVar);
    extrasBody.append(varHeader);

    const slotVariants = variants.map((v, idx) => ({ v, idx })).filter(item => item.v.slot === selected);
    if (!slotVariants.length) {
      extrasBody.append(element('div', 'hint', t('tilesetNoVariants')));
    } else {
      for (const { v, idx } of slotVariants) {
        const line = element('div', 'tileset-extra-row');
        const { maxCol, maxRow } = maxGridFor(v.asset);
        const colIn = element('input'); colIn.type = 'number'; colIn.min = '0'; colIn.max = String(maxCol); colIn.step = '1'; colIn.value = String(Math.floor(v.x / 16)); colIn.title = 'Tile X';
        colIn.onchange = () => { const c = clampInt(colIn.value, 0, maxCol, 0); v.x = c * 16; colIn.value = String(c); };
        const rowIn = element('input'); rowIn.type = 'number'; rowIn.min = '0'; rowIn.max = String(maxRow); rowIn.step = '1'; rowIn.value = String(Math.floor(v.y / 16)); rowIn.title = 'Tile Y';
        rowIn.onchange = () => { const r = clampInt(rowIn.value, 0, maxRow, 0); v.y = r * 16; rowIn.value = String(r); };
        const wIn = element('input'); wIn.type = 'number'; wIn.min = '1'; wIn.max = '10000'; wIn.step = '1'; wIn.value = String(v.weight || 1); wIn.title = t('tilesetWeight');
        wIn.onchange = () => { const w = clampInt(wIn.value, 1, 10000, 1); v.weight = w; wIn.value = String(w); };
        const del = button('×', () => { settings.variants = variants.filter((_, i) => i !== idx); render(); }, 'icon ghost danger');
        line.append(element('span', '', 'X'), colIn, element('span', '', 'Y'), rowIn, element('span', '', t('tilesetWeight')), wIn, del);
        extrasBody.append(line);
      }
    }

    const ruleHeader = element('div', 'row');
    ruleHeader.append(element('strong', '', t('tilesetAutoRules')));
    const addRule = button('+ ' + t('tilesetAddRule'), () => {
      if (rules.length >= 64) return;
      const next: TilesetAutoRule = {
        id: 'rule-' + crypto.randomUUID().slice(0, 8),
        name: t('tilesetAutoRuleDefault'),
        pattern: '?0??1????',
        chance: 0.35,
        offsetX: 0,
        offsetY: 1,
        alpha: 1,
        enabled: true,
        x: 0,
        y: 0,
        asset: currentSource || settings.source
      };
      settings.autoRules = [...rules, next];
      render();
    });
    addRule.id = 'tileset-add-rule';
    addRule.disabled = rules.length >= 64;
    ruleHeader.append(addRule);
    extrasBody.append(ruleHeader);

    if (!rules.length) {
      extrasBody.append(element('div', 'hint', t('tilesetNoRules')));
    } else {
      rules.forEach((rule, idx) => {
        const card = element('div', 'tileset-rule-card');
        const top = element('div', 'row');
        const enCheck = element('input'); enCheck.type = 'checkbox'; enCheck.checked = rule.enabled;
        enCheck.onchange = () => { rule.enabled = enCheck.checked; };
        const rName = element('input'); rName.value = rule.name; rName.maxLength = 40;
        rName.oninput = () => { rule.name = rName.value; };
        const del = button('×', () => { settings.autoRules = rules.filter((_, i) => i !== idx); render(); }, 'icon ghost danger');
        top.append(enCheck, rName, del);

        const grid = element('div', 'rule-pattern-grid');
        for (let cellIdx = 0; cellIdx < 9; cellIdx++) {
          const ch = rule.pattern[cellIdx] || '?';
          const cellBtn = button(cellIdx === 4 ? '■' : ch === '1' ? '●' : ch === '0' ? '○' : '·', () => {
            if (cellIdx === 4) return;
            const cycle = (ch === '?' || ch === '.') ? '1' : ch === '1' ? '0' : '?';
            rule.pattern = rule.pattern.slice(0, cellIdx) + cycle + rule.pattern.slice(cellIdx + 1);
            render();
          }, 'rule-cell ' + (cellIdx === 4 ? 'center' : ch === '1' ? 'filled' : ch === '0' ? 'empty' : 'any'));
          cellBtn.disabled = cellIdx === 4;
          grid.append(cellBtn);
        }

        const { maxCol, maxRow } = maxGridFor(rule.asset);
        const params = element('div', 'tileset-extra-row');
        const chanceIn = element('input'); chanceIn.type = 'number'; chanceIn.min = '0'; chanceIn.max = '100'; chanceIn.step = '5';
        chanceIn.value = String(Math.round((rule.chance ?? 1) * 100)); chanceIn.title = '%';
        chanceIn.onchange = () => { const p = clampInt(chanceIn.value, 0, 100, 100); rule.chance = p / 100; chanceIn.value = String(p); };
        const alphaIn = element('input'); alphaIn.type = 'number'; alphaIn.min = '0'; alphaIn.max = '100'; alphaIn.step = '5';
        alphaIn.value = String(Math.round((rule.alpha ?? 1) * 100)); alphaIn.title = t('groupOpacity');
        alphaIn.onchange = () => { const a = clampInt(alphaIn.value, 0, 100, 100); rule.alpha = a / 100; alphaIn.value = String(a); };
        const oxIn = element('input'); oxIn.type = 'number'; oxIn.min = '-2'; oxIn.max = '2'; oxIn.step = '1'; oxIn.value = String(rule.offsetX || 0); oxIn.title = 'Offset X';
        oxIn.onchange = () => { const v = clampInt(oxIn.value, -2, 2, 0); rule.offsetX = v; oxIn.value = String(v); };
        const oyIn = element('input'); oyIn.type = 'number'; oyIn.min = '-2'; oyIn.max = '2'; oyIn.step = '1'; oyIn.value = String(rule.offsetY || 0); oyIn.title = 'Offset Y';
        oyIn.onchange = () => { const v = clampInt(oyIn.value, -2, 2, 0); rule.offsetY = v; oyIn.value = String(v); };
        const sxIn = element('input'); sxIn.type = 'number'; sxIn.min = '0'; sxIn.max = String(maxCol); sxIn.step = '1'; sxIn.value = String(Math.floor((rule.x || 0) / 16)); sxIn.title = 'Tile X';
        sxIn.onchange = () => { const c = clampInt(sxIn.value, 0, maxCol, 0); rule.x = c * 16; sxIn.value = String(c); };
        const syIn = element('input'); syIn.type = 'number'; syIn.min = '0'; syIn.max = String(maxRow); syIn.step = '1'; syIn.value = String(Math.floor((rule.y || 0) / 16)); syIn.title = 'Tile Y';
        syIn.onchange = () => { const r = clampInt(syIn.value, 0, maxRow, 0); rule.y = r * 16; syIn.value = String(r); };
        params.append(element('span', '', '%'), chanceIn, element('span', '', 'α'), alphaIn, element('span', '', 'ΔX'), oxIn, element('span', '', 'ΔY'), oyIn, element('span', '', 'TX'), sxIn, element('span', '', 'TY'), syIn);

        card.append(top, grid, params);
        extrasBody.append(card);
      });
    }
  }
  async function save(): Promise<void> {
    if (locked || loading) return; error.textContent = '';
    try {
      if (!name.value.trim()) throw new Error('@paletteInvalidName');
      if (settings.mode !== 'template' && !sources.has(settings.source)) throw new Error('@tilesetChooseImage');
      if (settings.mode === 'four' && settings.slots.slice(0,4).some(s => !s)) throw new Error('@tilesetFourRequired');
      pruneSources();
      const used = settings.mode === 'template' ? [] : [...new Set([
        settings.source,
        ...settings.slots.map(s => s?.asset).filter((s): s is string => !!s),
        ...(settings.variants || []).map(v => v.asset).filter((s): s is string => !!s),
        ...(settings.autoRules || []).map(r => r.asset).filter((s): s is string => !!s)
      ])];
      const inputs = used.map(key => sources.get(key));
      if (inputs.some(s => !s)) throw new Error('@tilesetChooseImage');
      if (inputs.reduce((n,s) => n + s!.blob.size,0) > 8 * 1024 * 1024 || inputs.reduce((n,s) => n + s!.image.naturalWidth * s!.image.naturalHeight,0) > 2048 * 2048) throw new Error('@tilesetImageLimit');
      const uploads = Object.fromEntries(used.filter(key => sources.get(key)?.png).map(key => [key, sources.get(key)!.png]));
      locked = true; body.inert = true; footer.inert = true;
      const position = placement?.value();
      const storedName = name.value === displayName ? material.name : name.value;
      if (configurationBaseline === JSON.stringify([storedName, color.value, settings])) {
        if (position) await command('paletteMove', { id: material.id, groupId: position.groupId, beforeId: position.beforeId, expectedGroups: position.expectedGroups });
      } else await command('paletteConfigure', { id: material.id, name: storedName, color: color.value, settings, uploads, expectedMaterial: material, ...(position ? { placement: position } : {}) });
      dialog.close();
    } catch (e) { error.textContent = errorText(e); }
    finally { locked = false; body.inert = false; footer.inert = false; }
  }
  render();
  async function initial(): Promise<void> {
    const token = ++generation; loading = true; apply.disabled = true;
    try {
      const keys = saved
        ? [settings.source, ...settings.slots.map(s => s?.asset).filter((s): s is string => !!s),
          ...(settings.variants || []).map(v => v.asset).filter((s): s is string => !!s),
          ...(settings.autoRules || []).map(r => r.asset).filter((s): s is string => !!s)]
        : [settings.source, ...material.sprites.map(s => s.asset)];
      let bytes = 0, pixels = 0;
      for (const key of new Set(keys.filter(Boolean))) {
        const response = await fetch('/api/asset?path=' + encodeURIComponent(key), { cache: 'no-store' });
        if (!response.ok) throw new Error('@tilesetChooseImage');
        const source = await decode(await response.blob(),false,key);
        bytes += source.blob.size; pixels += source.image.naturalWidth * source.image.naturalHeight;
        if (bytes > 8 * 1024 * 1024 || pixels > 2048 * 2048) throw new Error('@tilesetImageLimit');
        if (disposed || token !== generation) return;
        sources.set(key, source);
      }
      if (!saved) settings.slots = [...TILESET_MASKS.map(mask => material.sprites.find(s => s.shape === 0 && s.mask === mask)),
        ...[1,2,3,4].map(shape => material.sprites.find(s => s.shape === shape))].map(s => s && sources.has(s.asset)
        ? { x: s.x, y: sources.get(s.asset)!.image.naturalHeight - s.y - s.height, asset: s.asset } : null);
      configurationBaseline = JSON.stringify([material.name, originalColor, settings]);
      render();
    } catch (e) { if (!disposed && token === generation) error.textContent = errorText(e); }
    finally { if (!disposed && token === generation) { loading = false; apply.disabled = false; } }
  }
  if (settings.source) void initial(); else configurationBaseline = JSON.stringify([material.name, originalColor, settings]);
}
