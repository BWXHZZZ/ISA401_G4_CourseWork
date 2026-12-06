from pathlib import Path
p=Path('dist/index.html');s=p.read_text(encoding='utf-8').replace('<script src="app.js"></script>','<script src="app.js"></script><script src="watch-ui.js"></script>');p.write_text(s,encoding='utf-8')
p=Path('dist/watch-ui.js');p.write_text('''// Move the existing controls, retaining their state and event handlers.
const screen=document.querySelector('.screen');
const mainPanel=document.querySelector('.left');
const partnerPanel=document.querySelector('aside');
const preferencesPanel=$('preferences');
const livePanel=$('watchContent');
const scrollArea=document.createElement('div');scrollArea.className='watch-scroll';
const tabs=document.createElement('nav');tabs.className='watch-tabs';tabs.setAttribute('aria-label','手表页面');
screen.append(tabs,scrollArea);
scrollArea.append(livePanel,mainPanel,partnerPanel,preferencesPanel);
screen.append($('toast'));
partnerPanel.append($('reset'));
$('steps').remove();
// Stage indicators remain available to render() without adding exterior controls.
const stageHolder=document.createElement('div');stageHolder.id='steps';stageHolder.hidden=true;screen.append(stageHolder);
let watchPage='main',lastPhase=phase;
function switchWatchPage(page){watchPage=page;syncWatchUI();scrollArea.scrollTop=0}
function syncWatchUI(){
 if(lastPhase!==phase){watchPage='main';lastPhase=phase;scrollArea.scrollTop=0}
 const labels=[['main',phase===0?'准备':phase===1?'跑步':'复盘'],['partner','伙伴']];
 if(phase===0)labels.push(['preferences','提醒']);
 if(phase===1)labels.push(['details','更多']);
 tabs.innerHTML=labels.map(([key,label])=>`<button aria-pressed="${watchPage===key}" class="${watchPage===key?'active':''}" data-page="${key}">${label}</button>`).join('');
 tabs.querySelectorAll('button').forEach(b=>b.onclick=()=>switchWatchPage(b.dataset.page));
 livePanel.hidden=!(phase===1&&watchPage==='main');
 mainPanel.hidden=!(phase!==1&&watchPage==='main'||phase===1&&watchPage==='details');
 partnerPanel.hidden=watchPage!=='partner';
 preferencesPanel.hidden=!(phase===0&&watchPage==='preferences');
 $('title').textContent=['今天，跑得刚刚好。','跑步工具','每一步都算数。'][phase];
}
const originalRender=render;render=function(){originalRender();syncWatchUI()};
const originalFatigue=fatigue;fatigue=function(){originalFatigue();switchWatchPage('partner')};
const originalEditGoal=editGoal;editGoal=function(){originalEditGoal();switchWatchPage('main')};
// Existing callbacks capture fatigue through lookup; refresh them after wrapping.
render();
''',encoding='utf-8')
p=Path('dist/style.css');s=p.read_text(encoding='utf-8');s+='''
/* Single-device experience: all interaction stays within the watch. */
header{height:72px}.intro{justify-content:center;text-align:center}.intro h1{font-size:27px}.intro p{margin-bottom:0}.date,footer{display:none}main{padding:22px 16px}.workspace{display:block;border:0;background:transparent;min-height:0;overflow:visible}.device-area{background:transparent;min-height:780px;padding:30px 0 45px}.device-area:before{width:650px;height:650px;background:radial-gradient(circle,#e4ead6,transparent 70%);z-index:0}.device-label{display:none}.strap{height:70px;width:158px}.watch{width:360px;height:565px;border-radius:65px;padding:10px}.screen{border-radius:55px;padding:20px 17px 12px;display:flex;flex-direction:column;position:relative;text-align:left}.watch-top{padding:0 12px;flex-shrink:0;margin-bottom:12px}.watch-tabs{margin:0 0 10px;gap:5px;flex-shrink:0}.watch-tabs button{margin:0;padding:10px 4px;border-radius:12px;background:#24362a;color:#9eb58f;font-size:12px;letter-spacing:0;text-align:center}.watch-tabs button.active{background:#d3ed91;color:#243f34}.watch-scroll{overflow-y:auto;overflow-x:hidden;flex:1;scrollbar-width:thin;scrollbar-color:#5a7547 transparent;padding:0 5px 14px;min-height:0}.watch .left,.watch aside{padding:4px 0;background:transparent;border:0;display:block}.watch h2{font-size:20px;color:#e4f1d6;margin:12px 0}.watch .eyebrow{font-size:8px;color:#9cb383;letter-spacing:1px}.watch .left>p{font-size:11px;margin-bottom:15px;color:#adbf9f}.watch p,.watch .note{color:#adbf9f;font-size:11px;line-height:1.8}.watch .weather{background:#24372b;padding:14px;margin-bottom:16px}.watch .weather strong{font-size:23px;color:#def0c1}.watch .weather small,.watch .metric small{color:#a8bc98}.watch .label{color:#b6c9a3;font-size:11px;margin:16px 0 8px}.watch select,.watch input[type=number]{background:#253b2c!important;color:#e4f1d6!important;border:1px solid #4b6340!important;padding:9px;border-radius:9px;max-width:100%}.watch .goal strong{font-size:24px;color:#d7f695}.watch .goal{gap:10px}.watch .row{gap:6px}.watch .row button{border-radius:12px;font-size:11px;padding:11px 6px}.watch .wide{border-radius:12px;padding:12px;margin-top:12px}.watch .textbtn{background:transparent;color:#c9e69c;border-radius:0;text-align:left;font-size:10px}.watch .metricgrid{gap:8px}.watch .metric{background:#23372a;border-color:#354c2e;padding:12px}.watch .metric b{color:#e2f3cd;font-size:22px}.watch .recovery{background:#24382a;padding:14px}.watch .recovery h3{color:#d3ebad}.watch .recovery a{color:#cae998}.watch .recovery small{font-size:9px;color:#9fb48d}.watch .selected{background:#d4eb96!important}.watch .coach-heading b{font-size:13px}.watch .coach-heading small{color:#9eb58b}.watch .spark{background:#354b2c;color:#d8ec9c}.watch #coach{min-height:0;border-color:#34492b;margin-top:15px;padding-bottom:15px}.watch #coach p,.watch #coach details{color:#bfd3aa;font-size:12px}.watch .settings{padding:8px 0}.watch .settings h3{font-size:17px;margin:8px 0 24px;color:#e4f1d6}.watch .settings label{font-size:12px;margin:22px 0;color:#d1dfc2}.watch .settings label span{color:#91a780}.watch .settings input{accent-color:#bedc7b}.watch .settings .selectlabel{display:block}.watch .settings select{display:block;width:100%;margin-top:12px}.watch .privacy{color:#b3c49f}.watch .privacy span{color:#8ea77d}.watch #reset{margin-top:20px;background:#283d2d;color:#c8d8b5;font-size:11px}.watch #toast{position:absolute;bottom:16px;left:14px;right:14px;transform:none;background:#d2ed98;color:#213a27;padding:12px;font-size:11px;border-radius:14px;max-height:110px;overflow:auto;box-shadow:0 4px 20px #0005}.watch #watchContent{text-align:center;padding-top:5px}.watchhero{font-size:42px;margin:14px 0}.watchstats{gap:10px}.watchstats span{padding:10px}.watchstats b{font-size:20px}.watchprogress{margin-top:17px}.watch .watchactions{margin-top:14px}.watch .watchactions button{padding:12px;font-size:12px}.watch .watchfinish{padding:12px;font-size:11px}.watch #watchGoal{font-size:30px}.device-caption{bottom:15px}button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #b7d66d;outline-offset:2px}@media(max-width:650px){.workspace{display:block}.device-area{grid-row:auto;min-height:760px}.watch{width:min(360px,calc(100vw - 32px))}.intro h1{font-size:24px}.brand span{display:none}.demo{display:block;font-size:8px}.watch .row button{min-width:0}.watch aside{display:block}.device-area:before{width:95vw;height:600px}}
''';p.write_text(s,encoding='utf-8')
