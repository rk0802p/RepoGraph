import assert from 'node:assert/strict';
import { execSync, spawn } from 'node:child_process';

const isWin = process.platform === 'win32';
const apiProc = spawn(isWin ? 'cmd.exe' : 'npm', isWin ? ['/c', 'npx', 'tsx', 'services/api/src/index.ts'] : ['--workspace=api', 'run', 'dev'], {
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: !isWin,
});
const vitePort = 5179;
const webProc = spawn(isWin ? 'cmd.exe' : 'npm', isWin ? ['/c', 'npm', '--workspace=web', 'run', 'dev', '--', '--port', String(vitePort)] : ['--workspace=web', 'run', 'dev', '--', '--port', String(vitePort)], {
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: !isWin,
});

let apiOut = '';
let webOut = '';
apiProc.stdout.on('data', (d) => { apiOut += d.toString(); });
apiProc.stderr.on('data', (d) => { apiOut += d.toString(); });
webProc.stdout.on('data', (d) => { webOut += d.toString(); });
webProc.stderr.on('data', (d) => { webOut += d.toString(); });

async function waitForUrl(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}\nAPI:\n${apiOut}\nWEB:\n${webOut}`);
}

function killTree(proc) {
  if (!proc.pid) return;
  try {
    if (isWin) {
      execSync(`taskkill /PID ${proc.pid} /T /F`, { stdio: 'ignore' });
    } else {
      try {
        process.kill(-proc.pid, 'SIGTERM');
      } catch {}
      try {
        process.kill(-proc.pid, 'SIGKILL');
      } catch {}
    }
  } catch {}
  proc.stdout?.destroy();
  proc.stderr?.destroy();
  proc.unref();
}

try {
  await waitForUrl('http://127.0.0.1:3000/api/health');
  await waitForUrl(`http://127.0.0.1:${vitePort}/`);

  for (const host of ['127.0.0.1', 'localhost']) {
    const res = await fetch(`http://${host}:${vitePort}/api/health`);
    assert.equal(res.status, 200, `Expected 200 via ${host} Vite proxy, got ${res.status}`);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.service, 'RepoGraph API');
  }
  console.log(`PASS: Vite /api proxy forwarded /api/health -> 200 ok on port ${vitePort}`);
} finally {
  killTree(webProc);
  killTree(apiProc);
}
