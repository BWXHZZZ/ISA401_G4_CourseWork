/* STRIDE V4 — watch app.
 * Watch interface labels are English (requirement 8). Page chrome outside the watch
 * stays Chinese. Everything is simulated: sensors, weather, map and routes. */
(function () {
  'use strict';
  const C = window.StrideCore;
  const AI = window.StrideAI;
  const $ = id => document.getElementById(id);
  const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const fmt = C.fmtTime;
  const fmtPace = C.fmtPace;
  const fmtNum = n => {
    const v = Math.round(n * 100) / 100;
    return Number.isInteger(v) ? String(v) : String(v).replace(/0+$/, '').replace(/\.$/, '');
  };
  const cap = t => t ? t[0].toUpperCase() + t.slice(1) : '';
  const roundStep = (v, st) => Math.round(v / st) * st;
  const settle = (v, st) => Math.round(roundStep(v, st) * 1000) / 1000;

  function loadJSON(key, fallback) {
    try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
  }
  function saveJSON(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } }

  /* ---------------- preferences (requirement 1) ---------------- */
  const PREFS_KEY = 'stride-prefs-v4';
  const DEFAULT_PREFS = { timing: 'auto', visual: true, voice: true, haptic: true, useLastPlan: true, lang: 'en-US' };
  let prefs = Object.assign({}, DEFAULT_PREFS, loadJSON(PREFS_KEY, {}));
  if (!['auto', 'key', 'manual'].includes(prefs.timing)) prefs.timing = 'auto';
  if (!['en-US', 'zh-CN'].includes(prefs.lang)) prefs.lang = 'en-US';
  ['visual', 'voice', 'haptic', 'useLastPlan'].forEach(k => { prefs[k] = !!prefs[k]; });
  const savePrefs = () => saveJSON(PREFS_KEY, prefs);

  let savedPlan = loadJSON('stride-plan', null);
  if (!(savedPlan && C.valid(savedPlan.mode, savedPlan.goal))) savedPlan = null;
  else savedPlan.feeling = ['easy', 'moderate', 'hard'].includes(savedPlan.feeling) ? savedPlan.feeling : 'moderate';
  if (!savedPlan) {
    /* Demo seed: gives a fresh browser a "last plan" to try requirement 1 with.
       It is labelled “Sample plan” and is replaced as soon as a real plan is saved. */
    savedPlan = { mode: 'distance', goal: 5, feeling: 'moderate', sample: true };
    saveJSON('stride-plan', savedPlan);
  }

  /* ---------------- simulated weather (requirement 2) ---------------- */
  const WEATHERS = {
    clear: { cond: 'clear', label: 'Sunny', temp: 18, aqi: 32, wind: 2, humidity: 68 },
    cloudy: { cond: 'cloudy', label: 'Cloudy', temp: 15, aqi: 58, wind: 4, humidity: 74 },
    rain: { cond: 'rain', label: 'Light rain', temp: 12, aqi: 21, wind: 6, humidity: 88 }
  };
  const aqiLabel = v => v <= 50 ? 'Good' : v <= 100 ? 'Moderate' : v <= 150 ? 'Poor' : 'Very poor';

  /* ---------------- state ---------------- */
  const startWithSaved = prefs.useLastPlan && !!savedPlan;
  const s = {
    phase: 'setup',
    mode: startWithSaved ? savedPlan.mode : 'distance',
    goal: startWithSaved ? savedPlan.goal : 5,
    seconds: 0, distance: 0, pace: 400, hr: 124, hrMissing: false, autoBody: true,
    paused: false, complete: false,
    original: 5, originalMode: 'distance', completedTarget: null,
    feeling: 'moderate', next: null, dirty: false, planSaved: false,
    highFor: 0, cooldown: 0, advice: false, pendingAdvice: null, advices: 0, autoAdjusts: 0,
    halfway: false, nextSplit: 1,
    samples: [], cues: [], laps: [], route: null, thinking: false,
    weather: { ...WEATHERS.clear }
  };

  let pageIndex = 0, phaseKey = '';
  let countTimer = null, count = 3, toastTimer = null, scrollTimer = null;
  let recognition = null, returnPaused = false, dragState = null, lastTick = 0;
  let runPanel = null;
  let chats = [];
  let askDraft = '';
  let mapDrag = null, draftRegion = null;

  const pager = $('pager'), dots = $('dots'), sheetLayer = $('sheetLayer'), watch = $('watch');
  const screenEl = $('screen');

  /* ---------------- helpers ---------------- */
  const targetText = (mode = s.mode, goal = s.goal) =>
    mode === 'free' ? 'Free run' : `${fmtNum(goal)} ${C.modes[mode].unit}`;
  const goalUnitsZh = { distance: '公里', time: '分钟', calories: '千卡' };
  const targetTextZh = (mode = s.mode, goal = s.goal) =>
    mode === 'free' ? '自由跑' : `${fmtNum(goal)}${goalUnitsZh[mode]}`;
  const stepFor = mode => C.modes[mode].step;
  const defaultGoal = mode => {
    if (mode === 'free') return 0;
    const d = C.modes[mode].defaults;
    return d[1] ?? d[0] ?? C.modes[mode].min;
  };
  const zoneName = z => C.zoneMeta(z).name;
  const planLabel = () => savedPlan ? (savedPlan.sample ? 'Sample plan' : 'Last plan') : 'No plan';
  const avgPace = () => s.distance > 0 ? fmtPace(s.seconds / s.distance) : '--:--';

  function tick() {
    const now = performance.now();
    if (now - lastTick < 70) return;
    lastTick = now;
    if (!watch) return;
    watch.classList.remove('tick');
    void watch.offsetWidth;
    watch.classList.add('tick');
  }
  function toast(text) {
    if (!toastTimer && !$('toast')) return;
    const t = $('toast');
    if (!t) return;
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }
  function openSheet(html) { if (sheetLayer) sheetLayer.innerHTML = `<div class="sheet">${html}</div>`; }
  function closeSheet() {
    if (runPanel?.kind === 'target') stopListening();
    runPanel = null;
    if (sheetLayer) sheetLayer.innerHTML = '';
  }
  const onSheet = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };

  /* ---------------- voice + vibration (requirements 3 & 7) ---------------- */
  function durationZh(seconds) {
    const total = Math.max(0, Math.round(seconds || 0));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor(total % 3600 / 60);
    const remainder = total % 60;
    return `${hours ? hours + '小时' : ''}${minutes ? minutes + '分' : ''}${remainder || !total ? remainder + '秒' : ''}`;
  }
  const heartRateZh = () => s.hr === null ? '暂无心率数据。' : `当前心率每分钟${s.hr}次。`;

  function speak(text, lang = prefs.lang) {
    if (!text || recognition) return false;
    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') return false;
    try {
      const synth = window.speechSynthesis;
      const u = new SpeechSynthesisUtterance(String(text));
      u.lang = lang;
      const voices = synth.getVoices?.() || [];
      const language = lang.split('-')[0];
      const voice = voices.find(v => v.lang.toLowerCase() === lang.toLowerCase())
        || voices.find(v => v.lang.toLowerCase().split('-')[0] === language);
      if (voice) u.voice = voice;
      u.rate = 1;
      u.pitch = 1;
      synth.cancel();
      synth.speak(u);
      return true;
    } catch { return false; }
  }
  function vibrate(kind) {
    const pattern = kind === 'goal' ? [140, 70, 140, 70, 240]
      : kind === 'hr' ? [80, 60, 80]
        : kind === 'start' ? [40, 50, 40] : [50];
    let usedAPI = false;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') usedAPI = navigator.vibrate(pattern);
    } catch { usedAPI = false; }
    const w = $('watch');
    if (w) {
      w.classList.remove('buzz');
      void w.offsetWidth;
      w.classList.add('buzz');
      setTimeout(() => w.classList.remove('buzz'), 520);
    }
    return usedAPI;
  }

  const CUE_PRIORITY = { start: 'key', split: 'normal', half: 'key', hr: 'key', pause: 'key', resume: 'key', goal: 'critical', finish: 'critical', route: 'key', manual: 'manual' };
  function notifyCue(kind, text, opt) {
    opt = opt || {};
    const priority = opt.priority || CUE_PRIORITY[kind] || 'normal';
    const allowed = prefs.timing === 'auto'
      || (prefs.timing === 'key' && priority !== 'normal')
      || !!opt.manual;
    if (!allowed) return false;
    const methods = [];
    if (prefs.visual) { toast(text); methods.push('visual'); }
    const speechText = prefs.lang === 'zh-CN' ? opt.speechZh : text;
    if (prefs.voice && speak(speechText)) methods.push('voice');
    if (prefs.haptic) { vibrate(kind); methods.push('haptic'); }
    s.cues.unshift({ at: Math.round(s.seconds), kind, text, methods, priority });
    s.cues = s.cues.slice(0, 12);
    refreshCues();
    const liveCue = $('liveCue');
    if (liveCue) liveCue.innerHTML = cueMini();
    return true;
  }
  function methodsShort() {
    const m = [];
    if (prefs.visual) m.push('visual');
    if (prefs.voice) m.push('voice');
    if (prefs.haptic) m.push('haptic');
    return m.length ? m.join(' + ') : 'log only';
  }
  function cueRow(c) {
    const icons = c.methods.map(m => m === 'voice' ? '🔊' : m === 'haptic' ? '📳' : '👁').join('') || '·';
    return `<div class="cue"><span class="ic">${icons}</span><div><b>${esc(c.text)}</b><small>${fmt(c.at)} · ${c.methods.length ? c.methods.join(' · ') : 'log only'}</small></div></div>`;
  }
  function refreshCues() {
    const box = $('cueList');
    if (!box) return;
    box.innerHTML = s.cues.length
      ? s.cues.slice(0, 4).map(cueRow).join('')
      : '<div class="cue empty"><span class="ic">·</span><div><b>No cues yet</b><small>Cues show up here when the coach speaks, buzzes or shows a banner.</small></div></div>';
  }
  function cueMini() {
    const c = s.cues[0];
    if (!c) return '<span class="ic">👁</span><div><b>Coach is listening</b><small>Visual · voice · haptic cues land here</small></div>';
    const icons = c.methods.map(m => m === 'voice' ? '🔊' : m === 'haptic' ? '📳' : '👁').join('') || '·';
    const text = c.text.length > 96 ? c.text.slice(0, 94) + '…' : c.text;
    return `<span class="ic">${icons}</span><div><b>${esc(text)}</b><small>${fmt(c.at)} · ${c.methods.length ? c.methods.join(' · ') : 'log only'}</small></div>`;
  }

  /* ---------------- weather chrome ---------------- */
  function applyWeather() {
    if (screenEl) screenEl.dataset.weather = s.weather.cond;
    const sel = $('weatherSel');
    if (sel) sel.value = s.weather.cond;
  }
  function setWeather(cond) {
    if (!WEATHERS[cond]) return;
    s.weather = { ...WEATHERS[cond] };
    applyWeather();
    render();
    toast(`Weather set to ${s.weather.label} · AQI ${s.weather.aqi}`);
  }

  /* ---------------- pages ---------------- */
  const modeIcons = {
    distance: '<svg viewBox="0 0 24 24"><circle cx="6" cy="18" r="2.1"/><circle cx="18" cy="6" r="2.1"/><path d="M8 17.2c3.6-1 3-5 6.6-6.4"/></svg>',
    time: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.4"/><path d="M12 7.4V12l3.1 2"/></svg>',
    calories: '<svg viewBox="0 0 24 24"><path d="M12 3.2c3 4 5.4 6.4 5.4 9.8a5.4 5.4 0 0 1-10.8 0c0-3.4 2.4-5.8 5.4-9.8z"/><path d="M12 12.3c1 1.4 2 2.4 2 3.8a2 2 0 0 1-4 0c0-1.4 1-2.4 2-3.8z"/></svg>',
    free: '∞'
  };
  function modeDesc(k) {
    if (savedPlan && savedPlan.mode === k) return `${planLabel()} · ${fmtNum(savedPlan.goal)} ${C.modes[k].unit}`;
    return {
      distance: 'Set a distance in km',
      time: 'Set a duration in minutes',
      calories: 'Set an estimate in kcal',
      free: 'No finish line, stop anytime'
    }[k];
  }

  function buildPages() {
    switch (s.phase) {
      case 'setup': return [readyPage(), goalPage(), prefsPage(), routePage()];
      case 'count': return [countPage()];
      case 'run': return [livePage(), controlPage(), cuesPage()];
      case 'ending': return [endingPage()];
      case 'post': return [summaryPage(), heartPage(), recoveryPage(), planPage(), assistantPage()];
      default: return [''];
    }
  }

  function readyPage() {
    const w = s.weather;
    const r = s.route;
    return `<div class="fill ready">
      <p class="kicker">OUTDOOR RUN</p>
      <div class="weather-hero">
        <div class="temp">${w.temp}°<small>${w.label}</small></div>
        <div class="wchips">
          <span class="wchip aqi ${w.aqi > 50 ? 'bad' : ''}">AQI ${w.aqi} · ${aqiLabel(w.aqi)}</span>
          <span class="wchip">Wind ${w.wind} m/s</span>
          <span class="wchip">${w.humidity}% RH</span>
        </div>
      </div>
      <h1 class="title">Ready to run</h1>
      <p class="hint">${savedPlan ? `${planLabel()} · ${targetText(savedPlan.mode, savedPlan.goal)} · ${cap(savedPlan.feeling)}` : 'No saved plan yet'}</p>
      <button class="route-card ${r ? '' : 'empty'}" id="routeChip">
        ${r ? `<span class="rmap">${miniMap(r)}</span>` : '<span class="plus">+</span>'}
        <span><b>${r ? 'Loop route ready' : 'No route yet'}</b><small>${r ? `${fmtNum(r.km)} km · est. ${fmt(r.estSec)}` : 'Draw an area on the phone map'}</small></span>
        <span class="row-side">›</span>
      </button>
      <div class="push"></div>
      <button class="pill primary" data-start>Start run</button>
      <p class="foot">Swipe: goal · prefs · route</p>
    </div>`;
  }

  function goalPage() {
    const m = C.modes[s.mode];
    const savedMatch = savedPlan && savedPlan.mode === s.mode && savedPlan.goal === s.goal;
    return `<div class="fill">
      <div class="topbar"><button class="back" id="backSetup" aria-label="Back">‹</button><span class="kicker">GOAL</span></div>
      <div class="list modes">
        ${Object.keys(C.modes).map(k => `
          <button class="row mode-row ${s.mode === k ? 'on' : ''}" data-mode="${k}" aria-pressed="${s.mode === k}">
            <span class="mode-icon ${k}">${modeIcons[k]}</span>
            <span class="mode-text"><b>${C.modes[k].label}</b><small>${modeDesc(k)}</small></span>
            <span class="row-side">${s.mode === k ? '✓' : '›'}</span>
          </button>`).join('')}
      </div>
      <div class="big goal-value adjustable ${s.mode === 'free' ? 'free' : ''}" id="bigValue" role="slider" tabindex="0"
        aria-label="Target" aria-valuemin="${m.min}" aria-valuemax="${m.max}" aria-valuenow="${s.goal}">
        ${s.mode === 'free' ? '∞' : fmtNum(s.goal)}<small>${s.mode === 'free' ? '' : m.unit}</small>
      </div>
      <p class="hint">${s.mode === 'free' ? 'No target — stop any time' : 'Drag the number or turn the crown'}</p>
      <p class="foot">${savedMatch ? 'Loaded from your last plan' : (s.route && s.mode === 'distance' && Math.abs(s.goal - s.route.km) < .05 ? 'Matches the planned route' : 'Tap a type, then start')}</p>
      <div class="push"></div>
      <button class="pill primary" data-start>Start run</button>
    </div>`;
  }

  function toggleRow(key, label, sub, disabled) {
    const on = !!prefs[key];
    return `<button class="row small-row" data-pref="${key}" role="switch" aria-checked="${on}" ${disabled ? 'disabled aria-disabled="true"' : ''}>
      <span class="row-label-wrap"><span class="row-label">${label}</span><small class="sub">${sub}</small></span>
      <span class="toggle ${on ? 'on' : ''}" aria-hidden="true"></span>
    </button>`;
  }

  function prefsPage() {
    const t = prefs.timing;
    return `<div class="fill prefs">
      <p class="kicker">PERSONAL PREFS</p>
      <h1 class="title">Reminders</h1>
      <div class="seg" role="group" aria-label="Reminder timing">
        ${[['auto', 'Auto'], ['key', 'Key moments'], ['manual', 'Manual']].map(([k, l]) =>
          `<button class="seg-btn ${t === k ? 'on' : ''}" data-timing="${k}" aria-pressed="${t === k}">${l}</button>`).join('')}
      </div>
      <p class="hint tight">${t === 'auto' ? 'Splits, heart rate, pace and goal cues.'
        : t === 'key' ? 'Start, halfway, heart-rate warnings and finish only.'
          : 'Silent by default — ask for a cue whenever you want.'}</p>
      <div class="list">
        ${toggleRow('visual', 'Visual cue', 'Banner on the watch')}
        ${toggleRow('voice', 'Voice coach', 'Spoken cues')}
        ${toggleRow('haptic', 'Haptic buzz', 'Vibration pattern')}
      </div>
      <div class="list">
        ${toggleRow('useLastPlan', 'Use last plan', savedPlan ? `${planLabel()} · ${targetText(savedPlan.mode, savedPlan.goal)}` : 'Save a plan after a run', !savedPlan)}
        <div class="row small-row static">
          <span class="row-label-wrap"><span class="row-label">Coach language</span><small class="sub">Voice input + speech</small></span>
          <span class="seg tiny" style="margin-left:auto">
            ${[['en-US', 'EN'], ['zh-CN', 'ZH']].map(([k, l]) =>
              `<button class="seg-btn ${prefs.lang === k ? 'on' : ''}" data-lang="${k}" aria-pressed="${prefs.lang === k}">${l}</button>`).join('')}
          </span>
        </div>
      </div>
      <div class="push"></div>
      <button class="pill" id="previewCue">Preview a cue</button>
    </div>`;
  }

  function routePage() {
    if (!s.route) {
      return `<div class="fill center">
        <p class="kicker">ROUTE</p>
        <div class="empty-glyph">◌</div>
        <h1 class="title">No route yet</h1>
        <p class="hint">Draw an area on the phone map and the watch plans a loop inside it.</p>
        <button class="pill primary" id="sampleRoute">Plan a sample loop</button>
        <p class="foot">Phone map · simulated</p>
      </div>`;
    }
    const r = s.route;
    return `<div class="fill route-page">
      <p class="kicker">ROUTE</p>
      <div class="route-map">
        ${routeSvg(r)}
        <div class="rmap-badge"><b>${fmtNum(r.km)}</b><small>km</small></div>
        <div class="rmap-tag">${r.loops} lap · ${r.surface || 'Mixed street'}</div>
      </div>
      <div class="watch-card compact">
        <div class="sline"><span>Est. time</span><b>${fmt(r.estSec)}</b></div>
        <div class="sline"><span>Selected area</span><b>${r.areaKm2} km²</b></div>
        <div class="sline"><span>Source</span><b>Phone map</b></div>
      </div>
      <div class="push"></div>
      <div class="row-btns">
        <button class="pill primary" id="useRoute">Set as goal</button>
        <button class="pill" id="clearRoute">Clear</button>
      </div>
    </div>`;
  }

  function countPage() {
    return `<div class="fill center countdown">
      <p class="kicker">${targetText()}</p>
      <div class="count-num" id="countNum">3</div>
      <p class="hint">Get ready, run your own pace</p>
      <div class="push"></div>
      <button class="pill" id="cancelCount">Cancel</button>
    </div>`;
  }

  function mainMetric() {
    if (s.mode === 'calories') return { value: String(Math.round(s.distance * 60)), unit: 'kcal' };
    if (s.mode === 'time' || s.mode === 'free') return { value: fmt(s.seconds), unit: '' };
    return { value: s.distance.toFixed(2), unit: 'km' };
  }
  function progressLeft() {
    if (s.mode === 'free') return 'Free run · no target';
    if (s.mode === 'time') return `${fmt(s.seconds)} / ${fmtNum(s.goal)} min`;
    if (s.mode === 'calories') return `${Math.round(s.distance * 60)} / ${s.goal} kcal`;
    return `${s.distance.toFixed(2)} / ${fmtNum(s.goal)} km`;
  }
  function progressPct() {
    if (s.mode === 'free') return '';
    return Math.min(100, Math.floor(C.progress(s))) + '%';
  }
  function ctrlGoal() {
    if (s.mode === 'free') return 'Free run';
    return targetText() + (s.autoAdjusts ? ` · adjusted ${s.autoAdjusts}×` : '');
  }
  function autoNote() {
    if (s.paused) return 'Paused · heart rate and pace checks resume on continue';
    if (s.highFor >= 45) return '<strong>Heart rate high</strong> · holding to see if it settles';
    if (s.autoAdjusts) return `Coach adjusted ${s.autoAdjusts}× · target ${targetText()}`;
    if (s.cooldown > s.seconds) return 'Holding current target · quiet for 10 minutes';
    return 'Coach is watching heart rate and pace';
  }
  function sysState() {
    if (s.paused) return { text: 'Paused', warn: false };
    if (s.highFor >= 45) return { text: 'Watching', warn: true };
    if (s.autoAdjusts) return { text: 'Adjusted', warn: false };
    if (s.cooldown > s.seconds) return { text: 'Holding', warn: false };
    return { text: 'Steady', warn: false };
  }
  function sysNote() {
    if (s.paused) return 'Checks resume when you continue.';
    if (s.highFor >= 45) return 'Heart rate has been high — checking whether to adjust the target.';
    if (s.autoAdjusts) return `Target eased and pace slowed (${s.autoAdjusts}×).`;
    if (s.cooldown > s.seconds) return 'Keeping your target. No repeat advice for 10 minutes.';
    return 'Watching heart rate and pace. Advice appears only when it stays high.';
  }
  function routeProgressText() {
    if (!s.route) return '';
    const left = Math.max(0, s.route.km - s.distance);
    return `${left.toFixed(2)} km to finish the loop`;
  }

  function livePage() {
    const metric = mainMetric();
    const z = C.zoneOf(s.hr);
    const altIsDistance = s.mode === 'time' || s.mode === 'free';
    const altValue = altIsDistance ? s.distance.toFixed(2) : fmt(s.seconds);
    const altUnit = altIsDistance ? 'km' : 'elapsed';
    return `<div class="fill">
      <div class="runhead">
        <p class="kicker">OUTDOOR RUN</p>
        <span class="live ${s.paused ? 'paused' : ''}" id="runState">${s.paused ? 'PAUSED' : 'LIVE'}</span>
      </div>
      <div class="wstrip"><span class="dot"></span>${s.weather.temp}° ${s.weather.label} · <span class="aqi">AQI ${s.weather.aqi} ${aqiLabel(s.weather.aqi)}</span></div>
      <div class="big run-metric"><span id="mainValue">${metric.value}</span><small id="mainUnit">${metric.unit}</small></div>
      <p class="hint" id="goalKicker">${s.mode === 'free' ? 'Free run · no target' : `Target ${targetText()}`}</p>
      <div class="stats">
        <div><small>${altIsDistance ? 'DISTANCE' : 'TIME'}</small><b id="tAlt">${altValue}</b><em id="altUnit">${altUnit}</em></div>
        <div><small>PACE</small><b id="tPace">${fmt(s.pace)}</b><em>min/km</em></div>
        <div><small>HEART</small><b><i>♥</i><span id="tHr" class="${s.hr === null ? '' : 'z' + z}">${s.hr === null ? '—' : s.hr}</span></b><em id="hrZone">${s.hr === null ? 'no data' : `${zoneName(z)} · Z${z}`}</em></div>
      </div>
      <div class="bar"><i id="bar" style="width:${C.progress(s)}%"></i></div>
      <div class="goal-line"><span id="goalLeft">${progressLeft()}</span><b id="goalPct">${progressPct()}</b></div>
      <div class="live-cue" id="liveCue">${cueMini()}</div>
      ${s.route ? `<div class="route-line" id="routeLine">${miniMap(s.route)}<span>${routeProgressText()}</span></div>` : ''}
      <p class="run-note" id="autoNote">${autoNote()}</p>
    </div>`;
  }

  function controlPage() {
    const z = C.zoneOf(s.hr);
    return `<div class="fill">
      <div class="topbar"><span class="kicker" id="ctrlKicker">${s.paused ? 'PAUSED' : 'RUNNING'}</span></div>
      <h1 class="title">Controls</h1>
      <button class="pill ${s.paused ? 'primary' : 'warn'}" id="pauseBtn">${s.paused ? 'Resume' : 'Pause'}</button>
      <button class="pill danger" id="endBtn">Finish</button>
      <div class="watch-card">
        <div class="sline"><span>Coach state</span><b class="state ${sysState().warn ? 'warn' : ''}" id="sysState">${sysState().text}</b></div>
        <div class="divider"></div>
        <div class="sline"><span>Heart rate</span><b id="ctrlHr">${s.hr === null ? 'no data' : `${s.hr} bpm · ${zoneName(z)}`}</b></div>
        <div class="sline"><span>Target</span><b id="ctrlGoal">${ctrlGoal()}</b></div>
        <div class="sline"><span>Cues</span><b>${methodsShort()} · ${prefs.timing}</b></div>
        <p id="sysNote">${sysNote()}</p>
      </div>
      <div class="push"></div>
      <p class="hint">Swipe for live data and cues</p>
    </div>`;
  }

  function cuesPage() {
    return `<div class="fill">
      <p class="kicker">CUES</p>
      <h1 class="title">Reminders</h1>
      <div class="cue-list" id="cueList">${s.cues.length ? s.cues.slice(0, 4).map(cueRow).join('')
        : '<div class="cue empty"><span class="ic">·</span><div><b>No cues yet</b><small>Cues show up here when the coach speaks, buzzes or shows a banner.</small></div></div>'}</div>
      <button class="pill" id="cueNow">Send a cue now</button>
      <p class="foot">${prefs.timing === 'manual' ? 'Manual timing' : prefs.timing === 'key' ? 'Key moments only' : 'Automatic timing'} · ${methodsShort()}</p>
    </div>`;
  }

  function endingPage() {
    const r = resultView();
    return `<div class="fill center">
      <p class="kicker">FINISH RUN</p>
      <h1 class="title">Finish this run?</h1>
      <div class="big sub">${r.value}<small>${r.unit}</small></div>
      <p class="hint">${r.status}</p>
      <div class="push"></div>
      <button class="pill primary" id="confirmEnd">Finish &amp; review</button>
      <button class="pill" id="resumeRun">Keep running</button>
    </div>`;
  }

  /* ---------------- post-run ---------------- */
  function resultView() {
    const ref = s.mode === 'free' && s.completedTarget ? s.completedTarget : s;
    const mode = ref.mode, goal = ref.goal;
    const raw = mode === 'calories' ? s.distance * 60 : mode === 'time' ? s.seconds / 60 : s.distance;
    const reached = mode !== 'free' && raw + 1e-7 >= goal;
    const pct = mode === 'free' ? null : reached ? 100 : Math.min(99.9, Math.floor(raw / goal * 1000) / 10);
    const value = mode === 'time' ? fmt(s.seconds) : mode === 'calories' ? String(Math.floor(raw * 10 + 1e-7) / 10) : s.distance.toFixed(2);
    const unit = mode === 'calories' ? 'kcal' : mode === 'time' ? '' : 'km';
    const quantity = mode === 'time' ? String(Math.floor(raw * 10 + 1e-7) / 10) : value;
    const status = mode === 'free' ? 'Free run recorded'
      : `${reached ? 'Target reached' : 'Target not reached'} · ${quantity} / ${goal} ${C.modes[mode].unit}`;
    return { mode, goal, raw, value, unit, pct, reached, status };
  }

  function summaryPage() {
    const r = resultView();
    return `<div class="fill center">
      <p class="kicker">RUN COMPLETE</p>
      <div class="ring ${r.pct === null ? 'free' : ''}" style="--p:${r.pct === null ? 100 : r.pct}">
        <div><b>${r.pct === null ? '∞' : r.pct + '%'}</b><small>${r.pct === null ? 'free run' : r.reached ? 'goal met' : 'of goal'}</small></div>
      </div>
      <div class="big sub">${r.value}<small>${r.unit}</small></div>
      <div class="pair">
        <div><small>TIME</small><b>${fmt(s.seconds)}</b></div>
        <div><small>CALORIES · EST.</small><b>${Math.round(s.distance * 60)}</b></div>
      </div>
      <div class="avg-pace"><span>Avg pace</span><b>${avgPace()} /km</b></div>
      ${s.laps.length ? `<p class="foot">Manual laps: ${s.laps.length} · last at ${fmt(s.laps[s.laps.length - 1].seconds)}</p>` : ''}
      <p class="foot">${s.weather.temp}° ${s.weather.label} · AQI ${s.weather.aqi} ${aqiLabel(s.weather.aqi)}</p>
      <div class="push"></div>
      <button class="pill primary" id="doneBtn">Done</button>
    </div>`;
  }

  function heartPage() {
    const sum = C.summarize(s.samples, s.seconds);
    return `<div class="fill hr-page">
      <p class="kicker">POST-RUN</p>
      <div class="hr-head">
        <h1 class="title">Heart rate</h1>
        <div class="hr-nums">
          <span><b>${sum.avg == null ? '—' : sum.avg}</b><small>avg</small></span>
          <span><b>${sum.max == null ? '—' : sum.max}</b><small>max</small></span>
        </div>
      </div>
      <div class="hr-chart">${hrChartSvg(s.samples, s.seconds, sum)}</div>
      <div class="stage-list">
        ${sum.stages.map(st => `<div class="stage-row"><i class="zdot z${st.zone}" style="background:${C.zoneMeta(st.zone).color}"></i><span class="stage-name">${st.label}</span><span class="stage-time">${fmt(st.from)}–${fmt(st.to)}</span><b>${st.avg == null ? '—' : st.avg + ' bpm'}</b></div>`).join('')}
      </div>
      <div class="zone-bar">${sum.zones.filter(z => z.pct > 0).map(z => `<i style="width:${z.pct}%;background:${z.color}" title="Z${z.z} ${z.name}"></i>`).join('')}</div>
      <div class="zone-legend">${sum.zones.filter(z => z.pct > 0).map(z => `<span><i style="background:${z.color}"></i>Z${z.z} ${z.pct}%</span>`).join('')}</div>
      <p class="foot">Zones: Easy · Aerobic · Tempo · Threshold · Max · simulated</p>
    </div>`;
  }

  function recoveryPage() {
    return `<div class="fill">
      <p class="kicker">RECOVERY</p>
      <h1 class="title">Cool down</h1>
      <div class="tips">
        <div class="tip"><span class="emoji">💧</span><div><b>Drink to thirst</b><small>Water first; more if you sweated a lot.</small></div></div>
        <div class="tip"><span class="emoji">🥣</span><div><b>Eat a normal meal</b><small>Carbs and protein are enough — no need to eat back every calorie.</small></div></div>
        <div class="tip"><span class="emoji">🌿</span><div><b>Keep moving gently</b><small>Five minutes of walking helps you settle.</small></div></div>
      </div>
      <div class="push"></div>
      <p class="foot">General guidance · not personal nutrition advice</p>
    </div>`;
  }

  function planPage() {
    const mode = s.next ? s.next.mode : 'distance';
    const m = C.modes[mode];
    const goal = s.next ? s.next.goal : 0;
    return `<div class="fill plan-page">
      <p class="kicker">NEXT PLAN</p>
      <h1 class="title">How did it feel?</h1>
      <div class="list plan-feelings" role="group" aria-label="Run effort">
        ${[['easy', 'Easy'], ['moderate', 'Moderate'], ['hard', 'Hard']].map(([k, l]) => `
          <button class="row ${s.feeling === k ? 'on' : ''}" data-feel="${k}" aria-pressed="${s.feeling === k}">
            <span class="row-label">${l}</span><span class="row-side">${s.feeling === k ? '✓' : ''}</span>
          </button>`).join('')}
      </div>
      <div class="big sub goal-value adjustable" id="nextValue" role="slider" tabindex="0" aria-label="Next target"
        aria-valuemin="${m.min}" aria-valuemax="${m.max}" aria-valuenow="${goal}">
        ${fmtNum(goal)}<small>${m.unit}</small>
      </div>
      <p class="hint">Drag the number to adjust the next target</p>
      <div class="push"></div>
      <button class="pill primary" id="savePlanBtn">${s.planSaved ? 'Saved ✓' : 'Save plan'}</button>
      <p class="foot">Suggestions are editable · stored on this watch</p>
    </div>`;
  }

  function assistantPage() {
    return `<div class="fill assistant-page">
      <div class="ashead"><p class="kicker">RUNNING PARTNER</p><span class="ai-badge off" id="aiBadge">AI · local</span></div>
      <div class="chat" id="chat"></div>
      <div class="chips">
        ${['How do I recover?', 'What should I eat?', 'Next plan?', 'How was my heart rate?'].map(q => `<button class="chip" data-ask="${q}">${q}</button>`).join('')}
      </div>
      <div class="ask-row">
        <input id="askInput" type="text" placeholder="Ask about recovery, plan…" autocomplete="off" aria-label="Ask the coach">
        <button class="send" id="askSend" aria-label="Send">↑</button>
      </div>
      <button class="pill mic-pill" id="dictateBtn">🎙 Ask by voice</button>
      <p class="hint" style="margin-top:4px">AI coach · not medical advice</p>
    </div>`;
  }

  /* ---------------- chart + mini maps ---------------- */
  function hrChartSvg(samples, total, sum) {
    const W = 268, H = 118, L = 27, R = 8, T = 8, B = 17;
    const spanX = W - L - R;
    const lo = 90, hi = 200;
    const xOf = t => L + spanX * (total > 0 ? clamp(t / total, 0, 1) : 0);
    const yOf = hr => T + (H - T - B) * (1 - (clamp(hr, lo, hi) - lo) / (hi - lo));
    let out = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Heart rate by stage">`;
    C.ZONES.forEach(z => {
      const top = yOf(Math.min(hi, z.hi)), bottom = yOf(Math.max(lo, z.lo));
      if (bottom - top < 1) return;
      out += `<rect x="${L}" y="${top.toFixed(1)}" width="${spanX}" height="${(bottom - top).toFixed(1)}" fill="${z.color}" opacity=".12"/>`;
      out += `<text x="${L - 4}" y="${((top + bottom) / 2 + 2.6).toFixed(1)}" text-anchor="end" font-size="7" fill="${z.color}">Z${z.z}</text>`;
      if (z.hi < hi) out += `<line x1="${L}" x2="${W - R}" y1="${top.toFixed(1)}" y2="${top.toFixed(1)}" stroke="#242427" stroke-width=".8"/>`;
    });
    C.stageSlices(total).slice(1).forEach(st => {
      const x = xOf(st.from).toFixed(1);
      out += `<line x1="${x}" y1="${T}" x2="${x}" y2="${H - B}" stroke="#4a4a4d" stroke-width=".8" stroke-dasharray="2 3"/>`;
    });
    const list = (samples || []).filter(Boolean);
    if (!list.some(p => Number.isFinite(p.hr))) {
      out += `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" font-size="8" fill="#8e8e93">No heart-rate data</text>`;
    } else {
      let d = '', pen = false, prevT = null;
      for (const p of list) {
        if (!Number.isFinite(p.hr)) { pen = false; prevT = null; continue; }
        if (prevT !== null && p.t - prevT > 90) pen = false;
        d += `${pen ? 'L' : 'M'}${xOf(p.t).toFixed(1)} ${yOf(p.hr).toFixed(1)} `;
        pen = true; prevT = p.t;
      }
      out += `<path d="${d}" fill="none" stroke="#ff375f" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`;
      if (sum && sum.avg != null) {
        const y = yOf(sum.avg).toFixed(1);
        out += `<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" stroke="#ffffff" stroke-opacity=".4" stroke-width=".8" stroke-dasharray="3 3"/>`;
        out += `<text x="${W - R - 1}" y="${(yOf(sum.avg) - 3).toFixed(1)}" text-anchor="end" font-size="6.5" fill="#e0e0e0">avg ${sum.avg}</text>`;
      }
    }
    out += `<text x="${L}" y="${H - 4}" font-size="6.5" fill="#8e8e93">0:00</text>`;
    out += `<text x="${W - R}" y="${H - 4}" text-anchor="end" font-size="6.5" fill="#8e8e93">${fmt(total)}</text>`;
    out += '</svg>';
    return out;
  }

  const MAP_BASE = `
    <rect width="300" height="240" fill="#e7ede2"/>
    <g fill="#dce3d7">
      <rect x="12" y="14" width="58" height="34" rx="4"/>
      <rect x="84" y="8" width="70" height="30" rx="4"/>
      <rect x="190" y="12" width="52" height="30" rx="4"/>
      <rect x="250" y="18" width="42" height="26" rx="4"/>
      <rect x="10" y="104" width="34" height="30" rx="3"/>
      <rect x="198" y="116" width="62" height="40" rx="4"/>
      <rect x="214" y="168" width="74" height="50" rx="4"/>
      <rect x="120" y="212" width="86" height="20" rx="4"/>
      <rect x="252" y="74" width="40" height="30" rx="4"/>
      <rect x="8" y="196" width="28" height="34" rx="3"/>
    </g>
    <path d="M18 150 Q46 116 100 120 Q156 114 176 146 Q190 178 158 206 Q96 228 46 208 Q14 184 18 150Z" fill="#cfe4c2"/>
    <g fill="#b6d5a3" opacity=".85">
      <circle cx="62" cy="166" r="4"/><circle cx="92" cy="152" r="3"/><circle cx="120" cy="168" r="4"/>
      <circle cx="142" cy="186" r="3"/><circle cx="78" cy="196" r="3"/>
    </g>
    <path d="M0 58 C52 44 92 82 148 68 C198 56 246 76 300 60 L300 96 C246 112 198 92 148 104 C92 118 52 80 0 94Z" fill="#cfe0ea"/>
    <g stroke="#f8faf4" stroke-width="9" stroke-linecap="round" fill="none">
      <path d="M0 112 H300"/><path d="M148 0 V240"/><path d="M0 212 H300"/>
      <path d="M66 0 V240"/><path d="M236 96 V240"/><path d="M0 24 H300"/>
    </g>
    <g stroke="#e2e8dc" stroke-width="1.1" stroke-dasharray="4 6" fill="none">
      <path d="M0 112 H300"/><path d="M148 0 V240"/><path d="M0 212 H300"/>
      <path d="M66 0 V240"/><path d="M236 96 V240"/>
    </g>
    <g fill="#94a08e" font-size="5.4" letter-spacing=".6" font-family="system-ui,sans-serif">
      <text x="8" y="108">RIVER RD</text><text x="154" y="128">MAIN ST</text>
      <text x="74" y="34">NORTH AVE</text><text x="8" y="84" fill="#7f9db0">RIVER</text>
      <text x="50" y="182" fill="#7d9a6c" letter-spacing="1.2">PARK</text><text x="240" y="132">EAST ST</text>
    </g>`;

  const DARK_BASE = `
    <rect width="300" height="240" fill="#0d0f11"/>
    <g fill="#15191d">
      <rect x="12" y="14" width="58" height="34" rx="4"/><rect x="84" y="8" width="70" height="30" rx="4"/>
      <rect x="190" y="12" width="52" height="30" rx="4"/><rect x="250" y="18" width="42" height="26" rx="4"/>
      <rect x="10" y="104" width="34" height="30" rx="3"/><rect x="198" y="116" width="62" height="40" rx="4"/>
      <rect x="214" y="168" width="74" height="50" rx="4"/><rect x="120" y="212" width="86" height="20" rx="4"/>
    </g>
    <path d="M18 150 Q46 116 100 120 Q156 114 176 146 Q190 178 158 206 Q96 228 46 208 Q14 184 18 150Z" fill="#14231a"/>
    <path d="M0 58 C52 44 92 82 148 68 C198 56 246 76 300 60 L300 96 C246 112 198 92 148 104 C92 118 52 80 0 94Z" fill="#101c24"/>
    <g stroke="#232a2e" stroke-width="5" stroke-linecap="round" fill="none">
      <path d="M0 112 H300"/><path d="M148 0 V240"/><path d="M0 212 H300"/>
      <path d="M66 0 V240"/><path d="M236 96 V240"/><path d="M0 24 H300"/>
    </g>`;

  function routePolyline(r, color, width, opacity) {
    return `<polyline points="${r.points.map(p => p.join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" opacity="${opacity}"/>`;
  }
  function regionRect(r) {
    return `<rect x="${r.region.x}" y="${r.region.y}" width="${r.region.w}" height="${r.region.h}" fill="rgba(182,255,60,.08)" stroke="rgba(255,255,255,.5)" stroke-width="1.4" stroke-dasharray="5 4"/>`;
  }
  function routeBox(r, pad) {
    const pts = r.points.concat(r.waypoints || []);
    let minX = 300, minY = 240, maxX = 0, maxY = 0;
    pts.forEach(p => {
      minX = Math.min(minX, p[0]); minY = Math.min(minY, p[1]);
      maxX = Math.max(maxX, p[0]); maxY = Math.max(maxY, p[1]);
    });
    minX = Math.min(minX, r.region.x); minY = Math.min(minY, r.region.y);
    maxX = Math.max(maxX, r.region.x + r.region.w); maxY = Math.max(maxY, r.region.y + r.region.h);
    pad = pad === undefined ? 14 : pad;
    minX = clamp(minX - pad, 0, 300); minY = clamp(minY - pad, 0, 240);
    maxX = clamp(maxX + pad, 0, 300); maxY = clamp(maxY + pad, 0, 240);
    return { x: minX, y: minY, w: Math.max(40, maxX - minX), h: Math.max(40, maxY - minY) };
  }
  function miniMap(r) {
    const p = r.points[0];
    const b = routeBox(r, 8);
    return `<svg viewBox="${b.x} ${b.y} ${b.w} ${b.h}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      ${DARK_BASE}${routePolyline(r, '#b6ff3c', 12, '.3')}${routePolyline(r, '#b6ff3c', 7, '1')}
      <circle cx="${p[0]}" cy="${p[1]}" r="9" fill="#fff"/><circle cx="${p[0]}" cy="${p[1]}" r="5" fill="#b6ff3c"/>
    </svg>`;
  }
  function routeSvg(r) {
    const p = r.points[0];
    const b = routeBox(r, 22);
    return `<svg viewBox="${b.x} ${b.y} ${b.w} ${b.h}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Planned loop route">
      ${DARK_BASE}${regionRect(r)}${routePolyline(r, '#b6ff3c', 9, '.24')}${routePolyline(r, '#b6ff3c', 5, '1')}
      <circle cx="${p[0]}" cy="${p[1]}" r="10" fill="#0d0f11" stroke="#fff" stroke-width="2"/>
      <circle cx="${p[0]}" cy="${p[1]}" r="4" fill="#b6ff3c"/>
    </svg>`;
  }

  /* ---------------- render + bind ---------------- */
  function render() {
    const changed = phaseKey !== s.phase;
    phaseKey = s.phase;
    if (changed) pageIndex = 0;
    if (s.phase !== 'run') closeSheet();

    const pages = buildPages();
    pager.innerHTML = pages.map(html => `<div class="page-wrap"><div class="page">${html}</div></div>`).join('');
    dots.innerHTML = pages.length > 1
      ? pages.map((_, i) => `<i class="${i === pageIndex ? 'on' : ''}"></i>`).join('')
      : '';

    bind();
    updateSideKeys();
    pager.scrollLeft = pageIndex * pager.clientWidth;

    if (s.phase === 'run') updateLive();
    if (s.phase === 'post' && pageIndex === 4) drawChat();
    if (screenEl) {
      screenEl.dataset.phase = s.phase;
      screenEl.dataset.weather = s.weather.cond;
    }
    paintAI();
    renderMapLayers();
    updatePhoneSheet();
  }

  function bind() {
    const each = (sel, fn) => pager.querySelectorAll(sel).forEach(fn);

    if (s.phase === 'setup') {
      each('[data-mode]', b => b.onclick = () => {
        const k = b.dataset.mode;
        s.mode = k;
        s.goal = (savedPlan && savedPlan.mode === k) ? savedPlan.goal : defaultGoal(k);
        tick();
        render();
      });
      each('[data-start]', b => b.onclick = startCountdown);
      on('backSetup', () => { pageIndex = 0; tick(); render(); });
      each('[data-timing]', b => b.onclick = () => {
        prefs.timing = b.dataset.timing;
        savePrefs();
        tick();
        render();
        toast(prefs.timing === 'auto' ? 'Cue timing: Automatic' : prefs.timing === 'key' ? 'Cue timing: Key moments' : 'Cue timing: Manual');
      });
      each('[data-pref]', b => b.onclick = () => {
        const k = b.dataset.pref;
        prefs[k] = !prefs[k];
        savePrefs();
        if (k === 'voice' && !prefs.voice) { try { window.speechSynthesis.cancel(); } catch {} }
        tick();
        render();
      });
      each('[data-lang]', b => b.onclick = () => {
        prefs.lang = b.dataset.lang;
        savePrefs();
        tick();
        render();
      });
      on('previewCue', () => {
        notifyCue('manual', `Preview: ${methodsShort().replace(/ \+ /g, ', ')}. ${targetText()} is your target.`, {
          manual: true,
          speechZh: `这是语音提醒预览。当前目标是${targetTextZh()}。`
        });
      });
      on('routeChip', () => goPage(3));
      on('sampleRoute', () => planRouteFromPhone({ x: 46, y: 118, w: 156, h: 98 }));
      on('useRoute', () => {
        if (!s.route) return;
        s.mode = 'distance';
        s.goal = s.route.km;
        render();
        toast(`Target set to ${fmtNum(s.route.km)} km`);
        goPage(0);
      });
      on('clearRoute', () => {
        s.route = null;
        render();
        updatePhoneSheet();
        toast('Route cleared');
        goPage(0);
      });
    } else if (s.phase === 'count') {
      on('cancelCount', cancelCountdown);
    } else if (s.phase === 'run') {
      on('pauseBtn', togglePause);
      on('endBtn', requestEnd);
      on('cueNow', () => {
        const z = C.zoneOf(s.hr);
        notifyCue('manual', `${fmt(s.seconds)} in. ${s.distance.toFixed(2)} km. ${s.hr === null ? 'No heart rate.' : `Heart rate ${s.hr}, ${zoneName(z)}.`}`, {
          manual: true,
          speechZh: `已跑${durationZh(s.seconds)}，距离${fmtNum(s.distance)}公里。${heartRateZh()}`
        });
      });
    } else if (s.phase === 'ending') {
      on('confirmEnd', finish);
      on('resumeRun', cancelEnd);
    } else if (s.phase === 'post') {
      on('doneBtn', done);
      on('savePlanBtn', savePlan);
      on('dictateBtn', dictate);
      on('askSend', sendFromInput);
      each('[data-feel]', b => b.onclick = () => {
        s.feeling = b.dataset.feel;
        s.next = C.nextGoal(s, s.feeling);
        s.next.goal = clamp(settle(s.next.goal, stepFor(s.next.mode)), C.modes[s.next.mode].min, C.modes[s.next.mode].max);
        s.dirty = true;
        s.planSaved = false;
        tick();
        render();
      });
      each('[data-ask]', b => b.onclick = () => ask(b.dataset.ask));
      bindAskInput();
    }
    paintAI();
  }

  function bindAskInput() {
    const input = $('askInput');
    if (input && !input.dataset.bound) {
      input.dataset.bound = '1';
      input.value = askDraft;
      input.addEventListener('input', () => { askDraft = input.value; });
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
          e.preventDefault();
          sendFromInput();
        }
      });
    }
  }
  function sendFromInput() {
    const input = $('askInput');
    const text = input?.value.trim();
    if (!text || s.thinking) return;
    stopListening();
    askDraft = '';
    input.value = '';
    return ask(text);
  }

  function updateDots() {
    const n = pager.children.length;
    dots.innerHTML = n > 1 ? Array.from({ length: n }, (_, i) => `<i class="${i === pageIndex ? 'on' : ''}"></i>`).join('') : '';
  }
  function shownIndex() {
    if (!pager.clientWidth || !pager.children.length) return pageIndex;
    return clamp(Math.round(pager.scrollLeft / pager.clientWidth), 0, pager.children.length - 1);
  }
  function goPage(i, smooth = true) {
    const max = Math.max(0, pager.children.length - 1);
    pageIndex = clamp(i, 0, max);
    updateDots();
    const animate = smooth && document.visibilityState !== 'hidden';
    pager.scrollTo({ left: pageIndex * pager.clientWidth, behavior: animate ? 'smooth' : 'auto' });
    if (s.phase === 'post' && pageIndex === 4) drawChat();
    if (s.phase === 'run' && pageIndex === 2) refreshCues();
  }
  pager.addEventListener('scroll', () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      const i = Math.round(pager.scrollLeft / Math.max(1, pager.clientWidth));
      if (i !== pageIndex && i >= 0 && i < pager.children.length) {
        pageIndex = i;
        updateDots();
        if (s.phase === 'post' && i === 4) drawChat();
        if (s.phase === 'run' && i === 2) refreshCues();
      }
    }, 90);
  });
  window.addEventListener('resize', () => { pager.scrollLeft = pageIndex * pager.clientWidth; });

  /* mouse swipe between pages */
  let swipeStart = null;
  pager.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch') return;
    if (e.target.closest('button,input,a,textarea,.adjustable')) return;
    swipeStart = { x: e.clientX, y: e.clientY };
  });
  window.addEventListener('pointerup', e => {
    if (!swipeStart) return;
    const dx = e.clientX - swipeStart.x, dy = e.clientY - swipeStart.y;
    swipeStart = null;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.3) goPage(pageIndex + (dx < 0 ? 1 : -1));
  });

  window.addEventListener('keydown', e => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); goPage(pageIndex + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); goPage(pageIndex - 1); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const a = currentAdjust();
      if (a) { e.preventDefault(); a.set(a.get() + (e.key === 'ArrowUp' ? a.step : -a.step)); }
    }
  });

  /* ---------------- crown / drag adjustment ---------------- */
  function currentAdjust() {
    const shown = shownIndex();
    if (s.phase === 'setup' && shown === 1 && s.mode !== 'free') {
      return { step: stepFor(s.mode), get: () => s.goal, set: setSetupGoal };
    }
    if (s.phase === 'post' && shown === 3 && s.next) {
      return { step: stepFor(s.next.mode), get: () => s.next.goal, set: setNextGoal };
    }
    return null;
  }
  function beginAdjust(e) {
    const a = currentAdjust();
    if (!a) return;
    e.preventDefault();
    dragState = { a, y: e.clientY, start: a.get(), last: a.get() };
    document.body.style.cursor = 'ns-resize';
  }
  function moveAdjust(e) {
    if (!dragState) return;
    const detents = Math.round((dragState.y - e.clientY) / 14);
    const next = dragState.start + detents * dragState.a.step;
    if (next !== dragState.last) {
      dragState.last = next;
      dragState.a.set(next);
    }
  }
  function endAdjust() {
    dragState = null;
    document.body.style.cursor = '';
  }
  window.addEventListener('pointermove', moveAdjust);
  window.addEventListener('pointerup', endAdjust);
  window.addEventListener('pointercancel', endAdjust);

  const crown = $('crown');
  if (crown) {
    crown.addEventListener('pointerdown', beginAdjust);
    crown.addEventListener('wheel', e => {
      e.preventDefault();
      const a = currentAdjust();
      if (!a) return;
      a.set(a.get() + (e.deltaY < 0 ? a.step : -a.step));
    }, { passive: false });
    crown.addEventListener('keydown', e => {
      const a = currentAdjust();
      if (!a) return;
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        a.set(a.get() + (e.key === 'ArrowUp' ? a.step : -a.step));
      }
    });
  }
  pager.addEventListener('pointerdown', e => {
    if (e.target.closest('.adjustable')) beginAdjust(e);
  }, { passive: false });
  pager.addEventListener('wheel', e => {
    if (!e.target.closest('.adjustable')) return;
    const a = currentAdjust();
    if (!a) return;
    e.preventDefault();
    a.set(a.get() + (e.deltaY < 0 ? a.step : -a.step));
  }, { passive: false });

  function paintGoal() {
    const big = $('bigValue');
    if (!big) return;
    const m = C.modes[s.mode];
    big.innerHTML = s.mode === 'free' ? '∞' : `${fmtNum(s.goal)}<small>${m.unit}</small>`;
    big.setAttribute('aria-valuenow', s.goal);
  }
  function setSetupGoal(v) {
    const m = C.modes[s.mode];
    s.goal = clamp(settle(v, stepFor(s.mode)), m.min, m.max);
    paintGoal();
    tick();
  }
  function paintNext() {
    if (!s.next) return;
    const m = C.modes[s.next.mode];
    const big = $('nextValue');
    if (big) {
      big.innerHTML = `${fmtNum(s.next.goal)}<small>${m.unit}</small>`;
      big.setAttribute('aria-valuenow', s.next.goal);
    }
    const save = $('savePlanBtn');
    if (save) save.textContent = s.planSaved ? 'Saved ✓' : 'Save plan';
  }
  function setNextGoal(v) {
    if (!s.next) return;
    const m = C.modes[s.next.mode];
    s.next.goal = clamp(settle(v, stepFor(s.next.mode)), m.min, m.max);
    s.dirty = true;
    s.planSaved = false;
    paintNext();
    tick();
  }

  /* ---------------- live updates ---------------- */
  function setText(id, text) { const el = $(id); if (el) el.textContent = text; }
  function updateLive() {
    if (s.phase !== 'run') return;
    const m = mainMetric();
    setText('mainValue', m.value);
    setText('mainUnit', m.unit);
    const altIsDistance = s.mode === 'time' || s.mode === 'free';
    setText('tAlt', altIsDistance ? s.distance.toFixed(2) : fmt(s.seconds));
    setText('altUnit', altIsDistance ? 'km' : 'elapsed');
    setText('tPace', fmt(s.pace));
    if (s.mode === 'free') setText('goalKicker', 'Free run · no target');
    else setText('goalKicker', `Target ${targetText()}`);
    const bar = $('bar');
    if (bar) bar.style.width = Math.min(100, C.progress(s)) + '%';
    setText('goalLeft', progressLeft());
    setText('goalPct', progressPct());

    const z = C.zoneOf(s.hr);
    setText('tHr', s.hr === null ? '—' : s.hr);
    const hr = $('tHr');
    if (hr) {
      for (let n = 1; n <= 5; n++) hr.classList.remove('z' + n);
      if (s.hr !== null) hr.classList.add('z' + z);
    }
    setText('hrZone', s.hr === null ? 'no data' : `${zoneName(z)} · Z${z}`);

    const note = $('autoNote');
    if (note) note.innerHTML = autoNote();
    const live = $('runState');
    if (live) {
      live.textContent = s.paused ? 'PAUSED' : 'LIVE';
      live.classList.toggle('paused', s.paused);
    }
    setText('ctrlKicker', s.paused ? 'PAUSED' : 'RUNNING');
    setText('ctrlHr', s.hr === null ? 'no data' : `${s.hr} bpm · ${zoneName(z)}`);
    setText('ctrlGoal', ctrlGoal());
    const st = sysState();
    const stEl = $('sysState');
    if (stEl) { stEl.textContent = st.text; stEl.classList.toggle('warn', st.warn); }
    setText('sysNote', sysNote());
    const liveCue = $('liveCue');
    if (liveCue) liveCue.innerHTML = cueMini();
    const rl = $('routeLine');
    if (rl && s.route) {
      const label = rl.querySelector('span');
      if (label) label.textContent = routeProgressText();
    }
  }

  /* ---------------- simulation ---------------- */
  function simulateBody() {
    if (s.hrMissing || !s.autoBody) return;
    const base = clamp(150 - (s.pace - 400) * 0.22, 122, 186);
    const drift = Math.min(20, s.seconds / 60 * 1.6);
    const target = clamp(base + drift + Math.sin(s.seconds / 75) * 2, 110, 196);
    s.hr = clamp(Math.round(s.hr + (target - s.hr) * 0.35), 110, 196);
  }
  function pushSample() {
    const last = s.samples[s.samples.length - 1];
    const sample = { t: Math.round(s.seconds), hr: s.hr, pace: s.pace };
    if (!last || sample.t - last.t >= 20) s.samples.push(sample);
    else s.samples[s.samples.length - 1] = sample;
  }
  function checkMilestones() {
    while (s.distance >= s.nextSplit) {
      const km = s.nextSplit;
      notifyCue('split', `${km} km in ${fmt(s.seconds)}. ${s.hr === null ? 'No heart rate.' : `Heart rate ${s.hr}.`}`, {
        speechZh: `已跑${km}公里，用时${durationZh(s.seconds)}。${heartRateZh()}`
      });
      s.nextSplit++;
      if (s.nextSplit > 60) break;
    }
    if (!s.halfway && s.mode !== 'free' && C.progress(s) >= 50) {
      s.halfway = true;
      const leftKm = Math.max(0, (s.mode === 'distance' ? s.goal : s.seconds / 60 / 6.67) - s.distance);
      notifyCue('half', `Halfway. ${leftKm > 0 ? `${leftKm.toFixed(1)} km to go.` : 'Keep it steady.'}`, {
        speechZh: s.mode === 'distance' && leftKm > 0
          ? `目标已完成一半，还剩${leftKm.toFixed(1)}公里。`
          : '目标已完成一半，保持节奏。'
      });
    }
  }
  function stepSim(n) {
    if (s.phase !== 'run' || s.paused) return;
    const before = s.seconds;
    C.advance(s, n);
    const elapsed = s.seconds - before;
    if (elapsed <= 0) return;
    simulateBody();
    pushSample();
    checkMilestones();
    if (s.hr !== null && s.hr >= 168) s.highFor += elapsed;
    else s.highFor = Math.max(0, s.highFor - elapsed * 2);
    updateLive();
    if (s.complete) {
      s.paused = true;
      openComplete();
      return;
    }
    if (!s.advice && s.highFor >= 90 && s.seconds >= 180 && s.seconds >= s.cooldown && s.advices < 2) showAdvice();
  }

  function startCountdown() {
    closeSheet();
    s.phase = 'count';
    count = 3;
    render();
    clearInterval(countTimer);
    countTimer = setInterval(() => {
      count--;
      if (count <= 0) {
        clearInterval(countTimer);
        countTimer = null;
        beginSession();
      } else {
        const el = $('countNum');
        if (el) el.textContent = count;
        tick();
      }
    }, 900);
  }
  function cancelCountdown() {
    clearInterval(countTimer);
    countTimer = null;
    s.phase = 'setup';
    pageIndex = 1;
    render();
  }
  function beginSession() {
    stopListening();
    closeSheet();
    s.phase = 'run';
    s.seconds = 0;
    s.distance = 0;
    s.original = s.goal;
    s.originalMode = s.mode;
    s.completedTarget = null;
    s.paused = false;
    s.complete = false;
    s.highFor = 0;
    s.cooldown = 0;
    s.advice = false;
    s.pendingAdvice = null;
    s.advices = 0;
    s.autoAdjusts = 0;
    s.halfway = false;
    s.nextSplit = 1;
    s.samples = [{ t: 0, hr: s.hr, pace: s.pace }];
    s.cues = [];
    s.laps = [];
    s.pace = 400;
    s.hr = 124;
    s.autoBody = true;
    s.hrMissing = false;
    pageIndex = 0;
    render();
    notifyCue('start', `Run started. ${targetText()}. Settle into an easy rhythm.`, {
      speechZh: `跑步开始，当前目标是${targetTextZh()}。先找到轻松的节奏。`
    });
  }
  function togglePause() {
    s.paused = !s.paused;
    render();
    notifyCue(s.paused ? 'pause' : 'resume', s.paused ? 'Paused. Heart-rate checks are on hold.' : 'Resumed. Ease back in.', {
      speechZh: s.paused ? '跑步已暂停，暂不检查心率。' : '跑步已继续，慢慢找回节奏。'
    });
  }
  function requestEnd() {
    returnPaused = runPanel?.kind === 'target' ? runPanel.wasPaused : s.paused;
    s.paused = true;
    s.advice = false;
    s.pendingAdvice = null;
    s.phase = 'ending';
    render();
  }
  function cancelEnd() {
    s.phase = 'run';
    s.paused = returnPaused;
    pageIndex = 0;
    render();
    if (s.complete) openComplete(false);
    else if (!s.paused) notifyCue('resume', 'Back to the run.', { speechZh: '继续本次跑步。' });
  }

  /* ---------------- watch side keys ---------------- */
  const keyLabels = {
    setup: ['Start run', 'Open goals'],
    count: ['Starting run', 'Cancel countdown'],
    run: ['Mark lap', 'Pause / resume'],
    ending: ['Finish confirmation', 'Cancel finish'],
    post: ['Open next plan', 'Return to start']
  };
  function updateSideKeys() {
    const [upper, lower] = keyLabels[s.phase];
    const byName = { upperKey: ['Upper', upper], lowerKey: ['Lower', lower] };
    for (const [id, [name, action]] of Object.entries(byName)) {
      const key = $(id);
      if (key) {
        key.setAttribute('aria-label', `${name} side button: ${action}`);
        key.title = `${name} key · ${action}`;
      }
    }
    const guide = $('sideKeyGuide');
    if (!guide) return;
    guide.textContent = s.phase === 'run'
      ? 'Upper: Lap · hold to finish\nLower: Pause / resume · hold for help\nDouble-tap either key to adjust your target'
      : s.phase === 'post'
        ? 'Upper: Next plan · hold to save on plan page\nLower: Return to start'
        : `Upper: ${upper} · Lower: ${lower}`;
  }

  function markLap(lap) {
    const number = s.laps.push(lap);
    notifyCue('lap', `Lap ${number} marked · ${fmt(lap.seconds)} · ${lap.distance.toFixed(2)} km`, {
      manual: true,
      speechZh: `已标记第${number}圈，用时${durationZh(lap.seconds)}，累计${fmtNum(lap.distance)}公里。`
    });
  }

  function sideKeyAction(key, gesture, lap) {
    if (s.phase === 'run') {
      if (gesture === 'hold') {
        if (key === 'upper') requestEnd();
        else openRunHelp();
      } else if (!s.complete && !runPanel) {
        if (gesture === 'double') openRunTarget();
        else if (key === 'upper') markLap(lap);
        else togglePause();
      }
      return;
    }
    if (s.phase === 'post' && key === 'upper') {
      if (gesture === 'hold' && shownIndex() === 3) savePlan();
      else if (gesture === 'tap') goPage(3);
      return;
    }
    if (gesture !== 'tap') return;
    if (s.phase === 'setup') {
      if (key === 'upper') startCountdown();
      else goPage(1);
    } else if (key === 'lower') {
      if (s.phase === 'count') cancelCountdown();
      else if (s.phase === 'ending') cancelEnd();
      else if (s.phase === 'post') done();
    }
  }

  function wireSideKey(button, key) {
    if (!button) return;
    const doubleWindow = 300;
    const holdTime = 650;
    let pressed = null;
    let tapTimer = null;
    let tapPhase = '';
    function press(time) {
      if (pressed) return;
      const second = tapTimer !== null && tapPhase === s.phase;
      if (tapTimer !== null) clearTimeout(tapTimer);
      tapTimer = null;
      pressed = { time, phase: s.phase, second };
    }
    function release(time) {
      const start = pressed;
      pressed = null;
      if (!start || start.phase !== s.phase) return;
      if (time - start.time >= holdTime) sideKeyAction(key, 'hold');
      else if (start.second) sideKeyAction(key, 'double');
      else if (s.phase === 'run' && !s.complete && !runPanel) {
        tapPhase = s.phase;
        const lap = { seconds: s.seconds, distance: s.distance };
        tapTimer = setTimeout(() => {
          tapTimer = null;
          if (s.phase === tapPhase) sideKeyAction(key, 'tap', lap);
        }, doubleWindow);
      } else sideKeyAction(key, 'tap');
    }
    button.addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.isPrimary === false) return;
      press(e.timeStamp);
      button.setPointerCapture?.(e.pointerId);
    });
    button.addEventListener('pointerup', e => {
      if (e.button === 0 && e.isPrimary !== false) release(e.timeStamp);
    });
    button.addEventListener('pointercancel', () => { pressed = null; });
    button.addEventListener('lostpointercapture', () => { pressed = null; });
    button.addEventListener('keydown', e => {
      if (e.key !== ' ' && e.key !== 'Enter') return;
      e.preventDefault();
      if (!e.repeat) press(e.timeStamp);
    });
    button.addEventListener('keyup', e => {
      if (e.key !== ' ' && e.key !== 'Enter') return;
      e.preventDefault();
      release(e.timeStamp);
    });
    button.addEventListener('blur', () => { pressed = null; });
    button.addEventListener('click', e => {
      if (e.detail === 0) {
        press(e.timeStamp);
        release(e.timeStamp);
      }
    });
  }

  function openRunHelp() {
    if (runPanel?.kind === 'help') return;
    if (s.advice) dismissAdvice();
    closeSheet();
    runPanel = { kind: 'help' };
    s.paused = true;
    render();
    openSheet(`<p class="kicker">HELP · DEMO</p>
      <h3>Run paused</h3>
      <p>This is a simulated help screen. It does not call or alert anyone.</p>
      <button class="pill danger" id="helpEnd">Finish run…</button>
      <button class="pill" id="helpBack">Back to controls</button>`);
    onSheet('helpEnd', requestEnd);
    onSheet('helpBack', () => {
      closeSheet();
      render();
      if (s.complete) openComplete(false);
      else goPage(1);
    });
  }

  const englishDigits = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
  const englishTens = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
  function englishGoalNumber(text) {
    const [whole, fraction, extra] = text.split(/\s+point\s+/);
    if (extra || !whole) return NaN;
    let total = 0, group = 0;
    for (const word of whole.split(/[\s-]+/)) {
      const digit = englishDigits.indexOf(word);
      const tens = englishTens.indexOf(word);
      if (digit >= 0) group += digit;
      else if (tens >= 0) group += (tens + 2) * 10;
      else if (word === 'hundred' && group > 0 && group < 10) group *= 100;
      else if (word === 'thousand' && total === 0 && group > 0 && group < 1000) {
        total = group * 1000;
        group = 0;
      } else if (word !== 'and') return NaN;
    }
    if (fraction) {
      const digits = fraction.split(/\s+/).map(word => englishDigits.indexOf(word));
      if (digits.some(n => n < 0 || n > 9)) return NaN;
      group += Number('0.' + digits.join(''));
    }
    return total + group;
  }
  const chineseDigits = '零一二三四五六七八九';
  function chineseGoalNumber(text) {
    const [whole, fraction = ''] = text.replace(/两/g, '二').replace(/〇/g, '零').split('点');
    const scale = { 十: 10, 百: 100, 千: 1000, 万: 10000 };
    let total = 0, group = 0, digit = 0;
    for (const char of whole) {
      const value = chineseDigits.indexOf(char);
      if (value >= 0) digit = value;
      else if (char === '万') {
        total += (group + digit || 1) * scale[char];
        group = 0;
        digit = 0;
      } else {
        group += (digit || 1) * scale[char];
        digit = 0;
      }
    }
    const decimal = fraction ? Number('0.' + [...fraction].map(char => chineseDigits.indexOf(char)).join('')) : 0;
    return total + group + digit + decimal;
  }
  function parseRunTarget(text) {
    const command = text.normalize('NFKC').toLowerCase().trim()
      .replace(/[。.!?？！，]+$/, '').trim()
      .replace(/^(?:please\s+)?(?:set|change)\s+(?:(?:my|the)\s+)?(?:run\s+)?(?:target|goal)\s+to\s+/, '')
      .replace(/^(?:(?:请)?(?:把|将)?(?:跑步)?目标(?:改为|改成|设为|设置为)|跑)\s*/, '');
    const match = command.match(/^(.+?)\s*(km|kilomet(?:er|re)s?|公里|千米|min(?:ute)?s?|分钟|分|kcal|(?:kilo)?calories?|千卡|大卡|卡路里|卡)$/);
    if (!match) return null;
    const amount = match[1].trim();
    const unit = match[2];
    const mode = /^(km|kilomet|公里|千米)/.test(unit) ? 'distance'
      : /^(min|分)/.test(unit) ? 'time' : 'calories';
    const goal = /^\d+(?:\.\d+)?$/.test(amount) ? Number(amount)
      : /^[零〇一二两三四五六七八九十百千万]+(?:点[零〇一二三四五六七八九]+)?$/.test(amount) ? chineseGoalNumber(amount)
        : englishGoalNumber(amount);
    return Number.isFinite(goal) ? { mode, goal } : null;
  }

  function openRunTarget() {
    if (s.advice) dismissAdvice();
    runPanel = { kind: 'target', wasPaused: s.paused };
    s.paused = true;
    render();
    openSheet(`<p class="kicker">ADJUST TARGET</p>
      <h3>Change your run target</h3>
      <p>Paused while editing · Current: ${targetText()}</p>
      <label class="target-entry">New target
        <input id="targetCommand" type="text" maxlength="80" placeholder="3 km, 20 min or 300 kcal" autocomplete="off" aria-describedby="targetNote">
      </label>
      <p class="target-note" id="targetNote" role="status">Tap Speak target or type a new target.</p>
      <button class="pill primary" id="applyRunTarget">Apply target</button>
      <button class="pill small-pill" id="targetVoice">Speak target</button>
      <button class="pill small-pill" id="cancelRunTarget">Cancel</button>`);
    const input = $('targetCommand');
    const note = $('targetNote');
    const panel = runPanel;
    const parse = () => parseRunTarget(input.value);
    const preview = () => {
      const next = parse();
      note.textContent = next && C.valid(next.mode, next.goal)
        ? `New target: ${targetText(next.mode, next.goal)}. Tap Apply to confirm.`
        : 'Enter a distance, time, or calorie target with its unit.';
    };
    const dismiss = () => {
      if (runPanel !== panel) return;
      s.paused = panel.wasPaused;
      closeSheet();
      render();
    };
    onSheet('applyRunTarget', () => {
      if (runPanel !== panel) return;
      const next = parse();
      if (!next || !C.valid(next.mode, next.goal)) {
        preview();
        return;
      }
      if (next.goal <= C.actual({ ...s, mode: next.mode }) + 1e-7) {
        note.textContent = 'The target must be above your progress so far.';
        return;
      }
      s.mode = next.mode;
      s.goal = next.goal;
      s.halfway = C.progress(s) >= 50;
      dismiss();
      toast(`Target updated to ${targetText()}`);
    });
    onSheet('cancelRunTarget', dismiss);
    input.addEventListener('input', preview);
    onSheet('targetVoice', () => {
      if (recognition) { stopListening(); return; }
      startVoiceInput('targetVoice', said => {
        if (runPanel !== panel) return;
        input.value = said;
        preview();
      }, () => { note.textContent = 'Voice input is unavailable. Type a target to continue.'; });
    });
  }

  /* ---------------- automatic goal advice ---------------- */
  function proposal() {
    const pace = Math.min(540, Math.round((s.pace + 45) / 5) * 5);
    let goal = s.goal;
    if (s.mode !== 'free') {
      const st = stepFor(s.mode);
      const done = C.actual(s);
      const rem = Math.max(0, s.goal - done);
      const floor = done + (s.mode === 'distance' ? 0.2 : s.mode === 'calories' ? 20 : 1);
      goal = Math.min(s.goal, settle(s.goal - rem * 0.15, st));
      if (floor < s.goal) goal = Math.min(s.goal, Math.max(goal, settle(floor, st)));
      goal = clamp(goal, C.modes[s.mode].min, C.modes[s.mode].max);
    }
    return { goal, pace };
  }
  function showAdvice() {
    if (s.advice) return;
    s.advice = true;
    s.advices++;
    s.pendingAdvice = proposal();
    const p = s.pendingAdvice;
    const unit = C.modes[s.mode].unit;
    const goalChanged = s.mode !== 'free' && p.goal < s.goal;
    notifyCue('hr', 'Heart rate has been high. Easing off would help.', { speechZh: '心率持续偏高，可以适当放慢速度。' });
    openSheet(`<p class="kicker">COACH</p>
      <h3>Heart rate is high</h3>
      <p>About 90 simulated seconds above 168 bpm (${zoneName(C.zoneOf(s.hr))}). Holding this pace may make the target hard to finish.</p>
      ${goalChanged ? `<div class="change"><span>Target</span><b><span class="old">${fmtNum(s.goal)}</span> → ${fmtNum(p.goal)} ${unit}</b></div>` : ''}
      <div class="change"><span>Pace</span><b><span class="old">${fmt(s.pace)}</span> → ${fmt(p.pace)} /km</b></div>
      <button class="pill primary" id="acceptAdvice">Take the suggestion</button>
      <button class="pill" id="dismissAdvice">Keep current</button>`);
    onSheet('acceptAdvice', acceptAdvice);
    onSheet('dismissAdvice', dismissAdvice);
  }
  function acceptAdvice() {
    const p = s.pendingAdvice;
    closeSheet();
    s.advice = false;
    s.pendingAdvice = null;
    if (!p) return;
    const goalChanged = s.mode !== 'free' && p.goal < s.goal;
    if (goalChanged) s.goal = p.goal;
    s.pace = p.pace;
    s.highFor = 0;
    s.cooldown = s.seconds + 600;
    s.autoAdjusts++;
    toast(goalChanged ? `Target eased to ${targetText()}` : `Pace eased to ${fmt(s.pace)}`);
    render();
  }
  function dismissAdvice() {
    closeSheet();
    s.advice = false;
    s.pendingAdvice = null;
    s.highFor = 0;
    s.cooldown = s.seconds + 600;
    toast('Keeping current target · quiet for 10 minutes');
    updateLive();
  }
  function openComplete(announce = true) {
    s.advice = false;
    s.pendingAdvice = null;
    if (announce) notifyCue('goal', `Target reached: ${targetText()} in ${fmt(s.seconds)}. Take a moment.`, {
      speechZh: `${targetTextZh()}目标已达成，用时${durationZh(s.seconds)}。可以休息一下。`
    });
    openSheet(`<p class="kicker">TARGET REACHED</p>
      <h3>${targetText()} done</h3>
      <p>Paused automatically. Finish and review, or keep running for fun.</p>
      <button class="pill primary" id="sheetEnd">Finish &amp; review</button>
      <button class="pill" id="sheetFree">Keep running</button>`);
    onSheet('sheetEnd', finish);
    onSheet('sheetFree', () => {
      s.completedTarget = { mode: s.mode, goal: s.goal };
      s.mode = 'free';
      s.goal = 0;
      s.complete = false;
      s.paused = false;
      s.advice = false;
      closeSheet();
      pageIndex = 0;
      render();
    });
  }

  /* ---------------- end of run ---------------- */
  function sessionGreeting() {
    const r = resultView();
    const hr = C.summarize(s.samples, s.seconds);
    return `This run: ${r.value} ${r.unit} in ${fmt(s.seconds)}${hr.avg ? `, average heart rate ${hr.avg} bpm` : ''}. Ask me about recovery, food or your next plan.`;
  }
  function finish() {
    if (s.phase === 'post') return;
    stopListening();
    closeSheet();
    s.phase = 'post';
    s.paused = true;
    s.feeling = 'moderate';
    s.next = C.nextGoal(s, s.feeling);
    s.next.goal = clamp(settle(s.next.goal, stepFor(s.next.mode)), C.modes[s.next.mode].min, C.modes[s.next.mode].max);
    s.dirty = false;
    s.planSaved = false;
    s.advice = false;
    s.pendingAdvice = null;
    askDraft = '';
    s.thinking = false;
    chats = [{ who: 'ai', text: sessionGreeting() }];
    pageIndex = 0;
    render();
    notifyCue('finish', `Run complete. ${s.distance.toFixed(2)} km in ${fmt(s.seconds)}. Walk a little and drink some water.`, {
      speechZh: `跑步结束，共跑${fmtNum(s.distance)}公里，用时${durationZh(s.seconds)}。可以慢走一会儿，补充水分。`
    });
  }
  function done() {
    if (s.dirty) { toast('Save your next plan first'); goPage(3); return; }
    home();
  }
  function home() {
    stopListening();
    askDraft = '';
    chats = [];
    s.thinking = false;
    closeSheet();
    s.phase = 'setup';
    const useSaved = prefs.useLastPlan && !!savedPlan;
    s.mode = useSaved ? savedPlan.mode : 'distance';
    s.goal = useSaved ? savedPlan.goal : 5;
    s.seconds = 0;
    s.distance = 0;
    s.samples = [];
    s.cues = [];
    s.laps = [];
    s.complete = false;
    s.paused = false;
    pageIndex = 0;
    render();
  }
  function savePlan() {
    if (!s.next || !C.valid(s.next.mode, s.next.goal)) { toast('Target is out of range'); return; }
    savedPlan = { mode: s.next.mode, goal: s.next.goal, feeling: s.feeling };
    if (!saveJSON('stride-plan', savedPlan)) { toast('Could not save on this device'); return; }
    s.dirty = false;
    s.planSaved = true;
    render();
    toast('Plan saved · it loads next time');
  }

  /* ---------------- AI assistant ---------------- */
  function paintAI() {
    const st = AI ? AI.status : null;
    let cls = 'off', short = 'AI · local';
    if (!st) { cls = 'off'; short = 'AI · local'; }
    else if (st.checking) { cls = ''; short = 'AI · checking'; }
    else if (st.online && !st.error) { cls = 'ok'; short = st.verified ? 'AI · live' : 'AI · proxy'; }
    else if (st.online) { cls = 'warn'; short = 'AI · fallback'; }
    const chip = $('aiChip'), chipText = $('aiChipText'), status = $('aiStatus'), badge = $('aiBadge');
    if (chip) chip.className = 'ai-chip' + (cls ? ' ' + cls : '');
    if (chipText) chipText.textContent = !st ? '本地教练' : st.checking ? 'AI 检查中'
      : st.online && !st.error ? (st.verified ? `AI 在线 · ${st.model || ''}`.trim() : 'AI 代理在线')
        : st.online ? 'AI 降级 · 本地教练' : '本地教练';
    if (status) status.innerHTML = aiDetail(st);
    if (badge) { badge.className = 'ai-badge ' + (cls || 'off'); badge.textContent = short; }
  }
  function aiDetail(st) {
    if (!st) return 'AI 客户端未加载，助手使用本地规则。';
    if (st.checking) return '正在检查本地代理 <code>/api/ai/health</code>…';
    if (!st.online) return '未检测到本地 AI 代理。用 <code>node server.cjs</code> 启动后，浏览器才能通过代理调用火山方舟；当前助手使用本地教练规则。';
    if (!st.keyConfigured) return '代理在线，但服务端缺少 <code>ARK_API_KEY</code>，助手会使用本地规则。';
    if (st.error) {
      const hint = st.error === 'ModelNotOpen'
        ? '账号还没有开通该模型：在火山方舟控制台开通，或在下方切换为已开通的模型。'
        : st.error === 'OFFLINE' ? '代理进程没有响应。' : '可稍后重试，或换一个模型。';
      return `代理在线（${esc(st.model || '')}）；上次调用失败：<b class="err">${esc(st.error)}</b> ${esc(st.detail || '')}。${hint} 当前已降级为本地教练。`;
    }
    if (!st.verified) {
      return `代理在线 · 默认模型 <b>${esc(st.model || '')}</b>。点“测试 AI 连接”验证账号是否已开通该模型；未开通时对话会自动使用本地教练规则。`;
    }
    return `代理在线 · 模型 <b>${esc(st.model || '')}</b>。对话会调用 Ark；语音输入与播报取决于浏览器支持。`;
  }
  async function checkAI() {
    if (!AI) return;
    paintAI();
    await AI.health();
    paintAI();
  }
  function fillModelSelect(res) {
    const sel = $('modelSel');
    if (!sel) return;
    const current = (AI && AI.status.model) || res.defaultModel || '';
    const models = (res.models || []).map(m => m.id);
    if (current && !models.includes(current)) models.unshift(current);
    sel.innerHTML = models.map(id => `<option value="${esc(id)}">${esc(id)}</option>`).join('') || '<option value="">无可用模型</option>';
    if (current) sel.value = current;
  }
  async function refreshModels(btn) {
    if (!AI) return;
    if (btn) { btn.disabled = true; btn.textContent = '加载中…'; }
    const res = await AI.models();
    if (btn) { btn.disabled = false; btn.textContent = '刷新模型列表'; }
    const status = $('aiStatus');
    if (!res.ok) {
      const e = res.error || { code: 'ERROR', message: '' };
      if (status) status.innerHTML = `模型列表获取失败：<b class="err">${esc(e.code)}</b> ${esc(e.message || '')}`;
      return;
    }
    fillModelSelect(res);
    AI.setModel(($('modelSel') || {}).value || res.defaultModel);
    if (status) status.innerHTML = `已获取 ${res.total} 个文本模型。账号已开通的模型才能调用；可先点“测试 AI 连接”确认。`;
    paintAI();
  }
  async function testAI(btn) {
    if (!AI) return;
    if (btn) { btn.disabled = true; btn.textContent = '测试中…'; }
    const res = await AI.chat([
      { role: 'system', content: 'You are STRIDE, a running coach. Reply in English in one short sentence.' },
      { role: 'user', content: 'I just finished a 5 km run. One quick recovery tip?' }
    ], { maxTokens: 80 });
    if (btn) { btn.disabled = false; btn.textContent = '测试 AI 连接'; }
    const status = $('aiStatus');
    if (res.ok && status) {
      status.innerHTML = `连接成功（<b class="ok">${esc(res.model || '')}</b>）：<br>“${esc(res.text)}”`;
    } else if (status) {
      const e = res.error || {};
      status.innerHTML = `连接失败：<b class="err">${esc(e.code || 'ERROR')}</b> ${esc(e.message || '')}`;
    }
    paintAI();
  }
  function aiMessages(lang) {
    const hr = C.summarize(s.samples, s.seconds);
    const replyLanguage = lang === 'zh-CN'
      ? 'Answer entirely in Simplified Chinese in 1-2 short sentences. Spell out units in Chinese (公里、分钟、千卡、每分钟…次) for speech.'
      : 'Answer in English in 1-2 short sentences (under 40 words).';
    const ctx = [
      `Run: goal ${s.mode} ${s.goal}, completed ${s.distance.toFixed(2)} km in ${fmt(s.seconds)} (avg pace ${avgPace()}/km).`,
      `Heart rate avg ${hr.avg == null ? 'unknown' : hr.avg} bpm, max ${hr.max == null ? 'unknown' : hr.max}; stages: ${hr.stages.map(st => `${st.label} ${st.avg == null ? '—' : st.avg}`).join(', ')}.`,
      s.route ? `Route: ${s.route.km} km loop auto-planned from a phone map selection.` : 'Route: none.',
      `Weather: ${s.weather.temp}C ${s.weather.label}, AQI ${s.weather.aqi} (${aqiLabel(s.weather.aqi)}).`,
      `Feeling: ${s.feeling}. Next plan: ${s.next ? targetText(s.next.mode, s.next.goal) : 'not set'}.`,
      `Reminder prefs: timing ${prefs.timing}, visual ${prefs.visual}, voice ${prefs.voice}, haptic ${prefs.haptic}.`
    ].join('\n');
    return [
      { role: 'system', content: `You are STRIDE, a calm running coach on a smartwatch. ${replyLanguage} No markdown. Never diagnose medical conditions; for pain or worrying symptoms, suggest stopping and seeing a professional.\n${ctx}` },
      ...chats.slice(-6).map(m => ({ role: m.who === 'user' ? 'user' : 'assistant', content: m.text }))
    ];
  }
  function localAnswer(q, lang = prefs.lang) {
    const text = String(q || '').toLowerCase();
    const zh = lang === 'zh-CN';
    const hr = C.summarize(s.samples, s.seconds);
    if (/recover|rest|sore|stretch|cooldown|tired|恢复|休息|酸|拉伸|放松|累/.test(text)) {
      if (zh) {
        const heart = hr.avg == null ? '本次未记录平均心率。' : `本次平均心率为每分钟${hr.avg}次。`;
        return `可以慢走几分钟，按口渴程度补水，今天剩下的时间保持轻松。${heart}`;
      }
      return `Walk for a few minutes, drink to thirst and keep the rest of the day easy. Your average heart rate was ${hr.avg == null ? 'not recorded' : hr.avg + ' bpm'}.`;
    }
    if (/\beat\b|food|fuel|protein|carb|hydrat|drink|meal|吃|食物|营养|补水|喝|蛋白/.test(text)) {
      if (zh) return '可以正常用餐，搭配主食和一些蛋白质。按口渴程度补水即可。';
      return 'A normal meal with carbs and some protein is enough. No need to eat back every estimated calorie.';
    }
    if (/plan|next|target|goal|tomorrow|计划|下次|明天|目标/.test(text)) {
      if (zh) {
        const goal = s.next ? `把目标设为${targetTextZh(s.next.mode, s.next.goal)}` : '保持相近的轻松目标';
        return `下次可以${goal}，也可以在计划页自己调整和保存。`;
      }
      return `For next time I would keep ${s.next ? targetText(s.next.mode, s.next.goal) : 'a similar easy target'}. You can fine-tune it on the Plan page and save it.`;
    }
    if (/heart|hr|zone|pulse|bpm|心率|心跳/.test(text)) {
      const topZone = hr.zones.slice().sort((a, b) => b.pct - a.pct)[0];
      if (zh) return hr.avg == null
        ? '本次没有记录到心率数据，暂时无法根据手表记录判断强度。'
        : `本次平均心率为每分钟${hr.avg}次，最高${hr.max}次。在第${topZone.z}心率区间停留最久，占${topZone.pct}%。`;
      return hr.avg == null
        ? 'No heart-rate samples were recorded on this run, so I would not judge intensity from the watch.'
        : `Average ${hr.avg} bpm, max ${hr.max} bpm; most time sat in ${topZone.name} (Z${topZone.z}, ${topZone.pct}%). That reads as a ${hr.avg > 165 ? 'hard' : hr.avg > 150 ? 'steady tempo' : 'comfortable aerobic'} effort.`;
    }
    if (/route|map|loop|where|路线|地图|环线/.test(text)) {
      if (zh) return s.route
        ? `已规划${fmtNum(s.route.km)}公里环线，按当前配速预计用时${durationZh(s.route.estSec)}。`
        : '还没有规划路线。可以在手机地图上框选区域来生成环线。';
      return s.route
        ? `Your planned loop is ${fmtNum(s.route.km)} km, about ${fmt(s.route.estSec)} at your current pace. It follows the area you drew on the phone map.`
        : 'No route is planned yet. Draw an area on the phone map and I will build a loop inside it.';
    }
    if (/weather|aqi|air|wind|rain|hot|天气|温度|空气质量|风速|下雨/.test(text)) {
      if (zh) return `当前模拟温度为${s.weather.temp}摄氏度，风速每秒${s.weather.wind}米，空气质量指数为${s.weather.aqi}。`;
      return `${s.weather.temp}°C, ${s.weather.label.toLowerCase()}, wind ${s.weather.wind} m/s and AQI ${s.weather.aqi} (${aqiLabel(s.weather.aqi)}). ${s.weather.aqi <= 50 ? 'Good conditions for an easy run.' : 'Keep it shorter or easier today.'}`;
    }
    if (/remind|cue|voice|vibrat|haptic|prefs|preference|提醒|播报|语音|震动|振动/.test(text)) {
      if (zh) {
        const timing = { auto: '自动提醒', key: '仅在关键时刻提醒', manual: '手动提醒' };
        return `当前设置为${timing[prefs.timing]}，屏幕提示${prefs.visual ? '开启' : '关闭'}，语音${prefs.voice ? '开启' : '关闭'}，震动${prefs.haptic ? '开启' : '关闭'}。`;
      }
      return `Reminders are set to ${prefs.timing}; visual ${prefs.visual ? 'on' : 'off'}, voice ${prefs.voice ? 'on' : 'off'}, haptic ${prefs.haptic ? 'on' : 'off'}. Change them on the Prefs page before the next run.`;
    }
    if (/pace|speed|fast|slow|配速|速度/.test(text)) {
      if (zh) return s.distance > 0
        ? `本次平均配速为每公里${durationZh(s.seconds / s.distance)}。`
        : '本次距离不足，暂时无法计算平均配速。';
      return `Average pace was ${avgPace()} per km. If that felt hard, start the next run 20-30 s/km slower.`;
    }
    if (zh) return '可以问我跑后恢复、饮食、下次计划、心率、路线或天气。';
    return 'I can help with recovery, food, your next plan, heart-rate zones, the route or the weather. Ask in English or Chinese.';
  }
  async function ask(q) {
    const text = String(q || '').trim();
    if (!text || s.phase !== 'post' || s.thinking) return;
    const lang = prefs.lang;
    const conversation = chats;
    chats.push({ who: 'user', text });
    s.thinking = true;
    drawChat();
    let answer = '';
    let source = 'local';
    /* Skip retrying a model the account has not activated — the console test
       button clears this flag once a working model is selected. */
    if (AI && AI.status.online && AI.status.error !== 'ModelNotOpen') {
      const res = await AI.chat(aiMessages(lang));
      if (s.phase !== 'post' || chats !== conversation) return;
      if (res.ok && res.text) { answer = res.text; source = 'ai'; }
      else if (res.error) {
        AI.status.error = res.error.code || 'error';
        AI.status.detail = res.error.message || '';
      }
    }
    if (!answer) answer = localAnswer(text, lang);
    s.thinking = false;
    chats.push({ who: 'ai', text: answer, source });
    chats = chats.slice(-20);
    drawChat();
    paintAI();
    if (prefs.voice && prefs.lang === lang) speak(answer, lang);
  }
  function drawChat() {
    const box = $('chat');
    if (!box) return;
    const send = $('askSend');
    if (send) send.disabled = s.thinking;
    document.querySelectorAll('[data-ask]').forEach(button => { button.disabled = s.thinking; });
    box.innerHTML = chats.map(m => `<div class="bubble ${m.who === 'user' ? 'user' : 'ai'}">${esc(m.text)}</div>`).join('')
      + (s.thinking ? '<div class="bubble ai typing">Coach is thinking…</div>' : '');
    box.scrollTop = box.scrollHeight;
  }
  function stopListening() {
    const active = recognition;
    recognition = null;
    if (active) {
      try { active.abort(); } catch {}
    }
    resetVoiceButtons();
  }
  function resetVoiceButtons() {
    const b = $('dictateBtn');
    if (b) b.textContent = '🎙 Ask by voice';
    const targetVoice = $('targetVoice');
    if (targetVoice) targetVoice.textContent = 'Speak target';
  }
  function startVoiceInput(buttonId, receive, unavailable) {
    const API = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!API) { unavailable('not supported here'); return; }
    const r = new API();
    r.lang = prefs.lang || 'en-US';
    r.interimResults = false;
    r.maxAlternatives = 1;
    r.onresult = e => {
      if (recognition !== r) return;
      const said = e.results[e.resultIndex ?? 0]?.[0]?.transcript?.trim();
      if (said) receive(said);
    };
    r.onerror = e => { if (recognition === r) unavailable(e.error); };
    r.onend = () => {
      if (recognition !== r) return;
      recognition = null;
      resetVoiceButtons();
    };
    recognition = r;
    const b = $(buttonId);
    if (b) b.textContent = 'Listening…';
    try { window.speechSynthesis?.cancel(); } catch {}
    try { r.start(); } catch { stopListening(); unavailable('could not start the microphone'); }
  }
  function dictate() {
    if (recognition) { stopListening(); return; }
    startVoiceInput('dictateBtn', said => {
      const input = $('askInput');
      if (s.phase !== 'post' || !input) return;
      askDraft = said;
      input.value = askDraft;
      toast('Review the transcript, then tap Send.');
    }, reason => toast('Voice input: ' + reason));
  }

  /* ---------------- phone map (requirement 4) ---------------- */
  const PRESETS = {
    park: { x: 40, y: 118, w: 150, h: 96 },
    river: { x: 18, y: 28, w: 236, h: 68 },
    city: { x: 148, y: 96, w: 128, h: 122 }
  };
  function surfaceFor(r) {
    const cx = r.region.x + r.region.w / 2, cy = r.region.y + r.region.h / 2;
    if (cx < 200 && cy > 120) return 'Park path';
    if (cy < 110) return 'Riverside';
    return 'Mixed street';
  }
  function mapPoint(e) {
    const rect = $('mapSvg').getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) / Math.max(1, rect.width) * 300,
      y: (e.clientY - rect.top) / Math.max(1, rect.height) * 240
    };
  }
  function normalizeRegion(a, b) {
    return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
  }
  function planRouteFromPhone(region) {
    if (s.phase !== 'setup') { toast('Finish this run before planning a new route'); return null; }
    const r = C.planRoute(region, { pace: s.pace });
    r.surface = surfaceFor(r);
    s.route = r;
    s.mode = 'distance';
    s.goal = r.km;
    render();
    goPage(3);
    notifyCue('route', `Route planned: ${fmtNum(r.km)} km loop, about ${fmt(r.estSec)}. Target updated.`, {
      speechZh: `已规划${fmtNum(r.km)}公里环线，预计用时${durationZh(r.estSec)}。跑步目标已更新。`
    });
    return r;
  }
  function renderMapLayers() {
    const region = draftRegion || (s.route ? s.route.region : null);
    const reg = $('mapRegion'), route = $('mapRoute');
    if (reg) {
      reg.innerHTML = region
        ? `<rect x="${region.x}" y="${region.y}" width="${region.w}" height="${region.h}" fill="rgba(111,194,22,.18)" stroke="#4d7d14" stroke-width="1.4" stroke-dasharray="5 4"/>
           <text x="${region.x + 5}" y="${region.y + 12}" font-size="7" fill="#3f6b16" font-weight="700" letter-spacing=".6">SELECTED</text>`
        : '';
    }
    if (route) {
      route.innerHTML = s.route
        ? `${routePolyline(s.route, '#ffffff', 9, '.85')}${routePolyline(s.route, '#3f7d12', 4.5, '1')}
           <circle cx="${s.route.points[0][0]}" cy="${s.route.points[0][1]}" r="7" fill="#3f7d12" stroke="#fff" stroke-width="2.5"/>`
        : '';
    }
  }
  function updatePhoneSheet() {
    const size = $('regionSize'), km = $('phoneKm'), eta = $('phoneEta'), note = $('phoneNote');
    if (!size) return;
    if (!s.route) {
      size.textContent = '未选择';
      km.textContent = '—';
      eta.textContent = '—';
      if (note) note.textContent = '按住地图拖出一个区域，松手后自动规划。';
      return;
    }
    const r = s.route;
    size.textContent = `${Math.round(r.region.w * 10)} × ${Math.round(r.region.h * 10)} m`;
    km.textContent = `${fmtNum(r.km)} km`;
    eta.textContent = fmt(r.estSec);
    if (note) note.innerHTML = `手表已规划 <b>${fmtNum(r.km)} km</b> ${r.surface} 环线并同步为目标，可在手表 ROUTE 页继续调整。`;
  }
  function wirePhoneMap() {
    const map = $('map');
    if (!map) return;
    map.addEventListener('pointerdown', e => {
      if (e.button !== undefined && e.button !== 0) return;
      e.preventDefault();
      mapDrag = { start: mapPoint(e) };
      draftRegion = { x: mapDrag.start.x, y: mapDrag.start.y, w: 0, h: 0 };
      try { map.setPointerCapture(e.pointerId); } catch {}
      const hint = $('mapHint');
      if (hint) hint.classList.add('hide');
      renderMapLayers();
    });
    map.addEventListener('pointermove', e => {
      if (!mapDrag) return;
      draftRegion = normalizeRegion(mapDrag.start, mapPoint(e));
      renderMapLayers();
    });
    const end = () => {
      if (!mapDrag) return;
      mapDrag = null;
      const region = draftRegion;
      draftRegion = null;
      if (region && region.w >= 24 && region.h >= 24) planRouteFromPhone(region);
      else {
        renderMapLayers();
        toast('Area too small — drag a larger box');
      }
    };
    map.addEventListener('pointerup', end);
    map.addEventListener('pointercancel', () => { mapDrag = null; draftRegion = null; renderMapLayers(); });
    document.querySelectorAll('[data-preset]').forEach(b => b.onclick = () => {
      const region = PRESETS[b.dataset.preset];
      if (region) planRouteFromPhone(region);
    });
    on('clearRegion', () => {
      s.route = null;
      render();
      updatePhoneSheet();
      toast('Route cleared');
    });
  }

  /* ---------------- demo console ---------------- */
  function seedRunSamples(total) {
    const phases = [
      { to: .18, hr: 130, pace: 440 },
      { to: .55, hr: 149, pace: 402 },
      { to: .78, hr: 168, pace: 356 },
      { to: .92, hr: 179, pace: 336 },
      { to: 1, hr: 157, pace: 430 }
    ];
    const out = [];
    for (let t = 0; t <= total; t += 30) {
      const f = total ? t / total : 0;
      const p = phases.find(ph => f <= ph.to) || phases[phases.length - 1];
      const jitter = Math.round(Math.sin(t / 97) * 3);
      out.push({ t, hr: Math.max(96, Math.min(194, p.hr + jitter + Math.round(f * 4))), pace: p.pace });
    }
    return out;
  }
  function seedCues(total, includeFinish = true) {
    const list = [
      { at: 0, kind: 'start', text: 'Run started. Target 5 km. Settle into an easy rhythm.', methods: ['visual', 'voice', 'haptic'], priority: 'key' },
      { at: 312, kind: 'split', text: '1 km in 05:20. Heart rate 148.', methods: ['visual', 'voice', 'haptic'], priority: 'normal' },
      { at: 690, kind: 'split', text: '2 km in 11:18. Heart rate 156.', methods: ['visual', 'voice', 'haptic'], priority: 'normal' },
      { at: 834, kind: 'half', text: 'Halfway. 2.5 km to go.', methods: ['visual', 'voice', 'haptic'], priority: 'key' },
      { at: Math.round(total * .86), kind: 'hr', text: 'Heart rate has been high. Easing off would help.', methods: ['visual', 'voice', 'haptic'], priority: 'key' }
    ];
    if (includeFinish) list.push({ at: total, kind: 'finish', text: `Run complete. 5.02 km in ${fmt(total)}. Walk a little and drink some water.`, methods: ['visual', 'voice', 'haptic'], priority: 'critical' });
    return list.slice().reverse();
  }
  function seedPost(opts) {
    stopListening();
    askDraft = '';
    const total = opts.total || 1668;
    s.phase = 'post';
    s.mode = opts.mode || 'distance';
    s.goal = opts.goal || 5;
    s.seconds = total;
    s.distance = opts.distance || 5.02;
    s.pace = Math.round(total / Math.max(.1, s.distance));
    s.hr = 158;
    s.paused = true;
    s.complete = true;
    s.samples = seedRunSamples(total);
    if (!s.route) {
      const r = C.planRoute(PRESETS.park, { pace: s.pace });
      r.surface = surfaceFor(r);
      s.route = r;
    }
    s.feeling = 'moderate';
    s.next = C.nextGoal(s, s.feeling);
    s.next.goal = clamp(settle(s.next.goal, stepFor(s.next.mode)), C.modes[s.next.mode].min, C.modes[s.next.mode].max);
    s.dirty = false;
    s.planSaved = false;
    s.advice = false;
    s.cues = seedCues(total);
    s.laps = [];
    chats = [{ who: 'ai', text: sessionGreeting() }];
    if (opts.chat) chats = chats.concat(opts.chat);
    s.thinking = false;
    pageIndex = opts.page || 0;
    render();
    goPage(opts.page || 0, false);
  }
  function loadDemo(name) {
    closeSheet();
    chats = [];
    s.thinking = false;
    s.laps = [];
    if (name === 'prefs') { s.phase = 'setup'; pageIndex = 2; render(); goPage(2, false); }
    else if (name === 'route') {
      s.phase = 'setup';
      const r = C.planRoute(PRESETS.park, { pace: s.pace });
      r.surface = surfaceFor(r);
      s.route = r; s.mode = 'distance'; s.goal = r.km;
      pageIndex = 3; render(); goPage(3, false);
    } else if (name === 'run') {
      s.phase = 'run';
      s.mode = 'distance'; s.goal = 5; s.seconds = 980; s.distance = 2.8; s.pace = 350; s.hr = 168;
      s.paused = false; s.complete = false;
      s.samples = seedRunSamples(980);
      s.cues = seedCues(980, false);
      s.nextSplit = 3; s.halfway = true;
      s.highFor = 0; s.advices = 2; s.cooldown = 1e9; s.advice = false; s.pendingAdvice = null;
      pageIndex = 0; render(); goPage(0, false);
    } else if (name === 'cues') {
      s.phase = 'run';
      s.mode = 'distance'; s.goal = 5; s.seconds = 1080; s.distance = 3.1; s.pace = 350; s.hr = 172;
      s.paused = false; s.complete = false;
      s.samples = seedRunSamples(1080);
      s.cues = seedCues(1080, false);
      s.nextSplit = 4; s.halfway = true;
      s.highFor = 0; s.advices = 2; s.cooldown = 1e9; s.advice = false; s.pendingAdvice = null;
      pageIndex = 2; render(); goPage(2, false);
    } else if (name === 'hr') {
      seedPost({ page: 1 });
    } else if (name === 'control') {
      s.phase = 'run';
      s.mode = 'distance'; s.goal = 5; s.seconds = 1260; s.distance = 3.55; s.pace = 355; s.hr = 171;
      s.paused = false; s.complete = false;
      s.samples = seedRunSamples(1260);
      s.cues = seedCues(1260, false);
      s.nextSplit = 4; s.halfway = true; s.autoAdjusts = 1;
      s.highFor = 0; s.advices = 2; s.cooldown = 1e9; s.advice = false; s.pendingAdvice = null;
      pageIndex = 1; render(); goPage(1, false);
    } else if (name === 'assistant') {
      seedPost({
        page: 4,
        chat: [
          { who: 'user', text: 'How do I recover?' },
          { who: 'ai', text: 'Walk five minutes, drink to thirst and keep the evening easy. Your average heart rate was 156 bpm, so this was a steady effort.' }
        ]
      });
    }
  }
  function wireConsole() {
    document.querySelectorAll('[data-scene]').forEach(b => b.onclick = () => {
      if (s.phase !== 'run') { toast('Start a run before switching scenarios'); return; }
      const scene = b.dataset.scene;
      s.autoBody = true;
      s.hrMissing = scene === 'missing';
      if (scene === 'missing') toast('Scenario: no heart-rate data');
      else {
        s.hr = scene === 'high' ? 176 : 142;
        s.pace = scene === 'high' ? 340 : 400;
        s.hrMissing = false;
        toast(scene === 'high' ? 'Scenario: heart rate stays high' : 'Scenario: steady');
      }
      updateLive();
    });
    const hrRange = $('hrRange'), paceRange = $('paceRange');
    if (hrRange) hrRange.oninput = () => { $('hrOut').textContent = hrRange.value; };
    if (paceRange) paceRange.oninput = () => { $('paceOut').textContent = fmt(+paceRange.value); };
    on('applyBody', () => {
      if (s.phase !== 'run') { toast('Start a run before applying data'); return; }
      s.autoBody = false;
      s.hr = clamp(Math.round(+($('hrRange') || {}).value || 142), 60, 200);
      s.pace = clamp(Math.round(+($('paceRange') || {}).value || 400), 180, 900);
      s.hrMissing = false;
      updateLive();
      toast(`Applied ${s.hr} bpm · ${fmt(s.pace)} /km`);
    });
    on('ff1', () => fastForward(60));
    on('ff5', () => fastForward(300));
    const weatherSel = $('weatherSel');
    if (weatherSel) weatherSel.onchange = () => setWeather(weatherSel.value);
    on('demoHr', () => loadDemo('hr'));
    on('demoCues', () => loadDemo('cues'));
    on('demoAssistant', () => loadDemo('assistant'));
    on('refreshModels', () => refreshModels($('refreshModels')));
    on('testAi', () => testAI($('testAi')));
    const modelSel = $('modelSel');
    if (modelSel) modelSel.onchange = () => { AI.setModel(modelSel.value); paintAI(); };
  }
  function fastForward(sec) {
    if (s.phase !== 'run') { toast('Start a run before fast-forwarding'); return; }
    if (s.paused) { toast('Run is paused — resume to fast-forward'); return; }
    const before = s.seconds;
    stepSim(sec);
    toast(`Fast-forward ${fmt(sec)} simulated (${fmt(s.seconds - before)} on the clock)`);
  }

  /* ---------------- misc + boot ---------------- */
  on('reset', () => {
    if (['run', 'count', 'ending'].includes(s.phase)) { toast('Finish this run first'); return; }
    home();
  });

  function clock() {
    const d = new Date();
    const el = $('clock');
    if (el) el.textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function boot() {
    const base = $('mapBase');
    if (base) base.innerHTML = MAP_BASE;
    applyWeather();
    render();
    wirePhoneMap();
    wireConsole();
    wireSideKey($('upperKey'), 'upper');
    wireSideKey($('lowerKey'), 'lower');
    clock();
    if (AI) checkAI();
    const params = new URLSearchParams(location.search);
    const demo = params.get('demo');
    if (demo) setTimeout(() => loadDemo(demo), 30);
    window.__stride = {
      state: s, prefs, AI,
      goPage, render, loadDemo, planRouteFromPhone, notifyCue, setWeather,
      /* debug/test hooks (also handy for demos) */
      beginSession, stepSim, finish, requestEnd, togglePause, acceptAdvice, dismissAdvice,
      setSetupGoal, setNextGoal, savePlan, ask, localAnswer, resultView, hrChartSvg,
      seedPost, startCountdown, cancelCountdown, currentAdjust, drawChat, showAdvice,
      getChats: () => chats,
      getPage: () => pageIndex,
      formats: { fmt, fmtPace, fmtNum }
    };
  }

  setInterval(clock, 15000);
  setInterval(() => { if (s.phase === 'run') stepSim(30); }, 1000);
  boot();
})();
