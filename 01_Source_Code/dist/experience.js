// Classroom controls remain outside the watch: they are not runner-facing UI.
const lab=document.createElement('section');
lab.className='lab';lab.innerHTML=`<div class="lab-head"><small>ISA401 · INTERACTION LAB</small><h2>看见 AI 如何做决定</h2><p>规则模拟 · 每秒推进 30 秒 · 无真实传感器</p></div><h3>跑中情境</h3><div class="lab-actions"><button data-scene="stable">状态稳定</button><button data-scene="high">持续偏高</button><button data-scene="missing">数据缺失</button><button id="labTired">我有点累</button><button id="labAdvance">快进 5 分钟</button></div><label><input type="checkbox" id="quiet"> 暂停主动建议（本次演示）</label><h3>决策与选择</h3><ol id="eventLog" aria-live="polite"></ol><p>提示仅演示交互逻辑，不用于判断真实健康状况。</p>`;
document.querySelector('.workspace').append(lab);
const flow=document.createElement('dialog');flow.className='flow-dialog';document.body.append(flow);
const eventLog=$('eventLog');
function logEvent(message){const li=document.createElement('li');li.textContent=`${time()} · ${message}`;eventLog.prepend(li);while(eventLog.children.length>12)eventLog.lastChild.remove()}
function closeFlow(){if(typeof flow!=='undefined'&&flow.open)flow.close()}
function showFlow(html){flow.innerHTML=html;if(!flow.open)flow.showModal()}
function prepareRun(){showFlow(`<small>准备出发 · 全部为模拟状态</small><h2>轻松跑 ${goal} ${unit()}</h2><p>✓ 电量 86%　✓ GPS 模拟就绪<br>按自己的节奏，可以走跑结合。</p><button id="countStart" class="primary">准备好了</button><button id="cancelStart">再调整一下</button>`);$('cancelStart').onclick=closeFlow;$('countStart').onclick=()=>{let n=3;showFlow('<h2 id="count">3</h2><p>即将开始 · 按 Esc 可取消</p>');countdownTimer=setInterval(()=>{n--;if(n===0){clearInterval(countdownTimer);closeFlow();start();logEvent('用户确认开始，按当前目标记录。')}else $('count').textContent=n},1000)}}
flow.addEventListener('cancel',()=>clearInterval(countdownTimer));
function requestFinish(){const wasPaused=paused;paused=true;showFlow(`<h2>结束这次跑步？</h2><p>已完成 ${distance.toFixed(2)} 公里 · ${time()}<br>结束后进入复盘，不必达到目标才能结束。</p><button id="confirmEnd" class="primary">结束并复盘</button><button id="keepRunning">返回跑步</button>`);const restore=()=>{paused=wasPaused;watch()};flow.oncancel=restore;$('keepRunning').onclick=()=>{restore();closeFlow()};$('confirmEnd').onclick=()=>{flow.oncancel=null;closeFlow();logEvent('用户确认结束，保留实际完成量。');finish()}}
function scenario(scene){if(phase!==1){toast('开始跑步后可触发情境');return}sensorState=scene;watch();if(scene==='missing'){coach('暂时无法读取心率，当前不判断运动强度。','模拟传感器数据缺失；保留计时与距离，等待数据恢复。');logEvent('数据缺失 → 停止强度判断，不生成调整建议。');return}if(scene==='stable'){logEvent('状态稳定 → 保持安静，不打断跑步。');return}if(paused){logEvent('跑步已暂停 → 保留情境，不打断休息。');return}if($('quiet').checked||$('timing').value==='manual'||seconds<cooldownUntil){logEvent('持续偏高 → 因静默设置或冷却期，暂不重复询问。');return}logEvent('模拟持续偏高 → 提议缩短目标，等待用户确认。');fatigue();coach('模拟心率持续偏高。是否缩短剩余目标？','本场景由演示按钮触发，不依据单次心率读数诊断；你可以拒绝，原目标不会自动改变。');addDecisionButtons();switchWatchPage('partner')}
function addDecisionButtons(){document.querySelectorAll("#sceneAccept, #sceneReject").forEach(b=>b.parentElement.remove());const row=document.createElement('div');row.className='row';row.innerHTML='<button id="sceneAccept">缩短目标</button><button id="sceneReject">保持目标</button>';$('coach').append(row);$('sceneAccept').onclick=()=>{goal=Math.round(Math.max(mode==='distance'?distance+.5:seconds/60+2,goal*.75)*10)/10;adjusted=true;pending=false;logEvent(`用户接受 → 目标变为 ${goal} ${unit()}。`);render();switchWatchPage('main');toast('已更新目标，可随时继续调整')};$('sceneReject').onclick=()=>{pending=false;cooldownUntil=seconds+600;coach('收到，保留目标。接下来 10 分钟不重复这类建议。','这是本次建议的冷却期。你仍可主动反馈疲劳或暂停。');logEvent('用户拒绝 → 保留目标，重复建议冷却 10 分钟。')}}
lab.querySelectorAll('[data-scene]').forEach(b=>b.onclick=()=>scenario(b.dataset.scene));
$('labTired').onclick=()=>{if(phase!==1){toast('请先开始跑步');return}fatigue();logEvent('用户主动反馈疲劳 → 即使处于冷却期，也立即响应。');addDecisionButtons()};
$('labAdvance').onclick=()=>{if(phase!==1||paused){toast('请在跑步进行中快进');return}tick(300);logEvent('模拟时间推进 5 分钟。')};
$('quiet').onchange=()=>logEvent($('quiet').checked?'用户开启静默 → 仅主动查看建议。':'用户恢复主动建议。');
const baseFatigue=fatigue;fatigue=function(){baseFatigue();addDecisionButtons();$('accept')?.parentElement.remove()};
const baseEdit=editGoal;editGoal=function(){baseEdit();const row=document.createElement('div');row.className='quick-goals';[.75,.9,1].forEach(f=>{const b=document.createElement('button');b.textContent=f===1?'保持目标':f===.75?'缩短 25%':'缩短 10%';b.onclick=()=>{$('watchGoal').value=Math.round(goal*f*10)/10};row.append(b)});$('watchGoal').before(row)};
// Keep notifications in their own reserved area, never over controls.
$('toast').style.display='block';$('toast').textContent='准备好后，跟随自己的节奏。';
toast=function(t){$('toast').textContent=t;$('toast').style.display='block';clearTimeout(window.toastTimer);window.toastTimer=setTimeout(()=>{$('toast').textContent='';},4000)};
logEvent('等待开始。可以在跑中触发情境，观察系统介入或沉默。');

