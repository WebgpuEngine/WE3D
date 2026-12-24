import { describe, it, expect } from 'vitest';
import type { BaseCamera } from '../camera/baseCamera';
import { enableBvhOwnerBounds } from '../organization/bvhOwnerBounds';
import type { NodeObject } from '../organization/nodeObject';
import { E_BVHSpaceType } from '../organization/nodeObjectTypes';
import type { Scene } from '../scene/scene';
import { generateBvhVisibilityBundles } from './sceneBvh';

const V_node = (): NodeObject => ({ SpaceType: E_BVHSpaceType.fixed }) as unknown as NodeObject;

const V_camera = (perspective = true): BaseCamera =>
    ({
        inpuValues: perspective ? { fov: Math.PI / 2 } : {},
        worldPosition: [0, 0, 0],
        BackOfViewMatrix: [0, 0, 1],
        RightOfViewMatrix: [1, 0, 0],
        UpOfViewMatrix: [0, 1, 0],
        aspect: 1,
        Near: 0.1,
        Far: 100,
    }) as unknown as BaseCamera;

const V_scene = (camera: BaseCamera, visibility = true): Scene =>
    ({
        inputValue: { renderOrderOptimization: { visibility } },
        cameraManager: { list: [camera] },
    }) as unknown as Scene;

describe('S8-2 场景 BVH 可见 bundle', () => {
    it('透视相机按视锥生成可见集合', () => {
        const camera = V_camera();
        const scene = V_scene(camera);
        const inside = V_node();
        const outside = V_node();
        const bounds = enableBvhOwnerBounds(scene);
        bounds.set(inside, { min: [-0.5, -0.5, -3.5], max: [0.5, 0.5, -2.5] });
        bounds.set(outside, { min: [50, -0.5, -3.5], max: [51, 0.5, -2.5] });

        generateBvhVisibilityBundles(scene);

        expect(camera.visibleNodesInBVH?.has(inside)).toBe(true);
        expect(camera.visibleNodesInBVH?.has(outside)).toBe(false);
    });

    it('开关关闭时清空 bundle', () => {
        const camera = V_camera();
        const scene = V_scene(camera, false);
        const node = V_node();
        enableBvhOwnerBounds(scene).set(node, { min: [-0.5, -0.5, -3.5], max: [0.5, 0.5, -2.5] });

        generateBvhVisibilityBundles(scene);

        expect(camera.visibleNodesInBVH).toBeUndefined();
    });

    it('非透视相机保守不生成 bundle', () => {
        const camera = V_camera(false);
        const scene = V_scene(camera);
        enableBvhOwnerBounds(scene).set(V_node(), {
            min: [-0.5, -0.5, 2.5],
            max: [0.5, 0.5, 3.5],
        });

        generateBvhVisibilityBundles(scene);

        expect(camera.visibleNodesInBVH).toBeUndefined();
    });

    it('节点移动与移除后 bundle 同步更新', () => {
        const camera = V_camera();
        const scene = V_scene(camera);
        const node = V_node();
        const removed = V_node();
        const bounds = enableBvhOwnerBounds(scene);
        bounds.set(node, { min: [-0.5, -0.5, -3.5], max: [0.5, 0.5, -2.5] });
        bounds.set(removed, { min: [1, -0.5, -3.5], max: [2, 0.5, -2.5] });
        generateBvhVisibilityBundles(scene);
        expect(camera.visibleNodesInBVH?.has(node)).toBe(true);

        bounds.set(node, { min: [50, -0.5, -3.5], max: [51, 0.5, -2.5] });
        bounds.delete(removed);
        generateBvhVisibilityBundles(scene);

        expect(camera.visibleNodesInBVH?.has(node)).toBe(false);
        expect(camera.visibleNodesInBVH?.has(removed)).toBe(false);
    });
});
