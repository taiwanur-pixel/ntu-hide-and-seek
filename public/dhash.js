'use strict';
/* Perceptual hash (dHash) helpers shared by browser and Node tests.
 * Input: 9x8 grayscale pixel array (row-major, values 0-255).
 * Output: 64-bit hash as 16-char hex string.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DHash = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  function grayscaleToDHash(gray) {
    if (!gray || gray.length < 72) throw new Error('need 9x8 grayscale pixels');
    let bits = '';
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        bits += gray[y * 9 + x] > gray[y * 9 + x + 1] ? '1' : '0';
      }
    }
    let hex = '';
    for (let i = 0; i < 64; i += 4) {
      hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
    }
    return hex;
  }
  function hammingDistance(hashA, hashB) {
    if (!/^[0-9a-f]{16}$/i.test(hashA || '') || !/^[0-9a-f]{16}$/i.test(hashB || '')) {
      throw new Error('invalid dHash');
    }
    let dist = 0;
    for (let i = 0; i < 16; i++) {
      let x = parseInt(hashA[i], 16) ^ parseInt(hashB[i], 16);
      while (x) { dist += x & 1; x >>= 1; }
    }
    return dist;
  }
  function similarity(hashA, hashB) {
    return 1 - hammingDistance(hashA, hashB) / 64;
  }
  return { grayscaleToDHash, hammingDistance, similarity };
});
