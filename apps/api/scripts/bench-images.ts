// pnpm bench:images   (needs nothing running; takes about half a minute)
//
// What processing an uploaded picture costs (docs/adr/0025): CPU time, and the bytes that come in
// and are stored. Three pictures, all drawn here, so every machine measures the same:
//   - a 12-megapixel phone photo, as it leaves the camera;
//   - the same photo after the browser has shrunk it (at most 2048 px, WebP 0.92);
//   - a 1600 × 900 screenshot of coloured code, as PNG.
//
// CPU time is the number to compare: the API's server has a fraction of one CPU, so there the
// elapsed time is a multiple of it. Memory isn't measured here: it depends on Linux's allocator.
import sharp from 'sharp';

const RUNS = 10;

/** A soft gradient with camera noise: noise is what makes a real photo expensive to encode. */
async function photo(): Promise<Buffer> {
  const [width, height] = [4032, 3024];
  const noise = await sharp({
    create: {
      width,
      height,
      channels: 3,
      background: '#808080',
      noise: { type: 'gaussian', mean: 128, sigma: 18 },
    },
  })
    .png()
    .toBuffer();
  const scene = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
       <defs><linearGradient id="g" x2="1" y2="1">
         <stop stop-color="#22c55e"/><stop offset="1" stop-color="#14532d"/>
       </linearGradient></defs>
       <rect width="100%" height="100%" fill="url(#g)"/>
       <circle cx="50%" cy="50%" r="1000" fill="#fff" opacity="0.85"/>
     </svg>`,
  );
  return sharp(scene)
    .composite([{ input: noise, blend: 'soft-light' }])
    .withMetadata({ orientation: 6 })
    .jpeg({ quality: 93 })
    .toBuffer();
}

function screenshot(): Promise<Buffer> {
  const colors = ['#f87171', '#60a5fa', '#4ade80', '#facc15'];
  const lines = Array.from(
    { length: 28 },
    (_, line) =>
      `<text x="40" y="${50 + line * 30}" font-size="20" font-family="monospace"
             fill="${colors[line % colors.length]}">const value${line} = await load("id-${line}");</text>`,
  );
  return sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900">
         <rect width="100%" height="100%" fill="#1e1e1e"/>${lines.join('')}
       </svg>`,
    ),
  )
    .png()
    .toBuffer();
}

const median = (values: number[]) =>
  values.sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? NaN;

const original = await photo();
const shrunk = await sharp(original)
  .autoOrient()
  .resize(2048, 2048, { fit: 'inside' })
  .webp({ quality: 92 })
  .toBuffer();
const pictures = {
  'phone photo': original,
  'shrunk photo': shrunk,
  screenshot: await screenshot(),
};

// Imported only now: this module forbids sharp to open SVG, which the pictures above are drawn with.
const { processImage } = await import('../src/modules/images/process-image');

const rows = [];
for (const [picture, file] of Object.entries(pictures)) {
  for (const kind of ['post', 'avatar'] as const) {
    await processImage(file, kind); // warm-up, not counted
    const cpu: number[] = [];
    const elapsed: number[] = [];
    let stored = 0;
    for (let run = 0; run < RUNS; run += 1) {
      const started = performance.now();
      const before = process.cpuUsage();
      stored = (await processImage(file, kind)).data.byteLength;
      const used = process.cpuUsage(before);
      cpu.push((used.user + used.system) / 1000);
      elapsed.push(performance.now() - started);
    }
    rows.push({
      picture,
      kind,
      'bytes in': file.byteLength,
      'bytes stored': stored,
      'CPU ms (median)': Math.round(median(cpu)),
      'elapsed ms (median)': Math.round(median(elapsed)),
    });
  }
}
console.log(`${RUNS} runs each, Node ${process.version}, sharp ${sharp.versions.sharp}`);
console.table(rows);
