import { GameCamera } from './game-camera.js';
import { MiniMap } from './minimap.js';
import { PlaySession } from './play-session.js';
import type { PlayMotion } from './play-session.js';
import type { MapCanvas } from './map-canvas.js';
import type { Point, Room, State } from './types.js';

const size = 48, originX = 24, originY = 41;
// Rows correspond to samples/textures/character/animation/sample-man.png.
const clips: Record<PlayMotion, { row: number; ms: number[]; loop?: boolean }> = {
  idle: { row: 0, ms: [360, 230, 340, 390], loop: true },
  run: { row: 1, ms: [100, 90, 80, 90, 100, 90, 80, 90], loop: true },
  climb: { row: 2, ms: [80, 70, 60, 70, 70, 90, 80, 70, 60, 70, 70, 90], loop: true },
  'jump-up': { row: 3, ms: [60, 70, 65, 65, 80] },
  // The final two frames of this row bring the feet together for landing.
  'jump-down': { row: 4, ms: [75, 70, 70] },
  walk: { row: 7, ms: Array(8).fill(110), loop: true }
};

const movement = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Shift', ' ']);
const lookDelay = .35;
const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));
type PlayView = 'map' | 'game' | 'paused';

export class PlayScreen {
  readonly element = document.createElement('div');
  readonly canvas = document.createElement('canvas');
  readonly minimapCanvas = document.createElement('canvas');
  private readonly minimap = new MiniMap(this.minimapCanvas);
  private readonly camera = new GameCamera('center');
  private cameraPosition: Point | undefined;
  private cameraTarget: Point | undefined;
  private anchorY = 0;
  private lookDirection = 0;
  private lookTime = 0;
  private readonly image = new Image();
  private readonly imageReady: Promise<boolean>;
  private readonly resize: ResizeObserver;
  private readonly keys = new Set<string>();
  private session: PlaySession | null = null;
  private instance = '';
  private revision = -1;
  private mode: PlayView = 'paused';
  private frame = 0;
  private previous = 0;
  private mapOpen = false;
  private jump = false;
  private lastActor = '';
  private readonly map: MapCanvas;
  private readonly changed: () => void;

  constructor(map: MapCanvas, changed: () => void) {
    this.map = map; this.changed = changed;
    this.element.id = 'game-screen'; this.element.hidden = true;
    this.canvas.id = 'game-screen-canvas'; this.canvas.tabIndex = 0;
    this.minimapCanvas.id = 'play-minimap'; this.minimapCanvas.hidden = true;
    this.minimapCanvas.setAttribute('role', 'img');
    this.element.append(this.canvas, this.minimapCanvas);
    this.resize = new ResizeObserver(() => { this.layout(); this.drawGame(); });
    this.resize.observe(this.element);
    this.image.src = '/sample-man.png';
    this.imageReady = this.image.decode().then(() => this.image.naturalWidth >= size * 15 && this.image.naturalHeight >= size * 8, () => false);
    this.map.drawPlayer = (ctx, toScreen, scale) => this.drawActor(ctx, toScreen, scale);
  }

  get active(): boolean { return this.session !== null; }
  get roomId(): string | undefined { return this.session?.room.id; }
  get position(): Point | undefined { return this.session?.worldPosition; }

  async start(state: State, room: Room): Promise<boolean> {
    if (!await this.imageReady) return false;
    this.instance = state.instanceId; this.revision = state.documentRevision;
    this.session = new PlaySession(room, this.groupVisibility(state), state.document.rooms);
    this.minimap.setState(state);
    this.releaseKeys(); this.lastActor = ''; this.cameraPosition = undefined;
    this.follow(); this.map.requestDraw(); this.changed(); this.schedule();
    return true;
  }

  sync(state: State): void {
    if (!this.session) return;
    const room = state.document.rooms.find(candidate => candidate.id === this.session!.room.id);
    if (this.instance !== state.instanceId || !room) { this.stop(); return; }
    this.minimap.setState(state);
    if (this.revision !== state.documentRevision || this.session.room !== room) {
      this.revision = state.documentRevision;
      if (!this.session.sync(state.document.rooms, this.groupVisibility(state))) { this.stop(); return; }
      this.lastActor = ''; this.map.requestDraw();
    }
    this.layout(); this.follow(); this.drawGame();
  }

  setView(mode: PlayView): void {
    if (this.mode !== mode) { this.mode = mode; this.releaseKeys(); this.previous = 0; this.cameraPosition = undefined; }
    this.element.hidden = mode !== 'game';
    this.updateMinimap();
    if (mode === 'paused') this.cancelFrame();
    else this.schedule();
    if (mode === 'game') { this.layout(); this.follow(); this.drawGame(); }
  }

  press(event: KeyboardEvent): boolean {
    if (!this.session) return false;
    if (movement.has(event.key)) {
      this.keys.add(event.key);
      if (event.key === ' ' && !event.repeat) this.jump = true;
      return true;
    }
    if (event.key === 'Enter') {
      if (!event.repeat) {
        this.session.respawn();
        this.lastActor = ''; this.cameraPosition = undefined;
      }
      return true;
    }
    return false;
  }

  release(key: string): void { this.keys.delete(key); }
  releaseKeys(): void { this.keys.clear(); this.jump = false; }

  setMapOpen(open: boolean): void {
    if (this.mapOpen === open) return;
    this.mapOpen = open;
    if (open) {
      this.releaseKeys();
      this.cancelFrame();
    } else this.schedule();
  }

  stop(): void {
    this.session = null; this.mapOpen = false; this.releaseKeys(); this.cancelFrame();
    this.updateMinimap();
    this.map.requestDraw(); this.changed(); this.drawGame();
  }

  dispose(): void { this.stop(); this.resize.disconnect(); this.minimap.dispose(); this.map.drawPlayer = null; }

  private cancelFrame(): void {
    cancelAnimationFrame(this.frame); this.frame = 0; this.previous = 0;
  }

  private updateMinimap(): void {
    const visible = this.mode === 'game' && this.active;
    this.minimapCanvas.hidden = !visible;
    this.minimap.setActive(visible);
  }

  private groupVisibility(state: State): (id: string) => boolean {
    const groups = new Map(state.document.layerGroups.map(group => [group.id, group]));
    const cache = new Map<string, boolean>();
    return id => {
      if (!id) return true;
      const known = cache.get(id); if (known !== undefined) return known;
      const seen = new Set<string>(); let group = groups.get(id), visible = true;
      while (group && !seen.has(group.id)) {
        if (!group.visible) { visible = false; break; }
        seen.add(group.id); group = groups.get(group.parentId);
      }
      cache.set(id, visible); return visible;
    };
  }

  private schedule(): void {
    if (!this.session || this.mode === 'paused' || this.mapOpen || this.frame) return;
    this.frame = requestAnimationFrame(now => {
      this.frame = 0;
      const session = this.session; if (!session) return;
      const elapsed = this.previous ? Math.min(.05, (now - this.previous) / 1000) : 0;
      this.previous = now;
      const steps = Math.ceil(elapsed * 120);
      const horizontal = Number(this.keys.has('ArrowRight')) - Number(this.keys.has('ArrowLeft'));
      const vertical = Number(this.keys.has('ArrowUp')) - Number(this.keys.has('ArrowDown'));
      for (let i = 0; i < steps; i++) session.step(elapsed / steps, { horizontal, vertical, jump: i === 0 && this.jump, run: this.keys.has('Shift') });
      if (steps) this.jump = false;
      const point = session.worldPosition;
      const actor = `${session.room.id}:${point.x}:${point.y}:${session.facing}:${session.motion}:${this.clipFrame(session.motion, session.motionTime)}`;
      if (this.mode === 'game') { this.follow(elapsed, session.onGround && !horizontal ? vertical : 0); this.drawGame(); }
      else if (actor !== this.lastActor) {
        if (horizontal || vertical || session.motion === 'jump-up' || !this.lastActor.startsWith(session.room.id + ':'))
          this.map.keepPlayerInView(point);
        this.map.requestDraw();
      }
      this.lastActor = actor; this.schedule();
    });
  }

  private follow(elapsed = 0, look?: number): void {
    const session = this.session, profile = this.map.cameraProfile;
    if (!session || !profile) return;
    const room = session.room;
    const newBounds = this.camera.sync(room.visible ? room : { ...room, visible: true }, profile, this.instance);
    const point = session.worldPosition;
    const actorY = point.y + .9;
    const halfHeight = profile.referenceHeight / 32;
    const reset = newBounds || !this.cameraPosition;
    if (reset) {
      this.anchorY = actorY;
      this.lookDirection = 0; this.lookTime = 0;
    }
    if (session.onGround || session.onLadder) this.anchorY = actorY;
    else {
      // Keep short jumps framed. A long drop narrows the gap so the player stays visible.
      const margin = halfHeight / 2 * (1 - clamp((session.fallSpeed - 13) / 16, 0, 1));
      this.anchorY = clamp(this.anchorY, actorY - margin, actorY + margin);
    }
    if (look !== undefined) {
      if (look !== this.lookDirection) { this.lookDirection = look; this.lookTime = 0; }
      if (look) this.lookTime += elapsed;
    }
    const offset = this.lookTime >= lookDelay ? this.lookDirection * halfHeight * .55 : 0;
    const base = this.camera.constrain({ x: point.x, y: this.anchorY });
    const target = offset ? this.camera.constrain({ x: base.x, y: base.y + offset }) : base;
    const current = reset ? target : this.cameraPosition ?? target;
    const previous = reset ? target : this.cameraTarget ?? target;
    const rateTime = elapsed * 9;
    const blend = -Math.expm1(-rateTime);
    // Integrate the target's motion across the frame so changing frame times
    // don't change the follow distance while the player walks at a steady speed.
    const travelWeight = rateTime ? blend / rateTime - (1 - blend) : 0;
    const approach = (from: number, to: number, last: number, speed: number) =>
      from + clamp((to - from) * blend - (to - last) * travelWeight, -speed * elapsed, speed * elapsed);
    this.cameraPosition = this.camera.constrain({
      x: approach(current.x, target.x, previous.x, 12),
      y: approach(current.y, target.y, previous.y, Math.max(10, session.fallSpeed * 1.15))
    });
    this.cameraTarget = target;
    this.camera.move(this.cameraPosition);
  }

  private layout(): void {
    const profile = this.map.cameraProfile; if (this.mode !== 'game' || !profile) return;
    const { referenceWidth: width, referenceHeight: height, ppu } = profile;
    this.canvas.dataset.cameraPpu = String(ppu);
    const dpr = window.devicePixelRatio || 1;
    const fit = Math.min(this.element.clientWidth * dpr / width, this.element.clientHeight * dpr / height);
    if (fit <= 0) return;
    const scale = fit >= 1 ? Math.floor(fit) : fit;
    this.canvas.style.width = width * scale / dpr + 'px';
    this.canvas.style.height = height * scale / dpr + 'px';
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
  }

  private drawGame(): void {
    if (this.mode !== 'game') return;
    if (this.session) {
      const room = this.session.room;
      if (this.canvas.dataset.roomId !== room.id) {
        this.canvas.dataset.roomId = room.id;
        this.minimap.highlightRoom(room.id, true);
      }
      this.map.renderGamePreview(this.canvas, this.camera.center, undefined, room);
    } else {
      delete this.canvas.dataset.roomId;
      const ctx = this.canvas.getContext('2d', { alpha: false });
      if (ctx) { ctx.fillStyle = '#111'; ctx.fillRect(0, 0, this.canvas.width, this.canvas.height); }
    }
  }

  private clipFrame(motion: PlayMotion, time: number): number {
    const clip = clips[motion];
    let remaining = time * 1000;
    if (clip.loop) remaining %= clip.ms.reduce((sum, duration) => sum + duration, 0);
    for (let i = 0; i < clip.ms.length - 1; i++) { remaining -= clip.ms[i]; if (remaining < 0) return i; }
    return clip.ms.length - 1;
  }

  private drawActor(ctx: CanvasRenderingContext2D, toScreen: (point: Point) => Point, scale: number): void {
    const session = this.session; if (!session) return;
    const world = session.worldPosition, pixel = scale / 16;
    const game = ctx.canvas === this.canvas;
    const center = game ? this.cameraPosition : undefined;
    // Quantize the moving sprite once relative to the continuous camera. The
    // tile layer still snaps to source pixels for crisp edges.
    const point = center ? {
      x: this.canvas.width / 2 + (world.x - center.x) * scale,
      y: this.canvas.height / 2 + (center.y - world.y) * scale
    } : toScreen(world);
    const col = this.clipFrame(session.motion, session.motionTime), row = clips[session.motion].row;
    const flip = session.motion === 'climb' ? 1 : session.facing;
    const { a, d } = ctx.getTransform();
    ctx.save(); ctx.imageSmoothingEnabled = false;
    if (game) {
      for (const marker of session.checkpoints) {
        const anchor = toScreen({ x: session.room.x + marker.x + marker.width / 2, y: session.room.y + marker.y });
        const x = Math.round(anchor.x * a) / a, y = Math.round(anchor.y * d) / d;
        const lit = marker.id === session.checkpointId;
        ctx.fillStyle = '#213f49'; ctx.fillRect(x - 3 * pixel, y - 6 * pixel, 6 * pixel, 6 * pixel);
        ctx.fillStyle = lit ? '#a7ffee' : '#5a9aa6'; ctx.fillRect(x - 2 * pixel, y - 5 * pixel, 4 * pixel, 4 * pixel);
      }
    }
    ctx.translate(Math.round(point.x * a) / a, Math.round(point.y * d) / d);
    ctx.scale(flip, 1);
    ctx.drawImage(this.image, col * size, row * size, size, size, -originX * pixel, -originY * pixel, size * pixel, size * pixel);
    ctx.restore();
  }
}
