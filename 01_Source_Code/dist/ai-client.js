/* STRIDE AI client — talks to the local proxy (server.cjs) which forwards to
   Volcengine Ark. The API key never reaches the browser.
   When the proxy or the model is unavailable the watch falls back to local rules. */
(function (root) {
  'use strict';
  const MODEL_KEY = 'stride-ai-model';
  const readModel = () => { try { return localStorage.getItem(MODEL_KEY) || ''; } catch { return ''; } };

  const AI = {
    base: '/api/ai',
    status: { checking: true, online: false, verified: false, keyConfigured: false, model: readModel(), error: '', detail: '' },

    /* Ask the proxy whether it is alive. Cheap: no upstream request. */
    async health() {
      AI.status.checking = true;
      try {
        const res = await fetch(AI.base + '/health', { headers: { accept: 'application/json' } });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || !data.ok) {
          AI.status = { checking: false, online: false, verified: false, keyConfigured: false, model: '', error: 'proxy', detail: '本地代理未响应' };
          return AI.status;
        }
        AI.status = {
          checking: false,
          online: true,
          verified: false,
          keyConfigured: !!data.keyConfigured,
          model: data.model || readModel(),
          error: data.keyConfigured ? '' : 'nokey',
          detail: data.keyConfigured ? '代理已连接' : '服务端缺少 API Key'
        };
      } catch (e) {
        AI.status = { checking: false, online: false, verified: false, keyConfigured: false, model: '', error: 'offline', detail: '未检测到本地代理（node server.cjs）' };
      }
      return AI.status;
    },

    /* Model catalogue (used by the console dropdown). */
    async models() {
      try {
        const res = await fetch(AI.base + '/models', { headers: { accept: 'application/json' } });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || !data.ok) return { ok: false, error: (data && data.error) || { code: 'HTTP_' + res.status, message: '模型列表获取失败' } };
        return data;
      } catch (e) {
        return { ok: false, error: { code: 'OFFLINE', message: '未检测到本地代理' } };
      }
    },

    setModel(model) {
      AI.status.model = model || '';
      try { if (model) localStorage.setItem(MODEL_KEY, model); else localStorage.removeItem(MODEL_KEY); } catch {}
    },

    /* Chat completion. Returns {ok:true,text,...} or {ok:false,error:{code,message}}. */
    async chat(messages, opts) {
      const body = {
        messages,
        model: AI.status.model || undefined,
        temperature: (opts && opts.temperature) || 0.6,
        max_tokens: (opts && opts.maxTokens) || 220
      };
      try {
        const res = await fetch(AI.base + '/chat', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(body)
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || !data.ok) {
          const error = (data && data.error) || { code: 'HTTP_' + res.status, message: 'AI 请求失败' };
          AI.status.error = error.code || 'error';
          AI.status.detail = error.message || '';
          return { ok: false, error };
        }
        AI.status.online = true;
        AI.status.verified = true;
        AI.status.error = '';
        AI.status.detail = '';
        // Keep the configured endpoint ID: response.model can be a different model name.
        return data;
      } catch (e) {
        AI.status.error = 'offline';
        AI.status.detail = 'AI 请求无法到达本地代理';
        return { ok: false, error: { code: 'OFFLINE', message: AI.status.detail } };
      }
    }
  };

  root.StrideAI = AI;
})(typeof window !== 'undefined' ? window : globalThis);
