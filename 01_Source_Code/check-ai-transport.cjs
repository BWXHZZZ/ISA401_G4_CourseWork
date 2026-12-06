'use strict';
const assert = require('assert');
const http = require('http');
const { requestJSON } = require('./ark-http.cjs');

(async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/timeout') return;
    if (req.url === '/error') {
      res.writeHead(404);
      return res.end(JSON.stringify({ error: { code: 'ModelNotOpen' } }));
    }
    if (req.url === '/non-json') return res.end('upstream unavailable');
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => res.end(JSON.stringify({ method: req.method, body: JSON.parse(body), auth: req.headers.authorization })));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const body = { messages: [{ role: 'user', content: '测试消息' }] };
    const reply = await requestJSON(base, { method: 'POST', headers: { authorization: 'Bearer test-only' }, body: JSON.stringify(body) });
    assert.strictEqual(reply.status, 200);
    assert.deepStrictEqual(reply.data, { method: 'POST', body, auth: 'Bearer test-only' });
    const denied = await requestJSON(base + '/error');
    assert.strictEqual(denied.status, 404);
    assert.strictEqual(denied.data.error.code, 'ModelNotOpen');
    const nonJSON = await requestJSON(base + '/non-json');
    assert.strictEqual(nonJSON.data, null);
    assert.strictEqual(nonJSON.text, 'upstream unavailable');
    await assert.rejects(requestJSON(base + '/timeout', {}, 30), { name: 'AbortError' });
    console.log('PASS: Node-compatible POST, Unicode, auth header, upstream errors, non-JSON and timeout');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
