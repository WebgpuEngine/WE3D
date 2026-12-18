import { describe, it, expect } from 'vitest';
import { E_GpuPhase, gpuPhaseOfPass, aggregateGpuPhaseAvg } from './perfHarness';

describe('S8-4-a GPU 阶段归组', () => {
    it('pass 名映射到 5 个阶段，未知名归 presentation', () => {
        expect(gpuPhaseOfPass('depthPrepass')).toBe(E_GpuPhase.prepass);
        expect(gpuPhaseOfPass('forward')).toBe(E_GpuPhase.geometry);
        expect(gpuPhaseOfPass('clusteredForward')).toBe(E_GpuPhase.geometry);
        expect(gpuPhaseOfPass('MSAA')).toBe(E_GpuPhase.geometry);
        expect(gpuPhaseOfPass('shadowmapOpaque')).toBe(E_GpuPhase.geometry);
        expect(gpuPhaseOfPass('defer')).toBe(E_GpuPhase.lighting);
        expect(gpuPhaseOfPass('transparent')).toBe(E_GpuPhase.transparent);
        expect(gpuPhaseOfPass('shadowmapTransparent')).toBe(E_GpuPhase.transparent);
        expect(gpuPhaseOfPass('toneMapping')).toBe(E_GpuPhase.post);
        expect(gpuPhaseOfPass('postprocess')).toBe(E_GpuPhase.post);
        expect(gpuPhaseOfPass('compute')).toBe(E_GpuPhase.presentation);
        expect(gpuPhaseOfPass('unknown-pass')).toBe(E_GpuPhase.presentation);
    });

    it('phaseAvg 按阶段聚合，ratio 以已 stamp 总时长为分母', () => {
        const phases = aggregateGpuPhaseAvg(
            [
                { name: 'forward', avgMS: 3, samples: 10 },
                { name: 'MSAA', avgMS: 1, samples: 10 },
                { name: 'defer', avgMS: 4, samples: 10 },
                { name: 'toneMapping', avgMS: 2, samples: 10 },
            ],
            10,
        );
        expect(phases.find((p) => p.phase === E_GpuPhase.geometry)).toMatchObject({
            avgMS: 4,
            ratio: 0.4,
            samples: 20,
        });
        expect(phases.find((p) => p.phase === E_GpuPhase.lighting)).toMatchObject({
            avgMS: 4,
            ratio: 0.4,
            samples: 10,
        });
        expect(phases.find((p) => p.phase === E_GpuPhase.post)).toMatchObject({
            avgMS: 2,
            ratio: 0.2,
            samples: 10,
        });
    });

    it('totalAvgMS 为 0 时 ratio 全部为 0，不产生 NaN', () => {
        const phases = aggregateGpuPhaseAvg([{ name: 'forward', avgMS: 1, samples: 1 }], 0);
        expect(phases[0].ratio).toBe(0);
        expect(Number.isFinite(phases[0].ratio)).toBe(true);
    });
});
