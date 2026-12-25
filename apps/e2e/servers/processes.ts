import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { connect } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

const windows = process.platform === 'win32';
const children: ChildProcess[] = [];
let stopping = false;

/** What a program needs to run at all. Everything else it gets is written out in start.ts. */
const SYSTEM_VARIABLES = [
  'PATH',
  'SystemRoot',
  'TEMP',
  'TMP',
  'TMPDIR',
  'HOME',
  'USERPROFILE',
  'LOCALAPPDATA',
];

/**
 * Runs a script with this Node.js: no shell and no pnpm in between, so the process we stop is the one that
 * works. It never gets our whole environment.
 */
export function startNode(
  name: string,
  cwd: string,
  args: string[],
  variables: Record<string, string>,
): void {
  const system = SYSTEM_VARIABLES.flatMap((key) => {
    const value = process.env[key];
    return value === undefined ? [] : [[key, value] as const];
  });
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...Object.fromEntries(system), ...variables },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  children.push(child);
  child.on('exit', (code, signal) => {
    if (stopping) return;
    console.error(`${name} ended unexpectedly (${signal ?? code}).`);
    void stopAll(1);
  });
}

/** Stops everything we started, then ourselves. */
export async function stopAll(exitCode: number): Promise<void> {
  if (stopping) return;
  stopping = true;
  const running = children.filter((child) => child.exitCode === null && child.signalCode === null);
  for (const child of running) {
    if (windows) stopTree(child);
    else child.kill('SIGTERM');
  }
  if (!windows) {
    const allGone = Promise.all(
      running.map((child) => new Promise((resolve) => child.once('exit', resolve))),
    );
    await Promise.race([allGone, sleep(5_000)]);
    for (const child of running) child.kill('SIGKILL'); // does nothing to one that has ended
  }
  process.exit(exitCode);
}

/** Windows has no signals. taskkill also ends what the process started itself, like Next.js' workers. */
function stopTree(child: ChildProcess): void {
  try {
    execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } catch {
    // It ended by itself in the meantime.
  }
}

/** Says which port is taken, before anything is started. */
export async function assertPortsAreFree(ports: Record<string, number>): Promise<void> {
  const taken: string[] = [];
  await Promise.all(
    Object.entries(ports).map(async ([name, port]) => {
      if (await answers(port)) taken.push(`${port} (${name})`);
    }),
  );
  if (taken.length > 0) {
    throw new Error(
      `Already in use: port ${taken.join(', port ')}. Is another \`pnpm e2e:serve\` or \`pnpm test:e2e\` running?`,
    );
  }
}

function answers(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(port, '127.0.0.1');
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

/** Asks until the answer is 200. */
export async function waitForAnswer(
  name: string,
  url: string,
  headers: Record<string, string> = {},
): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const ready = await fetch(url, { headers, signal: AbortSignal.timeout(5_000) }).then(
      (response) => response.ok,
      () => false,
    );
    if (ready) return;
    await sleep(100);
  }
  throw new Error(`${name} didn't answer within 60 seconds.`);
}
