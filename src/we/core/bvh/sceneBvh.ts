import type { BaseCamera } from '../camera/baseCamera';
import type { PerspectiveCamera } from '../camera/perspectiveCamera';
import type { Scene } from '../scene/scene';
import { enableBvhOwnerBounds, getBvhOwnerBounds } from '../organization/bvhOwnerBounds';
import type { NodeObject } from '../organization/nodeObject';
import { E_BVHSpaceType } from '../organization/nodeObjectTypes';
import { BvhTree } from './BvhTree';
import { E_BvhMargin, type I_BvhLeaf } from './bvhTypes';
import { computeFrustumPlanes, queryFrustum, type I_FrustumPlanes } from './frustum';

interface I_SceneBvhRuntime {
    tree?: BvhTree;
    leaves: I_BvhLeaf[];
    leafByNode: Map<NodeObject, I_BvhLeaf>;
    planesByCamera: WeakMap<BaseCamera, I_FrustumPlanes>;
    queryResult: I_BvhLeaf[];
}

const V_sceneBvhRuntime = new WeakMap<Scene, I_SceneBvhRuntime>();

const V_getRuntime = (scene: Scene): I_SceneBvhRuntime => {
    let runtime = V_sceneBvhRuntime.get(scene);
    if (!runtime) {
        runtime = {
            leaves: [],
            leafByNode: new Map(),
            planesByCamera: new WeakMap(),
            queryResult: [],
        };
        V_sceneBvhRuntime.set(scene, runtime);
    }
    return runtime;
};

const V_marginOf = (node: NodeObject): number =>
    node.SpaceType === E_BVHSpaceType.fixed ? E_BvhMargin.fixed : E_BvhMargin.dynamic;

const V_isPerspective = (camera: BaseCamera): boolean => {
    const values = (camera as BaseCamera & { inpuValues?: { fov?: number } }).inpuValues;
    return typeof values?.fov === 'number';
};

/** 将 owner AABB 增量同步到持久 BVH；结构变更时 bulk 重建，避免悬挂叶。 */
export function syncSceneBvh(scene: Scene): BvhTree | undefined {
    const runtime = V_getRuntime(scene);
    const bounds = getBvhOwnerBounds(scene) ?? enableBvhOwnerBounds(scene);
    const active = new Set<NodeObject>();
    let structuralChange = false;

    for (const [node, box] of bounds) {
        active.add(node);
        let leaf = runtime.leafByNode.get(node);
        if (!leaf) {
            leaf = { node, box, margin: V_marginOf(node) };
            runtime.leaves.push(leaf);
            runtime.leafByNode.set(node, leaf);
            structuralChange = true;
            continue;
        }
        if (leaf.box !== box) {
            if (runtime.tree) runtime.tree.move(leaf, box);
            else leaf.box = box;
        }
    }

    for (const [node, leaf] of runtime.leafByNode) {
        if (active.has(node)) continue;
        runtime.tree?.remove(leaf);
        runtime.leafByNode.delete(node);
        structuralChange = true;
    }

    if (!runtime.tree || structuralChange) {
        const leaves = [...runtime.leafByNode.values()];
        runtime.leaves = leaves;
        runtime.tree = leaves.length > 0 ? new BvhTree({ leaves }) : undefined;
    }
    return runtime.tree;
}

/**
 * S8-2 · 每帧生成相机可见 bundle。
 * - 开关关闭 / 非透视相机：清空 bundle，getVisibleInBVH 保守恒 true；
 * - 透视相机：用当帧 AABB 与相机基向量查询 BVH，结果写入 camera.visibleNodesInBVH。
 */
export function generateBvhVisibilityBundles(scene: Scene): void {
    const visibility = scene.inputValue.renderOrderOptimization?.visibility ?? true;
    const cameras = scene.cameraManager.list;
    if (!visibility) {
        for (const camera of cameras) camera.visibleNodesInBVH = undefined;
        return;
    }

    const tree = syncSceneBvh(scene);
    const runtime = V_getRuntime(scene);
    for (const camera of cameras) {
        if (!tree || !V_isPerspective(camera)) {
            camera.visibleNodesInBVH = undefined;
            continue;
        }
        const planes = computeFrustumPlanes(
            camera as PerspectiveCamera,
            runtime.planesByCamera.get(camera),
        );
        runtime.planesByCamera.set(camera, planes);
        const visible = queryFrustum(tree, planes, runtime.queryResult);
        let bundle = camera.visibleNodesInBVH;
        if (!bundle) {
            bundle = new Set<NodeObject>();
            camera.visibleNodesInBVH = bundle;
        } else {
            bundle.clear();
        }
        for (const leaf of visible) bundle.add(leaf.node);
    }
}
