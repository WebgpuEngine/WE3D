/**
 * S8-4-c · A/B/C/D 同会话采样脚本（非 e2e，不产出截图基线）。
 *
 * 用法：先 `npm run dev`，再 `node scripts/s8-perf-sample.mjs [选项]`。
 * 默认真实 GPU（chromium channel + --enable-unsafe-webgpu，不加 swiftshader），
 * 600×600，与 S8-0 A 基线同口径。
 *
 * 采样载体：examples/performance/render-order 与 examples/performance/littleTokyo。
 * 在同一页面里通过 window.scene.inputValue.renderOrderOptimization 动态切四档，
 * 每档 warmup 60 帧 + 采 6 个 60 帧窗口，读 window.__WE3D_PERF__（PerfHarness
 * 每 sampleFrames 帧 emit 一次的窗口报告，meta.frame 变化代表新报告）。
 * 5 轮蛇形交替（ABCD / DCBA / ABCD / DCBA / ABCD）抵消温漂。
 *
 * 输出：test-results/s8-perf-abcd/raw.json（原始样本）+ summary.json（中位数/区间）。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

const { values } = parseArgs({
    options: {
        url: { type: 'string', default: 'http://localhost:5173' },
        output: { type: 'string', default: 'test-results/s8-perf-abcd' },
        rounds: { type: 'string', default: '5' },
        windows: { type: 'string', default: '6' },
        sampleFrames: { type: 'string', default: '60' },
        scenes: { type: 'string', default: 'render-order,render-order-sparse,render-order-culling,littleTokyo,littleTokyo-defer' },
    },
});

const roundCount = Number(values.rounds);
const windowCount = Number(values.windows);
const sampleFrames = Number(values.sampleFrames);
if (!Number.isInteger(roundCount) || roundCount < 1) throw new Error('Invalid --rounds');
if (!Number.isInteger(windowCount) || windowCount < 1) throw new Error('Invalid --windows');
if (!Number.isInteger(sampleFrames) || sampleFrames < 1) throw new Error('Invalid --sampleFrames');

/** 场景定义：URL + 档位切换时是否要改 mode（render-order 用 URL mode，其余动态切开关）。 */
const SCENES = {
    'render-order': {
        url: '/examples/performance/render-order/renderOrder.html?mode=overlap',
        label: 'render-order · overlap',
    },
    'render-order-sparse': {
        url: '/examples/performance/render-order/renderOrder.html?mode=sparse',
        label: 'render-order · sparse',
    },
    'render-order-culling': {
        url: '/examples/performance/render-order/renderOrder.html?mode=culling',
        label: 'render-order · culling',
    },
    littleTokyo: {
        url: '/examples/performance/littleTokyo/littleTokyo.html?renderMode=forwardRender',
        label: 'littleTokyo · forwardRender',
    },
    'littleTokyo-defer': {
        url: '/examples/performance/littleTokyo/littleTokyo.html?renderMode=deferRender',
        label: 'littleTokyo · deferRender',
    },
};

/** A/B/C/D 四档：visibility × sorting。 */
const MODES = [
    { name: 'A', visibility: false, sorting: false },
    { name: 'B', visibility: true, sorting: false },
    { name: 'C', visibility: false, sorting: true },
    { name: 'D', visibility: true, sorting: true },
];

/** 从 __WE3D_PERF__ 报告里抽取对照指标（平铺为一行）。 */
function flatten(report) {
    const cpu = report.render.cpu.average;
    const gpu = report.render.gpu;
    const phases = Object.fromEntries(
        (report.render.cpu.phases.average ?? []).map((p) => [p.name, Number(p.ms.toFixed(4))]),
    );
    const gpuPhases = Object.fromEntries(
        (gpu.phaseAvg ?? []).map((p) => [p.phase, Number(p.avgMS.toFixed(4))]),
    );
    return {
        frame: report.meta.frame,
        sampleCount: report.meta.sampleCount,
        cpuFrameMS: Number(cpu.cpuFrameMS.toFixed(4)),
        drawcalls: cpu.drawcalls,
        visibleInstances: cpu.visibleInstances,
        culledInstances: cpu.culledInstances,
        sortedCommands: cpu.sortedCommands,
        pipelineSwitches: cpu.pipelineSwitches,
        gpuTotalMS: Number(gpu.totalAvgMS.toFixed(4)),
        copyResidualMS:
            gpu.copyResidualMS === undefined ? null : Number(gpu.copyResidualMS.toFixed(4)),
        cpuPhases: phases,
        gpuPhases,
    };
}

/** 等待新的报告（meta.frame 变化），最多 timeoutMs。 */
async function waitForNextReport(page, lastFrame, timeoutMs = 20000) {
    await page.waitForFunction(
        (prev) => {
            const r = window.__WE3D_PERF__;
            return r && r.meta && r.meta.frame !== prev;
        },
        lastFrame,
        { timeout: timeoutMs, polling: 50 },
    );
    return page.evaluate(() => window.__WE3D_PERF__.meta.frame);
}

/** 采一个档位：切开关 → warmup 一个窗口 → 采 windowCount 个窗口。 */
async function sampleMode(page, definition, mode) {
    await page.evaluate(({ visibility, sorting }) => {
        const opt = window.scene.inputValue.renderOrderOptimization;
        opt.visibility = visibility;
        opt.sorting = sorting;
    }, mode);
    // 让档位切换生效：等一个窗口（报告 frame 前进一步）。
    let lastFrame = await page.evaluate(() => window.__WE3D_PERF__?.meta.frame ?? 0);
    lastFrame = await waitForNextReport(page, lastFrame);
    const samples = [];
    for (let w = 0; w < windowCount; w++) {
        lastFrame = await waitForNextReport(page, lastFrame);
        samples.push(flatten(await page.evaluate(() => window.__WE3D_PERF__)));
    }
    return { mode: mode.name, scene: definition.label, samples };
}

function median(values) {
    const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
    if (!sorted.length) return null;
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function summarizeMode(rows) {
    const metrics = [
        'cpuFrameMS',
        'drawcalls',
        'visibleInstances',
        'culledInstances',
        'sortedCommands',
        'pipelineSwitches',
        'gpuTotalMS',
        'copyResidualMS',
    ];
    const summary = { count: rows.length };
    for (const key of metrics) {
        const values = rows.map((r) => r[key]);
        const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
        summary[key] = {
            median: median(values),
            min: sorted.length ? sorted[0] : null,
            max: sorted.length ? sorted[sorted.length - 1] : null,
        };
    }
    return summary;
}

await mkdir(values.output, { recursive: true });
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu'] });
const raw = [];
const adapter = await (async () => {
    const page = await browser.newPage();
    try {
        await page.goto(values.url, { waitUntil: 'commit' });
        return await page.evaluate(async () => {
            const gpu = navigator.gpu;
            if (!gpu) return 'unavailable';
            const a = await gpu.requestAdapter();
            const info = a?.info ?? {};
            return `${info.vendor ?? '?'} / ${info.architecture ?? '?'}`;
        });
    } catch {
        return 'unknown';
    } finally {
        await page.close();
    }
})();

try {
    const sceneNames = values.scenes.split(',').filter((s) => SCENES[s]);
    for (const sceneName of sceneNames) {
        const definition = SCENES[sceneName];
        const page = await browser.newPage({ viewport: { width: 600, height: 600 } });
        try {
            const url = new URL(definition.url, values.url);
            await page.goto(url.href, { waitUntil: 'commit' });
            await page.waitForFunction(() => !!window.__WE3D_PERF__ && !!window.scene, {
                timeout: 30000,
            });
            for (let round = 0; round < roundCount; round++) {
                // 蛇形交替：偶数轮 ABCD，奇数轮 DCBA。
                const order = round % 2 === 0 ? MODES : [...MODES].reverse();
                for (const mode of order) {
                    const result = await sampleMode(page, definition, mode);
                    raw.push({ round: round + 1, ...result });
                    console.log(
                        `[${definition.label}] round ${round + 1} ${mode.name}: gpu=${result.samples.at(-1)?.gpuTotalMS}ms cpu=${result.samples.at(-1)?.cpuFrameMS}ms`,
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

const bySceneMode = {};
for (const row of raw) {
    const key = `${row.scene}::${row.mode}`;
    (bySceneMode[key] ??= []).push(...row.samples);
}
const summary = Object.fromEntries(
    Object.entries(bySceneMode).map(([key, rows]) => [key, summarizeMode(rows)]),
);

await writeFile(join(values.output, 'raw.json'), JSON.stringify({ adapter, raw }, null, 2));
await writeFile(join(values.output, 'summary.json'), JSON.stringify({ adapter, summary }, null, 2));
console.log(`\nDone. adapter=${adapter}, samples=${raw.length}, output=${values.output}`);
