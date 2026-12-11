import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

const { values } = parseArgs({
    options: {
        url: { type: 'string', default: 'http://localhost:5173' },
        output: { type: 'string', default: 'test-results/clustered-forward-benchmark' },
        warmup: { type: 'string', default: '120' },
        frames: { type: 'string', default: '300' },
        repeats: { type: 'string', default: '3' },
        width: { type: 'string', default: '1280' },
        height: { type: 'string', default: '720' },
        case: { type: 'string', multiple: true },
    },
});
const matrix = {
    empty: { lights: 0 },
    single: { lights: 1 },
    few: { lights: 8 },
    spread64: { lights: 64 },
    spread256: { lights: 256 },
    spread1024: { lights: 1024 },
    intensity256: { lights: 256, motion: 'intensity' },
    move256: { lights: 256, motion: 'move' },
    move1024: { lights: 1024, motion: 'move' },
    dense256: { lights: 256, distribution: 'dense' },
    dense1024: { lights: 1024, distribution: 'dense' },
    blend: { lights: 256, surface: 'blend' },
    transmission: { lights: 256, surface: 'transmission' },
};
const cases = values.case ?? Object.keys(matrix);
const repeatCount = Number(values.repeats);
if (!Number.isInteger(repeatCount) || repeatCount < 1) throw new Error('Invalid repeats');
for (const name of cases) {
    if (!Object.hasOwn(matrix, name)) throw new Error(`Unknown benchmark case ${name}`);
}

function percentile(input, p) {
    const sorted = input.filter(Number.isFinite).sort((a, b) => a - b);
    return sorted.length ? sorted[Math.ceil(p * sorted.length) - 1] : null;
}

function summarize(rows) {
    const keys = ['frameMS', 'intervalMS', 'updateMS', 'clusterUpdateMS', 'clusterUploadBytes',
        'computeDispatches', 'computeGPU', 'opaqueGPU', 'transparentGPU', 'renderPassesGPU'];
    return Object.fromEntries(keys.map((key) => [
        key, { p50: percentile(rows.map((row) => row[key]), 0.5), p95: percentile(rows.map((row) => row[key]), 0.95) },
    ]));
}

function sumPasses(passes, filter) {
    if (!passes) return null;
    return passes.filter(({ name }) => !filter || filter.includes(name)).reduce((total, { ms }) => total + ms, 0);
}

async function writeResults(runs, rows) {
    if (rows.length === 0) return;
    const columns = Object.keys(rows[0]);
    const csv = [
        columns.join(','),
        ...rows.map((row) => columns.map((column) => row[column] ?? '').join(',')),
    ].join('\n');
    await Promise.all([
        writeFile(join(values.output, 'runs.json'), JSON.stringify(runs)),
        writeFile(join(values.output, 'frames.csv'), csv + '\n'),
    ]);
}

await mkdir(values.output, { recursive: true });
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu'] });
const runs = [];
const rows = [];
try {
    for (const name of cases) {
        for (let repeat = 0; repeat < repeatCount; repeat++) {
            const routes = ['forward', 'gpu', 'cpu'];
            const ordered = [...routes.slice(repeat % routes.length), ...routes.slice(0, repeat % routes.length)];
            for (const route of ordered) {
                const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
                try {
                    const url = new URL('/examples/clusteredForward/benchmark.html', values.url);
                    url.search = new URLSearchParams({
                        ...matrix[name], warmup: values.warmup, frames: values.frames,
                        width: values.width, height: values.height, route,
                    });
                    await page.goto(url.href, { waitUntil: 'commit' });
                    await page.waitForFunction(() => !!window.clusteredBenchmark, { timeout: 15000 });
                    const result = await Promise.race([
                        page.evaluate(() => window.clusteredBenchmark),
                        page.waitForTimeout(180000).then(() => {
                            throw new Error(`Benchmark timed out: ${name} / ${route}`);
                        }),
                    ]);
                    if (result.adapter.isFallbackAdapter) throw new Error('Hardware adapter required for baseline');
                    const gpuSamples = result.samples.filter(({ passes }) => passes).length;
                    const frameRows = result.samples.map(({ passes, ...sample }) => ({
                        case: name, repeat: repeat + 1, route, ...sample,
                        computeGPU: sumPasses(passes, ['compute']),
                        opaqueGPU: sumPasses(passes, [route === 'forward' ? 'forward' : 'clusteredForward']),
                        transparentGPU: sumPasses(passes, ['transparent']),
                        renderPassesGPU: sumPasses(passes),
                    }));
                    rows.push(...frameRows);
                    runs.push({ case: name, repeat: repeat + 1, ...result, gpuSamples, summary: summarize(frameRows) });
                    await writeResults(runs, rows);
                    console.log(`${name} / ${route} / ${repeat + 1}: ${result.samples.length} CPU, ${gpuSamples} GPU frames`);
                } finally {
                    await page.close();
                }
            }
        }
    }
} finally {
    await browser.close();
}
