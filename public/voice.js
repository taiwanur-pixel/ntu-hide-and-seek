'use strict';
/* Voice-message mime helpers shared by frontend, server and tests.
 * Cross-device reality: iOS Safari records audio/mp4 and cannot play
 * audio/webm; Android/Chrome records webm/opus by default. Prefer mp4/aac
 * when the recorder supports it so iPhones can play it too. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Voice = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const ALLOWED = ['audio/mp4', 'audio/aac', 'audio/webm', 'audio/ogg',
    'audio/mpeg', 'audio/wav'];
  const RECORDER_CANDIDATES = ['audio/mp4', 'audio/aac',
    'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];

  // 'audio/webm;codecs=opus' -> 'audio/webm'; unknown types -> null.
  // Stripping codec params also keeps the data: URL well-formed
  // (data:audio/webm;base64,... instead of a second ';' parameter).
  function normalizeMime(mime) {
    if (!mime || typeof mime !== 'string') return null;
    let base = mime.split(';')[0].trim().toLowerCase();
    if (base === 'audio/x-m4a' || base === 'audio/m4a') base = 'audio/mp4';
    if (base === 'audio/x-wav') base = 'audio/wav';
    return ALLOWED.includes(base) ? base : null;
  }

  function pickRecorderMime(isTypeSupported) {
    if (typeof isTypeSupported !== 'function') return '';
    for (const c of RECORDER_CANDIDATES) {
      try { if (isTypeSupported(c)) return c; } catch (_) { /* keep trying */ }
    }
    return '';
  }

  function isValidBase64(s) {
    return typeof s === 'string' && s.length > 0 && s.length % 4 === 0 &&
      /^[A-Za-z0-9+/]+={0,2}$/.test(s);
  }

  return { ALLOWED, RECORDER_CANDIDATES, normalizeMime, pickRecorderMime,
    isValidBase64 };
});
