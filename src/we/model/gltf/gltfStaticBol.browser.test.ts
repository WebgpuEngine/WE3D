import { describe, expect, it } from 'vitest';

// 由 vitest.browser.config.ts 的 define 注入：云端 CI（SwiftShader）为 true，本机真 GPU 为 false。
declare const __WE3D_CI_SWIFTSHADER__: boolean;
import { createGLTFModel, GltfDataAtTransform, initScene, PerspectiveCamera } from '../../index';
import { E_BOLBufferType } from '../../core/bufferBlock/base';
import { isI_pointerStruct } from '../../core/bufferBlock/pointer';
import { gpuBufferStats } from '../../core/profile/gpuBufferStats';
import type { Scene } from '../../core/scene/scene';
import { E_accessorUseFor } from './base';
import { collectStaticJobs, packStaticJobs } from '../../export/gltfStaticBol';

const MODEL_URL = '/models/gltf/model/Fox/glTF-Binary/Fox.glb';

async function withScene(run: (scene: Scene) => Promise<void>): Promise<void> {
    const canvas = document.createElement('canvas');
    canvas.id = 's7-1-canvas';
    document.body.appendChild(canvas);
    let scene: Scene | undefined;
    try {
        scene = await initScene({
            // initScene 的 runImmediately=true 才禁用自动循环（fn.ts:17-23）。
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

// Linux SwiftShader 下 withScene 的 device.queue.onSubmittedWorkDone() 稳定抛 Dawn
// "A valid external Instance reference no longer exists"（真 GPU 正常），仅真 GPU 验证。
describe.skipIf(__WE3D_CI_SWIFTSHADER__)('S7-1 · BPC/Pointers 显式注入与 static BOL 建块', () => {
    it('createGLTFModel 注入 scene.BPC/pointers，按用途建块且渲染路径不变', async () => {
        await withScene(async (scene) => {
            gpuBufferStats.reset();
            const camera = new PerspectiveCamera({
                fov: Math.PI / 3,
                aspect: scene.aspect,
                near: 0.1,
                far: 100,
                position: [0, 0, 3],
                lookAt: [0, 0, 0],
            });
            await scene.add(camera);

            const gltf = await createGLTFModel({ scene, url: MODEL_URL });
            const loader = gltf.DataLoader as GltfDataAtTransform;

            expect(gltf.BPC).toBe(scene.BPC);
            expect(gltf.pointers).toBe(scene.pointers);
            expect(loader.bpc).toBe(scene.BPC);
            expect(loader.pointers).toBe(scene.pointers);

            const vertexId = gltf.gltfStaticBolIds.vertex;
            expect(vertexId, 'Fox.glb 应建顶点块').toBeDefined();
            expect(gltf.gltfStaticBolIds.index, '无索引模型不建索引块').toBeUndefined();
            const bol = scene.BPC.BOLs[E_BOLBufferType.static].get(vertexId!)!;
            expect(bol.name).toBe('gltf-vertex');
            expect(bol.inputValues.owner).toBe(gltf);
            expect(bol.inputValues.type).toBe(E_BOLBufferType.static);
            expect(loader.gltfStaticBolIds.vertex).toBe(vertexId);

            // offset 契约：S7-1 预灌数据顺序与共享 helper 重算结果一致。
            const recomputed = packStaticJobs(collectStaticJobs(loader));
            expect([...(loader.gltfStaticBolEntries.vertex ?? new Map())]).toEqual([
                ...recomputed.entries,
            ]);
            expect(bol.inputValues.data?.buffer.byteLength).toBe(recomputed.packed.byteLength);

            const afterLoad = gpuBufferStats.snapshot();
            const staticEntry = afterLoad.vram.bolByType.find(
                (entry) => entry.type === E_BOLBufferType.static,
            );
            const expectedUsed = [...(loader.gltfStaticBolEntries.vertex?.values() ?? [])].reduce(
                (sum, entry) => sum + entry.byteLength,
                0,
            );
            expect(afterLoad.bufferCount.bol).toBe(1);
            expect(staticEntry?.used ?? 0).toBe(expectedUsed);
            expect(afterLoad.vram.bolTotal).toBeGreaterThanOrEqual(64 * 1024);

            // S7-2：注入路径返回 static pointer，bundle/守卫已原子放宽。
            const bundle = (await loader.generateAccessor(
                0,
                'POSITION',
                E_accessorUseFor.vertex,
            )) as { buffer: unknown };
            expect(isI_pointerStruct(bundle.buffer)).toBe(true);
            expect(isI_pointerStruct(loader.getGPUBuffer(0, E_accessorUseFor.vertex))).toBe(true);

            await scene.add(gltf);
            scene.device.pushErrorScope('validation');
            scene.clock.update();
            await scene.onBeforeUpdate();
            await scene.update();
            scene.render();
            await scene.renderToSurface();
            await scene.cleanUp();
            const validation = await scene.device.popErrorScope();
            expect(validation?.message).toBeUndefined();

            gltf.releaseGltfStaticBols();
            expect(scene.BPC.BOLs[E_BOLBufferType.static].has(vertexId!)).toBe(false);
            expect(gpuBufferStats.snapshot().bufferCount.bol).toBe(0);
        });
    });
});
