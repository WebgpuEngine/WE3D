import { describe, expect, it } from 'vitest';
import { PerspectiveCamera } from '../camera/perspectiveCamera';
import { Scene } from '../scene/scene';
import { getDeferResourceDiagnostics } from '../scene/sceneDeferDiagnostics';

/** S5-3 · 资源与 RPD 的 GPU 佐证（对应 console 自检示例 01/02/03/04/05/06/07/08/10/11） */
describe('S5-3 · defer B+ resources and RPD', () => {
    it('creates lobePixel0 target, material storage buffer, group2 bindings and stays pixel-neutral', async () => {
        const canvas = document.createElement('canvas');
        canvas.id = 's53-defer-resources';
        canvas.style.width = '96px';
        canvas.style.height = '96px';
        document.body.append(canvas);
        const scene = new Scene({
            canvas: canvas.id,
            useDevicePixelRatio: false,
            renderMode: 'deferRender',
            backgroudColor: [0, 0, 0, 1],
        });
        await scene.init();
        scene.device.pushErrorScope('validation');
        try {
            const camera = new PerspectiveCamera({
                aspect: 1,
                fov: Math.PI / 3,
                near: 0.1,
                far: 10,
                position: [0, 0, 3],
            });
            await scene.add(camera);

            await scene.onBeforeUpdate();
            await scene.update();
            scene.render();
            await scene.device.queue.onSubmittedWorkDone();

            const d = await getDeferResourceDiagnostics(scene);
            expect(d.requiredBytesPerSample).toBe(56);
            expect(d.adapterBytesPerSample).toBeGreaterThanOrEqual(56);
            expect(d.forwardTargets).toBe(6);
            expect(d.forwardBytes).toBe(56);
            expect(d.msaaInfoTargets).toBe(5);
            expect(d.msaaInfoBytes).toBe(48);
            expect(d.lobePixel0?.format).toBe('rgba32uint');
            expect(d.forwardTargetNames).toContain('lobePixel1');
            expect(d.lobePixel0NonZeroWords).toBe(0);
            expect(d.materialTable.stride).toBe(96);
            expect(d.materialTable.bufferBytes).toBe(d.materialTable.capacity * 96);
            expect(d.materialTable.lookupOk).toBe(true);
            expect(d.materialTable.versionAfterUpdate).toBeGreaterThan(d.materialTable.version);
            // map 读回 GPUBuffer 的 entityID → materialId 与 featureMask，与 CPU 侧比对。
            const readback = d.materialTable.gpuReadback;
            expect(readback).toBeDefined();
            expect(readback!.matchesCPU).toBe(true);
            expect(readback!.entity0FeatureMaskLow).toBe(0x5a3d5a3d);
            expect(readback!.entity0MaterialId).toBe(readback!.cpuMaterialId);
            expect(readback!.entity0MaterialId).toBeGreaterThan(0); // 非零哨兵之后的首个探针槽
            expect(d.deferBindings.groupCount).toBe(4);
            expect(d.deferBindings.iblGroup).toBe(3);
            expect(d.deferBindings.idBinding).toBe(2);
            expect(d.deferBindings.lobePixelBinding).toBe(9);
            expect(d.deferBindings.materialStorageGroup).toBe(2);
            expect(d.slotBudget.every((s) => s.slots <= 16 || s.overBudget)).toBe(true);

            // 换代后 lobePixel0 仍存在，且无 validation error。
            await scene.cameraManager.onResize();
            const after = await getDeferResourceDiagnostics(scene);
            expect(after.lobePixel0?.format).toBe('rgba32uint');
            expect((await scene.device.popErrorScope())?.message).toBeUndefined();
        } finally {
            canvas.remove();
        }
    });
});
