// Move the existing controls, retaining their state and event handlers.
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
document.querySelector('header').append($('reset'));
$('steps').remove();
// Stage indicators remain available to render() without adding exterior controls.
const stageHolder=document.createElement('div');stageHolder.id='steps';stageHolder.hidden=true;screen.append(stageHolder);
const recoveryPanel=document.createElement('section');recoveryPanel.className='watch-subpage';
const planPanel=document.createElement('section');planPanel.className='watch-subpage';
scrollArea.append(recoveryPanel,planPanel);
const fatigueButton=document.createElement('button');fatigueButton.textContent='有点累，帮我调整';fatigueButton.className='wide';fatigueButton.onclick=()=>fatigue();partnerPanel.prepend(fatigueButton);
let watchPage='main',lastPhase=phase;
function arrangeStage(){
 recoveryPanel.replaceChildren();planPanel.replaceChildren();
 if(phase===0){const choices=$('recommend').parentElement;partnerPanel.insertBefore(choices,$('coach'));}
 if(phase===2){
 const recovery=$('content').querySelector('.recovery');if(recovery)recoveryPanel.append(recovery);
 const label=$('content').querySelector('label');if(label){let node=label;while(node){const nextNode=node.nextSibling;planPanel.append(node);node=nextNode}}
 const heading=document.createElement('h3');heading.textContent='感受与下一次计划';planPanel.prepend(heading);
 }
}
function switchWatchPage(page){watchPage=page;syncWatchUI();scrollArea.scrollTop=0}
function syncWatchUI(){
 if(lastPhase!==phase){watchPage='main';lastPhase=phase;scrollArea.scrollTop=0}
 const labels=[['main',phase===0?'准备':phase===1?'跑步':'复盘'],['partner','伙伴']];
 if(phase===0)labels.push(['preferences','提醒']);
 if(phase===2)labels.splice(1,0,['recovery','恢复'],['plan','计划']);
 tabs.innerHTML=labels.map(([key,label])=>`<button aria-pressed="${watchPage===key}" class="${watchPage===key?'active':''}" data-page="${key}">${label}</button>`).join('');
 tabs.querySelectorAll('button').forEach(b=>b.onclick=()=>switchWatchPage(b.dataset.page));
 livePanel.hidden=!(phase===1&&watchPage==='main');
 mainPanel.hidden=!(phase!==1&&watchPage==='main');
 recoveryPanel.hidden=!(phase===2&&watchPage==='recovery');
 planPanel.hidden=!(phase===2&&watchPage==='plan');
 fatigueButton.hidden=phase!==1;
 screen.dataset.phase=phase;
 partnerPanel.hidden=watchPage!=='partner';
 preferencesPanel.hidden=!(phase===0&&watchPage==='preferences');
 $('title').textContent=['今天，跑得刚刚好。','跑步工具','每一步都算数。'][phase];
}
const originalRender=render;render=function(){partnerPanel.querySelectorAll('.row:has(#recommend)').forEach(row=>row.remove());originalRender();arrangeStage();syncWatchUI()};
const originalFatigue=fatigue;fatigue=function(){originalFatigue();switchWatchPage('partner')};
const originalEditGoal=editGoal;editGoal=function(){originalEditGoal();switchWatchPage('main')};
// Existing callbacks capture fatigue through lookup; refresh them after wrapping.
render();

