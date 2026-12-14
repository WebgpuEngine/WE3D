import { describe, expect, it } from 'vitest';
import { CopyCommandT2T } from '../command/copyCommandT2T';
import { E_GBufferNames } from '../gbuffers/base';
import { Scene } from '../scene/scene';
import { PerspectiveCamera } from './perspectiveCamera';

describe('S5-2 · defer copyback for every camera', () => {
    it('generates a finalRender.color → gbuffers.color copyback for non-default cameras', async () => {
        const canvas = document.createElement('canvas');
        canvas.id = 's52-defer-copyback';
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
        devicePushErrorScope(scene.device);
        try {
            const cameraA = new PerspectiveCamera({
                aspect: 1,
                fov: Math.PI / 3,
                near: 0.1,
                far: 10,
                position: [0, 0, 3],
                lookAt: [0, 0, 0],
            });
            const cameraB = new PerspectiveCamera({
                aspect: 1,
                fov: Math.PI / 3,
                near: 0.1,
                far: 10,
                position: [2, 0, 3],
                lookAt: [2, 0, 0],
                size: { width: 64, height: 48 },
                viewport: { x: 4, y: 6, width: 56, height: 40, minDepth: 0, maxDepth: 1 },
            });
            await scene.add(cameraA);
            await scene.add(cameraB);
            expect(scene.defaultCamera.UUID).toBe(cameraA.UUID);
            expect(scene.cameraManager.deferRender).toBe(true);

            const dcg = scene.cameraManager.deferDCG;
            dcg.clear();
            dcg.add(cameraA.UUID);
            dcg.add(cameraB.UUID);

            for (const camera of [cameraA, cameraB]) {
                const commands = dcg.dcArray[camera.UUID];
                const copybacks = commands.filter((c) => c instanceof CopyCommandT2T);
                expect(copybacks.length, `copyback count for ${camera.UUID}`).toBe(1);
                const copy = copybacks[0] as CopyCommandT2T;
                const gbufferColor = scene.cameraManager.getGBufferTextureByUUID(
                    camera.UUID,
                    E_GBufferNames.color,
                );
                expect(copy.input.A).toBe(
                    scene.cameraManager.GBufferManager.GBuffer[camera.UUID].finalRender.color,
                );
                expect(copy.input.B).toBe(gbufferColor);
                expect(copy.input.size).toEqual({
                    width: gbufferColor.width,
                    height: gbufferColor.height,
                });
            }
            expect((await scene.device.popErrorScope())?.message).toBeUndefined();
        } finally {
            canvas.remove();
        }
    });
});

function devicePushErrorScope(device: GPUDevice) {
    device.pushErrorScope('validation');
}
