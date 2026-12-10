import { beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
    vi.stubGlobal('GPUTextureUsage', {
        RENDER_ATTACHMENT: 16,
        TEXTURE_BINDING: 4,
        COPY_SRC: 1,
        COPY_DST: 2,
    });
});

describe('Clustered Forward camera attachment descriptors', () => {
    it('uses the viewport aspect and detects viewport and texture bounds', async () => {
        const { PerspectiveCamera } = await import('../camera/perspectiveCamera');
        const camera = new PerspectiveCamera({
            aspect: 1,
            fov: Math.PI / 3,
            near: 0.1,
            far: 10,
            position: [0, 0, 3],
            size: { width: 320, height: 240 },
            viewport: { x: 16, y: 24, width: 288, height: 192, minDepth: 0, maxDepth: 1 },
        });
        expect(camera.getClusteredForwardAspect()).toBe(1.5);
        camera.viewport.x = 33;
        expect(camera.getClusteredForwardAspect()).toBeUndefined();
        camera.viewport.x = 16;
        camera.viewport.maxDepth = 1.1;
        expect(camera.getClusteredForwardAspect()).toBeUndefined();
    });

    it.each([false, true])('uses the dedicated layout (picking: %s)', async (enablePicking) => {
        const { GBuffers } = await import('./GBuffers');
        const createTexture = vi.fn((descriptor: GPUTextureDescriptor) => ({
            format: descriptor.format,
            createView: () => ({}),
            destroy: vi.fn(),
        }));
        const device = { createTexture } as unknown as GPUDevice;
        const manager = new GBuffers({}, device);
        manager.initGBuffer('cam', {
            device,
            surfaceSize: { width: 320, height: 240 },
            MSAA: false,
            depthClearValue: 0,
            premultipliedAlpha: false,
            backGroudColor: [0, 0.125, 0.25, 1],
            clusteredForward: { enablePicking, presentationFormat: 'bgra8unorm' },
        });
        const entry = manager.GBuffer.cam;
        expect(Object.keys(entry)).toEqual(['clusteredForward', 'finalRender']);
        expect(Object.keys(manager.getGBufferByID('cam'))).toEqual(
            enablePicking ? ['color', 'depth', 'id'] : ['color', 'depth'],
        );
        const descriptors = createTexture.mock.calls.map(([descriptor]) => descriptor);
        expect(descriptors.map(({ format, usage }) => [format, usage])).toEqual([
            ['rgba16float', 21],
            ['depth32float', 17],
            ...(enablePicking ? [['r32uint', 17]] : []),
            ['bgra8unorm', 17],
        ]);
        expect(
            descriptors.every(
                ({ size, sampleCount = 1 }) =>
                    (size as GPUExtent3DDict).width === 320 &&
                    (size as GPUExtent3DDict).height === 240 &&
                    sampleCount === 1,
            ),
        ).toBe(true);
        expect(manager.getColorAttachmentTargetsByID('cam').map(({ format }) => format)).toEqual(
            enablePicking ? ['rgba16float', 'r32uint'] : ['rgba16float'],
        );
        expect(manager.getRPDByID('cam').depthStencilAttachment).toMatchObject({
            depthLoadOp: 'clear',
            depthStoreOp: 'store',
            depthClearValue: 0,
        });
        expect(Array.from(manager.getRPDByID('cam').colorAttachments)).toHaveLength(
            enablePicking ? 2 : 1,
        );
        manager.removeGBuffer('cam');
        expect(manager.GBuffer.cam).toBeUndefined();
        for (const result of createTexture.mock.results)
            expect(result.value.destroy).toHaveBeenCalledOnce();
    });
});
