import { describe, it, expect, beforeEach } from 'vitest';
import { PhaseStats, E_FramePhase } from './phaseStats';

describe('S8-4-a PhaseStats（CPU 分阶段耗时）', () => {
    let stats: PhaseStats;

    beforeEach(() => {
        stats = new PhaseStats();
    });

    it('wrap 同步夹逼：原样返回结果并记录耗时', () => {
        stats.beginFrame(1);
        const value = stats.wrap(E_FramePhase.render, () => 42);
        stats.endFrame();
        expect(value).toBe(42);
        const report = stats.report(1);
        expect(report.latest).toHaveLength(1);
        expect(report.latest[0].name).toBe(E_FramePhase.render);
        expect(report.latest[0].ms).toBeGreaterThanOrEqual(0);
    });

    it('wrap 在 fn 抛错时仍记录阶段后向外抛', () => {
        stats.beginFrame(1);
        expect(() =>
            stats.wrap(E_FramePhase.update, () => {
                throw new Error('boom');
            }),
        ).toThrow('boom');
        stats.endFrame();
        expect(stats.report(1).latest[0].name).toBe(E_FramePhase.update);
    });

    it('wrapA 异步夹逼：await 后返回结果并记录耗时', async () => {
        stats.beginFrame(1);
        const value = await stats.wrapA(E_FramePhase.toSurface, async () => {
            await Promise.resolve();
            return 'ok';
        });
        stats.endFrame();
        expect(value).toBe('ok');
        expect(stats.report(1).latest[0].name).toBe(E_FramePhase.toSurface);
    });

    it('同阶段多帧进入 average，按帧 latest 独立', () => {
        for (let f = 1; f <= 2; f++) {
            stats.beginFrame(f);
            stats.wrap(E_FramePhase.update, () => undefined);
            stats.endFrame();
        }
        const report = stats.report(2);
        expect(report.sampleCount).toBe(2);
        expect(report.latest).toHaveLength(1);
        expect(report.average).toHaveLength(1);
        expect(report.average[0].name).toBe(E_FramePhase.update);
    });

    it('reset 清空历史与当前帧', () => {
        stats.beginFrame(1);
        stats.wrap(E_FramePhase.render, () => undefined);
        stats.endFrame();
        stats.reset();
        expect(stats.report(1).sampleCount).toBe(0);
        expect(stats.report(1).latest).toEqual([]);
    });

    it('11 个阶段枚举齐全', () => {
        expect(Object.values(E_FramePhase)).toEqual([
            'clock',
            'beforeUpdate',
            'pickup',
            'update',
            'afterUpdate',
            'beforeRender',
            'render',
            'afterRender',
            'gbufferVisualize',
            'toSurface',
            'cleanup',
        ]);
        expect(E_FramePhase.gbufferVis).toBe('gbufferVisualize');
    });
});
