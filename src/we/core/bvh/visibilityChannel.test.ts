import { describe, it, expect, beforeEach } from 'vitest';
import type { NodeObject } from '../organization/nodeObject';
import { frameStats } from '../profile/frameStats';
import { E_BvhVisibleChannel } from './bvhTypes';
import { isVisibleInBvh } from './visibility';

const V_node = (): NodeObject => ({}) as NodeObject;

describe('S8-2 可见性通道隔离', () => {
    beforeEach(() => {
        frameStats.reset();
        frameStats.beginFrame(1);
    });

    it('默认 transparent 通道恒可见且不计数', () => {
        expect(isVisibleInBvh(V_node(), E_BvhVisibleChannel.transparent, new Set())).toBe(true);
        expect(isVisibleInBvh(V_node(), E_BvhVisibleChannel.transparent, undefined)).toBe(true);
        expect(frameStats.snapshot().visibleInstances).toBe(0);
        expect(frameStats.snapshot().culledInstances).toBe(0);
    });

    it('opaque 通道按 bundle 判定并计数', () => {
        const inside = V_node();
        const outside = V_node();
        const bundle = new Set<NodeObject>([inside]);

        expect(isVisibleInBvh(inside, E_BvhVisibleChannel.opaque, bundle)).toBe(true);
        expect(isVisibleInBvh(outside, E_BvhVisibleChannel.opaque, bundle)).toBe(false);

        const snap = frameStats.snapshot();
        expect(snap.visibleInstances).toBe(1);
        expect(snap.culledInstances).toBe(1);
    });

    it('未生成 bundle 时 opaque 通道保守恒可见', () => {
        expect(isVisibleInBvh(V_node(), E_BvhVisibleChannel.opaque, undefined)).toBe(true);
        expect(frameStats.snapshot().visibleInstances).toBe(0);
        expect(frameStats.snapshot().culledInstances).toBe(0);
    });
});
