import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const root = path.resolve(process.env.METROIDVANIA_STUDIO_TEST_PROJECT_ROOT || '.');
const relative = path.relative(path.join(repository, 'metroidvania-studio/.local'), root);
assert.equal(process.env.METROIDVANIA_STUDIO_TEST_ISOLATED, '1');
assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
const base = process.env.METROIDVANIA_STUDIO_BASE_URL;
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(base).hostname));
const state = async () => (await fetch(base + '/api/state', { signal: AbortSignal.timeout(10000) })).json();
async function command(action, values = {}) {
  const current = await state();
  const response = await fetch(base + '/api/command', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...values, clientId: 'room-restructure-test', commandId: crypto.randomUUID(), expectedRevision: current.revision, expectedInstanceId: current.instanceId }),
    signal: AbortSignal.timeout(10000) });
  const result = await response.json(); assert.ok(response.ok, JSON.stringify(result)); return result;
}
const initial = await state(), template = initial.document.rooms[0];
const document = { ...initial.document, name: 'Room editing', properties: [], stylegrounds: [], layerGroups: [],
  rooms: ['A', 'B'].map((id, i) => ({ ...template, id, name: id + ' $& {0}', x: i * 8, y: 0, width: 8, height: 8, visible: true, locked: false, properties: [],
    foreground: [{ x: 1, y: 1, shape: 0, material: 'terrain', groupId: '' }],
    background: [{ x: 5, y: 4, shape: 1, material: 'terrain', groupId: '' }],
    objects: [{ id: String(100 + i), definition: 'Portal', layer: 2, groupId: '', x: 2, y: 2, width: 1, height: 2,
      rotation: 0, scaleX: 1, scaleY: 1, nodes: [], properties: [{ key: 'desc', value: id + ' portal' }] }] })) };
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'ko-KR' });
const errors = []; page.on('pageerror', error => errors.push(error.message));
async function until(predicate) {
  for (let i = 0; i < 100; i++) { const current = await state(); if (predicate(current)) return current; await page.waitForTimeout(50); }
  throw new Error('Room restructuring state did not settle.');
}
async function screen(x, y) {
  return page.evaluate(([x, y]) => {
    const map = window.__roomTestMap, rect = document.querySelector('#map-canvas').getBoundingClientRect();
    return { x: rect.x + rect.width / 2 + (x - map.center.x) * map.scale, y: rect.y + rect.height / 2 - (y - map.center.y) * map.scale };
  }, [x, y]);
}
async function applyDialog() { await page.locator('#room-restructure-dialog .accent').click(); await page.locator('#room-restructure-dialog').waitFor({ state: 'detached' }); }
try {
  await command('import', { document, discard: true }); await command('selectRoom', { id: 'A' }); await command('options', { tool: 3, layer: 0 });
  await page.goto(base); await page.locator('#room-list button').first().waitFor();
  await page.evaluate(async () => {
    const { MapCanvas } = await import('/map-canvas.js'), original = MapCanvas.prototype.requestDraw;
    MapCanvas.prototype.requestDraw = function (...args) { window.__roomTestMap = this; return original.apply(this, args); };
  });
  await page.locator('#room-list button').filter({ hasText: /^A/ }).click();
  await page.waitForFunction(() => !!window.__roomTestMap);
  const before = JSON.stringify((await state()).document);
  const confirm = page.getByRole('dialog', { name: '확인', exact: true });
  const deletePrompt = '‘A $& {0}’ 방과 그 안의 내용을 모두 삭제할까요? 실행 취소할 수 있습니다.';
  for (const [button, message] of [
    ['방 삭제', deletePrompt],
    ['현재 레이어 비우기', '현재 방에서 이 레이어에 속한 모든 그룹의 편집 가능한 내용을 지울까요? 실행 취소할 수 있습니다.'],
    ['방의 오브젝트 모두 지우기', '현재 방의 모든 오브젝트 레이어에서 편집 가능한 오브젝트를 지울까요? 실행 취소할 수 있습니다.']
  ]) {
    await page.locator('#inspector').getByRole('button', { name: button, exact: true }).click();
    assert.equal(await confirm.locator('p').innerText(), message);
    await confirm.getByRole('button', { name: '취소' }).click();
  }
  await page.locator('#tabs').getByRole('button', { name: '미니맵 편집', exact: true }).click();
  await page.locator('#minimap-selected-room').getByRole('button', { name: '방 삭제', exact: true }).click();
  assert.equal(await confirm.locator('p').innerText(), deletePrompt);
  await confirm.getByRole('button', { name: '취소' }).click();
  await page.locator('#tabs').getByRole('button', { name: '맵 편집', exact: true }).click();
  assert.equal(JSON.stringify((await state()).document), before);
  assert.ok(await page.locator('#room-merge-action').isDisabled());
  await page.keyboard.down('Control'); await page.locator('#room-list button').filter({ hasText: /^B/ }).click(); await page.keyboard.up('Control');
  await until(s => s.selection.roomIds.length === 2);
  const regeneration = page.locator('#room-tile-regeneration');
  const randomSeed = regeneration.locator('#room-tile-seed-random');
  const randomLadders = regeneration.locator('#room-tile-ladders-random');
  const seed = regeneration.locator('#room-tile-seed');
  const ladders = regeneration.locator('#room-tile-ladders');
  const reroll = regeneration.getByRole('button', { name: '선택한 방 타일 재생성' });
  assert.ok(await randomSeed.isChecked() && await randomLadders.isChecked());
  assert.ok(await regeneration.evaluate(panel => {
    const boxes = [...panel.querySelector('.tile-regeneration-fields').children].map(control => control.getBoundingClientRect());
    return boxes[0].x === boxes[3].x && boxes[1].x === boxes[4].x && boxes[2].x === boxes[5].x &&
      boxes[0].right <= boxes[1].x && boxes[1].right <= boxes[2].x && boxes[0].bottom <= boxes[3].y;
  }), 'Both control rows are left aligned without overlapping.');
  const firstSeed = await seed.inputValue();
  await reroll.click();
  const rerolled = await until(s => s.document.rooms.every(room => room.foreground.length > 1));
  assert.notEqual(await seed.inputValue(), firstSeed);
  assert.deepEqual(rerolled.document.rooms.map(room => room.objects), document.rooms.map(room => room.objects));
  await page.locator('#map-canvas').focus(); await page.keyboard.press('Control+z');
  await until(s => JSON.stringify(s.document) === before);

  await randomSeed.uncheck(); await randomLadders.uncheck();
  assert.equal(await seed.inputValue(), '0');
  assert.equal(await ladders.inputValue(), '0');
  await seed.fill('-45');
  await reroll.click();
  const manual = await until(s => JSON.stringify(s.document) !== before);
  assert.equal(await seed.inputValue(), '-45');
  assert.ok(manual.document.rooms.every(room => room.foreground.every(cell => cell.material !== 'traversal-ladder')));
  await page.locator('#map-canvas').focus(); await page.keyboard.press('Control+z');
  await until(s => JSON.stringify(s.document) === before);

  await ladders.fill('9999'); await reroll.click();
  await page.waitForFunction(() => document.querySelector('#room-tile-ladders-random')?.checked);
  await until(s => JSON.stringify(s.document) !== before);
  await page.locator('#map-canvas').focus(); await page.keyboard.press('Control+z');
  await until(s => JSON.stringify(s.document) === before);
  await page.locator('#room-merge-selection').waitFor();
  await page.locator('#room-merge-selection').click(); await page.locator('#room-restructure-dialog').waitFor();
  const primaryName = (await state()).selection.roomId + ' $& {0}';
  assert.equal(await page.locator('#room-restructure-dialog p').last().innerText(), `합친 방의 이름과 지역색은 활성 방 '${primaryName}' 기준입니다.`);
  await page.locator('#room-restructure-dialog .dialog-footer button').first().click();
  assert.equal(JSON.stringify((await state()).document), before, 'Cancelling merge changes nothing');
  await page.locator('#edit-menu-button').click(); await page.locator('#room-merge-action').click(); await applyDialog();
  const merged = await until(s => s.document.rooms.length === 1);
  assert.equal(merged.document.rooms[0].width, 16); assert.equal(merged.selection.roomIds.length, 1);
  assert.deepEqual(merged.document.rooms[0].objects.map(item => item.id).sort(), ['100', '101']);

  await command('options', { tool: 2, layer: 1 });
  await page.waitForFunction(() => window.__roomTestMap.state?.selection.tool === 2);
  const start = await screen(0.5, 0.5), end = await screen(7.5, 7.5);
  await page.mouse.move(start.x, start.y); await page.mouse.down(); await page.mouse.move(end.x, end.y, { steps: 8 }); await page.mouse.up();
  await until(s => s.selection.area?.width === 8 && s.selection.area?.height === 8);
  await page.locator('#room-split-selection').click(); await applyDialog();
  const split = await until(s => s.document.rooms.length === 2);
  assert.equal(split.selection.area, null); assert.ok(split.selection.roomId !== 'B');
  assert.equal(split.document.rooms.reduce((n, room) => n + room.foreground.length, 0), 2);
  assert.equal(split.document.rooms.reduce((n, room) => n + room.background.length, 0), 2);
  assert.deepEqual(split.document.rooms.flatMap(room => room.objects.map(item => item.id)).sort(), ['100', '101']);
  await page.locator('#map-canvas').focus(); await page.keyboard.press('Control+z'); await until(s => s.document.rooms.length === 1);
  await page.keyboard.press('Control+z'); await until(s => JSON.stringify(s.document) === before);
  await page.keyboard.press('Control+y'); await until(s => s.document.rooms.length === 1);
  await page.keyboard.press('Control+y'); await until(s => JSON.stringify(s.document) === JSON.stringify(split.document));

  await command('selectRoom', { id: split.selection.roomId }); await command('options', { tool: 2, layer: 0 });
  await command('selectArea', { x: 0, y: 0, width: 3, height: 3 });
  await page.locator('#room-split-selection').click(); await page.locator('#room-restructure-dialog .accent').click();
  await page.locator('#room-restructure-dialog .modal-error').filter({ hasText: '분할 경계' }).waitFor();
  assert.equal(JSON.stringify((await state()).document), JSON.stringify(split.document), 'Crossing a portal rejects without losing content');
  await page.locator('#room-restructure-dialog .dialog-footer button').first().click();
  assert.deepEqual(errors, []);
  console.log('PASS browser Ctrl-selection, regeneration settings and fallback, merge/split actions and Undo/Redo');
} finally { await browser.close(); }
