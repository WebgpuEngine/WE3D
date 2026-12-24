import { describe, it, expect } from 'vitest';
import type { GLTF } from '@gltf-transform/core';
import type { NodeObject } from '../../core/organization/nodeObject';
import { applyGltfNodeExtensions } from './nodeExtensionApplier';

function makeTarget(): { Enable: boolean; hoverable: boolean; selectable: boolean } {
    return { Enable: true, hoverable: true, selectable: true };
}

function makeNode(extensions?: Record<string, unknown>): GLTF.INode {
    return { extensions } as GLTF.INode;
}

describe('S9-1-a · applyGltfNodeExtensions 节点扩展消费（D1=A）', () => {
    it('KHR_node_visibility.visible=false → Enable=false；true → 保持/恢复 Enable=true', () => {
        const hidden = makeTarget();
        applyGltfNodeExtensions(
            makeNode({ KHR_node_visibility: { visible: false } }),
            hidden as unknown as NodeObject,
        );
        expect(hidden.Enable).toBe(false);

        const shown = makeTarget();
        shown.Enable = false;
        applyGltfNodeExtensions(
            makeNode({ KHR_node_visibility: { visible: true } }),
            shown as unknown as NodeObject,
        );
        expect(shown.Enable).toBe(true);
    });

    it('hoverable / selectable 仅写数据字段，不改动 Enable', () => {
        const target = makeTarget();
        applyGltfNodeExtensions(
            makeNode({
                KHR_node_hoverability: { hoverable: false },
                KHR_node_selectability: { selectable: false },
            }),
            target as unknown as NodeObject,
        );
        expect(target.hoverable).toBe(false);
        expect(target.selectable).toBe(false);
        expect(target.Enable).toBe(true);
    });

    it('三项同时声明时各自生效', () => {
        const target = makeTarget();
        applyGltfNodeExtensions(
            makeNode({
                KHR_node_visibility: { visible: false },
                KHR_node_hoverability: { hoverable: true },
                KHR_node_selectability: { selectable: false },
            }),
            target as unknown as NodeObject,
        );
        expect(target.Enable).toBe(false);
        expect(target.hoverable).toBe(true);
        expect(target.selectable).toBe(false);
    });

    it('无 extensions / 字段缺失 / 非 boolean：保守不改动', () => {
        const cases: Array<Record<string, unknown> | undefined> = [
            undefined,
            {},
            { KHR_node_visibility: {} },
            { KHR_node_visibility: { visible: 'false' } },
            { KHR_node_hoverability: { hoverable: 0 } },
            { KHR_node_selectability: null },
        ];
        for (const extensions of cases) {
            const target = makeTarget();
            applyGltfNodeExtensions(makeNode(extensions), target as unknown as NodeObject);
            expect(target).toEqual(makeTarget());
        }
    });
});
