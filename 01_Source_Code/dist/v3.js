/* STRIDE V5 — watchOS-style interaction layer */
const C = window.StrideCore;
const $ = id => document.getElementById(id);
const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const fmt = sec => `${Math.floor(sec / 60).toString().padStart(2, '0')}:${Math.floor(sec % 60).toString().padStart(2, '0')}`;
const fmtNum = n => {
  const v = Math.round(n * 100) / 100;
  return Number.isInteger(v) ? String(v) : String(v).replace(/0+$/, '').replace(/\.$/, '');
};
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const roundStep = (v, st) => Math.round(v / st) * st;
const settle = (v, st) => Math.round(roundStep(v, st) * 1000) / 1000;
const stepFor = mode => mode === 'distance' ? 0.1 : mode === 'time' ? 1 : mode === 'calories' ? 10 : 1;
const zoneOf = hr => hr === null ? 0 : hr < 120 ? 1 : hr < 150 ? 2 : hr < 165 ? 3 : hr < 180 ? 4 : 5;
const zoneName = ['', '低强度', '轻松区间', '中等强度', '较高强度', '高强度'];
const zoneShort = ['', '低', '轻松', '中等', '偏高', '高'];

let savedPlan = null;
try {
  const p = JSON.parse(localStorage.getItem('stride-plan'));
  if (p && C.valid(p.mode, p.goal)) savedPlan = p;
} catch {}

const s = {
  phase: 'setup',
  mode: savedPlan ? savedPlan.mode : 'distance',
  goal: savedPlan ? savedPlan.goal : 5,
  seconds: 0, distance: 0, pace: 400, hr: 124,
  paused: false, complete: false,
  original: 5, originalMode: 'distance', completedTarget: null,
  feeling: '适中', next: null, dirty: false, planSaved: false,
  highFor: 0, cooldown: 0, advice: false, pendingAdvice: null,
  advices: 0, autoAdjusts: 0
};

const targetText = (mode = s.mode, goal = s.goal) =>
  mode === 'free' ? '自由跑' : `${fmtNum(goal)} ${C.modes[mode].unit}`;
const defaultGoal = mode => {
  const d = C.modes[mode].defaults;
  return mode === 'free' ? 0 : (d[1] ?? d[0] ?? C.modes[mode].min);
};

let pageIndex = 0, phaseKey = '';
let countTimer = null, count = 3;
let toastTimer = null, scrollTimer = null;
let chats = [];
let recognition = null;
let returnPaused = false;
let dragState = null, lastTick = 0;

const pager = $('pager'), dots = $('dots'), sheetLayer = $('sheetLayer'), watch = $('watch');

/* ---------------- feedback ---------------- */
function tick() {
  const now = performance.now();
  if (now - lastTick < 70) return;
  lastTick = now;
  watch.classList.remove('tick');
  void watch.offsetWidth;
  watch.classList.add('tick');
  try { if (navigator.vibrate && navigator.userActivation && navigator.userActivation.hasBeenActive) navigator.vibrate(6); } catch {}
}
function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2300);
}
function openSheet(html) {
  sheetLayer.innerHTML = `<div class="sheet">${html}</div>`;
}
function closeSheet() { sheetLayer.innerHTML = ''; }
const onSheet = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };

/* ---------------- pages ---------------- */
function buildPages() {
  switch (s.phase) {
    case 'setup': return setupPages();
    case 'count': return [countPage()];
    case 'run': return runPages();
    case 'ending': return [endingPage()];
    case 'post': return postPages();
    default: return [''];
  }
}

const modeIcons = {
  distance: '<svg viewBox="0 0 24 24"><circle cx="6" cy="18" r="2.1"/><circle cx="18" cy="6" r="2.1"/><path d="M8 17.2c3.6-1 3-5 6.6-6.4"/></svg>',
  time: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.4"/><path d="M12 7.4V12l3.1 2"/></svg>',
  calories: '<svg viewBox="0 0 24 24"><path d="M12 3.2c3 4 5.4 6.4 5.4 9.8a5.4 5.4 0 0 1-10.8 0c0-3.4 2.4-5.8 5.4-9.8z"/><path d="M12 12.3c1 1.4 2 2.4 2 3.8a2 2 0 0 1-4 0c0-1.4 1-2.4 2-3.8z"/></svg>',
  free: '∞'
};
function modeDesc(k, m) {
  if (savedPlan && savedPlan.mode === k) return `上次 ${fmtNum(savedPlan.goal)} ${m.unit}`;
  return { distance: '按公里数设定', time: '按训练时长设定', calories: '按估算消耗设定', free: '不设终点，随时结束' }[k];
}

function setupPages() {
  const m = C.modes[s.mode];
  const savedMatch = savedPlan && savedPlan.mode === s.mode && savedPlan.goal === s.goal;
  return [
    `<div class="fill">
      <p class="kicker">户外跑步</p>
      <h1 class="title">开始跑步</h1>
      <div class="list modes">
        ${Object.entries(C.modes).map(([k, mm]) => `
          <button class="row mode-row ${s.mode === k ? 'on' : ''}" data-mode="${k}" aria-pressed="${s.mode === k}">
            <span class="mode-icon ${k}">${modeIcons[k]}</span>
            <span class="mode-text"><b>${mm.label}</b><small>${modeDesc(k, mm)}</small></span>
            <span class="row-side">${s.mode === k ? '✓' : '›'}</span>
          </button>`).join('')}
      </div>
      <div class="push"></div>
      <p class="foot">点按目标类型 · 左右滑动也可换页</p>
    </div>`,
    `<div class="fill">
      <div class="topbar">
        <button class="back" id="backSetup" aria-label="返回选择目标">‹</button>
        <span class="kicker">${m.label}</span>
      </div>
      <div class="goal-page center">
        <div class="big adjustable ${s.mode === 'free' ? 'free' : ''}" id="bigValue" role="slider" tabindex="0"
          aria-label="${m.label}目标" aria-valuemin="${m.min}" aria-valuemax="${m.max}" aria-valuenow="${s.goal}">
          ${s.mode === 'free' ? '∞' : fmtNum(s.goal)}<small>${s.mode === 'free' ? '' : m.unit}</small>
        </div>
        <p class="hint">${s.mode === 'free' ? '不设终点，随时结束' : '上下拖动数字或转动表冠'}</p>
        <p class="foot">${savedMatch ? '已带入保存的计划' : '以你的节奏为准'}</p>
      </div>
      <button class="pill primary" id="startBtn">开始跑步</button>
    </div>`
  ];
}

function countPage() {
  return `<div class="fill center countdown">
    <p class="kicker">${targetText()}</p>
    <div class="count-num" id="countNum">3</div>
    <p class="hint">准备好，跟随自己的节奏</p>
    <div class="push"></div>
    <button class="pill" id="cancelCount">取消</button>
  </div>`;
}

function runPages() {
  const metric = mainMetric();
  const z = zoneOf(s.hr);
  const altIsDistance = s.mode === 'time' || s.mode === 'free';
  const altValue = altIsDistance ? s.distance.toFixed(2) : fmt(s.seconds);
  const altUnit = altIsDistance ? '公里' : '已用时';
  const pageMetric = `<div class="fill">
      <div class="runhead">
        <p class="kicker">户外跑步</p>
        <span class="live ${s.paused ? 'paused' : ''}" id="runState">${s.paused ? '已暂停' : '进行中'}</span>
      </div>
      <div class="big" style="margin-top:26px"><span id="mainValue">${metric.value}</span><small id="mainUnit">${metric.unit}</small></div>
      <p class="hint" id="goalKicker">${s.mode === 'free' ? '自由跑 · 不设目标' : `目标 ${targetText()}`}</p>
      <div class="stats">
        <div><small>${altIsDistance ? '距离' : '时间'}</small><b id="tAlt">${altValue}</b><em id="altUnit">${altUnit}</em></div>
        <div><small>配速</small><b id="tPace">${fmt(s.pace)}</b><em>分/公里</em></div>
        <div><small>心率</small><b><i>♥</i><span id="tHr" class="${s.hr === null ? '' : 'z' + z}">${s.hr === null ? '—' : s.hr}</span></b><em id="hrZone">${s.hr === null ? '无数据' : `${zoneShort[z]} · Z${z}`}</em></div>
      </div>
      <div class="bar"><i id="bar" style="width:${C.progress(s)}%"></i></div>
      <div class="goal-line"><span id="goalLeft">${progressLeft()}</span><b id="goalPct">${progressPct()}</b></div>
      <p class="run-note" id="autoNote">${autoNote()}</p>
    </div>`;

  const pageControl = `<div class="fill">
      <p class="kicker" id="ctrlKicker">${s.paused ? '已暂停' : '进行中'}</p>
      <h1 class="title">跑步控制</h1>
      <button class="pill ${s.paused ? 'primary' : 'warn'}" id="pauseBtn">${s.paused ? '继续' : '暂停'}</button>
      <button class="pill danger" id="endBtn">结束</button>
      <div class="watch-card">
        <div class="sline"><span>系统评估</span><b class="state ${sysState().warn ? 'warn' : ''}" id="sysState">${sysState().text}</b></div>
        <div class="divider"></div>
        <div class="sline"><span>心率</span><b id="ctrlHr">${s.hr === null ? '无数据' : `${s.hr} bpm · ${zoneName[z]}`}</b></div>
        <div class="sline"><span>当前目标</span><b id="ctrlGoal">${ctrlGoal()}</b></div>
        <p id="sysNote">${sysNote()}</p>
      </div>
      <div class="push"></div>
      <p class="hint">左右滑动回到数据页</p>
    </div>`;

  return [pageMetric, pageControl];
}

function progressLeft() {
  if (s.mode === 'free') return '自由跑 · 无目标';
  if (s.mode === 'time') return `${fmt(s.seconds)} / ${fmtNum(s.goal)} 分钟`;
  if (s.mode === 'calories') return `${Math.round(s.distance * 60)} / ${s.goal} 千卡`;
  return `${s.distance.toFixed(2)} / ${fmtNum(s.goal)} 公里`;
}
function progressPct() {
  if (s.mode === 'free') return '';
  return Math.min(100, Math.floor(C.progress(s))) + '%';
}
function ctrlGoal() {
  if (s.mode === 'free') return '自由跑';
  return targetText() + (s.autoAdjusts ? ` · 已调整 ${s.autoAdjusts} 次` : '');
}
function autoNote() {
  if (s.paused) return '已暂停 · 恢复后继续评估心率与配速';
  if (s.highFor >= 45) return '<strong>心率偏高</strong> · 观察是否持续';
  if (s.autoAdjusts) return `已自动调整 ${s.autoAdjusts} 次 · 目标 ${targetText()}`;
  if (s.cooldown > s.seconds) return '已保持当前目标 · 10 分钟内不再提醒';
  return '系统正在观察心率与配速';
}
function sysState() {
  if (s.paused) return { text: '已暂停', warn: false };
  if (s.highFor >= 45) return { text: '关注中', warn: true };
  if (s.autoAdjusts) return { text: '已调整', warn: false };
  if (s.cooldown > s.seconds) return { text: '已保持', warn: false };
  return { text: '平稳', warn: false };
}
function sysNote() {
  if (s.paused) return '恢复后继续观察心率与配速。';
  if (s.highFor >= 45) return '心率偏高且持续，系统正在确认是否需要调整。';
  if (s.autoAdjusts) return `已根据心率下调目标并放慢配速（${s.autoAdjusts} 次）。`;
  if (s.cooldown > s.seconds) return '已保持当前目标，10 分钟内不再提醒。';
  return '持续观察心率与配速，需要时会建议调整目标或放慢。';
}

function endingPage() {
  const r = resultView();
  return `<div class="fill center">
    <p class="kicker">结束跑步</p>
    <h1 class="title">要结束了吗？</h1>
    <div class="big sub">${r.value}<small>${r.unit}</small></div>
    <p class="hint">${r.status}</p>
    <div class="push"></div>
    <button class="pill primary" id="confirmEnd">结束并复盘</button>
    <button class="pill" id="resumeRun">继续跑步</button>
  </div>`;
}

function postPages() {
  return [summaryPage(), recoveryPage(), planPage(), assistantPage()];
}

function summaryPage() {
  const r = resultView();
  const pct = r.pct;
  return `<div class="fill center">
    <p class="kicker">跑步完成</p>
    <div class="ring ${pct === null ? 'free' : ''}" style="--p:${pct === null ? 100 : pct}">
      <div><b>${pct === null ? '∞' : pct + '%'}</b><small>${pct === null ? '自由跑' : r.reached ? '目标完成' : '目标进度'}</small></div>
    </div>
    <div class="big sub">${r.value}<small>${r.unit}</small></div>
    <div class="pair">
      <div><small>时间</small><b>${fmt(s.seconds)}</b></div>
      <div><small>估算消耗</small><b>${Math.round(s.distance * 60)} 千卡</b></div>
    </div>
    <div class="push"></div>
    <button class="pill" id="doneBtn">完成</button>
  </div>`;
}

function recoveryPage() {
  return `<div class="fill">
    <p class="kicker">跑后恢复</p>
    <h1 class="title">慢下来</h1>
    <div class="list">
      <div class="row static"><span class="emoji">💧</span><span class="row-label">按口渴和出汗补水</span></div>
      <div class="row static"><span class="emoji">🥣</span><span class="row-label">正常吃一顿，不必补回热量</span></div>
      <div class="row static"><span class="emoji">🌿</span><span class="row-label">给自己留一点休息</span></div>
    </div>
    <div class="push"></div>
    <p class="hint">通用信息，不是个体营养处方</p>
    <p class="foot">左右滑动继续</p>
  </div>`;
}

function planPage() {
  const mode = s.next ? s.next.mode : 'distance';
  const m = C.modes[mode];
  const goal = s.next ? s.next.goal : 0;
  return `<div class="fill">
    <p class="kicker">下次计划</p>
    <h1 class="title">这次感觉如何？</h1>
    <div class="list compact">
      ${['轻松', '适中', '吃力'].map(f => `
        <button class="row ${s.feeling === f ? 'on' : ''}" data-feel="${f}" aria-pressed="${s.feeling === f}">
          <span class="row-label">${f}</span><span class="row-side">${s.feeling === f ? '✓' : ''}</span>
        </button>`).join('')}
    </div>
    <div class="big sub adjustable" id="nextValue" role="slider" tabindex="0" aria-label="下次目标" aria-valuemin="${m.min}" aria-valuemax="${m.max}" aria-valuenow="${goal}">
      ${fmtNum(goal)}<small>${m.unit}</small>
    </div>
    <p class="hint">上下拖动数字调整下次目标</p>
    <div class="push"></div>
    <button class="pill primary" id="savePlanBtn">${s.planSaved ? '已保存 ✓' : '保存计划'}</button>
  </div>`;
}

function assistantPage() {
  return `<div class="fill">
    <p class="kicker">跑步伙伴</p>
    <div class="chat" id="chat"></div>
    <div class="chips">
      ${['怎么恢复', '吃什么', '下次计划', '表现如何'].map(q => `<button class="chip" data-ask="${q}">${q}</button>`).join('')}
    </div>
    <button class="pill" id="dictateBtn">🎙 语音提问</button>
    <p class="hint" style="margin-top:6px">有限主题规则演示 · 非医疗建议</p>
  </div>`;
}

/* ---------------- render ---------------- */
function render() {
  const changed = phaseKey !== s.phase;
  phaseKey = s.phase;
  if (changed) pageIndex = 0;
  if (s.phase !== 'run') closeSheet();

  const pages = buildPages();
  pager.innerHTML = pages.map(html => `<div class="page-wrap"><div class="page">${html}</div></div>`).join('');

  if (pages.length > 1) {
    dots.innerHTML = pages.map((_, i) => `<i class="${i === pageIndex ? 'on' : ''}"></i>`).join('');
  } else {
    dots.innerHTML = '';
  }

  bind();
  pager.scrollLeft = pageIndex * pager.clientWidth;

  if (s.phase === 'run') updateLive();
  if (s.phase === 'post' && pageIndex === 3) drawChat();
  $('screen').dataset.phase = s.phase;
}

function bind() {
  const each = (sel, fn) => pager.querySelectorAll(sel).forEach(fn);

  if (s.phase === 'setup') {
    each('[data-mode]', b => b.onclick = () => {
      const k = b.dataset.mode;
      s.mode = k;
      s.goal = savedPlan && savedPlan.mode === k ? savedPlan.goal : defaultGoal(k);
      pageIndex = 0;
      tick();
      render();
      goPage(1);
    });
    on('backSetup', () => { pageIndex = 0; tick(); render(); });
    on('startBtn', startCountdown);
  } else if (s.phase === 'count') {
    on('cancelCount', cancelCountdown);
  } else if (s.phase === 'run') {
    on('pauseBtn', togglePause);
    on('endBtn', requestEnd);
  } else if (s.phase === 'ending') {
    on('confirmEnd', finish);
    on('resumeRun', () => {
      s.phase = 'run';
      s.paused = returnPaused;
      pageIndex = 0;
      render();
    });
  } else if (s.phase === 'post') {
    on('doneBtn', done);
    on('savePlanBtn', savePlan);
    on('dictateBtn', dictate);
    each('[data-feel]', b => b.onclick = () => {
      s.feeling = b.dataset.feel;
      s.next = C.nextGoal(s, s.feeling);
      s.dirty = true;
      s.planSaved = false;
      render();
      tick();
    });
    each('[data-ask]', b => b.onclick = () => ask(b.dataset.ask));
  }
}
const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };

function updateDots() {
  const count = pager.children.length;
  dots.innerHTML = count > 1
    ? Array.from({ length: count }, (_, i) => `<i class="${i === pageIndex ? 'on' : ''}"></i>`).join('')
    : '';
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
  if (s.phase === 'post' && pageIndex === 3) drawChat();
}
pager.addEventListener('scroll', () => {
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(() => {
    const i = Math.round(pager.scrollLeft / Math.max(1, pager.clientWidth));
    if (i !== pageIndex && i >= 0 && i < pager.children.length) {
      pageIndex = i;
      updateDots();
      if (s.phase === 'post' && i === 3) drawChat();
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
  else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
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
  if (s.phase === 'post' && shown === 2 && s.next) {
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

$('crown').addEventListener('pointerdown', beginAdjust);
$('crown').addEventListener('wheel', e => {
  e.preventDefault();
  const a = currentAdjust();
  if (!a) return;
  a.set(a.get() + (e.deltaY < 0 ? a.step : -a.step));
}, { passive: false });
$('crown').addEventListener('keydown', e => {
  const a = currentAdjust();
  if (!a) return;
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault();
    a.set(a.get() + (e.key === 'ArrowUp' ? a.step : -a.step));
  }
});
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
  const m = C.modes[s.mode];
  const big = $('bigValue');
  if (big) {
    big.innerHTML = s.mode === 'free' ? '∞' : `${fmtNum(s.goal)}<small>${m.unit}</small>`;
    big.setAttribute('aria-valuenow', s.goal);
  }
}
function setSetupGoal(v) {
  const m = C.modes[s.mode];
  s.goal = clamp(settle(v, stepFor(s.mode)), m.min, m.max);
  paintGoal();
  tick();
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
function paintNext() {
  if (!s.next) return;
  const m = C.modes[s.next.mode];
  const big = $('nextValue');
  if (big) {
    big.innerHTML = `${fmtNum(s.next.goal)}<small>${m.unit}</small>`;
    big.setAttribute('aria-valuenow', s.next.goal);
  }
  const save = $('savePlanBtn');
  if (save) save.textContent = s.planSaved ? '已保存 ✓' : '保存计划';
}

/* ---------------- simulation ---------------- */
function mainMetric() {
  if (s.mode === 'calories') return { value: String(Math.round(s.distance * 60)), unit: '千卡' };
  if (s.mode === 'time' || s.mode === 'free') return { value: fmt(s.seconds), unit: '' };
  return { value: s.distance.toFixed(2), unit: '公里' };
}
function setText(id, text) { const el = $(id); if (el) el.textContent = text; }

function updateLive() {
  if (s.phase !== 'run') return;
  const m = mainMetric();
  setText('mainValue', m.value);
  setText('mainUnit', m.unit);
  const altIsDistance = s.mode === 'time' || s.mode === 'free';
  setText('tAlt', altIsDistance ? s.distance.toFixed(2) : fmt(s.seconds));
  setText('altUnit', altIsDistance ? '公里' : '已用时');
  setText('tPace', fmt(s.pace));
  if (s.mode === 'free') setText('goalKicker', '自由跑 · 不设目标');
  else setText('goalKicker', `目标 ${targetText()}`);
  const bar = $('bar'); if (bar) bar.style.width = Math.min(100, C.progress(s)) + '%';
  setText('goalLeft', progressLeft());
  setText('goalPct', progressPct());

  const z = zoneOf(s.hr);
  setText('tHr', s.hr === null ? '—' : s.hr);
  const hr = $('tHr');
  if (hr) {
    for (let n = 1; n <= 5; n++) hr.classList.remove('z' + n);
    if (s.hr !== null) hr.classList.add('z' + z);
  }
  setText('hrZone', s.hr === null ? '无数据' : `${zoneShort[z]} · Z${z}`);

  const note = $('autoNote'); if (note) note.innerHTML = autoNote();
  const live = $('runState');
  if (live) {
    live.textContent = s.paused ? '已暂停' : '进行中';
    live.classList.toggle('paused', s.paused);
  }
  const kick = $('ctrlKicker'); if (kick) kick.textContent = s.paused ? '已暂停' : '进行中';
  setText('ctrlHr', s.hr === null ? '无数据' : `${s.hr} bpm · ${zoneName[z]}`);
  setText('ctrlGoal', ctrlGoal());
  const st = sysState();
  const stEl = $('sysState');
  if (stEl) { stEl.textContent = st.text; stEl.classList.toggle('warn', st.warn); }
  setText('sysNote', sysNote());
}

function simulateBody() {
  const base = clamp(150 - (s.pace - 400) * 0.22, 122, 186);
  const drift = Math.min(20, s.seconds / 60 * 1.6);
  const target = clamp(base + drift + Math.sin(s.seconds / 75) * 2, 110, 196);
  s.hr = clamp(Math.round(s.hr + (target - s.hr) * 0.35), 110, 196);
}

function stepSim(n) {
  if (s.phase !== 'run' || s.paused) return;
  const before = s.seconds;
  C.advance(s, n);
  const elapsed = s.seconds - before;
  simulateBody();
  if (s.hr >= 168) s.highFor += elapsed;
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
  }, 1000);
}
function cancelCountdown() {
  clearInterval(countTimer);
  countTimer = null;
  s.phase = 'setup';
  render();
  goPage(1, false);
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
  s.pace = 400;
  s.hr = 124;
  pageIndex = 0;
  render();
}
function togglePause() {
  s.paused = !s.paused;
  render();
}
function requestEnd() {
  returnPaused = s.paused;
  s.paused = true;
  s.advice = false;
  s.pendingAdvice = null;
  s.phase = 'ending';
  render();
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
  openSheet(`<p class="kicker">系统建议</p>
    <h3>心率持续偏高</h3>
    <p>过去约 90 秒心率在 ${s.hr} bpm（${zoneName[zoneOf(s.hr)]}），继续当前节奏可能难以完成目标。</p>
    ${goalChanged ? `<div class="change"><span>目标</span><b><span class="old">${fmtNum(s.goal)}</span> → ${fmtNum(p.goal)} ${unit}</b></div>` : ''}
    <div class="change"><span>配速</span><b><span class="old">${fmt(s.pace)}</span> → ${fmt(p.pace)} /km</b></div>
    <button class="pill primary" id="acceptAdvice">采用建议</button>
    <button class="pill" id="dismissAdvice">保持当前</button>`);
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
  toast(goalChanged ? `目标已调整为 ${targetText()}` : `配速已放慢到 ${fmt(s.pace)}`);
  render();
}
function dismissAdvice() {
  closeSheet();
  s.advice = false;
  s.pendingAdvice = null;
  s.highFor = 0;
  s.cooldown = s.seconds + 600;
  toast('保持当前目标 · 10 分钟内不再提醒');
  updateLive();
}

function openComplete() {
  s.advice = false;
  s.pendingAdvice = null;
  openSheet(`<p class="kicker">目标达成</p>
    <h3>${targetText()} 完成</h3>
    <p>已自动暂停。可以结束复盘，或继续一段自由跑。</p>
    <button class="pill primary" id="sheetEnd">结束并复盘</button>
    <button class="pill" id="sheetFree">继续自由跑</button>`);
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

/* ---------------- results / post-run ---------------- */
function resultView() {
  const ref = s.mode === 'free' && s.completedTarget ? s.completedTarget : s;
  const mode = ref.mode, goal = ref.goal;
  const raw = mode === 'calories' ? s.distance * 60 : mode === 'time' ? s.seconds / 60 : s.distance;
  const reached = mode !== 'free' && raw + 1e-7 >= goal;
  const pct = mode === 'free' ? null : reached ? 100 : Math.min(99.9, Math.floor(raw / goal * 1000) / 10);
  const value = mode === 'time' ? fmt(s.seconds) : mode === 'calories' ? String(Math.floor(raw * 10 + 1e-7) / 10) : s.distance.toFixed(2);
  const unit = mode === 'calories' ? '千卡' : mode === 'time' ? '时间' : '公里';
  const quantity = mode === 'time' ? String(Math.floor(raw * 10 + 1e-7) / 10) : value;
  const status = mode === 'free' ? '自由跑已记录' : `${reached ? '目标已达成' : '目标未达成'} · ${quantity} / ${goal} ${C.modes[mode].unit}${mode === 'calories' ? '（估算）' : ''}`;
  return { mode, goal, raw, value, unit, pct, reached, status };
}

function finish() {
  stopListening();
  closeSheet();
  s.phase = 'post';
  s.paused = true;
  s.feeling = '适中';
  s.next = C.nextGoal(s, s.feeling);
  s.dirty = false;
  s.planSaved = false;
  s.advice = false;
  s.pendingAdvice = null;
  chats = [{ who: 'ai', text: sessionGreeting() }];
  pageIndex = 0;
  render();
}

function sessionGreeting() {
  const r = resultView();
  return `本次 ${r.value} ${r.unit}。可以问我恢复、吃什么，或下次计划。`;
}

function done() {
  if (s.dirty) { toast('先保存下次计划'); goPage(2); return; }
  home();
}

function home() {
  stopListening();
  closeSheet();
  s.phase = 'setup';
  s.mode = savedPlan ? savedPlan.mode : 'distance';
  s.goal = savedPlan ? savedPlan.goal : 5;
  pageIndex = 0;
  render();
}

function savePlan() {
  if (!s.next || !C.valid(s.next.mode, s.next.goal)) { toast('目标超出范围'); return; }
  try {
    savedPlan = { ...s.next, feeling: s.feeling };
    localStorage.setItem('stride-plan', JSON.stringify(savedPlan));
  } catch {
    toast('本机保存失败');
    return;
  }
  s.dirty = false;
  s.planSaved = true;
  render();
  toast('计划已保存，下次自动带入');
}

/* ---------------- assistant ---------------- */
function drawChat() {
  const box = $('chat');
  if (!box) return;
  box.innerHTML = chats.map(m => `<div class="bubble ${m.who}">${esc(m.text)}</div>`).join('');
  box.scrollTop = box.scrollHeight;
}
function ask(q) {
  const text = String(q).trim();
  if (!text) return;
  chats.push({ who: 'user', text });
  let answer;
  if (/过敏/.test(text)) answer = '有过敏史时请核对配料、避开已知过敏原；我无法判断个体过敏风险。';
  else if (/乳|素食/.test(text)) answer = '可以选豆制品、豆类或你平时耐受的食物，并按自己的饮食限制筛选。';
  else if (/食物|吃|补充|晚饭/.test(text)) answer = '一顿含主食和蛋白质的正餐就够了，例如米饭配豆腐或鸡蛋，不必按演示热量补吃。';
  else if (/计划|下次|目标/.test(text)) answer = `下次建议 ${s.next ? targetText(s.next.mode, s.next.goal) : '稍后在计划页设置'}。可在“计划”页修改并保存。`;
  else if (/表现|成绩|消耗|达成|总结/.test(text)) answer = `${resultView().status}。数字之外，也别忘了记录自己的感受。`;
  else if (/恢复|休息|水|酸/.test(text)) answer = '先慢走缓下来，按口渴和出汗补水，给自己留一点休息。';
  else answer = '这个演示只支持恢复、食物、表现和下次计划这几个话题。';
  chats.push({ who: 'ai', text: answer });
  drawChat();
}
function stopListening() {
  if (recognition) {
    try { recognition.abort(); } catch {}
    recognition = null;
  }
  const b = $('dictateBtn');
  if (b) b.textContent = '🎙 语音提问';
}
function dictate() {
  const API = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!API) { toast('此浏览器不支持语音输入'); return; }
  if (recognition) { stopListening(); return; }
  const r = new API();
  r.lang = 'zh-CN';
  r.interimResults = false;
  r.maxAlternatives = 1;
  r.onresult = e => ask(e.results[0][0].transcript);
  r.onerror = e => toast('未识别（' + e.error + '）');
  r.onend = () => {
    recognition = null;
    const b = $('dictateBtn');
    if (b) b.textContent = '🎙 语音提问';
  };
  recognition = r;
  const b = $('dictateBtn');
  if (b) b.textContent = '正在聆听…';
  try { r.start(); } catch { recognition = null; toast('无法启动语音'); }
}

/* ---------------- misc ---------------- */
$('reset').onclick = () => {
  if (['run', 'count', 'ending'].includes(s.phase)) { toast('请先结束本次跑步'); return; }
  home();
};

/* ---------------- boot ---------------- */
function clock() {
  const d = new Date();
  $('clock').textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
clock();
setInterval(clock, 15000);
setInterval(() => { if (s.phase === 'run') stepSim(30); }, 1000);
render();
