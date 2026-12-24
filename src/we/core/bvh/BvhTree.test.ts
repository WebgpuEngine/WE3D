import { describe, it, expect } from 'vitest';
import type { Box3 } from '../math/Box';
import type { I_BvhLeaf } from './bvhTypes';
import { BvhTree } from './BvhTree';
import { containsBox, expandBoxByMargin } from './bvhBuilder';

const box = (min: [number, number, number], max: [number, number, number]): Box3 => ({ min, max });

const makeLeaf = (id: number, pos: [number, number, number], margin = 0.5): I_BvhLeaf =>
    ({
        node: { id } as unknown as I_BvhLeaf['node'],
        box: box([pos[0] - 1, pos[1] - 1, pos[2] - 1], [pos[0] + 1, pos[1] + 1, pos[2] + 1]),
        margin,
    }) as I_BvhLeaf;

describe('BvhTree · S8-1-b 索引化动态 BVH', () => {
    it('bulk build：叶节点数 = 输入叶数，root 覆盖全部叶', () => {
        const leaves = [
            makeLeaf(1, [-10, 0, 0]),
            makeLeaf(2, [-8, 0, 0]),
            makeLeaf(3, [8, 0, 0]),
            makeLeaf(4, [10, 0, 0]),
        ];
        const tree = new BvhTree({ leaves });

        const leafNodes = tree.nodes.filter((n) => n.leafIndex >= 0);
        expect(leafNodes.length).toBe(4);
        expect(tree.rootIndex).toBe(0);
        const root = tree.nodes[tree.rootIndex];
        expect(root.box.min[0]).toBeLessThanOrEqual(-11);
        expect(root.box.max[0]).toBeGreaterThanOrEqual(11);
        for (const leaf of leaves) expect(tree.getNodeIndexOfLeaf(leaf)).toBeGreaterThanOrEqual(0);
    });

    it('margin 内 move 不 refit：祖先盒不变', () => {
        const leaves = [makeLeaf(1, [0, 0, 0]), makeLeaf(2, [10, 0, 0])];
        const tree = new BvhTree({ leaves });
        const rootBefore = {
            ...tree.nodes[tree.rootIndex].box,
            min: [...tree.nodes[tree.rootIndex].box.min],
            max: [...tree.nodes[tree.rootIndex].box.max],
        };

        // 微小移动（< margin=0.5）
        tree.move(leaves[0], box([-1.1, -1, -1], [1.1, 1, 1]));
        expect(tree.nodes[tree.rootIndex].box).toEqual(rootBefore);
    });

    it('超 margin move refit：祖先盒随新位置扩展', () => {
        const leaves = [makeLeaf(1, [0, 0, 0]), makeLeaf(2, [10, 0, 0])];
        const tree = new BvhTree({ leaves });
        const xBefore = tree.nodes[tree.rootIndex].box.min[0];

        tree.move(leaves[0], box([-5, -1, -1], [-3, 1, 1]));
        expect(tree.nodes[tree.rootIndex].box.min[0]).toBeLessThan(xBefore);
    });

    it('remove 后叶句柄移除、树不悬挂（叶数 -1）', () => {
        const leaves = [
            makeLeaf(1, [-10, 0, 0]),
            makeLeaf(2, [-8, 0, 0]),
            makeLeaf(3, [8, 0, 0]),
            makeLeaf(4, [10, 0, 0]),
        ];
        const tree = new BvhTree({ leaves });
        const beforeCount = tree.nodes.filter((n) => n.leafIndex >= 0).length;

        tree.remove(leaves[0]);
        expect(tree.getNodeIndexOfLeaf(leaves[0])).toBe(-1);
        expect(tree.nodes.filter((n) => n.leafIndex >= 0).length).toBe(beforeCount - 1);
        // 所有剩余叶仍可定位
        for (const leaf of leaves.slice(1))
            expect(tree.getNodeIndexOfLeaf(leaf)).toBeGreaterThanOrEqual(0);
    });

    it('空 leaves 构建空树', () => {
        const tree = new BvhTree({ leaves: [] });
        expect(tree.rootIndex).toBe(-1);
        expect(tree.nodes.length).toBe(0);
    });

    it('expandBoxByMargin / containsBox 语义正确', () => {
        const b = box([0, 0, 0], [1, 1, 1]);
        const expanded = expandBoxByMargin(b, 0.5);
        expect(expanded.min[0]).toBeCloseTo(-0.5);
        expect(expanded.max[0]).toBeCloseTo(1.5);
        expect(containsBox(expanded, box([0.2, 0.2, 0.2], [0.8, 0.8, 0.8]))).toBe(true);
        expect(containsBox(expanded, box([2, 0, 0], [3, 0, 0]))).toBe(false);
    });
});
