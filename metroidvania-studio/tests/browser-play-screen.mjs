import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.METROIDVANIA_STUDIO_BASE_URL;
assert.equal(process.env.METROIDVANIA_STUDIO_TEST_ISOLATED, '1');
const workspace = process.env.METROIDVANIA_STUDIO_TEST_PROJECT_ROOT;
assert.ok(workspace);
const projectAtlas = path.join(workspace, 'Textures', 'character', 'animation', 'sample-man.png');
const browser = await chromium.launch({ channel: process.env.METROIDVANIA_STUDIO_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined), headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, locale: 'en-US', deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const state = () => page.evaluate(async () => (await fetch('/api/state')).json());
const hasHead = id => page.waitForFunction(canvasId => {
  const canvas = document.getElementById(canvasId);
  const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  for (let i = 0; i < data.length; i += 4) if (data[i] === 245 && data[i + 1] === 229 && data[i + 2] === 199) return true;
  return false;
}, id);
async function dimensions(width, height, ppu) {
  await page.waitForFunction(([w, h, p]) => {
    const canvas = document.querySelector('#game-screen-canvas');
    return canvas.width === w && canvas.height === h && canvas.dataset.cameraPpu === String(p);
  }, [width, height, ppu]);
}
async function inTopRow(button, viewport, inspectorOverlays = false) {
  const [b, c, row, icon, generate] = await Promise.all([button.boundingBox(), viewport.boundingBox(),
    page.locator('.canvas-overlay-actions').boundingBox(), button.locator('.play-icon').boundingBox(),
    page.locator('#minimap-generate').boundingBox()]);
  assert.ok(b && c && row && icon && generate);
  const centerX = rect => rect.x + rect.width / 2;
  const centerY = rect => rect.y + rect.height / 2;
  assert.ok(Math.abs(centerX(b) - centerX(row)) <= 1);
  if (!inspectorOverlays) assert.ok(Math.abs(centerX(b) - centerX(c)) <= 1);
  assert.ok(Math.abs(centerX(icon) - centerX(b)) <= 1 && Math.abs(centerY(icon) - centerY(b)) <= 1);
  assert.ok(Math.abs(b.y - c.y - 10) <= 1);
  assert.ok(Math.abs(centerY(b) - centerY(generate)) <= 1);
  assert.ok(b.x + b.width < generate.x);
}

let savedAtlas;
let installedOverride = false;
try {
  // A project texture with the same name can be a different size from the bundled animation atlas.
  savedAtlas = await readFile(projectAtlas).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  const override = await readFile(new URL('../../samples/textures/traversal/ladder.png', import.meta.url));
  await mkdir(path.dirname(projectAtlas), { recursive: true });
  installedOverride = true;
  await writeFile(projectAtlas, override);
  const projectImage = await page.request.get(new URL('/api/asset?path=Textures%2Fcharacter%2Fanimation%2Fsample-man.png', base).href);
  assert.ok(projectImage.ok());
  assert.deepEqual(await projectImage.body(), override);
  await page.goto(base);
  const editor = page.locator('#map-canvas'), game = page.locator('#game-screen-canvas');
  const play = page.locator('#play-room'), hud = page.locator('#play-minimap');
  const stop = page.getByRole('button', { name: 'Stop playtest' });
  const room = page.locator('#room-list button').first();
  await room.waitFor();
  await page.locator('#language').selectOption('EN');
  assert.deepEqual(await page.locator('#tabs > button').evaluateAll(items => items.slice(0, 3).map(item => item.textContent)), ['Map editor', 'Edit minimap', 'Game screen']);
  assert.equal(await page.locator('#minimap-tab').count(), 0);
  assert.equal(await page.getByRole('button', { name: /Open separate view/ }).count(), 0);
  await inTopRow(play, editor);
  await page.setViewportSize({ width: 800, height: 940 });
  await inTopRow(play, editor, true);
  await page.setViewportSize({ width: 1440, height: 940 });
  await editor.focus(); await page.keyboard.press('Escape');
  await play.waitFor({ state: 'hidden' });
  assert.equal((await state()).selection.roomIds.length, 0);
  await room.click(); await play.waitFor({ state: 'visible' });
  const original = (await state()).document;
  await play.click(); await game.waitFor({ state: 'visible' });
  assert.equal(await page.locator('#game-tab').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#game-preview').isVisible(), false);
  await dimensions(320, 180, 16); await hasHead('game-screen-canvas');
  await stop.waitFor({ state: 'visible' });
  await hud.waitFor({ state: 'visible' });
  const [screen, mini, control] = await Promise.all([page.locator('#game-screen').boundingBox(), hud.boundingBox(), stop.boundingBox()]);
  assert.ok(Math.abs(screen.x + screen.width - mini.x - mini.width - 10) <= 1);
  assert.ok(Math.abs(mini.y - screen.y - 10) <= 1 && Math.abs(control.y - mini.y) <= 1);
  assert.ok(Math.abs(control.x + control.width / 2 - (screen.x + screen.width / 2)) <= 1);
  await page.waitForFunction(() => {
    const canvas = document.querySelector('#play-minimap');
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    for (let i = 0; i < data.length; i += 4) if (data[i] === 255 && data[i + 1] === 241 && data[i + 2] === 108) return true;
    return false;
  });

  const firstJump = await game.evaluate(c => c.toDataURL());
  await page.keyboard.press('Space'); await page.waitForTimeout(160);
  assert.notEqual(await game.evaluate(c => c.toDataURL()), firstJump);
  await page.waitForTimeout(700);
  await page.locator('#map-tab').click(); await hasHead('map-canvas');
  await hud.waitFor({ state: 'hidden' }); await stop.waitFor({ state: 'visible' });
  assert.equal(await editor.evaluate(c => document.activeElement === c), true);
  const beforeEditorMove = await editor.evaluate(c => c.toDataURL());
  await page.keyboard.down('ArrowRight'); await page.waitForTimeout(240); await page.keyboard.up('ArrowRight');
  assert.notEqual(await editor.evaluate(c => c.toDataURL()), beforeEditorMove);
  await page.locator('#game-tab').click(); await hasHead('game-screen-canvas');
  assert.deepEqual((await state()).document, original, 'Play must not change the map.');

  await page.keyboard.press('Enter'); await hasHead('game-screen-canvas');
  await stop.click(); await editor.waitFor({ state: 'visible' }); await hud.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Play selected room' }).waitFor({ state: 'visible' });

  await page.locator('#camera-ppu').selectOption('32');
  await page.waitForFunction(async () => (await (await fetch('/api/state')).json()).camera.ppu === 32);
  await page.locator('#camera-resolution').selectOption('640x360');
  await page.waitForFunction(async () => (await (await fetch('/api/state')).json()).camera.referenceWidth === 640);
  await page.locator('#minimap-drawing-tab').click();
  await inTopRow(play, page.locator('#minimap-drawing-canvas'));
  await play.click(); await dimensions(640, 360, 32); await hasHead('game-screen-canvas');
  await page.keyboard.press('Escape'); await editor.waitFor({ state: 'visible' });
  for (let i = 0; i < 2; i++) {
    const undone = page.waitForResponse(r => r.url().endsWith('/api/command') && r.request().postDataJSON()?.action === 'undo');
    await page.keyboard.press('Control+z'); assert.ok((await undone).ok());
  }
  assert.deepEqual((await state()).document, original);

  const object = (id, definition, x) => ({
    id, definition, x, y: 1, width: 1, height: definition === 'Portal' ? 3 : 1,
    groupId: '', layer: 2, rotation: 0, scaleX: 1, scaleY: 1, nodes: [], properties: []
  });
  const first = 'playtest-first', second = 'playtest-second';
  const linkedRoom = (id, x, objects) => ({
    id, name: id, x, y: 0, width: 12, height: 8, visible: true, locked: false, properties: [], background: [],
    foreground: Array.from({ length: 12 }, (_, col) => ({ x: col, y: 0, shape: 0, material: 'terrain', groupId: '' })),
    objects
  });
  const portalWorld = { ...original, rooms: [
    linkedRoom(first, 0, [object('1', 'Spawn', 9), object('2', 'Portal', 11)]),
    linkedRoom(second, 12, [object('3', 'Portal', 0), object('4', 'Respawn', 1)]),
    { ...linkedRoom('distant-room', 512, []), properties: [{ key: 'mapMaker.minimapRegionColor', value: '#ff00ff' }] }
  ] };
  async function load(document) {
    const { instanceId, revision } = await state();
    const response = await fetch(base + '/api/command', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'import', discard: true, document, clientId: 'play-screen-test',
        commandId: crypto.randomUUID(), expectedInstanceId: instanceId, expectedRevision: revision }) });
    assert.ok(response.ok, await response.text());
  }
  const shownRoom = id => page.waitForFunction(id => document.querySelector('#game-screen-canvas').dataset.roomId === id
    && document.querySelector('#play-minimap').dataset.roomId === id, id);
  const tallRoom = { ...linkedRoom('playtest-tall', 0, [{ ...object('1', 'Spawn', 15), y: 15 }]),
    width: 32, height: 36, foreground: [
      ...Array.from({ length: 32 }, (_, x) => ({ x, y: 14, shape: 0, material: 'terrain', groupId: '' })),
      ...Array.from({ length: 18 }, (_, i) => ({ x: 17, y: 15 + i, shape: 0, material: 'traversal-ladder', groupId: '' }))
    ] };
  try {
    await load(portalWorld); await page.reload();
    await room.click(); await play.click(); await shownRoom(first);
    await game.evaluate(canvas => {
      const ctx = canvas.getContext('2d');
      const grayAt = (x, y) => ctx.getImageData(x, y, 1, 1).data[0];
      if (grayAt(63, 80) !== 25 || grayAt(64, 80) !== 36 || grayAt(255, 80) !== 36 || grayAt(256, 80) !== 25
        || grayAt(160, 25) !== 25 || grayAt(160, 26) !== 36 || grayAt(160, 154) !== 25)
        throw new Error('The 12×8 room should sit in the center of the 320×180 game frame.');
    });
    const showsDistantRoom = selector => {
      const canvas = document.querySelector(selector);
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      for (let i = 0; i < data.length; i += 4) if (data[i] === 153 && data[i + 1] === 0 && data[i + 2] === 153) return true;
      return false;
    };
    await page.keyboard.press('m');
    const overview = page.getByRole('dialog', { name: 'Full minimap' });
    await overview.waitFor({ state: 'visible' });
    await page.waitForFunction(showsDistantRoom, '#play-world-minimap');
    assert.equal(await page.evaluate(showsDistantRoom, '#play-minimap'), false);
    const pausedFrame = await game.evaluate(c => c.toDataURL());
    await page.keyboard.down('ArrowRight'); await page.waitForTimeout(240); await page.keyboard.up('ArrowRight');
    assert.equal(await game.evaluate(c => c.toDataURL()), pausedFrame);
    await overview.evaluate(dialog => dialog.addEventListener('close', () => {
      document.getElementById('game-screen-canvas').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    }, { capture: true, once: true }));
    await page.keyboard.press('Escape'); await overview.waitFor({ state: 'hidden' });
    await game.evaluate(canvas => canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', repeat: true, bubbles: true })));
    assert.equal(await stop.isVisible(), true);
    await page.waitForFunction(() => document.activeElement === document.getElementById('game-screen-canvas'));
    await shownRoom(second);
    await page.waitForTimeout(560); await page.keyboard.up('ArrowRight');
    await page.keyboard.down('ArrowLeft'); await shownRoom(first); await page.keyboard.up('ArrowLeft');
    await page.keyboard.press('Enter'); await shownRoom(second);
    assert.deepEqual((await state()).document, portalWorld);

    await load({ ...original, rooms: [tallRoom] }); await page.reload();
    await page.evaluate(async () => {
      const { MapCanvas } = await import('/map-canvas.js');
      const render = MapCanvas.prototype.renderGamePreview;
      window.playCameraY = [];
      window.playCameraX = [];
      MapCanvas.prototype.renderGamePreview = function (canvas, center, damage, room) {
        if (room) { window.playCameraX.push(center.x); window.playCameraY.push(center.y); }
        return render.call(this, canvas, center, damage, room);
      };
    });
    await room.click(); await play.click(); await shownRoom(tallRoom.id);
    const baseY = await page.evaluate(() => window.playCameraY.at(-1));
    await page.keyboard.press('Space'); await page.waitForTimeout(850);
    const jump = await page.evaluate(() => window.playCameraY.splice(0));
    assert.ok(jump.length >= 5 && jump.every(y => Math.abs(baseY - y) <= 1 / 16), 'The scenery should stay still through a regular jump.');
    for (const [key, direction] of [['ArrowUp', 1], ['ArrowDown', -1]]) {
      await page.keyboard.down(key); await page.waitForTimeout(120);
      assert.ok(Math.abs((await page.evaluate(() => window.playCameraY.at(-1))) - baseY) <= 1 / 16, 'A short press should keep the camera centered.');
      await page.waitForFunction(([center, sign]) => (window.playCameraY.at(-1) - center) * sign > 1, [baseY, direction]);
      await page.keyboard.up(key);
      await page.waitForFunction(center => Math.abs(window.playCameraY.at(-1) - center) <= 1 / 16, baseY);
    }

    await page.keyboard.down('ArrowRight');
    await page.waitForFunction(() => window.playCameraX.at(-1) >= 16.5);
    await page.keyboard.up('ArrowRight');
    await page.evaluate(() => { window.playCameraX = window.playCameraX.slice(-1); window.playCameraY = window.playCameraY.slice(-1); });
    await page.keyboard.down('ArrowUp');
    await page.waitForFunction(center => window.playCameraY.at(-1) - center > 4, baseY);
    await page.keyboard.up('ArrowUp');
    const climb = await page.evaluate(() => [window.playCameraX, window.playCameraY]);
    for (const axis of climb)
      assert.ok(axis.every((position, index) => index === 0 || Math.abs(position - axis[index - 1]) <= .65), 'The camera should ease into the climb.');

    const highRoom = { ...tallRoom, foreground: tallRoom.foreground.filter(cell => cell.y === 14),
      objects: [{ ...object('1', 'Spawn', 15), y: 33 }] };
    await load({ ...original, rooms: [highRoom] }); await page.reload();
    await page.evaluate(() => {
      const draw = CanvasRenderingContext2D.prototype.drawImage;
      window.fallFrames = [];
      CanvasRenderingContext2D.prototype.drawImage = function (image, ...args) {
        if (this.canvas.id === 'game-screen-canvas' && image instanceof HTMLImageElement && image.src.endsWith('/sample-man.png'))
          window.fallFrames.push([args[0] / 48, args[1] / 48]);
        return draw.call(this, image, ...args);
      };
    });
    await room.click(); await play.click(); await shownRoom(highRoom.id);
    await page.waitForTimeout(530);
    const frames = await page.evaluate(() => window.fallFrames.slice(-6));
    assert.ok(frames.length === 6 && frames.every(([column, row]) => column === 2 && row === 4), 'Long falls should hold an airborne frame.');

    const wideRoom = { ...linkedRoom('playtest-wide', 0, [object('1', 'Spawn', 25)]), width: 80, height: 24,
      foreground: Array.from({ length: 80 }, (_, x) => ({ x, y: 0, shape: 0, material: 'terrain', groupId: '' })) };
    await load({ ...original, rooms: [wideRoom] }); await page.reload();
    await page.evaluate(() => {
      const draw = CanvasRenderingContext2D.prototype.drawImage;
      window.walkPixels = [];
      CanvasRenderingContext2D.prototype.drawImage = function (image, ...args) {
        if (this.canvas.id === 'game-screen-canvas' && image instanceof HTMLImageElement
          && image.src.endsWith('/sample-man.png') && args[1] === 7 * 48)
          window.walkPixels.push(this.getTransform().e);
        return draw.call(this, image, ...args);
      };
    });
    await room.click(); await play.click(); await shownRoom(wideRoom.id);
    await page.keyboard.down('ArrowRight');
    await page.waitForFunction(() => window.walkPixels.length >= 70);
    await page.keyboard.up('ArrowRight');
    const walk = await page.evaluate(() => window.walkPixels);
    assert.ok(walk.every((x, index) => index === 0 || x >= walk[index - 1]), 'The walking sprite should not jump backwards as the camera follows.');
  } finally { await load(original); }

  assert.deepEqual(errors, []);
  console.log('Centered rooms, stable walking and falling, minimaps, camera controls, portals and checkpoints passed.');
} finally {
  await browser.close();
  if (installedOverride) {
    if (savedAtlas === null) await rm(projectAtlas, { force: true });
    else await writeFile(projectAtlas, savedAtlas);
  }
}
