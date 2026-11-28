// Shared helpers for the script-driven E2E suites: reliable child teardown on Windows.
import { spawn, execSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

/**
 * Child-process manager.
 *
 * On Windows, `child.kill()` only kills the shell that `shell: true` started, leaving the real
 * node process orphaned and holding the port — which then silently serves a *stale* build to the
 * next test run. That cost an hour of false diagnosis once, so teardown here kills the whole tree
 * via `taskkill /T /F`.
 */
export function createStack() {
  const children = [];

  function start({ args, env = {}, cwd = process.cwd(), label }) {
    // No `shell: true`: spawning node directly avoids the extra cmd.exe layer, which keeps the
    // challenge/response handshake simpler on Windows (Node may otherwise swap the console host)
    // and makes teardown simpler, because the child pid *is* the process to kill.
    const child = spawn(process.execPath, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const prefix = `[${label ?? 'proc'}]`;
    // Always drain the pipes (a full pipe buffer blocks the child) and always echo to the test log,
    // because a silent child failure cost a long debugging detour. E2E_QUIET=1 silences the echo.
    const echo = process.env.E2E_QUIET ? () => {} : (line) => process.stdout.write(line);
    child.stdout?.on('data', (d) => echo(`${prefix} ${String(d)}`));
    child.stderr?.on('data', (d) => echo(`${prefix}-err ${String(d)}`));
    children.push(child);
    return child;
  }

  function stopAll() {
    for (const child of children) {
      if (child.exitCode !== null || child.signalCode !== null) continue;
      try {
        if (process.platform === 'win32') {
          execSync(`taskkill /pid ${String(child.pid)} /T /F`, { stdio: 'ignore' });
        } else {
          process.kill(-child.pid, 'SIGKILL');
        }
      } catch {
        try {
          child.kill();
        } catch {
          /* already gone */
        }
      }
    }
    children.length = 0;
  }

  return { start, stopAll };
}

export async function waitForHttp(url, timeoutMs = 30_000) {
  const startedAt = Date.now();
  let lastError = '';
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
      lastError = `status ${String(res.status)}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${url} (${lastError})`);
}

export { sleep };
