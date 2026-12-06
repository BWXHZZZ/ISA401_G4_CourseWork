const assert=require('assert').strict,C=require('./dist/core.js');
function run(mode,goal){return {phase:'run',mode,goal,seconds:0,distance:0,pace:400,paused:false,complete:false}}
assert(C.valid('distance',42.195));assert(C.valid('distance',100));assert(!C.valid('distance',201));assert(!C.valid('calories',NaN));assert(!C.valid('time',0));
let s=run('distance',42.195);C.advance(s,999999);assert(Math.abs(s.distance-42.195)<1e-8);assert(s.complete);assert.equal(C.progress(s),100);
s=run('calories',300);C.advance(s,400);assert.equal(s.distance,1);assert.equal(C.actual(s),60);assert.equal(C.progress(s),20);s.paused=true;C.advance(s,300);assert.equal(s.seconds,400);s.paused=false;C.advance(s,9999);assert.equal(C.actual(s),300);assert(s.complete);
s=run('time',30);C.advance(s,99999);assert.equal(s.seconds,1800);assert(s.complete);
s=run('free',0);C.advance(s,36000);assert(!s.complete);assert.equal(s.distance,90);assert.equal(C.progress(s),0);
let next=C.nextGoal(s,'吃力');assert.equal(next.mode,'time');assert.equal(next.goal,420);
s=run('calories',300);C.advance(s,2000);assert.equal(C.nextGoal(s,'吃力').goal,210);assert.equal(C.nextGoal(s,'轻松').goal,315);
s=run('distance',5);s.pace=330;C.advance(s,330);assert.equal(s.distance,1);s.pace=460;C.advance(s,460);assert.equal(s.distance,2);
console.log('PASS: marathon/custom validation, calorie progress and completion, paused time, time goals, free run, feedback-to-plan units, pace-dependent distance');
