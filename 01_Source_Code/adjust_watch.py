from pathlib import Path
p=Path('dist/app.js');s=p.read_text(encoding='utf-8');s=s.replace("let coachText='';","let editingGoal=false;\nlet coachText='';")
s=s.replace('function watch(){\n','''function editGoal(){
 editingGoal=true;watch();
}
function watch(){
 if(phase===1&&editingGoal){
 $('watchContent').innerHTML=`<small>户外跑步 · 调整目标</small><h4>按自己的节奏来</h4><label for="watchGoal" class="watch-goal-label">新的${mode==='distance'?'距离':'时间'}目标 / ${unit()}</label><input id="watchGoal" type="number" min="0.5" max="100" step="0.5" value="${goal}"><p id="watchGoalError" role="status" class="watch-goal-note">当前目标 ${goal} ${unit()}<br>确认前保持原目标</p><div class="watchactions"><button id="confirmGoal">确认调整</button><button id="cancelGoal">取消</button></div>`;
 $('confirmGoal').onclick=()=>{const value=Number($('watchGoal').value);if(!Number.isFinite(value)||value<.5||value>100){$('watchGoalError').textContent='请输入 0.5 到 100 之间的目标';return}goal=value;adjusted=true;editingGoal=false;if(progress()>=100)paused=true;render();notify(`目标已调整为 ${goal} ${unit()}${progress()>=100?'，已达成目标，计时暂停':''}`)};
 $('cancelGoal').onclick=()=>{editingGoal=false;watch()};return;
 }
''');s=s.replace('<button id="wtired">有点累</button>','<button id="wadjust">调整目标</button>');s=s.replace("$('wtired').onclick=fatigue;","$('wadjust').onclick=editGoal;");s=s.replace("phase=0;seconds=0;distance=0;", "phase=0;editingGoal=false;seconds=0;distance=0;")
# Keep editor stable while simulated metrics update, preventing input loss.
s=s.replace("function update(){if(phase!==1)return;", "function update(){if(phase!==1)return;")
s=s.replace("· 已完成 ${progress().toFixed(0)}%`;watch()}", "· 已完成 ${progress().toFixed(0)}%`;if(!editingGoal)watch()}")
s=s.replace('function finish(){phase=2;', 'function finish(){editingGoal=false;phase=2;')
s=s.replace("if(progress()>=100){paused=true;render();", "if(progress()>=100){paused=true;if(editingGoal){notify('当前目标已完成，计时暂停');return}render();")
p.write_text(s,encoding='utf-8')
p=Path('dist/style.css');s=p.read_text(encoding='utf-8');s+='\n.watch-goal-label{display:block;font-size:11px;color:#bbceb0;margin:20px 0 12px}#watchGoal{width:100%;background:#253c2e;border:1px solid #647f52;border-radius:12px;padding:12px;color:#d7f695;font-size:27px;text-align:center}.watch-goal-note{color:#bbceb0;font-size:10px;min-height:40px;line-height:1.7}\n';p.write_text(s,encoding='utf-8')
