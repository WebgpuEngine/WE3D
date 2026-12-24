import { describe, it, expect } from 'vitest';
import { GpuBufferStats } from './gpuBufferStats';
import { E_BOLBufferType } from '../bufferBlock/base';
import type { I_ResourcesGPUStats } from '../resources/gpu/resourcesGPU';

const resourcesStats = (): I_ResourcesGPUStats => ({
    assets: { size: 3, totalRefs: 4 },
    derived: {
        size: 5,
        totalRefs: 6,
        variants: {
            'variant-a': 2,
            'variant-b': 1,
        },
    },
    system: { size: 1, totalRefs: 1 },
});

describe('S6-1 GpuBufferStats 诊断字段', () => {
    it('缓存命中率与存活 variant 分布可观测', () => {
        const stats = new GpuBufferStats();
        stats.setResourceCacheStats(resourcesStats());
        stats.setCacheHitMiss(9, 1);

        const cache = stats.snapshot().diagnostics.cache;
        expect(cache.hits).toBe(9);
        expect(cache.misses).toBe(1);
        expect(cache.hitRate).toBeCloseTo(0.9, 6);
        expect(cache.variantCount).toBe(2);
        expect(cache.variantCounts['variant-a']).toBe(2);
        expect(cache.derivedSize).toBe(5);
        expect(cache.derivedRefs).toBe(6);
    });

    it('gltfPbr uniform 写入区分本帧与累计，beginFrame 只重置本帧', () => {
        const stats = new GpuBufferStats();
        stats.beginFrame();
        stats.addGltfPbrUniformWrite(800);
        stats.addGltfPbrUniformWrite(800);

        let gltfPbr = stats.snapshot().diagnostics.gltfPbr;
        expect(gltfPbr.uniformWriteCalls).toBe(2);
        expect(gltfPbr.uniformWriteBytes).toBe(1600);
        expect(gltfPbr.uniformWriteCallsTotal).toBe(2);
        expect(gltfPbr.uniformWriteBytesTotal).toBe(1600);

        stats.beginFrame();
        gltfPbr = stats.snapshot().diagnostics.gltfPbr;
        expect(gltfPbr.uniformWriteCalls).toBe(0);
        expect(gltfPbr.uniformWriteBytes).toBe(0);
        expect(gltfPbr.uniformWriteCallsTotal).toBe(2);
        expect(gltfPbr.uniformWriteBytesTotal).toBe(1600);
    });

    it('按材质实例统计 active texture slot 直方图', () => {
        const stats = new GpuBufferStats();
        const a = {};
        const b = {};
        stats.recordGltfPbrTextureSlots(a, ['baseColor', 'normal']);
        stats.recordGltfPbrTextureSlots(b, ['baseColor']);
        stats.recordGltfPbrTextureSlots(a, ['baseColor', 'normal', 'clearcoat']);

        const gltfPbr = stats.snapshot().diagnostics.gltfPbr;
        expect(gltfPbr.materialCount).toBe(2);
        expect(gltfPbr.textureSlotHistogram['3']).toBe(1);
        expect(gltfPbr.textureSlotHistogram['1']).toBe(1);
        expect(gltfPbr.slotEnabledCounts['baseColor']).toBe(2);
        expect(gltfPbr.slotEnabledCounts['clearcoat']).toBe(1);
    });

    it('reset 清空诊断累计状态', () => {
        const stats = new GpuBufferStats();
        stats.setResourceCacheStats(resourcesStats());
        stats.setCacheHitMiss(9, 1);
        stats.addGltfPbrUniformWrite(800);
        stats.recordGltfPbrTextureSlots({}, ['baseColor']);
        stats.reset();

        const snapshot = stats.snapshot();
        expect(snapshot.diagnostics.cache.hitRate).toBe(0);
        expect(snapshot.diagnostics.cache.variantCount).toBe(0);
        expect(snapshot.diagnostics.gltfPbr.uniformWriteCallsTotal).toBe(0);
        expect(snapshot.diagnostics.gltfPbr.materialCount).toBe(0);
    });
});

describe('GpuBufferStats · BOL used 统计', () => {
    it('分配增加 used 并减少 free，释放回补且不会出现负数', () => {
        const stats = new GpuBufferStats();
        stats.incBol(E_BOLBufferType.VS, 256);
        stats.incBolUsed(E_BOLBufferType.VS, 64);
        stats.incBolUsed(E_BOLBufferType.VS, 64);

        let entry = stats.snapshot().vram.bolByType.find((e) => e.type === E_BOLBufferType.VS)!;
        expect(entry.used).toBe(128);
        expect(entry.free).toBe(128);

        stats.decBolUsed(E_BOLBufferType.VS, 64);
        entry = stats.snapshot().vram.bolByType.find((e) => e.type === E_BOLBufferType.VS)!;
        expect(entry.used).toBe(64);
        expect(entry.free).toBe(192);

        stats.decBolUsed(E_BOLBufferType.VS, 1000);
        entry = stats.snapshot().vram.bolByType.find((e) => e.type === E_BOLBufferType.VS)!;
        expect(entry.used).toBe(0);
        expect(entry.free).toBe(256);
    });
});
