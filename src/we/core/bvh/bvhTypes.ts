import type { Box3 } from '../math/Box';
import type { NodeObject } from '../organization/nodeObject';

/** S8 视锥测试结果：整支在视锥内 / 整支在视锥外 / 部分相交。 */
export enum E_FrustumTest {
    inside,
    outside,
    intersecting,
}

/** S8-2 可见性通道：仅不透明批量路径查 BVH，其余路径默认恒可见。 */
export enum E_BvhVisibleChannel {
    opaque,
    transparent,
}

/** 空间类型对应的 margin 语义（借鉴 BVH.js 松弛 AABB）。 */
export enum E_BvhMargin {
    fixed = 0.1,
    dynamic = 0.5,
}

/** BVH 叶：持节点与世界 AABB，稳定句柄供 move/remove（借鉴 BVH.js insert 返回 node）。 */
export interface I_BvhLeaf {
    node: NodeObject;
    box: Box3;
    margin: number;
}

/** 索引化 BVH 节点：left/right/parent 为节点池下标，-1 表示无。 */
export interface I_BvhNode {
    box: Box3;
    left: number;
    right: number;
    parent: number;
    /** 仅叶节点持有 leafIndex；内部节点为 -1。 */
    leafIndex: number;
}

/** bulk build 输入值。 */
export interface IV_BvhBuild {
    leaves: I_BvhLeaf[];
}
