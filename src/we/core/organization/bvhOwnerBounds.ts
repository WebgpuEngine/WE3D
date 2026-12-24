import type { Box3 } from '../math/Box';
import type { Scene } from '../scene/scene';
import type { NodeObject } from './nodeObject';

/**
 * S8-1-a · BVH 世界 AABB owner 映射（默认未启用，零副作用）。
 *
 * - 用 WeakMap 按 Scene 持有，避免给 Scene 增加字段（scene.ts 已接近 1000 行门禁）。
 * - 仅当 S8-2 调用 enableBvhOwnerBounds(scene) 后，NodeObject.updateSelfAttribute() 才写入。
 * - 未启用时所有操作均为 no-op，不改 Box3s / 渲染语义。
 */
const V_bvhOwnerBounds = new WeakMap<Scene, Map<NodeObject, Box3>>();

/** 启用场景的 BVH owner 映射；重复调用返回同一 Map。 */
export function enableBvhOwnerBounds(scene: Scene): Map<NodeObject, Box3> {
    let map = V_bvhOwnerBounds.get(scene);
    if (!map) {
        map = new Map<NodeObject, Box3>();
        V_bvhOwnerBounds.set(scene, map);
    }
    return map;
}

/** 查询场景的 BVH owner 映射；未启用返回 undefined。 */
export function getBvhOwnerBounds(scene: Scene | undefined): Map<NodeObject, Box3> | undefined {
    return scene ? V_bvhOwnerBounds.get(scene) : undefined;
}

/** 节点销毁时从映射移除（未启用时 no-op）。 */
export function removeBvhOwnerBounds(scene: Scene | undefined, node: NodeObject): void {
    getBvhOwnerBounds(scene)?.delete(node);
}
