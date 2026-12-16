import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CameraManager } from '../camera/cameraManager';
import { BaseCamera } from '../camera/baseCamera';
import { BaseDrawCommand, I_drawCallOption } from '../command/BaseDrawCommand';
import { CopyCommandT2T } from '../command/copyCommandT2T';
import { DrawCommand } from '../command/DrawCommand';
import { E_GBufferNames } from '../gbuffers/base';
import { GBuffers, IV_GBuffer } from '../gbuffers/GBuffers';
import { E_materialTypeForBindGroup } from '../material/base';
import { GltfPBRMaterial } from '../material/gltfPbr/GltfPBRMaterial';
import { createDefaultGltfMaterialDescription } from '../../model/gltf/gltfMaterialParser';
import { E_renderPassName, RenderManager } from './renderManager';
import type { Scene } from './scene';

const WGSL_BACKDROP_PROBE = /* wgsl */ `
    @group(0) @binding(0) var backdrop: texture_2d<f32>;

    @vertex fn vs(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
        let positions = array(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
        return vec4f(positions[index], 0.5, 1);
    }

    @fragment fn fs(@builtin(position) position: vec4f) -> @location(0) vec4f {
        let level = min(i32(position.x), i32(textureNumLevels(backdrop)) - 1);
        return textureLoad(backdrop, vec2i(0), level);
    }
`;

const V_READBACK_ROW_BYTES = 256;

function createFixture(device: GPUDevice, mode: Scene['renderMode'] = 'forwardRender') {
    const cameraManager = Object.create(CameraManager.prototype) as CameraManager;
    cameraManager.MSAA = mode === 'MSAARender';
    cameraManager.deferRender = mode === 'deferRender';
    const gbuffers = new GBuffers(cameraManager, device);
    cameraManager.GBufferManager = gbuffers;
    const camera = Object.create(BaseCamera.prototype) as BaseCamera;
    cameraManager.getCameraByUUID = (uuid) =>
        cameraManager.list
            ? CameraManager.prototype.getCameraByUUID.call(cameraManager, uuid)
            : camera;
    const scene = {
        device,
        cameraManager,
        renderMode: mode,
        MSAA: cameraManager.MSAA,
        finalTarget: { NDC: false },
        getRenderPassDescriptor: (uuid: string, _kind: unknown, variant?: string) => {
            if (variant === 'MSAA') return cameraManager.getRPD_MSAA_ByUUID(uuid);
            if (variant === 'MSAAinfo') return cameraManager.getRPD_MSAAInfo_ByUUID(uuid);
            return cameraManager.getRPDByUUID(uuid);
        },
        getRenderPassDescriptorOfTransparent: (uuid: string) =>
            cameraManager.getRpdOfTransparentByUUID(uuid),
    } as unknown as Scene;
    const renderer = new RenderManager(scene);
    const options: IV_GBuffer = {
        device,
        surfaceSize: { width: 7, height: 3 },
        backGroudColor: [2, 0.5, 0.25, 1],
        depthClearValue: 0,
        premultipliedAlpha: false,
        MSAA: cameraManager.MSAA,
    };

    return { cameraManager, gbuffers, renderer, options, scene };
}

function createTransparentDraw(
    factor: number,
    draw: (option: I_drawCallOption) => void = () => undefined,
) {
    const description = createDefaultGltfMaterialDescription();
    description.alphaMode = 'BLEND';
    description.extensions['KHR_materials_transmission'] = { transmissionFactor: factor };
    const command = Object.create(DrawCommand.prototype) as DrawCommand;
    command.material = {
        owner: new GltfPBRMaterial({ description }),
        type: E_materialTypeForBindGroup.TT,
    };
    command.doDraw = draw;
    return command;
}

function queueTransparent(
    renderer: RenderManager,
    uuid: string,
    command: DrawCommand,
    pipeline: GPURenderPipeline,
    distance = 1,
) {
    renderer.push({
        command,
        kind: E_renderPassName.transparent,
        uuid,
        pipeline,
        drawData: [],
        distance,
    });
}

function createColorPipeline(device: GPUDevice, sampleCount = 1) {
    const module = device.createShaderModule({ code: WGSL_BACKDROP_PROBE });
    return device.createRenderPipeline({
        layout: 'auto',
        vertex: { module },
        fragment: { module, targets: [{ format: 'rgba16float' }] },
        depthStencil:
            sampleCount === 1
                ? { format: 'depth32float', depthWriteEnabled: false, depthCompare: 'greater' }
                : undefined,
        multisample: { count: sampleCount },
    });
}

async function readColor(device: GPUDevice, texture: GPUTexture, width: number) {
    const buffer = device.createBuffer({
        size: V_READBACK_ROW_BYTES,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    try {
        const encoder = device.createCommandEncoder();
        encoder.copyTextureToBuffer(
            { texture },
            { buffer, bytesPerRow: V_READBACK_ROW_BYTES },
            { width, height: 1 },
        );
        device.queue.submit([encoder.finish()]);
        await buffer.mapAsync(GPUMapMode.READ);
        return Array.from(new Uint16Array(buffer.getMappedRange(), 0, width * 4));
    } finally {
        buffer.destroy();
    }
}

function createProbeDraw(
    device: GPUDevice,
    cameraManager: CameraManager,
    uuid: string,
    pipeline: GPURenderPipeline,
) {
    return createTransparentDraw(1, ({ passEncoder }) => {
        const backdrop = cameraManager.getTransmissionBackdrop(uuid);
        if (!backdrop) throw new Error(`Missing transmission backdrop for ${uuid}`);
        passEncoder.setBindGroup(
            0,
            device.createBindGroup({
                layout: pipeline.getBindGroupLayout(0),
                entries: [{ binding: 0, resource: backdrop.view }],
            }),
        );
        passEncoder.draw(3);
    });
}

describe('T1/T2 transmission backdrop on WebGPU', () => {
    let device: GPUDevice;
    let pipeline: GPURenderPipeline;

    beforeAll(async () => {
        const adapter = await navigator.gpu.requestAdapter();
        if (!adapter) throw new Error('WebGPU adapter unavailable');
        device = await adapter.requestDevice({
            requiredLimits: { maxColorAttachmentBytesPerSample: 68 },
        });
        pipeline = createColorPipeline(device);
    });

    afterAll(() => device?.destroy());

    it('copies once, samples every mip in the same transparent pass, and refreshes HDR data next frame', async () => {
        const { renderer, gbuffers, cameraManager, options } = createFixture(device);
        const uuid = 'main';
        renderer.initRenderCommandForCamera(uuid);
        await gbuffers.initGBuffer(uuid, options);
        expect(cameraManager.getTransmissionBackdrop(uuid)).toBeUndefined();
        const draws: string[] = [];
        const probe = createProbeDraw(device, cameraManager, uuid, pipeline);
        const copy = vi.spyOn(CopyCommandT2T.prototype, 'copy');

        const render = () => {
            queueTransparent(renderer, uuid, probe, pipeline, 1);
            queueTransparent(
                renderer,
                uuid,
                createTransparentDraw(1, () => draws.push('far')),
                pipeline,
                3,
            );
            queueTransparent(
                renderer,
                uuid,
                createTransparentDraw(0, () => draws.push('alpha')),
                pipeline,
                2,
            );
            renderer.render();
        };

        device.pushErrorScope('validation');
        try {
            render();
            expect(draws).toEqual(['far', 'alpha']);
            expect(copy).toHaveBeenCalledTimes(1);
            const backdrop = cameraManager.getTransmissionBackdrop(uuid);
            expect(backdrop).toMatchObject({ width: 7, height: 3, mipLevelCount: 3 });
            const color = cameraManager.getGBufferTextureByUUID(uuid, E_GBufferNames.color);
            const firstFrame = [0x4000, 0x3800, 0x3400, 0x3c00];
            expect(await readColor(device, color, 3)).toEqual([
                ...firstFrame,
                ...firstFrame,
                ...firstFrame,
            ]);

            renderer.clean();
            expect(cameraManager.getTransmissionBackdrop(uuid)).toBeUndefined();
            const attachment = Array.from(cameraManager.getRPDByUUID(uuid).colorAttachments)[0]!;
            attachment.clearValue = [4, 0.25, 0.5, 1];
            render();
            expect(copy).toHaveBeenCalledTimes(2);
            expect(cameraManager.getTransmissionBackdrop(uuid)).toBe(backdrop);
            const secondFrame = [0x4400, 0x3400, 0x3800, 0x3c00];
            expect(await readColor(device, color, 3)).toEqual([
                ...secondFrame,
                ...secondFrame,
                ...secondFrame,
            ]);
        } finally {
            copy.mockRestore();
            gbuffers.removeGBuffer(uuid);
            expect((await device.popErrorScope())?.message).toBeUndefined();
        }
    });

    it('allocates only for transmission, isolates cameras, and invalidates views on rebuild/removal', async () => {
        const { renderer, gbuffers, cameraManager, options, scene } = createFixture(device);
        const cameraIds = ['left', 'right', 'alpha', 'empty'];
        cameraManager.device = device;
        cameraManager.scene = scene;
        scene.surface = { size: { width: 1, height: 1 } } as Scene['surface'];
        scene.reversedZ = {
            cleanValue: options.depthClearValue,
            depthCompare: 'greater',
            isReversedZ: true,
        };
        cameraManager.toneMappingDCG = {
            clear: vi.fn(),
            add: vi.fn(),
        } as unknown as CameraManager['toneMappingDCG'];
        cameraManager.list = cameraIds.map(
            (uuid) =>
                ({
                    UUID: uuid,
                    FixedSize: uuid === 'right',
                    premultipliedAlpha: options.premultipliedAlpha,
                    backGroundColor: options.backGroudColor,
                }) as CameraManager['list'][number],
        );
        for (const uuid of cameraIds) {
            renderer.initRenderCommandForCamera(uuid);
            await gbuffers.initGBuffer(uuid, options);
        }
        const capture = vi.spyOn(gbuffers, 'captureTransmissionBackdrop');
        device.pushErrorScope('validation');
        try {
            const rightAttachment = Array.from(
                cameraManager.getRPDByUUID('right').colorAttachments,
            )[0]!;
            rightAttachment.clearValue = [4, 0, 0, 1];
            queueTransparent(
                renderer,
                'left',
                createProbeDraw(device, cameraManager, 'left', pipeline),
                pipeline,
            );
            queueTransparent(
                renderer,
                'right',
                createProbeDraw(device, cameraManager, 'right', pipeline),
                pipeline,
            );
            queueTransparent(renderer, 'alpha', createTransparentDraw(0), pipeline);
            renderer.render();

            expect(capture.mock.calls.map(([uuid]) => uuid)).toEqual(['left', 'right']);
            expect(cameraManager.getTransmissionBackdrop('alpha')).toBeUndefined();
            expect(cameraManager.getTransmissionBackdrop('empty')).toBeUndefined();
            const left = cameraManager.getTransmissionBackdrop('left')!;
            const right = cameraManager.getTransmissionBackdrop('right')!;
            expect(left.view).not.toBe(right.view);
            expect(
                await readColor(
                    device,
                    gbuffers.getTextureByNameAndUUID('left', E_GBufferNames.color),
                    1,
                ),
            ).toEqual([0x4000, 0x3800, 0x3400, 0x3c00]);
            expect(
                await readColor(
                    device,
                    gbuffers.getTextureByNameAndUUID('right', E_GBufferNames.color),
                    1,
                ),
            ).toEqual([0x4400, 0, 0, 0x3c00]);

            renderer.clean();
            await cameraManager.onResize();
            expect(cameraManager.getTransmissionBackdrop('left')).toBeUndefined();
            queueTransparent(renderer, 'left', createTransparentDraw(1), pipeline);
            queueTransparent(renderer, 'right', createTransparentDraw(1), pipeline);
            renderer.render();
            const resized = cameraManager.getTransmissionBackdrop('left')!;
            expect(resized).toMatchObject({ width: 1, height: 1, mipLevelCount: 1 });
            expect(resized.version).toBeGreaterThan(left.version);
            expect(resized.view).not.toBe(left.view);
            expect(cameraManager.getTransmissionBackdrop('right')).toBe(right);
            await device.queue.onSubmittedWorkDone();
        } finally {
            for (const uuid of cameraIds) gbuffers.removeGBuffer(uuid);
            expect((await device.popErrorScope())?.message).toBeUndefined();
        }
        expect(cameraManager.getTransmissionBackdrop('left')).toBeUndefined();
    });

    it('loads forward color and preserves the depth that occludes a transmission draw', async () => {
        const { renderer, gbuffers, cameraManager, options } = createFixture(device);
        const uuid = 'forward';
        renderer.initRenderCommandForCamera(uuid);
        await gbuffers.initGBuffer(uuid, options);
        const module = device.createShaderModule({
            code: WGSL_BACKDROP_PROBE.replace(
                /@fragment[\s\S]*/,
                '@fragment fn fs() -> @location(0) vec4f { return vec4f(0, 0, 0, 1); }',
            ),
        });
        const depthStencil: GPUDepthStencilState = {
            format: 'depth32float',
            depthWriteEnabled: false,
            depthCompare: 'greater',
        };
        const forwardModule = device.createShaderModule({
            code: WGSL_BACKDROP_PROBE.replace('0.5, 1', '0.75, 1').replace(
                /@fragment[\s\S]*/,
                `
                    struct GBufferOutput {
                        @location(0) color: vec4f,
                        @location(1) id: u32,
                        @location(2) normal: vec4f,
                        @location(3) pbr: vec4u,
                        // S5-3: GBuffer 新增 lobePixel0，fixture 同步补默认值输出。
                        @location(4) lobePixel0: vec4u,
                        // S5-5/D8: GBuffer lobePixel1（rgba32uint，NdotV/anisotropy）。
                        @location(5) lobePixel1: vec4u,
                    }

                    @fragment fn fs() -> GBufferOutput {
                        return GBufferOutput(vec4f(2, 0.5, 0.25, 1), 0u, vec4f(0), vec4u(0), vec4u(0), vec4u(0));
                    }
                `,
            ),
        });
        device.pushErrorScope('validation');
        try {
            const forwardPipeline = device.createRenderPipeline({
                layout: 'auto',
                vertex: { module: forwardModule },
                fragment: {
                    module: forwardModule,
                    targets: gbuffers.getColorAttachmentTargetsByID(uuid),
                },
                depthStencil: { ...depthStencil, depthWriteEnabled: true },
            });
            const transparentPipeline = device.createRenderPipeline({
                layout: 'auto',
                vertex: { module },
                fragment: { module, targets: [{ format: 'rgba16float' }] },
                depthStencil,
            });
            renderer.push({
                command: {
                    doDraw: ({ passEncoder }: I_drawCallOption) => passEncoder.draw(3),
                } as unknown as BaseDrawCommand,
                kind: E_renderPassName.forward,
                uuid,
                pipeline: forwardPipeline,
                drawData: [],
            });
            queueTransparent(
                renderer,
                uuid,
                createTransparentDraw(1, ({ passEncoder }) => passEncoder.draw(3)),
                transparentPipeline,
            );
            renderer.render();
            expect(cameraManager.getTransmissionBackdrop(uuid)).toBeDefined();
            const color = cameraManager.getGBufferTextureByUUID(uuid, E_GBufferNames.color);
            expect(await readColor(device, color, 1)).toEqual([0x4000, 0x3800, 0x3400, 0x3c00]);
        } finally {
            gbuffers.removeGBuffer(uuid);
            expect((await device.popErrorScope())?.message).toBeUndefined();
        }
    });

    it('reads resolved MSAA color and initializes missing single-sample depth', async () => {
        const { renderer, gbuffers, cameraManager, options } = createFixture(device, 'MSAARender');
        const uuid = 'msaa';
        renderer.initRenderCommandForCamera(uuid);
        await gbuffers.initGBuffer(uuid, options);
        device.pushErrorScope('validation');
        try {
            const attachment = Array.from(
                cameraManager.getRPD_MSAA_ByUUID(uuid).colorAttachments,
            )[0]!;
            attachment.clearValue = [4, 0.25, 0.5, 1];
            renderer.push({
                command: { doDraw: () => undefined } as unknown as BaseDrawCommand,
                kind: E_renderPassName.MSAA,
                uuid,
                pipeline: createColorPipeline(device, 4),
                drawData: [],
            });
            queueTransparent(
                renderer,
                uuid,
                createProbeDraw(device, cameraManager, uuid, pipeline),
                pipeline,
            );
            renderer.render();
            expect(
                await readColor(
                    device,
                    gbuffers.getTextureByNameAndUUID(uuid, E_GBufferNames.color),
                    1,
                ),
            ).toEqual([0x4400, 0x3400, 0x3800, 0x3c00]);
        } finally {
            gbuffers.removeGBuffer(uuid);
            expect((await device.popErrorScope())?.message).toBeUndefined();
        }
    });

    it('captures the defer copyback with empty opaque queues and rejects cameras without copyback', async () => {
        const { renderer, gbuffers, cameraManager, options } = createFixture(device, 'deferRender');
        const cameras = ['default', 'secondary'];
        for (const uuid of cameras) {
            renderer.initRenderCommandForCamera(uuid);
            await gbuffers.initGBuffer(uuid, options);
        }
        const composed = gbuffers.GBuffer.default.finalRender.color;
        const color = cameraManager.getGBufferTextureByUUID('default', E_GBufferNames.color);
        const compose = Object.create(BaseDrawCommand.prototype) as BaseDrawCommand;
        compose.doWithRPD = (encoder) => {
            encoder
                .beginRenderPass({
                    colorAttachments: [
                        {
                            view: composed.createView(),
                            loadOp: 'clear',
                            storeOp: 'store',
                            clearValue: [4, 0.25, 0.5, 1],
                        },
                    ],
                })
                .end();
        };
        device.pushErrorScope('validation');
        try {
            renderer.push({ command: compose, kind: E_renderPassName.defer, uuid: 'default' });
            renderer.push({
                command: new CopyCommandT2T({
                    A: composed,
                    B: color,
                    size: { width: color.width, height: color.height },
                    device,
                }),
                kind: E_renderPassName.defer,
                uuid: 'default',
            });
            queueTransparent(
                renderer,
                'default',
                createProbeDraw(device, cameraManager, 'default', pipeline),
                pipeline,
            );
            queueTransparent(renderer, 'secondary', createTransparentDraw(1), pipeline);
            renderer.render();
            expect(cameraManager.getTransmissionBackdrop('secondary')).toBeUndefined();
            expect(await readColor(device, color, 1)).toEqual([0x4400, 0x3400, 0x3800, 0x3c00]);
        } finally {
            for (const uuid of cameras) gbuffers.removeGBuffer(uuid);
            expect((await device.popErrorScope())?.message).toBeUndefined();
        }
    });
});
