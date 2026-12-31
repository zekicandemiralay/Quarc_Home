// The flat map: looking at it, and editing it with a finger or a mouse.
// Places are millimetres with y up, as the robot has them.
export const COLOURS = ['#3f6ea8', '#a8743f', '#3f9a72', '#8a5aa8', '#a84f63', '#5a8f9e', '#8d9440', '#6b6fb5', '#a86a86', '#4f8f4f'];
export const roomColour = (id) => COLOURS[(id - 1) % COLOURS.length];
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

export class FlatMap {
  // on: what the finger did. See the calls of this.on below.
  constructor(canvas, on) {
    this.canvas = canvas;
    this.on = on;
    this.c = canvas.getContext('2d');
    this.scene = {};
    this.cam = { x: 0, y: 0, scale: 0.1 };
    this.follow = false;
    this.cells = document.createElement('canvas');
    this.pointers = new Map();
    this.drag = null;
    this.shown = null;
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', (e) => this.up(e, true));
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(Math.exp(-e.deltaY / 400), this.local(e)); }, { passive: false });
  }

  set(scene) {
    const before = this.scene.map;
    this.scene = scene;
    const map = scene.map;
    const stamp = map && `${map.key}|${[...(scene.selected ?? [])].join()}`;
    if (map && stamp !== this.stamp) { this.stamp = stamp; this.paintCells(map, scene.selected); }
    if (map && (!before || before.id !== map.id)) this.fit();
  }

  paintCells(map, selected) {
    this.cells.width = map.w;
    this.cells.height = map.h;
    const g = this.cells.getContext('2d'), image = g.createImageData(map.w, map.h);
    const colours = new Map();
    for (let i = 0; i < map.grid.length; i++) {
      const v = map.grid[i];
      if (!v) continue;
      const room = map.labels?.[i] ?? 0;
      let colour = colours.get(v * 100 + room);
      if (!colour) {
        colour = v === 2 ? [223, 231, 242] : room ? rgb(roomColour(room)) : [44, 74, 110];
        if (v === 1 && room && selected?.size) colour = selected.has(room) ? colour.map((n) => Math.min(255, n + 55)) : colour.map((n) => n * 0.55);
        colours.set(v * 100 + room, colour);
      }
      image.data.set([...colour, 255], i * 4);
    }
    g.putImageData(image, 0, 0);
  }

  get width() { return this.canvas.clientWidth; }
  get height() { return this.canvas.clientHeight; }

  fit() {
    const map = this.scene.map;
    if (!map || !this.width) { this.stamp = null; this.needsFit = true; return; }
    this.needsFit = false;
    this.moved = false;  // by hand, since it was last fitted
    // Around what is known, not the empty edges.
    let x0 = map.w, y0 = map.h, x1 = 0, y1 = 0;
    for (let i = 0; i < map.grid.length; i++) {
      if (!map.grid[i]) continue;
      const x = i % map.w, y = (i - x) / map.w;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1);
    }
    if (x1 <= x0) { x0 = 0; y0 = 0; x1 = map.w; y1 = map.h; }
    this.cam.x = map.left + ((x0 + x1) / 2) * map.cell;
    this.cam.y = map.top + ((y0 + y1) / 2) * map.cell;
    // Clear of the buttons above and the hint below.
    this.cam.scale = Math.min((this.width - 30) / ((x1 - x0) * map.cell), (this.height - Math.min(108, this.height * 0.38)) / ((y1 - y0) * map.cell), 0.4);
    this.cam.scale = Math.max(this.cam.scale, 0.01);
    this.cam.y += 5 / this.cam.scale;
  }

  local(e) { const r = this.canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  place([x, y]) { return { x: this.cam.x + (x - this.width / 2) / this.cam.scale, y: this.cam.y - (y - this.height / 2) / this.cam.scale }; }
  screen({ x, y }) { return [this.width / 2 + (x - this.cam.x) * this.cam.scale, this.height / 2 - (y - this.cam.y) * this.cam.scale]; }
  zoom(by, at) {
    this.moved = true;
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
    if (tool === 'furniture' || tool === 'look') {
      const item = this.itemAt(p);
      if (item?.kind === 'furniture' && tool === 'furniture') this.drag.item = item;
    }
  }

  spread() {
    const [a, b] = [...this.pointers.values()];
    return { apart: Math.hypot(a[0] - b[0], a[1] - b[1]), mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
  }

  move(e) {
    const was = this.pointers.get(e.pointerId);
    if (!was) return;
    const at = this.local(e);
    this.pointers.set(e.pointerId, at);
    if (this.pointers.size === 2) {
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
      if (piece && d.moved) Object.assign(piece, { x: d.to.x, y: d.to.y });
    }
    else if ((d.tool === 'look' || d.tool === 'furniture' || d.tool === 'erase' || d.tool === 'spot') && d.moved) {
      this.cam.x -= (at[0] - was[0]) / this.cam.scale;
      this.cam.y += (at[1] - was[1]) / this.cam.scale;
      this.moved = true;
      this.unfollow();
    }
  }

  unfollow() { if (this.follow) { this.follow = false; this.on.unfollow?.(); } }

  up(e, cancelled) {
    this.pointers.delete(e.pointerId);
    const d = this.drag;
    this.drag = null;
    if (!d || cancelled) return;
    const { tool, from, to, moved } = d;
    if (d.item) { if (moved) this.on.moveItem(d.item, to); else this.on.item(d.item, from); return; }
    if (tool === 'look' && !moved) {
      const item = this.itemAt(from);
      if (item) this.on.item(item, from); else this.on.room(this.roomAt(from), from);
    } else if (tool === 'erase' && !moved) { const item = this.itemAt(from); if (item) this.on.erase(item); }
    else if (tool === 'furniture' && !moved) this.on.place(from);
    else if (tool === 'spot' && !moved) this.on.spot(from);
    else if (['split', 'wall', 'door'].includes(tool) && moved) this.on.line(tool, from, to);
    else if (['noGo', 'noMop', 'area'].includes(tool) && moved) this.on.rect(tool, from, to);
    else if (tool === 'paint') this.on.paint(d.points);
  }

  // ── Drawing ───────────────────────────────────────────────────────────────
  draw() {
    const dpr = devicePixelRatio || 1, W = this.width, H = this.height, c = this.c;
    if (!W) return;
    if (this.canvas.width !== Math.round(W * dpr) || this.canvas.height !== Math.round(H * dpr)) {
      this.canvas.width = Math.round(W * dpr);
      this.canvas.height = Math.round(H * dpr);
    }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    const { map, robot, trail, areas, spot } = this.scene;
    if (this.needsFit) { this.stamp = null; this.set(this.scene); this.fit(); }
    // A turned phone or a resized window: fit again, unless it was placed by hand.
    const size = `${W}x${H}`;
    if (size !== this.size) { this.size = size; if (!this.moved && !this.follow) this.fit(); }
    if (robot) {
      // The picture glides to where the robot is said to be.
      this.shown ??= { ...robot };
      this.shown.x += (robot.x - this.shown.x) * 0.2;
      this.shown.y += (robot.y - this.shown.y) * 0.2;
      this.shown.heading += ((((robot.heading - this.shown.heading) % 360) + 540) % 360 - 180) * 0.2;
      if (this.follow) { this.cam.x = this.shown.x; this.cam.y = this.shown.y; }
    }
    const s = this.cam.scale;
    c.save();
    c.translate(W / 2, H / 2);
    c.scale(s, -s);
    c.translate(-this.cam.x, -this.cam.y);
    const px = (n) => n / s;  // so many screen pixels, in millimetres
    if (map) {
      c.imageSmoothingEnabled = false;
      c.drawImage(this.cells, map.left, map.top, map.w * map.cell, map.h * map.cell);
      const line = (x0, y0, x1, y1, colour, width, dash = []) => {
        c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1);
        c.strokeStyle = colour; c.lineWidth = width; c.lineCap = 'round'; c.setLineDash(dash); c.stroke(); c.setLineDash([]);
      };
      const box = (z, fill, edge, dash = []) => {
        c.fillStyle = fill; c.fillRect(z.x0, z.y0, z.x1 - z.x0, z.y1 - z.y0);
        c.strokeStyle = edge; c.lineWidth = px(2); c.setLineDash(dash); c.strokeRect(z.x0, z.y0, z.x1 - z.x0, z.y1 - z.y0); c.setLineDash([]);
      };
      c.strokeStyle = '#ffcd4699';
      c.lineWidth = Math.max(14, px(1.5));
      c.lineJoin = 'round';
      for (const part of map.path ?? []) {
        c.beginPath();
        part.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
        c.stroke();
      }
      for (const [x, y] of trail ?? []) { c.fillStyle = '#7dffb024'; c.beginPath(); c.arc(x, y, 170, 0, 7); c.fill(); }
      for (const z of map.noGo ?? []) box(z, '#e5534b40', '#ff6b63');
      for (const z of map.noMop ?? []) box(z, '#4cc3e030', '#64d8f5', [px(6), px(4)]);
      for (const f of map.furniture ?? []) {
        c.save();
        c.translate(f.x, f.y);
        c.rotate((f.angle * Math.PI) / 180);
        c.fillStyle = f.type === 'rug' ? '#c9a46a55' : '#1b2331cc';
        c.strokeStyle = '#c9d6ea'; c.lineWidth = px(1.5);
        c.beginPath(); c.roundRect(-f.w / 2, -f.d / 2, f.w, f.d, 60); c.fill(); c.stroke();
        if (f.w * s > 34) {
          c.scale(1 / s, -1 / s);
          c.fillStyle = '#c9d6ea'; c.font = '11px system-ui'; c.textAlign = 'center'; c.textBaseline = 'middle';
          c.fillText(f.type, 0, 0);
        }
        c.restore();
      }
      for (const w of map.walls ?? []) line(w.x0, w.y0, w.x1, w.y1, '#ff6b63', px(4), [px(8), px(5)]);
      for (const d of map.doors ?? []) {
        line(d.x0, d.y0, d.x1, d.y1, d.closed ? '#ffb454' : '#7dd3a0', px(d.closed ? 6 : 3), d.closed ? [] : [px(3), px(6)]);
        for (const [x, y] of [[d.x0, d.y0], [d.x1, d.y1]]) { c.fillStyle = '#eef3fa'; c.beginPath(); c.arc(x, y, px(4), 0, 7); c.fill(); }
      }
      if (map.dock) { c.fillStyle = '#3cd264'; c.beginPath(); c.roundRect(map.dock.x - 80, map.dock.y - 100, 160, 200, 40); c.fill(); }
    }
    for (const z of areas ?? []) {
      c.fillStyle = '#37c87140'; c.fillRect(z.x0, z.y0, z.x1 - z.x0, z.y1 - z.y0);
      c.strokeStyle = '#4ee08a'; c.lineWidth = px(2); c.strokeRect(z.x0, z.y0, z.x1 - z.x0, z.y1 - z.y0);
    }
    if (spot) { c.strokeStyle = '#4ee08a'; c.lineWidth = px(2); c.strokeRect(spot.x - 600, spot.y - 600, 1200, 1200); c.beginPath(); c.arc(spot.x, spot.y, px(5), 0, 7); c.stroke(); }
    const d = this.drag;
    if (d?.moved && ['split', 'wall', 'door'].includes(d.tool)) {
      c.beginPath(); c.moveTo(d.from.x, d.from.y); c.lineTo(d.to.x, d.to.y);
      c.strokeStyle = '#fff'; c.lineWidth = px(3); c.setLineDash([px(8), px(6)]); c.stroke(); c.setLineDash([]);
    }
    if (d?.moved && ['noGo', 'noMop', 'area'].includes(d.tool)) {
      c.strokeStyle = '#fff'; c.lineWidth = px(2); c.strokeRect(d.from.x, d.from.y, d.to.x - d.from.x, d.to.y - d.from.y);
    }
    if (d?.tool === 'paint') for (const p of d.points) { c.fillStyle = '#ffffff30'; c.beginPath(); c.arc(p.x, p.y, 150, 0, 7); c.fill(); }
    if (robot) {
      c.save();
      c.translate(this.shown.x, this.shown.y);
      c.rotate((this.shown.heading * Math.PI) / 180);
      const r = Math.max(175, px(9));
      c.beginPath(); c.arc(0, 0, r, 0, 7);
      c.globalAlpha = this.scene.estimated ? 0.65 : 1; c.fillStyle = '#ff6e3c'; c.fill(); c.globalAlpha = 1;
      c.lineWidth = px(2); c.strokeStyle = '#fff'; c.stroke();
      c.beginPath(); c.moveTo(r * 0.85, 0); c.lineTo(r * 0.1, r * 0.5); c.lineTo(r * 0.1, -r * 0.5); c.closePath(); c.fillStyle = '#fff'; c.fill();
      c.restore();
    }
    // Room names, upright.
    c.restore();
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const room of map?.rooms ?? []) {
      const [x, y] = this.screen(room.at);
      const order = this.scene.order?.indexOf(room.id) ?? -1;
      const name = order >= 0 ? `${order + 1}. ${room.name}` : room.name;
      c.font = '600 13px system-ui';
      const wide = c.measureText(name).width + 16;
      c.fillStyle = '#0e1219b8';
      c.beginPath(); c.roundRect(x - wide / 2, y - 11, wide, 22, 11); c.fill();
      c.fillStyle = '#fff';
      c.fillText(name, x, y + 0.5);
    }
  }
}
