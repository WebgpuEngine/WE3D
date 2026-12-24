/**
 * S8-3 · 不透明距离排序的实体侧推导助手（纯函数，无渲染副作用）。
 *
 * 外置到独立模块的原因：`entityBundleMaterial.ts` 当前 999 行，
 * `check-code-quality.mjs` 的 giantFiles 门禁为 >1000 行失败。
 */
import type { BaseCamera } from '../camera/baseCamera';
import type { I_opaqueDrawCommand } from './renderManagerTypes';
import type { BaseEntity } from '../entity/baseEntity';
import type { NodeObject } from '../organization/nodeObject';
import { vec3, type Vec3 } from 'wgpu-matrix';

/** `_visibleInstanceIDBundle` 的紧凑类型（EntityBundleMaterial 上的公开字段）。 */
interface I_VisibleBundleSource {
    _visibleInstanceIDBundle: { count: number; firstInstance: number }[];
    instance: { numInstances: number };
}

/** `_material` 所在的实体紧凑类型（EntityBundleMaterial 上的公开字段）。 */
interface I_MaterialSource {
    _material?: { getTransparentMode(): number };
}

/**
 * 从实体侧推导 sortable：仅 OPAQUE（getTransparentMode()===0）参与排序。
 * MASK(alphaTest=1) / BLEND(2) / testAndBlend(3) / 材质缺失一律 false。
 */
export function isSortableOpaqueEntity(entity: BaseEntity): boolean {
    const source = entity as unknown as I_MaterialSource;
    const material = source._material;
    if (!material) return false;
    return material.getTransparentMode() === 0;
}

/**
 * 计算 command 可见实例的最近相机距离。
 * 遍历 `_visibleInstanceIDBundle` 每一段，按 instanceID / numInstances 反查 NodeObject，
 * 取 vec3.distance 最小值；空 bundle 返回 +∞。
 */
export function computeVisibleNearestDistance(
    entity: BaseEntity,
    camera: BaseCamera,
    instances: NodeObject[],
): number {
    const source = entity as unknown as I_VisibleBundleSource;
    const bundles = source._visibleInstanceIDBundle;
    if (!bundles || bundles.length === 0) return Number.POSITIVE_INFINITY;
    const numInstances = source.instance.numInstances;
    const cameraPosition: Vec3 = camera.worldPosition;
    let nearest = Number.POSITIVE_INFINITY;
    for (const bundle of bundles) {
        for (let j = 0; j < bundle.count; j++) {
            const instanceID = bundle.firstInstance + j;
            const node = instances[Math.floor(instanceID / numInstances)];
            if (!node) continue;
            const distance = vec3.distance(node.worldPosition, cameraPosition);
            if (distance < nearest) nearest = distance;
        }
    }
    return nearest;
}

/** 组内 command 比较器：distance 升序，相等按 seq 升序。 */
export function compareOpaqueDrawCommands(a: I_opaqueDrawCommand, b: I_opaqueDrawCommand): number {
    if (a.distance !== b.distance) return a.distance - b.distance;
    return a.seq - b.seq;
}

/** pipeline 组条目：Map entry 的紧凑形态。 */
export type T_OpaquePipelineGroup = [GPURenderPipeline, I_opaqueDrawCommand[]];

/** 取 pipeline 组内参与排序 command 的最近 distance；组内全为 MASK 时返回 +∞。 */
function groupNearestDistance(group: I_opaqueDrawCommand[]): number {
    let nearest = Number.POSITIVE_INFINITY;
    for (const item of group) {
        if (item.sortable && item.distance < nearest) nearest = item.distance;
    }
    return nearest;
}

/**
 * 组间比较器：按 pipeline 组最近 distance 升序，相等按组内首 seq 升序；
 * 全 MASK 组（+∞）自然排末尾。
 */
export function compareOpaquePipelineGroups(
    a: T_OpaquePipelineGroup,
    b: T_OpaquePipelineGroup,
): number {
    const distanceA = groupNearestDistance(a[1]);
    const distanceB = groupNearestDistance(b[1]);
    if (distanceA !== distanceB) return distanceA - distanceB;
    const seqA = a[1].length ? a[1][0].seq : 0;
    const seqB = b[1].length ? b[1][0].seq : 0;
    return seqA - seqB;
}
