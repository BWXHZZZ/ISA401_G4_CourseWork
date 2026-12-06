/* STRIDE V4 checks — core logic, state machine and rendered watch pages.
 * Uses a tiny DOM stub (not a real browser). Run: node check-ui-state.cjs
 * Real-browser visual checks were done separately with headless Edge screenshots. */
const vm = require('vm');
const fs = require('fs');
const assert = require('assert').strict;
const C = require('./dist/core.js');

/* ---------------- core: route planner + heart-rate report ---------------- */
(function coreTests() {
  const r = C.planRoute({ x: 40, y: 118, w: 150, h: 96 });
  assert(r.km > 0.5 && r.km < 30);
  assert.equal(r.points.length, 72);
  assert(r.points.every(p => p[0] > 40 && p[0] < 190 && p[1] > 118 && p[1] < 214));
  assert.equal(r.region.w, 150);
  assert.equal(Math.round(r.estSec), Math.round(r.km * 400));
  assert(r.areaKm2 > 0);

  // Small region → clamped minimums, still valid
  const tiny = C.planRoute({ x: -30, y: -20, w: 10, h: 12 });
  assert(tiny.km >= 0.5);
  assert(tiny.region.x === 0 && tiny.region.y === 0);

  // Zones
  assert.equal(C.zoneOf(110), 1);
  assert.equal(C.zoneOf(130), 2);
  assert.equal(C.zoneOf(160), 3);
  assert.equal(C.zoneOf(170), 4);
  assert.equal(C.zoneOf(185), 5);
  assert.equal(C.zoneOf(null), 0);

  // Stages + group averages
  const samples = [];
  for (let t = 0; t <= 1200; t += 30) samples.push({ t, hr: 120 + Math.round(t / 20), pace: 400 });
  const sum = C.summarize(samples, 1200);
  assert.equal(sum.stages.length, 4);
  assert.equal(sum.avg, Math.round(samples.reduce((a, p) => a + p.hr, 0) / samples.length));
  assert.equal(sum.max, Math.max(...samples.map(p => p.hr)));
  assert.equal(sum.zones.length, 5);
  assert.equal(sum.zones.reduce((a, z) => a + z.pct, 0), 100);
  assert(sum.stages.every((st, i) => st.from < st.to && (i === 0 || st.from >= sum.stages[i - 1].to)));
  // Missing samples stay missing instead of being invented
  const noHr = C.summarize([{ t: 0, hr: null }, { t: 30, hr: null }], 60);
  assert.equal(noHr.avg, null);
  assert.equal(noHr.stages[0].avg, null);
})();

/* ---------------- DOM stub ---------------- */
function makeEl() {
  const el = {
    _html: '',
    get innerHTML() { return this._html; },
    set innerHTML(v) {
      this._html = String(v);
      const n = (this._html.match(/class="page-wrap"/g) || []).length;
      this.children = Array.from({ length: n }, () => ({ classList: { add() {}, remove() {}, toggle() {} } }));
    },
    textContent: '',
    value: '',
    checked: false,
    hidden: false,
    disabled: false,
    dataset: {},
    style: {},
    listeners: {},
    children: [],
    clientWidth: 300,
    scrollLeft: 0,
    scrollTop: 0,
    offsetWidth: 300,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener(type, fn) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(fn);
    },
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    append() {},
    prepend() {},
    replaceChildren() {},
    setAttribute() {},
    getBoundingClientRect() { return { left: 0, top: 0, width: 300, height: 240 }; },
    scrollTo() {},
    closest() { return null; },
    focus() {},
    remove() {}
  };
  return el;
}
const nodes = new Map();
const el = id => {
  if (!nodes.has(id)) nodes.set(id, makeEl());
  return nodes.get(id);
};
const storageMap = new Map();
storageMap.set('stride-plan', JSON.stringify({ mode: 'distance', goal: 5, feeling: 'moderate' }));
const storage = {
  getItem: k => storageMap.has(k) ? storageMap.get(k) : null,
  setItem: (k, v) => storageMap.set(k, String(v)),
  removeItem: k => storageMap.delete(k)
};
const spoken = [];
const voices = [{ lang: 'en-US' }, { lang: 'zh-CN' }];
let speaking = false;
const speech = {
  cancel() { speaking = false; },
  getVoices: () => voices,
  speak(u) { speaking = true; spoken.push(u); }
};
function Utterance(text) { this.text = text; }
let microphone;
class TestSpeechRecognition {
  start() {
    assert(!speaking, 'speech playback stops before microphone input starts');
    microphone = this;
  }
  abort() { this.onend(); }
  transcribe(transcript) { this.onresult({ resultIndex: 0, results: [[{ transcript }]] }); }
}
const windowObj = {
  StrideCore: C,
  speechSynthesis: speech,
  SpeechRecognition: TestSpeechRecognition,
  addEventListener() {},
  localStorage: storage,
  location: { search: '' }
};
const documentObj = {
  getElementById: el,
  querySelector: el,
  querySelectorAll: () => [],
  createElement: makeEl,
  body: { style: {} },
  visibilityState: 'visible'
};
const timeouts = new Map();
let timeoutId = 0;
const context = {
  window: windowObj,
  document: documentObj,
  localStorage: storage,
  location: { search: '' },
  performance: { now: () => Date.now() },
  navigator: { vibrate: () => true },
  SpeechSynthesisUtterance: Utterance,
  URLSearchParams,
  setInterval: () => 1,
  clearInterval() {},
  setTimeout(fn, delay) { timeouts.set(++timeoutId, { fn, delay }); return timeoutId; },
  clearTimeout(id) { timeouts.delete(id); },
  fetch: () => Promise.reject(new Error('no local proxy in tests')),
  console
};
vm.createContext(context);
vm.runInContext(fs.readFileSync('dist/ai-client.js', 'utf8'), context);
vm.runInContext(fs.readFileSync('dist/v4.js', 'utf8'), context);
const S = context.window.__stride;
const state = S.state;
const prefs = S.prefs;
const html = () => el('pager').innerHTML;
const CJK = /[\u4e00-\u9fff]/;
const assertEnglish = label => {
  const body = html();
  assert(!CJK.test(body), `${label}: watch copy must be English, found CJK`);
};

/* ---------------- boot / pre-run ---------------- */
assert(state.phase === 'setup');
assert(state.goal === 5, 'saved plan goal is prefilled');
assert(html().includes('Ready to run'));
assert(html().includes('18°') && html().includes('AQI 32'));
assert(html().includes('Sunny'));
assertEnglish('setup');

// Goal page content + crown adjustment
S.goPage(1);
el('pager').scrollLeft = 300;
assert(html().includes('Distance') && html().includes('Time') && html().includes('Calories') && html().includes('Free run'));
const adj = S.currentAdjust();
assert(adj && adj.step === 0.1, 'crown adjusts distance by 0.1 km');
adj.set(5.6);
assert.equal(state.goal, 5.6);
S.goPage(2);
el('pager').scrollLeft = 600;

// Preferences (requirement 1)
assert(html().includes('PERSONAL PREFS') && html().includes('Reminders'));
assert(html().includes('Haptic buzz') && html().includes('Voice coach') && html().includes('Visual cue'));
assert(html().includes('Use last plan'));
assert(html().includes('Key moments') && html().includes('Manual'));
assert(html().includes('Coach language'));
assertEnglish('prefs');

/* ---------------- cue engine: timing, voice, haptics (requirements 3 & 7) ---------------- */
prefs.timing = 'manual';
state.cues = [];
assert.equal(S.notifyCue('split', 'split cue'), false, 'manual timing suppresses automatic cues');
prefs.timing = 'key';
assert.equal(S.notifyCue('split', 'split cue'), false, 'key moments skip split cues');
assert.equal(S.notifyCue('goal', 'goal cue'), true, 'goal cues always fire for key moments');
assert.equal(S.notifyCue('manual', 'on demand', { manual: true }), true);
prefs.timing = 'auto';
state.cues = [];
spoken.length = 0;
const cue = S.notifyCue('hr', 'Heart rate high', { priority: 'key' });
assert.equal(cue, true);
assert.equal(state.cues.length, 1);
assert(state.cues[0].methods.includes('visual'));
assert(state.cues[0].methods.includes('voice'));
assert(state.cues[0].methods.includes('haptic'));
assert.equal(spoken[0].text, 'Heart rate high');
assert.equal(spoken[0].lang, 'en-US');
// Turning methods off removes them from the delivered cue
prefs.voice = false; prefs.haptic = false;
state.cues = [];
S.notifyCue('split', 'silent split');
assert.equal(JSON.stringify(state.cues[0].methods), '["visual"]');
prefs.voice = true; prefs.haptic = true;

// Cues page lists the reminder with its channels
S.loadDemo('cues');
assert.equal(state.phase, 'run');
assert(html().includes('CUES') && html().includes('Reminders'));
assert(el('cueList').innerHTML.includes('voice') && el('cueList').innerHTML.includes('haptic'));
assertEnglish('cues');

/* ---------------- weather integration (requirement 2) ---------------- */
S.setWeather('rain');
assert.equal(el('screen').dataset.weather, 'rain');
assert(html().includes('Light rain') && html().includes('AQI 21'));
S.setWeather('clear');
assert.equal(el('screen').dataset.weather, 'clear');

/* ---------------- phone map → watch route (requirement 4) ---------------- */
S.loadDemo('prefs');
state.route = null;
S.render();
const planned = S.planRouteFromPhone({ x: 40, y: 118, w: 150, h: 96 });
assert(planned && state.route && state.route.km === planned.km);
assert.equal(state.mode, 'distance');
assert.equal(state.goal, planned.km);
assert.equal(S.getPage(), 3, 'watch jumps to the ROUTE page after planning');
assert(html().includes('ROUTE') && html().includes('lap ·'));
assert(html().includes('Set as goal') && html().includes('Clear'));
assert(html().includes('Phone map'));
assert(el('mapRegion').innerHTML.includes('SELECTED'));
assert(el('phoneKm').textContent.includes('km'));
assertEnglish('route');
S.goPage(0);
assert(html().includes('Loop route ready'));
// Route can be used as the run target
assert.equal(state.goal, state.route.km);

/* ---------------- run state machine (voice cues + splits) ---------------- */
prefs.lang = 'zh-CN';
spoken.length = 0;
S.beginSession();
assert.equal(state.phase, 'run');
assert.equal(state.cues[0].kind, 'start');
assert.equal(state.samples.length, 1);
assert(spoken[0].text.includes('跑步开始') && spoken[0].text.includes('公里'));
assert.equal(spoken[0].lang, 'zh-CN');
assert.equal(spoken[0].voice, voices[1]);
assert(state.cues[0].text.startsWith('Run started'), 'visual cue stays English');
assert(html().includes('LIVE') && html().includes('OUTDOOR RUN'));
assertEnglish('run-live');
state.autoBody = false;
state.hr = 150;
state.pace = 400;
for (let i = 0; i < 12; i++) S.stepSim(30); // 6 min → 0.9 km... continue to a split
S.stepSim(60);
assert(state.distance >= 1, 'distance advances with simulated time');
assert(state.cues.some(c => c.kind === 'split'), 'km split cue fires');
assert(spoken.some(u => /已跑1公里，用时\d+分/.test(u.text)), 'split speaks Chinese words and units');
assert(state.samples.length > 2);
assert(el('mainValue').textContent.length > 0);
assert(el('tPace').textContent === '06:40');

// Pause stops the clock and switches copy
const pausedAt = state.seconds;
el('pauseBtn').onclick();
assert(state.paused === true);
S.stepSim(300);
assert.equal(state.seconds, pausedAt, 'paused runs do not advance');
assert(html().includes('PAUSED'));
assert(state.cues[0].kind === 'pause');
assert(spoken[spoken.length - 1].text.startsWith('跑步已暂停'));
el('pauseBtn').onclick();
assert(state.paused === false);

/* ---------------- automatic heart-rate advice ---------------- */
state.autoBody = false;
state.hr = 176;
state.highFor = 89;
state.seconds = Math.max(state.seconds, 300);
state.advice = false;
state.cooldown = 0;
state.advices = 0;
S.stepSim(30);
assert(state.advice === true, 'sustained high HR triggers advice');
assert(spoken.some(u => u.text.startsWith('心率持续偏高')));
const goalBefore = state.goal;
const paceBefore = state.pace;
assert(el('sheetLayer').innerHTML.includes('Heart rate is high'));
assert(el('sheetLayer').innerHTML.includes('Take the suggestion'));
el('acceptAdvice').onclick();
assert(state.goal < goalBefore, 'advice lowers the remaining target');
assert(state.pace > paceBefore, 'advice slows the pace');
assert.equal(state.autoAdjusts, 1);

/* ---------------- finish → summary + heart-rate report (requirement 5) ---------------- */
state.autoBody = false;
for (let i = 0; i < 8; i++) S.stepSim(30);
S.finish();
assert.equal(state.phase, 'post');
assert(spoken[spoken.length - 1].text.startsWith('跑步结束'));
assert(spoken.every(u => u.lang === 'zh-CN' && !/[a-z]/i.test(u.text)));
prefs.lang = 'en-US';
assert(html().includes('RUN COMPLETE'));
assert(html().includes('Avg pace'));
assertEnglish('summary');
assert(state.samples.length > 5);
const sum = C.summarize(state.samples, state.seconds);
assert.equal(sum.stages.length, 4);
assert(sum.avg > 0);

S.goPage(1);
assert(html().includes('POST-RUN') && html().includes('Heart rate'));
assert(html().includes('Warm up') && html().includes('Cruise') && html().includes('Push') && html().includes('Finish'));
assert(html().includes('bpm') && html().includes('zone-bar') && html().includes('zone-legend'));
assert(html().includes('<path'), 'heart-rate curve is drawn');
assert(html().includes('avg '));
assertEnglish('heart-rate');
// No data → explicit empty state, no invented curve
const emptyChart = S.hrChartSvg([], 0, { avg: null });
assert(emptyChart.includes('No heart-rate data'));

/* ---------------- next plan + persistence (requirement 1) ---------------- */
S.goPage(3);
el('pager').scrollLeft = 900;
assert(html().includes('NEXT PLAN') && html().includes('Easy') && html().includes('Moderate') && html().includes('Hard'));
state.feeling = 'hard';
state.next = { mode: 'distance', goal: 4.2 };
assert.equal(S.currentAdjust().step, 0.1);
S.currentAdjust().set(4.4);
assert.equal(state.next.goal, 4.4);
el('savePlanBtn').onclick();
assert.equal(JSON.parse(storage.getItem('stride-plan')).goal, 4.4);
assert.equal(JSON.parse(storage.getItem('stride-plan')).feeling, 'hard');
assert(html().includes('Saved ✓'));
assertEnglish('plan');
S.goPage(4);
assert(html().includes('RUNNING PARTNER') && html().includes('Ask by voice'));
assert(el('aiBadge').textContent.startsWith('AI ·'));
assertEnglish('assistant');

/* ---------------- AI fallback answers ---------------- */
assert(S.localAnswer('How do I recover?').includes('Walk'));
assert(S.localAnswer('What should I eat?').includes('meal'));
assert(S.localAnswer('How was my heart rate?').includes('bpm'));
assert(S.localAnswer('Next plan?').includes('km') || S.localAnswer('Next plan?').includes('min'));
assert(S.localAnswer('How is the weather?').includes('AQI'));
assert(S.localAnswer('Tell me a joke').includes('recovery'));

(async () => {
  const before = S.getChats().length;
  await S.ask('What should I eat?');
  assert.equal(S.getChats().length, before + 2);
  assert(S.getChats()[before].who === 'user');
  assert(S.getChats()[before + 1].who === 'ai');
  assert(S.getChats()[before + 1].text.length > 10);
  assert(el('chat').innerHTML.includes('bubble ai'));
  assert(!CJK.test(S.getChats()[before + 1].text), 'coach answers in English with the watch in English');

  prefs.lang = 'zh-CN';
  await S.ask('跑完吃什么？');
  assert(spoken[spoken.length - 1].text.includes('主食'), 'Chinese question gets a localized fallback answer');
  assert.equal(spoken[spoken.length - 1].lang, 'zh-CN');
  const chat = S.AI.chat;
  S.AI.status.online = true;
  S.AI.chat = async messages => {
    assert(messages[0].content.includes('Answer entirely in Simplified Chinese'));
    return { ok: true, text: '可以先走几分钟，等呼吸平稳后再休息。' };
  };
  await S.ask('跑完怎么恢复？');
  assert.equal(S.getChats()[S.getChats().length - 1].source, 'ai');
  assert.equal(spoken[spoken.length - 1].text, '可以先走几分钟，等呼吸平稳后再休息。');

  const messageCount = S.getChats().length;
  const sent = [];
  S.AI.chat = async messages => {
    sent.push(messages[messages.length - 1].content);
    return { ok: true, text: '可以适当补充水分。' };
  };
  el('dictateBtn').onclick();
  microphone.transcribe('跑完喝什么？');
  microphone.onend();
  assert.equal(el('askInput').value, '跑完喝什么？');
  assert.equal(S.getChats().length, messageCount, 'dictation does not post a chat message');
  assert.equal(sent.length, 0, 'dictation does not call the model');
  el('askInput').value = '跑完喝水就可以吗？';
  await el('askSend').onclick();
  assert.deepEqual(sent, ['跑完喝水就可以吗？'], 'only the confirmed and edited text is sent');
  assert.equal(S.getChats().length, messageCount + 2);
  assert.equal(el('askInput').value, '');

  const pendingReplies = [];
  S.AI.chat = () => new Promise(resolve => pendingReplies.push(resolve));
  const oldQuestion = S.ask('Question about the previous run');
  assert.equal(el('askSend').disabled, true);
  el('askInput').value = 'Draft while waiting';
  await el('askSend').onclick();
  assert.equal(el('askInput').value, 'Draft while waiting');
  assert.equal(pendingReplies.length, 1, 'only one request can be in flight per run');

  S.seedPost({ page: 4 });
  const currentQuestion = S.ask('Question about the current run');
  assert.equal(pendingReplies.length, 2);
  const spokenBeforeStaleReply = spoken.length;
  pendingReplies[0]({ ok: true, text: 'Old reply' });
  await oldQuestion;
  assert.equal(spoken.length, spokenBeforeStaleReply);
  assert.equal(el('askSend').disabled, true, 'the new run remains in the waiting state');
  assert(!S.getChats().some(message => message.text === 'Old reply'));
  pendingReplies[1]({ ok: true, text: 'Current reply' });
  await currentQuestion;
  assert.equal(S.getChats()[S.getChats().length - 1].text, 'Current reply');
  assert.equal(el('askSend').disabled, false);

  S.AI.chat = chat;
  S.AI.status.online = false;
  prefs.lang = 'en-US';

  /* ---------------- demo shortcuts used for screenshots ---------------- */
  S.loadDemo('hr');
  assert.equal(S.getPage(), 1);
  assert(html().includes('Heart rate'));
  assert(S.getPage() === 1 && state.samples.length > 40);
  S.loadDemo('assistant');
  assert.equal(S.getPage(), 4);
  assert(el('chat').innerHTML.includes('bubble'));
  S.loadDemo('prefs');
  assert.equal(S.getPage(), 2);
  S.loadDemo('route');
  assert(state.route && S.getPage() === 3);
  S.loadDemo('cues');
  assert.equal(S.getPage(), 2);
  assert(el('cueList').innerHTML.includes('Heart rate'));

  /* ---------------- physical side key workflow ---------------- */
  let keyTime = 0;
  function pressKey(id, duration = 50) {
    const events = el(id).listeners;
    events.pointerdown[0]({ button: 0, pointerId: 1, timeStamp: keyTime });
    keyTime += duration;
    events.pointerup[0]({ button: 0, pointerId: 1, timeStamp: keyTime });
    keyTime += 50;
  }
  function commitShortPress() {
    for (const [id, timer] of timeouts) {
      if (timer.delay !== 300) continue;
      timeouts.delete(id);
      timer.fn();
    }
  }
  S.loadDemo('prefs');
  pressKey('upperKey');
  assert.equal(state.phase, 'count', 'upper key starts the normal countdown');
  pressKey('lowerKey');
  assert.equal(state.phase, 'setup', 'lower key cancels the countdown');
  pressKey('upperKey');
  S.beginSession();
  S.stepSim(30);
  pressKey('upperKey');
  commitShortPress();
  assert.equal(state.laps.length, 1);
  assert.equal(state.laps[0].seconds, state.seconds);
  assert.equal(state.cues[0].kind, 'lap');
  pressKey('lowerKey');
  commitShortPress();
  assert(state.paused);
  pressKey('lowerKey');
  commitShortPress();
  assert(!state.paused);

  const oldGoal = state.goal;
  const previousMic = microphone;
  pressKey('upperKey');
  pressKey('upperKey');
  commitShortPress();
  assert.equal(state.laps.length, 1, 'double-tap does not add a lap');
  assert(state.paused && el('sheetLayer').innerHTML.includes('ADJUST TARGET'));
  assert.equal(microphone, previousMic, 'double-tap opens the sheet without starting the microphone');
  assert(el('sheetLayer').innerHTML.includes('>Speak target</button>'));
  el('targetVoice').onclick();
  assert.equal(el('targetVoice').textContent, 'Listening…');
  const spokenBefore = spoken.length;
  S.notifyCue('manual', 'A test cue', { manual: true });
  assert.equal(spoken.length, spokenBefore, 'cues stay silent while the microphone is listening');
  microphone.transcribe('Change target to two point five kilometers.');
  microphone.onend();
  assert.equal(state.goal, oldGoal, 'transcription does not apply the change');
  assert(el('targetNote').textContent.includes('2.5 km'));
  el('applyRunTarget').onclick();
  assert.equal(state.goal, 2.5);
  assert(!state.paused, 'applying restores the previous running state');

  prefs.lang = 'zh-CN';
  pressKey('lowerKey');
  pressKey('lowerKey');
  el('targetVoice').onclick();
  microphone.transcribe('把目标改成三百卡路里');
  assert(el('targetNote').textContent.includes('300 kcal'));
  microphone.onend();
  el('targetVoice').onclick();
  microphone.transcribe('把目标改成 300 卡路里。');
  assert.equal(state.mode, 'distance', 'the target mode is also held until confirmation');
  el('applyRunTarget').onclick();
  assert.equal(state.mode, 'calories');
  assert.equal(state.goal, 300);
  assert(!state.paused, 'the double-tap did not also trigger pause');
  prefs.lang = 'en-US';

  pressKey('upperKey');
  pressKey('upperKey');
  el('targetCommand').value = '1 kcal';
  el('applyRunTarget').onclick();
  assert.equal(state.goal, 300);
  el('cancelRunTarget').onclick();
  assert(!state.paused);

  pressKey('lowerKey', 700);
  assert(state.paused && el('sheetLayer').innerHTML.includes('HELP · DEMO'));
  el('helpBack').onclick();
  assert(state.paused, 'help leaves the run paused on controls');
  pressKey('upperKey', 700);
  assert.equal(state.phase, 'ending');
  pressKey('lowerKey');
  assert.equal(state.phase, 'run');
  assert(state.paused);
  pressKey('upperKey', 700);
  el('confirmEnd').onclick();
  assert.equal(state.phase, 'post');
  assert(html().includes('Manual laps: 1'));
  pressKey('upperKey');
  assert.equal(S.getPage(), 3);
  pressKey('lowerKey');
  assert.equal(state.phase, 'setup');
  assert.equal(state.laps.length, 0);

  console.log('PASS: route planner bounds/area/eta, HR zone stages and percentages, missing data, English watch copy, prefs timing+methods, voice and haptic cues, weather dial, phone-map route sync, run/pause/splits, HR advice, finish summary and HR report, plan save/load, AI fallback chat, demo shortcuts');
  console.log('PASS: side key tap, hold and double-tap, lap summary, simulated help, confirmed bilingual voice target changes');
})().catch(e => { console.error(e); process.exit(1); });
