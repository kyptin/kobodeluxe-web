// Kobo Deluxe touch controls: a continuous swipe becomes key presses.
//
// The ship keeps flying in the last direction it was given, so steering only
// needs a key press whenever the finger starts moving in a new direction. The
// finger stays down; there is no need to lift between directions.
//
//   swipe            arrow key, or the numpad key for a diagonal (7/9/1/3)
//   tap              Enter (select in menus, pause in the game)
//   two-finger tap   Escape (menu / back)
//
// Each finger position goes through a 1 Euro filter (Casiez, Roussel and
// Vogel, CHI 2012) to remove jitter. The direction is then taken from the
// most recent stretch of movement that is at least `slopPx` long, not from
// where the finger first landed. Once a direction is set it only changes when
// the movement points at least `switchDeg` away from it (hysteresis).
var KoboTouch = (function () {
  // Tunables. All distances are CSS pixels, so a swipe is the same physical
  // size on a phone and a tablet. Any of these can be overridden for a
  // playtest without rebuilding, from the URL (index.html?touch.slopPx=10&
  // touch.switchDeg=45) or live from the console (Module.koboTouch.config).
  var config = {
    slopPx: 9,         // movement needed before a direction counts
    switchDeg: 42,     // angle off the current direction needed to change it
    windowMs: 150,     // how far back "recent movement" reaches
    minCutoffHz: 1.5,  // 1 Euro: cutoff at rest; lower = steadier, more lag
    beta: 0.03,        // 1 Euro: cutoff added per px/s; higher = less lag
    dCutoffHz: 1.0,    // 1 Euro: cutoff for the speed estimate
    tapMaxMs: 300,     // a touch longer than this is not a tap
    keyHoldMs: 50      // how long a synthetic key stays down
  };

  // Directions, counterclockwise from east, 45 degrees apart.
  var KEYS = [
    { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
    { key: '9', code: 'Numpad9', keyCode: 105, location: 3 },
    { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
    { key: '7', code: 'Numpad7', keyCode: 103, location: 3 },
    { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
    { key: '1', code: 'Numpad1', keyCode: 97, location: 3 },
    { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
    { key: '3', code: 'Numpad3', keyCode: 99, location: 3 }
  ];
  var ENTER = { key: 'Enter', code: 'Enter', keyCode: 13 };
  var ESCAPE = { key: 'Escape', code: 'Escape', keyCode: 27 };

  function alpha(cutoffHz, dt) {
    return 1 / (1 + 1 / (2 * Math.PI * cutoffHz * dt));
  }

  // 1 Euro filter for a 2D point. The cutoff follows the speed of the point
  // rather than of each axis, so both axes get the same smoothing and the
  // direction of movement is not bent.
  function OneEuro(cfg) {
    this.cfg = cfg;
    this.t = null;
  }
  OneEuro.prototype.filter = function (x, y, tMs) {
    if (this.t === null) {
      this.t = tMs; this.x = x; this.y = y; this.vx = 0; this.vy = 0;
      return { x: x, y: y };
    }
    var dt = (tMs - this.t) / 1000;
    if (!(dt > 0)) dt = 1 / 120;
    this.t = tMs;
    var ad = alpha(this.cfg.dCutoffHz, dt);
    this.vx += ad * ((x - this.x) / dt - this.vx);
    this.vy += ad * ((y - this.y) / dt - this.vy);
    var speed = Math.sqrt(this.vx * this.vx + this.vy * this.vy);
    var a = alpha(this.cfg.minCutoffHz + this.cfg.beta * speed, dt);
    this.x += a * (x - this.x);
    this.y += a * (y - this.y);
    return { x: this.x, y: this.y };
  };

  // Follows one finger. feed() returns a direction index (into KEYS) when the
  // finger starts moving in a new direction, and -1 otherwise.
  function SwipeTracker(cfg) {
    this.cfg = cfg;
    this.euro = new OneEuro(cfg);
    this.trail = [];
    this.dir = -1;
  }
  SwipeTracker.prototype.feed = function (x, y, tMs) {
    var cfg = this.cfg, trail = this.trail;
    var p = this.euro.filter(x, y, tMs);
    while (trail.length && tMs - trail[0].t > cfg.windowMs) trail.shift();
    // The latest earlier point that is at least slopPx away.
    var dx = 0, dy = 0, found = false;
    for (var i = trail.length - 1; i >= 0 && !found; i--) {
      dx = p.x - trail[i].x;
      dy = trail[i].y - p.y; // screen y grows downwards
      found = dx * dx + dy * dy >= cfg.slopPx * cfg.slopPx;
    }
    trail.push({ x: p.x, y: p.y, t: tMs });
    if (!found) return -1;
    var deg = Math.atan2(dy, dx) * 180 / Math.PI;
    var nearest = ((Math.round(deg / 45) % 8) + 8) % 8;
    if (this.dir >= 0) {
      var off = Math.abs(deg - this.dir * 45) % 360;
      if (off > 180) off = 360 - off;
      if (off < cfg.switchDeg) return -1;
    }
    if (nearest === this.dir) return -1;
    this.dir = nearest;
    return nearest;
  };

  // Presses keys on the page as short key-down/key-up pairs. The game only
  // needs the key-down, and a short press never reaches its key repeat.
  function KeyPulser(target, cfg) {
    this.target = target;
    this.cfg = cfg;
    this.held = null;
    this.timer = 0;
  }
  KeyPulser.prototype.send = function (type, k) {
    var e = new KeyboardEvent(type, {
      key: k.key, code: k.code, location: k.location || 0,
      keyCode: k.keyCode, which: k.keyCode, bubbles: true, cancelable: true
    });
    // Older browsers ignore keyCode in the constructor.
    if (e.keyCode !== k.keyCode) {
      Object.defineProperty(e, 'keyCode', { value: k.keyCode });
      Object.defineProperty(e, 'which', { value: k.keyCode });
    }
    this.target.dispatchEvent(e);
  };
  KeyPulser.prototype.release = function () {
    if (!this.held) return;
    clearTimeout(this.timer);
    this.send('keyup', this.held);
    this.held = null;
  };
  KeyPulser.prototype.pulse = function (k) {
    var self = this;
    this.release();
    this.held = k;
    this.send('keydown', k);
    this.timer = setTimeout(function () { self.release(); }, this.cfg.keyHoldMs);
  };

  // Reads touch.<name>=<number> overrides from a query string.
  function applyOverrides(cfg, search) {
    var params = new URLSearchParams(search);
    Object.keys(cfg).forEach(function (name) {
      var v = parseFloat(params.get('touch.' + name));
      if (isFinite(v)) cfg[name] = v;
    });
  }

  // Turns touches on `el` into key events dispatched on `keyTarget`.
  function attach(el, keyTarget, onGesture) {
    var keys = new KeyPulser(keyTarget, config);
    var fingers = {}, down = 0;
    var gesture = null; // from the first finger down to the last finger up

    function each(e, fn) {
      for (var i = 0; i < e.changedTouches.length; i++) fn(e.changedTouches[i]);
    }
    // The capture phase and stopPropagation() keep the touches away from
    // SDL, which would turn them into mouse clicks.
    function claim(e) {
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
    }
    function start(e) {
      if (e.target.closest && e.target.closest('a, button')) return;
      claim(e);
      each(e, function (t) {
        if (!down) gesture = { t0: e.timeStamp, max: 0, moved: false };
        var f = { tracker: new SwipeTracker(config), x0: t.clientX, y0: t.clientY };
        f.tracker.feed(t.clientX, t.clientY, e.timeStamp);
        fingers[t.identifier] = f;
        gesture.max = Math.max(gesture.max, ++down);
      });
    }
    function move(e) {
      each(e, function (t) {
        var f = fingers[t.identifier];
        if (!f) return;
        claim(e);
        var dx = t.clientX - f.x0, dy = t.clientY - f.y0;
        if (dx * dx + dy * dy > config.slopPx * config.slopPx) gesture.moved = true;
        var dir = f.tracker.feed(t.clientX, t.clientY, e.timeStamp);
        if (dir >= 0) keys.pulse(KEYS[dir]);
      });
    }
    function end(e) {
      each(e, function (t) {
        if (!fingers[t.identifier]) return;
        claim(e);
        delete fingers[t.identifier];
        if (--down) return;
        var tap = e.type === 'touchend' && !gesture.moved &&
            e.timeStamp - gesture.t0 <= config.tapMaxMs;
        if (tap) keys.pulse(gesture.max > 1 ? ESCAPE : ENTER);
        if (onGesture) onGesture();
      });
    }
    var opts = { capture: true, passive: false };
    el.addEventListener('touchstart', start, opts);
    el.addEventListener('touchmove', move, opts);
    el.addEventListener('touchend', end, opts);
    el.addEventListener('touchcancel', end, opts);
  }

  return {
    config: config, KEYS: KEYS, OneEuro: OneEuro, SwipeTracker: SwipeTracker,
    applyOverrides: applyOverrides, attach: attach
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = KoboTouch;
