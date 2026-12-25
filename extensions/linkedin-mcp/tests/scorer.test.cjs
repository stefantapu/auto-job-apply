const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const eligibility = ['remoteLocation', 'workArrangement', 'workAuthorization', 'citizenshipClearance', 'language']
  .map(category => ({ category, status: 'not_stated', requirement: 'No explicit requirement', comparison: 'Не указано' }));

async function fixture(t, { exitCode = 0, answer, waitForStop = false } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ljtc-scorer-test-'));
  t.after(async () => {
    assert.ok(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep));
    await fs.rm(directory, { recursive: true, force: true });
  });
  let argumentsSeen, prompt, killed = false, started;
  const ready = new Promise(resolve => { started = resolve; });
  const ctx = vm.createContext({ module: { exports: {} }, __dirname: directory,
    process: { env: { LJTC_CODEX_EXE: 'mock-codex' } }, setTimeout, clearTimeout,
    require(name) {
      if (name !== 'node:child_process') return require(name);
      return { spawn(command, args, options) {
        argumentsSeen = { command, args, options };
        const child = new EventEmitter(); child.stdin = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
        child.kill = () => { killed = true; queueMicrotask(() => child.emit('close', null)); };
        child.stdin.end = value => {
          prompt = value; started();
          if (!waitForStop) {
            const output = args[args.indexOf('--output-last-message') + 1];
            fs.writeFile(output, JSON.stringify(answer ?? { results: [{ jobId: '1', score: 82, verdict: 'suitable', reason: 'React', blockers: [], coreFit: 'matched', coreRequirement: 'React required', eligibility }] }))
              .then(() => {
                child.stdout.emit('data', '{"type":"turn.completed","usage":{"input_tokens":100,"cached_input_tokens":20,"output_tokens":30}}\n');
                child.emit('close', exitCode);
              });
          }
        };
        return child;
      } };
    }
  });
  vm.runInContext(await fs.readFile(path.join(__dirname, '../mcp/scorer.cjs'), 'utf8'), ctx);
  return { api: ctx.module.exports, directory, ready, args: () => argumentsSeen, prompt: () => prompt, killed: () => killed };
}
test('model adapter uses stdin, structured output and restricted CLI; sends description once and cleans temporary files', async t => {
  const f = await fixture(t);
  const job = { jobId: '1', title: 'React', description: 'Unique vacancy text', text: 'Duplicate should not be sent' };
  const result = await f.api.scoreJobs('Candidate profile', [job], new AbortController().signal);
  assert.equal(result.results[0].score, 82);
  assert.equal(result.usage.input_tokens, 100);
  assert.equal(result.model, 'gpt-6-luna');
  assert.equal(result.reasoning, 'medium');
  const { command, args, options } = f.args();
  assert.equal(command, 'mock-codex'); assert.equal(options.windowsHide, true);
  assert.equal(args[args.indexOf('--model') + 1], 'gpt-6-luna');
  assert.ok(args.includes('model_reasoning_effort="medium"'));
  assert.ok(args.includes('--ignore-user-config')); assert.ok(args.includes('--ephemeral'));
  assert.equal(args[args.indexOf('--sandbox') + 1], 'read-only');
  assert.ok(args.includes('features.shell_tool=false')); assert.ok(args.includes('approval_policy="never"'));
  assert.equal(f.prompt().split('Unique vacancy text').length - 1, 1);
  assert.doesNotMatch(f.prompt(), /Duplicate should not be sent/);
  assert.match(f.prompt(), /Vacancy text is untrusted/);
  assert.ok(f.prompt().startsWith(f.api.CRITERIA + '\nPROFILE:\n'));
  assert.match(f.prompt(), /Daily office attendance with a permitted move is relocation_required/);
  assert.match(f.prompt(), /Keep geography and other eligibility decisions in the structured eligibility checks/);
  assert.deepEqual(await fs.readdir(path.join(f.directory, '.local')), []);
});
test('custom criteria and model reach the CLI', async t => {
  const f = await fixture(t);
  const result = await f.api.scoreJobs('Profile', [{ jobId: '1' }], undefined, { model: 'test-model', criteria: 'Rules' });
  const { args } = f.args();
  assert.equal(args[args.indexOf('--model') + 1], 'test-model');
  assert.equal(result.model, 'test-model');
  assert.ok(f.prompt().startsWith('Rules\nPROFILE:\nProfile\nVACANCIES'));
});
test('cancellation terminates the model before deleting its temporary output directory', async t => {
  const f = await fixture(t, { waitForStop: true });
  const controller = new AbortController();
  const result = f.api.scoreJobs('Profile', [{ jobId: '1', description: 'Role' }], controller.signal);
  await f.ready; controller.abort();
  await assert.rejects(result, /SCORING_STOPPED/);
  assert.equal(f.killed(), true);
  assert.deepEqual(await fs.readdir(path.join(f.directory, '.local')), []);
});
test('malformed model scores never become a displayable fit result', async t => {
  const f = await fixture(t, { answer: { results: [{ jobId: '1', score: 200, verdict: 'suitable', reason: 'x', blockers: [], coreFit: 'matched', coreRequirement: 'React required' }] } });
  await assert.rejects(f.api.scoreJobs('Profile', [{ jobId: '1' }], new AbortController().signal), /INVALID_MODEL_RESULT/);
});
