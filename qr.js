// مولّد QR حقيقي صغير، مكتوب لهاد المشروع — بلا مكتبة وبلا CDN وبلا إنترنت.
// Byte mode, error correction level M, versions 1-10 (حتى ~213 بايت).
// الاستعمال: drawQr(canvas, "https://...") — كيرسم QR قابل للسكان مع quiet zone.
"use strict";

(function (global) {
  const ECC_PER_BLOCK_M = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
  const NUM_BLOCKS_M = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
  const REMAINDER_BITS = [0, 7, 7, 7, 7, 0, 0, 0, 0, 0, 0];

  // ---------- Galois field GF(256), primitive 0x11D ----------
  const GF_EXP = new Array(512), GF_LOG = new Array(256);
  (function () {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x; GF_LOG[x] = i;
      x <<= 1; if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
  })();
  const gfMul = (a, b) => (a && b) ? GF_EXP[GF_LOG[a] + GF_LOG[b]] : 0;

  function rsDivisor(degree) {
    const result = new Array(degree).fill(0);
    result[degree - 1] = 1;
    let root = 1;
    for (let i = 0; i < degree; i++) {
      for (let j = 0; j < result.length; j++) {
        result[j] = gfMul(result[j], root);
        if (j + 1 < result.length) result[j] ^= result[j + 1];
      }
      root = gfMul(root, 0x02);
    }
    return result;
  }
  function rsRemainder(data, divisor) {
    const result = new Array(divisor.length).fill(0);
    for (const b of data) {
      const factor = b ^ result.shift();
      result.push(0);
      divisor.forEach((coef, i) => { result[i] ^= gfMul(coef, factor); });
    }
    return result;
  }

  // ---------- سعة النسخة ----------
  function rawDataModules(ver) {
    let result = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      const numAlign = Math.floor(ver / 7) + 2;
      result -= (25 * numAlign - 10) * numAlign - 55;
      if (ver >= 7) result -= 36;
    }
    return result;
  }
  const dataCodewords = (ver) =>
    Math.floor(rawDataModules(ver) / 8) - ECC_PER_BLOCK_M[ver] * NUM_BLOCKS_M[ver];
  const capacityBits = (ver) => dataCodewords(ver) * 8;

  function utf8Bytes(text) {
    if (typeof TextEncoder !== "undefined") return Array.from(new TextEncoder().encode(text));
    return Array.from(unescape(encodeURIComponent(text)), (c) => c.charCodeAt(0));
  }

  // ---------- بناء codewords ----------
  function buildDataCodewords(bytes, ver) {
    const bits = [];
    const push = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    push(0x4, 4);                                   // byte mode
    push(bytes.length, ver <= 9 ? 8 : 16);          // length
    bytes.forEach((b) => push(b, 8));
    const cap = capacityBits(ver);
    push(0, Math.min(4, cap - bits.length));        // terminator
    while (bits.length % 8) bits.push(0);
    for (let pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) push(pad, 8);
    const out = [];
    for (let i = 0; i < bits.length; i += 8)
      out.push(bits.slice(i, i + 8).reduce((a, bit) => (a << 1) | bit, 0));
    return out;
  }

  function addEccAndInterleave(data, ver) {
    const numBlocks = NUM_BLOCKS_M[ver], eccLen = ECC_PER_BLOCK_M[ver];
    const total = Math.floor(rawDataModules(ver) / 8);
    const shortLen = Math.floor(total / numBlocks);
    const longBlocks = total % numBlocks;
    const divisor = rsDivisor(eccLen);
    const blocks = [];
    let k = 0;
    for (let i = 0; i < numBlocks; i++) {
      const datLen = shortLen - eccLen + (i >= numBlocks - longBlocks ? 1 : 0);
      const block = data.slice(k, k + datLen); k += datLen;
      blocks.push(block.concat(rsRemainder(block, divisor)));
    }
    const result = [];
    const maxLen = Math.max(...blocks.map((b) => b.length));
    for (let i = 0; i < maxLen; i++)
      blocks.forEach((b, j) => {
        // في البلوكات القصيرة، كلمة البيانات الأخيرة الناقصة كتتخطى
        if (i !== shortLen - eccLen || j >= numBlocks - longBlocks) {
          if (i < b.length) result.push(b[i]);
        }
      });
    return result;
  }

  // ---------- المصفوفة ----------
  function alignmentPositions(ver, size) {
    if (ver === 1) return [];
    const num = Math.floor(ver / 7) + 2;
    const step = Math.ceil((ver * 4 + 4) / (num * 2 - 2)) * 2;
    const result = [6];
    for (let pos = size - 7; result.length < num; pos -= step) result.splice(1, 0, pos);
    return result;
  }

  function buildMatrix(ver, codewords, mask) {
    const size = ver * 4 + 17;
    const modules = Array.from({ length: size }, () => new Array(size).fill(false));
    const isFunc = Array.from({ length: size }, () => new Array(size).fill(false));
    const set = (x, y, dark) => {
      if (0 <= x && x < size && 0 <= y && y < size) { modules[y][x] = dark; isFunc[y][x] = true; }
    };

    // Timing
    for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    // Finder patterns + separators
    const finder = (cx, cy) => {
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, dist !== 2 && dist !== 4);
      }
    };
    finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
    // Alignment patterns
    const align = alignmentPositions(ver, size);
    align.forEach((ay, i) => align.forEach((ax, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === align.length - 1) ||
          (i === align.length - 1 && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++)
        set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }));
    // Format reserve + dark module
    for (let i = 0; i <= 5; i++) set(8, i, true);
    set(8, 7, true); set(8, 8, true); set(7, 8, true);
    for (let i = 9; i < 15; i++) set(14 - i, 8, true);
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, true);
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, true);
    set(8, size - 8, true);
    // Version info
    if (ver >= 7) {
      let rem = ver;
      for (let i = 0; i < 12; i++) rem = (rem << 1) ^ (((rem >>> 11) & 1) * 0x1f25);
      const bits = (ver << 12) | rem;
      for (let i = 0; i < 18; i++) {
        const dark = ((bits >>> i) & 1) !== 0;
        set(size - 11 + (i % 3), Math.floor(i / 3), dark);
        set(Math.floor(i / 3), size - 11 + (i % 3), dark);
      }
    }

    // Data placement (zigzag)
    const maskBit = (x, y) => {
      switch (mask) {
        case 0: return (x + y) % 2 === 0;
        case 1: return y % 2 === 0;
        case 2: return x % 3 === 0;
        case 3: return (x + y) % 3 === 0;
        case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
        case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
        case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
        case 7: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
      }
    };
    let bitIndex = 0;
    const totalBits = codewords.length * 8 + REMAINDER_BITS[ver];
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? size - 1 - vert : vert;
          if (!isFunc[y][x] && bitIndex < totalBits) {
            let dark = false;
            if (bitIndex < codewords.length * 8)
              dark = ((codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1) !== 0;
            if (maskBit(x, y)) dark = !dark;
            modules[y][x] = dark;
            bitIndex++;
          }
        }
      }
    }

    // Format bits (level M = 0)
    const data5 = mask; // (0 << 3) | mask
    let rem = data5;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ (((rem >>> 9) & 1) * 0x537);
    const bits = ((data5 << 10) | rem) ^ 0x5412;
    const getBit = (i) => ((bits >>> i) & 1) !== 0;
    for (let i = 0; i <= 5; i++) modules[i][8] = getBit(i);
    modules[7][8] = getBit(6); modules[8][8] = getBit(7); modules[8][7] = getBit(8);
    for (let i = 9; i < 15; i++) modules[8][14 - i] = getBit(i);
    for (let i = 0; i < 8; i++) modules[8][size - 1 - i] = getBit(i);
    for (let i = 8; i < 15; i++) modules[size - 15 + i][8] = getBit(i);
    modules[size - 8][8] = true; // dark module
    return modules;
  }

  // ---------- Penalty (اختيار أحسن mask) ----------
  function penaltyScore(m) {
    const size = m.length;
    let result = 0;
    const runHistory = new Array(7).fill(0);
    const finderPenalty = (hist) => {
      const n = hist[1];
      const core = n > 0 && hist[2] === n && hist[3] === n * 3 && hist[4] === n && hist[5] === n;
      return (core && hist[0] >= n * 4 && hist[6] >= n ? 40 : 0) +
             (core && hist[6] >= n * 4 && hist[0] >= n ? 40 : 0);
    };
    const terminate = (runColor, runLen, hist) => {
      if (runColor) {
        hist.pop(); hist.unshift(runLen);
        return finderPenalty(hist);
      }
      hist.pop(); hist.unshift(runLen + size);
      return finderPenalty(hist);
    };
    // Rows
    for (let y = 0; y < size; y++) {
      let runColor = false, runLen = 0;
      runHistory.fill(0);
      for (let x = 0; x < size; x++) {
        if (m[y][x] === runColor) {
          runLen++;
          if (runLen === 5) result += 3; else if (runLen > 5) result++;
        } else {
          runHistory.pop(); runHistory.unshift(runLen);
          if (!runColor) result += finderPenalty(runHistory);
          runColor = m[y][x]; runLen = 1;
        }
      }
      result += terminate(runColor, runLen, runHistory);
    }
    // Columns
    for (let x = 0; x < size; x++) {
      let runColor = false, runLen = 0;
      runHistory.fill(0);
      for (let y = 0; y < size; y++) {
        if (m[y][x] === runColor) {
          runLen++;
          if (runLen === 5) result += 3; else if (runLen > 5) result++;
        } else {
          runHistory.pop(); runHistory.unshift(runLen);
          if (!runColor) result += finderPenalty(runHistory);
          runColor = m[y][x]; runLen = 1;
        }
      }
      result += terminate(runColor, runLen, runHistory);
    }
    // 2x2 blocks
    for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++)
      if (m[y][x] && m[y][x + 1] && m[y + 1][x] && m[y + 1][x + 1] ||
          !m[y][x] && !m[y][x + 1] && !m[y + 1][x] && !m[y + 1][x + 1]) result += 3;
    // Balance
    const dark = m.flat().filter(Boolean).length;
    const total = size * size;
    const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
    result += k * 10;
    return result;
  }

  function qrMatrix(text) {
    const bytes = utf8Bytes(text);
    let ver = 0;
    for (let v = 1; v <= 10; v++) {
      const header = 4 + (v <= 9 ? 8 : 16);
      if (header + bytes.length * 8 <= capacityBits(v)) { ver = v; break; }
    }
    if (!ver) throw new Error("النص طويل بزاف على QR (الحد ~213 بايت)");
    const codewords = addEccAndInterleave(buildDataCodewords(bytes, ver), ver);
    let best = null, bestScore = Infinity;
    for (let mask = 0; mask < 8; mask++) {
      const m = buildMatrix(ver, codewords, mask);
      const score = penaltyScore(m);
      if (score < bestScore) { bestScore = score; best = m; }
    }
    return best;
  }

  function drawQr(canvas, text, darkColor) {
    const m = qrMatrix(text);
    const size = m.length, quiet = 4, total = size + quiet * 2;
    const ctx = canvas.getContext("2d");
    const cell = canvas.width / total;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = darkColor || "#2b2118";
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++)
      if (m[y][x]) ctx.fillRect((x + quiet) * cell, (y + quiet) * cell, Math.ceil(cell), Math.ceil(cell));
    return size;
  }

  global.drawQr = drawQr;
  global.qrMatrix = qrMatrix;
  if (typeof module !== "undefined" && module.exports) module.exports = { drawQr, qrMatrix };
})(typeof window !== "undefined" ? window : globalThis);
