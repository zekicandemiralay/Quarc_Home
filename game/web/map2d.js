// The flat map: looking at it, and editing it with a finger or a mouse.
// Places are millimetres with y up, as the robot has them.
import { Floor, outline, shape, signsOf } from './floor.js';
import { drawDock, drawDoor, drawFurniture, drawRobot } from './plan.js';
import { num } from './words.js';

const INK = '#1c1f1e', YELLOW = '#ffd21f', RED = '#d3301f', FACE = '"Sofia Sans Semi Condensed", sans-serif';
const LINES = ['split', 'wall', 'door'], BOXES = ['noGo', 'noMop', 'area'];

export class FlatMap {
  // on: what the finger did. See the calls of this.on below.
  constructor(canvas, on) {
    this.canvas = canvas;
    this.on = on;
    this.c = canvas.getContext('2d');
    this.scene = {};
    this.cam = { x: 0, y: 0, scale: 0.1 };
    this.follow = false;
    this.clear = { top: 70, bottom: 40 };  // what lies over the map's edges
    this.tint = document.createElement('canvas');
    this.pointers = new Map();
    this.drag = null;
    this.shown = null;
    this.stale = true;  // only drawn again when something is different
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', (e) => this.up(e, true));
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(Math.exp(-e.deltaY / 400), this.local(e)); }, { passive: false });
    // The Turkish letters come in a file of their own.
    for (const letters of ['A', 'ğ']) document.fonts?.load(`700 16px ${FACE}`, letters).then(() => { this.stale = true; }).catch(() => {});
  }

  set(scene) {
    const before = this.scene.map;
    this.scene = scene;
    this.stale = true;
    const { map, selected } = scene;
    if (!map) { this.floor = null; this.key = null; return; }
    if (map.key !== this.key) {
      this.key = map.key;
      this.floor = new Floor(map);
      const { walls, things } = shape(map);
      this.walls = outline(walls);
      this.beyond = new Path2D(this.walls);  // everything that is not floor
      this.beyond.rect(-1e5, -1e5, 2e5, 2e5);
      this.things = outline(things);
      this.tinted = null;
    }
    this.floor.set(scene.floor);
    if (scene.clear !== undefined && scene.clear !== this.clear.top) { this.clear.top = scene.clear; if (!this.moved && !this.follow) this.fit(); }
    const tint = [...(selected ?? [])].join();
    if (tint !== this.tinted) { this.tinted = tint; this.paintTint(map, selected); }
    if (!before || before.id !== map.id) this.fit();
  }

  // The chosen rooms, one dot per cell.
  paintTint(map, selected) {
    this.tint.width = map.w;
    this.tint.height = map.h;
    if (!selected?.size) return;
    const g = this.tint.getContext('2d'), { near } = shape(map);
    g.fillStyle = YELLOW;
    for (let i = 0; i < near.length; i++) if (selected.has(near[i])) g.fillRect(i % map.w, map.h - 1 - Math.floor(i / map.w), 1, 1);
  }

  get width() { return this.canvas.clientWidth; }
  get height() { return this.canvas.clientHeight; }

  fit() {
    const map = this.scene.map;
    if (!map || !this.width) { this.needsFit = true; return; }
    this.needsFit = false;
    this.moved = false;  // by hand, since it was last fitted
    this.stale = true;
    // Around what is known, not the empty edges.
    const all = shape(map).walls.flat(), dock = map.dock ? [[map.dock.x, map.dock.y]] : [];
    const xs = [...all, ...dock].map((p) => p[0]), ys = [...all, ...dock].map((p) => p[1]);
    if (!all.length) { xs.push(map.left, map.left + map.w * map.cell); ys.push(map.top, map.top + map.h * map.cell); }
    const [x0, x1, y0, y1] = [Math.min(...xs) - 150, Math.max(...xs) + 150, Math.min(...ys) - 150, Math.max(...ys) + 150];
    const { top, bottom } = this.clear, tall = Math.max(60, this.height - top - bottom);
    this.cam.scale = Math.max(0.01, Math.min((this.width - 24) / (x1 - x0), tall / (y1 - y0), 0.25));
    this.cam.x = (x0 + x1) / 2;
    this.cam.y = (y0 + y1) / 2 + (top - bottom) / 2 / this.cam.scale;
  }

  local(e) { const r = this.canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  place([x, y]) { return { x: this.cam.x + (x - this.width / 2) / this.cam.scale, y: this.cam.y - (y - this.height / 2) / this.cam.scale }; }
  screen({ x, y }) { return [this.width / 2 + (x - this.cam.x) * this.cam.scale, this.height / 2 - (y - this.cam.y) * this.cam.scale]; }
  zoom(by, at) {
    this.moved = this.stale = true;
    const before = this.place(at);
    this.cam.scale = Math.min(1, Math.max(0.01, this.cam.scale * by));
    const after = this.place(at);
    this.cam.x += before.x - after.x;
    this.cam.y += before.y - after.y;
  }

  roomAt(p) {
    const map = this.scene.map;
    if (!map?.labels) return 0;
    const col = Math.floor((p.x - map.left) / map.cell), row = Math.floor((p.y - map.top) / map.cell);
    return col >= 0 && row >= 0 && col < map.w && row < map.h ? map.labels[row * map.w + col] : 0;
  }

  // The door, wall, area or piece of furniture under a point.
  itemAt(p) {
    const map = this.scene.map, reach = 14 / this.cam.scale;
    if (!map) return null;
    for (const f of [...(map.furniture ?? [])].reverse()) {
      const a = (-f.angle * Math.PI) / 180, dx = p.x - f.x, dy = p.y - f.y;
      const u = dx * Math.cos(a) - dy * Math.sin(a), v = dx * Math.sin(a) + dy * Math.cos(a);
      if (Math.abs(u) < f.w / 2 + reach / 2 && Math.abs(v) < f.d / 2 + reach / 2) return { kind: 'furniture', ...f };
    }
    for (const [kind, list] of [['door', map.doors], ['wall', map.walls]]) {
      for (const l of list ?? []) {
        const dx = l.x1 - l.x0, dy = l.y1 - l.y0;
        const t = Math.max(0, Math.min(1, ((p.x - l.x0) * dx + (p.y - l.y0) * dy) / (dx * dx + dy * dy || 1)));
        if (Math.hypot(p.x - l.x0 - t * dx, p.y - l.y0 - t * dy) < reach) return { kind, ...l };
      }
    }
    for (const [kind, list] of [['noGo', map.noGo], ['noMop', map.noMop]]) {
      const hit = (list ?? []).find((z) => p.x > z.x0 && p.x < z.x1 && p.y > z.y0 && p.y < z.y1);
      if (hit) return { kind, ...hit };
    }
    return null;
  }

  down(e) {
    this.canvas.setPointerCapture(e.pointerId);
    const at = this.local(e);
    this.pointers.set(e.pointerId, at);
    if (this.pointers.size === 2) { this.drag = null; this.pinch = this.spread(); return; }
    const p = this.place(at), tool = this.scene.tool ?? 'look';
    this.drag = { tool, from: p, to: p, at, moved: false, points: [p] };
    if (tool === 'furniture') {
      const item = this.itemAt(p);
      if (item?.kind === 'furniture') this.drag.item = item;
    }
  }

  spread() {
    const [a, b] = [...this.pointers.values()];
    return { apart: Math.hypot(a[0] - b[0], a[1] - b[1]), mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
  }

  move(e) {
    const was = this.pointers.get(e.pointerId);
    if (!was) return;
    this.stale = true;
    const at = this.local(e);
    this.pointers.set(e.pointerId, at);
    if (this.pointers.size === 2 && this.pinch) {
      const now = this.spread();
      this.zoom(now.apart / (this.pinch.apart || 1), now.mid);
      this.cam.x -= (now.mid[0] - this.pinch.mid[0]) / this.cam.scale;
      this.cam.y += (now.mid[1] - this.pinch.mid[1]) / this.cam.scale;
      this.pinch = now;
      this.unfollow();
      return;
    }
    const d = this.drag;
    if (!d) return;
    if (Math.hypot(at[0] - d.at[0], at[1] - d.at[1]) > 8) d.moved = true;
    d.to = this.place(at);
    if (d.tool === 'paint') d.points.push(d.to);
    if (d.item) {
      const piece = this.scene.map.furniture.find((f) => f.id === d.item.id);
      if (piece && d.moved) Object.assign(piece, { x: d.item.x + d.to.x - d.from.x, y: d.item.y + d.to.y - d.from.y });
    } else if (['look', 'furniture', 'erase', 'spot'].includes(d.tool) && d.moved) {
      this.cam.x -= (at[0] - was[0]) / this.cam.scale;
      this.cam.y += (at[1] - was[1]) / this.cam.scale;
      this.moved = true;
      this.unfollow();
    }
  }

  unfollow() { if (this.follow) { this.follow = false; this.on.unfollow?.(); } }

  up(e, cancelled) {
    this.pointers.delete(e.pointerId);
    this.stale = true;
    const d = this.drag;
    this.drag = null;
    if (!d || cancelled) return;
    const { tool, from, to, moved } = d;
    if (d.item) {
      if (moved) this.on.moveItem(d.item, { x: d.item.x + to.x - from.x, y: d.item.y + to.y - from.y }); else this.on.item(d.item, from);
    } else if (tool === 'look' && !moved) {
      const item = this.itemAt(from);
      if (item) this.on.item(item, from); else this.on.room(this.roomAt(from), from);
    } else if (tool === 'erase' && !moved) { const item = this.itemAt(from); if (item) this.on.erase(item); }
    else if (tool === 'furniture' && !moved) this.on.place(from);
    else if (tool === 'spot' && !moved) this.on.spot(from);
    else if (LINES.includes(tool) && moved) this.on.line(tool, from, to);
    else if (BOXES.includes(tool) && moved) this.on.rect(tool, from, to);
    else if (tool === 'paint') this.on.paint(d.points);
  }

  // ── Drawing ───────────────────────────────────────────────────────────────
  draw() {
    const dpr = devicePixelRatio || 1, W = this.width, H = this.height, c = this.c;
    if (!W) return;
    const size = `${W}x${H}x${dpr}`;
    if (size !== this.size) {
      this.canvas.width = Math.round(W * dpr);
      this.canvas.height = Math.round(H * dpr);
      // A turned phone or a resized window: fit again, unless it was placed by hand.
      this.size = size;
      this.stale = true;
      if (!this.moved && !this.follow) this.fit();
    }
    if (this.needsFit) this.fit();
    const { map, robot, areas, spot } = this.scene;
    if (robot) {
      // The picture glides to where the robot is said to be.
      this.shown ??= { ...robot };
      const turn = (((robot.heading - this.shown.heading) % 360) + 540) % 360 - 180;
      const dx = robot.x - this.shown.x, dy = robot.y - this.shown.y;
      if (Math.abs(dx) + Math.abs(dy) > 1 || Math.abs(turn) > 0.3) {
        this.shown.x += dx * 0.2; this.shown.y += dy * 0.2; this.shown.heading += turn * 0.2;
        this.stale = true;
      }
      if (this.follow && (this.cam.x !== this.shown.x || this.cam.y !== this.shown.y)) { this.cam.x = this.shown.x; this.cam.y = this.shown.y; this.stale = true; }
    }
    if (!this.stale) return;
    this.stale = false;

    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    const s = this.cam.scale, px = (n) => n / s;  // so many screen pixels, in millimetres
    c.save();
    c.translate(W / 2, H / 2);
    c.scale(s, -s);
    c.translate(-this.cam.x, -this.cam.y);
    if (map && this.floor) {
      const wall = () => { c.lineJoin = 'miter'; c.lineWidth = map.labels ? Math.max(210, px(5)) : Math.max(60, px(3)); c.strokeStyle = map.labels ? '#30332f' : '#8b8f89'; c.stroke(this.walls); };
      c.save();  // the whole flat throws a shadow on what it lies on
      if (map.labels) Object.assign(c, { shadowColor: '#00000038', shadowBlur: 260 * s * dpr, shadowOffsetX: 90 * s * dpr, shadowOffsetY: 120 * s * dpr });
      wall();
      c.restore();
      c.imageSmoothingEnabled = true;
      c.imageSmoothingQuality = 'high';
      c.save();
      c.translate(map.left, map.top + map.h * map.cell);
      c.scale(1, -1);
      c.drawImage(this.floor.canvas, 0, 0, map.w * map.cell, map.h * map.cell);
      c.restore();
      if (this.tinted) {
        c.save();
        c.clip(this.walls, 'evenodd');
        c.globalAlpha = 0.62;
        c.imageSmoothingEnabled = false;
        c.translate(map.left, map.top + map.h * map.cell);
        c.scale(1, -1);
        c.drawImage(this.tint, 0, 0, map.w * map.cell, map.h * map.cell);
        c.restore();
      }
      // The walls once more, over the edge of the floor but not on it.
      c.save();
      c.clip(this.beyond, 'evenodd');
      wall();
      c.restore();
      // Something stands there; what, the robot cannot say.
      c.fillStyle = '#c4c6c0'; c.fill(this.things);
      c.lineWidth = Math.max(24, px(1.2)); c.strokeStyle = '#777b75'; c.stroke(this.things);
      for (const f of map.furniture ?? []) if (f.type === 'rug') this.piece(f);
      for (const z of map.noMop ?? []) this.barred(z, '#1f74b8', 7);
      for (const z of map.noGo ?? []) this.barred(z, RED, 9);
      for (const f of map.furniture ?? []) if (f.type !== 'rug') this.piece(f);
      for (const d of map.doors ?? []) drawDoor(c, d);
      for (const w of map.walls ?? []) this.tape(w);
      if (map.dock) { c.save(); c.translate(map.dock.x, map.dock.y); drawDock(c, map.dock.heading); c.restore(); }
    }
    for (const z of [...(areas ?? []), ...(spot ? [{ x0: spot.x - 600, y0: spot.y - 600, x1: spot.x + 600, y1: spot.y + 600 }] : [])]) {
      c.fillStyle = '#ffd21f85'; c.fillRect(z.x0, z.y0, z.x1 - z.x0, z.y1 - z.y0);
      c.strokeStyle = INK; c.lineWidth = px(2); c.strokeRect(z.x0, z.y0, z.x1 - z.x0, z.y1 - z.y0);
    }
    this.sketch(px);
    if (robot) {
      const r = Math.max(175, px(12)), small = r * s < 26;
      c.save();
      c.translate(this.shown.x, this.shown.y);
      const shade = c.createRadialGradient(r * 0.16, -r * 0.2, r * 0.7, r * 0.16, -r * 0.2, r * 1.3);
      shade.addColorStop(0, '#0000007a'); shade.addColorStop(1, '#00000000');
      c.fillStyle = shade; c.beginPath(); c.arc(r * 0.16, -r * 0.2, r * 1.3, 0, 7); c.fill();
      c.globalAlpha = this.scene.estimated ? 0.8 : 1;
      drawRobot(c, r, this.shown.heading, { small });
      if (small) { c.beginPath(); c.arc(0, 0, r, 0, 7); c.strokeStyle = '#4a4e4c'; c.lineWidth = px(1); c.stroke(); }
      c.restore();
    }
    c.restore();
    this.names();
  }

  piece(f) { const c = this.c; c.save(); c.translate(f.x, f.y); drawFurniture(c, f); c.restore(); }

  // An area to stay out of, hatched like a barrier.
  barred(z, colour, gap) {
    const c = this.c, px = 1 / this.cam.scale, w = z.x1 - z.x0, h = z.y1 - z.y0;
    c.save();
    c.beginPath(); c.rect(z.x0, z.y0, w, h);
    c.save();
    c.clip();
    c.globalAlpha = 0.6; c.strokeStyle = colour; c.lineWidth = (gap / 3) * px;
    c.beginPath();
    for (let k = -h; k < w; k += gap * px) { c.moveTo(z.x0 + k, z.y0); c.lineTo(z.x0 + k + h, z.y1); }
    c.stroke();
    c.restore();
    c.strokeStyle = colour; c.lineWidth = 2 * px; c.strokeRect(z.x0, z.y0, w, h);
    c.restore();
  }

  // A line not to cross: red and white barrier tape.
  tape(l) {
    const c = this.c, px = 1 / this.cam.scale;
    c.beginPath(); c.moveTo(l.x0, l.y0); c.lineTo(l.x1, l.y1);
    c.lineCap = 'butt';
    c.strokeStyle = '#fff'; c.lineWidth = Math.max(70, 6 * px); c.stroke();
    c.strokeStyle = RED; c.setLineDash([8 * px, 8 * px]); c.stroke(); c.setLineDash([]);
  }

  // What the finger is drawing now.
  sketch(px) {
    const c = this.c, d = this.drag;
    if (!d) return;
    c.strokeStyle = INK; c.lineWidth = px(3);
    if (d.moved && LINES.includes(d.tool)) {
      c.setLineDash([px(9), px(6)]); c.beginPath(); c.moveTo(d.from.x, d.from.y); c.lineTo(d.to.x, d.to.y); c.stroke(); c.setLineDash([]);
    }
    if (d.moved && BOXES.includes(d.tool)) {
      c.fillStyle = '#ffffff66'; c.fillRect(d.from.x, d.from.y, d.to.x - d.from.x, d.to.y - d.from.y);
      c.setLineDash([px(9), px(6)]); c.strokeRect(d.from.x, d.from.y, d.to.x - d.from.x, d.to.y - d.from.y); c.setLineDash([]);
    }
    if (d.tool === 'paint') {
      c.strokeStyle = '#ffd21fb0'; c.lineWidth = 300; c.lineCap = c.lineJoin = 'round';
      c.beginPath(); d.points.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y))); c.lineTo(d.to.x, d.to.y + 1); c.stroke();
    }
  }

  // The names of the rooms, lettered on their floors.
  names() {
    const { map, order } = this.scene, c = this.c;
    c.textAlign = 'center';
    c.lineJoin = 'round';
    const where = map?.rooms?.length ? signsOf(map) : null;
    for (const room of map?.rooms ?? []) {
      const [x, y] = this.screen(where.get(room.id) ?? room.at), side = Math.sqrt(room.area) * 1000 * this.cam.scale;
      if (side < 34) continue;
      const name = room.shown ?? room.name, place = order?.indexOf(room.id) ?? -1;
      let size = Math.max(14, Math.min(26, side * 0.17));
      // A long name in a small room is written smaller, not over its walls.
      c.font = `700 ${size}px ${FACE}`;
      size = Math.max(11, size * Math.min(1, (side * 1.15) / c.measureText(name).width));
      const say = (text, at, font, fill = INK) => {
        c.font = font; c.strokeStyle = '#ffffffa6'; c.lineWidth = 3; c.strokeText(text, x, at); c.fillStyle = fill; c.fillText(text, x, at);
      };
      c.textBaseline = 'middle';
      if (place >= 0) say(String(place + 1), y - size * 1.15, `800 ${size * 1.7}px ${FACE}`);
      const both = side > 74 && place < 0;
      say(name, y + (place >= 0 ? size * 0.35 : both ? size * -0.42 : 0), `700 ${size}px ${FACE}`);
      if (both) say(`${num(room.area)} m²`, y + size * 0.53, `500 ${Math.max(12, size * 0.72)}px ${FACE}`);
    }
  }
}
