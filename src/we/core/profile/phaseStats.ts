/**
 * S8-4-a · CPU 分阶段耗时采集器（进程内，非公共 API）。
 *
 * 职责：把 Scene 主循环（scene.ts:861-883）各阶段耗时以零渲染副作用的方式记录，
 * 供 PerfHarness 报告输出；不设阈值，只产出可复现的度量。
 *
 * 设计约束：
 * 1、调用点用 1:1 行替换 wrap()/wrapAsync() 包裹既有调用，scene.ts 净增 0 行
 *    （该文件 999 行，check-code-quality 的 giantFiles 门禁为 >1000 失败）；
 * 2、frameStats.beginFrame()/endFrame() 内部联动本采集器，调用点无需增行；
 * 3、未启用 PerfHarness 时 wrap 仍会计时（纯 performance.now，开销可忽略）。
 */

/** S8-4-a：CPU 主循环阶段。 */
export enum E_FramePhase {
    clock = 'clock',
    beforeUpdate = 'beforeUpdate',
    pickup = 'pickup',
    update = 'update',
    afterUpdate = 'afterUpdate',
    beforeRender = 'beforeRender',
    render = 'render',
    afterRender = 'afterRender',
    gbufferVis = 'gbufferVisualize',
    toSurface = 'toSurface',
    cleanup = 'cleanup',
}

/** 单阶段的耗时（毫秒）。 */
export interface I_PhaseTiming {
    name: E_FramePhase;
    ms: number;
}

/** 阶段报告：latest 为最近一帧原样记录，average 为窗口内按阶段算术平均。 */
export interface I_PhaseStatsReport {
    latest: I_PhaseTiming[];
    average: I_PhaseTiming[];
    sampleCount: number;
}

const MAX_HISTORY = 120;

/** 单帧阶段记录：按阶段名存耗时。 */
interface I_PhaseFrame {
    frame: number;
    timings: I_PhaseTiming[];
}

export class PhaseStats {
    private current: I_PhaseFrame = { frame: 0, timings: [] };
    private history: I_PhaseFrame[] = [];

    /** 帧开始：清空本帧阶段记录。frame 来自 Clock.frame。 */
    beginFrame(frame: number): void {
        this.current = { frame, timings: [] };
    }

    /** 帧结束：把本帧阶段记录入历史。 */
    endFrame(): void {
        this.history.push({ frame: this.current.frame, timings: [...this.current.timings] });
        if (this.history.length > MAX_HISTORY) this.history.shift();
    }

    /** 同步阶段夹逼：记录耗时并原样返回 fn 结果；fn 抛错时仍记录后向外抛。 */
    wrap<T>(name: E_FramePhase, fn: () => T): T {
        const start = performance.now();
        try {
            return fn();
        } finally {
            this.record(name, start);
        }
    }

    /** 异步阶段夹逼：await fn 后记录耗时并原样返回结果。 */
    async wrapA<T>(name: E_FramePhase, fn: () => Promise<T>): Promise<T> {
        const start = performance.now();
        try {
            return await fn();
        } finally {
            this.record(name, start);
        }
    }

    /** 取最近 N 帧的阶段报告。 */
    report(lastN: number = 10): I_PhaseStatsReport {
        const samples = this.history.slice(-Math.max(1, lastN));
        const latest = samples.length ? [...samples[samples.length - 1].timings] : [];
        const acc = new Map<E_FramePhase, { sum: number; count: number }>();
        for (const sample of samples) {
            for (const item of sample.timings) {
                const entry = acc.get(item.name) ?? { sum: 0, count: 0 };
                entry.sum += item.ms;
                entry.count += 1;
                acc.set(item.name, entry);
            }
        }
        const average: I_PhaseTiming[] = [...acc.entries()].map(([name, entry]) => ({
            name,
            ms: entry.sum / entry.count,
        }));
        return { latest, average, sampleCount: samples.length };
    }

    /** 清空历史与当前帧（测试与 harness 用）。 */
    reset(): void {
        this.current = { frame: 0, timings: [] };
        this.history = [];
    }

    private record(name: E_FramePhase, start: number): void {
        const raw = performance.now() - start;
        this.current.timings.push({ name, ms: Number.isFinite(raw) ? Math.max(0, raw) : 0 });
    }
}

/** 进程内单例：生产代码在计数点直接引用。 */
export const phaseStats = new PhaseStats();
