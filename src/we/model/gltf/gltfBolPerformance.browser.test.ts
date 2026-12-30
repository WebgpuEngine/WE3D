import { describe, expect, it, vi } from 'vitest';

// 由 vitest.browser.config.ts 的 define 注入：云端 CI（SwiftShader）为 true，本机真 GPU 为 false。
declare const __WE3D_CI_SWIFTSHADER__: boolean;
import { createGLTFModel, GltfDataAtTransform, initScene, PerspectiveCamera } from '../../index';
import { E_BOLBufferType } from '../../core/bufferBlock/base';
import { frameStats } from '../../core/profile/frameStats';
import { gpuBufferStats } from '../../core/profile/gpuBufferStats';
import type { Scene } from '../../core/scene/scene';

const MODEL_URL = '/models/gltf/model/Fox/glTF-Binary/Fox.glb';
type T_Mode = 'baseline' | 'bol';

async function withScene(run: (scene: Scene) => Promise<void>): Promise<void> {
    const canvas = document.createElement('canvas');
    canvas.id = 's7-perf-canvas';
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

async function createModel(scene: Scene, mode: T_Mode) {
    if (mode === 'bol') return createGLTFModel({ scene, url: MODEL_URL });
    // baseline：临时隐藏 scene.BPC，使 loader 不注入 static BOL；渲染前恢复。
    const bpc = scene.BPC;
    scene.BPC = undefined as unknown as typeof scene.BPC;
    try {
        return await createGLTFModel({ scene, url: MODEL_URL });
    } finally {
        scene.BPC = bpc;
    }
}

async function measure(mode: T_Mode, iteration: number): Promise<void> {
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

        const loadSpy = vi.spyOn(scene.device.queue, 'writeBuffer');
        const t0 = performance.now();
        const gltf = await createModel(scene, mode);
        const dataPrepMS = performance.now() - t0;
        const loadWriteCalls = loadSpy.mock.calls.length;
        loadSpy.mockRestore();

        await scene.add(gltf);
        const steadySpy = vi.spyOn(scene.device.queue, 'writeBuffer');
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
        const frameWriteCalls = steadySpy.mock.calls.length;
        steadySpy.mockRestore();
        await scene.device.queue.onSubmittedWorkDone();
        const validation = await scene.device.popErrorScope();

        const snapshot = gpuBufferStats.snapshot();
        const stat = snapshot.vram.bolByType.find((entry) => entry.type === E_BOLBufferType.static);
        console.log(
            `[S7-PERF] iter=${iteration} mode=${mode} dataPrepMS=${dataPrepMS.toFixed(3)} timeToFirstFrameMS=${timeToFirstFrameMS.toFixed(3)} cpuFrameMS=${frameStats.report(1).latest.cpuFrameMS.toFixed(3)} loadWriteCalls=${loadWriteCalls} frameWriteCalls=${frameWriteCalls} gltfCount=${snapshot.bufferCount.gltf} gltfBytes=${snapshot.vram.gltf} bolCount=${snapshot.bufferCount.bol} bolTotal=${snapshot.vram.bolTotal} used=${stat?.used ?? 0}`,
        );
        expect(validation?.message).toBeUndefined();
        expect(gltf.DataLoader).toBeInstanceOf(GltfDataAtTransform);
        if (mode === 'bol') expect(loadWriteCalls).toBeLessThanOrEqual(2);
        else expect(loadWriteCalls).toBeGreaterThanOrEqual(3);
        gltf.detachData();
    });
}

// Linux SwiftShader 下 withScene 的 device.queue.onSubmittedWorkDone() 稳定抛 Dawn
// "A valid external Instance reference no longer exists"（真 GPU 正常），仅真 GPU 验证。
describe.skipIf(__WE3D_CI_SWIFTSHADER__)('S7 性能收益 · baseline vs static BOL', () => {
    it('真实 GPU 交替采样 5 轮并记录指标', async () => {
        for (let iteration = 1; iteration <= 5; iteration++) {
            await measure('baseline', iteration);
            await measure('bol', iteration);
        }
    });
});
