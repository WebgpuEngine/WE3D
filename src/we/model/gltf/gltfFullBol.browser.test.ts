import { describe, expect, it } from 'vitest';

// 由 vitest.browser.config.ts 的 define 注入：云端 CI（SwiftShader）为 true，本机真 GPU 为 false。
declare const __WE3D_CI_SWIFTSHADER__: boolean;
import { createGLTFModel, GltfDataAtTransform, initScene, PerspectiveCamera } from '../../index';
import { E_BOLBufferType } from '../../core/bufferBlock/base';
import { isI_pointerStruct } from '../../core/bufferBlock/pointer';
import { frameStats } from '../../core/profile/frameStats';
import { gpuBufferStats } from '../../core/profile/gpuBufferStats';
import type { Scene } from '../../core/scene/scene';
import { collectStaticJobs } from '../../export/gltfStaticBol';

const FOX_URL = '/models/gltf/model/Fox/glTF-Binary/Fox.glb';
const ASSETS: string[] = [
    '/models/gltf/base/triangle/triangle.gltf',
    '/models/gltf/base/triangle/sparse.gltf',
    '/models/gltf/base/triangle/TriangleFan/TriangleFan.gltf',
    '/models/gltf/base/triangle/TriangleStrip/TriangleStrip.gltf',
    '/models/gltf/base/triangle/TriangleWithoutIndices/TriangleWithoutIndices.gltf',
    '/models/gltf/model/Box/glTF/Box.gltf',
    '/models/gltf/model/Box/glTF-Draco/Box.gltf',
    '/models/gltf/base/line/LineLoop.gltf',
    '/models/gltf/base/meshopt/Box.gltf',
];

async function withScene(run: (scene: Scene) => Promise<void>): Promise<void> {
    const canvas = document.createElement('canvas');
    canvas.id = 's7-5-canvas';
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

// Linux SwiftShader 下 withScene 的 device.queue.onSubmittedWorkDone() 稳定抛 Dawn
// "A valid external Instance reference no longer exists"（真 GPU 正常），仅真 GPU 验证。
describe.skipIf(__WE3D_CI_SWIFTSHADER__)('S7-5 · glTF 全量 static BOL 接入', () => {
    it('9 类代表资产的 accessor 均注册 static pointer 且统计可观测', async () => {
        await withScene(async (scene) => {
            for (const url of ASSETS) {
                gpuBufferStats.reset();
                const gltf = await createGLTFModel({ scene, url });
                const loader = gltf.DataLoader as GltfDataAtTransform;
                const jobs = collectStaticJobs(loader);

                expect(jobs.length, `${url} accessor 数`).toBeGreaterThan(0);
                expect(loader.gltfStaticPointers.size, `${url} pointer 数`).toBe(jobs.length);
                expect(
                    gltf.gltfStaticBolIds.vertex ?? gltf.gltfStaticBolIds.index,
                    `${url} static BOL`,
                ).toBeDefined();

                const first = jobs[0];
                const pointer = loader.gltfStaticPointers.get(first.key);
                expect(pointer, `${url} 首个 pointer`).toBeDefined();
                expect(isI_pointerStruct(loader.getGPUBuffer(first.accessorID, first.useFor))).toBe(
                    true,
                );

                const snapshot = gpuBufferStats.snapshot();
                const stat = snapshot.vram.bolByType.find(
                    (entry) => entry.type === E_BOLBufferType.static,
                );
                expect(stat?.used ?? 0, `${url} BOL used`).toBeGreaterThan(0);

                console.log(
                    `[S7-5] asset=${url} accessors=${jobs.length} pointers=${loader.gltfStaticPointers.size} gltfCount=${snapshot.bufferCount.gltf} bolCount=${snapshot.bufferCount.bol} bolTotal=${snapshot.vram.bolTotal} used=${stat?.used ?? 0}`,
                );
                gltf.detachData();
            }
        });
    });

    it('Fox.glb 真实首帧执行无 validation error 并记录耗时', async () => {
        await withScene(async (scene) => {
            gpuBufferStats.reset();
            frameStats.reset();
            const camera = new PerspectiveCamera({
                fov: Math.PI / 3,
                aspect: scene.aspect,
                near: 0.1,
                far: 100,
                position: [0, 0, 3],
                lookAt: [0, 0, 0],
            });
            await scene.add(camera);

            const t0 = performance.now();
            const gltf = await createGLTFModel({ scene, url: FOX_URL });
            await scene.add(gltf);

            scene.device.pushErrorScope('validation');
            frameStats.beginFrame(0);
            gpuBufferStats.beginFrame();
            const timerNow = performance.now();
            scene.clock.update();
            await scene.onBeforeUpdate();
            await scene.update();
            scene.render();
            await scene.renderToSurface();
            await scene.cleanUp();
            frameStats.endFrame(performance.now() - timerNow);
            const timeToFirstFrameMS = performance.now() - t0;
            const validation = await scene.device.popErrorScope();

            expect(validation?.message).toBeUndefined();
            console.log(
                `[S7-5] firstFrame model=Fox.glb timeToFirstFrameMS=${timeToFirstFrameMS.toFixed(3)} cpuFrameMS=${frameStats.report(1).latest.cpuFrameMS.toFixed(3)}`,
            );
            gltf.detachData();
        });
    });
});
