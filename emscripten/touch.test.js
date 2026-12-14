// Tests for the swipe recogniser in touch.js. Run: node --test emscripten/touch.test.js
const test = require('node:test');
const assert = require('node:assert');
const KoboTouch = require('./touch.js');

const E = 0, NE = 1, N = 2, NW = 3, W = 4, S = 6;

// Feeds a path made of straight legs to a tracker and returns the directions
// it reports. Each leg is [degrees counterclockwise from east, px, px/s].
function swipe(legs, opts) {
  opts = opts || {};
  const hz = opts.hz || 60, noise = opts.noise || 0;
  const tracker = new KoboTouch.SwipeTracker(Object.assign({}, KoboTouch.config, opts.config));
  const dirs = [];
  let x = 200, y = 200, t = 0, seed = 1;
  const jitter = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 4294967296 - 0.5) * 2 * noise;
  };
  const feed = () => {
    const d = tracker.feed(x + jitter(), y + jitter(), t);
    if (d >= 0) dirs.push(d);
  };
  feed();
  for (const [deg, px, speed] of legs) {
    const step = speed / hz, rad = deg * Math.PI / 180;
    for (let done = 0; done < px; done += step) {
      x += step * Math.cos(rad);
      y -= step * Math.sin(rad);
      t += 1000 / hz;
      feed();
    }
  }
  return dirs;
}

test('a straight swipe is one key press, at 60 and 120 Hz', () => {
  for (const hz of [60, 120]) {
    assert.deepStrictEqual(swipe([[90, 150, 500]], { hz }), [N]);
    assert.deepStrictEqual(swipe([[180, 150, 500]], { hz }), [W]);
    assert.deepStrictEqual(swipe([[45, 150, 500]], { hz }), [NE]);
  }
});

test('movement below the threshold is ignored', () => {
  assert.deepStrictEqual(swipe([[90, 6, 300]]), []);
  assert.deepStrictEqual(swipe([[0, 0, 1], [0, 0.001, 0.0005]], { noise: 1.5 }), []);
});

test('a new direction is reported without lifting', () => {
  assert.deepStrictEqual(swipe([[90, 100, 500], [0, 100, 500], [270, 100, 500]]), [N, E, S]);
  assert.deepStrictEqual(swipe([[90, 100, 500], [270, 100, 500]]), [N, S]);
});

test('direction comes from recent movement, not from the starting point', () => {
  // After 300 px up, the finger is still far above where it landed.
  assert.deepStrictEqual(swipe([[90, 300, 500], [180, 40, 500]]), [N, W]);
});

test('hysteresis: a drift short of switchDeg keeps the direction', () => {
  // 60 degrees is nearer to north-east, but only 30 degrees off north.
  assert.deepStrictEqual(swipe([[90, 100, 500], [60, 100, 500]]), [N]);
  assert.deepStrictEqual(swipe([[90, 100, 500], [45, 100, 500]]), [N, NE]);
  assert.deepStrictEqual(swipe([[90, 100, 500], [60, 100, 500]], { config: { switchDeg: 25 } }), [N, NE]);
});

test('a jittery straight swipe is still one key press', () => {
  assert.deepStrictEqual(swipe([[135, 200, 400]], { noise: 2 }), [NW]);
});

test('URL overrides', () => {
  const cfg = { slopPx: 9, switchDeg: 42 };
  KoboTouch.applyOverrides(cfg, '?touch.slopPx=12&touch.switchDeg=x&other=1');
  assert.deepStrictEqual(cfg, { slopPx: 12, switchDeg: 42 });
});
