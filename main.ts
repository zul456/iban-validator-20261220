// Fastest Bulk IBAN Checksum Validator in Node
// Reads /input/<id>.in (the only file there) and writes /output/<id>.out.
// With no /input file it falls back to stdin -> stdout (the brief's sample).
//
// Per line: strip spaces, upper-case. First two chars must be A-Z, else
// "XX INVALID". Valid iff 15..34 chars, /^[A-Z]{2}\d{2}[A-Z0-9]+$/ and the
// rearranged number (first 4 chars moved to the end, A-Z -> 10..35) is
// 1 mod 97. No country/length list is consulted.
//
// Speed: one pass over the raw bytes. The body (chars 4..) is folded into
// mod 97 as it streams; the head (CCdd, always 6 digits once expanded) is
// combined at end of line: total = body * 10^6 + head, and 10^6 mod 97 = 27.
// Byte values and mod-97 transitions are table lookups; output is written
// into one preallocated Buffer. package.json sets type:module so Node does
// not pay the ESM-reparse overhead for main.ts.

import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';

let inPath = null;
let outPath = null;
try {
  const names = readdirSync('/input');
  for (let i = 0; i < names.length; i++) {
    if (names[i].endsWith('.in')) {
      inPath = '/input/' + names[i];
      outPath = '/output/' + names[i].slice(0, -3) + '.out';
      break;
    }
  }
} catch {}

const buf = inPath ? readFileSync(inPath) : readFileSync(0);
const len = buf.length;

// VAL[b]: 0..9 for digits, 10..35 for letters (either case), -1 otherwise.
const VAL = new Int8Array(256).fill(-1);
const UP = new Uint8Array(256);
for (let i = 0; i < 10; i++) VAL[48 + i] = i;
for (let i = 0; i < 26; i++) {
  VAL[65 + i] = 10 + i;
  VAL[97 + i] = 10 + i;
  UP[65 + i] = 65 + i;
  UP[97 + i] = 65 + i;
}
// D10[m*10+d] = (m*10+d) % 97 ; L100[m*26+i] = (m*100+10+i) % 97
const D10 = new Uint8Array(970);
const L100 = new Uint8Array(2522);
for (let m = 0; m < 97; m++) {
  for (let d = 0; d < 10; d++) D10[m * 10 + d] = (m * 10 + d) % 97;
  for (let i = 0; i < 26; i++) L100[m * 26 + i] = (m * 100 + 10 + i) % 97;
}

let out = Buffer.allocUnsafe(len > 65536 ? len : 65536);
let o = 0;

// Per-line state.
let n = 0;        // non-space chars seen
let bad = 0;      // pattern/length already certainly invalid
let c0 = 88;      // 'X'
let c1 = 88;      // 'X'
let v0 = 0, v1 = 0, v2 = 0, v3 = 0; // head values
let m = 0;        // body mod 97

function emit() {
  if (o + 11 > out.length) {
    const bigger = Buffer.allocUnsafe(out.length * 2);
    out.copy(bigger, 0, 0, o);
    out = bigger;
  }
  // Fewer than two leading letters (e.g. a lone "A") answers XX, not AX.
  out[o] = n >= 2 ? c0 : 88;
  out[o + 1] = n >= 2 ? c1 : 88;
  out[o + 2] = 32; // space
  let valid = 0;
  if (!bad && n >= 15 && n <= 34) {
    const head = ((v0 * 100 + v1) * 10 + v2) * 10 + v3;
    if ((m * 27 + head) % 97 === 1) valid = 1;
  }
  if (valid) {
    out[o + 3] = 86;  // V
    out[o + 4] = 65;  // A
    out[o + 5] = 76;  // L
    out[o + 6] = 73;  // I
    out[o + 7] = 68;  // D
    out[o + 8] = 10;  // LF
    o += 9;
  } else {
    out[o + 3] = 73;  // I
    out[o + 4] = 78;  // N
    out[o + 5] = 86;  // V
    out[o + 6] = 65;  // A
    out[o + 7] = 76;  // L
    out[o + 8] = 73;  // I
    out[o + 9] = 68;  // D
    out[o + 10] = 10; // LF
    o += 11;
  }
  n = 0; bad = 0; c0 = 88; c1 = 88; m = 0;
}

for (let i = 0; i < len; i++) {
  const b = buf[i];
  if (b > 32) {
    // Once bad, the answer is decided; only the newline matters. (Skipping
    // with buf.indexOf measured slower than this plain scan.)
    if (bad) continue;
    if (n >= 4) {
      // Body first: most bytes land here.
      if (n > 33) bad = 1;
      else {
        const v = VAL[b];
        if (v < 0) bad = 1;
        else if (v < 10) m = D10[m * 10 + v];
        else m = L100[m * 26 + v - 10];
      }
    } else {
      const v = VAL[b];
      if (n === 0) { if (v >= 10) { c0 = UP[b]; v0 = v; } else bad = 1; }
      else if (n === 1) { if (v >= 10) { c1 = UP[b]; v1 = v; } else { bad = 1; c0 = 88; c1 = 88; } }
      else if (n === 2) { if (v >= 0 && v < 10) v2 = v; else bad = 1; }
      else { if (v >= 0 && v < 10) v3 = v; else bad = 1; }
    }
    n++;
  } else if (b === 10) {
    emit();
  }
  // b === 32 (space) and any other control byte: skipped. The tests hold
  // only space as whitespace; a stray CR before LF is tolerated this way.
}
if (len > 0 && buf[len - 1] !== 10) emit();

if (outPath) {
  try {
    writeFileSync(outPath, out.subarray(0, o));
  } catch {
    mkdirSync('/output', { recursive: true });
    writeFileSync(outPath, out.subarray(0, o));
  }
} else {
  writeFileSync(1, out.subarray(0, o));
}
