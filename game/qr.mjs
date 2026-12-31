// A QR code, as much of one as a web address needs: bytes, the lowest error
// correction, versions 1 to 5 (up to 106 bytes), which are each a single block.
const SIZES = [[19, 7], [34, 10], [55, 15], [80, 20], [108, 26]];  // [data, check] bytes

// Multiplying in GF(256), the arithmetic the check bytes are worked out in.
function times(a, b) {
  let r = 0;
  for (let i = 7; i >= 0; i--) r = (r << 1) ^ ((r >> 7) * 0x11d) ^ (((b >> i) & 1) * a);
  return r;
}

// Reed-Solomon: what is left after dividing by (x - 1)(x - 2)(x - 4)...
function checkBytes(data, count) {
  const divisor = new Array(count).fill(0);
  divisor[count - 1] = 1;
  for (let i = 0, root = 1; i < count; i++, root = times(root, 2)) {
    for (let j = 0; j < count; j++) divisor[j] = times(divisor[j], root) ^ (divisor[j + 1] ?? 0);
  }
  const rest = new Array(count).fill(0);
  for (const byte of data) {
    const factor = byte ^ rest.shift();
    rest.push(0);
    divisor.forEach((d, i) => { rest[i] ^= times(d, factor); });
  }
  return rest;
}

// The code as rows of "1" (dark) and "0", without the light border around it.
export function qr(text) {
  const bytes = [...Buffer.from(text, 'utf8')];
  const version = SIZES.findIndex(([room]) => bytes.length <= room - 2) + 1;
  if (!version) throw new Error('too long for this QR code');
  const [room, check] = SIZES[version - 1];

  // 0100 ("bytes follow"), how many, the bytes, 0000 ("that was all"), filling.
  const bin = (n) => n.toString(2).padStart(8, '0');
  const data = `0100${bin(bytes.length)}${bytes.map(bin).join('')}0000`.match(/.{8}/g).map((b) => parseInt(b, 2));
  for (let i = 0; data.length < room; i++) data.push(i % 2 ? 0x11 : 0xec);
  const all = [...data, ...checkBytes(data, check)];

  const size = 17 + 4 * version;
  const cells = Array.from({ length: size }, () => new Array(size).fill(null));  // null: free for data
  const set = (x, y, dark) => { if (x >= 0 && y >= 0 && x < size && y < size) cells[y][x] = dark; };
  const square = (cx, cy, reach, dark) => {
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) set(cx + dx, cy + dy, dark(Math.max(Math.abs(dx), Math.abs(dy))));
    }
  };

  // The three corner marks, the dotted lines between them, the small fourth mark.
  for (const [x, y] of [[3, 3], [size - 4, 3], [3, size - 4]]) square(x, y, 4, (ring) => ring !== 2 && ring !== 4);
  for (let i = 8; i < size - 8; i++) { set(i, 6, i % 2 === 0); set(6, i, i % 2 === 0); }
  if (version > 1) square(size - 7, size - 7, 2, (ring) => ring !== 1);

  // Which correction and mask (here: low, mask 0), written twice.
  let rest = 0b01000;
  for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >> 9) * 0x537);
  const format = ((0b01000 << 10) | rest) ^ 0x5412;
  const bit = (i) => ((format >> i) & 1) === 1;
  for (let i = 0; i < 6; i++) set(8, i, bit(i));
  set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
  set(8, size - 8, true);

  // The data goes up and down in columns two wide, from the right, flipped
  // where x + y is even (the mask).
  let at = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;  // that column is a dotted line
    const upward = ((right + 1) & 2) === 0;
    for (let step = 0; step < size; step++) {
      const y = upward ? size - 1 - step : step;
      for (const x of [right, right - 1]) {
        if (cells[y][x] !== null) continue;
        const one = at < all.length * 8 && ((all[at >> 3] >> (7 - (at & 7))) & 1) === 1;
        cells[y][x] = one !== ((x + y) % 2 === 0);
        at++;
      }
    }
  }
  return cells.map((row) => row.map((dark) => (dark ? '1' : '0')).join(''));
}
