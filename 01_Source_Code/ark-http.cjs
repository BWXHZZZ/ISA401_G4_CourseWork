'use strict';

const http = require('http');
const https = require('https');

// Use core transports so the demo also runs on Node 14 without fetch/polyfills.
function requestJSON(url, options = {}, timeoutMs = 40000) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const transport = target.protocol === 'https:' ? https : http;
    if (!['http:', 'https:'].includes(target.protocol)) {
      reject(new Error('Unsupported upstream protocol'));
      return;
    }
    const req = transport.request(target, {
      method: options.method || 'GET',
      headers: options.headers || {}
    });
    const timer = setTimeout(() => {
      const error = new Error('Upstream request timed out');
      error.name = 'AbortError';
      req.destroy(error);
    }, timeoutMs);
    const fail = error => { clearTimeout(timer); reject(error); };
    req.on('error', fail);
    req.on('response', res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('error', fail);
      res.on('aborted', () => fail(new Error('Upstream response interrupted')));
      res.on('end', () => {
        clearTimeout(timer);
        const text = Buffer.concat(chunks).toString('utf8');
        let data = null;
        try { data = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode, data, text });
      });
    });
    req.end(options.body);
  });
}

module.exports = { requestJSON };
