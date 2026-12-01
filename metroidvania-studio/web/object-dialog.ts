import type { Command, Definition, ObjectField } from './types.js';
import { FIELD_KINDS, LAYERS } from './types.js';
import type { Locale } from './locale.js';

const BUILTIN_IDS = new Set(['spawn', 'portal', 'invisiblewall', 'path', 'respawn', 'area', 'marker', 'object']);
const OBJECT_LAYERS = [2, 3, 4, 5];
const PLACEMENT_KINDS = ['Point', 'Rectangle', 'Nodes'];

export function isBuiltInObjectId(id: string): boolean {
  return BUILTIN_IDS.has(id.toLowerCase());
}

export function openObjectDefinitionDialog(
  existing: Definition | null,
  defaultLayer: number,
  locale: Locale,
  command: Command,
  onSaved?: () => void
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

  const editing = !!existing;
  const builtin = editing && isBuiltInObjectId(existing.id);
  const initialLayer = existing ? existing.layer : (OBJECT_LAYERS.includes(defaultLayer) ? defaultLayer : 2);
  let locked = false;

  const dialog = el('dialog', 'object-def-dialog');
  dialog.id = 'object-def-dialog';
  dialog.setAttribute('aria-label', t(editing ? 'entityEditTitle' : 'entityAddTitle'));

  const heading = el('div', 'dialog-title', t(editing ? 'entityEditTitle' : 'entityAddTitle'));
  const close = btn('×', () => { if (!locked) dialog.close(); }, 'icon ghost');
  close.title = t('close');
  close.setAttribute('aria-label', close.title);
  heading.append(close);

  const body = el('div', 'dialog-body');
  const footer = el('div', 'dialog-footer');

  const nameInput = el('input');
  nameInput.id = 'entity-def-name';
  nameInput.maxLength = 80;
  nameInput.value = existing ? existing.name : '';
  nameInput.placeholder = 'Enemy_Knight';

  const idInput = el('input');
  idInput.id = 'entity-def-id';
  idInput.maxLength = 64;
  idInput.value = existing ? existing.id : '';
  idInput.readOnly = editing;
  idInput.placeholder = 'enemy-knight';
  let idTouched = editing;
  idInput.addEventListener('input', () => { idTouched = true; });
  nameInput.addEventListener('input', () => {
    if (!idTouched) {
      idInput.value = nameInput.value.trim().replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64);
    }
  });

  const colorInput = el('input');
  colorInput.id = 'entity-def-color';
  colorInput.type = 'color';
  colorInput.value = existing && /^#[a-f0-9]{6}/i.test(existing.color) ? existing.color.slice(0, 7) : '#5CA8FF';

  const layerSelect = el('select');
  layerSelect.id = 'entity-def-layer';
  layerSelect.disabled = builtin;
  for (const idx of OBJECT_LAYERS) {
    const o = el('option', '', locale.enum('MapLayer', LAYERS[idx], idx));
    o.value = String(idx);
    layerSelect.append(o);
  }
  layerSelect.value = String(initialLayer);

  const placementSelect = el('select');
  placementSelect.id = 'entity-def-placement';
  placementSelect.disabled = builtin;
  PLACEMENT_KINDS.forEach((kind, idx) => {
    const o = el('option', '', t('entityPlacement.' + kind));
    o.value = String(idx);
    placementSelect.append(o);
  });
  placementSelect.value = String(existing ? existing.placement : 0);

  const widthInput = el('input');
  widthInput.id = 'entity-def-width';
  widthInput.type = 'number';
  widthInput.min = '0.25';
  widthInput.step = '0.25';
  widthInput.value = String(existing ? existing.width : 1);

  const heightInput = el('input');
  heightInput.id = 'entity-def-height';
  heightInput.type = 'number';
  heightInput.min = '0.25';
  heightInput.step = '0.25';
  heightInput.value = String(existing ? existing.height : 1);

  const makeCheck = (caption: string, checked: boolean, id: string) => {
    const input = el('input');
    input.type = 'checkbox';
    input.id = id;
    input.checked = checked;
    const wrap = el('label', 'check');
    wrap.append(input, el('span', '', caption));
    return [wrap, input] as const;
  };
  const [resizableWrap, resizableCheck] = makeCheck(t('entityResizable'), existing ? existing.resizable : true, 'entity-def-resizable');
  const [rotatableWrap, rotatableCheck] = makeCheck(t('entityRotatable'), existing ? existing.rotatable : false, 'entity-def-rotatable');
  const [flippableWrap, flippableCheck] = makeCheck(t('entityFlippable'), existing ? existing.flippable : true, 'entity-def-flippable');

  const metaGrid = el('div', 'entity-def-grid');
  metaGrid.append(
    fieldWrap(t('name'), nameInput),
    fieldWrap(t('entityId'), idInput),
    fieldWrap(t('paletteColor'), colorInput),
    fieldWrap(t('layers'), layerSelect),
    fieldWrap(t('entityPlacement'), placementSelect),
    fieldWrap(t('width'), widthInput),
    fieldWrap(t('height'), heightInput)
  );
  const flagRow = el('div', 'row');
  flagRow.append(resizableWrap, rotatableWrap, flippableWrap);

  type EditableField = {
    key: string;
    label: string;
    kind: number;
    defaultValue: string;
    required: boolean;
    min: string;
    max: string;
    choices: string;
  };
  const fields: EditableField[] = (existing?.properties || []).map(p => ({
    key: p.key,
    label: p.label || p.key,
    kind: p.kind,
    defaultValue: p.defaultValue || '',
    required: !!p.required,
    min: Number.isFinite(p.min) && Math.abs(p.min) < 1e300 ? String(p.min) : '',
    max: Number.isFinite(p.max) && Math.abs(p.max) < 1e300 ? String(p.max) : '',
    choices: (p.choices || []).join(', ')
  }));

  const fieldsHeader = el('div', 'row');
  fieldsHeader.append(el('strong', '', t('entityCustomFields')));
  const addFieldBtn = btn('+ ' + t('entityAddField'), () => {
    const used = new Set(fields.map(f => f.key.trim().toLowerCase()));
    let n = fields.length + 1;
    while (used.has('field_' + n)) n++;
    fields.push({ key: 'field_' + n, label: 'Field ' + n, kind: 0, defaultValue: '', required: false, min: '', max: '', choices: '' });
    renderFields();
  });
  addFieldBtn.id = 'entity-def-add-field';
  fieldsHeader.append(addFieldBtn);

  const fieldsList = el('div', 'entity-fields-list');
  fieldsList.id = 'entity-def-fields';

  function renderFields(): void {
    fieldsList.replaceChildren();
    if (!fields.length) {
      fieldsList.append(el('div', 'hint', t('entityNoFields')));
      return;
    }
    fields.forEach((f, idx) => {
      const card = el('div', 'entity-field-card');
      const top = el('div', 'entity-field-row');
      const keyIn = el('input'); keyIn.value = f.key; keyIn.placeholder = 'key'; keyIn.title = t('entityFieldKey');
      keyIn.oninput = () => { f.key = keyIn.value; };
      const lblIn = el('input'); lblIn.value = f.label; lblIn.placeholder = t('entityFieldLabel'); lblIn.title = t('entityFieldLabel');
      lblIn.oninput = () => { f.label = lblIn.value; };
      const kindSel = el('select'); kindSel.title = t('entityFieldType');
      FIELD_KINDS.forEach((kindName, kIdx) => {
        const o = el('option', '', t('fieldKind.' + kindName));
        o.value = String(kIdx);
        kindSel.append(o);
      });
      kindSel.value = String(f.kind);
      kindSel.onchange = () => {
        f.kind = Number(kindSel.value);
        if (f.kind === 1 && !/^-?\d+$/.test(f.defaultValue.trim())) f.defaultValue = '0';
        else if (f.kind === 2 && (f.defaultValue.trim() === '' || !Number.isFinite(Number(f.defaultValue)))) f.defaultValue = '0';
        else if (f.kind === 3 && !['true', 'false'].includes(f.defaultValue.trim().toLowerCase())) f.defaultValue = 'false';
        else if (f.kind === 4 && !/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(f.defaultValue.trim())) f.defaultValue = '#FFFFFF';
        else if (f.kind === 5) {
          if (!f.choices.trim()) f.choices = 'OptionA, OptionB';
          const list = f.choices.split(',').map(s => s.trim()).filter(Boolean);
          if (list.length && !list.includes(f.defaultValue.trim())) f.defaultValue = list[0];
        } else if (f.kind === 8 && f.defaultValue.trim() && !/^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/.test(f.defaultValue.trim())) {
          f.defaultValue = '0,0';
        }
        if (f.kind !== 1 && f.kind !== 2) { f.min = ''; f.max = ''; }
        renderFields();
      };
      const remove = btn('×', () => { fields.splice(idx, 1); renderFields(); }, 'icon ghost danger');
      remove.title = t('delete');
      top.append(keyIn, lblIn, kindSel, remove);

      const extra = el('div', 'entity-field-extra');
      const defIn = el('input'); defIn.value = f.defaultValue; defIn.placeholder = t('entityFieldDefault'); defIn.title = t('entityFieldDefault');
      defIn.oninput = () => { f.defaultValue = defIn.value; };
      const reqCheck = el('input'); reqCheck.type = 'checkbox'; reqCheck.checked = f.required;
      reqCheck.onchange = () => { f.required = reqCheck.checked; };
      const reqWrap = el('label', 'check'); reqWrap.append(reqCheck, el('span', '', t('entityFieldRequired')));
      extra.append(defIn, reqWrap);

      if (f.kind === 1 || f.kind === 2) {
        const minIn = el('input'); minIn.type = 'number'; minIn.step = f.kind === 1 ? '1' : 'any'; minIn.value = f.min; minIn.placeholder = 'Min';
        minIn.oninput = () => { f.min = minIn.value; };
        const maxIn = el('input'); maxIn.type = 'number'; maxIn.step = f.kind === 1 ? '1' : 'any'; maxIn.value = f.max; maxIn.placeholder = 'Max';
        maxIn.oninput = () => { f.max = maxIn.value; };
        extra.append(minIn, maxIn);
      } else if (f.kind === 5) {
        const chIn = el('input'); chIn.value = f.choices; chIn.placeholder = t('entityFieldChoices'); chIn.title = t('entityFieldChoices');
        chIn.oninput = () => { f.choices = chIn.value; };
        extra.append(chIn);
      }
      card.append(top, extra);
      fieldsList.append(card);
    });
  }
  renderFields();

  const errorBox = el('div', 'modal-error');
  errorBox.id = 'entity-def-error';
  errorBox.setAttribute('role', 'status');

  const saveBtn = btn(t(editing ? 'apply' : 'create'), () => void submit(), 'accent');
  saveBtn.id = 'entity-def-save';
  let delBtn: HTMLButtonElement | null = null;
  let confirmDelete = false;

  if (editing && !builtin) {
    delBtn = btn(t('delete'), () => {
      if (locked) return;
      if (!confirmDelete) {
        confirmDelete = true;
        delBtn!.textContent = t('delete') + '?';
        return;
      }
      void removeDefinition();
    }, 'danger');
    delBtn.id = 'entity-def-delete';
    footer.append(delBtn);
  }
  const cancelBtn = btn(t('cancel'), () => { if (!locked) dialog.close(); });
  footer.append(cancelBtn, saveBtn);
  body.append(metaGrid, flagRow, fieldsHeader, fieldsList, errorBox);
  dialog.append(heading, body, footer);
  document.body.append(dialog);
  dialog.showModal();
  dialog.addEventListener('close', () => dialog.remove());
  dialog.addEventListener('cancel', e => { if (locked) e.preventDefault(); });
  nameInput.focus();

  const setLocked = (next: boolean) => {
    locked = next;
    saveBtn.disabled = next;
    cancelBtn.disabled = next;
    if (delBtn) delBtn.disabled = next;
  };

  async function submit(): Promise<void> {
    if (locked) return;
    errorBox.textContent = '';
    const width = Number(widthInput.value);
    const height = Number(heightInput.value);
    if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
      errorBox.textContent = t('invalidNumber');
      return;
    }
    const placement = Number(placementSelect.value);
    const serializedFields: ObjectField[] = [];
    for (const f of fields) {
      let minVal = -1e308, maxVal = 1e308;
      if (f.kind === 1 || f.kind === 2) {
        if (f.min.trim() !== '') {
          minVal = Number(f.min);
          if (!Number.isFinite(minVal)) { errorBox.textContent = t('invalidNumber'); return; }
        }
        if (f.max.trim() !== '') {
          maxVal = Number(f.max);
          if (!Number.isFinite(maxVal)) { errorBox.textContent = t('invalidNumber'); return; }
        }
        if (minVal > maxVal) { errorBox.textContent = t('invalidNumber'); return; }
      }
      serializedFields.push({
        key: f.key.trim(),
        label: f.label.trim() || f.key.trim(),
        kind: f.kind,
        defaultValue: f.defaultValue,
        required: f.required,
        min: minVal,
        max: maxVal,
        choices: f.kind === 5 ? f.choices.split(',').map(s => s.trim()).filter(Boolean) : []
      });
    }
    const definition: Definition = {
      id: idInput.value.trim(),
      name: nameInput.value.trim(),
      color: colorInput.value.toUpperCase(),
      layer: Number(layerSelect.value),
      placement,
      width,
      height,
      minimumWidth: existing ? Math.min(existing.minimumWidth, width) : Math.min(1, width),
      minimumHeight: existing ? Math.min(existing.minimumHeight, height) : Math.min(1, height),
      resizable: resizableCheck.checked,
      rotatable: rotatableCheck.checked,
      flippable: flippableCheck.checked,
      minimumNodes: placement === 2 ? (existing?.minimumNodes ?? 1) : 0,
      maximumNodes: placement === 2 ? (existing?.maximumNodes ?? -1) : 0,
      sprite: existing?.sprite ?? null,
      properties: serializedFields
    };
    setLocked(true);
    try {
      if (editing) {
        await command('objectDefinitionUpdate', { id: existing.id, definition, expectedObject: existing });
      } else {
        await command('objectDefinitionAdd', { definition });
      }
      onSaved?.();
      dialog.close();
    } catch (err) {
      errorBox.textContent = errorText(err);
    } finally {
      setLocked(false);
    }
  }

  async function removeDefinition(): Promise<void> {
    if (locked || !existing) return;
    errorBox.textContent = '';
    setLocked(true);
    try {
      await command('objectDefinitionDelete', { id: existing.id });
      onSaved?.();
      dialog.close();
    } catch (err) {
      confirmDelete = false;
      if (delBtn) delBtn.textContent = t('delete');
      errorBox.textContent = errorText(err);
    } finally {
      setLocked(false);
    }
  }
}
