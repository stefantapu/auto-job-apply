const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// Pass sensitive bytes through anonymous pipes only. DPAPI binds the blob to the Windows user.
function protect(bytes, decrypt = false) {
  const script = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Security',
    '$inputBytes=[Convert]::FromBase64String([Console]::In.ReadToEnd())',
    '$outputBytes=[Security.Cryptography.ProtectedData]::' + (decrypt ? 'Unprotect' : 'Protect') +
      '($inputBytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Out.Write([Convert]::ToBase64String($outputBytes))'
  ].join(';');
  const exe = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  return new Promise((resolve, reject) => {
    const child = execFile(exe, ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 15000 }, (err, output) => {
        if (err || !output) reject(Error('STORE_FAILED'));
        else resolve(Buffer.from(output, 'base64'));
      });
    child.stdin.on('error', () => {});
    child.stdin.end(bytes.toString('base64'));
  });
}

async function openStore(dir = path.join(process.env.LOCALAPPDATA, 'AutoJobApply')) {
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, 'chatgpt.bin');
  // One host per user. Do not let two browser profiles rotate the same refresh token.
  const owner = path.join(dir, 'session-' + process.pid);
  await fs.writeFile(owner, String(process.pid));
  const lock = path.join(dir, 'session.lock');
  try {
    try { await fs.link(owner, lock); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const pid = Number(await fs.readFile(lock, 'utf8'));
      try { process.kill(pid, 0); throw Error('HOST_BUSY'); }
      catch (e) { if (e.code !== 'ESRCH') throw Error('HOST_BUSY'); }
      await fs.unlink(lock);
      await fs.link(owner, lock);
    }
  } finally { await fs.unlink(owner); }
  const close = () => fs.unlink(lock);
  const save = async data => {
    const bytes = await protect(Buffer.from(JSON.stringify(data)));
    await fs.writeFile(file + '.tmp', bytes, { mode: 0o600 });
    await fs.rename(file + '.tmp', file);
  };
  try {
    let data;
    try { data = JSON.parse((await protect(await fs.readFile(file), true)).toString()); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      data = { host: 'urn:uuid:' + randomUUID(), accounts: [], active: null };
      await save(data);
    }
    return { data, save, close };
  } catch (error) { await close(); throw error; }
}

module.exports = { openStore, protect };
