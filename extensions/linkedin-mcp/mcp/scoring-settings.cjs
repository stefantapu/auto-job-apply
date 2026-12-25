const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { randomUUID, createHash } = require('node:crypto');
const { scoringProfile } = require('./scoring-profile.cjs');
const { MODEL, CRITERIA } = require('./scorer.cjs');

const modelId = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/;
const normalize = text => text.replace(/\r\n?/g, '\n');

async function optionalFile(file) {
  try { return await fs.readFile(file, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

async function listModels() {
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  try {
    const { models } = JSON.parse(await fs.readFile(path.join(home, 'models_cache.json'), 'utf8'));
    return [...new Set([MODEL, ...models.filter(m => m.visibility === 'list' && modelId.test(m.slug)).map(m => m.slug)])];
  } catch { return [MODEL]; }
}

function valid({ profile, criteria, model }) {
  return [profile, criteria].every(value => typeof value === 'string' && value.trim() && value.length <= 250000)
    && typeof model === 'string' && modelId.test(model);
}

function scoringSettings(profilePath) {
  const dir = path.dirname(profilePath);
  const target = path.join(dir, 'scoring-settings.json');
  function resolve(defaults, overrides) {
    const values = { ...defaults, ...overrides };
    if (!valid(values)) throw Error('INVALID_SCORING_SETTINGS');
    const revision = createHash('sha256').update(JSON.stringify([defaults, values])).digest('hex');
    return { ...values, defaults, revision };
  }
  async function read() {
    const source = await fs.readFile(profilePath, 'utf8');
    const calibration = await optionalFile(path.join(dir, 'scoring-calibration.md'));
    const profile = normalize([scoringProfile(source), calibration].filter(Boolean).join('\n\n'));
    const saved = JSON.parse((await optionalFile(target)) ?? '{}');
    const overrides = {};
    for (const key of ['profile', 'criteria', 'model']) {
      if (Object.hasOwn(saved, key)) overrides[key] = saved[key];
    }
    return resolve({ profile, criteria: CRITERIA, model: MODEL }, overrides);
  }
  async function save(data) {
    if (!data || !valid(data)) return { code: 'INVALID_SETTINGS' };
    const { revision, defaults } = await read();
    if (revision !== data.revision) return { code: 'SETTINGS_CHANGED' };
    const overrides = {};
    for (const key of Object.keys(defaults)) {
      const value = normalize(data[key]);
      if (value !== defaults[key]) overrides[key] = value;
    }
    const temp = target + '.' + randomUUID() + '.tmp';
    try {
      await fs.writeFile(temp, JSON.stringify(overrides, null, 2), { flag: 'wx', mode: 0o600 });
      await fs.rename(temp, target);
    } finally { await fs.rm(temp, { force: true }); }
    return resolve(defaults, overrides);
  }
  return { read, save };
}

module.exports = { scoringSettings, listModels };
