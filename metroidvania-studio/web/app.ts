import { openProjectBundleDialog } from './project-bundle.js';
import { GamePreview } from './game-preview.js';
import { PlayScreen } from './play-screen.js';
import { renderPaletteGroups, paletteGroupName, expandPaletteGroup } from './palette-groups.js';
import type { EditorPaletteGroup } from './types.js';
import { openPaletteDialog } from './palette-dialog.js';
import { openObjectDefinitionDialog } from './object-dialog.js';
import { BACKDROP_PRESETS, detectRoomBackdropPreset, openStylegroundDialog } from './styleground-dialog.js';
import { AssetImages } from './asset-images.js';
import { pickMapFile, pickMapSave, fileHash, writeMapFile, downloadMap, canceledFileDialog } from './file-access.js';
import type { MapFileHandle } from './file-access.js';
import { initializeWorkspaceFolders, openWorkspaceFolders } from './workspace-folders.js';
import { openScriptDialog } from './script-dialog.js';
import { EditorApi, EditorApiError, localJson } from './api.js';
import { createCameraControls } from './camera-controls.js';
import { Locale, LANGUAGES } from './locale.js';
import { TRIGGER_EVENTS } from './trigger-events.generated.js';
import { commandModifier, shortcutKey } from './shortcuts.js';
import type { Language } from './locale.js';
import { syncLabels } from './sync-status.js';
import { MapCanvas } from './map-canvas.js';
import { MiniMap, roomColor } from './minimap.js';
import { chipGroups, type MinimapEditTools } from './minimap-drawing.js';
import { generationSettings, rollSeed, seedControls } from './minimap-generation.js';
import { MINIMAP_SEED_PROPERTY, TILE_SLOPES_PROPERTY } from './contracts.generated.js';
import { defaultMinimapColor, minimapColorProperty, minimapRegionColorProperty } from './minimap-shape.js';
import { activeRoom, colorCss, tileLayer, isTraversalMaterial, TOOLS, LAYERS, SHAPES, MAX_BRUSH_SIZE } from './types.js';
import type { State, Room, Point, SpriteRect, Property, MapObject, CommandExpectation, CommandValues, Definition, Material } from './types.js';

const locale = new Locale(), api = new EditorApi(key => locale.t(key));
let standalone = new URLSearchParams(location.search).get('view') === 'minimap';
type ViewMode = 'map' | 'minimap' | 'drawing' | 'game';
let viewMode: ViewMode = standalone ? 'minimap' : 'map';
let fitGeneratedMap = false;
let inspectorHidden = localStorage.getItem('mapstudio.inspectorHidden') === 'true';
let lastNotice = '';
let clipboardScope: 'room' | 'content' = 'content';
let inspectorSelectionKey = '';
const roomTileSettings = {
  randomSeed: true, seed: '0', displayedSeed: rollSeed(), rolledSeed: undefined as number | undefined,
  randomLadders: true, ladders: '0', slopes: undefined as boolean | undefined, generateBackgrounds: false
};
let inspectorSelectionIds: string[] = [], inspectorSelectionVersion = 0, inspectorObjectVersion = 0;
let inspectorObjectSource: MapObject[] | null = null;
let inspectorObjectIndex = new Map<string, MapObject>();
let state: State | null = null, roomSearch = '', paletteSearch = '', uiRaf = 0, statusRaf = 0, toastTimer = 0, lastInspectorKey = '', lastPanelKey = '', languageVersion = 0;
let pendingStatusPoint: Point | null = null;
const app = document.getElementById('app')!;
app.className = 'app' + (standalone ? ' standalone-app' : '');
// This template contains only application-owned markup. Project text is always assigned with textContent/value.
app.innerHTML = `<header class="topbar"><div class="brand"><img class="brand-mark" src="studio-icon.svg" alt=""><span class="brand-text">Metroidvania Studio</span></div><div class="top-actions" id="file-actions"></div><div class="spacer"></div><div class="project-name" id="project-name"></div><span class="connection" id="connection"></span><select class="language" id="language" aria-label="Language"><option value="KR">한국어</option><option value="EN">English</option></select></header><nav class="tabbar" id="tabs"></nav><main class="workspace" id="workspace"><aside class="sidebar"><section class="section"><div class="section-title"><span data-label="rooms"></span><span class="count" id="room-count"></span><button id="add-room" class="icon">+</button></div><input id="room-search" class="room-search"><div class="room-list" id="room-list"></div></section><section class="section"><div class="section-title" data-label="tools"></div><div class="tool-grid" id="tools"></div></section><section class="section"><div class="section-title" data-label="layers"></div><div id="layers"></div><select id="group-select"></select><div class="row" id="group-actions"></div><div class="group-tree" id="group-tree"></div></section><section class="section"><div class="section-title"><span data-label="palette"></span><button id="add-palette" class="icon">+</button></div><div id="brush-options"></div><input id="palette-search" class="room-search"><div class="palette-list" id="palette"></div></section></aside><section class="content"><div class="view-toolbar" id="view-toolbar"></div><div class="canvas-wrap"><canvas class="map-canvas" id="map-canvas"></canvas><canvas class="mini-canvas" id="mini-canvas" hidden></canvas></div></section><aside class="inspector" id="inspector"></aside></main><footer class="statusbar"><span class="status-state" id="status-state"></span><span class="sync-status" id="status-export" aria-live="polite"></span><span id="status-coordinates"></span><span id="status-layer"></span><span id="status-room-sizes"></span><div class="spacer"></div><span id="status-camera"></span><span id="status-revision"></span></footer><div class="error-banner" id="toast" hidden role="status"></div>`;
function el<T extends HTMLElement = HTMLElement>(id: string): T { return document.getElementById(id) as T; }
function text(tag: string, value: string, className = ''): HTMLElement { const node = document.createElement(tag); node.textContent = value; node.className = className; return node; }
function button(label: string, action: () => void | Promise<unknown>, className = ''): HTMLButtonElement { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.className = className; b.addEventListener('click', () => { Promise.resolve().then(action).catch(error => toast(error)); }); return b; }
function labelInput(caption: string, value: string | number, type = 'text'): [HTMLLabelElement, HTMLInputElement] { const label = document.createElement('label'), input = document.createElement('input'); label.append(text('span', caption)); input.type = type; input.value = String(value); label.append(input); return [label, input]; }
function numberValue(input: HTMLInputElement): number {
  const raw = input.value.trim(), value = Number(raw);
  if (!raw || !Number.isFinite(value)) throw new Error(locale.t('required'));
  return value;
}
function numberValues(inputs: Map<string, HTMLInputElement>): Record<string, number> {
  return Object.fromEntries([...inputs].map(([key, input]) => [key, numberValue(input)]));
}
function check(caption: string, value: boolean, change?: (checked: boolean) => void): [HTMLLabelElement, HTMLInputElement] { const label = document.createElement('label'), input = document.createElement('input'); label.className = 'check'; input.type = 'checkbox'; input.checked = value; label.append(input, text('span', caption)); if (change) input.addEventListener('change', () => change(input.checked)); return [label, input]; }
function select(options: Array<[string, string]>, value: string): HTMLSelectElement { const s = document.createElement('select'); for (const [id, name] of options) { const o = document.createElement('option'); o.value = id; o.textContent = name; s.append(o); } s.value = value; return s; }
function section(title: string): HTMLElement { const div = text('section', '', 'section'); div.append(text('div', title, 'section-title')); return div; }
function row(...children: Node[]): HTMLElement { const div = text('div', '', 'row'); div.append(...children); return div; }
function propObject(properties: Property[]): Record<string, string> { return Object.fromEntries(properties.map(p => [p.key, p.value])); }
function parseJsonObject(source: string, message: string): Record<string, unknown> {
  let value;
  try { value = JSON.parse(source); } catch { throw new Error(message); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(message);
  return value;
}
async function readMapJson(file: File): Promise<Record<string, unknown>> {
  const bytes = await file.arrayBuffer();
  let source: string;
  try { source = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new Error(locale.format('importInvalidUtf8', file.name)); }
  return parseJsonObject(source, locale.format('importInvalidJson', file.name));
}
function definitionKey(value: string): string { return value.toLowerCase(); }
function definitionName(value: Definition): string {
  if (value.name !== value.id) return value.name;
  const key = 'builtin.object.' + value.id, translated = locale.t(key);
  return translated === key ? value.name : translated;
}
const builtinFieldLabels: Record<string, string> = {
  desc: 'Description', event: 'Event', once: 'Once', label: 'Label', name: 'Name',
  player: 'Player', tint: 'Tint', speed: 'Speed', loop: 'Loop'
};
const defaultThemeNames: Record<string, [string, string]> = {
  terrain: ['Green', 'green'], 'terrain-blue': ['Blue', 'blue'], 'terrain-dark-gray': ['Dark Gray', 'darkGray'],
  'terrain-orange': ['Orange', 'orange'], 'terrain-yellow': ['Yellow', 'yellow'],
  'biome-grassland': ['Grassland', 'grassland'], 'biome-rock': ['Rock', 'rock'],
  'biome-ice-cavern': ['Ice cavern', 'iceCavern'], 'biome-volcanic': ['Volcanic', 'volcanic'],
  'biome-ancient-ruins': ['Ancient ruins', 'ancientRuins']
};
function materialName(value: Material): string {
  if (value.id === 'traversal-ladder' && value.name === 'Ladder') return locale.t('traversalLadder');
  if (value.id === 'traversal-floor' && value.name === 'Drop-through floor') return locale.t('traversalFloor');
  const entry = defaultThemeNames[value.themeId || value.id];
  if (!entry || value.name !== entry[0]) return value.name;
  const key = 'stageThemes.' + entry[1], translated = locale.t(key);
  return translated === key ? value.name : translated;
}

function toast(error: unknown, success = false): void { const t = el('toast'); const message = error instanceof Error ? error.message : String(error); const [key, ...args] = message.slice(1).split(':'); t.textContent = message.startsWith('@') ? locale.t(key).replace(/\{(\d+)\}/g, (_, index) => args[Number(index)] || '') : message; t.classList.toggle('success', success); t.hidden = false; clearTimeout(toastTimer); toastTimer = window.setTimeout(() => t.hidden = true, success ? 3500 : 9000); }
const map = new MapCanvas(el('map-canvas'), api.command, point => drawStatus(point), () => { inspectorHidden = false; updateView(); renderInspector(true); }, key => toast(locale.t(key)), () => api.pending > 0, () => api.refresh(false), size => {
  const brush = el('brush-options').querySelector<HTMLInputElement>('input[type="number"]');
  if (brush) brush.value = String(size);
}, (point, client) => roomContextMenu(point, client));
const preview = new GamePreview(map, key => locale.t(key), () => el('map-canvas').focus());
const mini = new MiniMap(el('mini-canvas'),
  id => { void run('selectRoom', { id }).catch(() => undefined); },
  id => { void editMiniRoom(id).catch(error => toast(error)); });
const drawingCanvas = document.createElement('canvas');
drawingCanvas.id = 'minimap-drawing-canvas'; drawingCanvas.className = 'mini-canvas'; drawingCanvas.tabIndex = 0; drawingCanvas.hidden = true;
el('mini-canvas').after(drawingCanvas);
const generateButton = button('', prepareGeneration);
generateButton.id = 'minimap-generate'; generateButton.hidden = true;
const playButton = button('', () => play.active ? stopPlay() : startSelectedRoom());
playButton.id = 'play-room'; playButton.hidden = true;
playButton.append(text('span', '', 'play-icon'));
const overlayActions = text('div', '', 'canvas-overlay-actions');
overlayActions.append(playButton, generateButton);
const canvasOverlays = text('div', '', 'canvas-overlays');
canvasOverlays.append(overlayActions, preview.element);
let playWorldMap: { dialog: HTMLDialogElement; minimap: MiniMap } | null = null;
const play = new PlayScreen(map, () => {
  if (!play.active) playWorldMap?.dialog.close();
  updatePlayControls();
  preview.setVisible(viewMode === 'map' && !play.active);
});
drawingCanvas.after(canvasOverlays, play.element);
const drawingPanel = text('aside', '', 'inspector minimap-drawing-panel'); drawingPanel.hidden = true;
el('inspector').after(drawingPanel);
const chipPalette = text('aside', '', 'minimap-chip-palette');
chipPalette.hidden = true;
el('workspace').querySelector('.content')!.before(chipPalette);
const chipTools: MinimapEditTools = {
  chip: chipGroups[0].chips[0],
  color: defaultMinimapColor,
  place(bounds, snapshot) {
    const color = chipTools.color;
    void run('roomAdd', () => {
      if (state?.instanceId !== snapshot.instanceId) throw new Error('@writerBusy');
      return { ...bounds, minimapColor: color, exactPosition: true };
    }).catch(error => toast(error));
  },
  move(id, dx, dy, snapshot) {
    void run('roomMove', { id, dx, dy }, expectedAt(snapshot)).catch(error => toast(error));
  },
  remove(id, snapshot) {
    void run('roomDelete', { id }, expectedAt(snapshot)).catch(error => toast(error));
  }
};
const drawing = new MiniMap(drawingCanvas,
  id => { if (state?.selection.roomId !== id || !state.selection.roomIds.includes(id)) void run('selectRoom', { id }).catch(error => toast(error)); },
  id => { void editMiniRoom(id).catch(error => toast(error)); }, chipTools);

const regionPresetKey = 'mapstudio.minimap.regionColorPresets';
type ColorPreset = [color: string, name: string];
function savedRegionPresets(): ColorPreset[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(regionPresetKey) || '[]');
    return Array.isArray(list) ? list.filter((p): p is ColorPreset => Array.isArray(p) && typeof p[0] === 'string'
      && /^#[0-9a-f]{6}$/.test(p[0]) && typeof p[1] === 'string' && p[1].trim().length > 0) : [];
  } catch { return []; }
}
function regionPresets(): Map<string, string> {
  const presets = new Map([[defaultMinimapColor, locale.t('defaultRegionColor')]]);
  for (const material of state?.catalog.materials || []) {
    if (isTraversalMaterial(material.id)) continue;
    const color = material.color.slice(0, 7).toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(color) && !presets.has(color)) presets.set(color, materialName(material));
  }
  for (const [color, name] of savedRegionPresets()) presets.set(color, name);
  return presets;
}
function refreshPresetLists(): void {
  for (const list of document.querySelectorAll('.region-presets select')) list.dispatchEvent(new Event('refresh-presets'));
}
window.addEventListener('storage', event => {
  if (event.key === regionPresetKey || event.key === null) refreshPresetLists();
});
function regionPresetField(picker: HTMLInputElement): HTMLElement {
  const field = text('div', '', 'region-presets'), label = document.createElement('label'), list = document.createElement('select');
  list.id = picker.id + '-preset'; list.disabled = picker.disabled;
  const save = button('+', () => {
    const color = picker.value, saved = savedRegionPresets().find(([value]) => value === color);
    const [nameField, name] = labelInput(locale.t('name'), saved?.[1] || color.toUpperCase());
    showModal(locale.t('saveRegionPreset'), body => body.append(nameField), async () => {
      const caption = name.value.trim();
      if (!caption) throw new Error(locale.t('required'));
      if ([...regionPresets()].some(([value, name]) => value !== color && name.toLowerCase() === caption.toLowerCase()))
        throw new Error(locale.t('presetDuplicateName'));
      const entries = savedRegionPresets().filter(([value]) => value !== color);
      entries.push([color, caption]);
      localStorage.setItem(regionPresetKey, JSON.stringify(entries));
      refreshPresetLists();
    }, 'saveRegionPreset');
    name.select();
  }, 'icon');
  save.title = locale.t('saveRegionPreset'); save.setAttribute('aria-label', save.title);
  const sync = () => {
    list.value = picker.value;
    if (!list.value) list.value = '';
    save.disabled = picker.disabled;
  };
  const populate = () => {
    list.replaceChildren(new Option(locale.t('customRegionColor'), ''));
    list.options[0].disabled = true;
    for (const [color, name] of regionPresets()) list.add(new Option(name, color));
    sync();
  };
  list.addEventListener('refresh-presets', populate);
  picker.addEventListener('input', sync);
  picker.addEventListener('sync-preset', sync);
  list.addEventListener('change', () => {
    picker.value = list.value;
    picker.dispatchEvent(new Event('input', { bubbles: true }));
    picker.dispatchEvent(new Event('change', { bubbles: true }));
  });
  label.append(text('span', locale.t('regionPreset')), list); field.append(label, save); populate();
  return field;
}

function drawDrawingPanel(): void {
  drawingCanvas.setAttribute('aria-label', locale.t('minimapDraw'));
  const palette = section(locale.t('chipPalette')), list = text('div', '', 'minimap-chip-list');
  for (const { label, chips } of chipGroups) {
    const group = document.createElement('fieldset');
    group.append(text('legend', locale.t(label)));
    for (const chip of chips) {
      const size = chip.width + ' × ' + chip.height;
      const control = button('', () => {
        chipTools.chip = chip;
        for (const other of list.querySelectorAll('button')) other.setAttribute('aria-pressed', String(other === control));
        drawing.requestDraw();
      });
      control.dataset.chip = chip.width + 'x' + chip.height;
      control.setAttribute('aria-pressed', String(chip === chipTools.chip));
      control.setAttribute('aria-label', locale.t(label) + ' ' + size);
      const icon = text('span', '', 'minimap-chip-icon'), scale = Math.min(1, 32 / Math.max(chip.width, chip.height));
      icon.style.width = chip.width * scale + 'px'; icon.style.height = chip.height * scale + 'px';
      const preview = text('span', '', 'minimap-chip-preview'); preview.append(icon);
      control.append(preview, text('small', size)); group.append(control);
    }
    list.append(group);
  }
  palette.append(list); chipPalette.replaceChildren(palette);
  const panel = section(locale.t('placementChip'));
  const [label, picker] = labelInput(locale.t('theme'), chipTools.color, 'color');
  picker.id = 'minimap-drawing-color';
  picker.addEventListener('input', () => { chipTools.color = picker.value; drawing.requestDraw(); });
  panel.append(label, regionPresetField(picker));
  const selected = text('section', '', 'section'); selected.id = 'minimap-selected-room';
  drawingPanel.replaceChildren(panel, selected);
  updateDrawingControls();
}

function updateDrawingControls(): void {
  const panel = el('minimap-selected-room'), room = activeRoom(state);
  const key = room ? JSON.stringify([room.id, room.name, roomColor(room), room.locked, room.width, room.height]) : '';
  if (panel.dataset.room === key) return;
  panel.dataset.room = key; panel.hidden = !room; panel.replaceChildren();
  if (!room) return;
  panel.append(text('div', room.name, 'section-title'), text('small', room.width + ' × ' + room.height));
  const [label, picker] = labelInput(locale.t('theme'), roomColor(room).slice(0, 7), 'color');
  picker.id = 'minimap-room-color'; picker.disabled = room.locked;
  picker.addEventListener('change', () => {
    const target = activeRoom(state);
    if (!state || !target || target.id !== room.id || target.locked) return;
    const properties = target.properties.filter(p => p.key !== minimapRegionColorProperty);
    properties.push({ key: minimapRegionColorProperty, value: picker.value + roomColor(target).slice(7) });
    void run('roomProperties', { id: target.id, properties }, expectedAt(state)).catch(error => {
      delete panel.dataset.room; updateDrawingControls(); toast(error);
    });
  });
  const open = button(locale.t('editor'), () => showRoomInEditor(room.id));
  const remove = button(locale.t('deleteRoom'), () => confirmRun(locale.format('confirmDeleteRoom', room.name), 'roomDelete', { id: room.id }), 'danger');
  remove.disabled = room.locked;
  panel.append(label, regionPresetField(picker), row(open, remove));
}

async function editMiniRoom(id: string): Promise<void> {
  const selected = await run('selectRoom', { id });
  if (viewMode === 'map' || selected.selection.roomId !== id || state?.selection.roomId !== id) return;
  if (standalone) {
    standalone = false;
    const url = new URL(location.href); url.searchParams.delete('view'); history.replaceState(null, '', url);
  }
  showRoomInEditor(id);
}
function showRoomInEditor(id: string): void {
  fitGeneratedMap = false;
  viewMode = 'map'; map.gameView(false); map.selectRoomTarget(id); updateView();
  map.frameRoom(true); el('map-canvas').focus();
}
function expectedAt(value: State): CommandExpectation { return { instanceId: value.instanceId, revision: value.revision }; }
async function run(action: string, values: CommandValues = {}, expectation?: CommandExpectation): Promise<State> { await map.settled(); return api.command(action, values, expectation); }
async function settleFileSnapshot(): Promise<void> { await map.settled(); await api.settled(); }
async function option(values: CommandValues): Promise<void> {
  map.cancel(); await run('options', () => {
    const next = { ...(typeof values === 'function' ? values() : values) } as Record<string, unknown>;
    if (typeof next.layer === 'number' && next.tool === undefined) {
      const current = state?.selection.tool ?? 3;
      // A layer click starts editing, even when that layer is already active.
      next.tool = tileLayer(next.layer) ? map.gameCameraTool || current <= 2 ? 3 : current : next.layer === 6 ? 2 : 1;
    }
    if (typeof next.tool === 'number' && map.gameCameraTool) { map.setGameCameraTool(false); drawPanels(true); }
    return next;
  });
}
function showModal(title: string, content: (body: HTMLElement) => void, apply?: () => Promise<unknown>, action = 'apply'): HTMLDialogElement {
  const dialog = document.createElement('dialog'); const heading = text('div', title, 'dialog-title'), body = text('div', '', 'dialog-body'), footer = text('div', '', 'dialog-footer'), error = text('div', '', 'modal-error');
  dialog.setAttribute('aria-label', title);
  const close = button('×', () => dialog.close(), 'icon ghost');
  close.title = locale.t('close'); close.setAttribute('aria-label', close.title);
  heading.append(close); content(body); body.append(error); footer.append(button(locale.t(apply ? 'cancel' : 'close'), () => dialog.close()));
  if (apply) { const submit = button(locale.t(action), async () => { submit.disabled = true; error.textContent = ''; try { if (await apply() !== false) dialog.close(); } catch (e) { const message = e instanceof Error ? e.message : String(e); const [key, ...args] = message.slice(1).split(':'); error.textContent = message.startsWith('@') ? locale.t(key).replace(/\{(\d+)\}/g, (_, index) => args[Number(index)] || '') : message; } finally { submit.disabled = false; } }, 'accent'); footer.append(submit); }
  dialog.append(heading, body, footer); dialog.addEventListener('close', () => dialog.remove()); document.body.append(dialog); dialog.showModal(); return dialog;
}
async function confirmAction(message: string): Promise<boolean> { return new Promise(resolve => { let accepted = false; const dialog = showModal(locale.t('confirm'), body => body.append(text('p', message)), async () => { accepted = true; }, 'continue'); dialog.addEventListener('close', () => resolve(accepted)); }); }
async function confirmRun(message: string, action: string, values: object = {}, expectation?: CommandExpectation): Promise<void> {
  await map.settled(); const expected = expectation || (state ? expectedAt(state) : undefined);
  if (await confirmAction(message)) await run(action, values, expected);
}
function isExistingTargetConflict(error: unknown): error is EditorApiError {
  if (!(error instanceof EditorApiError) || (error.status !== 400 && error.status !== 409)) return false;
  if (error.code) return error.code === 'target_exists';
  return error.message === 'This map already exists. Choose another name or confirm overwrite.' || locale.isLegacyExportTargetExists(error.message);
}
async function runFileAction(action: 'save' | 'exportRooms', values: Record<string, unknown>, expectation: CommandExpectation | undefined, target: string): Promise<State | false> {
  try { return await run(action, values, expectation); }
  catch (error) {
    if (!isExistingTargetConflict(error)) throw error;
    if (!await confirmAction(`${locale.t('confirmOverwrite')}\n${target}`)) return false;
    return await run(action, { ...values, overwrite: true }, expectation);
  }
}
async function fileDialog(action: string, scope = 'all'): Promise<void> {
  await settleFileSnapshot();
  const snapshot = state, expectation = snapshot ? expectedAt(snapshot) : undefined;
  if (action === 'new' && snapshot?.dirty && !await confirmAction(locale.t('confirmDiscard'))) return;
  let input: HTMLInputElement;
  const dialog = showModal(locale.t(action === 'exportRooms' ? scope === 'selected' ? 'exportSelected' : scope === 'changed' ? 'exportChanged' : 'exportAll' : action), body => {
    const [label, field] = labelInput(locale.t(action === 'new' ? 'name' : 'exportDirectory'), action === 'new' ? '' : 'Exports');
    input = field; body.append(label); if (action === 'exportRooms') body.append(text('p', locale.t('exportHelp')));
  }, async () => {
    const value = input.value.trim(); if (!value) throw new Error(locale.t('required')); map.cancel();
    if (action === 'new') { await run('new', { name: value, discard: true }, expectation); map.frameRoom(); mini.fit(); }
    else if (!await runFileAction('exportRooms', { directory: value, scope }, expectation, value)) return false;
    toast(locale.t('changeApplied'), true); return true;
  }, action === 'new' ? 'new' : 'export');
  dialog.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement) { e.preventDefault(); (dialog.querySelector('.accent') as HTMLButtonElement).click(); } });
}
let attachedFile: { instanceId: string; id: string; handle: MapFileHandle; hash: string } | undefined;
let fileBusy = false;
async function openMap(): Promise<void> {
  if (fileBusy || !state) return;
  fileBusy = true; let choosing = true;
  try {
    const chosen = await pickMapFile(key => locale.t(key)); choosing = false; if (!chosen) return;
    if (chosen.file.size > 32 * 1024 * 1024) throw new Error(locale.t('importTooLarge'));
    const document = await readMapJson(chosen.file);
    const hash = await fileHash(chosen.file);
    await settleFileSnapshot(); const snapshot = state;
    if (snapshot.dirty && !await confirmAction(locale.t('confirmDiscard'))) return;
    const next = await run('browserOpen', { document, fileName: chosen.file.name, discard: true }, expectedAt(snapshot));
    attachedFile = chosen.handle ? { instanceId: next.instanceId, id: next.browserFileId!, handle: chosen.handle, hash } : undefined;
    map.frameRoom(); mini.fit();
  } catch (error) { if (!choosing || !canceledFileDialog(error)) toast(error); }
  finally { fileBusy = false; }
}
async function save(saveAs = false, requireSavedFile = false): Promise<CommandExpectation | undefined> {
  if (fileBusy || !state) return;
  fileBusy = true; let choosing = true;
  try {
    const previous = !saveAs && attachedFile?.instanceId === state.instanceId && attachedFile?.id === state.browserFileId ? attachedFile : undefined;
    const fileName = state.file?.split('/').pop() || state.document.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').trim() + '.map.json';
    const handle = await pickMapSave(fileName, previous?.handle, key => locale.t(key)); choosing = false;
    const hash = previous?.hash ?? (handle ? await fileHash(await handle.getFile()) : '');
    await settleFileSnapshot(); const snapshot = state;
    const json = JSON.stringify(snapshot.document);
    if (!handle) {
      if (!requireSavedFile) { downloadMap(json, fileName); toast(locale.t('fileDownloadStarted'), true); return; }
      const path = (!snapshot.browserFileId && snapshot.file) || fileName;
      const saved = await runFileAction('save', { path }, expectedAt(snapshot), path);
      if (!saved) return;
      toast(locale.t('saved') + ' · ' + saved.file, true);
      return expectedAt(saved);
    }
    const savedHash = await writeMapFile(handle, json, hash);
    if (previous) previous.hash = savedHash;
    const next = await run('browserSave', { fileName: handle.name, browserFileId: previous?.id ?? null }, expectedAt(snapshot));
    attachedFile = { instanceId: next.instanceId, id: next.browserFileId!, handle, hash: savedHash };
    toast(locale.t('saved'), true);
    return expectedAt(next);
  } catch (error) {
    if (choosing && canceledFileDialog(error)) return;
    if (requireSavedFile) throw error;
    toast(error);
  }
  finally { fileBusy = false; }
}

function mapUsesGeneratedSlopes(snapshot: State): boolean {
  return snapshot.document.properties.find(p => p.key === TILE_SLOPES_PROPERTY)?.value !== 'false';
}

async function prepareGeneration(): Promise<void> {
  await settleFileSnapshot();
  if (!state || fileBusy || viewMode === 'minimap' || map.cameraPreview || document.querySelector('dialog[open]')) return;
  drawing.cancelInteraction();
  const original = expectedAt(state);
  const dialog = showModal(locale.t('proceduralGeneration'), body => body.append(text('p', locale.t('generationSavePrompt'))), async () => {
    discard.disabled = true;
    try {
      const saved = await save(false, true);
      if (saved && dialog.open) configure(saved, false);
    } finally { discard.disabled = false; }
    return false;
  }, 'generationSave');
  const discard = button(locale.t('generationDiscard'), () => configure(original, true));
  dialog.querySelector('.dialog-footer .accent')!.before(discard);

  function configure(expected: CommandExpectation, discardChanges: boolean) {
    dialog.close();
    const previousSeed = state?.document.properties.find(p => p.key === MINIMAP_SEED_PROPERTY)?.value;
    const previousSlopes = !state || mapUsesGeneratedSlopes(state);
    const terrain = state?.catalog.materials.filter(m => m.themeId && !isTraversalMaterial(m.id)) ?? [];
    const settings = generationSettings(regionPresets(), key => locale.t(key), previousSeed, terrain.map(m => [m.id, materialName(m)]), previousSlopes);
    const config = showModal(locale.t('proceduralGeneration'), body => body.append(settings.form), async () => {
      const options = settings.read();
      await run('generateMinimap', { ...options, discard: discardChanges }, expected);
      roomTileSettings.slopes = undefined;
      roomTileSettings.generateBackgrounds = false;
      roomTileSettings.rolledSeed = undefined;
      attachedFile = undefined;
      drawing.showGeneration(); mini.fit();
      fitGeneratedMap = viewMode !== 'map';
      if (viewMode === 'map') map.showGeneration();
      toast(locale.t('generationSeed') + ' · ' + options.seed, true);
    }, 'generationCreate');
    settings.count.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); config.querySelector<HTMLButtonElement>('.dialog-footer .accent')!.click(); }
    });
    settings.count.focus(); settings.count.select();
  }
}

async function openSampleWorld(): Promise<void> {
  await settleFileSnapshot(); const snapshot = state; if (!snapshot) return;
  if (snapshot.dirty && !await confirmAction(locale.t('confirmDiscard'))) return;
  await run('sampleWorld', { discard: true }, expectedAt(snapshot));
  if (standalone) { standalone = false; const url = new URL(location.href); url.searchParams.delete('view'); history.replaceState(null, '', url); }
  viewMode = 'map'; map.gameView(false); updateView();
  requestAnimationFrame(() => { map.fit(); mini.fit(); });
}
function importDocument(): void {
  const input = document.createElement('input'); input.type = 'file'; input.accept = '.json,application/json';
  input.id = 'json-import'; input.hidden = true; document.body.append(input);
  input.addEventListener('cancel', () => input.remove(), { once: true });
  input.addEventListener('change', () => {
    void (async () => {
      try {
        const file = input.files?.[0]; if (!file) return;
        if (file.size > 32 * 1024 * 1024) throw new Error(locale.t('importTooLarge'));
        const document = await readMapJson(file);
        await settleFileSnapshot(); const snapshot = state;
        if (!snapshot) return;
        if (snapshot.dirty && !await confirmAction(locale.t('confirmDiscard'))) return;
        await run('import', { document, discard: true }, expectedAt(snapshot)); map.frameRoom();
      } catch (error) { toast(error); }
      finally { input.remove(); }
    })();
  }, { once: true });
  input.click();
}
function importRooms(): void {
  const picker = document.createElement('input'); picker.type = 'file'; picker.accept = '.json,application/json'; picker.multiple = true;
  picker.id = 'room-json-import'; picker.hidden = true; document.body.append(picker);
  picker.addEventListener('cancel', () => picker.remove(), { once: true });
  picker.addEventListener('change', () => { void (async () => {
    try {
      const files = [...(picker.files || [])]; if (!files.length) return;
      if (files.reduce((sum, file) => sum + file.size, 0) > 32 * 1024 * 1024) throw new Error(locale.t('importTooLarge'));
      const documents = await Promise.all(files.map(readMapJson));
      await settleFileSnapshot(); if (!state) return;
      const existing = new Set(state.document.rooms.map(room => room.id));
      const overwrite = documents.some(document => Array.isArray(document?.rooms) && document.rooms.some((room: Room) => existing.has(room.id)));
      if (overwrite && !await confirmAction(locale.t('confirmRoomReplace'))) return;
      await run('importRooms', { documents, overwrite }, expectedAt(state)); map.selectRoomTarget(state?.selection.roomId || null); map.frameRoom();
    } catch (error) { toast(error); } finally { picker.remove(); }
  })(); }, { once: true }); picker.click();
}
async function aboutDialog(): Promise<void> {
  let info: { version?: string; revision?: string; builtAt?: string } = {};
  try { info = await localJson('/build-info.json'); } catch { /* Source previews can omit build metadata. */ }
  showModal(locale.t('about'), body => {
    const icon = document.createElement('img'); icon.src = 'studio-icon.svg'; icon.alt = ''; icon.width = icon.height = 80;
    const head = text('div', '', 'about-heading'); head.append(icon, text('strong', 'Metroidvania Studio')); body.append(head, text('p', locale.t('aboutDescription')));
    body.append(text('div', `${locale.t('buildVersion')}: ${info.version || locale.t('unavailable')}`, 'build-version'));
    if (info.revision) body.append(text('div', `${locale.t('revision')}: ${info.revision}`));
    if (info.builtAt) body.append(text('div', `${locale.t('buildDate')}: ${new Date(info.builtAt).toLocaleString(locale.htmlLanguage)}`));
    const credits = text('div', '', 'about-credits');
    credits.append(text('div', '© 2026 Barimi', 'about-copyright'), text('div', 'sdfsdgxc@naver.com', 'about-email'));
    body.append(credits);
  });
}
function menu(id: string, caption: string, items: (HTMLButtonElement | null)[]): HTMLElement {
  const root = text('div', '', 'menu'); root.id = id;
  const panel = text('div', '', 'menu-popup'); panel.setAttribute('role', 'menu'); panel.hidden = true;
  const trigger = button(caption, () => toggle()); trigger.setAttribute('aria-haspopup', 'menu'); trigger.setAttribute('aria-expanded', 'false');
  trigger.id = id + '-button'; panel.setAttribute('aria-labelledby', trigger.id);
  function toggle() {
    const open = panel.hidden; closeMenus(); panel.hidden = !open; trigger.setAttribute('aria-expanded', String(open));
    if (open) panel.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }
  for (const item of items) {
    if (!item) { const divider = document.createElement('hr'); divider.setAttribute('role', 'separator'); panel.append(divider); continue; }
    item.setAttribute('role', 'menuitem'); item.addEventListener('click', closeMenus); panel.append(item);
  }
  root.append(trigger, panel);
  root.addEventListener('keydown', event => {
    if (!['Escape', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'Escape') { closeMenus(); trigger.focus(); return; }
    if (panel.hidden) { toggle(); return; }
    const buttons = [...panel.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')], index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }); return root;
}
function closeMenus(): void {
  document.getElementById('room-context-menu')?.remove();
  for (const node of document.querySelectorAll<HTMLElement>('.menu-popup')) node.hidden = true;
  for (const node of document.querySelectorAll('.menu > button')) node.setAttribute('aria-expanded', 'false');
}
document.addEventListener('pointerdown', event => {
  if ((event.target as HTMLElement).closest('.menu')) return;
  const dismissCanvasMenu = document.getElementById('room-context-menu') && event.target === el('map-canvas') && event.button === 0;
  closeMenus();
  // Dismissing the menu must not also paint, activate, move or resize a room.
  if (dismissCanvasMenu) { event.preventDefault(); event.stopPropagation(); el('map-canvas').focus(); }
}, true);
window.addEventListener('blur', closeMenus);
window.addEventListener('resize', closeMenus);
el('map-canvas').addEventListener('wheel', closeMenus, { passive: true });
function roomContextMenu(point: Point, client: Point): void {
  if (!state || viewMode !== 'map' || map.cameraPreview) return;
  closeMenus();
  const instance = state.instanceId, documentRevision = state.documentRevision ?? state.revision;
  const root = text('div', '', 'menu canvas-context-menu'); root.id = 'room-context-menu';
  const panel = text('div', '', 'menu-popup'); panel.setAttribute('role', 'menu'); panel.setAttribute('aria-label', locale.t('rooms'));
  const create = button(locale.t('addRoomHere'), () => {
    closeMenus();
    if (!state || state.instanceId !== instance || (state.documentRevision ?? state.revision) !== documentRevision) { toast(locale.t('writerBusy')); return; }
    roomAddDialog(point);
  });
  create.setAttribute('role', 'menuitem'); panel.append(create); root.append(panel); document.body.append(root);
  const bounds = root.getBoundingClientRect();
  root.style.left = `${Math.max(4, Math.min(client.x, window.innerWidth - bounds.width - 4))}px`;
  root.style.top = `${Math.max(4, Math.min(client.y, window.innerHeight - bounds.height - 4))}px`;
  root.addEventListener('contextmenu', event => event.preventDefault());
  root.addEventListener('keydown', event => {
    if (!['Escape', 'Tab', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'Escape' || event.key === 'Tab') { closeMenus(); el('map-canvas').focus(); }
    else create.focus();
  });
  create.focus();
}
let cameraControls: ReturnType<typeof createCameraControls> | undefined;
function roomAddDialog(at?: Point): void {
  const expectation = state ? expectedAt(state) : undefined;
  let name: HTMLInputElement; const inputs = new Map<string, HTMLInputElement>();
  showModal(locale.t('addRoom'), body => {
    const number = (state?.document.rooms.length ?? 0) + 1;
    const pair = labelInput(locale.t('name'), locale.format('roomDefaultName', String(number))); name = pair[1]; name.id = 'room-add-name'; body.append(pair[0]);
    const fields = text('div', '', 'fields');
    for (const [key, value] of Object.entries({ x: at?.x ?? Math.round(map.center.x), y: at?.y ?? Math.round(map.center.y), width: Math.ceil((state?.camera.referenceWidth ?? 320) / 16), height: Math.ceil((state?.camera.referenceHeight ?? 180) / 16) })) {
      const [label, input] = labelInput(['x', 'y'].includes(key) ? key.toUpperCase() : locale.t(key), value, 'number');
      input.step = '1'; input.id = `room-add-${key}`;
      if (key === 'width' || key === 'height') { input.min = '1'; input.max = '1024'; }
      inputs.set(key, input); fields.append(label);
    }
    body.append(fields, text('p', locale.t('addRoomPlacementHelp')));
  }, async () => {
    const created = await run('roomAdd', { name: name.value, ...numberValues(inputs) }, expectation);
    map.selectRoomTarget(created.selection.roomId); map.frameRoom();
  }, 'addRoom');
}
function addGroup(): void { if (!state || state.selection.layer === 6) return; const snapshot = state, expectation = expectedAt(state); let name: HTMLInputElement; showModal(locale.t('addGroup'), body => { const pair = labelInput(locale.t('name'), ''); name = pair[1]; body.append(pair[0]); }, async () => { if (!name.value.trim()) throw new Error(locale.t('required')); const id = crypto.randomUUID(); const changed = await run('documentProperties', { layerGroups: [...snapshot.document.layerGroups, { id, name: name.value, parentId: snapshot.selection.groupId || '', layer: snapshot.selection.layer, visible: true, locked: false }] }, expectation); await run('options', { groupId: id }, expectedAt(changed)); }); }
function drawChrome(): void {
  const brand = locale.t('brand');
  if (brand !== 'brand') app.querySelector<HTMLElement>('.brand-text')!.textContent = brand;
  document.documentElement.lang = locale.htmlLanguage; el<HTMLSelectElement>('language').replaceChildren(...LANGUAGES.map(([key, label]) => new Option(label, key))); el<HTMLSelectElement>('language').value = locale.language; el('language').setAttribute('aria-label', locale.t('language'));
  for (const node of document.querySelectorAll<HTMLElement>('[data-label]')) node.textContent = locale.t(node.dataset.label!);
  el<HTMLButtonElement>('add-palette').title = locale.t('paletteAdd'); el('add-palette').setAttribute('aria-label', locale.t('paletteAdd'));
  el('add-room').setAttribute('aria-label', locale.t('addRoom'));
  el<HTMLInputElement>('room-search').placeholder = locale.t('search'); el<HTMLInputElement>('palette-search').placeholder = locale.t('search'); el<HTMLButtonElement>('add-room').title = locale.t('addRoom');
  const actions = el('file-actions'); actions.replaceChildren();
  const undoKey = commandModifier + '+Z', redoKey = commandModifier + '+Y';
  const undo = button(locale.t('undo') + '   ' + undoKey, () => run('undo')), redo = button(locale.t('redo') + '   ' + redoKey, () => run('redo'));
  undo.title = locale.t('undo') + ' · ' + undoKey; redo.title = locale.t('redo') + ' · ' + redoKey; undo.id = 'undo'; redo.id = 'redo';
  const inspectorToggle = button('☷ ' + locale.t('inspector'), () => { inspectorHidden = !inspectorHidden; localStorage.setItem('mapstudio.inspectorHidden', String(inspectorHidden)); updateView(); }, 'ghost'); inspectorToggle.id = 'inspector-toggle';
  const scripts = button(locale.t('scripts.menu'), () => openScriptDialog({ t: key => locale.t(key),
    prepare: async () => { await settleFileSnapshot(); await api.refresh(false); if (!api.state) throw new Error(locale.t('loading')); return { instanceId: api.state.instanceId, documentRevision: api.state.documentRevision }; },
    refresh: () => api.refresh(false) })); scripts.id = 'scripts-action';
  actions.prepend(menu('file-menu', locale.t('file') + ' (F)', [
    button(locale.t('new'), () => fileDialog('new')), button(locale.t('open'), openMap), button(locale.t('import'), importDocument), null,
    button(locale.t('save') + '   ' + commandModifier + '+S', save), button(locale.t('saveAs'), () => save(true)), null,
    button(locale.t('addRoom'), roomAddDialog), button(locale.t('importRooms'), importRooms), null,
    button(locale.t('exportSelected'), () => fileDialog('exportRooms', 'selected')),
    button(locale.t('exportAll'), () => fileDialog('exportRooms', 'all')),
    button(locale.t('exportChanged'), () => fileDialog('exportRooms', 'changed')),
    button(locale.t('bundleExport'), () => openProjectBundleDialog(async () => {
      await settleFileSnapshot(); await api.refresh(false);
      if (!api.state) throw new Error('@bundleFailed');
      return { instanceId: api.state.instanceId, documentRevision: api.state.documentRevision, catalogRevision: api.state.catalogRevision };
    }, key => locale.t(key))), null, button(locale.t('storageFolders'), () => openWorkspaceFolders(locale)), scripts]));
  actions.append(menu('edit-menu', locale.t('edit') + ' (E)', [undo, redo, null,
    roomRestructureButton('merge', 'room-merge-action'), roomRestructureButton('split', 'room-split-action')]),
    menu('help-menu', locale.t('helpMenu') + ' (H)', [button(locale.t('sampleWorld'), openSampleWorld), null,
      button(locale.t('docs.title'), () => { window.open('/docs/index.html', '_blank', 'noopener'); }),
      button(locale.t('docs.api'), () => { window.open('/docs/api--index.html', '_blank', 'noopener'); }),
      button(locale.t('shortcut'), () => {
        const language = locale.htmlLanguage.toLowerCase();
        window.open(language === 'en' ? '/docs/shortcuts.html' : '/docs/shortcuts--' + language + '.html', '_blank', 'noopener');
      }), null, button(locale.t('about'), aboutDialog)]));
  const editorTab = button(locale.t('editor'), () => switchView('map')); editorTab.id = 'map-tab';
  const drawingTab = button(locale.t('minimapDraw'), () => switchView('drawing')); drawingTab.id = 'minimap-drawing-tab';
  const minimapTab = button(locale.t('minimap'), () => switchView('minimap')); minimapTab.id = 'minimap-tab';
  const gameTab = button(locale.t('gameScreen'), () => switchView('game')); gameTab.id = 'game-tab';
  el('tabs').replaceChildren(editorTab, drawingTab, minimapTab, gameTab, text('div', '', 'spacer'), inspectorToggle);
  drawDrawingPanel();
  generateButton.title = generateButton.textContent = locale.t('proceduralGeneration');
  play.canvas.title = locale.t('playControls'); play.canvas.setAttribute('aria-label', play.canvas.title);
  play.minimapCanvas.setAttribute('aria-label', locale.t('minimap'));
  updateView(); drawPanels(true); renderInspector(true);
}
function selectedPlayRoom(): Room | undefined {
  const room = activeRoom(state);
  return room && state?.selection.roomIds.includes(room.id) ? room : undefined;
}
function updatePlayControls(): void {
  const editor = viewMode === 'drawing' || viewMode === 'map' && !map.cameraPreview;
  playButton.hidden = play.active ? viewMode === 'minimap' : !(editor && selectedPlayRoom());
  playButton.classList.toggle('playing', play.active);
  const label = locale.t(play.active ? 'stopPlaytest' : 'playSelectedRoom');
  playButton.title = label;
  playButton.setAttribute('aria-label', label);
}
async function stopPlay(): Promise<void> {
  play.stop();
  if (viewMode === 'game') await switchView('map');
  if (viewMode === 'map') el('map-canvas').focus();
  if (viewMode === 'drawing') drawingCanvas.focus();
}
function openPlayWorldMap(): void {
  const roomId = play.roomId;
  if (!state || !roomId || playWorldMap) return;
  const title = locale.t('playWorldMap');
  const canvas = document.createElement('canvas');
  canvas.id = 'play-world-minimap';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', title);
  const minimap = new MiniMap(canvas);
  minimap.setState(state);
  minimap.highlightRoom(roomId);
  const dialog = showModal(title, body => body.append(canvas));
  dialog.id = 'play-world-map';
  playWorldMap = { dialog, minimap };
  play.setMapOpen(true);
  minimap.setActive(true);
  dialog.addEventListener('close', () => {
    minimap.dispose();
    playWorldMap = null;
    play.setMapOpen(false);
    if (viewMode === 'game' && play.active) play.canvas.focus();
  });
}
async function startSelectedRoom(): Promise<void> {
  await map.settled(); await api.settled();
  const room = selectedPlayRoom(); if (!state || !room) return;
  if (!await play.start(state, room)) throw new Error(locale.t('playSpriteUnavailable'));
  if (state) play.sync(state);
  if (!play.active) return;
  viewMode = 'game'; updateView(); play.canvas.focus();
}
async function switchView(next: ViewMode): Promise<void> {
  if (next !== 'map' && map.cameraPreview) map.gameView(false);
  const fromMinimap = viewMode === 'drawing' || viewMode === 'minimap';
  if (next === 'game' && !play.active && selectedPlayRoom()) { await startSelectedRoom(); return; }
  viewMode = next; updateView();
  if (next === 'minimap') mini.fit();
  if (next === 'drawing') drawing.fit();
  if (next === 'game') play.canvas.focus();
  if (next === 'map' && play.position) {
    const p = play.position; map.center = { x: p.x, y: p.y + .9 }; map.requestDraw(); el('map-canvas').focus();
  } else if (next === 'map' && fitGeneratedMap) {
    map.fit(); fitGeneratedMap = false;
  } else if (fromMinimap && next === 'map') {
    await api.settled();
    if (viewMode === 'map' && state?.selection.roomId) { map.selectRoomTarget(state.selection.roomId); map.frameRoom(true); }
  }
}
function updateView(): void {
  const brand = locale.t('brand');
  if (brand !== 'brand') document.title = standalone ? `${brand} · ${locale.t('minimap')}` : brand;
  app.classList.toggle('standalone-app', standalone);
  const miniMode = viewMode === 'minimap', drawingMode = viewMode === 'drawing', mapMode = viewMode === 'map', gameMode = viewMode === 'game';
  const cameraPreview = mapMode && map.cameraPreview;
  const viewOnly = !mapMode || cameraPreview;
  const workspace = el('workspace'); workspace.classList.toggle('inspector-hidden', inspectorHidden); workspace.classList.toggle('minimap-mode', miniMode); workspace.classList.toggle('minimap-drawing-mode', drawingMode); workspace.classList.toggle('standalone', standalone); workspace.classList.toggle('camera-preview', cameraPreview);
  workspace.classList.toggle('game-mode', gameMode);
  el<HTMLButtonElement>('inspector-toggle').disabled = viewOnly;
  el<HTMLCanvasElement>('map-canvas').hidden = !mapMode; el<HTMLCanvasElement>('mini-canvas').hidden = !miniMode;
  drawingCanvas.hidden = !drawingMode; drawingPanel.hidden = !drawingMode; chipPalette.hidden = !drawingMode;
  generateButton.hidden = miniMode || gameMode || cameraPreview;
  map.setActive(mapMode); mini.setActive(miniMode); drawing.setActive(drawingMode); preview.setVisible(mapMode && !play.active); preview.updateLabels();
  play.setView(gameMode ? 'game' : mapMode && !cameraPreview ? 'map' : 'paused'); updatePlayControls();
  for (const [id, selected] of [['map-tab', mapMode], ['minimap-drawing-tab', drawingMode], ['minimap-tab', miniMode], ['game-tab', gameMode]] as const) {
    const tab = el(id); tab.classList.toggle('active', selected); tab.setAttribute('aria-pressed', String(selected));
  }
  el<HTMLButtonElement>('undo').disabled = (miniMode || gameMode || cameraPreview) || !state?.canUndo;
  el<HTMLButtonElement>('redo').disabled = (miniMode || gameMode || cameraPreview) || !state?.canRedo;
  el<HTMLButtonElement>('room-merge-action').disabled = !canRestructureRoom('merge');
  el<HTMLButtonElement>('room-split-action').disabled = !canRestructureRoom('split');
  if (drawingMode || gameMode) { cameraControls = undefined; drawStatus(); return; }
  const toolbar = el('view-toolbar'); toolbar.replaceChildren(button('⊞ ' + locale.t('fit'), () => { if (miniMode) mini.fit(); else if (map.cameraPreview) { map.gameView(false); updateView(); requestAnimationFrame(() => map.fit()); } else map.fit(); }), button('⌾ ' + locale.t('frameRoom'), () => miniMode ? mini.frameRoom() : map.frameRoom()));
  cameraControls = undefined;
  if (!miniMode) {
    const cameraFrame = button(locale.t('alwaysShowGameCamera'), () => {
      map.setAlwaysShowGameCamera(!map.alwaysShowGameCamera);
      cameraFrame.classList.toggle('active', map.alwaysShowGameCamera);
      cameraFrame.setAttribute('aria-pressed', String(map.alwaysShowGameCamera));
    }, map.alwaysShowGameCamera ? 'active' : '');
    cameraFrame.id = 'always-show-game-camera'; cameraFrame.title = locale.t('alwaysShowGameCameraHelp');
    cameraFrame.setAttribute('aria-pressed', String(map.alwaysShowGameCamera)); toolbar.append(cameraFrame);
    const defaults = button(locale.t('tilesetDefaultView'), () => { map.setDefaultTiles(!map.showDefaultTiles); updateView(); }, map.showDefaultTiles ? 'active' : '');
    defaults.id = 'default-tile-view'; defaults.setAttribute('aria-pressed', String(map.showDefaultTiles));
    toolbar.append(defaults);
    cameraControls = createCameraControls(key => locale.t(key), values => run('cameraSettings', () => {
      const current = map.cameraProfile!;
      return { ppu: current.ppu, referenceWidth: current.referenceWidth, referenceHeight: current.referenceHeight, ...values };
    }), toast);
    cameraControls.update(map.cameraProfile);
    toolbar.append(cameraControls.element, button('−', () => map.zoom({ x: el('map-canvas').clientWidth / 2, y: el('map-canvas').clientHeight / 2 }, -1), 'icon'), text('span', '', 'zoom-readout'), button('+', () => map.zoom({ x: el('map-canvas').clientWidth / 2, y: el('map-canvas').clientHeight / 2 }, 1), 'icon'));
  }
  toolbar.append(text('div', '', 'spacer'));
  if (!miniMode && !map.cameraPreview) toolbar.append(check(locale.t('grid'), map.showGrid, checked => { map.showGrid = checked; map.requestDraw(); })[0]);
  if (miniMode || !map.cameraPreview) toolbar.append(check(locale.t('names'), miniMode ? mini.showNames : map.showNames, checked => { if (miniMode) { mini.showNames = checked; mini.requestDraw(); } else { map.showNames = checked; map.requestDraw(); } })[0]);

  if (miniMode) {
    const width = select(Array.from({ length: 20 }, (_, i) => [String(i + 1), locale.t('outline') + ' ' + (i + 1)] as [string, string]), String(mini.outlineWidth));
    width.id = 'minimap-outline-width'; width.style.width = 'auto'; width.setAttribute('aria-label', locale.t('outline')); width.title = locale.t('outlineHelp');
    width.addEventListener('change', () => { drawing.outlineWidth = mini.outlineWidth = Number(width.value); mini.requestDraw(); });
    const entrance = select(Array.from({ length: 40 }, (_, i) => [String(i + 1), locale.t('entranceLength') + ' ' + (i + 1)] as [string, string]), String(mini.entranceLength));
    entrance.id = 'minimap-entrance-length'; entrance.style.width = 'auto'; entrance.setAttribute('aria-label', locale.t('entranceLength')); entrance.title = locale.t('entranceLengthHelp');
    entrance.addEventListener('change', () => { drawing.entranceLength = mini.entranceLength = Number(entrance.value); mini.requestDraw(); });
    toolbar.append(width, entrance);
  }
  map.requestDraw(); mini.requestDraw(); drawStatus();
}
function panelKey(value: State): string {
  const rooms = value.document.rooms.map(room => [room.id, room.name, room.x, room.y, room.width, room.height,
    room.visible, room.locked, roomColor(room)]);
  const groups = value.document.layerGroups.map(group => [group.id, group.parentId, group.layer, group.name, group.visible, group.locked]);
  const opacities = (value.document.properties || []).filter(p => p.key.startsWith('metroidvaniaStudio.groupOpacity.')).map(p => [p.key, p.value]);
  const selection = value.selection, panelSelection = [selection.roomIds, selection.roomId, selection.tool, selection.layer, selection.shape,
    selection.material, selection.brushSize, selection.filled, selection.objectDefinition, selection.groupId,
    selection.hiddenLayers, selection.lockedLayers];
  return JSON.stringify([value.instanceId, value.catalogRevision, value.document.name, rooms, groups, opacities,
    (value.document.stylegrounds || []).length, panelSelection,
    value.file || '', value.dirty, value.canUndo, value.canRedo, roomSearch, paletteSearch, languageVersion]);
}
function queuePanels(): void {
  if (!state || uiRaf) return;
  uiRaf = requestAnimationFrame(() => { uiRaf = 0; drawPanels(); });
}
function toolAvailable(tool: number, layer: number): boolean { return tileLayer(layer) ? tool !== 1 : layer === 6 ? [0, 2].includes(tool) : [0, 1, 2].includes(tool); }
function drawPanels(force = false): void {
  if (!state) return;
  const key = panelKey(state) + ':' + map.gameCameraTool; if (!force && key === lastPanelKey) { drawStatus(); renderInspector(); return; } lastPanelKey = key;
  const s = state.selection;
  el('project-name').replaceChildren(text('span', state.dirty ? '●' : '', 'dirty-dot'), document.createTextNode(state.document.name)); el('project-name').title = state.file || state.document.name;
  const viewOnly = viewMode !== 'map' || map.cameraPreview;
  el<HTMLButtonElement>('inspector-toggle').disabled = viewOnly;
  el<HTMLButtonElement>('room-merge-action').disabled = !canRestructureRoom('merge');
  el<HTMLButtonElement>('room-split-action').disabled = !canRestructureRoom('split');
  el<HTMLButtonElement>('undo').disabled = (viewMode === 'minimap' || map.cameraPreview) || !state.canUndo; el<HTMLButtonElement>('redo').disabled = (viewMode === 'minimap' || map.cameraPreview) || !state.canRedo;
  const connection = el('connection'); connection.textContent = locale.t(api.online ? 'studioConnected' : 'serverOffline'); connection.classList.toggle('online', api.online);
  el('room-count').textContent = s.roomIds.length > 1 ? `${s.roomIds.length} / ${state.document.rooms.length}` : String(state.document.rooms.length);
  el('room-count').title = locale.t('selectedRooms').replace('{0}', String(s.roomIds.length));
  const rooms = el('room-list'); rooms.replaceChildren();
  const selectedRooms = new Set(s.roomIds);
  for (const room of state.document.rooms.filter(r => r.name.toLocaleLowerCase().includes(roomSearch.toLocaleLowerCase()))) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'room-row';
    b.addEventListener('click', event => {
      const toggle = event.ctrlKey || event.metaKey;
      void run('selectRoom', { id: room.id, toggle }).then(next => {
        map.selectRoomTarget(next.selection.roomIds.length ? next.selection.roomId : null);
        if (!toggle) map.frameRoom();
      }).catch(error => toast(error));
    });
    b.classList.toggle('active', room.id === s.roomId); b.classList.toggle('selected', selectedRooms.has(room.id));
    b.setAttribute('aria-pressed', String(selectedRooms.has(room.id))); b.classList.toggle('hidden', !room.visible);
    const swatch = text('span', '', 'swatch'); swatch.style.background = roomColor(room);
    b.append(swatch, text('span', (room.locked ? '▣ ' : '') + room.name, 'room-label'), text('span', room.width + '×' + room.height, 'room-size'));
    b.title = room.name + ' · ' + room.x + ', ' + room.y; rooms.append(b);
  }
  if (!rooms.childElementCount) rooms.append(text('div', locale.t(state.document.rooms.length ? 'noMatchingRooms' : 'noRooms'), 'empty'));
  const tools = el('tools'); tools.replaceChildren(); const icons = ['▱', '+', '⬚', '▰', '□', '▨', '╱', '○', '⬭'];
  TOOLS.forEach((name, index) => {
    if (!toolAvailable(index, s.layer)) return;
    const b = button('', () => option({ tool: index }), 'tool-button');
    const tiles = tileLayer(s.layer);
    const caption = index === 2 ? locale.t(tiles ? 'tileSelection' : 'objectSelection') : locale.enum('MetroidvaniaStudioTool', name, index);
    const help = index === 2 ? (tiles ? 'selectionHelp' : 'objectSelectionHelp') : index === 1 ? 'placementHelp' : index === 0 ? 'roomHelp' : 'help';
    b.append(text('span', icons[index], 'symbol'), text('span', caption));
    b.classList.toggle('active', !map.gameCameraTool && s.tool === index);
    b.dataset.tool = String(index); b.title = locale.format(help, commandModifier);
    tools.append(b);
  });
  const cameraTool = button('', async () => {
    await map.settled(); map.setGameCameraTool(true); preview.reveal(); drawPanels(true); el('map-canvas').focus();
  }, 'tool-button');
  cameraTool.id = 'game-camera-tool'; cameraTool.append(text('span', '⊡', 'symbol'), text('span', locale.t('gameCameraTool')));
  cameraTool.classList.toggle('active', map.gameCameraTool); cameraTool.setAttribute('aria-pressed', String(map.gameCameraTool));
  cameraTool.title = locale.t('gameCameraHelp'); tools.append(cameraTool);
  const layers = el('layers'); layers.replaceChildren(); LAYERS.forEach((name, index) => { const div = text('div', '', 'layer-row'), b = button(locale.enum('MapLayer', name, index), () => option({ layer: index, groupId: '', ...(!tileLayer(index) && index !== 6 ? { objectDefinition: state!.catalog.objects.find(o => o.layer === index || [4, 5].includes(o.layer) && [4, 5].includes(index))?.id || '' } : {}) }), 'layer-select'); b.classList.toggle('active', index === s.layer); div.append(b); if (index !== 6) { const visible = button('', () => option(() => { const hidden = state!.selection.hiddenLayers; return { hiddenLayers: hidden.includes(index) ? hidden.filter(layer => layer !== index) : [...hidden, index] }; }), 'icon ghost layer-visibility'); const shown = !s.hiddenLayers.includes(index), eye = document.createElement('img'); eye.src = shown ? 'layer-eye-open.svg' : 'layer-eye-closed.svg'; eye.alt = ''; eye.draggable = false; eye.setAttribute('aria-hidden', 'true'); visible.append(eye); visible.title = locale.enum('MapLayer', name, index) + ' · ' + locale.t('visible'); visible.setAttribute('aria-label', visible.title); visible.setAttribute('aria-pressed', String(shown)); const locked = button(s.lockedLayers.includes(index) ? '▣' : '▫', () => option(() => { const locked = state!.selection.lockedLayers; return { lockedLayers: locked.includes(index) ? locked.filter(layer => layer !== index) : [...locked, index] }; }), 'icon ghost'); locked.title = locale.t('locked'); div.append(visible, locked); } layers.append(div); });
  const groupSelect = el<HTMLSelectElement>('group-select'); const group = select([['', locale.t('ungrouped')], ...state.document.layerGroups.filter(g => g.layer === s.layer).map(g => [g.id, (g.locked ? '▣ ' : '') + (!g.visible ? '○ ' : '') + g.name] as [string, string])], s.groupId); groupSelect.replaceChildren(...group.children); groupSelect.value = s.groupId;
  const groupActions = el('group-actions');
  const styleBtn = button(locale.t('stylegrounds') + (state.document.stylegrounds.length ? ` (${state.document.stylegrounds.length})` : ''), () => openStylegroundDialog(state!, locale, run, () => { drawPanels(true); renderInspector(true); }, expectedAt(state!)));
  styleBtn.id = 'stylegrounds-button';
  groupActions.replaceChildren(button('+ ' + locale.t('group'), addGroup), styleBtn);
  const selectedGroup = state.document.layerGroups.find(g => g.id === s.groupId);
  if (selectedGroup) for (const key of ['visible', 'locked'] as const) groupActions.append(button(locale.t(key), () => run('documentProperties', () => ({ layerGroups: state!.document.layerGroups.map(group => group.id === selectedGroup.id ? { ...group, [key]: !group[key] } : group) })), selectedGroup[key] ? 'active' : ''));
  renderGroupTree(state);
  drawPalette(); drawStatus(); renderInspector();
}
function renderGroupTree(snapshot: State): void {
  const tree = el('group-tree');
  tree.replaceChildren();
  const s = snapshot.selection;
  if (s.layer === 6) return;
  const layerGroups = snapshot.document.layerGroups.filter(g => g.layer === s.layer);
  if (!layerGroups.length) return;
  const childrenByParent = new Map<string, typeof layerGroups>();
  for (const g of layerGroups) {
    const parent = layerGroups.some(p => p.id === g.parentId) ? g.parentId : '';
    let bucket = childrenByParent.get(parent);
    if (!bucket) { bucket = []; childrenByParent.set(parent, bucket); }
    bucket.push(g);
  }
  const opacityPrefix = 'metroidvaniaStudio.groupOpacity.';
  const props = propObject(snapshot.document.properties);
  const visit = (parentId: string, depth: number) => {
    for (const g of childrenByParent.get(parentId) || []) {
      const item = text('div', '', 'group-tree-row' + (g.id === s.groupId ? ' active' : ''));
      item.style.paddingLeft = `${Math.min(depth, 5) * 12}px`;
      const pick = button((depth > 0 ? '└ ' : '') + g.name, () => option({ groupId: g.id === s.groupId ? '' : g.id }), 'ghost group-tree-select');
      const vis = button(g.visible ? '●' : '○', () => run('documentProperties', () => ({
        layerGroups: state!.document.layerGroups.map(entry => entry.id === g.id ? { ...entry, visible: !entry.visible } : entry)
      })), 'icon ghost');
      vis.title = locale.t('visible');
      const lock = button(g.locked ? '▣' : '▫', () => run('documentProperties', () => ({
        layerGroups: state!.document.layerGroups.map(entry => entry.id === g.id ? { ...entry, locked: !entry.locked } : entry)
      })), 'icon ghost');
      lock.title = locale.t('locked');
      const del = button('×', () => run('documentProperties', () => {
        const removed = state!.document.layerGroups.find(entry => entry.id === g.id);
        const nextParent = removed?.parentId || '';
        const nextGroups = state!.document.layerGroups
          .filter(entry => entry.id !== g.id)
          .map(entry => entry.parentId === g.id ? { ...entry, parentId: nextParent } : entry);
        const nextProps = state!.document.properties.filter(p => p.key !== opacityPrefix + g.id);
        return { layerGroups: nextGroups, properties: nextProps };
      }), 'icon ghost danger');
      del.title = locale.t('delete');
      item.append(pick, vis, lock, del);
      tree.append(item);
      if (g.id === s.groupId) {
        const currentOpacity = Math.max(0.05, Math.min(1, Number(props[opacityPrefix + g.id] ?? '1') || 1));
        const slider = document.createElement('input');
        slider.type = 'range'; slider.min = '10'; slider.max = '100'; slider.step = '5';
        slider.value = String(Math.round(currentOpacity * 100));
        slider.title = locale.t('groupOpacity');
        const valueLabel = text('small', slider.value + '%');
        slider.oninput = () => { valueLabel.textContent = slider.value + '%'; };
        slider.onchange = () => {
          const opacityValue = (Number(slider.value) / 100).toFixed(2);
          void run('documentProperties', () => ({
            properties: [...state!.document.properties.filter(p => p.key !== opacityPrefix + g.id), { key: opacityPrefix + g.id, value: opacityValue }]
          })).catch(error => toast(error));
        };
        const opacityRow = text('div', '', 'group-opacity-row');
        opacityRow.append(text('small', locale.t('groupOpacity')), slider, valueLabel);
        tree.append(opacityRow);
      }
      visit(g.id, depth + 1);
    }
  };
  visit('', 0);
}
function drawPalette(): void {
  if (!state) return;
  const catalogToken = `${state.instanceId}:${state.catalogRevision}`;
  if (thumbnailCatalogToken !== catalogToken) {
    thumbnailCatalogToken = catalogToken;
    thumbnails.setCatalog(state.instanceId, state.catalogRevision, [
      ...state.catalog.materials.flatMap(material => material.sprites.map(sprite => sprite.asset)),
      ...state.catalog.objects.flatMap(definition => definition.sprite ? [definition.sprite.asset] : [])]);
  }
  const s = state.selection, options = el('brush-options'), palette = el('palette'); options.replaceChildren(); palette.replaceChildren();
  el<HTMLButtonElement>('add-palette').hidden = !tileLayer(s.layer);
  if (tileLayer(s.layer)) {
    const shapes = text('div', '', 'shape-row'); ['■', '◣', '◢', '◤', '◥'].forEach((symbol, i) => { const b = button(symbol, () => option({ shape: i })); b.disabled = i !== 0 && isTraversalMaterial(s.material); b.classList.toggle('active', s.shape === i); b.title = locale.enum('TileShape', SHAPES[i], i); shapes.append(b); }); options.append(shapes);
    const [brushLabel, brush] = labelInput(locale.t('brush'), map.brushSize, 'number'); brush.min = '1'; brush.max = String(MAX_BRUSH_SIZE); brush.step = '1'; brush.title = locale.t('brushWheelHelp'); brush.addEventListener('change', () => { void option({ brushSize: Number(brush.value) }).catch(() => undefined); }); options.append(row(brushLabel, check(locale.t('filled'), s.filled, filled => { void option({ filled }).catch(() => undefined); })[0]));
    const addGroup = button('+ ' + locale.t('group'), addPaletteGroup); addGroup.id = 'add-palette-group'; addGroup.title = locale.t('paletteGroupAdd');
    options.append(addGroup);
    renderPaletteGroups(palette, state, locale, paletteSearch, run, {
      name: materialName,
      thumbnail: material => {
        const shape = isTraversalMaterial(material.id) ? 0 : s.shape;
        return thumbnail(material.sprites.find(p => p.shape === shape && (shape !== 0 || p.mask === 0)), colorCss(material.color));
      },
      select: material => { void option({ material: material.id, shape: isTraversalMaterial(material.id) ? 0 : s.shape, tool: s.tool === 0 || s.tool === 2 ? 3 : s.tool }); },
      settings: material => openPaletteDialog(material, materialName(material), locale, run, state!.paletteGroups),
      groupSettings: editPaletteGroup, report: toast
    });
  } else {
    if (s.layer !== 6) {
      const addEntity = button('+ ' + locale.t('entityAdd'), () => openObjectDefinitionDialog(null, s.layer, locale, run, () => { drawPanels(true); renderInspector(true); }));
      addEntity.id = 'add-object-def';
      addEntity.title = locale.t('entityAddTitle');
      options.append(addEntity);
    }
    for (const def of [...state.catalog.objects].sort((a, b) => { const order = ['Spawn', 'Portal', 'InvisibleWall', 'Path', 'Respawn']; return (order.includes(a.id) ? order.indexOf(a.id) : 99) - (order.includes(b.id) ? order.indexOf(b.id) : 99); }).filter(d => !(d.name === d.id && ['Marker', 'Object'].includes(d.id)) && (d.layer === s.layer || [4, 5].includes(s.layer) && [4, 5].includes(d.layer)) && definitionName(d).toLowerCase().includes(paletteSearch.trim().toLowerCase()))) {
      const wrap = text('div', '', 'palette-entry');
      const b = button('', () => option({ objectDefinition: def.id, tool: 1 }), 'palette-item');
      b.classList.toggle('active', definitionKey(def.id) === definitionKey(s.objectDefinition));
      b.append(thumbnail(def.sprite, colorCss(def.color)), text('span', definitionName(def)));
      const gear = button('…', () => openObjectDefinitionDialog(def, def.layer, locale, run, () => { drawPanels(true); renderInspector(true); }), 'icon ghost palette-settings');
      gear.title = locale.t('entityEditTitle');
      gear.setAttribute('aria-label', definitionName(def) + ' · ' + locale.t('entityEditTitle'));
      wrap.append(b, gear);
      palette.append(wrap);
    }
  }
  if (!palette.childElementCount) palette.append(text('div', locale.t(paletteSearch.trim() ? 'paletteNoMatches' : 'noMaterials'), 'empty'));
}
function addPaletteDialog(): void {
  if (!state || !tileLayer(state.selection.layer)) return;
  const [nameLabel, name] = labelInput(locale.t('name'), locale.t('paletteDefaultName').replace('{0}', String(state.catalog.materials.length + 1)));
  const groups = state.paletteGroups;
  const group = select(groups.map(g => [g.id, paletteGroupName(g, locale)] as [string, string]), groups.find(g => g.materials.includes(state!.selection.material))?.id || 'default'); group.id = 'palette-new-group';
  const groupLabel = text('label', locale.t('paletteGroup')); groupLabel.append(group);
  name.id = 'palette-name'; name.maxLength = 80;
  const [colorLabel, color] = labelInput(locale.t('paletteColor'), '#9655CF');
  color.id = 'palette-color-hex'; color.maxLength = 7; colorLabel.htmlFor = color.id; color.remove();
  const picker = document.createElement('input'); picker.type = 'color'; picker.id = 'palette-color-picker';
  picker.value = color.value; picker.setAttribute('aria-label', locale.t('paletteColor'));
  color.addEventListener('input', () => { if (/^#[0-9a-f]{6}$/i.test(color.value.trim())) picker.value = color.value.trim(); });
  const pick = () => { color.value = picker.value.toUpperCase(); };
  picker.addEventListener('input', pick); picker.addEventListener('change', pick);
  const fields = text('div', '', 'room-color-field'), inputs = text('div', '', 'room-color-inputs');
  inputs.append(color, picker); fields.append(colorLabel, inputs);
  showModal(locale.t('paletteAdd'), body => body.append(nameLabel, groupLabel, fields, text('p', locale.t('paletteAddHelp'), 'hint')), async () => {
    const value = name.value.trim(), hex = color.value.trim();
    if (!value || value.length > 80 || /[\u0000-\u001f\u007f]/.test(value)) throw new Error(locale.t('paletteInvalidName'));
    if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(locale.t('paletteInvalidColor'));
    if (state!.catalog.materials.some(m => m.name.toLocaleLowerCase() === value.toLocaleLowerCase())) throw new Error(locale.t('paletteDuplicateName'));
    await run('paletteAdd', { name: value, color: hex, groupId: group.value }); expandPaletteGroup(group.value);
    paletteSearch = ''; el<HTMLInputElement>('palette-search').value = ''; drawPanels(true);
  }, 'paletteAdd');
  name.focus(); name.select();
}

function addPaletteGroup(): void {
  if (!state || !tileLayer(state.selection.layer)) return;
  const [field, name] = labelInput(locale.t('name'), ''); name.id = 'palette-group-name'; name.maxLength = 80;
  const dialog = showModal(locale.t('paletteGroupAdd'), body => body.append(field), async () => {
    await run('paletteGroupAdd', { name: name.value }); paletteSearch = ''; el<HTMLInputElement>('palette-search').value = ''; drawPanels(true);
  }, 'paletteGroupAdd'); dialog.id = 'palette-group-dialog'; name.focus();
}
function editPaletteGroup(group: EditorPaletteGroup): void {
  const groups = state!.paletteGroups, displayName = paletteGroupName(group, locale);
  const [field, name] = labelInput(locale.t('name'), displayName);
  name.id = 'palette-group-name'; name.maxLength = 80; name.disabled = ['default', 'default-themes'].includes(group.id);
  let index = groups.findIndex(g => g.id === group.id);
  const position = text('span', ''), up = button('↑', () => { index--; update(); }), down = button('↓', () => { index++; update(); });
  up.id = 'palette-group-up'; down.id = 'palette-group-down'; up.title = locale.t('paletteMoveUp'); down.title = locale.t('paletteMoveDown');
  function update(): void { up.disabled = index === 0; down.disabled = index === groups.length - 1; position.textContent = locale.t('palettePosition').replace('{0}', String(index + 1)).replace('{1}', String(groups.length)); }
  update();
  const dialog = showModal(locale.t('paletteGroupSettings'), body => body.append(field, row(position, up, down)), async () => {
    const others = groups.filter(g => g.id !== group.id);
    const storedName = name.value === displayName ? group.name : name.value;
    await run('paletteGroupMove', { id: group.id, beforeId: others[index]?.id ?? null, name: storedName, expectedGroups: groups });
  }); dialog.id = 'palette-group-dialog';
}

const thumbnails = new AssetImages();
let thumbnailCatalogToken = '';
function thumbnail(sprite: SpriteRect | null | undefined, color: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 32; const ctx = canvas.getContext('2d')!; ctx.imageSmoothingEnabled = false; ctx.fillStyle = color; ctx.fillRect(4, 4, 24, 24);
  if (sprite) {
    const draw = () => {
      const image = thumbnails.get(sprite.asset, draw); if (!image?.naturalWidth) return;
      ctx.clearRect(0, 0, 32, 32);
      const factor = Math.min(28 / sprite.width, 28 / sprite.height), w = sprite.width * factor, h = sprite.height * factor;
      ctx.drawImage(image, sprite.x, image.naturalHeight - sprite.y - sprite.height, sprite.width, sprite.height, (32 - w) / 2, (32 - h) / 2, w, h);
    }; draw();
  }
  return canvas;
}
function selectedObjects(room: Room | undefined, ids: string[]): MapObject[] {
  if (!room) return [];
  if (inspectorObjectSource !== room.objects) {
    inspectorObjectSource = room.objects; inspectorObjectVersion++;
    inspectorObjectIndex = new Map(room.objects.map(object => [object.id, object]));
  }
  const selected: MapObject[] = [];
  for (const id of ids) { const object = inspectorObjectIndex.get(id); if (object) selected.push(object); }
  return selected;
}
function updateInspectorSelection(ids: string[]): boolean {
  if (ids.length === inspectorSelectionIds.length && ids.every((id, index) => id === inspectorSelectionIds[index])) return false;
  inspectorSelectionIds = ids.slice(); inspectorSelectionVersion++; return true;
}
async function editSelection(action: string, values: object = {}, inspector = false): Promise<void> {
  await map.settled(); if (!state) return;
  const room = activeRoom(state), selection = state.selection;
  const roomTarget = selection.roomIds.length > 1 || selection.tool === 0 || !!map.roomDeleteTarget
    || inspector && !selection.area && !selection.objects.length;
  const scope = action === 'paste' ? clipboardScope : roomTarget ? 'room' : 'content';
  if (action === 'copy' || action === 'cut') clipboardScope = scope;
  const actions: Record<string, string> = { copy: 'roomCopy', cut: 'roomCut', paste: 'roomPaste', flip: 'roomFlip', rotate: 'roomRotate', delete: 'roomDeleteSelected' };
  const point = scope === 'room' ? map.hover : { x: map.hover.x - (room?.x || 0), y: map.hover.y - (room?.y || 0) };
  const next = await run(scope === 'room' ? actions[action] : action,
    { ...values, ...(action === 'paste' ? { x: Math.floor(point.x), y: Math.floor(point.y) } : {}) }, expectedAt(state));
  if (scope === 'room') map.selectRoomTarget(action === 'delete' || action === 'cut' ? null : next.selection.roomId);
  renderInspector(true);
}
function canRestructureRoom(action: 'merge' | 'split'): boolean {
  if (!state || viewMode !== 'map' || map.cameraPreview) return false;
  const selection = state.selection, room = activeRoom(state);
  if (action === 'merge') return selection.roomIds.length >= 2
    && !state.document.rooms.some(candidate => selection.roomIds.includes(candidate.id) && candidate.locked);
  const area = selection.area;
  return !!room && !room.locked && selection.tool === 2 && !!area && area.width > 0 && area.height > 0
    && (area.width !== room.width || area.height !== room.height);
}
function roomRestructureButton(action: 'merge' | 'split', id: string): HTMLButtonElement {
  const control = button(locale.t(action === 'merge' ? 'roomMerge' : 'roomSplit'), () => restructureRoom(action));
  control.id = id; control.disabled = !canRestructureRoom(action);
  control.title = locale.t(action === 'merge' ? 'roomMergeHint' : 'roomSplitHint');
  return control;
}
async function restructureRoom(action: 'merge' | 'split'): Promise<void> {
  await settleFileSnapshot();
  if (!state || !canRestructureRoom(action)) return;
  const snapshot = state, room = activeRoom(snapshot)!, expectation = expectedAt(snapshot);
  const key = action === 'merge' ? 'roomMerge' : 'roomSplit';
  const dialog = showModal(locale.t(key), body => {
    body.append(text('p', locale.t(key + 'Hint')));
    if (action === 'merge') {
      body.append(text('p', snapshot.document.rooms.filter(candidate => snapshot.selection.roomIds.includes(candidate.id)).map(candidate => candidate.name).join(' + ')));
      body.append(text('p', locale.format('roomMergePrimary', room.name)));
    } else {
      const area = snapshot.selection.area!;
      body.append(text('p', `${room.name} · ${area.width} × ${area.height}`));
      body.append(text('p', locale.t('roomSplitContents')));
    }
  }, async () => {
    const next = await run(action === 'merge' ? 'roomMerge' : 'roomSplit', {}, expectation);
    map.selectRoomTarget(next.selection.roomId); map.frameRoom(true); mini.fit(); renderInspector(true);
  }, key);
  dialog.id = 'room-restructure-dialog';
}
function renderInspector(force = false): void {
  if (!state) return; const inspector = el('inspector');
  if (updateInspectorSelection(state.selection.objects)) force = true;
  const selectionKey = `${state.instanceId}:${state.selection.roomId}:${inspectorSelectionVersion}`;
  if (selectionKey !== inspectorSelectionKey) { inspectorSelectionKey = selectionKey; force = true; }
  if (!force && inspector.contains(document.activeElement)) return;
  const room = activeRoom(state), selected = selectedObjects(room, state.selection.objects);
  const contentKey = selected.length ? ['objects', inspectorObjectVersion] : room
    ? ['room', room.id, room.name, room.x, room.y, room.width, room.height, room.visible, room.locked, room.properties] : null;
  const selection = state.selection, inspectorSelection = [selection.roomId, selection.roomIds, selection.tool, selection.layer, selection.shape,
    selection.material, selection.brushSize, selection.filled, selection.objectDefinition, selection.groupId,
    selection.hiddenLayers, selection.lockedLayers, selection.area, selection.nodes, inspectorSelectionVersion];
  const tileSlopes = roomTileSettings.slopes ?? mapUsesGeneratedSlopes(state);
  const key = JSON.stringify([state.instanceId, state.catalogRevision, inspectorSelection, contentKey, state.document.stylegrounds, state.camera.referenceWidth, state.camera.referenceHeight, tileSlopes, roomTileSettings.generateBackgrounds, languageVersion]); if (!force && lastInspectorKey === key) return; lastInspectorKey = key;
  inspector.replaceChildren(); const heading = text('div', '', 'inspector-heading'); heading.append(text('strong', locale.t('inspector')), button('×', () => { inspectorHidden = true; updateView(); }, 'ghost icon')); inspector.append(heading);
  if (!room) { inspector.append(text('div', locale.t('noSelection'), 'empty')); return; }
  const expectation = expectedAt(state); if (selected.length) objectInspector(inspector, selected, expectation); else roomInspector(inspector, expectation);
  // These buttons do not submit inspector field values. Use the click-time revision so
  // an unrelated compact tile edit cannot leave otherwise valid actions stale.
  if (state.selection.area) { const area = state.selection.area; const summary = section(locale.t('selectionSummary')); summary.id = 'selection-summary'; summary.append(text('div', `${area.width} × ${area.height} · ${locale.enum('MapLayer', LAYERS[state.selection.layer], state.selection.layer)}`), text('p', locale.t('selectionHelp').replace('{0}', commandModifier))); inspector.append(summary); }
  const actions = section(locale.t(!state.selection.area && !selected.length ? 'roomActions' : 'selectionActions')); actions.dataset.scope = !state.selection.area && !selected.length ? 'room' : 'content';
  if (actions.dataset.scope === 'room') inspector.append(roomBackgroundSection(state, room));
  if (state.selection.roomIds.length > 1) actions.append(roomRestructureButton('merge', 'room-merge-selection'));
  if (state.selection.area && state.selection.tool === 2) actions.append(roomRestructureButton('split', 'room-split-selection'));
  actions.append(row(button(locale.t('copy'), () => editSelection('copy', {}, true)), button(locale.t('paste'), () => editSelection('paste', {}, true))),
    row(button(locale.t('flipH'), () => editSelection('flip', { horizontal: true }, true)), button(locale.t('flipV'), () => editSelection('flip', { horizontal: false }, true))),
    row(button('↻ ' + locale.t('rotation'), () => editSelection('rotate', { clockwise: true }, true)), button(locale.t('delete'), () => editSelection('delete', {}, true), 'danger')));

  // Clearing is room-wide and the inspector intentionally does not rerender for every
  // tile/object edit. Capture the revision when the user opens the confirmation dialog,
  // rather than retaining the revision from the last inspector render.
  actions.append(button(locale.t('clearLayer'), () => confirmRun(locale.t('confirmClearLayer'), 'clearLayer'), 'danger'), button(locale.t('clearObjects'), () => confirmRun(locale.t('confirmClearObjects'), 'clearObjects'), 'danger')); inspector.append(actions);
  if (actions.dataset.scope === 'room') inspector.append(roomTileRegeneration(state, tileSlopes));
}
function roomBackgroundSection(snapshot: State, room: Room): HTMLElement {
  const panel = section(locale.t('roomBackgroundSection'));
  panel.id = 'room-background-section';
  const targetRooms = snapshot.document.rooms.filter(r =>
    snapshot.selection.roomIds.includes(r.id) || r.id === room.id
  );
  const lockedTarget = targetRooms.some(r => r.locked);
  const detected = targetRooms.map(r => detectRoomBackdropPreset(snapshot.document.stylegrounds || [], r));
  const currentPreset = detected.length && detected.every(v => v === detected[0]) ? detected[0] : null;
  const grid = text('div', '', 'room-bg-grid');
  const cards: HTMLButtonElement[] = [];
  let busy = false;
  const applyPreset = async (presetId: string) => {
    if (!state || busy || lockedTarget) return;
    busy = true;
    for (const c of cards) c.disabled = true;
    try {
      await run('roomSetBackground', { preset: presetId }, expectedAt(state));
      drawPanels(true);
      renderInspector(true);
    } catch (error) {
      toast(error);
    } finally {
      busy = false;
      for (const c of cards) c.disabled = lockedTarget;
    }
  };
  for (const preset of BACKDROP_PRESETS) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'room-bg-card' + (currentPreset === preset.id ? ' active' : '');
    card.id = 'room-bg-' + preset.id;
    card.title = locale.t('roomBackgroundHint');
    card.disabled = lockedTarget;
    const img = document.createElement('img');
    img.src = '/api/asset?path=' + encodeURIComponent(preset.preview);
    img.alt = locale.t(preset.labelKey);
    img.loading = 'lazy';
    card.append(img, text('span', locale.t(preset.labelKey)));
    card.addEventListener('click', () => void applyPreset(preset.id));
    cards.push(card);
    grid.append(card);
  }
  const noneCard = document.createElement('button');
  noneCard.type = 'button';
  noneCard.className = 'room-bg-card room-bg-none' + (currentPreset === '' ? ' active' : '');
  noneCard.id = 'room-bg-none';
  noneCard.disabled = lockedTarget;
  noneCard.append(text('span', locale.t('roomBackgroundNone')));
  noneCard.addEventListener('click', () => void applyPreset(''));
  cards.push(noneCard);
  grid.append(noneCard);
  const customize = button(locale.t('roomBackgroundCustomize'), () => {
    if (!state) return;
    openStylegroundDialog(state, locale, run, () => { drawPanels(true); renderInspector(true); }, expectedAt(state));
  }, 'ghost');
  customize.id = 'room-bg-customize';
  panel.append(grid, customize);
  return panel;
}
function roomTileRegeneration(snapshot: State, tileSlopes: boolean): HTMLElement {
  const panel = section(locale.t('roomRandomizeSection'));
  panel.id = 'room-tile-regeneration';
  const fields = text('div', '', 'tile-regeneration-fields');
  const settings = roomTileSettings;
  function field(key: 'seed' | 'ladders', flag: 'randomSeed' | 'randomLadders', caption: string): HTMLInputElement {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.id = 'room-tile-' + key;
    input.type = 'number';
    input.step = '1';
    input.min = key === 'seed' ? '-2147483648' : '0';
    if (key === 'seed') input.max = '2147483647';
    label.htmlFor = input.id;
    label.textContent = caption;
    const randomCaption = locale.t('roomRandomizeRandom');
    const [randomLabel, random] = check(randomCaption, settings[flag], checked => {
      settings[flag] = checked;
      if (key === 'seed') settings.rolledSeed = undefined;
      sync();
    });
    random.id = input.id + '-random';
    random.setAttribute('aria-label', caption + ' · ' + randomCaption);
    function sync(): void {
      random.checked = settings[flag];
      input.readOnly = random.checked;
      input.value = key === 'seed' && random.checked ? String(settings.displayedSeed) : settings[key];
    }
    input.addEventListener('input', () => { settings[key] = input.value; });
    sync();
    const control = key === 'seed' ? seedControls(input, locale.t('generationRerollSeed'), () => {
      const next = rollSeed(input.valueAsNumber);
      settings.displayedSeed = next;
      settings.rolledSeed = settings.randomSeed ? next : undefined;
      settings.seed = input.value = String(next);
    }) : input;
    fields.append(label, randomLabel, control);
    return input;
  }
  const seed = field('seed', 'randomSeed', locale.t('generationSeed'));
  const ladders = field('ladders', 'randomLadders', locale.t('roomRandomizeLadderCount'));
  const [slopeLabel, slopes] = check(locale.t('generationSlopes'), tileSlopes, checked => { settings.slopes = checked; });
  slopes.id = 'room-tile-slopes';
  const [bgLabel, bgCheck] = check(locale.t('generationBackgrounds'), settings.generateBackgrounds, checked => { settings.generateBackgrounds = checked; });
  bgCheck.id = 'room-tile-backgrounds';
  const { selection } = snapshot;
  const targets = new Set(selection.roomIds);
  const blocked = !targets.size || selection.hiddenLayers.includes(0) || selection.lockedLayers.includes(0)
    || snapshot.document.rooms.some(room => targets.has(room.id) && (room.locked || !room.visible));
  const randomize = button(locale.t('roomRandomizeTiles'), async () => {
    if (randomize.disabled || !state) return;
    const values: { seed: number; ladderCount?: number; tileSlopes: boolean; generateBackgrounds: boolean } = {
      seed: seed.valueAsNumber, tileSlopes: slopes.checked, generateBackgrounds: bgCheck.checked
    };
    if (!settings.randomLadders) {
      const count = ladders.valueAsNumber;
      if (!Number.isInteger(count) || count < 0) { ladders.focus(); throw new Error('@roomRandomizeInvalidLadderCount'); }
      values.ladderCount = Math.min(count, 2147483647);
    }
    if (settings.randomSeed) {
      settings.displayedSeed = values.seed = settings.rolledSeed ?? rollSeed(settings.displayedSeed);
      seed.value = String(values.seed);
    } else if (!Number.isInteger(values.seed) || !seed.validity.valid) {
      seed.focus();
      throw new Error('@generationInvalidSeed');
    }
    randomize.disabled = true;
    try {
      const result = await run('roomRandomizeTiles', values, expectedAt(state));
      if (settings.rolledSeed === values.seed) settings.rolledSeed = undefined;
      if (result.notice === '@roomRandomizeLadderFallback') {
        settings.randomLadders = true;
        settings.ladders = '0';
        renderInspector(true);
      }
    } finally {
      randomize.disabled = blocked;
    }
  });
  randomize.id = 'room-randomize-tiles';
  randomize.disabled = blocked;
  randomize.title = locale.t(blocked && targets.size ? 'roomRandomizeProtected' : 'roomRandomizeHint');
  panel.append(fields, slopeLabel, bgLabel, randomize);
  return panel;
}
async function fitRoomToResolution(id: string): Promise<void> {
  await settleFileSnapshot();
  if (!state || activeRoom(state)?.id !== id || activeRoom(state)?.locked) return;
  const plan = await api.previewRoomResolutionFit(id);
  const apply = async () => {
    await run('roomFitResolution', { id: plan.roomId, allowCrop: plan.tiles + plan.objects > 0 }, { instanceId: plan.instanceId, revision: plan.revision });
    renderInspector(true);
  };
  if (!plan.tiles && !plan.objects) { await apply(); return; }
  const dialog = showModal(locale.t('roomFitResolution'), body => {
    body.append(text('p', locale.t('roomFitResolutionWarning').replace('{0}', String(plan.tiles)).replace('{1}', String(plan.objects))));
    body.append(text('p', locale.t('roomFitResolutionSize').replace('{0}', String(plan.width)).replace('{1}', String(plan.height))));
  }, apply, 'continue');
  dialog.id = 'room-fit-resolution-warning';
}
function roomInspector(inspector: HTMLElement, expectation: CommandExpectation): void {
  const room = activeRoom(state)!; const content = section(locale.t('rooms')); const [nameLabel, name] = labelInput(locale.t('name'), room.name); content.append(nameLabel);
  const fields = text('div', '', 'fields'), inputs = new Map<string, HTMLInputElement>(); for (const key of ['x', 'y', 'width', 'height'] as const) { const [label, input] = labelInput(key === 'x' || key === 'y' ? key.toUpperCase() : locale.t(key), room[key], 'number'); input.step = '1'; inputs.set(key, input); fields.append(label); } content.append(fields);
  const fit = button(locale.t('roomFitResolution'), () => fitRoomToResolution(room.id));
  fit.id = 'room-fit-resolution'; fit.disabled = room.locked;
  fit.title = locale.t('roomFitResolutionSize').replace('{0}', String(Math.ceil(state!.camera.referenceWidth / 16))).replace('{1}', String(Math.ceil(state!.camera.referenceHeight / 16)));
  content.append(fit);
  const [visibleLabel, visible] = check(locale.t('visible'), room.visible), [lockedLabel, locked] = check(locale.t('locked'), room.locked); content.append(row(visibleLabel, lockedLabel));
  content.append(check(locale.t('crop'), map.crop, value => map.crop = value)[0]);
  const [colorLabel, color] = labelInput(locale.t('theme'), roomColor(room));
  color.id = 'room-color-hex'; color.placeholder = '#C72B36'; color.setAttribute('aria-label', locale.t('theme') + ' HEX');
  colorLabel.htmlFor = color.id; color.remove();
  const picker = document.createElement('input'); picker.type = 'color'; picker.id = 'room-color-picker';
  picker.value = color.value.slice(0, 7); picker.title = locale.t('theme'); picker.setAttribute('aria-label', locale.t('theme'));
  color.addEventListener('input', () => {
    const hex = color.value.trim(); if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) picker.value = hex.slice(0, 7);
  });
  const pickColor = () => {
    // The native RGB picker must preserve any alpha already entered in the HEX field.
    const hex = color.value.trim(), alpha = /^#[0-9a-f]{8}$/i.test(hex) ? hex.slice(7) : '';
    color.value = picker.value.toUpperCase() + alpha;
  };
  picker.addEventListener('input', pickColor); picker.addEventListener('change', pickColor);
  const presets = regionPresetField(picker);
  color.addEventListener('input', () => picker.dispatchEvent(new Event('sync-preset')));
  const colorField = text('div', '', 'room-color-field'), colorInputs = text('div', '', 'room-color-inputs');
  colorInputs.append(color, picker); colorField.append(colorLabel, colorInputs, presets); content.append(colorField);
  const area = document.createElement('textarea'); area.value = JSON.stringify(propObject(room.properties), null, 2); const details = document.createElement('details'); details.append(text('summary', locale.t('properties')), area); content.append(details);
  content.append(button(locale.t('apply'), async () => {
    const values = numberValues(inputs), { x, y, width, height } = values;
    const props = Object.entries(parseJsonObject(area.value, locale.t('invalidJson'))).map(([key, value]) => ({ key, value: String(value) }));
    const colorValue = color.value.trim();
    if (colorValue !== roomColor(room)) {
      const key = room.properties.some(p => p.key === minimapRegionColorProperty) ? minimapRegionColorProperty : minimapColorProperty;
      const found = props.find(p => p.key === key); if (found) found.value = colorValue; else props.push({ key, value: colorValue });
    }
    await run('roomProperties', { id: room.id, x, y, width, height, crop: map.crop, name: name.value, visible: visible.checked, locked: locked.checked, properties: props }, expectation); renderInspector(true);
  }, 'accent'));
  content.append(button(locale.t('deleteRoom'), () => confirmRun(locale.format('confirmDeleteRoom', room.name), 'roomDelete', { id: room.id }, expectation), 'danger')); inspector.append(content);
}
function objectInspector(inspector: HTMLElement, selected: MapObject[], expectation: CommandExpectation): void {
  const object = selected[0], def = state!.catalog.objects.find(d => definitionKey(d.id) === definitionKey(object.definition)), content = section(locale.t('objectProperties')); content.append(text('div', selected.length > 1 ? locale.t('selected').replace('{0}', String(selected.length)) : (def ? definitionName(def) : object.definition), 'object-chip'));
  const originalObjects = JSON.stringify(selected);
  const currentExpectation = (): CommandExpectation => {
    // Unrelated selections may advance the revision while the form stays unchanged.
    // A changed object or workspace must still reject this form's stale edits.
    const current = state && selectedObjects(activeRoom(state), state.selection.objects);
    return state && state.instanceId === expectation.instanceId && JSON.stringify(current) === originalObjects ? expectedAt(state) : expectation;
  };
  if (selected.length === 1) {
    const fields = text('div', '', 'fields'), inputs = new Map<string, HTMLInputElement>(); for (const key of ['x', 'y', 'width', 'height', 'rotation', 'scaleX', 'scaleY'] as const) { const caption = key === 'x' || key === 'y' ? key.toUpperCase() : key.startsWith('scale') ? locale.t('scale') + ' ' + key.slice(-1) : locale.t(key); const [label, input] = labelInput(caption, object[key] ?? 1, 'number'); input.step = key === 'rotation' ? '1' : '.0625'; fields.append(label); inputs.set(key, input); } content.append(fields, button(locale.t('applyTransform'), () => run('objectTransform', numberValues(inputs), currentExpectation())));
  }
  const fieldInputs = new Map<string, HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>();
  const keys = new Set([...(def?.properties || []).map(p => p.key), ...object.properties.map(p => p.key), 'desc']);
  const builtin = def && def.name === def.id && locale.t('builtin.object.' + def.id) !== 'builtin.object.' + def.id;
  for (const key of keys) {
    if (['event', 'once'].includes(key) && selected.some(item => definitionKey(item.definition) === 'portal')) continue;
    if (key !== 'desc' && !selected.every(o => definitionKey(o.definition) === definitionKey(object.definition) || o.properties.some(p => p.key === key))) continue;
    const field = def?.properties.find(p => p.key === key), label = document.createElement('label');
    const standardField = ['desc', 'event', 'once'].includes(key);
    const localized = (standardField || builtin) && Object.hasOwn(builtinFieldLabels, key)
      && (field ? field.label === builtinFieldLabels[key] : standardField);
    label.append(text('span', localized ? locale.t('builtin.field.' + key) : field?.label || key));
    const fieldValue = (item: MapObject): string => {
      const stored = propObject(item.properties)[key];
      if (key === 'once' && stored === undefined) return 'false';
      if (key === 'event' && field?.choices?.includes('None') && !stored?.trim()) return 'None';
      return stored ?? field?.defaultValue ?? '';
    };
    const value = fieldValue(object), mixed = selected.some(o => fieldValue(o) !== value);
    let input: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    let fieldExtra: HTMLElement | null = null;
    if (field?.kind === 3) {
      const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.checked = value.trim().toLowerCase() === 'true'; checkbox.indeterminate = mixed;
      checkbox.addEventListener('change', () => checkbox.indeterminate = false); input = checkbox;
    } else if (key === 'desc') { const area = document.createElement('textarea'); area.rows = 2; area.maxLength = 2048; area.value = mixed ? '' : value; if (mixed) area.placeholder = locale.t('mixed'); input = area; }
    else if (field?.choices?.length) {
      const builtinEvent = def?.id === 'Area' && key === 'event' && field.choices.length === TRIGGER_EVENTS.length
        && field.choices.every((choice, index) => choice === TRIGGER_EVENTS[index]);
      const choices = field.choices.map(value => [value, builtinEvent && value === 'None' ? locale.t('builtin.event.None') : value] as [string, string]);
      if (value && !field.choices.includes(value)) choices.unshift([value, locale.format(builtinEvent ? 'legacyEvent' : 'legacyValue', value)]);
      if (mixed) choices.unshift(['', locale.t('mixed')]); input = select(choices, mixed ? '' : value);
    } else if (field?.kind === 7) {
      const defMap = new Map(state!.catalog.objects.map(d => [definitionKey(d.id), d]));
      const candidates: [string, string][] = [['', locale.t('entityRefNone')]];
      const allIds = new Set<string>();
      for (const candidateRoom of state!.document.rooms) {
        for (const candidate of candidateRoom.objects) {
          allIds.add(candidate.id);
          if (selected.length === 1 && candidate.id === object.id && value !== candidate.id) continue;
          const candidateDef = defMap.get(definitionKey(candidate.definition));
          const desc = candidate.properties.find(p => p.key === 'desc')?.value.trim();
          const summary = `[${candidateRoom.name}] ${candidateDef ? definitionName(candidateDef) : candidate.definition} #${candidate.id}${desc ? ' · ' + desc.slice(0, 20) : ''}`;
          candidates.push([candidate.id, summary]);
        }
      }
      if (value && !allIds.has(value)) candidates.unshift([value, locale.format('entityRefMissing', value)]);
      const mixedSentinel = '__mixed__';
      if (mixed) candidates.unshift([mixedSentinel, locale.t('mixed')]);
      const sel = select(candidates, mixed ? mixedSentinel : value);
      if (mixed) {
        const firstOpt = sel.options[0];
        if (firstOpt) firstOpt.disabled = true;
      }
      input = sel;
    } else if (field?.kind === 4) {
      const hex = document.createElement('input'); hex.value = mixed ? '' : value; if (mixed) hex.placeholder = locale.t('mixed');
      const picker = document.createElement('input'); picker.type = 'color';
      picker.value = /^#[0-9a-f]{6}/i.test(value) ? value.slice(0, 7) : '#ffffff';
      hex.addEventListener('input', () => { if (/^#[0-9a-f]{6}/i.test(hex.value.trim())) picker.value = hex.value.trim().slice(0, 7); });
      const syncPicker = () => {
        const cur = hex.value.trim(), alpha = /^#[0-9a-f]{8}$/i.test(cur) ? cur.slice(7) : '';
        hex.value = picker.value.toUpperCase() + alpha;
        hex.dispatchEvent(new Event('input'));
      };
      picker.addEventListener('input', syncPicker); picker.addEventListener('change', syncPicker);
      const wrap = text('div', '', 'room-color-inputs'); wrap.append(hex, picker);
      input = hex; fieldExtra = wrap;
    } else if (field?.kind === 8) {
      const hidden = document.createElement('input'); hidden.value = mixed ? '' : value; hidden.hidden = true;
      const parts = (!mixed && value.trim()) ? value.split(',') : [];
      const px = document.createElement('input'); px.type = 'number'; px.step = '.25'; px.value = parts[0]?.trim() ?? ''; px.placeholder = mixed ? locale.t('mixed') : 'X';
      const py = document.createElement('input'); py.type = 'number'; py.step = '.25'; py.value = parts[1]?.trim() ?? ''; py.placeholder = mixed ? locale.t('mixed') : 'Y';
      const syncPoint = () => {
        const xStr = px.value.trim(), yStr = py.value.trim();
        hidden.value = (!xStr && !yStr) ? '' : `${xStr || '0'},${yStr || '0'}`;
        hidden.dataset.modified = 'true';
      };
      px.addEventListener('input', syncPoint); px.addEventListener('change', syncPoint);
      py.addEventListener('input', syncPoint); py.addEventListener('change', syncPoint);
      const wrap = text('div', '', 'row'); wrap.append(px, py, hidden);
      input = hidden; fieldExtra = wrap;
    } else if (field?.kind === 1 || field?.kind === 2) {
      const num = document.createElement('input'); num.type = 'number'; num.step = field.kind === 1 ? '1' : 'any';
      if (Number.isFinite(field.min) && Math.abs(field.min) < 1e300) num.min = String(field.min);
      if (Number.isFinite(field.max) && Math.abs(field.max) < 1e300) num.max = String(field.max);
      num.value = mixed ? '' : value; if (mixed) num.placeholder = locale.t('mixed'); input = num;
    } else { input = document.createElement('input'); input.value = mixed ? '' : value; if (mixed) input.placeholder = locale.t('mixed'); }
    input.dataset.property = key; input.dataset.modified = 'false';
    input.addEventListener('input', () => input.dataset.modified = 'true'); input.addEventListener('change', () => input.dataset.modified = 'true');
    label.append(fieldExtra || input); content.append(label); fieldInputs.set(key, input);
  }
  content.append(button(locale.t('applyProperties'), async () => {
    const edits = Object.fromEntries([...fieldInputs].filter(([, input]) => input.dataset.modified === 'true').map(([key, input]) =>
      [key, input instanceof HTMLInputElement && input.type === 'checkbox' ? String(input.checked) : input.value]));
    await run('objectProperties', { values: edits }, currentExpectation()); renderInspector(true);
  }, 'accent')); inspector.append(content);
  if (selected.length === 1) {
    const nodes = section(locale.t('nodes')); object.nodes.forEach((node, index) => { const x = document.createElement('input'), y = document.createElement('input'); x.type = y.type = 'number'; x.step = y.step = '.0625'; x.value = String(node.x); y.value = String(node.y); x.setAttribute('aria-label', `${locale.t('nodes')} ${index + 1} X`); y.setAttribute('aria-label', `${locale.t('nodes')} ${index + 1} Y`); const div = text('div', '', 'node-row'); div.append(button(String(index + 1), () => run('nodeSelect', { id: object.id, index, additive: false }, expectation), state!.selection.nodes?.some(n => n.id === object.id && n.index === index) ? 'active' : ''), x, y, button('✓', async () => { const next = { x: numberValue(x), y: numberValue(y) }; const selectedState = await run('nodeSelect', { id: object.id, index, additive: false }, expectation); await run('nodeMove', next, expectedAt(selectedState)); })); nodes.append(div); });
    const room = activeRoom(state)!; nodes.append(button('+ ' + locale.t('addNode'), () => run('nodeAdd', { x: map.hover.x - room.x, y: map.hover.y - room.y }, expectation)), button(locale.t('deleteNode'), () => run('nodeDelete', {}, expectation), 'danger')); inspector.append(nodes);
  }
}
function statusText(id: string, value: string): void { const node = el(id); if (node.textContent !== value) node.textContent = value; }
function drawStatus(point = map.hover): void {
  pendingStatusPoint = { ...point };
  if (!statusRaf) statusRaf = requestAnimationFrame(() => { statusRaf = 0; renderStatus(pendingStatusPoint || map.hover); pendingStatusPoint = null; });
}
function renderStatus(point: Point): void {
  const pending = api.pending > 0, status = el('status-state');
  statusText('status-state', locale.t(pending ? 'working' : state?.dirty ? 'sourceModified' : state ? 'sourceSaved' : 'loading'));
  const sourceHint = locale.t('sourceSaveHint').replace('{0}', commandModifier); if (status.title !== sourceHint) status.title = sourceHint;
  if (status.classList.contains('working') !== pending) status.classList.toggle('working', pending);
  const sync = syncLabels(state, api.online, pending || map.hasPendingWork);
  for (const [id, label] of [['status-export', sync.json]] as const) {
    const node = el(id); statusText(id, locale.t(label.key));
    if (node.dataset.tone !== label.tone) node.dataset.tone = label.tone;
    const title = locale.t(label.key + 'Hint') + (label.error ? '\n' + label.error : '');
    if (node.title !== title) node.title = title;
    if (node.dataset.state !== label.key) node.dataset.state = label.key;
  }
  const connection = el('connection');
  statusText('connection', locale.t(api.online ? 'studioConnected' : 'serverOffline'));
  const online = api.online;
  if (connection.classList.contains('online') !== online) connection.classList.toggle('online', online);
  statusText('status-coordinates', `X ${Math.floor(point.x)}  Y ${Math.floor(point.y)}  ·  16 px`);
  const viewing = state?.document.rooms.find(room => room.visible && map.center.x >= room.x && map.center.x < room.x + room.width && map.center.y >= room.y && map.center.y < room.y + room.height);
  statusText('status-layer', state ? locale.enum('MapLayer', LAYERS[state.selection.layer], state.selection.layer) + ' · ' + (viewing?.name || '—') : '');
  const sizeStatus = map.roomSizes, sizes = el('status-room-sizes');
  const kilobytes = (bytes: number | null | undefined) => bytes == null ? '—' : (bytes / 1024).toFixed(2) + ' KB';
  statusText('status-room-sizes', locale.t('statusSelectedSize').replace('{0}', kilobytes(sizeStatus?.selectedBytes))
    + ' · ' + locale.t('statusTotalSize').replace('{0}', kilobytes(sizeStatus?.totalBytes)));
  const sizesPending = !sizeStatus || sizeStatus.pending;
  const pendingSizeValue = String(sizesPending);
  if (sizes.dataset.pending !== pendingSizeValue) sizes.dataset.pending = pendingSizeValue;
  const sizeHint = locale.t('statusSizeHint') + (sizesPending ? '\n' + locale.t('statusSizePending') : '');
  if (sizes.title !== sizeHint) sizes.title = sizeHint;
  const view = map.viewportSize, scale = map.overview ? map.pixelScale.toFixed(2) : String(map.pixelScale), camera = map.cameraProfile;
  if (viewMode === 'game') statusText('status-camera', camera ? `${camera.referenceWidth}×${camera.referenceHeight} · PPU ${camera.ppu}` : locale.t('gameScreen'));
  else if (viewMode !== 'map') statusText('status-camera', locale.t(viewMode === 'drawing' ? 'minimapDraw' : 'minimap'));
  else if (map.cameraPreview && camera) statusText('status-camera', `${locale.t('camera')} · ${camera.referenceWidth}×${camera.referenceHeight} · ×${scale} · ${locale.t('cameraSize')} ${camera.orthographicSize.toFixed(3)} · PPU ${camera.ppu}`);
  else statusText('status-camera', `${map.overview ? locale.t('overview') : locale.t('editView')} · ×${scale} · ${locale.t('visibleArea')} ${view.x.toFixed(2)}×${view.y.toFixed(2)} · PPU ${camera?.ppu || 16}`);
  const revision = el('status-revision');
  statusText('status-revision', state ? `r${state.revision}` : '');
  if (state) { if (revision.dataset.instanceId !== state.instanceId) revision.dataset.instanceId = state.instanceId; }
  else if (revision.dataset.instanceId !== undefined) delete revision.dataset.instanceId;
  const zoom = el('view-toolbar').querySelector('.zoom-readout'); if (zoom && zoom.textContent !== `×${scale}`) zoom.textContent = `×${scale}`;
}
function stateChanged(): void {
  const previous = state;
  state = api.state; if (!state) return;
  if (previous && (previous.instanceId !== state.instanceId || previous.file !== state.file || previous.browserFileId !== state.browserFileId)) {
    roomTileSettings.slopes = undefined;
    roomTileSettings.generateBackgrounds = false;
    roomTileSettings.rolledSeed = undefined;
  }
  if (previous?.instanceId !== state.instanceId || previous.catalogRevision !== state.catalogRevision) refreshPresetLists();
  updateDrawingControls();
  if (attachedFile && (attachedFile.instanceId !== state.instanceId || attachedFile.id !== state.browserFileId)) attachedFile = undefined;
  if (state.notice && state.notice !== lastNotice) toast(state.notice);
  else if (!state.notice && lastNotice && el('toast').textContent === lastNotice) {
    el('toast').hidden = true; clearTimeout(toastTimer);
  }
  lastNotice = state.notice || ''; map.setState(state); mini.setState(state); drawing.setState(state); play.sync(state); updatePlayControls(); cameraControls?.update(map.cameraProfile); queuePanels(); drawStatus();
  playWorldMap?.minimap.setState(state);
}
api.addEventListener('state', stateChanged); api.addEventListener('busy', () => drawStatus()); api.addEventListener('error', event => toast((event as CustomEvent).detail));
api.addEventListener('connection', () => drawStatus()); api.addEventListener('offline', () => drawStatus());
locale.addEventListener('change', () => { languageVersion++; drawChrome(); }); el('language').addEventListener('change', () => locale.set(el<HTMLSelectElement>('language').value as Language));
el('add-palette').addEventListener('click', addPaletteDialog);
el('add-room').addEventListener('click', () => roomAddDialog()); el('room-search').addEventListener('input', () => { roomSearch = el<HTMLInputElement>('room-search').value; drawPanels(); }); el('palette-search').addEventListener('input', () => { paletteSearch = el<HTMLInputElement>('palette-search').value; drawPalette(); }); el('group-select').addEventListener('change', () => { void option({ groupId: el<HTMLSelectElement>('group-select').value }).catch(() => undefined); });
el('inspector').addEventListener('focusout', () => { window.setTimeout(() => renderInspector(), 0); });
const toolKeys = ['r', 'p', 'v', 'b', 'u', 'g', 'l', 'c', 'e'];
function authoringShortcut(key: string, mod: boolean): boolean {
  return mod && ['z', 'y', 'c', 'x', 'v', 'a'].includes(key) || key === 'delete' || key === 'backspace' || !mod && toolKeys.includes(key);
}
document.addEventListener('keydown', event => {
  if (event.defaultPrevented || document.querySelector('dialog[open]')) return;
  const key = shortcutKey(event), mod = event.ctrlKey || event.metaKey;
  if (!key) return;
  if (key === 'escape' && viewMode === 'map' && !play.active && preview.maximized) { event.preventDefault(); preview.setMaximized(false); el('map-canvas').focus(); return; }
  if (event.altKey && !mod && ['f', 'e', 'h'].includes(key)) { event.preventDefault(); el<HTMLButtonElement>(key === 'f' ? 'file-menu-button' : key === 'e' ? 'edit-menu-button' : 'help-menu-button').click(); return; }
  if (document.querySelector('.menu-popup:not([hidden])')) return;
  const typing = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement || (event.target as HTMLElement)?.isContentEditable;
  if (typing && !(key === 's' && mod)) return;
  if (!mod && !event.altKey && key === 'm' && viewMode === 'game' && play.active) {
    event.preventDefault();
    if (!event.repeat) openPlayWorldMap();
    return;
  }
  if (!mod && !event.altKey && (viewMode === 'game' && (event.target === play.canvas || key === 'escape')
    || play.active && viewMode === 'map' && event.target === el('map-canvas'))) {
    if (key === 'escape') { event.preventDefault(); if (!event.repeat) void stopPlay(); return; }
    if (play.press(event)) { event.preventDefault(); return; }
  }
  if (viewMode === 'drawing') {
    if (key === 'escape') { event.preventDefault(); drawing.cancelInteraction(); return; }
    if (mod && ['z', 'y'].includes(key)) {
      event.preventDefault();
      if (!drawing.interacting) void run(key === 'y' || event.shiftKey ? 'redo' : 'undo').catch(error => toast(error));
      return;
    }
  }
  if (map.gameCameraTool && key === 'escape') { event.preventDefault(); map.setGameCameraTool(false); drawPanels(true); return; }
  if (map.gameCameraTool && authoringShortcut(key, mod) && (mod || !toolKeys.includes(key))) { event.preventDefault(); return; }
  const recognized = authoringShortcut(key, mod) || mod && key === 's' || !mod && key === 'f';
  if (((viewMode !== 'map' || map.cameraPreview) && authoringShortcut(key, mod))
    || (viewMode === 'drawing' && !mod && key === 'f')
    || ((map.interacting || mini.interacting || drawing.interacting) && key !== 'escape' && recognized)) { event.preventDefault(); return; }
  let action: (() => unknown) | undefined;
  if (mod && key === 's') action = () => save(event.shiftKey);
  else if (mod && key === 'z') action = () => run(event.shiftKey ? 'redo' : 'undo');
  else if (mod && key === 'y') action = () => run('redo');
  else if (mod && key === 'a') action = () => { map.selectRoomTarget(null); return run('selectAll'); };
  else if (mod && ['c', 'x', 'v'].includes(key)) action = () => editSelection(({ c: 'copy', x: 'cut', v: 'paste' } as Record<string, string>)[key]);
  else if (key === 'delete' || key === 'backspace') action = async () => {
    if (event.repeat) return;
    await map.settled();
    const id = map.roomDeleteTarget;
    const expectation = state ? expectedAt(state) : undefined;
    if (id || state?.selection.tool === 0) { await run('roomDeleteSelected', {}, expectation); map.selectRoomTarget(null); }
    else await run('delete', {}, expectation);
  };
  else if (key === 'escape') action = () => { if (viewMode === 'map' && map.cameraPreview) { map.gameView(false); updateView(); } else if (viewMode === 'minimap') mini.cancelInteraction(); else { map.selectRoomTarget(null); map.cancel(); void run('cancel').catch(() => undefined); } };
  else if (!mod && key === 'f' && viewMode !== 'game') action = () => viewMode === 'minimap' ? mini.frameRoom() : map.frameRoom();
  else if (!mod && key === 'b') action = () => option({ tool: 3,
    ...(!tileLayer(state?.selection.layer ?? 0) ? { layer: 0, groupId: '' } : {}) });
  else if (!mod && toolKeys.includes(key) && toolAvailable(toolKeys.indexOf(key), state?.selection.layer ?? 0)) action = () => option({ tool: toolKeys.indexOf(key) });
  if (action) { event.preventDefault(); Promise.resolve().then(action).catch(error => toast(error)); }
});
window.addEventListener('keyup', event => play.release(event.key));
window.addEventListener('blur', () => play.releaseKeys());
document.addEventListener('focusin', event => { if (event.target !== play.canvas && event.target !== el('map-canvas')) play.releaseKeys(); });
window.addEventListener('beforeunload', event => {
  if (!standalone && (state?.dirty || fileBusy || api.pending > 0 || map.hasPendingWork)) { event.preventDefault(); event.returnValue = ''; }
});
window.addEventListener('pagehide', event => {
  // A persisted page remains live in the back-forward cache. For a real unload,
  // stop polling and rendering without aborting an edit request already in flight.
  if (event.persisted) return;
  cancelAnimationFrame(uiRaf); cancelAnimationFrame(statusRaf); api.stop(false); play.dispose(); preview.dispose(); map.dispose(); mini.dispose(); drawing.dispose();
});
drawChrome();
void locale.load().then(() => { languageVersion++; drawChrome(); }).catch(error => toast(error));
await initializeWorkspaceFolders().catch(() => undefined);
try { await api.start(); } catch (error) { toast(locale.t('serverOffline')); }
