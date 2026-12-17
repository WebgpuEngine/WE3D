import type { Box3 } from '../math/Box';
import type { PerspectiveCamera } from '../camera/perspectiveCamera';
import { BvhTree } from './BvhTree';
import { E_FrustumTest, type I_BvhLeaf } from './bvhTypes';

type Vec3 = [number, number, number];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: Vec3): Vec3 => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
};

/** 6 视锥平面，每平面 4 个数 [nx,ny,nz,d]：点在内当 dot(n,p)+d >= 0。 */
export interface I_FrustumPlanes {
    values: Float32Array;
}

/** 由相机真实基向量生成 6 视锥平面（写入复用缓冲，零分配）。 */
export function computeFrustumPlanes(
    camera: PerspectiveCamera,
    out?: I_FrustumPlanes,
): I_FrustumPlanes {
    const planes = out ?? { values: new Float32Array(24) };
    const origin: Vec3 = [
        camera.worldPosition[0],
        camera.worldPosition[1],
        camera.worldPosition[2],
    ];
    const back = norm([
        camera.BackOfViewMatrix[0],
        camera.BackOfViewMatrix[1],
        camera.BackOfViewMatrix[2],
    ]);
    const forward = norm([-back[0], -back[1], -back[2]]);
    const right = norm([
        camera.RightOfViewMatrix[0],
        camera.RightOfViewMatrix[1],
        camera.RightOfViewMatrix[2],
    ]);
    const up = norm([camera.UpOfViewMatrix[0], camera.UpOfViewMatrix[1], camera.UpOfViewMatrix[2]]);
    const tanY = Math.tan(camera.inpuValues.fov / 2);
    const tanX = tanY * camera.aspect;
    const near = camera.Near;
    const far = camera.Far;

    // 每平面法向（相机空间）→ 世界空间，并用 origin 求 d
    const setPlane = (i: number, nx: number, ny: number, nz: number): void => {
        const n = norm([nx, ny, nz]);
        const o = i * 4;
        planes.values[o] = n[0];
        planes.values[o + 1] = n[1];
        planes.values[o + 2] = n[2];
        planes.values[o + 3] = -dot(n, origin);
    };
    // near: forward；far: -forward（平面式 dot(n,p)+d>=0）
    // 近平面：dot(forward, p-origin) >= near → forward·p - forward·origin - near >= 0
    {
        const n = forward;
        const o = 0;
        planes.values[o] = n[0];
        planes.values[o + 1] = n[1];
        planes.values[o + 2] = n[2];
        planes.values[o + 3] = -dot(n, origin) - near;
    }
    // 远平面：dot(-forward, p-origin) >= -far → -forward·p + forward·origin + far >= 0
    {
        const n: Vec3 = [-forward[0], -forward[1], -forward[2]];
        const o = 4;
        planes.values[o] = n[0];
        planes.values[o + 1] = n[1];
        planes.values[o + 2] = n[2];
        planes.values[o + 3] = dot(forward, origin) + far;
    }
    // 左右上下：相机空间平面法向 = forward*tan ± right/up（按 WebGPU NDC）
    // 右：tanX*forward - right；左：tanX*forward + right
    // 上：tanY*forward - up；下：tanY*forward + up
    const world = (a: number, b: number, c: number): Vec3 => [
        forward[0] * a + right[0] * b + up[0] * c,
        forward[1] * a + right[1] * b + up[1] * c,
        forward[2] * a + right[2] * b + up[2] * c,
    ];
    setPlane(2, ...world(tanX, -1, 0));
    setPlane(3, ...world(tanX, 1, 0));
    setPlane(4, ...world(tanY, 0, -1));
    setPlane(5, ...world(tanY, 0, 1));
    return planes;
}

/** AABB 与 6 平面三态测试：box 完全在视锥内 / 完全在外 / 部分相交。 */
export function testBoxFrustum(box: Box3, planes: I_FrustumPlanes): E_FrustumTest {
    const c: Vec3 = [
        (box.min[0] + box.max[0]) / 2,
        (box.min[1] + box.max[1]) / 2,
        (box.min[2] + box.max[2]) / 2,
    ];
    const h: Vec3 = [
        (box.max[0] - box.min[0]) / 2,
        (box.max[1] - box.min[1]) / 2,
        (box.max[2] - box.min[2]) / 2,
    ];
    let allInside = true;
    for (let i = 0; i < 6; i++) {
        const o = i * 4;
        const nx = planes.values[o];
        const ny = planes.values[o + 1];
        const nz = planes.values[o + 2];
        const d = planes.values[o + 3];
        const centerDist = nx * c[0] + ny * c[1] + nz * c[2] + d;
        const radius = Math.abs(nx) * h[0] + Math.abs(ny) * h[1] + Math.abs(nz) * h[2];
        if (centerDist < -radius) return E_FrustumTest.outside;
        if (centerDist <= radius) allInside = false;
    }
    return allInside ? E_FrustumTest.inside : E_FrustumTest.intersecting;
}

/**
 * BVH 三态视锥查询：inside 整支收集免逐叶测试；outside 整支剪枝；intersecting 逐层下钻。
 * out 可复用（默认新建），返回可见叶数组。
 */
export function queryFrustum(
    tree: BvhTree,
    planes: I_FrustumPlanes,
    out?: I_BvhLeaf[],
): I_BvhLeaf[] {
    const result = out ?? [];
    result.length = 0;
    if (tree.rootIndex < 0) return result;

    const collectAll = (nodeIndex: number): void => {
        const node = tree.nodes[nodeIndex];
        if (node.leafIndex >= 0) {
            result.push(tree.leaves[node.leafIndex]);
            return;
        }
        if (node.left >= 0) collectAll(node.left);
        if (node.right >= 0) collectAll(node.right);
    };

    const visit = (nodeIndex: number): void => {
        const node = tree.nodes[nodeIndex];
        const test = testBoxFrustum(node.box, planes);
        if (test === E_FrustumTest.outside) return;
        if (test === E_FrustumTest.inside) {
            collectAll(nodeIndex);
            return;
        }
        if (node.leafIndex >= 0) {
            result.push(tree.leaves[node.leafIndex]);
            return;
        }
        if (node.left >= 0) visit(node.left);
        if (node.right >= 0) visit(node.right);
    };

    visit(tree.rootIndex);
    return result;
}
