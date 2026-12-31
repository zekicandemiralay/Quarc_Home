// Things seen from above, drawn in millimetres with y up: the robot, its dock,
// furniture and doors. The same drawings serve the map, the big robot on the
// controls, the lid of the 3D robot and the furniture palette.

const round = (c, x, y, w, h, r) => { c.beginPath(); c.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2)); };
const disc = (c, x, y, r) => { c.beginPath(); c.arc(x, y, r, 0, 7); };
function blend(c, x0, y0, x1, y1, stops) {
  const g = c.createLinearGradient(x0, y0, x1, y1);
  stops.forEach((s, i) => g.addColorStop(i / (stops.length - 1), s));
  return g;
}

// The white disc with its silver rim, the button plate, the camera behind it
// and the seam of the lid. Its front is at `heading` degrees; R is its radius.
// flat: only the marks, for a model that is lit by itself. small: a dot on a map.
export function drawRobot(c, R, heading = 0, { flat = false, small = false } = {}) {
  if (flat) { c.fillStyle = '#f2f3f1'; c.fillRect(-R, -R, 2 * R, 2 * R); }
  else {
    disc(c, 0, 0, R);
    c.fillStyle = blend(c, -R, R, R, -R, ['#fbfbfb', '#b9bdbe', '#eceeee', '#8b9092', '#c9cccd']);
    c.fill();
    disc(c, 0, 0, R * 0.95);
    c.fillStyle = '#767b7d';
    c.fill();
    disc(c, 0, 0, R * 0.935);
    const lid = c.createRadialGradient(-R * 0.35, R * 0.45, R * 0.1, 0, 0, R);
    lid.addColorStop(0, '#ffffff'); lid.addColorStop(0.65, '#f3f4f2'); lid.addColorStop(1, '#d9dcd9');
    c.fillStyle = lid;
    c.fill();
    if (!small) {  // a window mirrored in the gloss
      c.save();
      c.clip();
      c.rotate(0.5);
      c.fillStyle = blend(c, 0, R, 0, -R * 0.2, ['#ffffffd9', '#ffffff00']);
      c.fillRect(-R * 0.75, -R * 0.1, R * 0.42, R * 1.1);
      c.fillRect(-R * 0.26, -R * 0.1, R * 0.16, R * 1.1);
      c.restore();
    }
  }
  c.save();
  c.rotate((heading * Math.PI) / 180);
  if (small) {  // too small for the plate: the camera says where the front is
    disc(c, R * 0.52, 0, R * 0.23);
    c.fillStyle = '#26292a';
    c.fill();
    c.restore();
    return;
  }
  c.lineCap = 'round';
  c.lineWidth = R * 0.012;
  c.strokeStyle = '#8f9493';
  const across = Math.sqrt(0.93 ** 2 - 0.42 ** 2) * R;
  c.beginPath(); c.moveTo(R * 0.42, -across); c.lineTo(R * 0.42, across); c.stroke();
  if (!flat) {  // where the bumper ends, at both sides
    c.strokeStyle = '#4a4e4f';
    c.lineWidth = R * 0.03;
    for (const side of [-1, 1]) { c.beginPath(); c.moveTo(R * 0.06, side * R * 0.95); c.lineTo(R * 0.03, side * R); c.stroke(); }
  }
  round(c, R * 0.65, -R * 0.065, R * 0.23, R * 0.13, R * 0.065);
  c.fillStyle = blend(c, R * 0.65, 0, R * 0.88, 0, ['#a4a9ab', '#bcc0c1']);
  c.fill();
  c.strokeStyle = '#4d5253';
  c.lineWidth = R * 0.012;
  c.beginPath(); c.arc(R * 0.82, 0, R * 0.024, 0.5, 5.8); c.moveTo(R * 0.825, 0); c.lineTo(R * 0.85, 0); c.stroke();
  c.beginPath();  // the little house
  [[0.685, -0.02], [0.715, -0.02], [0.715, -0.033], [0.745, 0], [0.715, 0.033], [0.715, 0.02], [0.685, 0.02]].forEach(([x, y], i) => (i ? c.lineTo(x * R, y * R) : c.moveTo(x * R, y * R)));
  c.closePath(); c.stroke();
  disc(c, R * 0.545, 0, R * 0.07); c.fillStyle = '#17191a'; c.fill();
  disc(c, R * 0.545, 0, R * 0.045); c.strokeStyle = '#4a5054'; c.lineWidth = R * 0.01; c.stroke();
  disc(c, R * 0.545, 0, R * 0.018); c.fillStyle = '#59626a'; c.fill();
  disc(c, R * 0.34, 0, R * 0.01); c.fillStyle = '#303334'; c.fill();
  c.restore();
}

// The dock, its open side at `heading`: a white block on a black foot.
export function drawDock(c, heading) {
  c.save();
  c.rotate((heading * Math.PI) / 180);
  round(c, -30, -75, 105, 150, 14); c.fillStyle = '#1f2222'; c.fill();
  c.fillStyle = '#b79a4a';
  for (const y of [-34, 22]) c.fillRect(48, y, 14, 12);
  round(c, -75, -88, 82, 176, 30); c.fillStyle = blend(c, -75, 0, 7, 0, ['#ffffff', '#e3e5e2']); c.fill();
  c.strokeStyle = '#9a9e9b'; c.lineWidth = 5; c.stroke();
  c.restore();
}

// ── Furniture: w wide (x), d deep (y), its back at the top ─────────────────
const EDGE = '#2a272359';
const solid = (c, fill, x, y, w, h, r = 20, edge = EDGE) => {
  round(c, x, y, w, h, r); c.fillStyle = fill; c.fill();
  if (edge) { c.strokeStyle = edge; c.lineWidth = 9; c.stroke(); }
};
function grain(c, x, y, w, h) {
  c.save();
  c.beginPath(); c.rect(x, y, w, h); c.clip();
  c.strokeStyle = '#5b3b1c26'; c.lineWidth = 7;
  for (let k = 1; k < h / 70; k++) { const at = y + k * 70; c.beginPath(); c.moveTo(x, at); c.bezierCurveTo(x + w * 0.3, at + 24, x + w * 0.6, at - 24, x + w, at); c.stroke(); }
  c.restore();
}
const DRAW = {
  sofa(c, w, d) {
    solid(c, '#77837f', -w / 2, -d / 2, w, d, 90);
    solid(c, '#84918c', -w / 2 + 20, d * 0.22, w - 40, d * 0.26, 60, null);
    const arm = Math.min(190, w * 0.13), seats = Math.max(1, Math.round((w - 2 * arm) / 700)), one = (w - 2 * arm) / seats;
    for (let k = 0; k < seats; k++) solid(c, '#98a5a0', -w / 2 + arm + k * one + 8, -d * 0.44, one - 16, d * 0.64, 55);
  },
  bed(c, w, d) {
    solid(c, '#a98560', -w / 2, -d / 2, w, d, 40);
    solid(c, '#f4f3ef', -w / 2 + 40, -d / 2 + 30, w - 80, d - 110, 50);
    const n = w > 1250 ? 2 : 1, one = (w - 160) / n;
    for (let k = 0; k < n; k++) solid(c, '#ffffff', -w / 2 + 80 + k * one + 25, d / 2 - 80 - d * 0.19, one - 50, d * 0.17, 70);
    solid(c, '#a9b7c4', -w / 2 + 30, -d / 2 + 20, w - 60, d * 0.6, 50);
    solid(c, '#c3ced8', -w / 2 + 30, -d / 2 + 20 + d * 0.5, w - 60, d * 0.1, 20, null);
  },
  table(c, w, d) { solid(c, '#c79c6b', -w / 2, -d / 2, w, d, 36); grain(c, -w / 2, -d / 2, w, d); },
  desk(c, w, d) {
    solid(c, '#d3b48a', -w / 2, -d / 2, w, d, 20); grain(c, -w / 2, -d / 2, w, d);
    solid(c, '#2b2e2f', -w * 0.22, d * 0.2, w * 0.44, 45, 14, null);
    solid(c, '#e8e9e7', -w * 0.17, -d * 0.18, w * 0.34, d * 0.2, 14);
    solid(c, '#e8e9e7', w * 0.22, -d * 0.14, 60, 95, 30);
  },
  chair(c, w, d) { solid(c, '#c79c6b', -w / 2, -d / 2, w, d, 70); solid(c, '#a67c4e', -w / 2, d / 2 - 75, w, 75, 34); },
  cabinet(c, w, d) {
    solid(c, '#d9d4c9', -w / 2, -d / 2, w, d, 12);
    c.strokeStyle = '#2a272340'; c.lineWidth = 8;
    c.beginPath(); c.moveTo(-w / 2, -d / 2 + 45); c.lineTo(w / 2, -d / 2 + 45); c.moveTo(0, -d / 2); c.lineTo(0, -d / 2 + 45); c.stroke();
  },
  plant(c, w, d) {
    const r = Math.min(w, d) / 2;
    disc(c, 0, 0, r * 0.62); c.fillStyle = '#b46a45'; c.fill();
    disc(c, 0, 0, r * 0.5); c.fillStyle = '#4b3a2c'; c.fill();
    for (let k = 0; k < 9; k++) {
      c.save(); c.rotate(k * 0.698 + 0.2);
      const long = r * (k % 2 ? 1 : 0.82);
      c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(long * 0.5, long * 0.42, long, 0); c.quadraticCurveTo(long * 0.5, -long * 0.42, 0, 0);
      c.fillStyle = k % 2 ? '#5e8a55' : '#79a368'; c.fill();
      c.strokeStyle = '#35553055'; c.lineWidth = 6; c.beginPath(); c.moveTo(0, 0); c.lineTo(long * 0.9, 0); c.stroke();
      c.restore();
    }
  },
  rug(c, w, d) {
    c.strokeStyle = '#d9cdb8'; c.lineWidth = 12;
    for (let y = -d / 2 + 20; y < d / 2; y += 45) for (const s of [-1, 1]) { c.beginPath(); c.moveTo((s * w) / 2, y); c.lineTo(s * (w / 2 + 50), y); c.stroke(); }
    solid(c, '#a8604a', -w / 2, -d / 2, w, d, 10);
    solid(c, '#d8b48c', -w / 2 + 90, -d / 2 + 90, w - 180, d - 180, 0, null);
    solid(c, '#a8604a', -w / 2 + 130, -d / 2 + 130, w - 260, d - 260, 0, null);
  },
  appliance(c, w, d) {  // a stove
    solid(c, '#e6e7e4', -w / 2, -d / 2, w, d, 24);
    solid(c, '#2b2e2f', -w * 0.43, -d * 0.32, w * 0.86, d * 0.75, 20, null);
    c.strokeStyle = '#8b9092'; c.lineWidth = 10;
    for (const [x, y, r] of [[-0.2, 0.22, 0.13], [0.2, 0.22, 0.16], [-0.2, -0.12, 0.16], [0.2, -0.12, 0.13]]) { disc(c, x * w, y * d, r * Math.min(w, d)); c.stroke(); }
    for (const x of [-0.3, -0.1, 0.1, 0.3]) { disc(c, x * w, -d * 0.42, 16); c.fillStyle = '#6d7272'; c.fill(); }
  },
  box(c, w, d) {
    solid(c, '#c6a172', -w / 2, -d / 2, w, d, 6);
    c.fillStyle = '#e3cfa9a6'; c.fillRect(-w / 2, -28, w, 56);
    c.strokeStyle = '#2a272340'; c.lineWidth = 7; c.beginPath(); c.moveTo(-w / 2, 0); c.lineTo(w / 2, 0); c.stroke();
  },
};
export function drawFurniture(c, { type, w, d, angle = 0 }) {
  c.save();
  c.rotate((angle * Math.PI) / 180);
  if (type !== 'rug') {  // its shadow, to the lower right whichever way it stands
    const a = (-angle * Math.PI) / 180, [x, y] = [45, -55];
    c.fillStyle = '#2b201440';
    round(c, -w / 2 + x * Math.cos(a) - y * Math.sin(a), -d / 2 + x * Math.sin(a) + y * Math.cos(a), w, d, type === 'plant' ? w : 60);
    c.fill();
  }
  DRAW[type]?.(c, w, d);
  c.restore();
}

// A small picture of a piece, for the palette.
export function pictureOf(type, [w, d], size = 88) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d'), k = (size * 0.84) / Math.max(w, d);
  g.translate(size / 2, size / 2);
  g.scale(k, -k);
  drawFurniture(g, { type, w, d });
  return c.toDataURL();
}

// A door as on a plan: the leaf, and the way it swings when it is open.
export function drawDoor(c, d) {
  const length = Math.hypot(d.x1 - d.x0, d.y1 - d.y0);
  c.save();
  c.translate(d.x0, d.y0);
  c.rotate(Math.atan2(d.y1 - d.y0, d.x1 - d.x0));
  c.fillStyle = '#efe9dc';
  c.fillRect(0, -50, length, 100);
  if (!d.closed) {
    c.strokeStyle = '#2b2d2c8c'; c.lineWidth = 12;
    c.beginPath(); c.arc(0, 0, length, 0, Math.PI / 2); c.stroke();
    c.rotate(Math.PI / 2);
  }
  c.fillStyle = '#8a5a30'; c.strokeStyle = '#3d2614'; c.lineWidth = 8;
  c.beginPath(); c.rect(0, -32, length, 64); c.fill(); c.stroke();
  disc(c, length - 80, 0, 20); c.fillStyle = '#e3c877'; c.fill();
  c.restore();
}
