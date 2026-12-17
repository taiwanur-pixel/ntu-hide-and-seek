'use strict';
/* Invite link helpers shared by browser and Node tests.
 * Invite URL: <origin>/?room=XXXXXX  (also accepts ?code=XXXXXX)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Invite = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  function normalizeRoomCode(value) {
    const code = String(value || '').trim().toUpperCase();
    return /^[A-Z0-9]{6}$/.test(code) ? code : '';
  }
  function parseRoomCode(search) {
    let params;
    try { params = new URLSearchParams(search || ''); } catch (_) { return ''; }
    return normalizeRoomCode(params.get('room')) ||
           normalizeRoomCode(params.get('code'));
  }
  function inviteUrl(origin, code) {
    const base = String(origin || '').replace(/\/+$/, '');
    return base + '/?room=' + normalizeRoomCode(code);
  }
  function inviteText(origin, code) {
    const c = normalizeRoomCode(code);
    return '來玩台大校園感染躲貓貓！點連結加入房間：' +
      inviteUrl(origin, c) + '（邀請碼 ' + c + '）';
  }
  return { normalizeRoomCode, parseRoomCode, inviteUrl, inviteText };
});
