/**
 * S0 · perf-harness 主控（进程内，非公共 API）。
 *
 * 组合三个采集器：
 *   - FrameStats（render.cpu）
 *   - GpuProfiler（render.gpu，timestamp-query）
 *   - GpuBufferStats（nonRender，显存 / 上传 / CPU 写入）
 *
 * 设计约束：
 * 1、`enabled=false` 时不创建 PerfHarness，链路里 `scene.perfHarness?.xxx` 全部短路；
 * 2、CPU / nonRender 采集为整数自增，零渲染副作用；GPU 采集仅在显式 enable 且
 *    device 支持 'timestamp-query' 时注入 timestampWrites；
 * 3、GpuProfiler 采用双缓冲连续采样：帧末只发起读回不等待，通过 sampleVersion
 *    消费已完成的采样，避免阻塞 requestAnimationFrame。
 */
import { frameStats, I_FrameStatsReport, I_PhaseStatsReport } from './frameStats';
import { GpuProfiler, I_GpuPassTiming } from './gpuProfiler';
import { gpuBufferStats, I_GpuBufferStats } from './gpuBufferStats';

/** S8-4-a：GPU pass 归组阶段。 */
export enum E_GpuPhase {
    /** S8-6：depth-only 预通道，独立归组便于 prepass 开/关 A/B 对照。 */
    prepass = 'prepass',
    geometry = 'geometry',
    lighting = 'lighting',
    transparent = 'transparent',
    post = 'post',
    presentation = 'presentation',
}

/** S8-4-a：阶段平均耗时与占比。 */
export interface I_GpuPhaseAvg {
    phase: E_GpuPhase;
    avgMS: number;
    ratio: number;
    samples: number;
}

/** S8-4-a：按 E_GpuPhase 归组 passAvg，ratio 以已 stamp 总时长为分母（纯函数）。 */
export function aggregateGpuPhaseAvg(
    passAvg: { name: string; avgMS: number; samples: number }[],
    totalAvgMS: number,
): I_GpuPhaseAvg[] {
    const map = new Map<E_GpuPhase, { sum: number; samples: number }>();
    for (const pass of passAvg) {
        const phase = gpuPhaseOfPass(pass.name);
        const acc = map.get(phase) ?? { sum: 0, samples: 0 };
        acc.sum += pass.avgMS;
        acc.samples += pass.samples;
        map.set(phase, acc);
    }
    return [...map.entries()].map(([phase, acc]) => ({
        phase,
        avgMS: acc.sum,
        ratio: totalAvgMS > 0 ? acc.sum / totalAvgMS : 0,
        samples: acc.samples,
    }));
}

/** S8-4-a：pass 名 → 阶段映射；未知名归 presentation。 */
export function gpuPhaseOfPass(name: string): E_GpuPhase {
    if (name === 'depthPrepass') return E_GpuPhase.prepass;
    if (
        name === 'forward' ||
        name === 'clusteredForward' ||
        name === 'MSAA' ||
        name === 'shadowmapOpaque'
    )
        return E_GpuPhase.geometry;
    if (name === 'defer') return E_GpuPhase.lighting;
    if (name === 'transparent' || name === 'shadowmapTransparent') return E_GpuPhase.transparent;
    if (name === 'toneMapping' || name === 'postprocess') return E_GpuPhase.post;
    return E_GpuPhase.presentation;
}

export interface IV_PerfHarnessOptions {
    /** 总开关，默认 false。true 时才创建 PerfHarness。 */
    enabled?: boolean;
    /** 是否启用 GPU timestamp 采样，默认 true（不支持时自动降级）。 */
    gpu?: boolean;
    /** GPU querySet 容量（每个 pass 占 2 个 query），默认 32。 */
    maxPass?: number;
    /** 报告窗口帧数，默认 60。 */
    sampleFrames?: number;
    /** 输出方式，默认 'console'。 */
    output?: 'console' | 'callback' | 'none';
    /** output === 'callback' 时的回调。 */
    onReport?: (report: I_PerfHarnessReport) => void;
    /** 是否挂到 window.__WE3D_PERF__，默认 false。 */
    exposeGlobal?: boolean;
    /** S8-4-a：是否启用 canvas copy 墙钟残差估算，默认 false。 */
    copyProbe?: boolean;
    /** S8-4-a：copy 残差探针间隔帧数，默认 60。 */
    copyProbeInterval?: number;
}

export interface I_PerfHarnessReport {
    meta: {
        frame: number;
        sampleCount: number;
        gpuSupported: boolean;
        gpuEnabled: boolean;
    };
    render: {
        cpu: I_FrameStatsReport & { phases: I_PhaseStatsReport };
        gpu: {
            passAvg: { name: string; avgMS: number; samples: number }[];
            /** S8-4-a：按阶段归组的平均耗时与占比（含未 stamp 的 copy 不在此列）。 */
            phaseAvg: I_GpuPhaseAvg[];
            /** 已 stamp pass 之和（原 totalAvgMS 语义）。 */
            totalAvgMS: number;
            stampedTotalAvgMS: number;
            /** S8-4-a：canvas copy 墙钟残差估算（非 timestamp，copyProbe 开启时才有值）。 */
            copyResidualMS?: number;
            lastPassTimings: I_GpuPassTiming[];
        };
    };
    nonRender: I_GpuBufferStats;
}

declare global {
    interface Window {
        __WE3D_PERF__?: I_PerfHarnessReport;
    }
}

/** 当前活跃的 PerfHarness：命令类（无 scene 引用）通过它做 stamp 注入。 */
let activePerfHarness: PerfHarness | null = null;

function setActive(harness: PerfHarness): void {
    activePerfHarness = harness;
}

export function getActivePerfHarness(): PerfHarness | null {
    return activePerfHarness;
}

export class PerfHarness {
    private readonly device: GPUDevice;
    private readonly options: Required<Omit<IV_PerfHarnessOptions, 'onReport'>> & {
        onReport?: (report: I_PerfHarnessReport) => void;
    };
    private readonly profiler: GpuProfiler;
    private gpuEnabled = false;

    private gpuHistory: I_GpuPassTiming[][] = [];
    private totalHistory: number[] = [];
    private lastPassTimings: I_GpuPassTiming[] = [];
    private lastGpuSampleVersion = 0;
    private frameCount = 0;
    private lastReportValue: I_PerfHarnessReport | null = null;
    /** S8-4-a：canvas copy 墙钟残差样本（毫秒，仅 copyProbe 开启时填充）。 */
    private copyResidualHistory: number[] = [];

    constructor(device: GPUDevice, options: IV_PerfHarnessOptions = {}) {
        this.device = device;
        this.options = {
            enabled: options.enabled ?? false,
            gpu: options.gpu ?? true,
            maxPass: options.maxPass ?? 32,
            sampleFrames: options.sampleFrames ?? 60,
            output: options.output ?? 'console',
            exposeGlobal: options.exposeGlobal ?? false,
            copyProbe: options.copyProbe ?? false,
            copyProbeInterval: Math.max(1, options.copyProbeInterval ?? 60),
            onReport: options.onReport,
        };
        this.profiler = new GpuProfiler(device, { maxPass: this.options.maxPass });

        if (this.options.gpu) {
            this.gpuEnabled = this.profiler.enable();
        }
        setActive(this);
    }

    /** 帧开始：清空 pass 记录。 */
    beginFrame(): void {
        this.profiler.beginFrame();
    }

    /** 给 render pass 描述符注入 timestampWrites（未启用时原样返回）。 */
    stampRenderPass<T extends GPURenderPassDescriptor>(descriptor: T, name: string): T {
        return this.profiler.stampRenderPass(descriptor, name);
    }

    /** 同上，用于 compute pass。 */
    stampComputePass<T extends GPUComputePassDescriptor>(descriptor: T, name: string): T {
        return this.profiler.stampComputePass(descriptor, name);
    }

    /** 在 commandEncoder.finish() 之前调用：解析 query 到可读 buffer。 */
    resolve(encoder: GPUCommandEncoder): void {
        this.profiler.resolve(encoder);
    }

    /**
     * 帧结束：发起本帧 GPU 读回（不等待，避免阻塞 requestAnimationFrame），
     * 只在出现新采样版本时消费一次，并在窗口到点后 emit 报告。
     */
    async collect(): Promise<void> {
        if (this.gpuEnabled) {
            void this.profiler.read();
            const version = this.profiler.sampleVersion;
            if (version > this.lastGpuSampleVersion) {
                this.lastGpuSampleVersion = version;
                const gpuReport = this.profiler.report();
                if (gpuReport.passTimings.length > 0) {
                    this.lastPassTimings = gpuReport.passTimings;
                    this.gpuHistory.push(gpuReport.passTimings);
                    this.totalHistory.push(gpuReport.totalMS);
                }
            }
        }
        this.frameCount += 1;
        // S8-4-a：低频墙钟探针（不阻塞 rAF），估算未 stamp 的 canvas copy 等残余耗时。
        if (
            this.options.copyProbe &&
            this.gpuEnabled &&
            this.frameCount % this.options.copyProbeInterval === 0
        ) {
            void this.probeCopyResidual();
        }
        if (this.frameCount >= this.options.sampleFrames) {
            const report = this.report();
            this.lastReportValue = report;
            this.emit(report);
            this.resetWindow();
        }
    }

    /** 生成当前聚合报告。 */
    report(): I_PerfHarnessReport {
        const cpu = frameStats.report(this.options.sampleFrames);
        gpuBufferStats.setCacheHitMiss(cpu.average.cacheHits, cpu.average.cacheMisses);
        const passAvg = this.aggregatePassAvg();
        const totalAvgMS = this.totalHistory.length
            ? this.totalHistory.reduce((a, b) => a + b, 0) / this.totalHistory.length
            : 0;
        const copyResidualMS = this.copyResidualHistory.length
            ? this.median(this.copyResidualHistory)
            : undefined;
        return {
            meta: {
                frame: cpu.latest.frame,
                sampleCount: cpu.sampleCount,
                gpuSupported: this.profiler.isSupported(),
                gpuEnabled: this.gpuEnabled,
            },
            render: {
                cpu: { ...cpu, phases: frameStats.phaseReport(this.options.sampleFrames) },
                gpu: {
                    passAvg,
                    phaseAvg: aggregateGpuPhaseAvg(passAvg, totalAvgMS),
                    totalAvgMS,
                    stampedTotalAvgMS: totalAvgMS,
                    ...(copyResidualMS === undefined ? {} : { copyResidualMS }),
                    lastPassTimings: [...this.lastPassTimings],
                },
            },
            nonRender: gpuBufferStats.snapshot(),
        };
    }

    get lastReport(): I_PerfHarnessReport | null {
        return this.lastReportValue;
    }

    destroy(): void {
        this.profiler.destroy();
        if (activePerfHarness === this) activePerfHarness = null;
    }

    private aggregatePassAvg(): { name: string; avgMS: number; samples: number }[] {
        const map = new Map<string, { sum: number; count: number }>();
        for (const timings of this.gpuHistory) {
            for (const t of timings) {
                const acc = map.get(t.name) ?? { sum: 0, count: 0 };
                acc.sum += t.ms;
                acc.count += 1;
                map.set(t.name, acc);
            }
        }
        return [...map.entries()].map(([name, acc]) => ({
            name,
            avgMS: acc.sum / acc.count,
            samples: acc.count,
        }));
    }

    /** S8-4-a：低频墙钟探针，估算未 stamp 的 canvas copy 等残余耗时。 */
    private async probeCopyResidual(): Promise<void> {
        const start = performance.now();
        await this.device.queue.onSubmittedWorkDone();
        const wall = performance.now() - start;
        const stamped = this.totalHistory.length
            ? this.totalHistory[this.totalHistory.length - 1]
            : 0;
        const residual = wall - stamped;
        // 只接受合理的有限值（<100ms 视为探针正常，避免阻塞/后台标签页污染）。
        if (Number.isFinite(residual) && residual >= 0 && residual < 100) {
            this.copyResidualHistory.push(residual);
            if (this.copyResidualHistory.length > 120) this.copyResidualHistory.shift();
        }
    }

    private median(values: number[]): number {
        const sorted = [...values].sort((a, b) => a - b);
        const mid = Math.floor(sorted.length / 2);
        return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
    }

    private resetWindow(): void {
        this.frameCount = 0;
        this.gpuHistory = [];
        this.totalHistory = [];
        this.lastPassTimings = [];
    }

    private emit(report: I_PerfHarnessReport): void {
        if (this.options.output === 'console') {
            this.emitConsole(report);
        }
        if (this.options.output === 'callback' && this.options.onReport) {
            this.options.onReport(report);
        }
        if (this.options.exposeGlobal) {
            window.__WE3D_PERF__ = report;
        }
    }

    private emitConsole(report: I_PerfHarnessReport): void {
        console.group('[WE3D perf-harness]');
        console.log(
            `frame=${report.meta.frame} sampleCount=${report.meta.sampleCount} gpu=${report.meta.gpuSupported}/${report.meta.gpuEnabled}`,
        );
        console.group('render.cpu (average)');
        console.table(report.render.cpu.average);
        console.groupEnd();
        console.group('render.cpu.phases (average)');
        console.table(report.render.cpu.phases.average);
        console.groupEnd();
        console.group('render.gpu.passAvg');
        console.table(report.render.gpu.passAvg);
        console.groupEnd();
        console.group('render.gpu.phaseAvg');
        console.table(report.render.gpu.phaseAvg);
        console.groupEnd();
        console.log('render.gpu.totalAvgMS =', report.render.gpu.totalAvgMS);
        if (report.render.gpu.copyResidualMS !== undefined) {
            console.log(
                'render.gpu.copyResidualMS (墙钟估算，非 timestamp) =',
                report.render.gpu.copyResidualMS,
            );
        }
        console.group('nonRender');
        console.table(report.nonRender.cpu);
        console.table(report.nonRender.gpu);
        console.table(report.nonRender.vram.bolByType);
        console.table(report.nonRender.bufferCount);
        console.table(report.nonRender.diagnostics.cache);
        console.table(report.nonRender.diagnostics.gltfPbr);
        console.groupEnd();
        console.groupEnd();
    }
}
