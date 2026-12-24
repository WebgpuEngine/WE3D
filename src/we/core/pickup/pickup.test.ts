import { beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
    vi.stubGlobal('GPUTextureUsage', {
        RENDER_ATTACHMENT: 16,
        TEXTURE_BINDING: 4,
        COPY_SRC: 1,
        COPY_DST: 2,
    });
});

describe('Clustered Forward ID attachment selection', () => {
    it('skips a missing attachment and switches to the current camera and texture', async () => {
        const { Pickup } = await import('./pickup');
        const pickup: InstanceType<typeof Pickup> = Object.create(Pickup.prototype);
        const cameraManager = {
            defaultCamera: { UUID: 'without-id' },
            GBufferManager: { findTextureByNameAndUUID: vi.fn() },
        };
        pickup.scene = {
            renderMode: 'clusteredForward',
            cameraManager,
        } as unknown as typeof pickup.scene;
        const copy = vi
            .spyOn(pickup, 'copyTextureToBuffer')
            .mockResolvedValue(new Uint32Array([1 << 14]));

        expect(await pickup.getTargetID(1, 1)).toBe(false);
        expect(copy).not.toHaveBeenCalled();

        cameraManager.defaultCamera = { UUID: 'with-id' };
        const original = { width: 600, height: 600 };
        cameraManager.GBufferManager.findTextureByNameAndUUID.mockReturnValue(original);
        await pickup.getTargetID(1, 1);
        expect(cameraManager.GBufferManager.findTextureByNameAndUUID).toHaveBeenLastCalledWith(
            'with-id',
            'id',
        );
        expect(copy).toHaveBeenLastCalledWith(original, 1, 1);
        expect(await pickup.getTargetID(0, 0)).toEqual({
            stageID: 0,
            nodeID: 1,
            instanceID: 0,
        });

        const resized = { width: 800, height: 600 };
        cameraManager.GBufferManager.findTextureByNameAndUUID.mockReturnValue(resized);
        await pickup.getTargetID(700, 1);
        expect(copy).toHaveBeenLastCalledWith(resized, 700, 1);
        expect(await pickup.getTargetID(800, 1)).toBe(false);
        expect(copy).toHaveBeenCalledTimes(3);
        await pickup.getTargetID(10, 10, 'secondary');
        expect(cameraManager.GBufferManager.findTextureByNameAndUUID).toHaveBeenLastCalledWith(
            'secondary',
            'id',
        );
    });
});
