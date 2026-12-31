// The home in 3D, built from the map: floors by room, walls, furniture, doors,
// zones, the dock and the robot. Metres here; x is the map's x, z is minus its y.
import * as THREE from 'three';
import { roomColour } from './map2d.js';

const WALL = 0.42;
const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.05, ...extra });
function box(w, h, d, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  return m;
}
function cylinder(r, h, material, x = 0, y = 0, z = 0, top = r) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(top, r, h, 40), material);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  return m;
}

// Each piece stands on the floor, w wide (x) and d deep (z).
const FURNITURE = {
  sofa: (w, d, g) => {
    const cloth = mat('#5b7db8'), soft = mat('#7497d1');
    g.add(box(w, 0.22, d, cloth, 0, 0.17), box(w, 0.42, d * 0.24, cloth, 0, 0.42, -d * 0.38));
    for (const side of [-1, 1]) g.add(box(w * 0.08, 0.22, d, cloth, (side * w * 0.92) / 2, 0.38));
    for (const n of [-1, 0, 1]) g.add(box(w * 0.27, 0.1, d * 0.68, soft, n * w * 0.28, 0.33, d * 0.12));
  },
  bed: (w, d, g) => {
    g.add(box(w, 0.22, d, mat('#8a6a4a'), 0, 0.14), box(w * 0.95, 0.16, d * 0.95, mat('#e8ecf4'), 0, 0.33));
    g.add(box(w * 0.96, 0.05, d * 0.55, mat('#6d86c4'), 0, 0.43, d * 0.2), box(w, 0.6, 0.08, mat('#6f5238'), 0, 0.33, -d / 2));
    for (const side of [-1, 1]) g.add(box(w * 0.36, 0.09, d * 0.18, mat('#ffffff'), side * w * 0.22, 0.45, -d * 0.33));
  },
  table: (w, d, g) => {
    const wood = mat('#b98a5a');
    g.add(box(w, 0.05, d, wood, 0, 0.72));
    for (const x of [-1, 1]) for (const z of [-1, 1]) g.add(box(0.06, 0.7, 0.06, wood, x * (w / 2 - 0.08), 0.35, z * (d / 2 - 0.08)));
  },
  desk: (w, d, g) => {
    FURNITURE.table(w, d, g);
    g.add(box(w * 0.45, 0.3, 0.03, mat('#141922'), 0, 0.98, -d * 0.25), box(w * 0.4, 0.25, 0.005, mat('#3a78c8', { emissive: '#1d3d66' }), 0, 0.98, -d * 0.25 + 0.02), box(0.08, 0.14, 0.08, mat('#222'), 0, 0.82, -d * 0.25));
  },
  chair: (w, d, g) => {
    const wood = mat('#c29a6a');
    g.add(box(w, 0.05, d, wood, 0, 0.45), box(w, 0.45, 0.05, wood, 0, 0.7, -d / 2 + 0.03));
    for (const x of [-1, 1]) for (const z of [-1, 1]) g.add(box(0.04, 0.44, 0.04, wood, x * (w / 2 - 0.04), 0.22, z * (d / 2 - 0.04)));
  },
  cabinet: (w, d, g) => {
    g.add(box(w, 0.9, d, mat('#9a7c5e'), 0, 0.45), box(0.012, 0.8, 0.012, mat('#3b2d20'), 0, 0.45, d / 2));
    for (const side of [-1, 1]) g.add(box(0.02, 0.14, 0.03, mat('#e8d9b8'), side * 0.06, 0.5, d / 2 + 0.01));
  },
  plant: (w, d, g) => {
    const r = Math.min(w, d) / 2;
    g.add(cylinder(r * 0.6, 0.28, mat('#b5653f'), 0, 0.14, 0, r * 0.8));
    for (const [x, y, z, s] of [[0, 0.55, 0, 1], [0.5, 0.45, 0.2, 0.7], [-0.45, 0.48, -0.2, 0.75], [0.1, 0.72, -0.3, 0.6]]) {
      const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(r * s, 1), mat('#3f9e5a', { flatShading: true }));
      leaf.position.set(x * r, y, z * r);
      leaf.castShadow = true;
      g.add(leaf);
    }
  },
  rug: (w, d, g) => { g.add(box(w, 0.012, d, mat('#a8665a'), 0, 0.008), box(w * 0.82, 0.014, d * 0.78, mat('#d3a47c'), 0, 0.009)); },
  appliance: (w, d, g) => { g.add(box(w, 0.85, d, mat('#d8dde6', { metalness: 0.35, roughness: 0.4 }), 0, 0.425), cylinder(Math.min(w, d) * 0.28, 0.02, mat('#2a3242'), 0, 0.45, d / 2).rotateX(Math.PI / 2)); },
  box: (w, d, g) => { g.add(box(w, 0.45, d, mat('#a98e66'), 0, 0.225)); },
};

function label(text) {
  const c = document.createElement('canvas'), g = c.getContext('2d');
  g.font = '600 44px system-ui';
  c.width = Math.ceil(g.measureText(text).width) + 44;
  c.height = 66;
  g.font = '600 44px system-ui';
  g.fillStyle = '#0e1219cc';
  g.beginPath(); g.roundRect(0, 0, c.width, c.height, 33); g.fill();
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, c.width / 2, c.height / 2 + 2);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, sizeAttenuation: false }));
  sprite.material.map.colorSpace = THREE.SRGBColorSpace;
  sprite.userData.shape = c.width / c.height;
  return sprite;
}

function robotModel() {
  const g = new THREE.Group();
  g.add(cylinder(0.175, 0.07, mat('#202736', { metalness: 0.4, roughness: 0.35 }), 0, 0.055));
  g.add(cylinder(0.168, 0.02, mat('#f3f6fb', { roughness: 0.3 }), 0, 0.1));
  g.add(cylinder(0.055, 0.035, mat('#ff6e3c', { roughness: 0.3 }), -0.045, 0.125));
  g.add(box(0.03, 0.03, 0.075, mat('#0b0e14', { metalness: 0.8, roughness: 0.15 }), 0.125, 0.105));  // the camera
  const bumper = new THREE.Mesh(new THREE.TorusGeometry(0.173, 0.012, 10, 40, Math.PI), mat('#3b475c'));
  bumper.rotation.set(Math.PI / 2, 0, -Math.PI / 2);
  bumper.position.y = 0.055;
  g.add(bumper);
  const led = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.006, 8, 40), new THREE.MeshBasicMaterial({ color: '#4cc3ff' }));
  led.rotation.x = Math.PI / 2;
  led.position.set(-0.045, 0.145, 0);
  g.add(led);
  const brush = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const arm = new THREE.Group();
    arm.add(box(0.11, 0.006, 0.012, mat('#ffd166'), 0.05));
    arm.rotation.y = (i * Math.PI * 2) / 3;
    brush.add(arm);
  }
  brush.position.set(0.11, 0.015, 0.11);
  g.add(brush);
  const beam = new THREE.SpotLight('#bfe0ff', 2.2, 2.2, 0.55, 0.6, 1.2);
  beam.position.set(0.14, 0.14, 0);
  beam.target.position.set(1.1, 0, 0);
  g.add(beam, beam.target);
  g.userData = { led, brush };
  return g;
}

function dockModel() {
  const g = new THREE.Group(), body = mat('#e9edf5', { roughness: 0.4 });
  g.add(box(0.14, 0.02, 0.2, body, 0, 0.01), box(0.06, 0.13, 0.2, body, -0.06, 0.065));
  g.add(box(0.008, 0.016, 0.06, new THREE.MeshBasicMaterial({ color: '#3cd264' }), -0.028, 0.1));
  return g;
}

// Cells of one kind as few rectangles: runs in a row, joined while they match.
function blocks(grid, w, h, value) {
  const out = [], open = new Map();
  for (let y = 0; y <= h; y++) {
    const now = new Map();
    for (let x = 0; y < h && x < w; x++) {
      if (grid[y * w + x] !== value) continue;
      let end = x;
      while (end + 1 < w && grid[y * w + end + 1] === value) end++;
      const key = `${x}:${end}`;
      now.set(key, open.get(key) ?? [x, y, end + 1]);
      open.delete(key);
      x = end;
    }
    for (const [x0, y0, x1] of open.values()) out.push([x0, y0, x1, y]);
    open.clear();
    for (const [k, v] of now) open.set(k, v);
  }
  return out;
}

export class SolidMap {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.scene3 = new THREE.Scene();
    this.scene3.fog = new THREE.Fog('#0e1219', 9, 26);
    this.camera = new THREE.PerspectiveCamera(52, 1, 0.05, 80);
    this.scene3.add(new THREE.HemisphereLight('#dbe7ff', '#232a38', 1.25));
    this.sun = new THREE.DirectionalLight('#fff1dc', 1.9);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.02;
    this.scene3.add(this.sun, this.sun.target);
    const floor = new THREE.GridHelper(60, 120, '#22304a', '#18202e');
    floor.position.y = -0.08;
    this.scene3.add(floor);
    this.home = new THREE.Group();
    this.zones = new THREE.Group();
    this.robot = robotModel();
    this.robot.visible = false;
    this.scene3.add(this.home, this.zones, this.robot);
    this.mode = 'chase';
    this.orbit = { theta: -0.6, phi: 0.75, radius: 5, x: 0, z: 0 };
    this.look = new THREE.Vector3();
    this.data = {};
    this.shown = null;
    this.touches();
  }

  touches() {
    const points = new Map();
    let apart = 0;
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => { c.setPointerCapture(e.pointerId); points.set(e.pointerId, [e.clientX, e.clientY]); apart = 0; });
    const lift = (e) => { points.delete(e.pointerId); apart = 0; };
    c.addEventListener('pointerup', lift);
    c.addEventListener('pointercancel', lift);
    c.addEventListener('pointermove', (e) => {
      const was = points.get(e.pointerId);
      if (!was) return;
      points.set(e.pointerId, [e.clientX, e.clientY]);
      const o = this.orbit;
      if (points.size === 2) {
        const [a, b] = [...points.values()];
        const now = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (apart) o.radius = Math.min(25, Math.max(0.8, o.radius * (apart / now)));
        apart = now;
        return;
      }
      if (this.mode !== 'free') this.on?.free();
      o.theta -= (e.clientX - was[0]) * 0.007;
      o.phi = Math.min(1.45, Math.max(0.08, o.phi - (e.clientY - was[1]) * 0.005));
    });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.orbit.radius = Math.min(25, Math.max(0.8, this.orbit.radius * Math.exp(e.deltaY / 600)));
    }, { passive: false });
  }

  // 22 pixels tall, whatever the height of the view.
  sizeLabels() {
    const H = this.canvas.clientHeight || 400;
    const tall = (22 * 2 * Math.tan((this.camera.fov * Math.PI) / 360)) / H;
    for (const o of this.home.children) if (o.isSprite) o.scale.set(tall * o.userData.shape, tall, 1);
  }

  drop(group) {
    group.traverse((o) => {
      o.geometry?.dispose();
      for (const m of [o.material].flat()) { m?.map?.dispose(); m?.dispose(); }
    });
    group.clear();
  }

  set(data) {
    this.data = data;
    const map = data.map;
    const stamp = map ? `${map.key}|${[...(data.selected ?? [])].join()}` : '';
    if (stamp !== this.stamp) { this.stamp = stamp; this.build(map, data.selected); }
    const marks = JSON.stringify([data.areas, data.spot]);
    if (marks !== this.marks) {
      this.marks = marks;
      this.drop(this.zones);
      const all = [...(data.areas ?? [])];
      if (data.spot) all.push({ x0: data.spot.x - 600, y0: data.spot.y - 600, x1: data.spot.x + 600, y1: data.spot.y + 600 });
      for (const z of all) this.zones.add(this.slab(z, 0.18, '#37c871', 0.35));
    }
    this.paintFloor();
  }

  slab(z, height, color, opacity) {
    const m = new THREE.Mesh(new THREE.BoxGeometry((z.x1 - z.x0) / 1000, height, (z.y1 - z.y0) / 1000),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
    m.position.set((z.x0 + z.x1) / 2000, height / 2, -(z.y0 + z.y1) / 2000);
    m.add(new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry), new THREE.LineBasicMaterial({ color })));
    return m;
  }

  build(map, selected) {
    this.drop(this.home);
    this.floor = null;
    this.painted = '';
    if (!map) return;
    const metres = map.cell / 1000, w = map.w * metres, h = map.h * metres;
    const cx = map.left / 1000 + w / 2, cz = -(map.top / 1000 + h / 2);
    this.centre = { x: cx, z: cz, span: Math.max(w, h) };
    if (map.id !== this.mapId) { this.mapId = map.id; Object.assign(this.orbit, { x: cx, z: cz, radius: Math.min(20, Math.max(2.5, Math.max(w, h) * 1.05)) }); }

    // The floor is one picture, painted from the cells.
    const scale = Math.max(2, Math.min(12, Math.floor(2048 / Math.max(map.w, map.h))));
    const base = document.createElement('canvas');
    base.width = map.w * scale;
    base.height = map.h * scale;
    const g = base.getContext('2d');
    for (let y = 0; y < map.h; y++) {
      for (let x = 0; x < map.w; x++) {
        const v = map.grid[y * map.w + x];
        if (!v) continue;
        const room = map.labels?.[y * map.w + x];
        g.fillStyle = room ? roomColour(room) : '#3a5678';
        g.globalAlpha = selected?.size && room && !selected.has(room) ? 0.45 : 1;
        g.fillRect(x * scale, (map.h - 1 - y) * scale, scale, scale);
        // Tiles, half a metre across.
        if ((Math.floor((map.left + x * map.cell) / 500) + Math.floor((map.top + y * map.cell) / 500)) % 2) {
          g.fillStyle = '#0000001c';
          g.fillRect(x * scale, (map.h - 1 - y) * scale, scale, scale);
        }
        g.globalAlpha = 1;
      }
    }
    const canvas = document.createElement('canvas');
    canvas.width = base.width;
    canvas.height = base.height;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat('#ffffff', { map: texture, alphaTest: 0.5, roughness: 0.85 }));
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(cx, 0, cz);
    plane.receiveShadow = true;
    this.home.add(plane);
    this.floor = { base, canvas, texture, scale, map };

    // Under each floor a slab, so that the rooms stand out of the dark.
    const spots = new THREE.Object3D();
    const instanced = (list, material, height, y) => {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material, list.length);
      list.forEach(([x0, y0, x1, y1], i) => {
        spots.position.set(map.left / 1000 + ((x0 + x1) / 2) * metres, y, -(map.top / 1000 + ((y0 + y1) / 2) * metres));
        spots.scale.set((x1 - x0) * metres, height, (y1 - y0) * metres);
        spots.updateMatrix();
        mesh.setMatrixAt(i, spots.matrix);
      });
      mesh.castShadow = mesh.receiveShadow = true;
      this.home.add(mesh);
    };
    instanced(blocks(map.grid, map.w, map.h, 1), mat('#141b28'), 0.06, -0.033);
    const walls = blocks(map.grid, map.w, map.h, 2);
    instanced(walls, mat('#aab6ca'), WALL, WALL / 2);
    instanced(walls, mat('#eef3fb', { emissive: '#2a3345' }), 0.012, WALL + 0.006);

    for (const f of map.furniture ?? []) {
      const piece = new THREE.Group();
      FURNITURE[f.type]?.(f.w / 1000, f.d / 1000, piece);
      piece.position.set(f.x / 1000, 0, -f.y / 1000);
      piece.rotation.y = (f.angle * Math.PI) / 180;
      this.home.add(piece);
    }
    const along = (l) => ({
      length: Math.hypot(l.x1 - l.x0, l.y1 - l.y0) / 1000, angle: Math.atan2(l.y1 - l.y0, l.x1 - l.x0),
      x: (l.x0 + l.x1) / 2000, z: -(l.y0 + l.y1) / 2000,
    });
    for (const d of map.doors ?? []) {
      const { length, angle } = along(d);
      const hinge = new THREE.Group();
      hinge.position.set(d.x0 / 1000, 0, -d.y0 / 1000);
      hinge.rotation.y = angle + (d.closed ? 0 : 1.65);
      hinge.add(box(length, 0.85, 0.04, mat(d.closed ? '#c98b4b' : '#9bbf9f'), length / 2, 0.425), cylinder(0.022, 0.03, mat('#f1d9a0', { metalness: 0.8 }), length - 0.08, 0.45, 0.035).rotateX(Math.PI / 2));
      for (const [x, y] of [[d.x0, d.y0], [d.x1, d.y1]]) this.home.add(box(0.07, 0.92, 0.07, mat('#d9c3a0'), x / 1000, 0.46, -y / 1000));
      this.home.add(hinge);
    }
    for (const l of map.walls ?? []) {
      const { length, angle, x, z } = along(l);
      const wall = new THREE.Mesh(new THREE.BoxGeometry(length, 0.3, 0.015), new THREE.MeshBasicMaterial({ color: '#ff5d55', transparent: true, opacity: 0.45, depthWrite: false }));
      wall.position.set(x, 0.15, z);
      wall.rotation.y = angle;
      this.home.add(wall);
    }
    for (const z of map.noGo ?? []) this.home.add(this.slab(z, 0.22, '#ff5d55', 0.22));
    for (const z of map.noMop ?? []) this.home.add(this.slab(z, 0.04, '#55d3f5', 0.25));
    if (map.dock) {
      const dock = dockModel();
      dock.position.set(map.dock.x / 1000, 0, -map.dock.y / 1000);
      dock.rotation.y = (map.dock.heading * Math.PI) / 180;
      this.home.add(dock);
    }
    for (const room of map.rooms ?? []) {
      const sprite = label(room.name);
      sprite.position.set(room.at.x / 1000, 0.75, -room.at.y / 1000);
      this.home.add(sprite);
    }
    this.sizeLabels();
    // One sun over the whole home, its shadows as sharp as its size allows.
    const reach = Math.max(w, h) * 0.75 + 0.5;
    this.sun.position.set(cx + reach * 0.5, reach * 1.4, cz + reach * 0.35);
    this.sun.target.position.set(cx, 0, cz);
    Object.assign(this.sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 0.1, far: reach * 4 });
    this.sun.shadow.camera.updateProjectionMatrix();
  }

  // The path driven and the floor covered by hand, on top of the floor picture.
  paintFloor() {
    const f = this.floor;
    if (!f) return;
    const { map, trail } = this.data;
    const stamp = `${map?.path?.reduce((n, p) => n + p.length, 0)}|${trail?.length}`;
    if (stamp === this.painted) return;
    this.painted = stamp;
    const g = f.canvas.getContext('2d');
    g.clearRect(0, 0, f.canvas.width, f.canvas.height);
    g.drawImage(f.base, 0, 0);
    const k = f.scale / f.map.cell;
    const at = ([x, y]) => [(x - f.map.left) * k, f.canvas.height - (y - f.map.top) * k];
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = '#9dffc238';
    for (const point of trail ?? []) { g.beginPath(); g.arc(...at(point), 170 * k, 0, 7); g.fill(); }
    g.strokeStyle = '#ffd86699';
    g.lineWidth = Math.max(1.5, 16 * k);
    g.lineJoin = g.lineCap = 'round';
    for (const line of map?.path ?? []) {
      g.beginPath();
      line.forEach((p, i) => (i ? g.lineTo(...at(p)) : g.moveTo(...at(p))));
      g.stroke();
    }
    g.globalCompositeOperation = 'source-over';
    f.texture.needsUpdate = true;
  }

  // How far back from a place one can go, up to `most`, before meeting a wall.
  room(from, ahead, most) {
    const map = this.data.map;
    if (!map) return most;
    for (let r = 0.2; r <= most; r += 0.05) {
      const col = Math.floor(((from.x - ahead.x * r) * 1000 - map.left) / map.cell);
      const row = Math.floor((-(from.z - ahead.z * r) * 1000 - map.top) / map.cell);
      if (map.grid[row * map.w + col] === 2 && col >= 0 && col < map.w) return Math.max(0.3, r - 0.1);
    }
    return most;
  }

  draw(seconds) {
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight;
    if (!W || !H) return;
    const size = this.renderer.getSize(new THREE.Vector2());
    if (size.x !== W || size.y !== H) {
      this.renderer.setSize(W, H, false);
      this.camera.aspect = W / H;
      this.camera.fov = W < H ? 66 : 52;
      this.camera.updateProjectionMatrix();
      this.sizeLabels();
    }
    const { robot, estimated, cleaning, light } = this.data;
    this.robot.visible = Boolean(robot);
    let ahead = null;
    if (robot) {
      this.shown ??= { ...robot };
      const k = Math.min(1, seconds * 8);
      this.shown.x += (robot.x - this.shown.x) * k;
      this.shown.y += (robot.y - this.shown.y) * k;
      this.shown.heading += ((((robot.heading - this.shown.heading) % 360) + 540) % 360 - 180) * k;
      const a = (this.shown.heading * Math.PI) / 180;
      this.robot.position.set(this.shown.x / 1000, 0, -this.shown.y / 1000);
      this.robot.rotation.y = a;
      ahead = new THREE.Vector3(Math.cos(a), 0, -Math.sin(a));
      this.robot.userData.brush.rotation.y += cleaning ? seconds * 14 : 0;
      this.robot.userData.led.material.color.set(light ?? '#4cc3ff');
      this.robot.userData.led.material.opacity = estimated ? 0.5 : 1;
      this.robot.userData.led.material.transparent = Boolean(estimated);
    }
    const eye = new THREE.Vector3(), aim = new THREE.Vector3();
    const o = this.orbit, centre = this.centre ?? { x: 0, z: 0, span: 3 };
    if (this.mode === 'chase' && ahead) {
      // A wall behind the robot would hide it: come nearer and higher.
      const back = this.room(this.robot.position, ahead, 1.15);
      aim.copy(this.robot.position).addScaledVector(ahead, 0.45 * (back / 1.15) ** 2).setY(0.12);
      eye.copy(this.robot.position).addScaledVector(ahead, -back).setY(0.95 + (1.15 - back) * 0.6);
    } else if (this.mode === 'top') {
      const tall = (centre.span / 2 + 0.4) / Math.tan((this.camera.fov * Math.PI) / 360) / Math.min(1, this.camera.aspect);
      aim.set(centre.x, 0, centre.z);
      eye.set(centre.x, tall, centre.z + 0.001);
    } else {
      aim.set(o.x, 0, o.z);
      eye.set(o.x + o.radius * Math.sin(o.phi) * Math.sin(o.theta), o.radius * Math.cos(o.phi), o.z + o.radius * Math.sin(o.phi) * Math.cos(o.theta));
    }
    const glide = Math.min(1, seconds * 5);
    if (!this.placed) { this.camera.position.copy(eye); this.look.copy(aim); this.placed = true; }
    this.camera.position.lerp(eye, glide);
    this.look.lerp(aim, glide);
    this.camera.lookAt(this.look);
    this.renderer.render(this.scene3, this.camera);
  }
}
