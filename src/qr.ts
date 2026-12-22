/*
 * A QR code encoder for one kind of code: byte mode, error correction level
 * M, versions 1 to 10, which hold up to 213 bytes. An otpauth:// address is
 * about 100 to 150 bytes. It follows ISO/IEC 18004. It has no imports, so it
 * runs on the server and in the browser.
 */

/* For each version at level M: the error correction codewords in each block, and the data codewords of each block. */
const BLOCKS: { ec: number; data: number[] }[] = [
  { ec: 0, data: [] },
  { ec: 10, data: [16] },
  { ec: 16, data: [28] },
  { ec: 26, data: [44] },
  { ec: 18, data: [32, 32] },
  { ec: 24, data: [43, 43] },
  { ec: 16, data: [27, 27, 27, 27] },
  { ec: 18, data: [31, 31, 31, 31] },
  { ec: 22, data: [38, 38, 39, 39] },
  { ec: 22, data: [36, 36, 36, 37, 37] },
  { ec: 26, data: [43, 43, 43, 43, 44] },
];

/* The centers of the alignment patterns of each version, on both axes. */
const ALIGNMENT: number[][] = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

export const QR_MAX_BYTES = 213;

/* Multiplies two elements of GF(256) with the QR polynomial 0x11D. */
function multiply(x: number, y: number): number {
  let z = 0;

  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }

  return z;
}

/* The Reed-Solomon generator polynomial of a degree, without its leading 1. */
function generator(degree: number): number[] {
  const result: number[] = new Array(degree).fill(0);
  let root = 1;

  result[degree - 1] = 1;

  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = multiply(result[j], root);

      if (j + 1 < degree) {
        result[j] ^= result[j + 1];
      }
    }

    root = multiply(root, 2);
  }

  return result;
}

/* The error correction codewords of one block of data. */
function errorCorrection(data: number[], divisor: number[]): number[] {
  const result: number[] = new Array(divisor.length).fill(0);

  for (const byte of data) {
    const factor = byte ^ (result.shift() as number);

    result.push(0);

    for (let i = 0; i < divisor.length; i++) {
      result[i] ^= multiply(divisor[i], factor);
    }
  }

  return result;
}

/* The smallest version whose data codewords hold this many bytes. */
function versionFor(byteCount: number): number {
  for (let version = 1; version < BLOCKS.length; version++) {
    const capacity = BLOCKS[version].data.reduce((sum, n) => sum + n, 0);
    const headerBits = 4 + (version < 10 ? 8 : 16);

    if (headerBits + byteCount * 8 <= capacity * 8) {
      return version;
    }
  }

  throw new Error(`A QR code at level M, version 10, holds at most ${QR_MAX_BYTES} bytes.`);
}

/* The data codewords: the mode, the count, the bytes, a terminator and padding. */
function dataCodewords(bytes: number[], version: number): number[] {
  const capacity = BLOCKS[version].data.reduce((sum, n) => sum + n, 0);
  const bits: number[] = [];

  const append = (value: number, length: number): void => {
    for (let i = length - 1; i >= 0; i--) {
      bits.push((value >>> i) & 1);
    }
  };

  append(4, 4);
  append(bytes.length, version < 10 ? 8 : 16);

  for (const byte of bytes) {
    append(byte, 8);
  }

  append(0, Math.min(4, capacity * 8 - bits.length));
  append(0, (8 - (bits.length % 8)) % 8);

  for (let pad = 0xec; bits.length < capacity * 8; pad ^= 0xec ^ 0x11) {
    append(pad, 8);
  }

  const codewords: number[] = [];

  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;

    for (let j = 0; j < 8; j++) {
      byte = (byte << 1) | bits[i + j];
    }

    codewords.push(byte);
  }

  return codewords;
}

/* Splits the data into blocks, adds error correction to each, and interleaves them. */
function interleave(data: number[], version: number): number[] {
  const spec = BLOCKS[version];
  const divisor = generator(spec.ec);
  const blocks: number[][] = [];
  const corrections: number[][] = [];
  let offset = 0;

  for (const length of spec.data) {
    const block = data.slice(offset, offset + length);

    blocks.push(block);
    corrections.push(errorCorrection(block, divisor));
    offset += length;
  }

  const result: number[] = [];
  const longest = Math.max(...spec.data);

  for (let i = 0; i < longest; i++) {
    for (const block of blocks) {
      if (i < block.length) {
        result.push(block[i]);
      }
    }
  }

  for (let i = 0; i < spec.ec; i++) {
    for (const correction of corrections) {
      result.push(correction[i]);
    }
  }

  return result;
}

/* A square of modules. `fixed` marks the modules that are not data. */
interface Grid {
  size: number;
  dark: boolean[][];
  fixed: boolean[][];
}

function newGrid(size: number): Grid {
  const dark: boolean[][] = [];
  const fixed: boolean[][] = [];

  for (let y = 0; y < size; y++) {
    dark.push(new Array(size).fill(false));
    fixed.push(new Array(size).fill(false));
  }

  return { size, dark, fixed };
}

function setFixed(grid: Grid, x: number, y: number, dark: boolean): void {
  grid.dark[y][x] = dark;
  grid.fixed[y][x] = true;
}

function drawFinder(grid: Grid, cx: number, cy: number): void {
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx;
      const y = cy + dy;
      const distance = Math.max(Math.abs(dx), Math.abs(dy));

      if (x >= 0 && x < grid.size && y >= 0 && y < grid.size) {
        setFixed(grid, x, y, distance !== 2 && distance !== 4);
      }
    }
  }
}

function drawAlignment(grid: Grid, cx: number, cy: number): void {
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      setFixed(grid, cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }
}

/* The 15 format bits: level M and the mask, with their BCH code. Two copies. */
function drawFormat(grid: Grid, mask: number): void {
  const size = grid.size;
  const data = mask;
  let remainder = data;

  for (let i = 0; i < 10; i++) {
    remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
  }

  const bits = ((data << 10) | remainder) ^ 0x5412;
  const bit = (i: number): boolean => ((bits >>> i) & 1) !== 0;

  for (let i = 0; i <= 5; i++) {
    setFixed(grid, 8, i, bit(i));
  }

  setFixed(grid, 8, 7, bit(6));
  setFixed(grid, 8, 8, bit(7));
  setFixed(grid, 7, 8, bit(8));

  for (let i = 9; i < 15; i++) {
    setFixed(grid, 14 - i, 8, bit(i));
  }

  for (let i = 0; i < 8; i++) {
    setFixed(grid, size - 1 - i, 8, bit(i));
  }

  for (let i = 8; i < 15; i++) {
    setFixed(grid, 8, size - 15 + i, bit(i));
  }

  setFixed(grid, 8, size - 8, true);
}

/* The 18 version bits, drawn twice, for version 7 and up. */
function drawVersion(grid: Grid, version: number): void {
  if (version < 7) {
    return;
  }

  let remainder = version;

  for (let i = 0; i < 12; i++) {
    remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25);
  }

  const bits = (version << 12) | remainder;

  for (let i = 0; i < 18; i++) {
    const dark = ((bits >>> i) & 1) !== 0;
    const a = grid.size - 11 + (i % 3);
    const b = Math.floor(i / 3);

    setFixed(grid, a, b, dark);
    setFixed(grid, b, a, dark);
  }
}

function drawFixedPatterns(grid: Grid, version: number): void {
  const size = grid.size;

  for (let i = 0; i < size; i++) {
    setFixed(grid, 6, i, i % 2 === 0);
    setFixed(grid, i, 6, i % 2 === 0);
  }

  drawFinder(grid, 3, 3);
  drawFinder(grid, size - 4, 3);
  drawFinder(grid, 3, size - 4);

  const centers = ALIGNMENT[version];
  const last = centers.length - 1;

  for (let i = 0; i < centers.length; i++) {
    for (let j = 0; j < centers.length; j++) {
      const onFinder = (i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0);

      if (!onFinder) {
        drawAlignment(grid, centers[i], centers[j]);
      }
    }
  }

  drawFormat(grid, 0);
  drawVersion(grid, version);
}

/* Places the codewords in the zigzag of two-module columns, from the bottom right. */
function drawCodewords(grid: Grid, codewords: number[]): void {
  const size = grid.size;
  let i = 0;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) {
      right = 5;
    }

    for (let vertical = 0; vertical < size; vertical++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vertical : vertical;

        if (!grid.fixed[y][x] && i < codewords.length * 8) {
          grid.dark[y][x] = ((codewords[i >>> 3] >>> (7 - (i & 7))) & 1) !== 0;
          i++;
        }
      }
    }
  }
}

function maskHits(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0:
      return (x + y) % 2 === 0;

    case 1:
      return y % 2 === 0;

    case 2:
      return x % 3 === 0;

    case 3:
      return (x + y) % 3 === 0;

    case 4:
      return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;

    case 5:
      return ((x * y) % 2) + ((x * y) % 3) === 0;

    case 6:
      return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;

    default:
      return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
  }
}

/* Flips the data modules a mask selects. Applying it twice undoes it. */
function applyMask(grid: Grid, mask: number): void {
  for (let y = 0; y < grid.size; y++) {
    for (let x = 0; x < grid.size; x++) {
      if (!grid.fixed[y][x] && maskHits(mask, x, y)) {
        grid.dark[y][x] = !grid.dark[y][x];
      }
    }
  }
}

/* The penalty of runs and finder-like patterns in one row or column. */
function linePenalty(line: boolean[]): number {
  let penalty = 0;
  let run = 1;

  for (let i = 1; i <= line.length; i++) {
    if (i < line.length && line[i] === line[i - 1]) {
      run++;
    } else {
      if (run >= 5) {
        penalty += run - 2;
      }

      run = 1;
    }
  }

  // Dark, light, 3 dark, light, dark, with 4 light modules on either side.
  const before = [false, false, false, false, true, false, true, true, true, false, true];
  const after = [true, false, true, true, true, false, true, false, false, false, false];

  for (let i = 0; i + 11 <= line.length; i++) {
    let matchesBefore = true;
    let matchesAfter = true;

    for (let j = 0; j < 11; j++) {
      matchesBefore = matchesBefore && line[i + j] === before[j];
      matchesAfter = matchesAfter && line[i + j] === after[j];
    }

    if (matchesBefore) {
      penalty += 40;
    }

    if (matchesAfter) {
      penalty += 40;
    }
  }

  return penalty;
}

/* The penalty score of a masked grid. The mask with the lowest score is used. */
function penaltyOf(grid: Grid): number {
  const size = grid.size;
  let penalty = 0;
  let darkCount = 0;

  for (let y = 0; y < size; y++) {
    penalty += linePenalty(grid.dark[y]);
  }

  for (let x = 0; x < size; x++) {
    const column: boolean[] = [];

    for (let y = 0; y < size; y++) {
      column.push(grid.dark[y][x]);

      if (grid.dark[y][x]) {
        darkCount++;
      }
    }

    penalty += linePenalty(column);
  }

  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const color = grid.dark[y][x];

      if (color === grid.dark[y][x + 1] && color === grid.dark[y + 1][x] && color === grid.dark[y + 1][x + 1]) {
        penalty += 3;
      }
    }
  }

  const total = size * size;
  const steps = Math.ceil(Math.abs(darkCount * 20 - total * 10) / total) - 1;

  return penalty + Math.max(steps, 0) * 10;
}

/* The UTF-8 bytes of a text. */
function utf8(text: string): number[] {
  const bytes: number[] = [];

  for (const char of text) {
    const code = char.codePointAt(0) as number;

    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >>> 6), 0x80 | (code & 63));
    } else if (code < 0x10000) {
      bytes.push(0xe0 | (code >>> 12), 0x80 | ((code >>> 6) & 63), 0x80 | (code & 63));
    } else {
      bytes.push(0xf0 | (code >>> 18), 0x80 | ((code >>> 12) & 63), 0x80 | ((code >>> 6) & 63), 0x80 | (code & 63));
    }
  }

  return bytes;
}

/**
 * The QR code of a text as rows of modules, top to bottom. Each row is a
 * string with "1" for a dark module and "0" for a light one. The text is
 * stored as UTF-8 bytes at error correction level M. A text over 213 bytes
 * throws.
 */
export function qrRows(text: string): string[] {
  const bytes = utf8(text);
  const version = versionFor(bytes.length);
  const grid = newGrid(version * 4 + 17);

  drawFixedPatterns(grid, version);
  drawCodewords(grid, interleave(dataCodewords(bytes, version), version));

  let best = 0;
  let lowest = Infinity;

  for (let mask = 0; mask < 8; mask++) {
    applyMask(grid, mask);
    drawFormat(grid, mask);

    const penalty = penaltyOf(grid);

    if (penalty < lowest) {
      best = mask;
      lowest = penalty;
    }

    applyMask(grid, mask);
  }

  applyMask(grid, best);
  drawFormat(grid, best);

  return grid.dark.map((row) => row.map((dark) => (dark ? "1" : "0")).join(""));
}

/**
 * The SVG path of a QR code: one square per dark module, with a quiet zone
 * of `margin` modules around the code. The viewBox that fits it is
 * `0 0 n n` with n = rows.length + 2 * margin.
 */
export function qrPath(rows: string[], margin: number = 4): string {
  const parts: string[] = [];

  for (let y = 0; y < rows.length; y++) {
    for (let x = 0; x < rows[y].length; x++) {
      if (rows[y][x] === "1") {
        parts.push(`M${x + margin},${y + margin}h1v1h-1z`);
      }
    }
  }

  return parts.join("");
}
