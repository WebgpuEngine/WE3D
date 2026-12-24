import type { Box3 } from '../math/Box';
import { generateBox3ByArrayBox3s } from '../math/Box';
import type { I_BvhLeaf, I_BvhNode, IV_BvhBuild } from './bvhTypes';

/** 合并两盒（不修改输入）。 */
export function unionBox(a: Box3, b: Box3): Box3 {
    return {
        min: [
            Math.min(a.min[0], b.min[0]),
            Math.min(a.min[1], b.min[1]),
            Math.min(a.min[2], b.min[2]),
        ],
        max: [
            Math.max(a.max[0], b.max[0]),
            Math.max(a.max[1], b.max[1]),
            Math.max(a.max[2], b.max[2]),
        ],
    };
}

/** margin 外扩盒（不修改输入）；借鉴 BVH.js 松弛 AABB，减少频繁 refit。 */
export function expandBoxByMargin(box: Box3, margin: number): Box3 {
    return {
        min: [box.min[0] - margin, box.min[1] - margin, box.min[2] - margin],
        max: [box.max[0] + margin, box.max[1] + margin, box.max[2] + margin],
    };
}

/** 盒包含判定：a 完全包含 b（含容差由调用方外扩决定）。 */
export function containsBox(a: Box3, b: Box3): boolean {
    return (
        a.min[0] <= b.min[0] &&
        a.min[1] <= b.min[1] &&
        a.min[2] <= b.min[2] &&
        a.max[0] >= b.max[0] &&
        a.max[1] >= b.max[1] &&
        a.max[2] >= b.max[2]
    );
}

/**
 * S8-1-b · 索引化二叉 AABB 树 bulk build（SAH-lite：按最长轴中点划分）。
 * 每个叶独占一个节点 → leafIndex 稳定指向 leaves 数组下标，move/remove 按句柄操作。
 */
export function buildBvhNodes(input: IV_BvhBuild): {
    nodes: I_BvhNode[];
    leafToNode: Map<I_BvhLeaf, number>;
} {
    const leaves = input.leaves;
    const nodes: I_BvhNode[] = [];
    const leafToNode = new Map<I_BvhLeaf, number>();
    if (leaves.length === 0) return { nodes, leafToNode };

    const addNode = (node: I_BvhNode): number => {
        nodes.push(node);
        return nodes.length - 1;
    };

    const build = (indices: number[], parent: number): number => {
        const box = generateBox3ByArrayBox3s(indices.map((i) => leaves[i].box));
        if (indices.length === 1) {
            const leaf = leaves[indices[0]];
            const nodeIndex = addNode({
                box: expandBoxByMargin(box, leaf.margin),
                left: -1,
                right: -1,
                parent,
                leafIndex: indices[0],
            });
            leafToNode.set(leaf, nodeIndex);
            return nodeIndex;
        }

        // 最长轴中点划分
        let axis = 0;
        const extent = [box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]];
        if (extent[1] > extent[axis]) axis = 1;
        if (extent[2] > extent[axis]) axis = 2;
        const mid = (box.min[axis] + box.max[axis]) / 2;
        const leftIndices: number[] = [];
        const rightIndices: number[] = [];
        for (const i of indices) {
            const center = (leaves[i].box.min[axis] + leaves[i].box.max[axis]) / 2;
            (center < mid ? leftIndices : rightIndices).push(i);
        }
        // 防止退化：全部落一侧时按数量均分
        if (leftIndices.length === 0 || rightIndices.length === 0) {
            leftIndices.length = 0;
            rightIndices.length = 0;
            const half = Math.floor(indices.length / 2);
            for (let i = 0; i < indices.length; i++) {
                (i < half ? leftIndices : rightIndices).push(indices[i]);
            }
        }

        const nodeIndex = addNode({ box, left: -1, right: -1, parent, leafIndex: -1 });
        nodes[nodeIndex].left = build(leftIndices, nodeIndex);
        nodes[nodeIndex].right = build(rightIndices, nodeIndex);
        return nodeIndex;
    };

    build(
        leaves.map((_, i) => i),
        -1,
    );
    return { nodes, leafToNode };
}
