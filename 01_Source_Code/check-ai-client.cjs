const assert = require('assert');
const vm = require('vm');
const fs = require('fs');
const sent = [];
const context = { localStorage: { getItem: () => '', setItem() {}, removeItem() {} }, fetch: async (url, opts) => {
  if (url.endsWith('/health')) return {ok:true,json:async()=>({ok:true,keyConfigured:true,model:'ep-test'})};
  sent.push(JSON.parse(opts.body));
  return {ok:true,json:async()=>({ok:true,text:'Reply',model:'underlying-model'})};
}};
vm.runInNewContext(fs.readFileSync('dist/ai-client.js','utf8'), context);
(async()=>{
  await context.StrideAI.health();
  await context.StrideAI.chat([{role:'user',content:'First'}]);
  await context.StrideAI.chat([{role:'user',content:'Second'}]);
  assert.deepStrictEqual(sent.map(x=>x.model), ['ep-test','ep-test']);
  assert.strictEqual(context.StrideAI.status.verified,true);
  console.log('PASS: consecutive chats retain configured endpoint despite upstream model name');
})().catch(e=>{console.error(e);process.exitCode=1});
