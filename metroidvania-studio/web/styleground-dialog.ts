import { localJson } from './api.js';
import type { Command, CommandExpectation, MapStyleground, Property, Room, State } from './types.js';
import type { Locale } from './locale.js';

function readProp(style: MapStyleground, key: string, fallback: string): string {
  return style.properties.find(p => p.key === key)?.value ?? fallback;
}

function readBoolProp(style: MapStyleground, key: string, fallback: boolean): boolean {
  const value = readProp(style, key, String(fallback)).trim().toLowerCase();
  if (value === 'true') return true;
  if (value === 'false') return false;
  return fallback;
}

function setProp(props: Property[], key: string, value: string): Property[] {
  const next = props.filter(p => p.key !== key);
  next.push({ key, value });
  return next;
}

function globMatch(pattern: string, value: string): boolean {
  let p = 0, v = 0, star = -1, retry = 0;
  while (v < value.length) {
    if (p < pattern.length && (pattern[p] === '?' || pattern[p] === value[v])) { p++; v++; }
    else if (p < pattern.length && pattern[p] === '*') { star = p++; retry = v; }
    else if (star >= 0) { p = star + 1; v = ++retry; }
    else return false;
  }
  while (p < pattern.length && pattern[p] === '*') p++;
  return p === pattern.length;
}

/** Exact match with C# MapStylegroundEditing.MatchesFilter (case-sensitive room-name globs, ! excludes). */
export function matchesRoomFilter(filter: string, room: Pick<Room, 'id' | 'name'>): boolean {
  const raw = (filter || '').trim();
  if (!raw) return true;
  let hasPositive = false, included = false;
  const roomName = room.name || '';
  for (const part of raw.split(',')) {
    let pattern = part.trim();
    if (!pattern) continue;
    const exclude = pattern.startsWith('!');
    if (exclude) pattern = pattern.slice(1);
    else hasPositive = true;
    const matched = globMatch(pattern, roomName);
    if (exclude && matched) return false;
    if (!exclude && matched) included = true;
  }
  return !hasPositive || included;
}

export interface PresetLayer {
  name: string;
  layer: number;
  texture: string;
  scrollX: number;
  scrollY: number;
  alpha: number;
  loopX: boolean;
  loopY: boolean;
}

export interface BackdropPreset {
  id: string;
  labelKey: string;
  preview: string;
  layers: PresetLayer[];
}

export const BACKDROP_PRESETS: BackdropPreset[] = [
  {
    id: 'grassland',
    labelKey: 'stageThemes.grassland',
    preview: 'Textures/bg/grassland/01-sky.png',
    layers: [
      { name: 'Grassland Sky', layer: 5, texture: 'Textures/bg/grassland/01-sky.png', scrollX: 0.05, scrollY: 0.02, alpha: 1, loopX: true, loopY: false },
      { name: 'Grassland Mountains', layer: 5, texture: 'Textures/bg/grassland/02-mountains.png', scrollX: 0.2, scrollY: 0.1, alpha: 1, loopX: true, loopY: false },
      { name: 'Grassland Hills & Trees', layer: 5, texture: 'Textures/bg/grassland/03-hills-trees.png', scrollX: 0.45, scrollY: 0.25, alpha: 1, loopX: true, loopY: false },
      { name: 'Grassland Mist (FG)', layer: 4, texture: 'Textures/bg/grassland/04-mist-fg.png', scrollX: 1.15, scrollY: 1.05, alpha: 0.85, loopX: true, loopY: false }
    ]
  },
  {
    id: 'ancient-ruins',
    labelKey: 'stageThemes.ancientRuins',
    preview: 'Textures/bg/ancient-ruins/01-sky.png',
    layers: [
      { name: 'Ruins Night Sky', layer: 5, texture: 'Textures/bg/ancient-ruins/01-sky.png', scrollX: 0.05, scrollY: 0.02, alpha: 1, loopX: true, loopY: false },
      { name: 'Ruins Citadel', layer: 5, texture: 'Textures/bg/ancient-ruins/02-citadel.png', scrollX: 0.2, scrollY: 0.1, alpha: 1, loopX: true, loopY: false },
      { name: 'Ruins Pillars', layer: 5, texture: 'Textures/bg/ancient-ruins/03-pillars.png', scrollX: 0.5, scrollY: 0.25, alpha: 1, loopX: true, loopY: false },
      { name: 'Ruins Dust (FG)', layer: 4, texture: 'Textures/bg/ancient-ruins/04-dust-fg.png', scrollX: 1.2, scrollY: 1.05, alpha: 0.8, loopX: true, loopY: true }
    ]
  },
  {
    id: 'ice-cavern',
    labelKey: 'stageThemes.iceCavern',
    preview: 'Textures/bg/ice-cavern/01-backdrop.png',
    layers: [
      { name: 'Ice Aurora', layer: 5, texture: 'Textures/bg/ice-cavern/01-backdrop.png', scrollX: 0.05, scrollY: 0.02, alpha: 1, loopX: true, loopY: false },
      { name: 'Ice Glacier', layer: 5, texture: 'Textures/bg/ice-cavern/02-glacier.png', scrollX: 0.22, scrollY: 0.12, alpha: 1, loopX: true, loopY: false },
      { name: 'Ice Crystals', layer: 5, texture: 'Textures/bg/ice-cavern/03-crystals.png', scrollX: 0.5, scrollY: 0.25, alpha: 1, loopX: true, loopY: false },
      { name: 'Ice Snow (FG)', layer: 4, texture: 'Textures/bg/ice-cavern/04-snow-fg.png', scrollX: 1.2, scrollY: 1.1, alpha: 0.85, loopX: true, loopY: true }
    ]
  },
  {
    id: 'volcanic',
    labelKey: 'stageThemes.volcanic',
    preview: 'Textures/bg/volcanic/01-sky.png',
    layers: [
      { name: 'Volcanic Glow', layer: 5, texture: 'Textures/bg/volcanic/01-sky.png', scrollX: 0.05, scrollY: 0.02, alpha: 1, loopX: true, loopY: false },
      { name: 'Volcanic Caldera', layer: 5, texture: 'Textures/bg/volcanic/02-caldera.png', scrollX: 0.2, scrollY: 0.1, alpha: 1, loopX: true, loopY: false },
      { name: 'Volcanic Basalt', layer: 5, texture: 'Textures/bg/volcanic/03-basalt.png', scrollX: 0.5, scrollY: 0.25, alpha: 1, loopX: true, loopY: false },
      { name: 'Volcanic Embers (FG)', layer: 4, texture: 'Textures/bg/volcanic/04-embers-fg.png', scrollX: 1.25, scrollY: 1.1, alpha: 0.9, loopX: true, loopY: true }
    ]
  },
  {
    id: 'rock',
    labelKey: 'stageThemes.rock',
    preview: 'Textures/bg/rock/01-cavern.png',
    layers: [
      { name: 'Cavern Depth', layer: 5, texture: 'Textures/bg/rock/01-cavern.png', scrollX: 0.05, scrollY: 0.02, alpha: 1, loopX: true, loopY: false },
      { name: 'Cavern Ridges', layer: 5, texture: 'Textures/bg/rock/02-ridges.png', scrollX: 0.25, scrollY: 0.15, alpha: 1, loopX: true, loopY: false },
      { name: 'Cavern Pillars', layer: 5, texture: 'Textures/bg/rock/03-pillars.png', scrollX: 0.55, scrollY: 0.3, alpha: 1, loopX: true, loopY: false }
    ]
  }
];

function stylegroundEffectiveMatch(styles: MapStyleground[], style: MapStyleground, room: Pick<Room, 'id' | 'name'>): boolean {
  const byId = new Map(styles.map(s => [s.id, s]));
  const visited = new Set<string>();
  let current: MapStyleground | undefined = style;
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    if (!readBoolProp(current, 'visible', true)) return false;
    if (!matchesRoomFilter(readProp(current, 'roomFilter', ''), room)) return false;
    const parentId = readProp(current, 'parentId', '');
    current = parentId ? byId.get(parentId) : undefined;
  }
  return true;
}

export function detectRoomBackdropPreset(styles: MapStyleground[], room: Pick<Room, 'id' | 'name'>): string | null {
  const active = (styles || []).filter(s => s.type === 'parallax' && stylegroundEffectiveMatch(styles, s, room));
  if (!active.length) return '';
  for (const preset of BACKDROP_PRESETS) {
    if (active.some(s => s.texture === preset.preview)) return preset.id;
  }
  return null;
}

function makeStyleground(spec: PresetLayer, roomFilter = ''): MapStyleground {
  return {
    id: crypto.randomUUID().replaceAll('-', ''),
    name: spec.name,
    type: 'parallax',
    layer: spec.layer,
    texture: spec.texture,
    color: '#FFFFFF',
    scrollX: spec.scrollX,
    scrollY: spec.scrollY,
    properties: [
      { key: 'parentId', value: '' },
      { key: 'x', value: '0' },
      { key: 'y', value: '0' },
      { key: 'speedX', value: '0' },
      { key: 'speedY', value: '0' },
      { key: 'loopX', value: String(spec.loopX) },
      { key: 'loopY', value: String(spec.loopY) },
      { key: 'flipX', value: 'false' },
      { key: 'flipY', value: 'false' },
      { key: 'alpha', value: String(spec.alpha) },
      { key: 'roomFilter', value: roomFilter },
      { key: 'visible', value: 'true' }
    ]
  };
}

function isReusablePresetLayer(style: MapStyleground, spec: PresetLayer): boolean {
  if (style.type !== 'parallax' || style.layer !== spec.layer || style.texture !== spec.texture) return false;
  if ((style.color || '').toUpperCase() !== '#FFFFFF') return false;
  if (Math.abs(style.scrollX - spec.scrollX) > 0.0001 || Math.abs(style.scrollY - spec.scrollY) > 0.0001) return false;
  if (readProp(style, 'parentId', '')) return false;
  if (!readBoolProp(style, 'visible', true)) return false;
  const tokens = readProp(style, 'roomFilter', '').split(',').map(s => s.trim()).filter(Boolean);
  if (!tokens.length) return true;
  if (tokens.every(t => t.startsWith('!'))) return true;
  return tokens.every(t => !t.startsWith('!') && !t.includes('*') && !t.includes('?'));
}

function detachRoomsFromList(items: MapStyleground[], targetRooms: Pick<Room, 'id' | 'name'>[], allRooms: Pick<Room, 'id' | 'name'>[]): MapStyleground[] {
  const names = new Set(targetRooms.map(r => r.name).filter(Boolean));
  const next: MapStyleground[] = [];
  for (const item of items) {
    if (item.type === 'group') { next.push(item); continue; }
    if (!targetRooms.some(r => stylegroundEffectiveMatch(items, item, r))) { next.push(item); continue; }
    const filter = readProp(item, 'roomFilter', '');
    const tokens = filter.split(',').map(s => s.trim()).filter(Boolean);
    const plainPositive = tokens.length > 0 && tokens.every(t => !t.startsWith('!') && !t.includes('*') && !t.includes('?'));
    if (plainPositive) {
      const remaining = tokens.filter(t => !names.has(t));
      if (remaining.length) {
        item.properties = setProp(item.properties, 'roomFilter', remaining.join(','));
        next.push(item);
      }
    } else {
      let updated = filter;
      for (const room of targetRooms) {
        if (room.name && matchesRoomFilter(updated, room))
          updated = updated ? `${updated},!${room.name}` : `!${room.name}`;
      }
      item.properties = setProp(item.properties, 'roomFilter', updated);
      const anyLeft = allRooms.length === 0 || allRooms.some(r => matchesRoomFilter(updated, r));
      if (anyLeft || readProp(item, 'parentId', '')) next.push(item);
    }
  }
  return next;
}

function collectDescendants(items: MapStyleground[], rootId: string): Set<string> {
  const out = new Set<string>([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const item of items) {
      if (!out.has(item.id) && out.has(readProp(item, 'parentId', ''))) {
        out.add(item.id);
        changed = true;
      }
    }
  }
  return out;
}

export function openStylegroundDialog(
  state: State,
  locale: Locale,
  command: Command,
  onSaved?: () => void,
  expectation?: CommandExpectation
): void {
  const t = (key: string) => locale.t(key);
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  const btn = (label: string, action: () => void, className = '') => {
    const b = el('button', className, label);
    b.type = 'button';
    b.onclick = action;
    return b;
  };
  const fieldWrap = (caption: string, input: HTMLElement) => {
    const wrap = el('label');
    wrap.append(el('span', '', caption), input);
    return wrap;
  };
  const errorText = (err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    return message.startsWith('@') ? t(message.slice(1)) : message;
  };

  const openExpectation: CommandExpectation = expectation ?? { instanceId: state.instanceId, revision: state.revision };
  let items: MapStyleground[] = structuredClone(state.document.stylegrounds || []);
  let selectedId: string | null = items[0]?.id ?? null;
  let backdropAssets: string[] = [];
  let activeTexSelect: HTMLSelectElement | null = null;
  let activeRowPickButton: HTMLButtonElement | null = null;
  let locked = false;
  let disposed = false;

  const selectedRooms = state.document.rooms.filter(r =>
    state.selection.roomIds.includes(r.id) || r.id === state.selection.roomId
  );
  const activeRoom = state.document.rooms.find(r => r.id === state.selection.roomId) ?? selectedRooms[0] ?? null;
  let presetScope: 'selected' | 'all' = selectedRooms.length > 0 && state.document.rooms.length > 1 ? 'selected' : 'all';

  const dialog = el('dialog', 'styleground-dialog');
  dialog.id = 'styleground-dialog';
  dialog.setAttribute('aria-label', t('stylegroundsTitle'));

  const heading = el('div', 'dialog-title', t('stylegroundsTitle'));
  const close = btn('×', () => { if (!locked) dialog.close(); }, 'icon ghost');
  close.title = t('close');
  heading.append(close);

  const body = el('div', 'dialog-body');
  const footer = el('div', 'dialog-footer');

  const presetSection = el('div', 'styleground-presets');
  const presetHeader = el('div', 'styleground-preset-header');
  presetHeader.append(el('span', 'hint', t('stylegroundPresets')));
  const scopeSelect = el('select', 'styleground-scope-select');
  scopeSelect.id = 'styleground-preset-scope';
  if (selectedRooms.length > 0) {
    const optSel = el('option', '', `${t('stylegroundScopeSelected')} (${selectedRooms.length})`);
    optSel.value = 'selected';
    scopeSelect.append(optSel);
  }
  const optAll = el('option', '', t('stylegroundScopeAll'));
  optAll.value = 'all';
  scopeSelect.append(optAll);
  scopeSelect.value = presetScope;
  scopeSelect.onchange = () => { presetScope = scopeSelect.value === 'selected' ? 'selected' : 'all'; };
  const clearAllBtn = btn(t('stylegroundClearAll'), () => {
    items = presetScope === 'selected' && selectedRooms.length
      ? detachRoomsFromList(items, selectedRooms, state.document.rooms)
      : [];
    selectedId = items[0]?.id ?? null;
    render();
  }, 'ghost danger');
  presetHeader.append(scopeSelect, clearAllBtn);

  const presetGrid = el('div', 'styleground-preset-grid');
  for (const preset of BACKDROP_PRESETS) {
    const card = el('button', 'styleground-preset-card');
    card.type = 'button';
    card.id = 'styleground-preset-' + preset.id;
    const thumb = el('img', 'styleground-preset-thumb');
    thumb.src = '/api/asset?path=' + encodeURIComponent(preset.preview);
    thumb.alt = t(preset.labelKey);
    thumb.loading = 'lazy';
    card.append(thumb, el('span', '', t(preset.labelKey)));
    card.onclick = () => {
      if (presetScope === 'selected' && selectedRooms.length > 0) {
        const roomNames = selectedRooms.map(r => r.name).filter(Boolean);
        items = detachRoomsFromList(items, selectedRooms, state.document.rooms);
        let firstId: string | null = null;
        for (const spec of preset.layers) {
          const existing = items.find(s => isReusablePresetLayer(s, spec));
          if (existing) {
            const tokens = readProp(existing, 'roomFilter', '').split(',').map(s => s.trim()).filter(Boolean);
            if (!tokens.length) {
              firstId ??= existing.id;
              continue;
            }
            if (tokens.every(tok => tok.startsWith('!'))) {
              const filtered = tokens.filter(tok => !roomNames.includes(tok.slice(1)));
              existing.properties = setProp(existing.properties, 'roomFilter', filtered.join(','));
              firstId ??= existing.id;
              continue;
            }
            for (const name of roomNames) if (!tokens.includes(name)) tokens.push(name);
            existing.properties = setProp(existing.properties, 'roomFilter', tokens.join(','));
            firstId ??= existing.id;
            continue;
          }
          const created = makeStyleground(spec, roomNames.join(','));
          items = [...items, created];
          firstId ??= created.id;
        }
        selectedId = firstId ?? items[0]?.id ?? null;
      } else {
        const created = preset.layers.map(spec => makeStyleground(spec, ''));
        items = created;
        selectedId = created[0].id;
      }
      render();
    };
    presetGrid.append(card);
  }
  presetSection.append(presetHeader, presetGrid);

  const columns = el('div', 'styleground-columns');
  const listPane = el('section', 'styleground-list-pane');
  const editorPane = el('section', 'styleground-editor-pane');
  columns.append(listPane, editorPane);

  const errorBox = el('div', 'modal-error');
  errorBox.id = 'styleground-error';
  errorBox.setAttribute('role', 'status');

  const cancelBtn = btn(t('cancel'), () => { if (!locked) dialog.close(); });
  const applyBtn = btn(t('apply'), () => void save(), 'accent');
  applyBtn.id = 'styleground-apply';
  footer.append(cancelBtn, applyBtn);
  body.append(presetSection, columns, errorBox);
  dialog.append(heading, body, footer);
  document.body.append(dialog);
  dialog.showModal();
  dialog.addEventListener('close', () => { disposed = true; dialog.remove(); });
  dialog.addEventListener('cancel', e => { if (locked) e.preventDefault(); });

  function populateTextureSelect(selectEl: HTMLSelectElement, currentValue: string): void {
    selectEl.replaceChildren();
    const noneOpt = el('option', '', t('stylegroundTextureNone')); noneOpt.value = '';
    selectEl.append(noneOpt);
    for (const asset of backdropAssets) {
      const opt = el('option', '', asset.replace(/^Textures\/bg\//, ''));
      opt.value = asset;
      selectEl.append(opt);
    }
    if (currentValue && !backdropAssets.includes(currentValue)) {
      const customOpt = el('option', '', currentValue);
      customOpt.value = currentValue;
      selectEl.append(customOpt);
    }
    selectEl.value = currentValue || '';
  }

  void localJson<{ assets: string[] }>('/api/backdrops')
    .then(data => {
      if (disposed) return;
      backdropAssets = Array.isArray(data?.assets) ? data.assets : [];
      if (activeTexSelect) {
        const current = items.find(i => i.id === selectedId);
        populateTextureSelect(activeTexSelect, current?.texture || '');
      }
    })
    .catch(() => undefined);

  function addStyleground(layer: number): void {
    const defaultTex = layer === 4
      ? (backdropAssets.find(a => a.includes('-fg.png')) || '')
      : (backdropAssets[0] || '');
    const filter = presetScope === 'selected' && selectedRooms.length > 0
      ? selectedRooms.map(r => r.name).filter(Boolean).join(',')
      : '';
    const created = makeStyleground({
      name: t(layer === 4 ? 'stylegroundForeground' : 'stylegroundBackground') + ' ' + (items.length + 1),
      layer,
      texture: defaultTex,
      scrollX: layer === 4 ? 1.15 : 0.25,
      scrollY: layer === 4 ? 1.05 : 0.1,
      alpha: 1,
      loopX: true,
      loopY: false
    }, filter);
    items = [...items, created];
    selectedId = created.id;
    render();
  }

  function render(): void {
    activeTexSelect = null;
    activeRowPickButton = null;
    listPane.replaceChildren();
    const toolbar = el('div', 'row');
    const addBg = btn('+ ' + t('stylegroundBackground'), () => addStyleground(5));
    addBg.id = 'styleground-add-bg';
    const addFg = btn('+ ' + t('stylegroundForeground'), () => addStyleground(4));
    addFg.id = 'styleground-add-fg';
    toolbar.append(addBg, addFg);
    listPane.append(toolbar);

    const list = el('div', 'styleground-list');
    if (!items.length) {
      list.append(el('div', 'hint', t('stylegroundsEmpty')));
    } else {
      items.forEach((item, idx) => {
        const row = el('div', 'styleground-row' + (item.id === selectedId ? ' active' : ''));
        const vis = readBoolProp(item, 'visible', true);
        const prefix = (item.layer === 4 ? '[FG] ' : '[BG] ') + (item.type === 'group' ? '▸ ' : '');
        const pick = btn(prefix + item.name, () => { selectedId = item.id; render(); }, 'ghost styleground-select');
        if (item.id === selectedId) activeRowPickButton = pick;
        const toggleVis = btn(vis ? '●' : '○', () => {
          item.properties = setProp(item.properties, 'visible', String(!vis));
          render();
        }, 'icon ghost');
        toggleVis.title = t('visible');
        const up = btn('↑', () => {
          if (idx === 0) return;
          const copy = items.slice();
          [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
          items = copy;
          render();
        }, 'icon ghost');
        up.disabled = idx === 0;
        const down = btn('↓', () => {
          if (idx >= items.length - 1) return;
          const copy = items.slice();
          [copy[idx], copy[idx + 1]] = [copy[idx + 1], copy[idx]];
          items = copy;
          render();
        }, 'icon ghost');
        down.disabled = idx >= items.length - 1;
        const del = btn('×', () => {
          const removed = collectDescendants(items, item.id);
          items = items.filter(candidate => !removed.has(candidate.id));
          if (selectedId && removed.has(selectedId)) selectedId = items[0]?.id ?? null;
          render();
        }, 'icon ghost danger');
        row.append(pick, toggleVis, up, down, del);
        list.append(row);
      });
    }
    listPane.append(list);

    editorPane.replaceChildren();
    const current = items.find(i => i.id === selectedId);
    if (!current) {
      editorPane.append(el('div', 'hint', t('stylegroundsSelectHint')));
      return;
    }

    const isGroup = current.type === 'group';
    const previewImg = el('img', 'styleground-preview');
    previewImg.alt = current.name;
    const syncPreview = () => {
      if (!isGroup && current.texture && current.texture.startsWith('Textures/')) {
        previewImg.hidden = false;
        previewImg.src = '/api/asset?path=' + encodeURIComponent(current.texture);
      } else {
        previewImg.hidden = true;
        previewImg.removeAttribute('src');
      }
    };
    syncPreview();

    const nameIn = el('input'); nameIn.value = current.name; nameIn.maxLength = 80;
    nameIn.oninput = () => {
      current.name = nameIn.value;
      if (activeRowPickButton) {
        const prefix = (current.layer === 4 ? '[FG] ' : '[BG] ') + (isGroup ? '▸ ' : '');
        activeRowPickButton.textContent = prefix + current.name;
      }
    };

    const layerSel = el('select');
    const bgOpt = el('option', '', t('stylegroundBackground')); bgOpt.value = '5';
    const fgOpt = el('option', '', t('stylegroundForeground')); fgOpt.value = '4';
    layerSel.append(bgOpt, fgOpt);
    layerSel.value = String(current.layer);
    layerSel.onchange = () => {
      const nextLayer = Number(layerSel.value);
      const subtree = collectDescendants(items, current.id);
      for (const candidate of items) {
        if (!subtree.has(candidate.id)) continue;
        candidate.layer = nextLayer;
        if (candidate.id === current.id) candidate.properties = setProp(candidate.properties, 'parentId', '');
      }
      render();
    };

    const parseFinite = (raw: string, fallback: number): number => {
      const n = Number(raw);
      return Number.isFinite(n) ? n : fallback;
    };

    const alphaIn = el('input'); alphaIn.type = 'number'; alphaIn.min = '0'; alphaIn.max = '1'; alphaIn.step = '0.05';
    alphaIn.value = readProp(current, 'alpha', '1');
    alphaIn.oninput = () => {
      const clamped = Math.max(0, Math.min(1, parseFinite(alphaIn.value, 1)));
      current.properties = setProp(current.properties, 'alpha', String(clamped));
    };

    const filterRow = el('div', 'styleground-filter-row');
    const filterIn = el('input'); filterIn.value = readProp(current, 'roomFilter', ''); filterIn.placeholder = t('stylegroundRoomFilterHint');
    filterIn.oninput = () => { current.properties = setProp(current.properties, 'roomFilter', filterIn.value.trim()); };
    filterRow.append(filterIn);
    if (activeRoom) {
      const useRoom = btn(t('stylegroundUseCurrentRoom'), () => {
        filterIn.value = activeRoom.name;
        current.properties = setProp(current.properties, 'roomFilter', activeRoom.name);
      }, 'ghost');
      filterRow.append(useRoom);
    }

    const grid = el('div', 'entity-def-grid');
    grid.append(fieldWrap(t('name'), nameIn), fieldWrap(t('layers'), layerSel));

    if (!isGroup) {
      const texSelect = el('select');
      texSelect.id = 'styleground-texture-select';
      populateTextureSelect(texSelect, current.texture || '');
      activeTexSelect = texSelect;

      const texIn = el('input'); texIn.value = current.texture || ''; texIn.placeholder = 'Textures/bg/grassland/01-sky.png';
      texSelect.onchange = () => {
        current.texture = texSelect.value;
        texIn.value = current.texture;
        syncPreview();
      };
      texIn.oninput = () => {
        current.texture = texIn.value.trim();
        texSelect.value = backdropAssets.includes(current.texture) ? current.texture : '';
        syncPreview();
      };

      const colorIn = el('input'); colorIn.type = 'color';
      colorIn.value = /^#[0-9a-f]{6}/i.test(current.color) ? current.color.slice(0, 7) : '#ffffff';
      colorIn.oninput = () => { current.color = colorIn.value.toUpperCase(); };

      const scrollXIn = el('input'); scrollXIn.type = 'number'; scrollXIn.step = '0.05'; scrollXIn.value = String(current.scrollX);
      scrollXIn.oninput = () => { current.scrollX = parseFinite(scrollXIn.value, 0); };
      const scrollYIn = el('input'); scrollYIn.type = 'number'; scrollYIn.step = '0.05'; scrollYIn.value = String(current.scrollY);
      scrollYIn.oninput = () => { current.scrollY = parseFinite(scrollYIn.value, 0); };

      const xIn = el('input'); xIn.type = 'number'; xIn.step = '0.5'; xIn.value = readProp(current, 'x', '0');
      xIn.oninput = () => { current.properties = setProp(current.properties, 'x', String(parseFinite(xIn.value, 0))); };
      const yIn = el('input'); yIn.type = 'number'; yIn.step = '0.5'; yIn.value = readProp(current, 'y', '0');
      yIn.oninput = () => { current.properties = setProp(current.properties, 'y', String(parseFinite(yIn.value, 0))); };

      grid.append(
        fieldWrap(t('stylegroundTexturePick'), texSelect),
        fieldWrap(t('stylegroundTexture'), texIn),
        fieldWrap(t('paletteColor'), colorIn),
        fieldWrap(t('stylegroundScrollX'), scrollXIn),
        fieldWrap(t('stylegroundScrollY'), scrollYIn),
        fieldWrap('X', xIn),
        fieldWrap('Y', yIn)
      );
    }

    grid.append(fieldWrap(t('stylegroundAlpha'), alphaIn), fieldWrap(t('stylegroundRoomFilter'), filterRow));

    if (!isGroup) {
      const makeFlag = (key: string, labelText: string, fallback: boolean) => {
        const box = el('input'); box.type = 'checkbox'; box.checked = readBoolProp(current, key, fallback);
        box.onchange = () => { current.properties = setProp(current.properties, key, String(box.checked)); };
        const wrap = el('label', 'check'); wrap.append(box, el('span', '', labelText));
        return wrap;
      };
      const flags = el('div', 'row');
      flags.append(
        makeFlag('loopX', t('stylegroundLoopX'), true),
        makeFlag('loopY', t('stylegroundLoopY'), true),
        makeFlag('flipX', t('flipH'), false),
        makeFlag('flipY', t('flipV'), false)
      );
      editorPane.append(previewImg, grid, flags);
    } else {
      editorPane.append(grid);
    }
  }

  async function save(): Promise<void> {
    if (locked) return;
    errorBox.textContent = '';
    locked = true;
    applyBtn.disabled = true;
    cancelBtn.disabled = true;
    try {
      await command('documentProperties', { stylegrounds: items }, openExpectation);
      onSaved?.();
      dialog.close();
    } catch (err) {
      errorBox.textContent = errorText(err);
    } finally {
      locked = false;
      applyBtn.disabled = false;
      cancelBtn.disabled = false;
    }
  }

  render();
}
