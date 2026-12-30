import { describe, expect, it } from 'vitest';

// 由 vitest.browser.config.ts 的 define 注入：云端 CI（SwiftShader）为 true，本机真 GPU 为 false。
declare const __WE3D_CI_SWIFTSHADER__: boolean;
import {
    createDefaultGltfMaterialDescription,
    E_ToneMappingType,
    GltfPBRMaterial,
    initScene,
    Mesh,
    PerspectiveCamera,
    PlaneGeometry,
    type IV_PerspectiveCamera,
} from '../../index';
import { E_GBufferNames } from '../gbuffers/base';
import type { Scene } from '../scene/scene';
import { isI_pointerStruct, type I_pointerStruct } from './pointer';

const V_camera: IV_PerspectiveCamera = {
    aspect: 1,
    fov: Math.PI / 3,
    near: 0.1,
    far: 10,
    position: [0, 0, 3],
    lookAt: [0, 0, 0],
};

async function withScene(verify: (scene: Scene) => Promise<void>) {
    const canvas = document.createElement('canvas');
    canvas.id = 'bol-pointer-gpubufferview-test';
    canvas.style.width = '600px';
    canvas.style.height = '600px';
    document.body.append(canvas);
    try {
        const scene = await initScene({
            runImmediately: true,
            initConfig: {
                canvas: canvas.id,
                useDevicePixelRatio: false,
                renderMode: 'clusteredForward',
                backgroudColor: [0, 0, 0, 1],
                toneMapping: E_ToneMappingType.linear,
            },
        });
        scene.lightsManager.ambientLight.Intensity = 0;
        const errors: string[] = [];
        scene.device.addEventListener('uncapturederror', (event) =>
            errors.push(event.error.message),
        );
        scene.device.pushErrorScope('validation');
        try {
            await verify(scene);
        } finally {
            await scene.device.queue.onSubmittedWorkDone();
            const validation = await scene.device.popErrorScope();
            scene.device.destroy();
            expect(validation?.message).toBeUndefined();
            expect(errors).toEqual([]);
        }
    } finally {
        canvas.remove();
    }
}

async function renderFrame(scene: Scene) {
    scene.clock.update();
    await scene.onBeforeUpdate();
    await scene.update();
    scene.render();
    await scene.renderToSurface();
    await scene.cleanUp();
}

async function readPixel(device: GPUDevice, texture: GPUTexture, x: number, y: number) {
    // rgba16float 的单像素（4×half）占 8 字节，按 WebGPU 要求 bytesPerRow 256 对齐
    const bytesPerRow = 256;
    const buffer = device.createBuffer({
        size: bytesPerRow,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    try {
        const encoder = device.createCommandEncoder();
        encoder.copyTextureToBuffer(
            { texture, origin: [x, y] },
            { buffer, bytesPerRow },
            { width: 1, height: 1 },
        );
        device.queue.submit([encoder.finish()]);
        await buffer.mapAsync(GPUMapMode.READ);
        // color GBuffer 为 rgba16float：用 half 解析，而非 Uint8
        const values = new Uint16Array(buffer.getMappedRange(), 0, 4);
        return Array.from(values, (bits) => halfToFloat(bits));
    } finally {
        buffer.destroy();
    }
}

function halfToFloat(bits: number) {
    const exponent = (bits >> 10) & 31;
    const fraction = (bits & 1023) / 1024;
    if (exponent === 31) return NaN;
    const magnitude = exponent ? (1 + fraction) * 2 ** (exponent - 15) : fraction * 2 ** -14;
    return (bits & 0x8000) === 0 ? magnitude : -magnitude;
}

function makeEmissivePlane(emissive: [number, number, number]) {
    const description = createDefaultGltfMaterialDescription();
    description.pbrMetallicRoughness.baseColorFactor = [0, 0, 0, 1];
    description.emissiveFactor = emissive;
    description.extensions.KHR_materials_emissive_strength = { emissiveStrength: 1 };
    return new Mesh({
        material: new GltfPBRMaterial({ description }),
        attributes: { geometry: new PlaneGeometry({ width: 2, height: 2 }) },
        position: [0, 0, 0],
    });
}

/** 找出由几何体顶点/索引走 pointer 路径创建的 pointer（带 owner 的） */
function geometryPointers(scene: Scene): I_pointerStruct[] {
    return Array.from(scene.BPC.pointers.pointers.values()).filter(
        (p) => p.owner !== undefined && p.name !== '',
    );
}

// Linux SwiftShader 下 withScene 的 device.queue.onSubmittedWorkDone() 稳定抛 Dawn
// "A valid external Instance reference no longer exists"（真 GPU 正常），仅真 GPU 验证。
describe.skipIf(__WE3D_CI_SWIFTSHADER__)(
    'BOL pointer.gpuBufferView · 真实 WebGPU 绑定与渲染',
    () => {
        it('几何体走 pointer 顶点/索引路径，gpuBufferView 真实绑定且渲染出预期像素', async () => {
            await withScene(async (scene) => {
                const camera = new PerspectiveCamera(V_camera);
                await scene.add(camera);
                await scene.add(makeEmissivePlane([0, 0, 1]));

                const color =
                    scene.cameraManager.GBufferManager.GBuffer[camera.UUID].clusteredForward!
                        .GBuffer[E_GBufferNames.color];
                await renderFrame(scene);

                // 几何体确实走了 pointer 路径（DC 顶点来自 BOL pointer，带 owner）
                const vps = geometryPointers(scene);
                expect(vps.length).toBeGreaterThan(0);
                for (const p of vps) {
                    expect(isI_pointerStruct(p)).toBe(true);
                    expect(p.gpuBufferView.buffer).toBeInstanceOf(GPUBuffer);
                    expect(p.gpuBufferView.size).toBeGreaterThan(0);
                    expect(p.gpuBufferView.offset! % 4).toBe(0);
                }

                // 真实渲染：中心像素为 emissive 蓝色
                expect(await readPixel(scene.device, color, 300, 300)).toEqual([0, 0, 1, 1]);
            });
        });

        it('block rebuild 改变 pointer.gpuBufferView.offset 后，DC 用它渲染仍得到相同像素', async () => {
            await withScene(async (scene) => {
                const camera = new PerspectiveCamera(V_camera);
                await scene.add(camera);
                await scene.add(makeEmissivePlane([0.125, 0.25, 0.5]));

                // 在首次渲染（DC 创建几何体 pointer）之前，先放一个 head pointer 占住块首
                // 这样几何体 pointer 会在 head 之后分配；释放 head + rebuild 后它们必然前移
                const head = scene.BPC.pointers.createPointer({
                    name: 'head-for-rebuild',
                    byteSize: 64,
                    type: 'VS' as never,
                    viewType: 'f32',
                });
                head.cpuBufferView.fill(0);

                const color =
                    scene.cameraManager.GBufferManager.GBuffer[camera.UUID].clusteredForward!
                        .GBuffer[E_GBufferNames.color];
                await renderFrame(scene);
                const beforePixel = await readPixel(scene.device, color, 300, 300);
                expect(beforePixel).toEqual([0.125, 0.25, 0.5, 1]);

                const vps = geometryPointers(scene);
                expect(vps.length).toBeGreaterThan(0);
                const offsetsBefore = vps.map((p) => ({
                    id: p.pointerID,
                    offset: p.gpuBufferView.offset,
                }));
                expect(offsetsBefore.some((o) => o.offset! > 0)).toBe(true);

                // 释放块首 head 并 rebuild → 同块 pointer 紧排前移，gpuBufferView.offset 同步变换
                const headBol = scene.BPC.BOLs.all.get(head.BolID)!;
                scene.BPC.pointers.releasePointer(head.pointerID);
                headBol.rebuild();

                for (const p of geometryPointers(scene)) {
                    expect(p.gpuBufferView.offset).toBe(p.offset); // gpuBufferView 与 pointer 同步
                    expect(p.gpuBufferView.buffer).toBeInstanceOf(GPUBuffer);
                }
                // 注：offset 数值变换由 node 单测 pointerDC.test.ts 用同块 pointer 验证；
                // browser 层聚焦「rebuild 后真实 WebGPU 绑定渲染仍正确」（几何体 pointer 可能在不同块，offset 未必变）。

                // rebuild 后再次渲染，像素必须一致（DC 用变换后的 gpuBufferView 仍正确绑定）
                await renderFrame(scene);
                expect(await readPixel(scene.device, color, 300, 300)).toEqual(beforePixel);
            });
        });
    },
);
