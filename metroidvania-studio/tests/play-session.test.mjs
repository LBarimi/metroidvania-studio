import assert from 'node:assert/strict';
import test from 'node:test';
import { PlaySession } from '../web/play-session.ts';

const cell = (x, y, material = 'terrain', shape = 0) => ({ x, y, material, shape, groupId: '' });
const neutral = { horizontal: 0, vertical: 0, jump: false, run: false };
const marker = (id, definition, x, y, options = {}) => ({
  id, definition, x, y, width: 1, height: 1, properties: [], groupId: '', ...options
});
const portal = (id, target, x, y, width, height) => marker(id, 'Portal', x, y, {
  width, height, properties: target ? [{ key: 'targetPortalId', value: target }] : []
});
const room = (extra = []) => ({ id: 'playtest', x: 12, y: -6, width: 16, height: 12, objects: [],
  foreground: [...Array.from({ length: 16 }, (_, x) => cell(x, 0)), ...extra] });
const advance = (session, frames, keys = {}) => {
  for (let frame = 0; frame < frames; frame++) session.step(1 / 120, { ...neutral, ...keys, jump: frame === 0 && !!keys.jump });
};

test('repeatable spawn and tile collisions keep play inside the selected room', () => {
  const terrain = room(Array.from({ length: 6 }, (_, y) => cell(13, y + 1)));
  const a = new PlaySession(terrain, () => true), b = new PlaySession(terrain, () => true);
  assert.deepEqual(a.worldPosition, b.worldPosition);
  assert.equal(a.worldPosition.y, -5);
  a.position = { x: 10.5, y: 1 };
  advance(a, 120, { horizontal: 1 });
  assert.ok(a.position.x > 12.5 && a.position.x <= 12.661);
  assert.ok(a.position.y >= 1 - .0001);
  advance(a, 12, { horizontal: -1, jump: true });
  assert.equal(a.motion, 'jump-up');
  assert.ok(a.position.y > 1.7);
  advance(a, 55);
  assert.equal(a.motion, 'jump-down');
  advance(a, 60);
  assert.equal(a.motion, 'idle');
});

test('the player stays grounded when walking or running across mixed flats and ramps', () => {
  const terrain = room(Array.from({ length: 7 }, (_, i) => cell(4 + i, 1, 'terrain', i === 0 ? 2 : i === 6 ? 1 : 0)));
  terrain.objects = [marker('start', 'Spawn', 2, 1)];
  for (const run of [false, true]) {
    const session = new PlaySession(terrain, () => true);
    for (const horizontal of [1, -1]) {
      let climbed = false;
      const frames = run ? 150 : 240;
      for (let i = 0; i < frames; i++) {
        advance(session, 1, { horizontal, run });
        climbed ||= session.position.y > 1.95;
        assert.ok(session.onGround, 'a ramp should not interrupt ground movement');
      }
      assert.ok(climbed);
      assert.ok(Math.abs(session.position.y - 1) < .00001);
    }
  }
});

test('ladder motion and drop-through platforms use the traversal tiles', () => {
  const terrain = room([
    ...Array.from({ length: 5 }, (_, y) => cell(6, y + 1, 'traversal-ladder')),
    cell(7, 4, 'traversal-floor'), cell(8, 4, 'traversal-floor')
  ]);
  const a = new PlaySession(terrain, () => true);
  a.position = { x: 6.4, y: 1 };
  advance(a, 120, { vertical: 1 });
  assert.equal(a.motion, 'climb');
  assert.equal(a.position.x, 6.5);
  assert.ok(a.position.y > 4);
  advance(a, 25, { vertical: -1 });
  assert.ok(a.position.y < 3.9);
  a.position = { x: 7.5, y: 5.05 };
  advance(a, 20);
  assert.equal(a.position.y, 5);
  advance(a, 40, { vertical: -1, jump: true });
  assert.ok(a.position.y < 4);
});

test('side input keeps the ladder grip and makes Space jump off in that direction', () => {
  const ladderRoom = room(Array.from({ length: 8 }, (_, y) => cell(6, y + 1, 'traversal-ladder')));
  ladderRoom.objects = [marker('start', 'Spawn', 6, 1)];
  for (const horizontal of [-1, 1]) {
    const session = new PlaySession(ladderRoom, () => true);
    advance(session, 90, { vertical: 1 });
    const rest = { ...session.position };
    advance(session, 60, { horizontal });
    assert.deepEqual(session.position, rest);
    assert.equal(session.motion, 'climb');
    advance(session, 10, { horizontal, vertical: 1, jump: true });
    assert.equal(session.motion, 'jump-up');
    assert.ok((session.position.x - rest.x) * horizontal > .3);
    assert.ok(session.position.y > rest.y);
  }
});

test('holding Up during a ladder jump catches the ladder on the first falling step', () => {
  const terrain = room(Array.from({ length: 9 }, (_, y) => cell(6, y + 1, 'traversal-ladder')));
  terrain.objects = [marker('start', 'Spawn', 6, 1)];
  const held = new PlaySession(terrain, () => true);
  const released = new PlaySession(terrain, () => true);
  for (const session of [held, released]) {
    advance(session, 60, { vertical: 1 });
    assert.ok(session.onLadder);
  }
  advance(held, 1, { vertical: 1, jump: true });
  advance(released, 1, { jump: true });
  for (let frame = 0; frame < 120 && released.motion === 'jump-up'; frame++) {
    assert.equal(held.motion, 'jump-up');
    assert.deepEqual(held.position, released.position);
    advance(held, 1, { vertical: 1 });
    advance(released, 1);
  }
  assert.equal(released.motion, 'jump-down');
  assert.equal(held.motion, 'climb');
  assert.ok(held.onLadder);
  const caughtAt = held.position.y;
  advance(held, 12, { vertical: 1 });
  assert.ok(held.position.y > caughtAt);
});

test('descending onto a solid or one-way platform releases the ladder', () => {
  for (const floor of ['terrain', 'traversal-floor']) {
    const terrain = room(Array.from({ length: 9 }, (_, row) => cell(6, row + 1, row === 3 ? floor : 'traversal-ladder')));
    terrain.objects = [marker('start', 'Spawn', 6, 8)];
    const a = new PlaySession(terrain, () => true);
    advance(a, 145, { vertical: -1 });
    assert.ok(a.onGround && !a.onLadder);
    assert.ok(Math.abs(a.position.y - 5) < .00001);
    assert.equal(a.motion, 'idle');
    if (floor === 'traversal-floor') {
      advance(a, 20, { vertical: -1, jump: true });
      assert.ok(a.position.y < 4.5);
      assert.equal(a.motion, 'jump-down');
    } else {
      advance(a, 8, { horizontal: 1 });
      assert.ok(a.position.x > 6.8);
      assert.equal(a.motion, 'walk');
    }
  }
});

test('an airborne spawn holds its fall motion until landing', () => {
  const terrain = { ...room(), height: 36, objects: [marker('start', 'Spawn', 8, 32)] };
  const a = new PlaySession(terrain, () => true);
  assert.equal(a.motion, 'jump-down');
  advance(a, 90);
  assert.equal(a.motion, 'jump-down');
  assert.ok(a.motionTime > .7);
  advance(a, 160);
  assert.equal(a.motion, 'idle');
});

test('manual restart returns to the start before any checkpoint', () => {
  const a = new PlaySession(room(), () => true);
  const spawn = a.worldPosition;
  advance(a, 40, { horizontal: spawn.x > a.room.x + a.room.width / 2 ? -1 : 1 });
  assert.notDeepEqual(a.worldPosition, spawn);
  a.respawn();
  assert.deepEqual(a.worldPosition, spawn);
  assert.equal(a.motion, 'idle');
});

test('an authored start is used when visible and clear in a manually made room', () => {
  const mapRoom = room([cell(4, 1)]);
  const fallback = new PlaySession(mapRoom, () => true).position;
  mapRoom.objects = [marker('hidden', 'Spawn', 6, 1, { groupId: 'hidden' }),
    marker('buried', 'Spawn', 4, 1), marker('start', 'Spawn', 8, 1)];
  const session = new PlaySession(mapRoom, id => id !== 'hidden');
  assert.deepEqual(session.position, { x: 8.5, y: 1 });
  mapRoom.objects.pop();
  assert.deepEqual(new PlaySession(mapRoom, id => id !== 'hidden').position, fallback);
});

test('paired side portals work both ways and the last checkpoint survives another crossing', () => {
  const a = room(), b = { ...room(), id: 'neighbor', x: a.x + a.width };
  a.objects = [marker('start', 'Spawn', 13, 1), portal('east', 'west', 15, 1, 1, 3)];
  b.objects = [portal('west', 'east', 0, 1, 1, 3), marker('checkpoint', 'Respawn', 2, 1)];
  const session = new PlaySession(a, () => true, [a, b]);
  advance(session, 150, { horizontal: 1 });
  assert.equal(session.room.id, b.id);
  assert.equal(session.checkpointId, 'checkpoint');
  advance(session, 250, { horizontal: -1 });
  assert.equal(session.room.id, a.id);
  session.respawn();
  assert.equal(session.room.id, b.id);
  assert.deepEqual(session.position, { x: 2.5, y: 1 });

  const blocked = { ...b, foreground: [...b.foreground, cell(0, 1)] };
  const blockedSession = new PlaySession(a, () => true, [a, blocked]);
  advance(blockedSession, 150, { horizontal: 1 });
  assert.equal(blockedSession.room.id, a.id);
  const removed = { ...b, objects: [] };
  assert.ok(session.sync([a, removed], () => true));
  session.respawn();
  assert.equal(session.room.id, a.id);
  assert.deepEqual(session.position, { x: 13.5, y: 1 });
});

test('unpaired portal rectangles in an old map match in world space', () => {
  const a = room(Array.from({ length: 16 }, (_, x) => cell(x, 1)));
  const b = { ...room(), id: 'neighbor', x: a.x + a.width, y: a.y + 1 };
  a.objects = [marker('start', 'Spawn', 13, 2), portal('east', null, 15, 2, 1, 3)];
  const west = portal('west', null, 0, 1, 1, 3);
  b.objects = [west];
  const session = new PlaySession(a, () => true, [a, b]);
  advance(session, 150, { horizontal: 1 });
  assert.equal(session.room.id, b.id);
  assert.ok(Math.abs(session.worldPosition.y - (a.y + 2)) < .00001);
  advance(session, 250, { horizontal: -1 });
  assert.equal(session.room.id, a.id);

  for (const objects of [[{ ...west, y: 2 }], [west, { ...west, id: 'duplicate' }],
    [portal('west', 'missing', 0, 1, 1, 3)]]) {
    const unmatched = new PlaySession(a, () => true, [a, { ...b, objects }]);
    advance(unmatched, 150, { horizontal: 1 });
    assert.equal(unmatched.room.id, a.id);
  }
});

test('an old shaft can be climbed across a top and bottom portal in both directions', () => {
  const shaft = Array.from({ length: 11 }, (_, i) => cell(6, i + 1, 'traversal-ladder'));
  const a = room(shaft), b = { ...room(shaft), id: 'above', y: a.y + a.height };
  b.foreground = b.foreground.filter(c => c.y !== 0 || c.x !== 6);
  b.foreground.push(cell(6, 0, 'traversal-ladder'));
  a.objects = [marker('start', 'Spawn', 6, 1), portal('ceiling', null, 6, 11, 2, 1)];
  b.objects = [portal('floor', null, 6, 0, 2, 1)];
  const session = new PlaySession(a, () => true, [a, b]);
  advance(session, 415, { vertical: 1 });
  assert.equal(session.room.id, b.id);
  assert.ok(session.position.y > 0);
  advance(session, 120, { vertical: -1 });
  assert.equal(session.room.id, a.id);
  assert.ok(session.position.y < a.height - 1.65);
});
