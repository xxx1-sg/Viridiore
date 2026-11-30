import test from 'node:test';
import assert from 'node:assert/strict';
import { qrMatrix, QR_SIZE, __internals } from '../src/services/qr.js';

const {
  SIZE,
  DATA_CODEWORDS,
  DATA_PER_BLOCK,
  NUM_BLOCKS,
  EC_PER_BLOCK,
  FORMAT_BITS,
  rsEncode,
  buildDataBytes,
  gmul,
  reservedLayout
} = __internals;

test('格式信息：纠错 M + mask0 应为 0x5412', () => {
  assert.equal(FORMAT_BITS, 0x5412);
});

test('矩阵尺寸与定位 / 定时图案正确', () => {
  const m = qrMatrix('https://example.com/');
  assert.equal(m.length, 41);
  assert.equal(QR_SIZE, 41);
  // 左上定位图案：四角深、内环白、中心 3×3 深
  assert.equal(m[0][0], 1);
  assert.equal(m[0][6], 1);
  assert.equal(m[6][0], 1);
  assert.equal(m[6][6], 1);
  assert.equal(m[1][1], 0);
  assert.equal(m[3][3], 1);
  // 定时图案 row6：i=8 偶→深，i=9 奇→浅
  assert.equal(m[6][8], 1);
  assert.equal(m[6][9], 0);
});

test('Reed-Solomon：每个块的码字多项式能被生成多项式整除', () => {
  const bytes = Array.from(new TextEncoder().encode('hello 晓山青 qr test 1234567890'));
  const data = buildDataBytes(bytes);
  assert.equal(data.length, DATA_CODEWORDS);
  for (let b = 0; b < NUM_BLOCKS; b++) {
    const chunk = data.slice(b * DATA_PER_BLOCK, (b + 1) * DATA_PER_BLOCK);
    const ecc = rsEncode(chunk, EC_PER_BLOCK);
    const full = chunk.concat(ecc); // 高次在前
    for (let k = 0; k < EC_PER_BLOCK; k++) {
      let x = 1;
      for (let t = 0; t < k; t++) x = gmul(x, 2); // α^k
      let y = 0;
      for (const co of full) y = gmul(y, x) ^ co; // Horner
      assert.equal(y, 0, `block ${b} 在 α^${k} 处不为 0`);
    }
  }
});

test('从矩阵回读码字并还原原始文本（布点 / 掩码 / 交织一致）', () => {
  const text = 'https://xxx1-sg.github.io/Viridiore/app/#/c?m=wutong&d=20261101&k=1';
  const m = qrMatrix(text);
  const reserved = reservedLayout();

  const bits = [];
  let inc = -1;
  let row = SIZE - 1;
  for (let col = SIZE - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (;;) {
      for (let c = 0; c < 2; c++) {
        const cc = col - c;
        if (!reserved[row][cc]) {
          let bit = m[row][cc];
          if ((row + cc) % 2 === 0) bit ^= 1; // 去 mask0
          bits.push(bit);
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
  assert.equal(bits.length, 172 * 8 + 7); // 数据+纠错 + 7 个 remainder bit

  const cws = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
    cws.push(v);
  }
  assert.equal(cws.length, 172);

  // 反交织拿回数据码字
  const data = new Array(DATA_CODEWORDS).fill(0);
  let p = 0;
  for (let i = 0; i < DATA_PER_BLOCK; i++) {
    for (let b = 0; b < NUM_BLOCKS; b++) data[b * DATA_PER_BLOCK + i] = cws[p++];
  }

  // 解析 bitstream：mode(4)=4 + len(8) + bytes
  const bitAt = (idx) => (data[idx >> 3] >> (7 - (idx & 7))) & 1;
  let idx = 0;
  const readBits = (n) => {
    let v = 0;
    for (let i = 0; i < n; i++) v = (v << 1) | bitAt(idx++);
    return v;
  };
  assert.equal(readBits(4), 4); // Byte 模式
  const len = readBits(8);
  const out = [];
  for (let i = 0; i < len; i++) out.push(readBits(8));
  assert.equal(new TextDecoder().decode(Uint8Array.from(out)), text);
});

test('超长内容抛错（不产出错码）', () => {
  assert.throws(() => qrMatrix('x'.repeat(200)));
});
