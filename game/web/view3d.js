// The home in 3D, built from the map: floors, walls, furniture, doors, zones,
// the dock and the robot. Metres here; x is the map's x, z is minus its y.
import * as THREE from 'three';
import { Floor, shape, signsOf } from './floor.js';
import { drawRobot } from './plan.js';

const LOW = 0.36, TALL = 0.62;  // how high the walls stand: from above, and behind the robot
const THICK = 0.1;
const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0, ...extra });
const shaded = (m) => { m.castShadow = m.receiveShadow = true; return m; };
const box = (w, h, d, material, x = 0, y = 0, z = 0) => {
  const m = shaded(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material));
  m.position.set(x, y, z);
  return m;
};
const cylinder = (r, h, material, x = 0, y = 0, z = 0, top = r) => {
  const m = shaded(new THREE.Mesh(new THREE.CylinderGeometry(top, r, h, 48), material));
  m.position.set(x, y, z);
  return m;
};
// A block with rounded corners and soft edges, standing on y.
function soft(w, h, d, material, x = 0, y = 0, z = 0, r = 0.05) {
  const edge = Math.min(0.02, h / 3), a = w / 2 - edge, b = d / 2 - edge, k = Math.min(r, a * 0.98, b * 0.98);
  const s = new THREE.Shape();
  s.moveTo(-a + k, -b); s.lineTo(a - k, -b); s.quadraticCurveTo(a, -b, a, -b + k); s.lineTo(a, b - k); s.quadraticCurveTo(a, b, a - k, b);
  s.lineTo(-a + k, b); s.quadraticCurveTo(-a, b, -a, b - k); s.lineTo(-a, -b + k); s.quadraticCurveTo(-a, -b, -a + k, -b);
  const g = new THREE.ExtrudeGeometry(s, { depth: h - 2 * edge, bevelThickness: edge, bevelSize: edge, bevelSegments: 3, curveSegments: 5 });
  g.rotateX(-Math.PI / 2);
  const m = shaded(new THREE.Mesh(g, material));
  m.position.set(x, y + edge, z);
  return m;
}

// Each piece stands on the floor, w wide (x) and d deep (z), its back at -z.
const WOOD = '#c49a6a', LEGS = (w, d, h, g, material, thick = 0.05) => {
  for (const x of [-1, 1]) for (const z of [-1, 1]) g.add(box(thick, h, thick, material, x * (w / 2 - thick), h / 2, z * (d / 2 - thick)));
};
const FURNITURE = {
  sofa: (w, d, g) => {
    const cloth = mat('#7d8985', { roughness: 0.95 }), cushion = mat('#93a09b', { roughness: 0.95 });
    const arm = Math.min(0.19, w * 0.13), seats = Math.max(1, Math.round((w - 2 * arm) / 0.7)), one = (w - 2 * arm) / seats;
    LEGS(w, d, 0.1, g, mat('#6b4c30'));
    g.add(soft(w, 0.2, d, cloth, 0, 0.1), soft(w, 0.62, d * 0.24, cloth, 0, 0.12, -d * 0.38));
    for (const side of [-1, 1]) g.add(soft(arm, 0.44, d * 0.96, cloth, side * (w / 2 - arm / 2), 0.12, 0));
    for (let k = 0; k < seats; k++) {
      const x = -w / 2 + arm + (k + 0.5) * one;
      g.add(soft(one - 0.02, 0.15, d * 0.68, cushion, x, 0.29, d * 0.12), soft(one - 0.04, 0.34, 0.14, cushion, x, 0.42, -d * 0.2));
    }
  },
  bed: (w, d, g) => {
    const n = w > 1.25 ? 2 : 1, one = (w - 0.16) / n;
    g.add(soft(w, 0.24, d, mat('#a98560'), 0, 0.04), soft(w - 0.06, 0.2, d - 0.1, mat('#f4f3ef', { roughness: 0.95 }), 0, 0.27, 0.02, 0.09));
    g.add(soft(w, 0.85, 0.07, mat('#96734f'), 0, 0.04, -d / 2 + 0.03));
    g.add(soft(w - 0.02, 0.09, d * 0.6, mat('#a9b7c4', { roughness: 1 }), 0, 0.41, d * 0.19, 0.08), soft(w - 0.02, 0.1, d * 0.1, mat('#c3ced8', { roughness: 1 }), 0, 0.42, -d * 0.09, 0.04));
    for (let k = 0; k < n; k++) g.add(soft(one - 0.06, 0.12, d * 0.17, mat('#ffffff', { roughness: 1 }), -w / 2 + 0.08 + (k + 0.5) * one, 0.45, -d * 0.36, 0.08));
  },
  table: (w, d, g) => { const wood = mat(WOOD, { roughness: 0.55 }); g.add(soft(w, 0.04, d, wood, 0, 0.7, 0, 0.04)); LEGS(w, d, 0.7, g, wood, 0.055); },
  desk: (w, d, g) => {
    const wood = mat('#d3b48a', { roughness: 0.55 }), dark = mat('#26292a', { roughness: 0.4 });
    g.add(soft(w, 0.03, d, wood, 0, 0.71, 0, 0.02), soft(w * 0.44, 0.32, 0.03, dark, 0, 0.84, -d * 0.26, 0.01), box(0.05, 0.12, 0.05, dark, 0, 0.8, -d * 0.27), soft(0.2, 0.01, 0.14, dark, 0, 0.74, -d * 0.24));
    g.add(soft(w * 0.34, 0.015, d * 0.2, mat('#e8e9e7'), 0, 0.74, d * 0.08, 0.01));
    LEGS(w, d, 0.71, g, mat('#3a3d3c'), 0.035);
  },
  chair: (w, d, g) => {
    const wood = mat(WOOD, { roughness: 0.6 });
    g.add(soft(w, 0.04, d, wood, 0, 0.43), soft(w, 0.2, 0.03, wood, 0, 0.68, -d / 2 + 0.03));
    LEGS(w, d, 0.43, g, wood, 0.035);
    for (const x of [-1, 1]) g.add(box(0.035, 0.45, 0.035, wood, x * (w / 2 - 0.035), 0.67, -d / 2 + 0.03));
  },
  cabinet: (w, d, g) => {
    g.add(soft(w, 0.82, d, mat('#e4e0d6', { roughness: 0.5 }), 0, 0.06, 0, 0.012), box(w - 0.06, 0.08, d - 0.06, mat('#3a3d3c'), 0, 0.04), box(0.006, 0.76, 0.004, mat('#77736a'), 0, 0.47, d / 2));
    for (const side of [-1, 1]) g.add(box(0.012, 0.16, 0.02, mat('#33302a', { metalness: 0.6, roughness: 0.4 }), side * 0.05, 0.55, d / 2 + 0.01));
  },
  plant: (w, d, g) => {
    const r = Math.min(w, d) / 2;
    g.add(cylinder(r * 0.42, 0.3, mat('#b46a45', { roughness: 0.9 }), 0, 0.15, 0, r * 0.6), cylinder(r * 0.55, 0.01, mat('#4b3a2c'), 0, 0.295));
    const leaf = new THREE.Shape(); leaf.moveTo(0, 0); leaf.quadraticCurveTo(0.35, 0.4, 0, 1); leaf.quadraticCurveTo(-0.35, 0.4, 0, 0);
    for (let k = 0; k < 16; k++) {
      const m = shaded(new THREE.Mesh(new THREE.ShapeGeometry(leaf, 6), mat(k % 3 ? '#5e8a55' : '#79a368', { side: THREE.DoubleSide, roughness: 0.6 })));
      const long = r * (1.1 + ((k * 7) % 5) * 0.16);
      m.scale.set(long, long * 1.35, 1);
      m.rotation.order = 'YXZ';
      m.rotation.set(0.25 + ((k * 5) % 7) * 0.13, k * 2.4, 0);
      m.position.y = 0.29;
      g.add(m);
    }
  },
  rug: (w, d, g) => { [['#a8604a', 0], ['#d8b48c', 0.18], ['#a8604a', 0.26]].forEach(([c, less], i) => { const m = box(w - less, 0.01, d - less, mat(c, { roughness: 1 }), 0, 0.006 + i * 0.002); m.castShadow = false; g.add(m); }); },
  appliance: (w, d, g) => {
    const white = mat('#eceeeb', { roughness: 0.35 }), dark = mat('#1f2223', { roughness: 0.15 });
    g.add(soft(w, 0.85, d, white, 0, 0, 0, 0.012), box(w * 0.86, 0.006, d * 0.75, dark, 0, 0.853, -d * 0.04), box(w * 0.8, 0.42, 0.008, dark, 0, 0.36, d / 2 + 0.002), box(w * 0.8, 0.018, 0.03, mat('#9a9fa0', { metalness: 1, roughness: 0.3 }), 0, 0.62, d / 2 + 0.02));
    for (const x of [-0.3, -0.1, 0.1, 0.3]) g.add(cylinder(0.018, 0.02, mat('#55595a'), x * w, 0.75, d / 2 + 0.008).rotateX(Math.PI / 2));
  },
  box: (w, d, g) => { g.add(box(w, 0.42, d, mat('#c6a172', { roughness: 0.95 }), 0, 0.21), box(w + 0.002, 0.422, 0.055, mat('#dcc79e'), 0, 0.211)); },
};

// A name that stands in the air over its room: ink with a white rim, no plate.
function label(text) {
  const c = document.createElement('canvas'), g = c.getContext('2d'), font = '700 54px "Sofia Sans Semi Condensed", sans-serif';
  g.font = font;
  c.width = Math.ceil(g.measureText(text).width) + 28;
  c.height = 72;
  Object.assign(g, { font, textAlign: 'center', textBaseline: 'middle', lineJoin: 'round', lineWidth: 12, strokeStyle: '#ffffffd9', fillStyle: '#1c1f1e' });
  g.strokeText(text, c.width / 2, 38);
  g.fillText(text, c.width / 2, 38);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, sizeAttenuation: false }));
  sprite.material.map.colorSpace = THREE.SRGBColorSpace;
  sprite.userData.shape = c.width / c.height;
  sprite.renderOrder = 5;  // over furniture turned to glass, too
  return sprite;
}

function robotModel() {
  const g = new THREE.Group(), R = 0.175;
  const turned = (points, material) => shaded(new THREE.Mesh(new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), 72), material));
  const silver = mat('#c3c7c9', { metalness: 0.95, roughness: 0.28 }), gloss = new THREE.MeshPhysicalMaterial({ color: '#f4f5f3', roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.08 });
  g.add(turned([[0.02, 0.012], [0.15, 0.012], [0.166, 0.022], [0.169, 0.07], [0.02, 0.075]], mat('#2a2d2e', { roughness: 0.6 })));
  g.add(turned([[0.166, 0.03], [R, 0.034], [R + 0.001, 0.07], [0.172, 0.08], [0.165, 0.082]], silver));
  g.add(turned([[0.166, 0.078], [0.165, 0.086], [0.158, 0.09], [0.1, 0.0915]], gloss));
  // The lid carries the same drawing as the map and the big button.
  const lid = document.createElement('canvas');
  lid.width = lid.height = 1024;
  const c = lid.getContext('2d');
  c.translate(512, 512);
  c.scale(1, -1);
  drawRobot(c, 512 / 0.94, 0, { flat: true });
  const picture = new THREE.CanvasTexture(lid);
  picture.colorSpace = THREE.SRGBColorSpace;
  picture.anisotropy = 8;
  const face = gloss.clone();
  face.color.set('#ffffff');
  face.map = picture;
  const top = new THREE.Mesh(new THREE.CircleGeometry(R * 0.94, 72), face);
  top.rotation.x = -Math.PI / 2;
  top.position.y = 0.0916;
  top.receiveShadow = true;
  g.add(top, cylinder(0.0118, 0.008, new THREE.MeshPhysicalMaterial({ color: '#0c0e0f', roughness: 0.05, clearcoat: 1 }), 0.0953, 0.0945));
  for (const side of [-1, 1]) g.add(box(0.006, 0.05, 0.01, mat('#2a2d2e'), 0.008, 0.055, side * 0.174));  // where the bumper ends
  const brush = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const arm = new THREE.Group();
    arm.add(box(0.085, 0.004, 0.006, mat('#4a4e4f'), 0.042));
    arm.rotation.y = (i * Math.PI * 2) / 3;
    brush.add(arm);
  }
  brush.position.set(0.1, 0.01, 0.115);
  g.add(brush);
  g.userData = { brush };
  return g;
}

function dockModel() {
  const g = new THREE.Group();
  g.add(soft(0.105, 0.03, 0.15, mat('#1f2222', { roughness: 0.5 }), 0.022, 0, 0, 0.012), box(0.03, 0.07, 0.13, mat('#1f2222'), -0.02, 0.05));
  g.add(soft(0.082, 0.05, 0.176, mat('#f4f5f3', { roughness: 0.25 }), -0.034, 0.075, 0, 0.03));
  for (const z of [-0.028, 0.028]) g.add(box(0.014, 0.006, 0.012, mat('#c9a84e', { metalness: 1, roughness: 0.3 }), 0.055, 0.032, z));
  return g;
}

// Light from a bright ceiling and two windows, for the gloss of the robot.
function daylight(renderer) {
  const room = new THREE.Scene();
  room.add(new THREE.Mesh(new THREE.BoxGeometry(10, 6, 10), new THREE.MeshBasicMaterial({ color: '#c4c6c1', side: THREE.BackSide })));
  const lamp = (w, h, d, x, y, z, power) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: new THREE.Color(power, power, power) })); m.position.set(x, y, z); room.add(m); };
  lamp(7, 0.1, 7, 0, 2.9, 0, 1.6);
  lamp(0.1, 3, 2.4, -4.9, 0.8, -1.6, 7);
  lamp(0.1, 3, 2.4, -4.9, 0.8, 1.6, 7);
  const maker = new THREE.PMREMGenerator(renderer);
  const { texture } = maker.fromScene(room, 0.03);
  maker.dispose();
  return texture;
}

// The walls around the floor, one metre high: their faces, and their cut tops.
function wallGeometry(loops) {
  const faces = [], tops = [];
  for (const mm of loops) {
    const p = mm.map(([x, y]) => [x / 1000, y / 1000]), n = p.length;
    const normal = p.map(([x, y], i) => { const [a, b] = p[(i + 1) % n], l = Math.hypot(a - x, b - y) || 1; return [(b - y) / l, -(a - x) / l]; });  // away from the floor
    const outer = p.map(([x, y], i) => {
      const [a, b] = normal[(i + n - 1) % n], [c, d] = normal[i], f = THICK / Math.max(0.35, 1 + a * c + b * d);
      return [x + (a + c) * f, y + (b + d) * f];
    });
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, [a, b, c, d] = [p[i], p[j], outer[j], outer[i]];
      const up = ([x, y], h) => [x, h, -y];
      // Seen from the floor, from outside, and from above.
      faces.push(up(b, 0), up(a, 0), up(a, 1), up(b, 0), up(a, 1), up(b, 1));
      faces.push(up(d, 0), up(c, 0), up(c, 1), up(d, 0), up(c, 1), up(d, 1));
      tops.push(up(a, 1), up(d, 1), up(c, 1), up(a, 1), up(c, 1), up(b, 1));
    }
  }
  return [faces, tops].map((list) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(list.flat(), 3));
    g.computeVertexNormals();
    return g;
  });
}

export class SolidMap {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.scene3 = new THREE.Scene();
    this.scene3.environment = daylight(this.renderer);
    this.scene3.environmentIntensity = 0.85;
    this.camera = new THREE.PerspectiveCamera(48, 1, 0.05, 80);
    this.sun = new THREE.DirectionalLight('#fff9ef', 1.5);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.02;
    this.sun.shadow.radius = 4;
    this.scene3.add(this.sun, this.sun.target);
    // The table the model of the home stands on: only its shadow is seen.
    const table = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.ShadowMaterial({ opacity: 0.16 }));
    table.rotation.x = -Math.PI / 2;
    table.position.y = -0.05;
    table.receiveShadow = true;
    this.home = new THREE.Group();
    this.zones = new THREE.Group();
    this.robot = robotModel();
    this.robot.visible = false;
    this.scene3.add(table, this.home, this.zones, this.robot);
    this.mode = 'chase';
    this.orbit = { theta: -0.5, phi: 0.7, radius: 5, x: 0, z: 0 };
    this.look = new THREE.Vector3();
    this.tall = LOW;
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

  // As tall on every screen, whatever the height of the view.
  // Names may not lie over each other, over the words at the top, or over the
  // robot: the nearer room wins.
  names(chase, W, H) {
    this.camera.updateMatrixWorld();
    const taken = [], sprites = this.home.children.filter((o) => o.isSprite);
    for (const s of sprites.sort((a, b) => a.position.distanceTo(this.camera.position) - b.position.distanceTo(this.camera.position))) {
      const p = s.position.clone().project(this.camera), x = ((p.x + 1) / 2) * W, y = ((1 - p.y) / 2) * H, wide = 13 * s.userData.shape + 4;
      s.visible = p.z < 1 && x > wide && x < W - wide && y > (this.data.clear ?? 0) + 34 && y < H - 14 && !(chase && s.position.distanceTo(this.robot.position) < 1.2)
        && !taken.some((t) => Math.abs(t.x - x) < t.wide + wide && Math.abs(t.y - y) < 24);
      if (s.visible) taken.push({ x, y, wide });
    }
  }

  sizeLabels() {
    const H = this.canvas.clientHeight || 400;
    const tall = (26 * 2 * Math.tan((this.camera.fov * Math.PI) / 360)) / H;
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
    const { map } = data;
    const key = map?.key ?? '';
    if (key !== this.key) { this.key = key; this.build(map); }
    const marks = JSON.stringify([data.areas, data.spot, [...(data.selected ?? [])]]);
    if (marks !== this.marks) {
      this.marks = marks;
      this.drop(this.zones);
      const all = [...(data.areas ?? [])];
      if (data.spot) all.push({ x0: data.spot.x - 600, y0: data.spot.y - 600, x1: data.spot.x + 600, y1: data.spot.y + 600 });
      for (const z of all) this.zones.add(this.slab(z, 0.06, '#ffd21f', 0.5));
    }
    if (this.floor && (this.floor.set(data.floor) || this.tinted !== marks)) { this.tinted = marks; this.lay(data.selected); }
  }

  // The floor's picture, with the chosen rooms in yellow, onto the floor.
  lay(selected) {
    const { canvas, map, rooms } = this.floor, g = this.sheet.getContext('2d');
    g.globalCompositeOperation = 'source-over';
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.drawImage(canvas, 0, 0);
    if (selected?.size && map.labels) {
      g.globalCompositeOperation = 'multiply';
      g.save();
      this.floor.place(g);
      g.clip(this.inside, 'evenodd');
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.fillStyle = '#ffd21f';
      for (const [n, path] of rooms) if (selected.has(n)) g.fill(path);
      g.restore();
    }
    this.texture.needsUpdate = true;
  }

  slab(z, height, color, opacity) {
    const m = new THREE.Mesh(new THREE.BoxGeometry((z.x1 - z.x0) / 1000, height, (z.y1 - z.y0) / 1000),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
    m.position.set((z.x0 + z.x1) / 2000, height / 2, -(z.y0 + z.y1) / 2000);
    m.add(new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry), new THREE.LineBasicMaterial({ color })));
    return m;
  }

  build(map) {
    this.drop(this.home);
    this.floor = this.walls = null;
    if (!map) return;
    const metres = map.cell / 1000, w = map.w * metres, h = map.h * metres;
    const { walls, things } = shape(map);
    const xs = walls.flat().map((p) => p[0] / 1000), ys = walls.flat().map((p) => p[1] / 1000);
    const [x0, x1, y0, y1] = xs.length ? [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)] : [map.left / 1000, map.left / 1000 + w, map.top / 1000, map.top / 1000 + h];
    const cx = (x0 + x1) / 2, cz = -(y0 + y1) / 2, wide = x1 - x0, deep = y1 - y0;
    this.centre = { x: cx, z: cz, wide, deep };
    if (map.id !== this.mapId) { this.mapId = map.id; this.fresh = true; Object.assign(this.orbit, { x: cx, z: cz }); }

    this.floor = new Floor(map);
    this.sheet = document.createElement('canvas');
    this.sheet.width = this.floor.canvas.width;
    this.sheet.height = this.floor.canvas.height;
    this.inside = new Path2D();
    for (const loop of [...walls, ...things]) { loop.forEach(([x, y], i) => (i ? this.inside.lineTo(x, y) : this.inside.moveTo(x, y))); this.inside.closePath(); }
    this.tinted = null;
    this.texture = new THREE.CanvasTexture(this.sheet);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat('#ffffff', { map: this.texture, alphaTest: 0.5, roughness: 0.55 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(map.left / 1000 + w / 2, 0, -(map.top / 1000 + h / 2));
    ground.receiveShadow = true;
    this.home.add(ground);

    const [faces, tops] = wallGeometry(walls);
    this.walls = new THREE.Group();
    this.walls.add(shaded(new THREE.Mesh(faces, mat('#f1efe9', { side: THREE.DoubleSide, roughness: 0.95 }))), new THREE.Mesh(tops, mat('#3a3d3a', { side: THREE.DoubleSide, roughness: 1 })));
    if (!map.labels) this.walls.children[1].material.color.set('#9b9f99');
    this.walls.userData.most = map.labels ? 1 : 0.12;  // while it is being mapped, only a rim
    this.home.add(this.walls);

    // What stands there but has no name: plain blocks, unless furniture was put there.
    for (const loop of things) {
      const s = new THREE.Shape(loop.map(([x, y]) => new THREE.Vector2(x / 1000, y / 1000)));
      const g = new THREE.ExtrudeGeometry(s, { depth: 0.2, bevelThickness: 0.012, bevelSize: 0.012, bevelOffset: -0.012, bevelSegments: 2 });
      g.rotateX(-Math.PI / 2);
      this.home.add(shaded(new THREE.Mesh(g, mat('#d3d4cf', { roughness: 0.9 }))));
    }
    for (const f of map.furniture ?? []) {
      const piece = new THREE.Group();
      FURNITURE[f.type]?.(f.w / 1000, f.d / 1000, piece);
      piece.position.set(f.x / 1000, 0, -f.y / 1000);
      piece.rotation.y = (f.angle * Math.PI) / 180;
      piece.userData = { piece: f, seen: 1 };
      this.home.add(piece);
    }
    const along = (l) => ({
      length: Math.hypot(l.x1 - l.x0, l.y1 - l.y0) / 1000, angle: Math.atan2(l.y1 - l.y0, l.x1 - l.x0),
      x: (l.x0 + l.x1) / 2000, z: -(l.y0 + l.y1) / 2000,
    });
    for (const d of map.doors ?? []) {
      const { length, angle } = along(d), wood = mat('#8f6238', { roughness: 0.6 });
      const hinge = new THREE.Group();
      hinge.position.set(d.x0 / 1000, 0, -d.y0 / 1000);
      const turn = angle + (d.closed ? 0 : Math.PI / 2);
      hinge.rotation.y = turn;
      hinge.userData = { piece: { type: 'door', x: d.x0 + 500 * length * Math.cos(turn), y: d.y0 + 500 * length * Math.sin(turn), w: length * 1000, d: 45, angle: (turn * 180) / Math.PI }, seen: 1 };
      hinge.add(box(length, 0.7, 0.045, wood, length / 2, 0.355));
      for (const side of [-1, 1]) hinge.add(cylinder(0.02, 0.03, mat('#c9a84e', { metalness: 1, roughness: 0.3 }), length - 0.08, 0.38, side * 0.035).rotateX(Math.PI / 2));
      this.home.add(hinge);
    }
    for (const l of map.walls ?? []) {  // barrier tape between two posts
      const { length, angle, x, z } = along(l);
      const c = document.createElement('canvas'), g = c.getContext('2d');
      c.width = Math.max(32, Math.round(length * 10) * 32); c.height = 16;
      for (let k = 0; k * 16 < c.width; k++) { g.fillStyle = k % 2 ? '#ffffff' : '#d3301f'; g.fillRect(k * 16, 0, 16, 16); }
      const picture = new THREE.CanvasTexture(c);
      picture.colorSpace = THREE.SRGBColorSpace;
      const band = box(length, 0.06, 0.006, mat('#ffffff', { map: picture }), x, 0.2, z);
      band.rotation.y = angle;
      this.home.add(band);
      for (const [px, py] of [[l.x0, l.y0], [l.x1, l.y1]]) this.home.add(cylinder(0.012, 0.25, mat('#55595a'), px / 1000, 0.125, -py / 1000));
    }
    for (const z of map.noGo ?? []) this.home.add(this.slab(z, 0.1, '#d3301f', 0.3));
    for (const z of map.noMop ?? []) this.home.add(this.slab(z, 0.02, '#1f74b8', 0.3));
    if (map.dock) {
      const dock = dockModel();
      dock.position.set(map.dock.x / 1000, 0, -map.dock.y / 1000);
      dock.rotation.y = (map.dock.heading * Math.PI) / 180;
      this.home.add(dock);
    }
    const signs = map.rooms?.length ? signsOf(map) : null;
    for (const room of map.rooms ?? []) {
      const sprite = label(room.shown ?? room.name);
      const at = signs.get(room.id) ?? room.at;
      sprite.position.set(at.x / 1000, 0.5, -at.y / 1000);
      this.home.add(sprite);
    }
    this.sizeLabels();
    // One sun over the whole home, its shadows as sharp as its size allows.
    const reach = Math.max(wide, deep) * 0.75 + 0.5;
    this.sun.position.set(cx - reach * 0.55, reach * 1.5, cz - reach * 0.6);
    this.sun.target.position.set(cx, 0, cz);
    Object.assign(this.sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 0.1, far: reach * 4 });
    this.sun.shadow.camera.updateProjectionMatrix();
  }

  // How far back from a place one can go, up to `most`, before meeting a wall.
  behind(from, ahead, most) {
    const map = this.data.map;
    if (!map) return most;
    const [ax, ay] = [from.x * 1000, -from.z * 1000], [dx, dy] = [-ahead.x * 1000, ahead.z * 1000];
    let free = most;
    for (const loop of shape(map).walls) {
      for (let i = 0; i < loop.length; i++) {
        const [px, py] = loop[i], [qx, qy] = loop[(i + 1) % loop.length], ex = qx - px, ey = qy - py, cross = dx * ey - dy * ex;
        if (Math.abs(cross) < 1e-6) continue;
        const t = ((px - ax) * ey - (py - ay) * ex) / cross, u = ((px - ax) * dy - (py - ay) * dx) / cross;
        if (t > 0 && t < free && u >= 0 && u <= 1) free = t;
      }
    }
    return Math.max(0.25, free === most ? most : free - 0.08);
  }

  // Furniture and doors between the camera and the robot, or over it, becomes glass.
  fade(chase, glide) {
    const from = this.camera.position, to = this.robot.position;
    for (const o of this.home.children) {
      const f = o.userData.piece;
      if (!f || f.type === 'rug') continue;
      let inWay = false;
      if (chase) {
        const a = (-f.angle * Math.PI) / 180, near = f.type === 'door' ? 260 : 120;
        for (let t = 0; t <= 1 && !inWay; t += 0.1) {
          const dx = (from.x + (to.x - from.x) * t) * 1000 - f.x, dy = -(from.z + (to.z - from.z) * t) * 1000 - f.y;
          inWay = Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) < f.w / 2 + near && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) < f.d / 2 + near;
        }
      }
      const seen = o.userData.seen + ((inWay ? 0.12 : 1) - o.userData.seen) * glide;
      if (Math.abs(seen - o.userData.seen) < 0.004) continue;
      o.userData.seen = seen;
      o.traverse(({ material: m }) => {
        if (!m) return;
        if (m.transparent !== seen < 0.99) { m.transparent = seen < 0.99; m.needsUpdate = true; }  // or it stays solid
        Object.assign(m, { opacity: seen, depthWrite: seen > 0.6 });
      });
    }
  }

  draw(seconds) {
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight;
    if (!W || !H) return;
    const size = this.renderer.getSize(new THREE.Vector2());
    if (size.x !== W || size.y !== H) {
      this.renderer.setSize(W, H, false);
      this.camera.aspect = W / H;
      this.camera.fov = W < H * 1.15 ? 58 : 46;
      this.camera.updateProjectionMatrix();
      this.sizeLabels();
    }
    const { robot, cleaning } = this.data;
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
      if (cleaning) this.robot.userData.brush.rotation.y -= seconds * 14;
    }
    const eye = new THREE.Vector3(), aim = new THREE.Vector3();
    const o = this.orbit, centre = this.centre ?? { x: 0, z: 0, wide: 3, deep: 3 };
    // How far away the whole home fits into the picture.
    const half = Math.tan((this.camera.fov * Math.PI) / 360);
    const whole = Math.max((centre.wide / 2 + 0.3) / (half * this.camera.aspect), (centre.deep / 2 + 0.5) / half);
    if (this.fresh) { this.fresh = false; o.radius = Math.min(24, whole * 1.12); }
    const chase = this.mode === 'chase' && ahead;
    if (chase) {
      // A wall behind the robot would hide it: come nearer and higher.
      const back = this.behind(this.robot.position, ahead, 1.05), near = 1 - back / 1.05;
      aim.copy(this.robot.position).addScaledVector(ahead, 0.55 * (1 - near)).setY(0.08);
      eye.copy(this.robot.position).addScaledVector(ahead, -back).setY(0.66 + near * 0.75);
    } else if (this.mode === 'top') {
      aim.set(centre.x, 0, centre.z);
      eye.set(centre.x, whole + 0.3, centre.z + 0.001);
    } else {
      aim.set(o.x, 0, o.z);
      eye.set(o.x + o.radius * Math.sin(o.phi) * Math.sin(o.theta), o.radius * Math.cos(o.phi), o.z + o.radius * Math.sin(o.phi) * Math.cos(o.theta));
    }
    const glide = Math.min(1, seconds * 5);
    if (!this.placed) { this.camera.position.copy(eye); this.look.copy(aim); this.placed = true; }
    this.camera.position.lerp(eye, glide);
    this.look.lerp(aim, chase ? Math.min(1, seconds * 12) : glide);  // never let it out of sight
    this.tall += ((chase ? TALL : LOW) - this.tall) * glide;
    if (this.walls) this.walls.scale.y = this.tall * this.walls.userData.most;
    this.fade(chase, glide);
    this.camera.lookAt(this.look);
    this.names(chase, W, H);
    this.renderer.render(this.scene3, this.camera);
  }
}
