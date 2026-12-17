'use strict';
/* Compass / heading math shared by the frontend and tests.
 * Headings are degrees clockwise from north (0=N, 90=E, 180=S, 270=W).
 * leaflet-rotate's setBearing() takes the map-pane rotation angle, so a
 * heading-up map (facing direction at the top) needs bearing = -heading.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Compass = api;
})(typeof self !== 'undefined' ? self : this, function () {
  function normalizeHeading(deg) {
    if (!Number.isFinite(deg)) return null;
    return ((deg % 360) + 360) % 360;
  }

  // Shortest signed turn from one heading to another, in (-180, 180].
  function angleDelta(from, to) {
    const f = normalizeHeading(from), t = normalizeHeading(to);
    if (f === null || t === null) return null;
    return ((t - f + 540) % 360) - 180;
  }

  /* Extract a compass heading from a DeviceOrientationEvent-like object.
   * - iOS Safari: webkitCompassHeading is already degrees clockwise from north.
   * - deviceorientationabsolute (Android/Chrome): alpha is counter-clockwise
   *   from north, so heading = 360 - alpha.
   * - A plain non-absolute alpha is relative to an arbitrary start direction,
   *   not a compass, so it is rejected (caller falls back to GPS heading).
   * screenAngle (screen.orientation.angle / window.orientation) compensates
   * for landscape use. Returns null when no compass heading is available.
   */
  function headingFromOrientation(event, screenAngle) {
    if (!event) return null;
    const screen = Number.isFinite(screenAngle) ? screenAngle : 0;
    if (Number.isFinite(event.webkitCompassHeading)) {
      return normalizeHeading(event.webkitCompassHeading + screen);
    }
    const isAbsolute = event.absolute === true ||
      event.type === 'deviceorientationabsolute';
    if (isAbsolute && Number.isFinite(event.alpha)) {
      return normalizeHeading(360 - event.alpha + screen);
    }
    return null;
  }

  /* Low-pass smoothing with jitter rejection: raw headings within
   * minDeltaDeg of the current smoothed heading are ignored entirely
   * (slow real turns still accumulate past the threshold), larger turns
   * move the smoothed heading by `alpha` of the remaining difference,
   * taking the shortest way around the circle.
   */
  function smoothHeading(current, raw, alpha, minDeltaDeg) {
    const next = normalizeHeading(raw);
    if (next === null) return normalizeHeading(current);
    const prev = normalizeHeading(current);
    if (prev === null) return next;
    const delta = angleDelta(prev, next);
    const minDelta = Number.isFinite(minDeltaDeg) ? minDeltaDeg : 3;
    if (Math.abs(delta) < minDelta) return prev;
    const a = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 0.25;
    return normalizeHeading(prev + delta * a);
  }

  // Initial bearing from one GPS position to another, degrees clockwise
  // from north. Returns null for identical/invalid positions.
  function gpsBearing(from, to) {
    if (!from || !to ||
        !Number.isFinite(from.lat) || !Number.isFinite(from.lng) ||
        !Number.isFinite(to.lat) || !Number.isFinite(to.lng)) return null;
    const rad = Math.PI / 180;
    const dLng = (to.lng - from.lng) * rad;
    const lat1 = from.lat * rad, lat2 = to.lat * rad;
    const y = Math.sin(dLng) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) -
      Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
    if (Math.abs(y) < 1e-12 && Math.abs(x) < 1e-12) return null;
    return normalizeHeading(Math.atan2(y, x) / rad);
  }

  // leaflet-rotate setBearing() value that puts `heading` at the top.
  function mapBearingForHeading(heading) {
    const h = normalizeHeading(heading);
    return h === null ? 0 : (360 - h) % 360;
  }

  return { normalizeHeading, angleDelta, headingFromOrientation,
           smoothHeading, gpsBearing, mapBearingForHeading };
});
