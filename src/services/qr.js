/**
 * 极简 QR 生成器（自实现，零依赖）
 *
 * 只做一件事：把一段 ASCII 文本（分享链接）编码成可扫描的二维码矩阵。
 * 为了把代码量和出错面压到最小，参数全部固定：
 *   · Version 6（41×41），纠错等级 M，Byte 模式，Mask 固定 0
 *   · 数据容量 106 字节（108 个数据码字 - 模式/长度头），足够容纳本站分享链接
 * 超出容量时抛错，由调用方降级为「复制链接」，绝不错码。
 *
 * 说明：任何 mask 都是合法 QR，固定 mask 0 只是省掉 penalty 选优，
 * 不影响扫描；scanner 会从格式信息里读到「M + mask0」。
 *
 * 参考：ISO/IEC 18004 编码流程（GF(256) RS 纠错、interleave、zigzag 布点、格式信息 BCH）。
 */

const VERSION = 6;
const SIZE = VERSION * 4 + 17; // 41
const TOTAL_CODEWORDS = 172;
const DATA_CODEWORDS = 108;
const EC_PER_BLOCK = 16;
const NUM_BLOCKS = 4;
const DATA_PER_BLOCK = 27; // 4 × 27 = 108
const ALIGN_POS = [6, 34];
const MAX_BYTES = 106;

/* ---------------- GF(256) 与 Reed-Solomon ---------------- */
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(function initGF() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();

const gmul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

/** 生成 n 次 RS 生成多项式，系数按「高次在前」排列，首项为 1 */
function rsGenPoly(n) {
  let g = [1];
  for (let i = 0; i < n; i++) {
    const a = EXP[i];
    const ng = new Array(g.length + 1).fill(0);
    for (let k = 0; k < g.length; k++) {
      ng[k] ^= g[k];
      ng[k + 1] ^= gmul(g[k], a);
    }
    g = ng;
  }
  return g;
}

/** 计算 data（高次在前）除以生成多项式的余式，返回 n 个纠错码字（高次在前） */
function rsEncode(data, n) {
  const gen = rsGenPoly(n);
  const buf = data.concat(new Array(n).fill(0));
  const m = data.length;
  for (let i = 0; i < m; i++) {
    const coef = buf[i];
    if (coef !== 0) {
      for (let j = 0; j <= n; j++) buf[i + j] ^= gmul(gen[j], coef);
    }
  }
  return buf.slice(m, m + n);
}

/* ---------------- 格式信息（BCH 15,5） ---------------- */
function bitLength(v) {
  let n = 0;
  while (v !== 0) {
    n++;
    v >>>= 1;
  }
  return n;
}
function getBCHTypeInfo(data) {
  let d = data << 10;
  while (bitLength(d) - bitLength(0x537) >= 0) {
    d ^= 0x537 << (bitLength(d) - bitLength(0x537));
  }
  return ((data << 10) | d) ^ 0x5412;
}
// M 的格式位是 00，mask0 是 000 → data=0 → 格式信息 = 0x5412
const FORMAT_BITS = getBCHTypeInfo(0);

/* ---------------- 数据码字 ---------------- */
function buildDataBytes(bytes) {
  const bits = [];
  const put = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  put(4, 4); // Byte mode 指示符
  put(bytes.length, 8); // Version < 10，长度 8 bit
  for (const b of bytes) put(b & 0xff, 8);

  const totalBits = DATA_CODEWORDS * 8;
  let remain = totalBits - bits.length;
  for (let i = 0; i < Math.min(4, remain); i++) bits.push(0); // 终止符 ≤4 个 0
  while (bits.length % 8 !== 0) bits.push(0); // 补齐到字节
  const padBytes = [0xec, 0x11];
  let pi = 0;
  while (bits.length < totalBits) {
    put(padBytes[pi % 2], 8);
    pi++;
  }

  const out = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
    out.push(v);
  }
  return out;
}

/** 数据分块 + 纠错 + 交织，返回 172 个码字 */
function buildCodewords(bytes) {
  const data = buildDataBytes(bytes);
  const blocks = [];
  for (let b = 0; b < NUM_BLOCKS; b++) {
    const chunk = data.slice(b * DATA_PER_BLOCK, (b + 1) * DATA_PER_BLOCK);
    blocks.push({ data: chunk, ecc: rsEncode(chunk, EC_PER_BLOCK) });
  }
  const cw = [];
  for (let i = 0; i < DATA_PER_BLOCK; i++) {
    for (let b = 0; b < NUM_BLOCKS; b++) cw.push(blocks[b].data[i]);
  }
  for (let i = 0; i < EC_PER_BLOCK; i++) {
    for (let b = 0; b < NUM_BLOCKS; b++) cw.push(blocks[b].ecc[i]);
  }
  return cw; // 172
}

/* ---------------- 矩阵布点 ---------------- */
function makeEnv() {
  const m = Array.from({ length: SIZE }, () => new Array(SIZE).fill(null));
  const reserved = Array.from({ length: SIZE }, () => new Array(SIZE).fill(false));
  return { m, reserved };
}
function setCel(env, r, c, dark) {
  if (r < 0 || r >= SIZE || c < 0 || c >= SIZE) return;
  env.m[r][c] = dark ? 1 : 0;
  env.reserved[r][c] = true;
}

function placeFinder(env, r0, c0) {
  for (let dr = -1; dr <= 7; dr++) {
    for (let dc = -1; dc <= 7; dc++) {
      const dark =
        (dr >= 0 && dr <= 6 && (dc === 0 || dc === 6)) ||
        (dc >= 0 && dc <= 6 && (dr === 0 || dr === 6)) ||
        (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4);
      setCel(env, r0 + dr, c0 + dc, dark);
    }
  }
}

function placeTiming(env) {
  for (let i = 8; i < SIZE - 8; i++) {
    if (env.m[i][6] === null) setCel(env, i, 6, i % 2 === 0);
    if (env.m[6][i] === null) setCel(env, 6, i, i % 2 === 0);
  }
}

function placeAlignment(env) {
  for (const row of ALIGN_POS) {
    for (const col of ALIGN_POS) {
      if (env.m[row][col] !== null) continue; // 跳过与定位图案重叠的位置
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setCel(env, row + dr, col + dc, dark);
        }
      }
    }
  }
}

function placeFormat(env, bits) {
  // 第一份：左上角竖排 + 横排；第二份：左下角竖排 + 右上角横排
  for (let i = 0; i < 15; i++) {
    const dark = ((bits >> i) & 1) === 1;
    let r, c;
    if (i < 6) {
      r = i;
      c = 8;
    } else if (i < 8) {
      r = i + 1;
      c = 8;
    } else {
      r = SIZE - 15 + i;
      c = 8;
    }
    setCel(env, r, c, dark);
  }
  for (let i = 0; i < 15; i++) {
    const dark = ((bits >> i) & 1) === 1;
    let r, c;
    if (i < 8) {
      r = 8;
      c = SIZE - i - 1;
    } else if (i < 9) {
      r = 8;
      c = 15 - i - 1 + 1;
    } else {
      r = 8;
      c = 15 - i - 1;
    }
    setCel(env, r, c, dark);
  }
  // 固定暗模块
  setCel(env, SIZE - 8, 8, true);
}

function mapData(env, codewords) {
  let inc = -1;
  let row = SIZE - 1;
  let bitIndex = 7;
  let byteIndex = 0;
  for (let col = SIZE - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (;;) {
      for (let c = 0; c < 2; c++) {
        const cc = col - c;
        if (env.m[row][cc] === null && !env.reserved[row][cc]) {
          let dark = false;
          if (byteIndex < codewords.length) {
            dark = ((codewords[byteIndex] >>> bitIndex) & 1) === 1;
          }
          const mask = (row + cc) % 2 === 0; // mask 0
          if (mask) dark = !dark;
          env.m[row][cc] = dark ? 1 : 0;
          bitIndex--;
          if (bitIndex === -1) {
            byteIndex++;
            bitIndex = 7;
          }
        }
      }
      row += inc;
      if (row < 0 || row >= SIZE) {
        row -= inc;
        inc = -inc;
        break;
      }
    }
  }
}

function buildMatrix(text) {
  const bytes = Array.from(new TextEncoder().encode(text));
  if (bytes.length > MAX_BYTES) {
    throw new Error(`内容过长（${bytes.length} 字节，上限 ${MAX_BYTES}）`);
  }
  const codewords = buildCodewords(bytes);

  const env = makeEnv();
  placeFinder(env, 0, 0);
  placeFinder(env, SIZE - 7, 0);
  placeFinder(env, 0, SIZE - 7);
  placeAlignment(env);
  placeTiming(env);
  // 先占位格式区（值随意，随后覆写），避免数据被写进格式区
  placeFormat(env, 0);
  mapData(env, codewords);
  // 写入真实格式信息（M + mask0 = 0x5412）
  placeFormat(env, FORMAT_BITS);

  return env.m.map((row) => row.map((v) => (v === 1 ? 1 : 0)));
}

/* ---------------- 对外 API ---------------- */
export const QR_SIZE = SIZE;
export const QR_CAPACITY = MAX_BYTES;

/** 返回 41×41 的 0/1 矩阵（1=深色）；内容超长时抛错 */
export function qrMatrix(text) {
  return buildMatrix(String(text));
}

/**
 * 把二维码画到 canvas 上（含白色静区）。
 * @returns {boolean} 是否绘制成功（文本超长等失败时返回 false）
 */
export function drawQr(canvas, text, { pixelSize = 180, margin = 4 } = {}) {
  let matrix;
  try {
    matrix = buildMatrix(String(text));
  } catch {
    return false;
  }
  const modules = SIZE + margin * 2;
  const scale = Math.max(2, Math.floor(pixelSize / modules));
  const dim = modules * scale;
  canvas.width = dim;
  canvas.height = dim;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, dim, dim);
  ctx.fillStyle = '#0b1711';
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      if (matrix[r][c]) {
        ctx.fillRect((c + margin) * scale, (r + margin) * scale, scale, scale);
      }
    }
  }
  return true;
}

/** 返回功能图案占位矩阵（true=非数据区），供测试复现布点 */
function reservedLayout() {
  const env = makeEnv();
  placeFinder(env, 0, 0);
  placeFinder(env, SIZE - 7, 0);
  placeFinder(env, 0, SIZE - 7);
  placeAlignment(env);
  placeTiming(env);
  placeFormat(env, 0);
  return env.reserved;
}

/* 供单元测试使用的内部实现（勿在 UI 中调用） */
export const __internals = {
  SIZE,
  DATA_CODEWORDS,
  reservedLayout,
  DATA_PER_BLOCK,
  NUM_BLOCKS,
  EC_PER_BLOCK,
  FORMAT_BITS,
  rsEncode,
  rsGenPoly,
  buildDataBytes,
  buildCodewords,
  gmul
};
