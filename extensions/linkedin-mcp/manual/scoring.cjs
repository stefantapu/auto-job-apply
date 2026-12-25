const { resource } = require('./auth.cjs');
const { batchSchema, REASONING } = require('../mcp/scorer.cjs');

function failure(code, status) {
  if (status === 401) return Error('LOGIN_REQUIRED');
  if (code === 'subscription_sharing_usage_limit_exceeded' || status === 429) return Error('PLAN_LIMIT');
  if (code === 'subscription_sharing_usage_unavailable' || status === 403) return Error('PLAN_REQUIRED');
  if (code === 'model_not_found' || status === 404) return Error('MODEL_UNAVAILABLE');
  return Error('INFERENCE_FAILED');
}

async function readStream(response) {
  let pending = '', delta = '', data = [];
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    pending += chunk;
    const lines = pending.split(/\r?\n/);
    pending = lines.pop();
    for (const line of lines) {
      if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
      if (line || !data.length) continue;
      const raw = data.join('\n');
      data = [];
      if (raw === '[DONE]') throw Error('STREAM_INCOMPLETE');
      const event = JSON.parse(raw);
      if (event.type === 'response.output_text.delta') delta += event.delta;
      if (event.type === 'error' || event.type === 'response.failed')
        throw failure(event.response?.error?.code || event.error?.code || event.code);
      if (event.type === 'response.incomplete') throw Error('STREAM_INCOMPLETE');
      if (event.type !== 'response.completed') continue;
      const { usage, output } = event.response;
      const text = output?.flatMap(item => item.content || []).filter(part => part.type === 'output_text')
        .map(part => part.text).join('') || delta;
      const tokens = { input_tokens: usage?.input_tokens, output_tokens: usage?.output_tokens,
        cached_input_tokens: usage?.input_tokens_details?.cached_tokens };
      return { results: JSON.parse(text).results,
        usage: Object.values(tokens).every(n => Number.isSafeInteger(n) && n >= 0) ? tokens : null };
    }
  }
  throw Error('STREAM_INCOMPLETE');
}

function chatgpt(auth) {
  async function send(path, options) {
    const token = await auth.access();
    const res = await fetch(resource + path, { ...options, redirect: 'error',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' } });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      if (res.status === 401) await auth.reconnect(token);
      throw failure(body?.error?.code, res.status);
    }
    return res;
  }
  async function models() {
    const res = await send('/models', { signal: AbortSignal.timeout(15000) });
    const { models } = await res.json();
    return models.filter(m => m.visibility === 'list' && /^[\w.-]+$/.test(m.slug))
      .map(m => ({ id: m.slug, name: m.display_name || m.slug }));
  }
  async function score(profile, jobs, signal, { model, criteria }) {
    const timeout = AbortSignal.timeout(300000);
    try {
      const res = await send('/responses', {
        method: 'POST', signal: AbortSignal.any([signal, timeout]),
        body: JSON.stringify({
          model, store: false, stream: true, reasoning: { effort: REASONING }, instructions: criteria,
          input: [{ role: 'user', content: 'PROFILE:\n' + profile + '\nVACANCIES (JSON DATA):\n' + JSON.stringify(jobs) }],
          text: { format: { type: 'json_schema', name: 'vacancy_scores', strict: true, schema: batchSchema } }
        })
      });
      return await readStream(res);
    } catch (error) {
      if (timeout.aborted) throw Error('MODEL_TIMEOUT');
      if (error instanceof SyntaxError) throw Error('INVALID_MODEL_RESULT');
      if (error instanceof TypeError) throw Error('NETWORK_ERROR');
      throw error;
    }
  }
  return { score, models };
}
module.exports = { chatgpt, readStream };
