// Optional, read-only static evidence check. The browser does not use this binary.
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
const file = process.argv[2] || '/path/to/Outlive.exe';
const bytes = fs.readFileSync(file);
const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
assert.equal(
  sha256,
  'facef6050d6eedb0b264c386a09202187e8e5008d9f29d31b3ee264b10fee984',
  'Different executable build; addresses require re-analysis',
);
const pe = bytes.readUInt32LE(0x3c),
  optional = pe + 24,
  base = bytes.readUInt32LE(optional + 28);
const sections = Array.from({ length: bytes.readUInt16LE(pe + 6) }, (_, i) => {
  const p = optional + bytes.readUInt16LE(pe + 20) + i * 40;
  return {
    rva: bytes.readUInt32LE(p + 12),
    size: bytes.readUInt32LE(p + 16),
    offset: bytes.readUInt32LE(p + 20),
  };
});
function at(va, length) {
  const rva = va - base,
    s = sections.find(s => rva >= s.rva && rva + length <= s.rva + s.size);
  assert.ok(s, 'Address outside file-backed sections');
  return bytes.subarray(s.offset + rva - s.rva, s.offset + rva - s.rva + length);
}
const instructions = [
  [0x405a65, '8a8160010000', 'target category, payload +0x160'],
  [0x405a78, '8a9926020000', 'target ground flag, payload +0x226'],
  [0x405ac3, '849aed010000', 'primary target-mask bit test, payload +0x1ed'],
  [0x405adb, '8498ee010000', 'secondary target-mask bit test, payload +0x1ee'],
  [0x403ed5, '8a8123020000', 'base attack range, payload +0x223'],
  [0x404192, '8a9225020000', 'base sight range, payload +0x225'],
  [0x4da9ef, '8a841ae5010000', 'per-slot base firing delay, payload +0x1e5'],
  [0x4da9f6, '88443366', 'store delay in per-slot runtime counter'],
  [0x4daa8a, '668bbc5aef010000', 'per-slot base damage, payload +0x1ef'],
  [0x40d078, '6a29', 'Chopper secondary research ID 41'],
  [0x40d0ba, '6a72', 'Tempest secondary research ID 114'],
  [0x40d0e0, '6a74', 'Avenger secondary research ID 116'],
];
for (const [address, hex] of instructions)
  assert.equal(at(address, hex.length / 2).toString('hex'), hex);
const table = [...at(0x40d10c, 52)];
assert.deepEqual(
  table,
  [
    0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 0, 6, 6, 6, 6, 6, 6, 3, 6, 6, 6, 6, 6, 6, 0, 0, 0, 4, 0, 0, 0,
    0, 5, 0, 0, 6, 6, 6, 6, 6, 6, 3, 3, 6, 6, 6, 6, 6, 0, 0, 0,
  ],
);
assert.equal(at(0x40d0f8, 4).readUInt32LE(), 0x40d0cc); // Fighter jump target.
assert.equal(at(0x40d0cc, 8).toString('hex'), 'b801000000c20400'); // return true.
console.log(
  JSON.stringify(
    {
      sha256,
      checks: instructions.map(([address, , meaning]) => ({
        address: `0x${address.toString(16)}`,
        meaning,
      })),
      weaponDispatch: table,
      scope: 'Static instruction/dispatch checks only; not native runtime equivalence.',
    },
    null,
    2,
  ),
);
