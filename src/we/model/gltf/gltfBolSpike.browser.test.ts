import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest';
import { GltfDataAtTransform } from './gltfTransformLoaders';
import { E_accessorUseFor } from './base';
import { collectStaticJobs, packStaticJobs } from '../../export/gltfStaticBol';
import { gpuBufferStats } from '../../core/profile/gpuBufferStats';
import { E_BOLBufferType } from '../../core/bufferBlock/base';
import { BlockPointerCoordinator } from '../../core/bufferBlock/BPC';
import { MemoryBlockManager } from '../../core/bufferBlock/MBM';
import { Clock } from '../../core/scene/clock';
import type { Scene } from '../../core/scene/scene';

const MODEL_URL = '/models/gltf/model/Fox/glTF-Binary/Fox.glb';

interface T_BundleLike {
    buffer: GPUBuffer;
    byteSize?: number;
    count: number;
}

function makeSpikeBPC(device: GPUDevice): {
    bpc: BlockPointerCoordinator;
    scene: Scene;
} {
    const clock = new Clock();
    const size = 256;
    const configBOL = {
        updateStrideSize: {
            [E_BOLBufferType.VS]: 64,
            [E_BOLBufferType.dynamicVS]: 64,
            [E_BOLBufferType.uniform]: 256,
            [E_BOLBufferType.storage]: 64,
        },
        size: {
            [E_BOLBufferType.VS]: size,
            [E_BOLBufferType.dynamicVS]: size,
            [E_BOLBufferType.uniform]: size,
            [E_BOLBufferType.storage]: size,
        },
        rebuildPecent: {
            [E_BOLBufferType.VS]: 0.5,
            [E_BOLBufferType.dynamicVS]: 0.5,
            [E_BOLBufferType.uniform]: 0.5,
            [E_BOLBufferType.storage]: 0.5,
        },
    };
    const scene = {
        device,
        clock,
        configBOL,
        memoryBlockManager: undefined as unknown as MemoryBlockManager,
    } as unknown as Scene;
    const mbm = new MemoryBlockManager(scene);
    scene.memoryBlockManager = mbm;
    return { bpc: new BlockPointerCoordinator(scene), scene };
}

function firstMismatch(a: Uint8Array, b: Uint8Array, byteLength: number): number {
    for (let i = 0; i < byteLength; i++) {
        if (a[i] !== b[i]) return i;
    }
    return -1;
}

function usedOfStatic(): number {
    return (
        gpuBufferStats
            .snapshot()
            .vram.bolByType.find((entry) => entry.type === E_BOLBufferType.static)?.used ?? 0
    );
}

describe('S7-0 · 单静态 glTF 灌入 static BOL', () => {
    let device: GPUDevice;

    beforeAll(async () => {
        const adapter = await navigator.gpu.requestAdapter();
        if (!adapter) throw new Error('WebGPU adapter 不可用');
        device = await adapter.requestDevice();
    });

    afterEach(() => {
        gpuBufferStats.reset();
        vi.restoreAllMocks();
    });

    it('fox_glb 全 accessor 逐字节等价，buffer 数 / 写调用 / used 达到 D5 口径', async () => {
        const loader = new GltfDataAtTransform(MODEL_URL, device);
        await loader.init();
        const jobs = collectStaticJobs(loader);
        expect(jobs.length, '代表性模型至少 3 个唯一 accessor').toBeGreaterThanOrEqual(3);

        // ---- 基线：createGPUBuffer → 独立 GPUBuffer ----
        gpuBufferStats.reset();
        const baselineWriteSpy = vi.spyOn(device.queue, 'writeBuffer');
        const baselineT0 = performance.now();
        const bundles: T_BundleLike[] = [];
        for (const job of jobs) {
            const bundle = (await loader.generateAccessor(
                job.accessorID,
                job.semantic,
                job.useFor,
            )) as T_BundleLike;
            expect(bundle.byteSize ?? 0, `${job.key} byteSize`).toBe(job.logicalBytes);
            bundles.push(bundle);
        }
        const baselinePrepMS = performance.now() - baselineT0;
        const baselineWriteCalls = baselineWriteSpy.mock.calls.length;
        const baseline = gpuBufferStats.snapshot();
        baselineWriteSpy.mockRestore();
        for (const bundle of bundles) bundle.buffer.destroy();

        expect(baseline.bufferCount.gltf, '基线独立 buffer 数').toBe(jobs.length);
        expect(baselineWriteCalls, '基线逐 accessor 上传次数').toBe(jobs.length);

        // ---- spike：按用途打包灌入 static BOL（无索引模型只建顶点块）----
        gpuBufferStats.reset();
        const { bpc, scene } = makeSpikeBPC(device);
        const afterBPC = gpuBufferStats.snapshot();
        const bolWriteSpy = vi.spyOn(device.queue, 'writeBuffer');
        const bolT0 = performance.now();
        const vertexPack = packStaticJobs(
            jobs.filter((job) => job.useFor === E_accessorUseFor.vertex),
        );
        const indexPack = packStaticJobs(
            jobs.filter((job) => job.useFor !== E_accessorUseFor.vertex),
        );
        const packs = [vertexPack, indexPack].filter((pack) => pack.jobs.length > 0);
        const blocks = packs.map((pack) => ({
            pack,
            bol: bpc.createBOL({
                name:
                    pack.jobs[0].useFor === E_accessorUseFor.vertex ? 's7-0-vertex' : 's7-0-index',
                size: Math.max(64 * 1024, pack.packed.byteLength),
                type: E_BOLBufferType.static,
                id: -1,
                data: { buffer: pack.packed.buffer as ArrayBuffer },
            }),
        }));
        const bolWriteCalls = bolWriteSpy.mock.calls.length;
        const bolPrepMS = performance.now() - bolT0;
        const afterPack = gpuBufferStats.snapshot();
        bolWriteSpy.mockRestore();

        let mismatches = 0;
        let pointerID = 1;
        for (const { pack, bol } of blocks) {
            for (const job of pack.jobs) {
                const entry = pack.entries.get(job.key)!;
                const info = bol.allocatePointer(pointerID++, entry.byteLength);
                expect(info.offset, `${job.key} offset`).toBe(entry.offset);
                const actual = new Uint8Array(
                    pack.packed.buffer as ArrayBuffer,
                    info.offset,
                    job.logicalBytes,
                );
                const mismatch = firstMismatch(actual, job.source, job.logicalBytes);
                if (mismatch >= 0) mismatches++;
                expect(mismatch, `${job.key} 首处不匹配下标`).toBe(-1);
            }
        }
        const usedAfterPack = usedOfStatic();
        const baselineAllocBytes = jobs.reduce((sum, job) => sum + job.alignedBytes, 0);
        const bolBlockCount = afterPack.bufferCount.bol - afterBPC.bufferCount.bol;

        // ---- 稳态：static 块建后不更新 ----
        gpuBufferStats.beginFrame();
        const steadySpy = vi.spyOn(device.queue, 'writeBuffer');
        for (let frame = 0; frame < 30; frame++) {
            for (const { bol } of blocks) {
                expect(bol.checkUpdate()).toBe(false);
                bol.update(scene.clock);
            }
        }
        const steadyWriteCalls = steadySpy.mock.calls.length;
        const steady = gpuBufferStats.snapshot();
        steadySpy.mockRestore();

        console.log(
            `[S7-0] model=Fox.glb accessors=${jobs.length} baselineGltfCount=${baseline.bufferCount.gltf} bolCountDelta=${bolBlockCount}`,
        );
        console.log(
            `[S7-0] writeCalls baseline=${baselineWriteCalls} bol=${bolWriteCalls} prepMS baseline=${baselinePrepMS.toFixed(3)} bol=${bolPrepMS.toFixed(3)}`,
        );
        console.log(
            `[S7-0] baselineAllocBytes=${baselineAllocBytes} bolUsedBytes=${usedAfterPack} bolTotal=${afterPack.vram.bolTotal}`,
        );
        console.log(
            `[S7-0] steady30 writeCalls=${steadyWriteCalls} gpuUploadBytes=${steady.gpu.uploadBytes} cpuWriteBytes=${steady.cpu.writeBytes}`,
        );
        console.log(`[S7-0] byteCompare mismatches=${mismatches}`);

        expect(mismatches).toBe(0);
        expect(bolBlockCount).toBe(blocks.length);
        expect(afterPack.bufferCount.gltf - afterBPC.bufferCount.gltf).toBe(0);
        expect(jobs.length / bolBlockCount).toBeGreaterThanOrEqual(2);
        expect(bolWriteCalls).toBe(blocks.length);
        expect(bolWriteCalls / baselineWriteCalls).toBeLessThanOrEqual(0.5);
        expect(usedAfterPack).toBe(baselineAllocBytes);
        expect(steadyWriteCalls).toBe(0);
        expect(steady.gpu.uploadBytes).toBe(0);
        expect(steady.gpu.uploadCalls).toBe(0);
        expect(steady.cpu.writeBytes).toBe(0);
        expect(steady.cpu.writeCalls).toBe(0);

        for (const { bol } of blocks) bol.gpuBuffer.destroy();
    });
});
