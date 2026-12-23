import { describe, it, expect } from 'vitest';
import { quaternionToAxisAngle, applyGpuInstancing } from './gpuInstancingApplier';

describe('S9-2-a · quaternionToAxisAngle（四元数 → 轴角）', () => {
    it('单位四元数 → 恒等旋转（angle=0）', () => {
        expect(quaternionToAxisAngle([0, 0, 0, 1])).toEqual([0, 1, 0, 0]);
    });

    it('绕 Y 轴 90° 四元数 → 轴角 angle≈π/2', () => {
        const s = Math.sin(Math.PI / 4);
        const c = Math.cos(Math.PI / 4);
        const [x, y, z, angle] = quaternionToAxisAngle([0, s, 0, c]);
        expect(x).toBeCloseTo(0, 6);
        expect(y).toBeCloseTo(1, 6);
        expect(z).toBeCloseTo(0, 6);
        expect(angle).toBeCloseTo(Math.PI / 2, 6);
    });
});

describe('S9-2-a · applyGpuInstancing（扩展 → I_entityInstance）', () => {
    const read = async (index: number): Promise<number[]> => {
        const table: Record<number, number[]> = {
            0: [1, 0, 0, -1, 0, 0], // TRANSLATION ×2
            1: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5], // SCALE ×2
            2: [0, 0, 0, 1, 0, 0, 0, 1], // ROTATION ×2（单位四元数）
        };
        return table[index] ?? [];
    };

    it('完整三属性：numInstances/position/scale/rotate 正确', async () => {
        const result = await applyGpuInstancing(
            {
                EXT_mesh_gpu_instancing: {
                    attributes: { TRANSLATION: 0, SCALE: 1, ROTATION: 2 },
                },
            },
            read,
        );
        expect(result).toBeDefined();
        expect(result!.numInstances).toBe(2);
        expect(result!.position).toEqual([1, 0, 0, -1, 0, 0]);
        expect(result!.scale).toEqual([0.5, 0.5, 0.5, 0.5, 0.5, 0.5]);
        expect(result!.rotate).toEqual([0, 1, 0, 0, 0, 1, 0, 0]);
    });

    it('仅 TRANSLATION：只有 position，无 scale/rotate', async () => {
        const result = await applyGpuInstancing(
            { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 0 } } },
            read,
        );
        expect(result!.numInstances).toBe(2);
        expect(result!.scale).toBeUndefined();
        expect(result!.rotate).toBeUndefined();
    });

    it('无扩展 / 无 TRANSLATION / 无 attributes → undefined', async () => {
        expect(await applyGpuInstancing(undefined, read)).toBeUndefined();
        expect(await applyGpuInstancing({}, read)).toBeUndefined();
        expect(
            await applyGpuInstancing(
                { EXT_mesh_gpu_instancing: { attributes: { SCALE: 1 } } },
                read,
            ),
        ).toBeUndefined();
        expect(await applyGpuInstancing({ EXT_mesh_gpu_instancing: {} }, read)).toBeUndefined();
    });
});
