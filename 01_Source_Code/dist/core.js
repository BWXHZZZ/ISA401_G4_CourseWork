/* STRIDE core — pure logic shared by the watch app, the phone map demo and the Node checks.
   Everything here is simulated: no real GPS, sensors or weather. */
(function (root) {
  'use strict';

  const clampNum = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  const modes = {
    distance: { label: 'Distance', unit: 'km', min: .1, max: 200, step: .1, defaults: [3, 5, 10, 21.0975, 42.195] },
    time: { label: 'Time', unit: 'min', min: 1, max: 1440, step: 1, defaults: [15, 30, 45, 60] },
    calories: { label: 'Calories', unit: 'kcal', min: 10, max: 20000, step: 10, defaults: [100, 200, 300, 500] },
    free: { label: 'Free run', unit: '', min: 0, max: 0, step: 1, defaults: [] }
  };

  function valid(mode, value) {
    const m = modes[mode];
    return !!m && (mode === 'free' || Number.isFinite(value) && value >= m.min && value <= m.max);
  }
  function actual(s) {
    return s.mode === 'distance' ? s.distance
      : s.mode === 'time' ? s.seconds / 60
        : s.mode === 'calories' ? s.distance * 60 : 0;
  }
  function progress(s) {
    return s.mode === 'free' ? 0 : Math.min(100, actual(s) / s.goal * 100);
  }
  function advance(s, n) {
    if (s.phase !== 'run' || s.paused) return;
    const remaining = s.mode === 'free' ? n
      : s.mode === 'distance' ? (s.goal - s.distance) * s.pace
        : s.mode === 'time' ? s.goal * 60 - s.seconds
          : (s.goal / 60 - s.distance) * s.pace;
    const step = Math.max(0, Math.min(n, remaining));
    s.seconds += step;
    s.distance += step / s.pace;
    if (s.mode !== 'free' && progress(s) >= 99.999) {
      s.paused = true;
      s.complete = true;
    }
  }
  /* Feeling keys are English in the UI; the Chinese keys stay for older scripts. */
  const FEELING = { easy: 1.05, moderate: .9, hard: .7, '轻松': 1.05, '适中': .9, '吃力': .7 };
  const FEELING_KEY = { '轻松': 'easy', '适中': 'moderate', '吃力': 'hard' };
  function nextGoal(s, feeling) {
    const mode = s.mode === 'free' ? 'time' : s.mode;
    const amount = s.mode === 'free' ? s.seconds / 60 : actual(s);
    const factor = FEELING[feeling] || .9;
    const goal = Math.min(modes[mode].max, Math.max(modes[mode].min, Math.round(amount * factor * 10) / 10));
    return { mode, goal, feeling: FEELING_KEY[feeling] || feeling };
  }

  /* ---------------- heart-rate zones ---------------- */
  const ZONES = [
    { z: 1, name: 'Easy', short: 'Easy', lo: 0, hi: 120, color: '#64d2ff' },
    { z: 2, name: 'Aerobic', short: 'Aerobic', lo: 120, hi: 150, color: '#30d158' },
    { z: 3, name: 'Tempo', short: 'Tempo', lo: 150, hi: 165, color: '#ffd60a' },
    { z: 4, name: 'Threshold', short: 'Threshold', lo: 165, hi: 180, color: '#ff9f0a' },
    { z: 5, name: 'Max', short: 'Max', lo: 180, hi: 240, color: '#ff453a' }
  ];
  function zoneOf(hr) {
    if (hr === null || hr === undefined || !Number.isFinite(hr)) return 0;
    return hr < 120 ? 1 : hr < 150 ? 2 : hr < 165 ? 3 : hr < 180 ? 4 : 5;
  }
  function zoneMeta(z) { return ZONES.find(x => x.z === z) || ZONES[0]; }

  function fmtTime(sec) {
    sec = Math.max(0, Math.round(sec || 0));
    const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
      : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  function fmtPace(secPerKm) {
    if (!Number.isFinite(secPerKm) || secPerKm <= 0) return '--:--';
    const s = Math.round(secPerKm);
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  /* ---------------- run stages (post-run report) ---------------- */
  function stageSlices(total) {
    const t = Math.max(4, Math.round(total || 0));
    const frac = t >= 600 ? [0, .16, .62, .88, 1] : [0, .25, .55, .8, 1];
    const cuts = frac.map(f => Math.round(t * f));
    for (let i = 1; i < cuts.length; i++) {
      if (cuts[i] <= cuts[i - 1]) cuts[i] = cuts[i - 1] + Math.max(1, Math.round(t * .02));
    }
    cuts[cuts.length - 1] = t;
    if (cuts[3] >= t) cuts[3] = Math.max(1, t - 1);
    const labels = [['warm', 'Warm up'], ['cruise', 'Cruise'], ['push', 'Push'], ['finish', 'Finish']];
    return labels.map(([key, label], i) => ({
      key, label, from: cuts[i], to: Math.max(cuts[i] + 1, cuts[i + 1])
    }));
  }

  function summarize(samples, total) {
    const t = Math.max(1, total || 0);
    const list = (samples || []).filter(p => p && Number.isFinite(p.hr));
    const slices = stageSlices(t);
    if (!list.length) {
      return {
        avg: null, max: null, first: null, last: null, count: 0,
        stages: slices.map(st => ({ ...st, avg: null, max: null, count: 0, zone: 0 })),
        zones: ZONES.map(z => ({ ...z, sec: 0, pct: 0 }))
      };
    }
    const avg = Math.round(list.reduce((a, p) => a + p.hr, 0) / list.length);
    const max = Math.max(...list.map(p => p.hr));
    const stages = slices.map(st => {
      const inStage = list.filter(p => p.t >= st.from && (p.t < st.to || (st.to >= t && p.t >= st.from)));
      const stageAvg = inStage.length ? Math.round(inStage.reduce((a, p) => a + p.hr, 0) / inStage.length) : null;
      return {
        ...st, avg: stageAvg,
        max: inStage.length ? Math.max(...inStage.map(p => p.hr)) : null,
        count: inStage.length, zone: stageAvg === null ? 0 : zoneOf(stageAvg)
      };
    });
    const sec = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (let i = 0; i < list.length; i++) {
      const p = list[i], next = list[i + 1];
      const dt = next ? Math.max(0, Math.min(120, next.t - p.t)) : Math.max(0, Math.min(120, t - p.t));
      sec[zoneOf(p.hr)] += dt;
    }
    const sum = Object.values(sec).reduce((a, b) => a + b, 0) || 1;
    const zones = ZONES.map(z => ({
      ...z, sec: Math.round(sec[z.z]), pct: Math.round(sec[z.z] / sum * 100)
    }));
    return {
      avg, max, first: list[0].hr, last: list[list.length - 1].hr,
      count: list.length, stages, zones
    };
  }

  /* ---------------- route planner (stylised phone map) ----------------
     Map space is 300 x 240 units; 1 unit = 10 m (the map is 3.0 km x 2.4 km).
     The runner drags a region on the phone; the watch derives a loop inside it. */
  const MAP = { w: 300, h: 240, mPerUnit: 10 };
  function planRoute(region, opt) {
    const o = Object.assign({ mPerUnit: MAP.mPerUnit, pace: 400, minKm: .5, maxKm: 30 }, opt || {});
    const rw = clampNum(Number(region && region.w) || 0, 24, MAP.w);
    const rh = clampNum(Number(region && region.h) || 0, 24, MAP.h);
    const rx = clampNum(Number(region && region.x) || 0, 0, MAP.w - rw);
    const ry = clampNum(Number(region && region.y) || 0, 0, MAP.h - rh);
    const pad = Math.max(5, Math.min(rw, rh) * .16);
    const bw = Math.max(14, rw - pad * 2), bh = Math.max(14, rh - pad * 2);
    const cx = rx + rw / 2, cy = ry + rh / 2, a = bw / 2, b = bh / 2, n = 3.4;
    const points = [];
    const N = 72;
    for (let i = 0; i < N; i++) {
      const t = i / N * Math.PI * 2 - Math.PI / 2;
      const ct = Math.cos(t), st = Math.sin(t);
      const px = cx + a * Math.sign(ct) * Math.pow(Math.abs(ct), 2 / n);
      const py = cy + b * Math.sign(st) * Math.pow(Math.abs(st), 2 / n);
      points.push([Math.round(px * 10) / 10, Math.round(py * 10) / 10]);
    }
    let units = 0;
    for (let i = 0; i < points.length; i++) {
      const p = points[i], q = points[(i + 1) % points.length];
      units += Math.hypot(q[0] - p[0], q[1] - p[1]);
    }
    const meters = units * o.mPerUnit;
    const km = clampNum(Math.round(meters / 100) / 10, o.minKm, o.maxKm);
    return {
      points,
      km,
      meters: Math.round(meters),
      estSec: Math.round(km * o.pace),
      pace: o.pace,
      areaKm2: Math.round(rw * rh * o.mPerUnit * o.mPerUnit / 1e6 * 100) / 100,
      region: { x: rx, y: ry, w: rw, h: rh },
      waypoints: [0, 18, 36, 54].map(i => points[i]),
      loops: 1
    };
  }

  root.StrideCore = {
    modes, valid, actual, progress, advance, nextGoal,
    ZONES, zoneOf, zoneMeta, fmtTime, fmtPace,
    stageSlices, summarize, MAP, planRoute
  };
  if (typeof module !== 'undefined') module.exports = root.StrideCore;
})(typeof window !== 'undefined' ? window : globalThis);
