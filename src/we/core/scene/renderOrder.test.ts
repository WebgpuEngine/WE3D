import { describe, it, expect } from 'vitest';
import type { BaseCamera } from '../camera/baseCamera';
import type { BaseEntity } from '../entity/baseEntity';
import type { NodeObject } from '../organization/nodeObject';
import type { I_opaqueDrawCommand } from './renderManagerTypes';
import {
    isSortableOpaqueEntity,
    computeVisibleNearestDistance,
    compareOpaqueDrawCommands,
    compareOpaquePipelineGroups,
    type T_OpaquePipelineGroup,
} from './renderOrder';

const V_entity = (mode: number | undefined, bundles?: { count: number; firstInstance: number }[]) =>
    ({
        _material: mode === undefined ? undefined : { getTransparentMode: () => mode },
        _visibleInstanceIDBundle: bundles ?? [],
        instance: { numInstances: 2 },
    }) as unknown as BaseEntity;

const V_camera = (position: [number, number, number] = [0, 0, 0]) =>
    ({ worldPosition: position }) as unknown as BaseCamera;

const V_nodes = (...positions: [number, number, number][]): NodeObject[] =>
    positions.map((p) => ({ worldPosition: p }) as unknown as NodeObject);

const V_command = (distance: number, sortable: boolean, seq: number): I_opaqueDrawCommand => ({
    command: {} as I_opaqueDrawCommand['command'],
    drawData: [],
    distance,
    sortable,
    seq,
});

describe('S8-3 实体侧推导助手', () => {
    it('sortable 仅 OPAQUE(0) 为 true，MASK/BLEND/testAndBlend/材质缺失为 false', () => {
        expect(isSortableOpaqueEntity(V_entity(0))).toBe(true);
        expect(isSortableOpaqueEntity(V_entity(1))).toBe(false);
        expect(isSortableOpaqueEntity(V_entity(2))).toBe(false);
        expect(isSortableOpaqueEntity(V_entity(3))).toBe(false);
        expect(isSortableOpaqueEntity(V_entity(undefined))).toBe(false);
    });

    it('最近距离从整段可见实例反查，bundle 不拆分', () => {
        const nodes = V_nodes([0, 0, -3], [0, 0, -10], [0, 0, -1], [0, 0, -20]);
        // firstInstance 是内部实例编号；numInstances=2 时 instanceID 4~5 映射 node 2。
        const entity = V_entity(0, [
            { firstInstance: 0, count: 2 },
            { firstInstance: 4, count: 2 },
        ]);
        expect(computeVisibleNearestDistance(entity, V_camera(), nodes)).toBe(1);
    });

    it('空 bundle 返回 +∞', () => {
        expect(computeVisibleNearestDistance(V_entity(0), V_camera(), V_nodes())).toBe(
            Number.POSITIVE_INFINITY,
        );
    });

    it('组内比较器按 distance 升序，相等按 seq', () => {
        const a = V_command(5, true, 1);
        const b = V_command(3, true, 2);
        const c = V_command(3, true, 0);
        expect(compareOpaqueDrawCommands(a, b)).toBeGreaterThan(0);
        expect(compareOpaqueDrawCommands(b, c)).toBeGreaterThan(0);
        expect(compareOpaqueDrawCommands(b, b)).toBe(0);
    });

    it('组间比较器按 pipeline 组最近 sortable 距离升序，全 MASK 组排末尾', () => {
        const pipelineA = {} as GPURenderPipeline;
        const pipelineB = {} as GPURenderPipeline;
        const pipelineC = {} as GPURenderPipeline;
        const groupA: T_OpaquePipelineGroup = [
            pipelineA,
            [V_command(10, true, 0), V_command(2, true, 1)],
        ];
        const groupB: T_OpaquePipelineGroup = [pipelineB, [V_command(1, true, 2)]];
        const groupMask: T_OpaquePipelineGroup = [
            pipelineC,
            [V_command(Number.POSITIVE_INFINITY, false, 3)],
        ];
        const sorted = [groupA, groupB, groupMask].sort(compareOpaquePipelineGroups);
        expect(sorted[0]).toBe(groupB);
        expect(sorted[1]).toBe(groupA);
        expect(sorted[2]).toBe(groupMask);
    });
});
