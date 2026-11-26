/* Tests for the speed series and the pace formatter.
 * Run: node tools/test-speed.js
 *
 * The traces here are synthetic on purpose. A real export carries the lat/lng of
 * the front door it started at, and this repository is public — so the fixtures
 * reproduce the SHAPE that caused the trouble (gaps from four seconds to three
 * minutes, a noisy cluster at a corner, a long straight) without carrying anyone's
 * address into git history.
 */
const fs = require('fs');
const path = require('path');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8');
global.window = { innerWidth: 900 };
eval(read('utils.js')); global.Utils = Utils;
// RouteView only needs UI for drawing; the series maths does not touch it.
global.UI = { svg: () => ({ setAttribute() {}, appendChild() {} }), el: () => ({}) };
eval(read('routeview.js')); global.RouteView = RouteView;

let fails = 0;
function is(label, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label +
    (ok ? '' : `\n       got ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`));
}
function near(label, got, want, tol) {
  const ok = Math.abs(got - want) <= tol;
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok ? '' : `\n       got ${got}, want ${want} +-${tol}`));
}

/* A straight line east from a point in open country, at a chosen speed. */
const LAT = 45, LNG = 5;
const mPerDegLng = Utils.haversine({ lat: LAT, lng: LNG }, { lat: LAT, lng: LNG + 1 });
const at = (metres, t) => ({ lat: LAT, lng: LNG + metres / mPerDegLng, t });

console.log('— a steady run reads as its own speed —');
let pts = [];
for (let t = 0; t <= 600; t += 5) pts.push(at(2.5 * t, t));   // 2.5 m/s = 9 km/h
let S = RouteView.samplesOf(pts);
near('every sample is 2.5 m/s', Math.max(...S.map(s => Math.abs(s.mps - 2.5))), 0, 0.01);
near('cumulative distance ends at the real distance', S[S.length - 1].cum, 1500, 1);

console.log('\n— the grid is fixed, whatever the points did —');
/* Points only where the road bends: a cluster, then one long straight. */
pts = [at(0, 0), at(10, 4), at(22, 8), at(35, 13), at(50, 19), at(550, 219), at(600, 239)];
S = RouteView.samplesOf(pts);
const gaps = S.slice(1).map((s, i) => Math.round(s.t - S[i].t));
is('samples are evenly spaced in time', [...new Set(gaps.slice(0, -1))], [10]);
is('the four-second cluster does not get four-second samples',
  gaps.slice(0, -1).filter(g => g < 10).length, 0);
is('the last sample lands exactly on the end of the run', S[S.length - 1].t, 239);
/* 239 happens to sit near a step boundary; 247 does not, and that is the case
   that used to stop the line short. */
const odd = RouteView.samplesOf([at(0, 0), at(300, 120), at(620, 247)], 620);
is('an awkward length still ends on the end', odd[odd.length - 1].t, 247);
near('so the series reaches the measured distance', odd[odd.length - 1].cum, 620, 1);
is('the 200-second straight is still covered', S.filter(s => s.t > 19 && s.t < 219).length > 15, true);

console.log('\n— a four-second wobble no longer sets the scale —');
/* Same run, but one stored point is 12 m off sideways: GPS noise at a corner. */
const noisy = pts.map((p, i) => i === 2 ? { ...p, lat: LAT + 12 / 111320 } : p);
const before = (() => {                       // what the old per-gap method gave
  let worst = 0;
  for (let i = 1; i < noisy.length; i++) {
    const d = Utils.haversine(noisy[i - 1], noisy[i]), dt = noisy[i].t - noisy[i - 1].t;
    if (dt > 0) worst = Math.max(worst, d / dt);
  }
  return worst;
})();
const after = Math.max(...RouteView.samplesOf(noisy).map(s => s.mps));
is('the old method spiked above 4 m/s', before > 4, true);
is('the windowed one stays near running speed', after < 3.5, true);

console.log('\n— scaled to the distance that was actually measured —');
pts = [];
for (let t = 0; t <= 600; t += 5) pts.push(at(2.5 * t, t));
S = RouteView.samplesOf(pts, 1545);            // 3% more than the trace, as corners cost
near('the series ends at the measured distance', S[S.length - 1].cum, 1545, 1);
near('and the speeds carry the same correction', S[10].mps, 2.5 * 1.03, 0.02);
is('without a total, nothing is scaled',
  Math.abs(RouteView.samplesOf(pts)[10].mps - 2.5) < 0.01, true);

console.log('\n— a total that disagrees wildly is not a correction —');
is('a tenth of the trace is ignored', Math.abs(RouteView.samplesOf(pts, 150)[10].mps - 2.5) < 0.01, true);
is('ten times the trace is ignored', Math.abs(RouteView.samplesOf(pts, 15000)[10].mps - 2.5) < 0.01, true);

console.log('\n— traces that should not throw —');
is('no points', RouteView.samplesOf([]), []);
is('one point', RouteView.samplesOf([at(0, 0)]), []);
is('every point at the same instant', RouteView.samplesOf([at(0, 5), at(10, 5), at(20, 5)]), []);
is('time going backwards is dropped, not trusted',
  RouteView.samplesOf([at(0, 0), at(10, 4), at(5, 2), at(40, 16)]).every(s => isFinite(s.mps)), true);
const short = RouteView.samplesOf([at(0, 0), at(20, 8)]);
is('an eight-second run still gives a line', short.length >= 2, true);
is('samples carry a position for the map marker',
  short.every(s => isFinite(s.point.lat) && isFinite(s.point.lng)), true);
is('and distance never goes backwards',
  S.every((s, i) => i === 0 || s.cum >= S[i - 1].cum), true);

console.log('\n— pace formatting —');
is('9:59.7 does not become 9:60', Utils.formatPace(599.7), '10:00');
is('nor 12:59.97', Utils.formatPace(779.97), '13:00');
is('an ordinary pace is unchanged', Utils.formatPace(394), '6:34');
is('under a minute', Utils.formatPace(65), '1:05');
is('exactly on the minute', Utils.formatPace(360), '6:00');
is('nothing to say', Utils.formatPace(0), '--:--');
is('absurd is refused', Utils.formatPace(6000), '--:--');

console.log(fails ? `\n${fails} FAILED` : '\nall speed tests pass');
process.exit(fails ? 1 : 0);
