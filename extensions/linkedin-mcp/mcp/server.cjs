// MCP stdio: stdout is reserved for newline-delimited JSON-RPC.
const readline = require('node:readline');
const { BASE, getToken, tools, validate, prepareArgs } = require('./common.cjs');

async function handle(message, call) {
  if (message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return { jsonrpc: '2.0', id: message.id ?? null, error: { code: -32600, message: 'Invalid Request' } };
  }
  if (message.id === undefined) return null;
  let result;
  switch (message.method) {
    case 'initialize':
      result = { protocolVersion: ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'].includes(message.params?.protocolVersion)
        ? message.params.protocolVersion : '2025-11-25', capabilities: { tools: {} },
      serverInfo: { name: 'auto-job-apply-linkedin', version: '0.8.2' } };
      break;
    case 'ping': result = {}; break;
    case 'tools/list': result = { tools }; break;
    case 'tools/call':
      try {
        const { name, arguments: args = {} } = message.params || {};
        validate(name, args);
        const value = await call(name, prepareArgs(name, args));
        result = { content: [{ type: 'text', text: JSON.stringify(value) }], isError: value?.ok !== true };
      } catch (error) {
        result = { content: [{ type: 'text', text: error.message }], isError: true };
      }
      break;
    default: return { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } };
  }
  return { jsonrpc: '2.0', id: message.id, result };
}
if (require.main === module) {
  const token = getToken();
  if (process.argv.includes('--pair')) {
    console.log(token); // Explicit local pairing only; never in normal MCP logs.
  } else {
    const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
    const call = async (name, args) => {
      try {
        const response = await fetch(`${BASE}/call`, { method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, args }), signal: AbortSignal.timeout(65000) });
        return await response.json();
      } catch {
        return { ok: false, code: 'BRIDGE_UNAVAILABLE_OR_RESULT_UNKNOWN',
          detail: 'Start the visible bridge terminal. If a write was requested, inspect its destination before retrying.' };
      }
    };
    input.on('line', async (line) => {
      let response;
      try { response = await handle(JSON.parse(line), call); }
      catch { response = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }; }
      if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
    });
  }
}
module.exports = { handle };
