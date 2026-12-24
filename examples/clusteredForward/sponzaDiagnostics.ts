import {
    GpuProfiler,
    PerfHarness,
    type I_GpuPassTiming,
    type PerspectiveCamera,
    type Scene,
} from '@we3d';

class DiagnosticsProfiler extends PerfHarness {
    private readonly timestamps: GpuProfiler;
    private stamped = false;
    readonly supported: boolean;
    enabled = true;

    constructor(device: GPUDevice) {
        super(device, { gpu: false, output: 'none' });
        this.timestamps = new GpuProfiler(device);
        this.supported = this.timestamps.enable();
    }

    beginFrame() {
        this.stamped = false;
        if (this.enabled) this.timestamps.beginFrame();
    }

    stampRenderPass<T extends GPURenderPassDescriptor>(descriptor: T, name: string): T {
        if (!this.enabled) return descriptor;
        const stamped = this.timestamps.stampRenderPass(descriptor, name);
        this.stamped ||= Boolean(stamped.timestampWrites);
        return stamped;
    }

    stampComputePass<T extends GPUComputePassDescriptor>(descriptor: T, name: string): T {
        if (!this.enabled) return descriptor;
        const stamped = this.timestamps.stampComputePass(descriptor, name);
        this.stamped ||= Boolean(stamped.timestampWrites);
        return stamped;
    }

    resolve(encoder: GPUCommandEncoder) {
        if (!this.enabled) return;
        this.timestamps.resolve(encoder);
    }

    async sample(): Promise<I_GpuPassTiming[] | null> {
        if (!this.enabled || !this.stamped) return null;
        const { passTimings } = await this.timestamps.read();
        return passTimings.length ? passTimings : null;
    }
}

async function readBuffer(
    device: GPUDevice,
    size: number,
    copy: (encoder: GPUCommandEncoder, target: GPUBuffer) => void,
): Promise<ArrayBuffer> {
    const target = device.createBuffer({
        size,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    try {
        const encoder = device.createCommandEncoder();
        copy(encoder, target);
        device.queue.submit([encoder.finish()]);
        await target.mapAsync(GPUMapMode.READ);
        return target.getMappedRange().slice(0);
    } finally {
        target.destroy();
    }
}

type ClusterStats = {
    fallback: boolean;
    clusters: number;
    average: number;
    max: number;
    saturated: number;
    global: number;
};

export function createClusterDiagnostics(scene: Scene, camera: PerspectiveCamera, output: HTMLElement) {
    const profiler = new DiagnosticsProfiler(scene.device);
    scene.perfHarness = profiler;
    scene.clusterLightManager.diagnostics = true;

    let cpuBuildMS = 0;
    let enabled = true;
    const originalUpdate = scene.clusterLightManager.update.bind(scene.clusterLightManager);
    scene.clusterLightManager.update = () => {
        if (!enabled) {
            originalUpdate();
            return;
        }
        const start = performance.now();
        originalUpdate();
        cpuBuildMS = performance.now() - start;
    };

    async function readClusterStats(): Promise<ClusterStats> {
        const frame = scene.clusterLightManager.getFrame(camera.UUID);
        if (!frame) {
            return { fallback: true, clusters: 0, average: 0, max: 0, saturated: 0, global: 0 };
        }
        const words = new Uint32Array(
            await readBuffer(scene.device, frame.buffer.size, (encoder, target) =>
                encoder.copyBufferToBuffer(frame.buffer, 0, target, 0, target.size)),
        );
        if (words.length < 16 || (words[10] & 1) !== 0) {
            return { fallback: true, clusters: 0, average: 0, max: 0, saturated: 0, global: 0 };
        }
        const clusters = words[9];
        const recordBase = words[15];
        const capacity = clusters > 1 ? words[recordBase + 2] - words[recordBase] : 0;
        let sum = 0;
        let max = 0;
        let saturated = 0;
        for (let i = 0; i < clusters; i++) {
            const count = words[recordBase + i * 2 + 1];
            if (capacity > 0 && count === capacity) saturated++;
            sum += count;
            max = Math.max(max, count);
        }
        return {
            fallback: false,
            clusters,
            average: clusters ? sum / clusters : 0,
            max,
            saturated,
            global: words[14],
        };
    }

    let pending = false;
    return {
        beginFrame: () => profiler.beginFrame(),
        supported: profiler.supported,
        setEnabled(next: boolean) {
            enabled = next;
            profiler.enabled = next;
            output.hidden = !next;
        },
        async refresh() {
            if (!enabled || pending) return;
            pending = true;
            try {
                if (scene.renderMode !== 'clusteredForward') {
                    output.textContent = 'forward：每像素全灯';
                    return;
                }
                const [passes, stats] = await Promise.all([profiler.sample(), readClusterStats()]);
                const buildCount = scene.clusterLightManager.getFrame(camera.UUID)?.buildCount ?? 0;
                const computeMS = passes?.find(({ name }) => name === 'compute')?.ms;
                const lines = stats.fallback
                    ? ['簇表回退：每像素全灯']
                    : [
                          `簇 ${stats.clusters} · 平均/最大灯 ${stats.average.toFixed(1)}/${stats.max} · 满簇 ${stats.saturated}`,
                          `全局灯 ${stats.global} · 灯总数 ${scene.lightsManager.getLightNumbers()}`,
                      ];
                lines.push(
                    `CPU 建表 ${cpuBuildMS.toFixed(2)}ms · GPU compute ${computeMS === undefined ? 'n/a' : `${computeMS.toFixed(2)}ms`} · 重建 ${buildCount}`,
                );
                if (!profiler.supported) lines.push('timestamp-query 不支持，GPU compute 显示为 n/a');
                output.textContent = lines.join('\n');
            } catch (error) {
                output.textContent = `簇诊断失败：${String(error)}`;
            } finally {
                pending = false;
            }
        },
    };
}
