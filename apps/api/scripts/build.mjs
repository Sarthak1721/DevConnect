// Production build for the API (docs/adr/0036): everything it runs goes into one file, dist/app.js. Node.js
// used to load 1,099 files at every start, which took most of a cold start on Render's tenth of a CPU.
import { build } from 'esbuild';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

/**
 * Packages that stay outside and are loaded from node_modules. One belongs here when it can't work from inside
 * another file: it has compiled parts (*.node), or it looks for files next to its own (a worker thread, a
 * template, a WebAssembly file). It then has to be in "dependencies", because production installs only those.
 *
 * Phase 17: automatic instrumentation (OpenTelemetry, for one) replaces parts of a package while Node.js loads
 * it. Nothing loads a package that is in the bundle, so such a package needs to stay outside too, or has to be
 * instrumented by hand.
 */
const outside = [
  'argon2', // compiled
  'sharp', // compiled
  // Not there in production, and never loaded there:
  'pino-pretty', // development only (src/lib/logger.ts)
  'pg-native', // optional for pg; we don't use it
];

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
await rm(dist, { recursive: true, force: true }); // no file of an older build stays behind
await mkdir(dist);

await build({
  entryPoints: ['src/server.ts'],
  outfile: `${dist}app.js`,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  // Less to read at every start. Names stay as they are, so stack traces can be read.
  minifyWhitespace: true,
  sourcemap: true,
  // A stack trace needs positions, not the texts of all files.
  sourcesContent: false,
  external: outside.flatMap((name) => [name, `${name}/*`]),
  // CommonJS packages call require(), which doesn't exist in an ES module.
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  logLevel: 'info',
});

// What gets started. It has to turn source maps on before app.js is loaded.
await writeFile(
  `${dist}server.js`,
  `import { setSourceMapsSupport } from 'node:module';
// Not the flag --enable-source-maps: with it, creating the logger reads the whole source map at every start.
setSourceMapsSupport(true);
await import('./app.js');
`,
);
