import { describe, expect, it } from 'vitest';
import { createGLTFModel, GltfDataAtTransform, initScene } from '../../index';
import { E_BOLBufferType } from '../../core/bufferBlock/base';
import { gpuBufferStats } from '../../core/profile/gpuBufferStats';
import type { Scene } from '../../core/scene/scene';

const FOX_URL = '/models/gltf/model/Fox/glTF-Binary/Fox.glb';
const RESOURCE_KEY = `${FOX_URL}|vertex`;

async function withScene(run: (scene: Scene) => Promise<void>): Promise<void> {
    const canvas = document.createElement('canvas');
    canvas.id = 's7-4-lifecycle-canvas';
    document.body.appendChild(canvas);
    let scene: Scene | undefined;
    try {
        scene = await initScene({
            runImmediately: true,
            initConfig: {
                canvas: canvas.id,
                backgroudColor: [0, 0, 0, 1],
                useDevicePixelRatio: false,
            },
        });
        await run(scene);
    } finally {
        if (scene) {
            await scene.device.queue.onSubmittedWorkDone();
            scene.device.destroy();
        }
        canvas.remove();
    }
}

describe('S7-4 · glTF static 资源生命周期', () => {
    it('同 URL 两模型共享 BOL/pointer，最后一个 owner 释放时才销毁', async () => {
        await withScene(async (scene) => {
            gpuBufferStats.reset();
            const gltfA = await createGLTFModel({ scene, url: FOX_URL });
            const gltfB = await createGLTFModel({ scene, url: FOX_URL });
            const loaderA = gltfA.DataLoader as GltfDataAtTransform;
            const loaderB = gltfB.DataLoader as GltfDataAtTransform;
            const registry = scene.BPC.gltfStaticBolRegistry;

            expect(gltfA.gltfStaticBolIds.vertex).toBe(gltfB.gltfStaticBolIds.vertex);
            expect(scene.BPC.BOLs[E_BOLBufferType.static].size).toBe(1);
            expect(loaderA.gltfStaticPointers.get('0:vertex')).toBe(
                loaderB.gltfStaticPointers.get('0:vertex'),
            );
            expect(registry.get(RESOURCE_KEY)?.owners.size).toBe(2);

            const pointer = loaderB.gltfStaticPointers.get('0:vertex')!;
            gltfA.detachData();
            expect(registry.get(RESOURCE_KEY)?.owners.size).toBe(1);
            expect(scene.BPC.BOLs[E_BOLBufferType.static].size).toBe(1);
            expect(scene.pointers.getPointer(pointer.pointerID)).toBe(pointer);
            expect(loaderB.gltfStaticPointers.get('0:vertex')).toBe(pointer);
            expect(loaderA.getGPUBuffer(0)).toBeUndefined();

            gltfB.detachData();
            expect(registry.get(RESOURCE_KEY)).toBeUndefined();
            expect(scene.BPC.BOLs[E_BOLBufferType.static].size).toBe(0);
            expect(gpuBufferStats.snapshot().bufferCount.bol).toBe(0);
        });
    });

    it('同一模型多实例：移除一个实例不释放模型级资源，全部移除后才释放', async () => {
        await withScene(async (scene) => {
            gpuBufferStats.reset();
            const gltf = await createGLTFModel({ scene, url: FOX_URL });
            const loader = gltf.DataLoader as GltfDataAtTransform;
            const instanceA = await scene.add(gltf);
            const instanceB = await scene.add(gltf);
            const pointer = loader.gltfStaticPointers.get('0:vertex')!;

            expect(scene.BPC.gltfStaticBolRegistry.get(RESOURCE_KEY)?.owners.size).toBe(1);

            instanceA.destroy();
            expect(scene.BPC.gltfStaticBolRegistry.get(RESOURCE_KEY) !== undefined).toBe(true);
            expect(scene.pointers.getPointer(pointer.pointerID) === pointer).toBe(true);

            instanceB.destroy();
            expect(scene.BPC.gltfStaticBolRegistry.get(RESOURCE_KEY) === undefined).toBe(true);
            expect(scene.BPC.BOLs[E_BOLBufferType.static].size).toBe(0);
        });
    });
});
