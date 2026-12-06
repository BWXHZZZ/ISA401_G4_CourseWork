#!/usr/bin/env node
/* STRIDE demo server — static files + a tiny Ark (Volcengine) proxy.
 *
 *   node server.cjs            → http://127.0.0.1:8765
 *   PORT=9000 node server.cjs
 *
 * The browser cannot call https://ark.cn-beijing.volces.com directly (CORS),
 * so /api/ai/* is proxied here and the API key stays on the server.
 * Override any of these with environment variables:
 *   ARK_API_KEY, ARK_MODEL, ARK_BASE_URL, PORT, HOST
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { requestJSON } = require('./ark-http.cjs');

const ROOT = path.join(__dirname, 'dist');
const PORT = Number(process.env.PORT || 8765);
const HOST = process.env.HOST || '127.0.0.1';
const configPath = path.join(__dirname, 'ark-config.local.json');
const localConfig = fs.existsSync(configPath) ? JSON.parse(fs.readFileSync(configPath, 'utf8')) : {};
const ARK_KEY = process.env.ARK_API_KEY || localConfig.apiKey || '';
const ARK_BASE = (process.env.ARK_BASE_URL || 'https://ark.cn-beijing.volces.com/api/v3').replace(/\/$/, '');
const ARK_MODEL = process.env.ARK_MODEL || localConfig.model || 'doubao-seed-2-1-lite-260915';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8'
};

function sendJSON(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body)
  });
  res.end(body);
}
function readBody(req, limit = 96 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new Error('payload too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
async function ark(pathname, options) {
    return requestJSON(ARK_BASE + pathname, {
      ...options,
      headers: {
        authorization: `Bearer ${ARK_KEY}`,
        'content-type': 'application/json',
        accept: 'application/json',
        ...(options && options.headers)
      }
    });
}
function arkError(status, data, fallback) {
  const err = data && data.error ? data.error : {};
  return {
    code: err.code || ('HTTP_' + status),
    message: err.message || fallback || 'Ark request failed',
    status
  };
}

async function handleAI(req, res, url) {
  if (url.pathname === '/api/ai/health' && req.method === 'GET') {
    return sendJSON(res, 200, {
      ok: true,
      keyConfigured: !!ARK_KEY,
      model: ARK_MODEL,
      base: ARK_BASE
    });
  }

  if (url.pathname === '/api/ai/models' && req.method === 'GET') {
    try {
      const r = await ark('/models', { method: 'GET' });
      if (r.status !== 200 || !r.data) return sendJSON(res, 200, { ok: false, error: arkError(r.status, r.data, '模型列表获取失败') });
      const models = (r.data.data || [])
        .filter(m => m.modalities && (m.modalities.output_modalities || []).includes('text')
          && !['ImageGeneration', 'VideoGeneration', '3DGeneration', 'Embedding'].includes(m.domain))
        .map(m => ({ id: m.id, domain: m.domain || '' }));
      return sendJSON(res, 200, { ok: true, models, total: models.length, defaultModel: ARK_MODEL });
    } catch (e) {
      return sendJSON(res, 200, { ok: false, error: { code: 'NETWORK', message: String(e.message || e) } });
    }
  }

  if (url.pathname === '/api/ai/chat' && req.method === 'POST') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch { return sendJSON(res, 400, { ok: false, error: { code: 'BAD_REQUEST', message: '请求体不是合法 JSON' } }); }
    const messages = Array.isArray(body.messages) ? body.messages : null;
    if (!messages || !messages.length) {
      return sendJSON(res, 400, { ok: false, error: { code: 'BAD_REQUEST', message: 'messages 不能为空' } });
    }
    const clean = messages.slice(-12).map(m => ({
      role: ['system', 'user', 'assistant'].includes(m.role) ? m.role : 'user',
      content: String(m.content || '').slice(0, 4000)
    }));
    try {
      const r = await ark('/chat/completions', {
        method: 'POST',
        body: JSON.stringify({
          model: body.model || ARK_MODEL,
          messages: clean,
          temperature: typeof body.temperature === 'number' ? body.temperature : 0.6,
          max_tokens: Math.min(600, Math.max(32, Number(body.max_tokens) || 220))
        })
      });
      if (r.status !== 200 || !r.data) {
        return sendJSON(res, 200, { ok: false, error: arkError(r.status, r.data, 'Ark 返回异常') });
      }
      const choice = (r.data.choices || [])[0] || {};
      const text = choice.message && typeof choice.message.content === 'string' ? choice.message.content.replace(/^[\s\S]*<\/think[^>]*>/i, '').replace(/<think\b[\s\S]*$/i, '').trim() : '';
      if (!text) return sendJSON(res, 200, { ok: false, error: { code: 'EMPTY', message: '模型返回了空内容' } });
      return sendJSON(res, 200, { ok: true, text, model: r.data.model || body.model || ARK_MODEL, usage: r.data.usage || null });
    } catch (e) {
      const message = e && e.name === 'AbortError' ? 'Ark 请求超时（40s）' : String((e && e.message) || e);
      return sendJSON(res, 200, { ok: false, error: { code: 'NETWORK', message } });
    }
  }

  return sendJSON(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: '未知接口' } });
}

function serveStatic(req, res, url) {
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { pathname = '/'; }
  if (pathname === '/') pathname = '/index.html';
  const target = path.join(ROOT, path.normalize(pathname).replace(/^([/\\])+/, ''));
  const resolved = path.resolve(target);
  if (!resolved.startsWith(path.resolve(ROOT) + path.sep)) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('Forbidden');
  }
  fs.stat(resolved, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end('Not found: ' + pathname);
    }
    const type = MIME[path.extname(resolved).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache' });
    fs.createReadStream(resolved).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || HOST}`);
  if (url.pathname.startsWith('/api/ai/')) {
    try { return await handleAI(req, res, url); }
    catch (e) {
      return sendJSON(res, 500, { ok: false, error: { code: 'SERVER', message: String(e.message || e) } });
    }
  }
  if (url.pathname === '/api/ai') return sendJSON(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: '未知接口' } });
  return serveStatic(req, res, url);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} 已被占用。换一个端口：PORT=8766 node server.cjs`);
    process.exit(1);
  }
  throw err;
});

server.listen(PORT, HOST, () => {
  console.log(`STRIDE demo  →  http://${HOST}:${PORT}`);
  console.log(`Ark proxy    →  ${ARK_BASE}  ·  model: ${ARK_MODEL}`);
  console.log(`Ark API key  →  ${ARK_KEY ? ARK_KEY.slice(0, 8) + '…' + ARK_KEY.slice(-4) : '缺失（AI 会降级为本地规则）'}`);
  console.log('提示：浏览器直连 Ark 会被 CORS 拦截，请通过此服务访问；账号仍需在方舟控制台开通模型。');
});
