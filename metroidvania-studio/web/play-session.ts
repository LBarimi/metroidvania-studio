import type { Cell, MapObject, Point, Room } from './types.js';

export type PlayMotion = 'idle' | 'walk' | 'run' | 'climb' | 'jump-up' | 'jump-down' | 'hurt' | 'death';
export interface PlayInput { horizontal: number; vertical: number; jump: boolean; run: boolean }

const ladder = 'traversal-ladder', platform = 'traversal-floor';
const halfWidth = .34, height = 1.65, epsilon = 1e-6;
const key = (x: number, y: number) => `${x}:${y}`;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const portalTarget = (portal: MapObject) => portal.properties.find(p => p.key === 'targetPortalId')?.value;
type PortalSide = 'left' | 'right' | 'bottom' | 'top';
type Entrance = { room: Room; portal: MapObject; side: PortalSide };
const oppositeSide: Record<PortalSide, PortalSide> = { left: 'right', right: 'left', bottom: 'top', top: 'bottom' };

function portalSide(room: Room, portal: MapObject): PortalSide | undefined {
  if (portal.x <= 0) return 'left';
  if (portal.x + portal.width >= room.width) return 'right';
  if (portal.y <= 0) return 'bottom';
  if (portal.y + portal.height >= room.height) return 'top';
}

function entranceKey({ room, portal, side }: Entrance, direction = side): string {
  const vertical = side === 'left' || side === 'right';
  const edge = vertical ? room.x + (side === 'right' ? room.width : 0) : room.y + (side === 'top' ? room.height : 0);
  const start = vertical ? room.y + portal.y : room.x + portal.x;
  const length = vertical ? portal.height : portal.width;
  return `${direction}:${edge}:${start}:${length}`;
}

/** Local play state uses tile coordinates with Y up and a feet-centered origin. */
export class PlaySession {
  room: Room;
  position: Point;
  facing: 1 | -1 = 1;
  motion: PlayMotion = 'idle';
  motionTime = 0;
  health = 3;
  private grid = new Map<string, Cell>();
  private readonly startRoomId: string;
  private rooms = new Map<string, Room>();
  private links = new Map<string, Entrance>();
  private checkpoint: { roomId: string; objectId: string } | undefined;
  private arrivalPortal = '';
  private velocity = 0;
  private grounded = false;
  private climbing = false;
  private drop = 0;
  private hurt = 0;
  private knockback = 0;
  private hazards: Room['objects'] = [];
  private barriers: Room['objects'] = [];
  private portals: Room['objects'] = [];
  private roomCheckpoints: Room['objects'] = [];
  private visible: (id: string) => boolean;

  constructor(room: Room, visible: (id: string) => boolean, rooms: readonly Room[] = [room]) {
    this.room = room; this.visible = visible;
    this.startRoomId = room.id;
    this.indexWorld(rooms);
    this.loadRoom(room);
    this.position = this.findSpawn();
    this.grounded = this.supported(this.position);
  }

  sync(rooms: readonly Room[], visible: (id: string) => boolean): boolean {
    this.visible = visible;
    this.indexWorld(rooms);
    const room = this.rooms.get(this.room.id);
    if (!room) return false;
    this.loadRoom(room);
    if (!this.safe(this.position)) this.placeAt(this.findSpawn());
    return true;
  }

  private indexWorld(rooms: readonly Room[]): void {
    this.rooms = new Map(rooms.map(room => [room.id, room]));
    this.links.clear();
    const entrances = new Map<string, Entrance>();
    const unlinked = new Map<string, Entrance | null>();
    for (const room of rooms) {
      if (room.visible === false) continue;
      for (const portal of room.objects) {
        if (portal.definition.toLowerCase() !== 'portal' || !this.visible(portal.groupId)) continue;
        const side = portalSide(room, portal);
        if (!side) continue;
        const entrance = { room, portal, side };
        entrances.set(portal.id, entrance);
        if (portalTarget(portal)) continue;
        const seam = entranceKey(entrance);
        unlinked.set(seam, unlinked.has(seam) ? null : entrance);
      }
    }
    for (const entrance of entrances.values()) {
      const { portal, room, side } = entrance;
      const targetId = portalTarget(portal);
      let target: Entrance | null | undefined;
      if (targetId) {
        target = entrances.get(targetId);
        if (!target || portalTarget(target.portal) !== portal.id) continue;
      } else {
        // Older maps store the two portal rectangles without IDs linking them.
        if (unlinked.get(entranceKey(entrance)) !== entrance) continue;
        target = unlinked.get(entranceKey(entrance, oppositeSide[side]));
      }
      if (target && target.room.id !== room.id) this.links.set(portal.id, target);
    }
  }

  private loadRoom(room: Room): void {
    this.room = room;
    this.grid = new Map(room.foreground.filter(cell => this.visible(cell.groupId)).map(cell => [key(cell.x, cell.y), cell]));
    const visible = room.objects.filter(object => this.visible(object.groupId));
    this.hazards = visible.filter(object => object.properties.some(p => p.key === 'damage' && Number(p.value) > 0));
    this.barriers = visible.filter(object => object.definition.toLowerCase() === 'invisiblewall');
    this.roomCheckpoints = visible.filter(object => object.definition.toLowerCase() === 'respawn');
    this.portals = visible.filter(object => this.links.has(object.id));
  }

  get worldPosition(): Point { return { x: this.position.x + this.room.x, y: this.position.y + this.room.y }; }
  get dead(): boolean { return this.health === 0; }
  get checkpoints(): readonly MapObject[] { return this.roomCheckpoints; }
  get checkpointId(): string | undefined { return this.checkpoint?.objectId; }

  respawn(): void {
    const checkpointRoom = this.checkpoint && this.rooms.get(this.checkpoint.roomId);
    const startRoom = this.rooms.get(this.startRoomId) ?? this.room;
    if (checkpointRoom && checkpointRoom.visible !== false) {
      this.loadRoom(checkpointRoom);
      const marker = this.roomCheckpoints.find(object => object.id === this.checkpoint?.objectId);
      const point = marker && this.markerPosition(marker);
      if (point) { this.resetAt(point); return; }
    }
    this.checkpoint = undefined;
    this.loadRoom(startRoom);
    this.resetAt(this.findSpawn());
  }

  private resetAt(point: Point): void {
    this.arrivalPortal = ''; this.facing = 1; this.health = 3; this.hurt = 0;
    this.placeAt(point);
  }

  private placeAt(point: Point): void {
    this.position = point;
    this.velocity = this.drop = this.knockback = 0; this.climbing = false;
    this.grounded = this.supported(this.position); this.motion = 'idle'; this.motionTime = 0;
  }

  hit(): void {
    if (this.dead || this.hurt > 0) return;
    this.climbing = false;
    if (--this.health === 0) { this.drop = 0; this.setMotion('death'); return; }
    this.hurt = .36; this.knockback = -this.facing * 4.7;
    this.velocity = Math.max(this.velocity, 3.2); this.grounded = false;
    this.setMotion('hurt');
  }

  step(dt: number, input: PlayInput): void {
    if (this.dead) {
      if (this.grounded) this.motionTime += dt;
      else {
        this.velocity = Math.max(-29, this.velocity - 31 * dt);
        this.moveY(this.velocity * dt);
        this.motionTime = Math.min(.36, this.motionTime + dt);
      }
      return;
    }
    const { horizontal, vertical, jump, run } = input;
    this.drop = Math.max(0, this.drop - dt); this.hurt = Math.max(0, this.hurt - dt);
    if (horizontal && !this.hurt) this.facing = horizontal < 0 ? -1 : 1;
    const rung = this.rungAt(this.position);
    const jumpedFromLadder = jump && this.climbing;
    if (!rung || jump || this.hurt) this.climbing = false;
    else if (vertical) {
      const aligned = { ...this.position, x: rung.x + .5 };
      if (!this.solidAt(aligned)) { this.climbing = true; this.position.x = aligned.x; }
    }
    if (this.climbing && !horizontal) {
      this.velocity = 0; this.grounded = false;
      this.moveY(vertical * 3.4 * dt, true);
      this.setMotion('climb', vertical ? dt * 3 : 0);
      this.checkPassages(input);
      return;
    }
    this.climbing = false;
    if (jump && !this.hurt && (this.grounded || jumpedFromLadder)) {
      if (vertical < 0 && this.onPlatform()) { this.drop = .24; this.velocity = -3; }
      else this.velocity = 12;
      this.grounded = false;
    }
    const dx = (this.hurt ? this.knockback * this.hurt / .36 : horizontal * (run ? 8 : 5)) * dt;
    const beforeX = this.position.x;
    this.moveX(dx);
    this.velocity = Math.max(-29, this.velocity - 31 * dt);
    this.grounded = false;
    const speed = this.velocity;
    this.moveY(speed * dt);
    if ((this.grounded && speed < -22) || this.touches(this.hazards, this.position)) this.hit();
    if (this.dead) return;
    this.setMotion(this.hurt ? 'hurt' : !this.grounded ? this.velocity > 0 ? 'jump-up' : 'jump-down'
      : Math.abs(this.position.x - beforeX) > epsilon ? run ? 'run' : 'walk' : 'idle', dt);
    this.checkPassages(input);
  }

  private checkPassages({ horizontal, vertical }: PlayInput): void {
    for (const marker of this.roomCheckpoints) {
      if (this.overlaps(marker, this.position) && this.markerPosition(marker)) {
        if (this.checkpointId !== marker.id) this.checkpoint = { roomId: this.room.id, objectId: marker.id };
        break;
      }
    }
    const { x, y } = this.position;
    const half = Math.min(halfWidth, this.room.width / 2);
    const edge = horizontal < 0 && x <= half + epsilon ? 'left'
      : horizontal > 0 && x >= this.room.width - half - epsilon ? 'right'
      : vertical < 0 && y <= epsilon ? 'bottom'
      : vertical > 0 && y >= Math.max(0, this.room.height - height) - epsilon ? 'top' : undefined;
    const exit = edge && this.portals.find(portal => portalSide(this.room, portal) === edge && this.overlaps(portal, this.position));
    if (!exit) { this.arrivalPortal = ''; return; }
    if (exit.id === this.arrivalPortal) return;
    const target = this.links.get(exit.id);
    if (!target) return;

    const previous = this.room;
    this.loadRoom(target.room);
    const { portal, side } = target;
    const point = side === 'left' || side === 'right'
      ? { x: side === 'left' ? .5 : this.room.width - .5, y: portal.y }
      : { x: portal.x + .5, y: side === 'bottom' ? 0 : Math.max(0, this.room.height - height) };
    if (!this.safe(point)) { this.loadRoom(previous); return; }
    this.placeAt(point);
    this.arrivalPortal = portal.id;
    if (this.rungAt(point) && (side === 'top' || side === 'bottom')) {
      this.climbing = true;
      this.setMotion('climb');
    }
  }

  private setMotion(next: PlayMotion, dt = 0): void {
    if (next !== this.motion) { this.motion = next; this.motionTime = 0; }
    else this.motionTime += dt;
  }

  private moveX(dx: number): void {
    if (!dx) return;
    const half = Math.min(halfWidth, this.room.width / 2);
    const x = clamp(this.position.x + dx, half, this.room.width - half), y = this.position.y;
    if (!this.solidAt({ x, y })) { this.position.x = x; return; }
    const step = Math.abs(dx) + .025;
    if (this.grounded && !this.solidAt({ x, y: y + step })) {
      const rise = this.freeDistance({ x, y: y + step }, 0, -step);
      this.position = { x, y: y + step * (1 - rise) }; return;
    }
    this.position.x += (x - this.position.x) * this.freeDistance(this.position, x - this.position.x, 0);
  }

  private moveY(dy: number, ignorePlatforms = false): void {
    if (!dy) return;
    const { x, y } = this.position;
    const ceiling = Math.max(0, this.room.height - height);
    let next = clamp(y + dy, 0, ceiling);
    if (!ignorePlatforms && !this.drop && dy < 0) {
      for (const cell of this.cells(x, next - 1, y)) {
        const top = cell.y + 1;
        if (cell.material === platform && y >= top - epsilon && next <= top) next = Math.max(next, top);
      }
    }
    const blocked = this.solidAt({ x, y: next });
    this.position.y = blocked ? y + (next - y) * this.freeDistance(this.position, 0, next - y) : next;
    if (blocked || next !== y + dy) { this.grounded = dy < 0; this.velocity = 0; }
  }

  private freeDistance(start: Point, dx: number, dy: number): number {
    let low = 0, high = 1;
    for (let i = 0; i < 16; i++) {
      const mid = (low + high) / 2;
      if (this.solidAt({ x: start.x + dx * mid, y: start.y + dy * mid })) high = mid;
      else low = mid;
    }
    return low;
  }

  private *cells(x: number, bottom: number, top: number): Iterable<Cell> {
    for (let col = Math.floor(x - halfWidth + epsilon); col <= Math.floor(x + halfWidth - epsilon); col++)
      for (let row = Math.floor(bottom + epsilon); row <= Math.floor(top - epsilon); row++) {
        const cell = this.grid.get(key(col, row)); if (cell) yield cell;
      }
  }

  private solidAt(point: Point): boolean {
    if (this.touches(this.barriers, point)) return true;
    for (const cell of this.cells(point.x, point.y, point.y + height)) {
      if (cell.material === ladder || cell.material === platform) continue;
      const left = clamp(point.x - halfWidth - cell.x, 0, 1), right = clamp(point.x + halfWidth - cell.x, 0, 1);
      const low = cell.shape === 3 ? left : cell.shape === 4 ? 1 - right : 0;
      const high = cell.shape === 1 ? 1 - left : cell.shape === 2 ? right : 1;
      if (point.y < cell.y + high - epsilon && point.y + height > cell.y + low + epsilon) return true;
    }
    return false;
  }

  private overlaps(object: MapObject, { x, y }: Point): boolean {
    return x + halfWidth > object.x && x - halfWidth < object.x + object.width && y + height > object.y && y < object.y + object.height;
  }

  private touches(objects: Room['objects'], point: Point): boolean {
    return objects.some(object => this.overlaps(object, point));
  }

  private rungAt({ x, y }: Point): Cell | undefined {
    for (const cell of this.cells(x, y - .19, y + height - .3)) if (cell.material === ladder) return cell;
    return undefined;
  }

  private onPlatform(point = this.position): boolean {
    for (const cell of this.cells(point.x, point.y - .04, point.y))
      if (cell.material === platform && Math.abs(cell.y + 1 - point.y) < .04) return true;
    return false;
  }

  private supported(point: Point): boolean {
    return point.y <= epsilon || this.onPlatform(point) || this.solidAt({ x: point.x, y: point.y - .025 });
  }

  private safe(point: Point): boolean {
    const half = Math.min(halfWidth, this.room.width / 2);
    return point.x >= half && point.x <= this.room.width - half && point.y >= 0
      && point.y <= Math.max(0, this.room.height - height)
      && !this.solidAt(point) && !this.touches(this.hazards, point);
  }

  private markerPosition(object: MapObject): Point | undefined {
    const point = { x: object.x + object.width / 2, y: object.y };
    return this.safe(point) ? point : undefined;
  }

  private findSpawn(): Point {
    for (const object of this.room.objects) {
      if (object.definition.toLowerCase() !== 'spawn' || !this.visible(object.groupId)) continue;
      const authored = this.markerPosition(object);
      if (authored) return authored;
    }
    // Try a seeded position near the bottom first, then search authored surfaces for clearance.
    let seed = 2166136261;
    for (const char of this.room.id) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
    const start = ((seed >>> 0) % Math.max(1, this.room.width)) + .5;
    let best: Point | undefined;
    const consider = (point: Point) => {
      if (this.safe(point) && (!best || point.y < best.y || point.y === best.y && Math.abs(point.x - start) < Math.abs(best.x - start))) best = point;
    };
    for (const x of [start, .5, this.room.width / 2, this.room.width - .5]) consider({ x, y: 0 });
    if (best) return best;
    for (const cell of this.grid.values()) {
      if (cell.material !== ladder) { consider({ x: cell.x + .5, y: cell.y + 1 }); consider({ x: cell.x + .5, y: 0 }); }
    }
    return best || { x: this.room.width / 2, y: 0 };
  }
}
