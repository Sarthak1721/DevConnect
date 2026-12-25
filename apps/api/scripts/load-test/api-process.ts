import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

// The built API as a process of its own, for the load test: with nothing between us and it, or in a container
// with the limits of Render's free plan.

const run = promisify(execFile);

const API_FOLDER = fileURLToPath(new URL('../../', import.meta.url));
const REPOSITORY = fileURLToPath(new URL('../../../../', import.meta.url));

/** Alpine would be smaller, but the installed sharp and argon2 are built for glibc. */
const IMAGE = 'node:24-slim';
const CONTAINER = 'devconnect-load-test';
/** Without --memory-swap Docker would allow the same amount again as swap. */
const LIMITS = ['--cpus', '0.1', '--memory', '512m', '--memory-swap', '512m'];

/** What a program needs to run at all; the API's own variables are written out by the caller. */
const SYSTEM_VARIABLES = ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'HOME', 'USERPROFILE'];
const KEPT_LINES = 50;

export type Usage = { cpuMs: number; memoryMiB: number };

export class ApiProcess {
  readonly #child: ChildProcess;
  readonly #inDocker: boolean;
  readonly #lines: string[] = [];
  readonly #ended: Promise<number | null>;
  #stopping = false;
  /** Rejects when the API ends although nobody stopped it. */
  readonly failure: Promise<never>;

  /** `variables` hold secrets: they are never printed, nor put into a command line. */
  constructor(variables: Record<string, string>, { inDocker }: { inDocker: boolean }) {
    this.#inDocker = inDocker;
    const system = SYSTEM_VARIABLES.flatMap((key) => {
      const value = process.env[key];
      return value === undefined ? [] : [[key, value] as const];
    });
    const [command, args] = inDocker
      ? ['docker', dockerArguments(Object.keys(variables))]
      : [process.execPath, ['dist/server.js']];
    this.#child = spawn(command, args, {
      cwd: API_FOLDER,
      env: { ...Object.fromEntries(system), ...variables },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    // Always read, or the API would stand still once the pipe is full.
    for (const stream of [this.#child.stdout, this.#child.stderr]) {
      if (!stream) continue;
      createInterface({ input: stream }).on('line', (line) => {
        this.#lines.push(line);
        if (this.#lines.length > KEPT_LINES) this.#lines.shift();
      });
    }

    this.#ended = new Promise((resolve, reject) => {
      this.#child.once('error', reject); // docker isn't installed, for example
      this.#child.once('close', (code) => resolve(code));
    });
    this.failure = this.#ended.then((code) => {
      if (this.#stopping) return new Promise<never>(() => {});
      throw new Error(`The API ended by itself (exit code ${code}).`);
    });
    this.failure.catch(() => undefined); // whoever waits for something races against it
  }

  /** The API's last lines. Its logger keeps secrets and personal data out of them. */
  printLastLines(): void {
    console.error(`The last ${this.#lines.length} lines of the API:\n${this.#lines.join('\n')}`);
  }

  async waitUntilReady(url: string, headers: Record<string, string>): Promise<void> {
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
      const answered = fetch(url, { headers, signal: AbortSignal.timeout(5_000) }).then(
        (response) => response.ok,
        () => false,
      );
      if (await Promise.race([answered, this.failure])) return;
      await sleep(200);
    }
    throw new Error("The API didn't become ready within 2 minutes.");
  }

  /** CPU time since the start, and memory now. */
  async usage(): Promise<Usage> {
    if (this.#inDocker) return cgroupUsage();
    const { pid } = this.#child;
    if (pid === undefined) throw new Error('The API is not running');
    return process.platform === 'win32' ? windowsUsage(pid) : procUsage(pid);
  }

  /** Stops it as Render does, and says how long that took; null on Windows, which has no SIGTERM. */
  async stop(): Promise<number | null> {
    this.#stopping = true;
    if (this.#child.exitCode !== null || this.#child.signalCode !== null) return null;
    const started = performance.now();
    if (this.#inDocker) await run('docker', ['stop', '--timeout', '15', CONTAINER]);
    else this.#child.kill('SIGTERM');
    const code = await this.#ended;
    const ms = performance.now() - started;
    if (process.platform === 'win32') return null;
    if (code !== 0) throw new Error(`The API didn't stop properly (exit code ${code}).`);
    return ms;
  }
}

function dockerArguments(variables: string[]): string[] {
  return [
    'run',
    '--rm',
    '--name',
    CONTAINER,
    ...LIMITS,
    // Its Postgres and Redis are on this machine's own addresses.
    '--network',
    'host',
    '--volume',
    `${REPOSITORY}:/repository:ro`,
    '--workdir',
    '/repository/apps/api',
    // Names only: Docker takes the values from its own environment, so they appear in no list of processes.
    ...variables.flatMap((name) => ['--env', name]),
    IMAGE,
    'node',
    'dist/server.js',
  ];
}

/** Fetched beforehand, so that the wait for the API is only about the API. */
export async function pullImage(): Promise<void> {
  await run('docker', ['pull', '--quiet', IMAGE]);
}

/**
 * Read from outside: `docker exec` would run inside the container, and use up a good part of the tenth of a
 * CPU that is being measured.
 */
async function cgroupUsage(): Promise<Usage> {
  const inspect = ['inspect', '--format', '{{.State.Pid}}', CONTAINER];
  const pid = (await run('docker', inspect)).stdout.trim();
  // Version 2 has one line: "0::/system.slice/docker-….scope"
  const path = /^0::(.+)$/m.exec(await readFile(`/proc/${pid}/cgroup`, 'utf8'))?.[1];
  if (path === undefined) throw new Error('This needs cgroup version 2.');
  const read = (file: string) => readFile(`/sys/fs/cgroup${path}/${file}`, 'utf8');
  const [cpu, current, memory] = await Promise.all([
    read('cpu.stat'),
    read('memory.current'),
    read('memory.stat'),
  ]);
  // Like `docker stats`: without the files the kernel keeps in memory only because there is room.
  const bytes = Number(current) - numberAfter('inactive_file', memory);
  return { cpuMs: numberAfter('usage_usec', cpu) / 1000, memoryMiB: bytes / 1024 ** 2 };
}

function numberAfter(name: string, text: string): number {
  const value = new RegExp(`^${name}:?\\s+(\\d+)`, 'm').exec(text)?.[1];
  if (value === undefined) throw new Error(`No ${name} found`);
  return Number(value);
}

async function windowsUsage(pid: number): Promise<Usage> {
  const command = `$p = Get-Process -Id ${pid}; [long]$p.TotalProcessorTime.TotalMilliseconds; $p.WorkingSet64`;
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-Command', command]);
  const [cpuMs = NaN, bytes = NaN] = stdout.trim().split(/\s+/).map(Number);
  return { cpuMs, memoryMiB: bytes / 1024 ** 2 };
}

async function procUsage(pid: number): Promise<Usage> {
  const [stat, status] = await Promise.all([
    readFile(`/proc/${pid}/stat`, 'utf8'),
    readFile(`/proc/${pid}/status`, 'utf8'),
  ]);
  // Behind the name in brackets: field 14 is time in our code, 15 in the kernel, in hundredths of a second.
  const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  const ticks = Number(fields[11]) + Number(fields[12]);
  return { cpuMs: ticks * 10, memoryMiB: numberAfter('VmRSS', status) / 1024 };
}

export async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  if (address === null || typeof address === 'string') throw new Error('No free port');
  return address.port;
}
