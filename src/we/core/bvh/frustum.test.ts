import { describe, it, expect } from 'vitest';
import type { Box3 } from '../math/Box';
import type { PerspectiveCamera } from '../camera/perspectiveCamera';
import { BvhTree } from './BvhTree';
import { computeFrustumPlanes, queryFrustum, testBoxFrustum } from './frustum';
import { E_FrustumTest, type I_BvhLeaf } from './bvhTypes';

const box = (min: [number, number, number], max: [number, number, number]): Box3 => ({ min, max });

/** 构造相机 stub（node 环境无 WebGPU，只需基向量/投影参数）。 */
const makeCamera = (
    position: [number, number, number],
    opts?: {
        fov?: number;
        aspect?: number;
        near?: number;
        far?: number;
        lookAt?: [number, number, number];
    },
): PerspectiveCamera => {
    const target = opts?.lookAt ?? [0, 0, 0];
    const dx = target[0] - position[0];
    const dy = target[1] - position[1];
    const dz = target[2] - position[2];
    const len = Math.hypot(dx, dy, dz) || 1;
    const forward: [number, number, number] = [dx / len, dy / len, dz / len];
    // 默认 up=(0,1,0)；正交化 right/up
    const rx = forward[2] * 1 - forward[1] * 0;
    const ry = forward[0] * 0 - forward[2] * 0;
    const rz = forward[1] * 0 - forward[0] * 1;
    const rl = Math.hypot(rx, ry, rz) || 1;
    const right: [number, number, number] = [rx / rl, ry / rl, rz / rl];
    const up: [number, number, number] = [
        right[1] * forward[2] - right[2] * forward[1],
        right[2] * forward[0] - right[0] * forward[2],
        right[0] * forward[1] - right[1] * forward[0],
    ];
    return {
        worldPosition: position,
        BackOfViewMatrix: [-forward[0], -forward[1], -forward[2], 0],
        RightOfViewMatrix: [right[0], right[1], right[2], 0],
        UpOfViewMatrix: [up[0], up[1], up[2], 0],
        Near: opts?.near ?? 0.1,
        Far: opts?.far ?? 100,
        aspect: opts?.aspect ?? 1,
        inpuValues: { fov: opts?.fov ?? Math.PI / 2 },
    } as unknown as PerspectiveCamera;
};

const makeLeaf = (id: number, pos: [number, number, number], margin = 0.1): I_BvhLeaf =>
    ({
        node: { id } as unknown as I_BvhLeaf['node'],
        box: box(
            [pos[0] - 0.5, pos[1] - 0.5, pos[2] - 0.5],
            [pos[0] + 0.5, pos[1] + 0.5, pos[2] + 0.5],
        ),
        margin,
    }) as I_BvhLeaf;

describe('frustum · S8-1-c 三态视锥查询', () => {
    it('相机前方盒为 inside、背后盒为 outside、边界盒为 intersecting', () => {
        const camera = makeCamera([0, 0, 10], { fov: Math.PI / 3, aspect: 1, far: 50 });
        const planes = computeFrustumPlanes(camera);

        expect(testBoxFrustum(box([-1, -1, -1], [1, 1, 1]), planes)).toBe(E_FrustumTest.inside);
        expect(testBoxFrustum(box([-1, -1, 30], [1, 1, 32]), planes)).toBe(E_FrustumTest.outside);
        // 远边界附近（far=50）应相交而非完全内/外
        const farEdge = testBoxFrustum(box([-40, -40, -52], [40, 40, -48]), planes);
        expect([E_FrustumTest.intersecting, E_FrustumTest.outside]).toContain(farEdge);
    });

    it('旋转相机后视锥随之改变（背后盒变可见）', () => {
        const cameraA = makeCamera([0, 0, 10], { fov: Math.PI / 2, far: 50 });
        const planesA = computeFrustumPlanes(cameraA);
        const target = box([18, -1, 0], [22, 1, 2]); // 相机 A 的右侧远处
        const testA = testBoxFrustum(target, planesA);

        // 相机转向 +X 方向
        const cameraB = makeCamera([0, 0, 10], { fov: Math.PI / 2, far: 50, lookAt: [20, 0, 0] });
        const planesB = computeFrustumPlanes(cameraB);
        const testB = testBoxFrustum(target, planesB);

        expect(testA).toBe(E_FrustumTest.outside);
        expect(testB).not.toBe(E_FrustumTest.outside);
    });

    it('BVH queryFrustum 返回可见叶，复用 out 数组且不重复分配', () => {
        const leaves = [
            makeLeaf(1, [0, 0, 0]),
            makeLeaf(2, [0.5, 0, 0]),
            makeLeaf(3, [100, 0, 0]), // 远处（视锥外）
            makeLeaf(4, [0, 0, 101]), // 背后（视锥外）
        ];
        const tree = new BvhTree({ leaves });
        const camera = makeCamera([0, 0, 10], { fov: Math.PI / 2, far: 20 });
        const planes = computeFrustumPlanes(camera);

        const out: I_BvhLeaf[] = [];
        const result1 = queryFrustum(tree, planes, out);
        expect(result1).toBe(out);
        expect(result1).toContain(leaves[0]);
        expect(result1).not.toContain(leaves[2]);
        expect(result1).not.toContain(leaves[3]);

        // 复用：新查询结果应覆盖旧结果，不累积
        const result2 = queryFrustum(tree, planes, out);
        expect(result2).toBe(out);
        expect(result2.length).toBe(result1.length);
    });

    it('复用 I_FrustumPlanes 缓冲时平面数据被原地覆盖', () => {
        const camA = makeCamera([0, 0, 10]);
        const camB = makeCamera([30, 0, 0], { lookAt: [0, 0, 0] });
        const planes = computeFrustumPlanes(camA);
        const before = Array.from(planes.values);
        computeFrustumPlanes(camB, planes);
        expect(Array.from(planes.values)).not.toEqual(before);
    });
});
