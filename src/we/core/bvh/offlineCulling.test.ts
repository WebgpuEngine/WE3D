import { describe, it, expect } from 'vitest';
import type { PerspectiveCamera } from '../camera/perspectiveCamera';
import type { Box3 } from '../math/Box';
import { BvhTree } from './BvhTree';
import { computeFrustumPlanes, queryFrustum } from './frustum';
import { E_BvhMargin, type I_BvhLeaf } from './bvhTypes';

/** S8-0 culling 场景相机（position [2,3,8], lookAt 原点, fov 2π/5, aspect 1）。 */
const makeS8Camera = (): PerspectiveCamera => {
    const p: [number, number, number] = [2, 3, 8];
    const d: [number, number, number] = [-2, -3, -8];
    const len = Math.hypot(...d) || 1;
    const f: [number, number, number] = [d[0] / len, d[1] / len, d[2] / len];
    const r: [number, number, number] = [f[2], 0, -f[0]];
    const rl = Math.hypot(...r) || 1;
    const rn: [number, number, number] = [r[0] / rl, r[1] / rl, r[2] / rl];
    const u: [number, number, number] = [
        rn[1] * f[2] - rn[2] * f[1],
        rn[2] * f[0] - rn[0] * f[2],
        rn[0] * f[1] - rn[1] * f[0],
    ];
    return {
        worldPosition: p,
        BackOfViewMatrix: [-f[0], -f[1], -f[2], 0],
        RightOfViewMatrix: [rn[0], rn[1], rn[2], 0],
        UpOfViewMatrix: [u[0], u[1], u[2], 0],
        Near: 0.01,
        Far: 100,
        aspect: 1,
        inpuValues: { fov: (2 * Math.PI) / 5 },
    } as unknown as PerspectiveCamera;
};

describe('S8-1-d · culling 场景离线 BVH 查询（与 S8-0 基线对照）', () => {
    it('256 entity 场景：BVH 剪枝剔除绝大多数视锥外叶，visible 数量远小于总数', () => {
        const leaves: I_BvhLeaf[] = [];
        for (let gx = 0; gx < 16; gx++) {
            for (let gz = 0; gz < 16; gz++) {
                const x = (gx - 8) * 6;
                const z = (gz - 8) * 6;
                const b: Box3 = { min: [x - 0.5, -0.5, z - 0.5], max: [x + 0.5, 0.5, z + 0.5] };
                leaves.push({ node: {} as I_BvhLeaf['node'], box: b, margin: E_BvhMargin.dynamic });
            }
        }
        const tree = new BvhTree({ leaves });
        const planes = computeFrustumPlanes(makeS8Camera());
        const visible = queryFrustum(tree, planes);
        const visibleSet = new Set(visible);
        const outside = leaves.filter((l) => !visibleSet.has(l)).length;

        // S8-0 基线：256 entity，2D 俯视视锥内约 69、估算视锥外 ~236；
        // margin 外扩 + 相机 stub 精度使此处 visible≈78 / outside≈178，量级一致即可
        expect(leaves.length).toBe(256);
        expect(visible.length).toBeGreaterThan(0);
        expect(visible.length).toBeLessThan(leaves.length / 2);
        expect(outside).toBeGreaterThan(leaves.length / 2);
    });
});
