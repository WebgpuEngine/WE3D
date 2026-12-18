/**
 * S8-6 · depth prepass A/B 同会话采样（非 e2e）。
 * 用法：先 npm run dev，再 node scripts/s8-6-prepass-sample.mjs。
 * 固定 600×600 / adapter amd/rdna-2 / warmup 60 + 6×60 窗口 / 5 轮蛇形交替（prepass 0/1）。
 * 输出：test-results/s8-6-prepass/summary.json
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

const { values } = parseArgs({ options: { scene: { type: 'string' } } });

const SCENES = [
    { name: 'littleTokyo-forward', url: '/examples/performance/littleTokyo/littleTokyo.html?renderMode=forwardRender' },
    { name: 'littleTokyo-defer', url: '/examples/performance/littleTokyo/littleTokyo.html?renderMode=deferRender' },
    { name: 'sponza-forward', url: '/examples/performance/sponza/sponza.html' },
    { name: 'sponza-low', url: '/examples/performance/sponza/sponza.html?cam=low' },
    { name: 'sponza-top', url: '/examples/performance/sponza/sponza.html?cam=top' },
];
const ROUNDS = 5;
const WINDOWS = 6;

function median(values) {
    const s = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
    if (!s.length) return null;
    const m = Math.floor(s.length / 2);
    return s.length % 2 === 0 ? (s[m - 1] + s[m]) / 2 : s[m];
}

async function flat(report) {
    const cpu = report.render.cpu.average;
    const phases = Object.fromEntries(
        (report.render.gpu.phaseAvg ?? []).map((p) => [p.phase, p.avgMS]),
    );
    return {
        frame: report.meta.frame,
        cpuFrameMS: cpu.cpuFrameMS,
        drawcalls: cpu.drawcalls,
        gpuTotalMS: report.render.gpu.totalAvgMS,
        prepassMS: phases.prepass ?? 0,
        geometryMS: phases.geometry ?? 0,
    };
}

async function waitNext(page, last) {
    await page.waitForFunction(
        (prev) => {
            const r = window.__WE3D_PERF__;
            return r && r.meta && r.meta.frame !== prev;
        },
        last,
        { timeout: 20000, polling: 50 },
    );
    return page.evaluate(() => window.__WE3D_PERF__.meta.frame);
}

const out = 'test-results/s8-6-prepass';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu'] });
const raw = [];
try {
    const selected = values.scene ? new Set(values.scene.split(',')) : null;
    for (const scene of SCENES.filter((s) => !selected || selected.has(s.name))) {
        const page = await browser.newPage({ viewport: { width: 600, height: 600 } });
        try {
            await page.goto(new URL(scene.url, 'http://localhost:5173').href, { waitUntil: 'commit' });
            await page.waitForFunction(() => !!window.__WE3D_PERF__ && !!window.scene && (window.s8TokyoReady === true || window.s8SponzaReady === true), { timeout: 90000 });
            for (let round = 0; round < ROUNDS; round++) {
                const order = round % 2 === 0 ? [0, 1] : [1, 0];
                for (const prepass of order) {
                    await page.evaluate((v) => {
                        window.scene.inputValue.renderOrderOptimization.depthPrepass = v;
                    }, prepass === 1);
                    let last = await page.evaluate(() => window.__WE3D_PERF__?.meta.frame ?? 0);
                    last = await waitNext(page, last); // 让档位生效
                    const samples = [];
                    for (let w = 0; w < WINDOWS; w++) {
                        last = await waitNext(page, last);
                        samples.push(await flat(await page.evaluate(() => window.__WE3D_PERF__)));
                    }
                    raw.push({ scene: scene.name, round: round + 1, prepass, samples });
                    const lastSample = samples.at(-1);
                    console.log(
                        `[${scene.name}] r${round + 1} prepass=${prepass}: prepassMS=${lastSample.prepassMS.toFixed(4)} geometryMS=${lastSample.geometryMS.toFixed(4)} gpuTotal=${lastSample.gpuTotalMS.toFixed(4)} cpu=${lastSample.cpuFrameMS.toFixed(4)}`,
                    );
                }
            }
        } finally {
            await page.close();
        }
    }
} finally {
    await browser.close();
}

const grouped = {};
for (const row of raw) {
    const key = `${row.scene}::prepass=${row.prepass}`;
    (grouped[key] ??= []).push(...row.samples);
}
const summary = Object.fromEntries(
    Object.entries(grouped).map(([key, rows]) => [
        key,
        {
            count: rows.length,
            cpuFrameMS: median(rows.map((r) => r.cpuFrameMS)),
            gpuTotalMS: median(rows.map((r) => r.gpuTotalMS)),
            prepassMS: median(rows.map((r) => r.prepassMS)),
            geometryMS: median(rows.map((r) => r.geometryMS)),
            drawcalls: median(rows.map((r) => r.drawcalls)),
        },
    ]),
);
const suffix = values.scene ? `-${values.scene.replaceAll(',', '_')}` : '';
await writeFile(join(out, `summary${suffix}.json`), JSON.stringify({ raw, summary }, null, 2));
console.log('\nDone. output=' + out + ` (summary${suffix}.json)`);
