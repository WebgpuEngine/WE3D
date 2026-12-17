import type { Box3 } from '../math/Box';
import { buildBvhNodes, containsBox, expandBoxByMargin, unionBox } from './bvhBuilder';
import type { I_BvhLeaf, I_BvhNode, IV_BvhBuild } from './bvhTypes';

/**
 * S8-1-b · 索引化动态 BVH 树。
 *
 * - 节点池为数组，left/right/parent 用下标（-1 = 无），贴合 WE3D 的数组/BOL 风格；
 * - 叶节点持稳定句柄（I_BvhLeaf → nodeIndex），move/remove 按句柄；
 * - margin 松弛：新盒仍在旧盒（含 margin）内时只更新叶 box、不 refit（借鉴 BVH.js），
 *   否则向上 refit 祖先；fixed 叶不触发结构变更。
 */
export class BvhTree {
    readonly leaves: I_BvhLeaf[];
    nodes: I_BvhNode[] = [];
    private leafToNode = new Map<I_BvhLeaf, number>();

    constructor(input: IV_BvhBuild) {
        this.leaves = input.leaves;
        this.rebuild(input);
    }

    /** 重建整棵树（bulk build）。 */
    rebuild(input: IV_BvhBuild): void {
        const result = buildBvhNodes(input);
        this.nodes = result.nodes;
        this.leafToNode = result.leafToNode;
    }

    get rootIndex(): number {
        return this.nodes.length > 0 ? 0 : -1;
    }

    /** 叶对应节点下标（未找到返回 -1）。 */
    getNodeIndexOfLeaf(leaf: I_BvhLeaf): number {
        return this.leafToNode.get(leaf) ?? -1;
    }

    /**
     * 叶移动：新盒在旧盒（含 margin）内仅更新叶 box、不 refit；否则向上 refit。
     * 不改变树结构（fixed 叶复用语义），也不新增节点。
     */
    move(leaf: I_BvhLeaf, newBox: Box3): void {
        const nodeIndex = this.leafToNode.get(leaf);
        if (nodeIndex === undefined) return;
        leaf.box = newBox;
        const node = this.nodes[nodeIndex];
        const expanded = expandBoxByMargin(node.box, leaf.margin);
        if (containsBox(expanded, newBox)) return; // margin 内：不 refit
        node.box = expandBoxByMargin(newBox, leaf.margin);
        this.refitUp(node.parent);
    }

    /** 移除叶：兄弟顶替父节点并向上 refit；唯一叶则清空树。 */
    remove(leaf: I_BvhLeaf): void {
        const nodeIndex = this.leafToNode.get(leaf);
        if (nodeIndex === undefined) return;
        const node = this.nodes[nodeIndex];
        const parentIndex = node.parent;
        this.leafToNode.delete(leaf);
        // 失效被删节点，避免 reindexLeaves 重新登记已删除的叶
        node.leafIndex = -1;
        node.left = -1;
        node.right = -1;

        if (parentIndex < 0) {
            this.nodes = [];
            return;
        }

        const parent = this.nodes[parentIndex];
        const siblingIndex = parent.left === nodeIndex ? parent.right : parent.left;
        const sibling = this.nodes[siblingIndex];
        const grandIndex = parent.parent;

        sibling.parent = grandIndex;
        // 兄弟顶替父节点在数组中的位置；其子树 parent 改指顶替位置
        this.nodes[parentIndex] = sibling;
        // 旧兄弟槽位换成新的空节点（不能直接改 sibling：它与本节点是同一对象引用）
        this.nodes[siblingIndex] = {
            box: { min: [0, 0, 0], max: [0, 0, 0] },
            left: -1,
            right: -1,
            parent: -1,
            leafIndex: -1,
        };
        if (sibling.left >= 0) this.nodes[sibling.left].parent = parentIndex;
        if (sibling.right >= 0) this.nodes[sibling.right].parent = parentIndex;

        // 祖父的 left/right 仍指向 parentIndex（现在是兄弟），无需改动
        this.reindexLeaves();
        this.refitUp(grandIndex);
    }

    /** 向上 refit 祖先 AABB（直接 union 子节点盒，不再加 margin，margin 只在叶层）。 */
    private refitUp(index: number): void {
        let cursor = index;
        while (cursor >= 0) {
            const node = this.nodes[cursor];
            if (node.left >= 0 && node.right >= 0) {
                node.box = unionBox(this.nodes[node.left].box, this.nodes[node.right].box);
            }
            cursor = node.parent;
        }
    }

    private reindexLeaves(): void {
        this.leafToNode.clear();
        for (let i = 0; i < this.nodes.length; i++) {
            const node = this.nodes[i];
            if (node.leafIndex >= 0) this.leafToNode.set(this.leaves[node.leafIndex], i);
        }
    }
}
