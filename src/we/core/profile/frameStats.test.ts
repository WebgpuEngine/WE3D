import { describe, it, expect, beforeEach } from 'vitest';
import { FrameStats } from './frameStats';

describe('S0-A2 FrameStats（CPU/DC 统计）', () => {
    let stats: FrameStats;

    beforeEach(() => {
        stats = new FrameStats();
    });

    it('beginFrame 重置本帧计数，endFrame 记录 CPU 帧耗时', () => {
        stats.beginFrame(7);
        stats.incDrawcall();
        stats.incDrawcall(2);
        stats.endFrame(12.5);

        const snap = stats.snapshot();
        expect(snap.frame).toBe(7);
        expect(snap.drawcalls).toBe(3);
        expect(snap.cpuFrameMS).toBe(12.5);

        stats.beginFrame(8);
        expect(stats.snapshot().drawcalls).toBe(0);
        expect(stats.snapshot().frame).toBe(8);
    });

    it('缓存命中/未命中与 MD5 次数按帧累计', () => {
        stats.beginFrame(1);
        stats.incCacheHit();
        stats.incCacheHit();
        stats.incCacheMiss();
        stats.incWGSLMD5();
        stats.incWGSLMD5();
        stats.incWGSLMD5();
        stats.endFrame(1);

        const snap = stats.snapshot();
        expect(snap.cacheHits).toBe(2);
        expect(snap.cacheMisses).toBe(1);
        expect(snap.wgslMD5Count).toBe(3);
    });

    it('compute dispatch 与 uniform 上传字节统计', () => {
        stats.beginFrame(1);
        stats.incComputeDispatch();
        stats.addLightsUploadBytes(640);
        stats.addShadowUploadBytes(320);
        stats.addLightsUploadBytes(64);
        stats.endFrame(1);

        const snap = stats.snapshot();
        expect(snap.computeDispatches).toBe(1);
        expect(snap.lightsUploadBytes).toBe(704);
        expect(snap.shadowUploadBytes).toBe(320);
    });

    it('report 给出最近 N 帧平均，无通过阈值语义', () => {
        for (let f = 1; f <= 3; f++) {
            stats.beginFrame(f);
            stats.incDrawcall(f);
            stats.endFrame(f * 2);
        }
        const r = stats.report(3);
        expect(r.sampleCount).toBe(3);
        expect(r.latest.drawcalls).toBe(3);
        expect(r.average.drawcalls).toBe(2);
        expect(r.average.cpuFrameMS).toBe(4);
    });

    it('S8 计数字段默认 0，inc* 累加且负数被夹紧', () => {
        stats.beginFrame(1);
        const defaultSnap = stats.snapshot();
        expect(defaultSnap.visibleInstances).toBe(0);
        expect(defaultSnap.culledInstances).toBe(0);
        expect(defaultSnap.sortedCommands).toBe(0);
        expect(defaultSnap.pipelineSwitches).toBe(0);

        stats.incVisible(3);
        stats.incCulled();
        stats.incCulled(2);
        stats.incSorted(5);
        stats.incPipelineSwitch(4);
        stats.incVisible(-1);
        stats.incCulled(-3);
        stats.incSorted(-2);
        stats.incPipelineSwitch(-1);
        stats.endFrame(1);

        const snap = stats.snapshot();
        expect(snap.visibleInstances).toBe(3);
        expect(snap.culledInstances).toBe(3);
        expect(snap.sortedCommands).toBe(5);
        expect(snap.pipelineSwitches).toBe(4);
    });

    it('S8 计数字段进入 report.average 且 beginFrame 重置', () => {
        for (let f = 1; f <= 2; f++) {
            stats.beginFrame(f);
            stats.incVisible(f * 2);
            stats.incCulled(f);
            stats.incSorted(f * 3);
            stats.incPipelineSwitch(f * 2);
            stats.endFrame(f);
        }
        const r = stats.report(2);
        expect(r.average.visibleInstances).toBe(3);
        expect(r.average.culledInstances).toBe(1.5);
        expect(r.average.sortedCommands).toBe(4.5);
        expect(r.average.pipelineSwitches).toBe(3);

        stats.beginFrame(3);
        expect(stats.snapshot().visibleInstances).toBe(0);
        expect(stats.snapshot().culledInstances).toBe(0);
        expect(stats.snapshot().sortedCommands).toBe(0);
        expect(stats.snapshot().pipelineSwitches).toBe(0);
    });

    it('reset 清空历史与当前帧', () => {
        stats.beginFrame(1);
        stats.incDrawcall();
        stats.endFrame(1);
        stats.reset();
        expect(stats.report().sampleCount).toBe(0);
        expect(stats.snapshot().drawcalls).toBe(0);
    });
});
