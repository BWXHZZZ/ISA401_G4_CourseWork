const vm=require('vm'),fs=require('fs'),assert=require('assert').strict;
const elements=new Map();const el=id=>{if(!elements.has(id))elements.set(id,{value:'',checked:false,style:{},classList:{add(){},remove(){}},textContent:'',innerHTML:''});return elements.get(id)};
const saved={};const context={document:{getElementById:el,querySelector:el,querySelectorAll:()=>[]},localStorage:{getItem:()=>null,setItem:(k,v)=>saved[k]=v},window:{},navigator:{},setInterval(){},setTimeout(){},clearTimeout(){},confirm:()=>true,console};vm.createContext(context);vm.runInContext(fs.readFileSync('dist/app.js','utf8'),context);
vm.runInContext("start(); tick(300);",context);assert.equal(vm.runInContext('distance',context),.75);vm.runInContext("fatigue(); $('accept').onclick();",context);assert.equal(vm.runInContext('goal',context),3.8);vm.runInContext('paused=true;tick(300)',context);assert.equal(vm.runInContext('seconds',context),300);vm.runInContext('finish()',context);el('next').value='3';el('save').onclick();assert.equal(JSON.parse(saved['stride-plan']).goal,3);vm.runInContext("phase=0;mode='time';goal=5;seconds=0;distance=0;start();tick(300)",context);assert.equal(vm.runInContext('paused',context),true);console.log('PASS: run progression, fatigue approval, pause, saving, time target completion');
assert.equal(el('preferences').hidden,true);
assert.match(el('watchContent').innerHTML,/距离 km/);
assert.match(el('watchContent').innerHTML,/心率 bpm/);
vm.runInContext('finish()',context);
assert.match(el('content').innerHTML,/消耗热量/);
assert.match(el('content').innerHTML,/跑后补给与恢复/);
assert.equal(vm.runInContext('calories()',context),45);
let spoken='';context.window.speechSynthesis={cancel(){},speak(u){spoken=u.text}};context.SpeechSynthesisUtterance=function(t){this.text=t};el('speakCoach').onclick();assert.ok(spoken.includes('下一次'));
vm.runInContext('phase=0;render()',context);assert.equal(el('preferences').hidden,false);
console.log('PASS: pre-run preferences, watch metrics, calorie estimate, recovery panel, speech dispatch');
vm.runInContext("mode='distance';goal=5;seconds=0;distance=0;start();editGoal()",context);el('watchGoal').value='4';vm.runInContext('tick(30)',context);assert.equal(el('watchGoal').value,'4');el('confirmGoal').onclick();assert.equal(vm.runInContext('goal',context),4);assert.equal(vm.runInContext('paused',context),false);vm.runInContext('paused=true;editGoal()',context);el('watchGoal').value='3';el('confirmGoal').onclick();assert.equal(vm.runInContext('paused',context),true);vm.runInContext('editGoal()',context);el('watchGoal').value='0';el('confirmGoal').onclick();assert.equal(vm.runInContext('goal',context),3);el('cancelGoal').onclick();assert.equal(vm.runInContext('editingGoal',context),false);console.log('PASS: watch goal editing, stable input during ticks, paused state, validation, cancellation');

