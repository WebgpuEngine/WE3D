import { describe, it, expect, vi, beforeAll } from 'vitest';
import type { I_BasisTranscoderModule, I_BasisKTX2File } from './basisTranscoderBrowser';
import { transcodeKTX2ToMipLevels } from './ktx2ImageDecoder';

/**
 * S9-1-b · 多 level 转码单测（预测优先）。
 * node 环境无 createImageBitmap / ImageData，用 mock 返回「尺寸携带」的假 ImageBitmap，
 * 断言逐级调用参数与输出数量，不依赖真实 wasm。
 */
beforeAll(() => {
    Object.assign(globalThis, {
        ImageData: class {
            width: number;
            height: number;
            data: Uint8ClampedArray;
            constructor(data: Uint8ClampedArray, width: number, height: number) {
                this.data = data;
                this.width = width;
                this.height = height;
            }
        },
        createImageBitmap: vi.fn(async (image: { width: number; height: number }) => ({
            width: image.width,
            height: image.height,
        })),
    });
});

function makeModule(levels: number[], sizes?: number[]): I_BasisTranscoderModule {
    const perLevel = (level: number) => ({
        origWidth: levels[level],
        origHeight: levels[level],
        // padded 尺寸故意翻倍：验证解码器用 origWidth/origHeight 而非 padded 估算字节数。
        width: levels[level] * 2,
        height: levels[level] * 2,
        numBlocksX: 0,
        numBlocksY: 0,
        totalBlocks: 0,
        alphaFlag: false,
        iframeFlag: false,
    });
    const file: I_BasisKTX2File = {
        isValid: () => true,
        getWidth: () => levels[0],
        getHeight: () => levels[0],
        getLevels: () => levels.length,
        getImageLevelInfo: (level) => perLevel(level),
        startTranscoding: () => 1,
        getImageTranscodedSizeInBytes: (level) =>
            sizes?.[level] ?? levels[level] * levels[level] * 4,
        transcodeImage: (dst) => {
            dst.fill(1);
            return 1;
        },
        delete: () => undefined,
    };
    return {
        initializeBasis: () => undefined,
        transcoder_texture_format: { cTFRGBA32: { value: 13 } },
        KTX2File: class {
            constructor(_bytes: Uint8Array) {
                return file;
            }
        } as unknown as I_BasisTranscoderModule['KTX2File'],
    };
}

describe('S9-1-b · transcodeKTX2ToMipLevels（完整 mip 链）', () => {
    it('getLevels=3 → 返回 3 张 ImageBitmap，尺寸逐级为 8/4/2', async () => {
        const mips = await transcodeKTX2ToMipLevels(new Uint8Array([1]), makeModule([8, 4, 2]));
        expect(mips).toHaveLength(3);
        expect(mips.map((m) => m.width)).toEqual([8, 4, 2]);
    });

    it('getLevels=1 → 返回 1 张，与单 level 等价', async () => {
        const mips = await transcodeKTX2ToMipLevels(new Uint8Array([1]), makeModule([16]));
        expect(mips).toHaveLength(1);
        expect(mips[0].width).toBe(16);
    });

    it('任一级尺寸不符 → 抛错（不返回部分链）', async () => {
        await expect(
            transcodeKTX2ToMipLevels(new Uint8Array([1]), makeModule([8, 4, 2], [256, 999, 16])),
        ).rejects.toThrow(/level 1.*尺寸不符/);
    });
});
