import { describe, expect, it, vi } from 'vitest';

// 由 vitest.browser.config.ts 的 define 注入：云端 CI（SwiftShader）为 true，本机真 GPU 为 false。
declare const __WE3D_CI_SWIFTSHADER__: boolean;
import {
    createDefaultGltfMaterialDescription,
    createGLTFModel,
    ColorMaterial,
    DirectionalLight,
    E_renderPassName,
    E_ToneMappingType,
    GltfPBRMaterial,
    initScene,
    Mesh,
    OrthographicCamera,
    PerspectiveCamera,
    PlaneGeometry,
    PointLight,
    SpotLight,
    type IV_Scene,
    type IV_PerspectiveCamera,
} from '../../index';
import { E_GBufferNames } from '../gbuffers/base';
import { ComputeCommand } from '../command/ComputeCommand';
import ClusterLightTable from '../clusteredForward/clusterLightTable';
import type { Scene } from './scene';

const V_camera: IV_PerspectiveCamera = {
    aspect: 1,
    fov: Math.PI / 3,
    near: 0.1,
    far: 10,
    position: [0, 0, 3],
    lookAt: [0, 0, 0],
};

async function withScene(input: Omit<IV_Scene, 'canvas'>, verify: (scene: Scene) => Promise<void>) {
    const canvas = document.createElement('canvas');
    canvas.id = 'clustered-forward-test';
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
                // S8-3：本文件白盒断言直接检查 RC[clusteredForward] 队列内容与 pipeline 隔离；
                // 排序开启时命令迁入 sortedOpaque，故显式关闭以维持原测试语义（排序本身由 e2e 验证）。
                renderOrderOptimization: { sorting: false },
                ...input,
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

async function renderFrame(scene: Scene, reverseOpaque = false) {
    scene.clock.update();
    await scene.onBeforeUpdate();
    await scene.update();
    if (reverseOpaque) {
        const queues = scene.renderManager.RC[E_renderPassName.clusteredForward];
        for (const [uuid, batches] of Object.entries(queues)) {
            queues[uuid] = new Map(
                Array.from(
                    batches,
                    ([pipeline, commands]) => [pipeline, new Map([...commands].reverse())] as const,
                ).reverse(),
            );
        }
    }
    scene.render();
    await scene.renderToSurface();
    await scene.cleanUp();
}

function readFloat16(bits: number) {
    const exponent = (bits >> 10) & 31;
    const fraction = (bits & 1023) / 1024;
    if (exponent === 31) return NaN;
    const magnitude = exponent ? (1 + fraction) * 2 ** (exponent - 15) : fraction * 2 ** -14;
    return (bits & 0x8000) === 0 ? magnitude : -magnitude;
}

async function readClusterTable(device: GPUDevice, source: GPUBuffer) {
    const buffer = device.createBuffer({
        size: source.size,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    try {
        const encoder = device.createCommandEncoder();
        encoder.copyBufferToBuffer(source, 0, buffer, 0, source.size);
        device.queue.submit([encoder.finish()]);
        await buffer.mapAsync(GPUMapMode.READ);
        return new Uint32Array(buffer.getMappedRange().slice(0));
    } finally {
        buffer.destroy();
    }
}

async function readPixel(
    device: GPUDevice,
    texture: GPUTexture,
    x: number,
    y: number,
): Promise<number[]> {
    const depth = texture.format === 'depth32float';
    const source = depth ? { texture, aspect: 'depth-only' as const } : { texture, origin: [x, y] };
    const width = depth ? texture.width : 1;
    const height = depth ? texture.height : 1;
    const bytesPerRow = Math.ceil((width * (texture.format === 'rgba16float' ? 8 : 4)) / 256) * 256;
    const buffer = device.createBuffer({
        size: height * bytesPerRow,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    try {
        const encoder = device.createCommandEncoder();
        encoder.copyTextureToBuffer(source, { buffer, bytesPerRow }, { width, height });
        device.queue.submit([encoder.finish()]);
        await buffer.mapAsync(GPUMapMode.READ);
        const data = buffer.getMappedRange();
        if (depth) return [new DataView(data).getFloat32(y * bytesPerRow + x * 4, true)];
        if (texture.format === 'r32uint') return [new Uint32Array(data, 0, 1)[0]];
        if (texture.format === 'rgba16float')
            return Array.from(new Uint16Array(data, 0, 4), readFloat16);
        const channels = new Uint8Array(data, 0, 4);
        const order = texture.format.startsWith('bgra') ? [2, 1, 0, 3] : [0, 1, 2, 3];
        return order.map((channel) => channels[channel] / 255);
    } finally {
        buffer.destroy();
    }
}

function makePlane(size: number, z: number, emissive: [number, number, number], strength = 1) {
    const description = createDefaultGltfMaterialDescription();
    description.pbrMetallicRoughness.baseColorFactor = [0, 0, 0, 1];
    description.emissiveFactor = emissive;
    description.extensions.KHR_materials_emissive_strength = { emissiveStrength: strength };
    const material = new GltfPBRMaterial({ description });
    return new Mesh({
        material,
        attributes: { geometry: new PlaneGeometry({ width: size, height: size }) },
        position: [0, 0, z],
    });
}

// Linux SwiftShader 下 withScene 的 device.queue.onSubmittedWorkDone() 稳定抛 Dawn
// "A valid external Instance reference no longer exists"（真 GPU 正常），仅真 GPU 验证。
describe.skipIf(__WE3D_CI_SWIFTSHADER__)('S3 · Clustered Forward on WebGPU', () => {
    it.each([false, true])(
        'loads opaque HDR and ID for transparent draws (reversed Z: %s)',
        async (reversedZ) => {
            await withScene({ reversedZ }, async (scene) => {
                const camera = new PerspectiveCamera({ ...V_camera, enablePicking: true });
                const secondary = new PerspectiveCamera({
                    ...V_camera,
                    size: { width: 96, height: 64 },
                });
                await scene.add(camera);
                await scene.add(secondary);
                const back = await scene.add(makePlane(2, 0, [0, 0, 0.5]));
                const description = createDefaultGltfMaterialDescription();
                description.shadingModel = 'unlit';
                description.alphaMode = 'BLEND';
                description.pbrMetallicRoughness.baseColorFactor = [0.5, 0, 0, 0.5];
                const transparent = await scene.add(
                    new Mesh({
                        material: new GltfPBRMaterial({ description }),
                        attributes: { geometry: new PlaneGeometry({ width: 1, height: 1 }) },
                        position: [0, 0, -0.25],
                    }),
                );
                const { color, id, depth } =
                    scene.cameraManager.GBufferManager.GBuffer[camera.UUID].clusteredForward!
                        .GBuffer;
                await renderFrame(scene);
                expect(await readPixel(scene.device, color, 300, 300)).toEqual([0, 0, 0.5, 1]);
                const grid = scene.clusterLightManager.getFrame(camera.UUID)!.grid!;
                expect(grid.getDepthEdges().at(-1)).toBe(V_camera.far);
                expect(grid.getClusterCoordinates(300, 300, 3)?.tz).not.toBe(
                    grid.getClusterCoordinates(300, 300, 3.75)?.tz,
                );
                const opaqueID = await readPixel(scene.device, id!, 300, 300);
                const opaqueDepth = await readPixel(scene.device, depth, 300, 300);
                expect(opaqueID[0]).toBeGreaterThan(0);
                transparent.Position = [0, 0, 0.25];
                await renderFrame(scene);
                expect((await readPixel(scene.device, color, 300, 300)).slice(0, 3)).toEqual([
                    0.25, 0, 0.25,
                ]);
                expect(await readPixel(scene.device, id!, 300, 300)).toEqual(opaqueID);
                expect(await readPixel(scene.device, depth, 300, 300)).toEqual(opaqueDepth);
                for (const view of [camera, secondary]) {
                    expect(scene.cameraManager.getTransmissionBackdrop(view.UUID)).toBeUndefined();
                }
                back.Visible = false;
                await renderFrame(scene);
                expect(await readPixel(scene.device, id!, 300, 300)).toEqual([0]);
            });
        },
    );

    it.each([false, true])(
        'preserves MASK HDR, depth and picking at the alpha cutoff (reversed Z: %s)',
        async (reversedZ) => {
            await withScene({ reversedZ }, async (scene) => {
                const camera = new PerspectiveCamera({ ...V_camera, enablePicking: true });
                await scene.add(camera);
                const back = await scene.add(makePlane(1.5, 0, [0, 0, 0.5]));
                const description = createDefaultGltfMaterialDescription();
                description.alphaMode = 'MASK';
                description.alphaCutoff = 0.5;
                description.emissiveFactor = [0.5, 0, 0];
                const createMask = (alpha: number, x: number) =>
                    new Mesh({
                        material: new GltfPBRMaterial({
                            description: {
                                ...description,
                                pbrMetallicRoughness: {
                                    ...description.pbrMetallicRoughness,
                                    baseColorFactor: [1, 1, 1, alpha],
                                },
                            },
                        }),
                        attributes: { geometry: new PlaneGeometry({ width: 0.35, height: 0.5 }) },
                        position: [x, 0, 0.25],
                    });
                for (const [alpha, x] of [
                    [0.49, -0.5],
                    [0.5, 0],
                    [0.51, 0.5],
                ]) {
                    await scene.add(createMask(alpha, x));
                }
                await renderFrame(scene);
                const { color, depth, id } =
                    scene.cameraManager.GBufferManager.GBuffer[camera.UUID].clusteredForward!
                        .GBuffer;
                expect(await readPixel(scene.device, color, 205, 300)).toEqual([0, 0, 0.5, 1]);
                const [backId] = await readPixel(scene.device, id!, 205, 300);
                const [backDepth] = await readPixel(scene.device, depth, 205, 300);
                expect(backId).toBeGreaterThan(0);
                for (const x of [300, 395]) {
                    expect(await readPixel(scene.device, color, x, 300)).toEqual([0.5, 0, 0, 1]);
                    const [maskId] = await readPixel(scene.device, id!, x, 300);
                    const [maskDepth] = await readPixel(scene.device, depth, x, 300);
                    expect(maskId).toBeGreaterThan(0);
                    expect(maskId).not.toBe(backId);
                    expect(
                        reversedZ ? maskDepth - backDepth : backDepth - maskDepth,
                    ).toBeGreaterThan(0);
                }
                back.Visible = false;
                await renderFrame(scene);
                expect(await readPixel(scene.device, id!, 205, 300)).toEqual([0]);
            });
        },
    );

    it('submits the opaque caster after removing the light ahead of its shadow slot', async () => {
        await withScene({}, async (scene) => {
            await scene.add(new PerspectiveCamera(V_camera));
            const leading = new PointLight({ position: [0, 0, 1], distance: 1, shadow: false });
            const shadow = new DirectionalLight({
                direction: [0.2, 0.4, 1],
                intensity: 1,
                shadow: true,
            });
            await scene.add(leading);
            await scene.add(shadow);
            const mesh = await scene.add(makePlane(1.2, 0, [0.5, 0.25, 0.125]));
            await renderFrame(scene);
            const queues = scene.renderManager.RC[E_renderPassName.shadowmapOpaque];
            expect(Object.values(queues).reduce((total, queue) => total + queue.size, 0)).toBe(1);
            const before = new DataView(scene.lightsManager.frameLightTable, 32 + 112, 112);
            scene.remove(leading);
            await renderFrame(scene);
            const after = new DataView(scene.lightsManager.frameLightTable, 32, 112);
            expect(after.getUint32(84, true)).toBe(shadow.ID);
            expect(after.getInt32(92, true)).toBe(before.getInt32(92, true));
            expect(Object.values(queues).reduce((total, queue) => total + queue.size, 0)).toBe(1);
            mesh.Visible = false;
            await renderFrame(scene);
            expect(Object.values(queues).reduce((total, queue) => total + queue.size, 0)).toBe(0);
        });
    });

    it('matches GPU and CPU tables across updates, capacity truncation, and two cameras', async () => {
        await withScene({}, async (scene) => {
            const a = new PerspectiveCamera(V_camera);
            const b = new PerspectiveCamera({
                ...V_camera,
                enablePicking: true,
                size: { width: 160, height: 120 },
                viewport: { x: 16, y: 8, width: 128, height: 96, minDepth: 0, maxDepth: 1 },
            });
            await scene.add(a);
            await scene.add(b);
            const global = new DirectionalLight({
                direction: [0, 0, 1],
                intensity: 1,
                shadow: false,
            });
            const first = new PointLight({ position: [-0.2, 0, 0], distance: 0.75, shadow: false });
            const second = new PointLight({ position: [0.2, 0, 0], distance: 0.75, shadow: false });
            for (const light of [global, first, second]) await scene.add(light);
            const manager = scene.clusterLightManager;
            manager.diagnostics = true;
            const compare = async (camera: PerspectiveCamera) => {
                const frame = manager.getFrame(camera.UUID)!;
                const actual = await readClusterTable(scene.device, frame.buffer);
                const lights = ClusterLightTable.decodeLights(scene.lightsManager.frameLightTable);
                const { words, input } = ClusterLightTable.prepare(
                    frame.grid!,
                    camera.MVP[1],
                    lights,
                    scene.device.limits,
                    manager.localLimit,
                );
                if (input) ClusterLightTable.fillOnCPU(words, input);
                expect(actual).toEqual(words);
                return actual;
            };
            await renderFrame(scene);
            expect(scene.renderManager.RC[E_renderPassName.compute]).toHaveLength(2);
            const stable = manager.getFrame(a.UUID);
            const initial = await compare(a);
            await compare(b);
            first.Intensity = 3;
            await renderFrame(scene);
            expect(scene.renderManager.RC[E_renderPassName.compute]).toHaveLength(0);
            expect(manager.getFrame(a.UUID)).toBe(stable);

            first.Position = [-0.35, 0, 0];
            manager.localLimit = 1;
            await renderFrame(scene);
            expect(scene.renderManager.RC[E_renderPassName.compute]).toHaveLength(2);
            expect((await compare(a)).includes(0xffffffff)).toBe(false);
            expect((await compare(b)).includes(0xffffffff)).toBe(false);

            manager.localLimit = 100;
            manager.backend = 'cpu';
            first.Position = [-0.2, 0, 0];
            await renderFrame(scene);
            expect(scene.renderManager.RC[E_renderPassName.compute]).toHaveLength(0);
            expect(await compare(a)).toEqual(initial);

            scene.remove(global);
            await renderFrame(scene);
            const shifted = await compare(a);
            expect(shifted[14]).toBe(0);
            const counts = Array.from(
                { length: shifted[9] },
                (_, cluster) => shifted[shifted[15] + 2 * cluster + 1],
            );
            expect(counts).toContain(2);
            scene.clock.update();
            await scene.onBeforeUpdate();
            await scene.update();
            scene.remove(b);
            const third = new PointLight({ position: [0, 0, 0], distance: 1, shadow: false });
            const added = scene.add(third);
            expect(scene.cameraManager.list).toContain(b);
            expect(scene.lightsManager.list).not.toContain(third);
            scene.render();
            await scene.renderToSurface();
            await scene.cleanUp();
            await renderFrame(scene);
            await added;
            expect(manager.getFrame(b.UUID)).toBeUndefined();
            expect(scene.lightsManager.list).toContain(third);
        });
    });

    it('publishes moved and flipped lights in the current slot order', async () => {
        await withScene({}, async (scene) => {
            await scene.add(new PerspectiveCamera(V_camera));
            const first = new PointLight({ position: [-1, 0, 0], distance: 1, shadow: false });
            const second = new PointLight({ position: [1, 0, 0], distance: 2, shadow: false });
            const spot = new SpotLight({
                position: [0, 0, 1],
                direction: [0, 0, 0],
                isLookAt: true,
                angle: Math.PI / 8,
                angleOut: Math.PI / 4,
                distance: 3,
                shadow: false,
            });
            for (const light of [first, second, spot]) await scene.add(light);
            const readSnapshot = () => {
                const snapshot = new DataView(scene.lightsManager.frameLightTable);
                return Array.from({ length: snapshot.getUint32(0, true) }, (_, slot) => {
                    const offset = 32 + slot * 112;
                    return {
                        kind: snapshot.getInt32(offset + 80, true),
                        id: snapshot.getUint32(offset + 84, true),
                        distance: snapshot.getFloat32(offset + 44, true),
                        directionZ: snapshot.getFloat32(offset + 40, true),
                        positionZ: snapshot.getFloat32(offset + 8, true),
                    };
                });
            };
            await renderFrame(scene);
            expect(readSnapshot()).toEqual([
                { kind: 1, id: first.ID, distance: 1, directionZ: 0, positionZ: 0 },
                { kind: 1, id: second.ID, distance: 2, directionZ: 0, positionZ: 0 },
                { kind: 2, id: spot.ID, distance: 3, directionZ: -1, positionZ: 1 },
            ]);
            spot.Position = [0, 0, -1];
            const warnings = vi.spyOn(console, 'warn');
            try {
                scene.remove(first);
                scene.remove(second);
                expect(warnings).not.toHaveBeenCalledWith(
                    '[destroy] _destroy failed',
                    expect.anything(),
                );
            } finally {
                warnings.mockRestore();
            }
            await renderFrame(scene);
            expect(readSnapshot()).toEqual([
                { kind: 2, id: spot.ID, distance: 3, directionZ: 1, positionZ: -1 },
            ]);
            scene.remove(spot);
            await renderFrame(scene);
            expect(readSnapshot()).toEqual([]);
        });
    });

    it('executes the current compute queue once per scene frame', async () => {
        await withScene({}, async (scene) => {
            await scene.add(new PerspectiveCamera(V_camera));
            const { device, renderManager } = scene;
            const counter = device.createBuffer({
                size: 4,
                usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
            });
            const readback = device.createBuffer({
                size: 4,
                usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
            });
            const pipeline = device.createComputePipeline({
                layout: 'auto',
                compute: {
                    module: device.createShaderModule({
                        code: `
                            @group(0) @binding(0) var<storage, read_write> counter: u32;
                            @compute @workgroup_size(1)
                            fn main() { counter += 1u; }
                        `,
                    }),
                    entryPoint: 'main',
                },
            });
            const bindGroup = device.createBindGroup({
                layout: pipeline.getBindGroupLayout(0),
                entries: [{ binding: 0, resource: { buffer: counter } }],
            });
            const command = new ComputeCommand({
                device,
                label: 'Scene compute queue regression',
                computeInfo: { pipeline, bindGroups: [bindGroup], dispatchCount: [1, 1, 1] },
            });
            try {
                for (const [frame, expected] of [1, 2, 2].entries()) {
                    scene.clock.update();
                    await scene.onBeforeUpdate();
                    await scene.update();
                    if (frame < 2) {
                        renderManager.push({ kind: E_renderPassName.compute, command });
                    }
                    scene.render();
                    const encoder = device.createCommandEncoder();
                    encoder.copyBufferToBuffer(counter, 0, readback, 0, 4);
                    device.queue.submit([encoder.finish()]);
                    await readback.mapAsync(GPUMapMode.READ);
                    const value = new Uint32Array(readback.getMappedRange())[0];
                    readback.unmap();
                    expect(value).toBe(expected);
                    await scene.renderToSurface();
                    await scene.cleanUp();
                }
            } finally {
                counter.destroy();
                readback.destroy();
            }
        });
    });

    it.each([false, true])(
        'clears and presents a scene with zero draw commands (picking: %s)',
        async (enablePicking) => {
            await withScene({ backgroudColor: [0.125, 0.25, 0.5, 1] }, async (scene) => {
                expect(scene.entityManager.list).toHaveLength(0);
                const camera = new PerspectiveCamera({ ...V_camera, enablePicking });
                await scene.add(camera);
                const gbuffers = scene.cameraManager.GBufferManager;
                for (const width of [600, 800]) {
                    scene.reSize(width, 600);
                    await scene.cameraManager.onResize();
                    await renderFrame(scene);
                    const { color, depth, id } =
                        gbuffers.GBuffer[camera.UUID].clusteredForward!.GBuffer;
                    expect(
                        scene.renderManager.RC[E_renderPassName.clusteredForward][camera.UUID].size,
                    ).toBe(0);
                    expect(color.width).toBe(width);
                    expect(await readPixel(scene.device, color, 300, 300)).toEqual([
                        0.125, 0.25, 0.5, 1,
                    ]);
                    expect(await readPixel(scene.device, depth, 300, 300)).toEqual([0]);
                    expect(Boolean(id)).toBe(enablePicking);
                    if (id) expect(await readPixel(scene.device, id, 300, 300)).toEqual([0]);
                    const output = await readPixel(
                        scene.device,
                        scene.finalTarget.color!,
                        300,
                        300,
                    );
                    [0.38857, 0.5371, 0.73536, 1].forEach((channel, index) =>
                        expect(Math.abs(output[index] - channel)).toBeLessThan(1 / 255),
                    );
                }
            });
        },
    );

    it.each([false, true])(
        'draws HDR and ID into per-camera attachments (reversed Z: %s)',
        async (reversedZ) => {
            await withScene({ reversedZ }, async (scene) => {
                const a = new PerspectiveCamera(V_camera);
                const b = new PerspectiveCamera({
                    ...V_camera,
                    enablePicking: true,
                    size: { width: 320, height: 240 },
                    viewport: { x: 16, y: 24, width: 288, height: 192, minDepth: 0, maxDepth: 1 },
                    backGroundColor: [0, 0.125, 0.25, 1],
                });
                await scene.add(a);
                await scene.add(b);
                const near = await scene.add(makePlane(1.2, 0.25, [1, 0.125, 0.0625], 2));
                const far = await scene.add(makePlane(2.4, 0, [0.125, 0.25, 0.5]));
                const { cameraManager, device } = scene;
                cameraManager.toneMappingDCG.setToneMappingExposure(0.25);
                const entries = cameraManager.GBufferManager.GBuffer;
                const attachmentsA = entries[a.UUID].clusteredForward!.GBuffer;
                const attachmentsB = entries[b.UUID].clusteredForward!.GBuffer;
                const bindingB = cameraManager.toneMappingDCG.dcArray[b.UUID];
                await renderFrame(scene);
                const commands = scene.renderManager.RC[E_renderPassName.clusteredForward];
                expect(commands[a.UUID].size).toBeGreaterThan(0);
                const [pipelineA] = commands[a.UUID].keys();
                expect(commands[b.UUID].has(pipelineA)).toBe(false);
                expect(a.aspect).toEqual(1);
                expect(b.aspect).toEqual(1.5);
                expect(attachmentsA.id).toBeUndefined();
                const nearColor = [2, 0.25, 0.125, 1];
                const farColor = [0.125, 0.25, 0.5, 1];
                const probes = [
                    [attachmentsA.color, 300, 300, nearColor],
                    [attachmentsA.color, 455, 300, farColor],
                    [attachmentsB.color, 160, 120, nearColor],
                    [attachmentsB.color, 214, 120, farColor],
                ] as const;
                for (const [texture, x, y, expected] of probes) {
                    for (let row = y - 1; row <= y + 1; row++) {
                        for (let column = x - 1; column <= x + 1; column++) {
                            expect(await readPixel(device, texture, column, row)).toEqual(expected);
                        }
                    }
                }
                expect(await readPixel(device, attachmentsB.color, 4, 4)).toEqual([
                    0, 0.125, 0.25, 1,
                ]);
                const [depth] = await readPixel(device, attachmentsB.depth, 160, 120);
                expect(Math.abs(depth - (reversedZ ? 0.0266299 : 0.9733701))).toBeLessThan(1e-5);
                const [nearId] = await readPixel(device, attachmentsB.id!, 160, 120);
                const [farId] = await readPixel(device, attachmentsB.id!, 214, 120);
                expect(nearId).toBeGreaterThan(0);
                expect(farId).toBeGreaterThan(0);
                expect(farId).not.toBe(nearId);
                expect(await readPixel(device, attachmentsB.id!, 4, 4)).toEqual([0]);
                const present = scene.finalTarget.color!;
                const output = await readPixel(device, present, 300, 300);
                const outputTolerance = present.format === 'rgba16float' ? 0.002 : 1 / 255;
                [0.73536, 0.2773, 0.19395, 1].forEach((channel, index) =>
                    expect(Math.abs(output[index] - channel)).toBeLessThan(outputTolerance),
                );
                await renderFrame(scene, true);
                expect(await readPixel(device, attachmentsA.color, 300, 300)).toEqual([
                    2, 0.25, 0.125, 1,
                ]);
                expect(await readPixel(device, attachmentsB.id!, 160, 120)).toEqual([nearId]);

                scene.reSize(800, 600);
                await cameraManager.onResize();
                await renderFrame(scene);
                const resizedA = entries[a.UUID].clusteredForward!.GBuffer;
                expect(resizedA.color.width).toEqual(800);
                expect(resizedA.color).not.toBe(attachmentsA.color);
                expect(entries[b.UUID].clusteredForward!.GBuffer).toBe(attachmentsB);
                expect(cameraManager.toneMappingDCG.dcArray[b.UUID]).toBe(bindingB);
                expect(a.aspect).toEqual(4 / 3);
                expect(b.aspect).toEqual(1.5);
                expect(await readPixel(device, resizedA.color, 400, 300)).toEqual([
                    2, 0.25, 0.125, 1,
                ]);

                scene.remove(a);
                await renderFrame(scene);
                expect(cameraManager.defaultCamera).toBe(b);
                expect(entries[a.UUID]).toBeUndefined();
                expect(commands[a.UUID]).toBeUndefined();
                expect(await readPixel(device, scene.finalTarget.color!, 160, 120)).toEqual(
                    await readPixel(device, entries[b.UUID].finalRender.color, 160, 120),
                );
                expect(await readPixel(device, scene.finalTarget.color!, 400, 300)).toEqual([
                    0, 0, 0, 1,
                ]);

                near.Visible = false;
                far.Visible = false;
                await renderFrame(scene);
                expect(await readPixel(device, attachmentsB.color, 160, 120)).toEqual([
                    0, 0.125, 0.25, 1,
                ]);
                expect(await readPixel(device, attachmentsB.id!, 160, 120)).toEqual([0]);
                expect(await readPixel(device, attachmentsB.depth, 160, 120)).toEqual([
                    reversedZ ? 0 : 1,
                ]);
            });
        },
    );

    it('matches the existing gltfPbr forward path under one directional light', async () => {
        const pixels: number[][] = [];
        for (const renderMode of ['forwardRender', 'clusteredForward'] as const) {
            await withScene({ renderMode }, async (scene) => {
                const camera = new PerspectiveCamera(V_camera);
                await scene.add(camera);
                const description = createDefaultGltfMaterialDescription();
                Object.assign(description.pbrMetallicRoughness, {
                    baseColorFactor: [0.6, 0.35, 0.15, 1],
                    metallicFactor: 0.25,
                    roughnessFactor: 0.5,
                });
                const mesh = new Mesh({
                    material: new GltfPBRMaterial({ description }),
                    attributes: { geometry: new PlaneGeometry({ width: 1.2, height: 1.2 }) },
                });
                await scene.add(mesh);
                const color = scene.cameraManager.getGBufferTextureByUUID(
                    camera.UUID,
                    E_GBufferNames.color,
                );
                await renderFrame(scene);
                expect(await readPixel(scene.device, color, 300, 300)).toEqual([0, 0, 0, 1]);
                await scene.add(
                    new DirectionalLight({
                        direction: [0, 0, 1],
                        color: [1, 1, 1],
                        intensity: 2,
                        shadow: false,
                    }),
                );
                await renderFrame(scene);
                pixels.push(await readPixel(scene.device, color, 300, 300));
            });
        }
        pixels[0].slice(0, 3).forEach((channel, index) => {
            expect(channel).toBeGreaterThan(0.02);
            expect(Math.abs(pixels[1][index] - channel)).toBeLessThanOrEqual(
                Math.max(0.001, Math.abs(channel) * 0.002),
            );
        });
    });

    it('matches forward with finite point lights through the cluster light list', async () => {
        const pixels: number[][] = [];
        const centerCounts: number[] = [];
        const presets: Array<{
            position: [number, number, number];
            color: [number, number, number];
            distance: number;
        }> = [
            { position: [-0.25, 0, 1], color: [1, 0.2, 0.2], distance: 1.5 },
            { position: [0.25, 0, 1], color: [0.2, 0.4, 1], distance: 1.5 },
            { position: [-2.5, 0, 1], color: [1, 1, 1], distance: 0.5 },
            { position: [2.5, 0, 1], color: [1, 1, 1], distance: 0.5 },
        ];
        for (const renderMode of ['forwardRender', 'clusteredForward'] as const) {
            await withScene({ renderMode }, async (scene) => {
                if (renderMode === 'clusteredForward') scene.clusterLightManager.diagnostics = true;
                const camera = new PerspectiveCamera(V_camera);
                await scene.add(camera);
                const description = createDefaultGltfMaterialDescription();
                Object.assign(description.pbrMetallicRoughness, {
                    baseColorFactor: [0.6, 0.35, 0.15, 1],
                    metallicFactor: 0.25,
                    roughnessFactor: 0.5,
                });
                await scene.add(
                    new Mesh({
                        material: new GltfPBRMaterial({ description }),
                        attributes: { geometry: new PlaneGeometry({ width: 1.2, height: 1.2 }) },
                    }),
                );
                for (const preset of presets) {
                    await scene.add(
                        new PointLight({
                            position: preset.position,
                            color: preset.color,
                            intensity: 3,
                            distance: preset.distance,
                            shadow: false,
                        }),
                    );
                }
                const color = scene.cameraManager.getGBufferTextureByUUID(
                    camera.UUID,
                    E_GBufferNames.color,
                );
                await renderFrame(scene);
                pixels.push(await readPixel(scene.device, color, 300, 300));
                if (renderMode === 'clusteredForward') {
                    const frame = scene.clusterLightManager.getFrame(camera.UUID)!;
                    const table = await readClusterTable(scene.device, frame.buffer);
                    const coordinates = frame.grid!.getClusterCoordinates(300, 300, 3)!;
                    centerCounts.push(table[table[15] + coordinates.index * 2 + 1]);
                }
            });
        }
        expect(centerCounts[0]).toBeGreaterThan(0);
        expect(centerCounts[0]).toBeLessThan(presets.length);
        expect(pixels[0].slice(0, 3).some((channel) => channel > 0.005)).toBe(true);
        pixels[0].slice(0, 3).forEach((channel, index) => {
            expect(Math.abs(pixels[1][index] - channel)).toBeLessThanOrEqual(
                Math.max(0.002, Math.abs(channel) * 0.005),
            );
        });
    });

    it('routes a loaded opaque GLB through both layouts and guards unsupported cameras', async () => {
        await withScene({}, async (scene) => {
            await expect(
                scene.add(
                    new OrthographicCamera({ ...V_camera, left: -1, right: 1, top: 1, bottom: -1 }),
                ),
            ).rejects.toThrow('requires a perspective camera');
            const a = new PerspectiveCamera({ ...V_camera });
            const b = new PerspectiveCamera({ ...V_camera, enablePicking: true });
            await scene.add(a);
            await scene.add(b);
            const attributes = { geometry: new PlaneGeometry({ width: 1, height: 1 }) };
            await expect(
                scene.add(
                    new Mesh({ attributes, material: new ColorMaterial({ color: [1, 1, 1, 1] }) }),
                ),
            ).rejects.toThrow('requires a gltfPbr material');
            const gltf = await createGLTFModel({
                scene,
                url: '/models/gltf/base/basic/MetalRoughBox.glb',
                materialMode: 'gltfPbr',
            });
            await scene.add(gltf);
            await renderFrame(scene);
            const queues = scene.renderManager.RC[E_renderPassName.clusteredForward];
            for (const [uuid, pipelines] of Object.entries(queues)) {
                expect(pipelines.size).toBeGreaterThan(0);
                const { color, id } =
                    scene.cameraManager.GBufferManager.GBuffer[uuid].clusteredForward!.GBuffer;
                expect(
                    (await readPixel(scene.device, color, 300, 300)).every(Number.isFinite),
                ).toBe(true);
                if (id) expect((await readPixel(scene.device, id, 300, 300))[0]).toBeGreaterThan(0);
            }
            const entryA = scene.cameraManager.GBufferManager.GBuffer[a.UUID];
            scene.remove(b);
            await renderFrame(scene);
            expect(scene.cameraManager.defaultCamera).toBe(a);
            expect(scene.cameraManager.GBufferManager.GBuffer[a.UUID]).toBe(entryA);
            expect(queues[a.UUID].size).toBeGreaterThan(0);
            expect(queues[b.UUID]).toBeUndefined();
        });
    });
});
