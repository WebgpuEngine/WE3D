/**
 * KTX2 → RGBA8 `ImageBitmap` 转码（P2-2 / K1 最小闭环）。
 *
 * 只取 level 0，输出 `cTFRGBA32`，再经 `ImageData` → `createImageBitmap()` 得到
 * 与 PNG/JPEG/WebP 完全同型的 `ImageBitmap`，所以 `gltf.ts` 的
 * `copyExternalImageToTexture` 上传链路与材质层 format 都无需改动。
 *
 * ETC1S（BasisLZ）与 UASTC（含 Zstd 超压缩）都由官方 transcoder 内部处理，
 * 无需额外 Zstd 解码器。压缩格式直传（BC7/ETC2/ASTC）另立小步，不在本次范围。
 */
import type { I_BasisTranscoderModule } from './basisTranscoderBrowser';

/** 最小闭环只解 level 0；其它层级 / cubemap / array 后续再扩展 */
const LEVEL = 0;
const LAYER = 0;
const FACE = 0;

export async function transcodeKTX2ToImageBitmap(
    bytes: Uint8Array,
    M: I_BasisTranscoderModule,
): Promise<ImageBitmap> {
    const RGBA32 = M.transcoder_texture_format?.cTFRGBA32?.value;
    if (typeof RGBA32 !== 'number') {
        throw new Error(
            'GLTFModel: Basis transcoder 缺少 cTFRGBA32 格式枚举（请检查 public/basis/ 资源版本）',
        );
    }

    const file = new M.KTX2File(bytes);
    try {
        if (!file.isValid()) {
            throw new Error('GLTFModel: KTX2 容器无效（Basis KTX2File.isValid() = false）');
        }
        const width = file.getWidth();
        const height = file.getHeight();
        if (width <= 0 || height <= 0) {
            throw new Error(`GLTFModel: KTX2 尺寸非法 ${width}x${height}`);
        }
        if (!file.startTranscoding()) {
            throw new Error('GLTFModel: KTX2 startTranscoding() 失败');
        }

        const size = file.getImageTranscodedSizeInBytes(LEVEL, LAYER, FACE, RGBA32);
        const expected = width * height * 4;
        if (size !== expected) {
            throw new Error(
                `GLTFModel: KTX2 RGBA8 转码尺寸不符（期望 ${expected}，实际 ${size}）；` +
                    '常见原因是格式枚举未取 .value 或传错参数顺序',
            );
        }

        const dst = new Uint8Array(size);
        const ok = file.transcodeImage(dst, LEVEL, LAYER, FACE, RGBA32, 0, 0, 1);
        if (!ok) {
            throw new Error('GLTFModel: KTX2 transcodeImage() 失败');
        }

        return await createImageBitmap(
            new ImageData(new Uint8ClampedArray(dst.buffer), width, height),
        );
    } finally {
        file.delete();
    }
}

/**
 * S9-1-b · KTX2 完整 mip 链转码：逐 level 输出 RGBA8 ImageBitmap（level 0 在前）。
 *
 * 每级尺寸取 getImageLevelInfo(level,0,0)（UASTC/ETC1S 的 mip 尺寸可能非 2 的幂连续），
 * 逐级用参数化 transcodeImage 写入，避免假设 level 尺寸为 width>>level。
 * 只处理 layer 0 / face 0（cubemap / array 另立范围）；任一级尺寸不符或转码失败即抛错。
 */
export async function transcodeKTX2ToMipLevels(
    bytes: Uint8Array,
    M: I_BasisTranscoderModule,
): Promise<ImageBitmap[]> {
    const RGBA32 = M.transcoder_texture_format?.cTFRGBA32?.value;
    if (typeof RGBA32 !== 'number') {
        throw new Error(
            'GLTFModel: Basis transcoder 缺少 cTFRGBA32 格式枚举（请检查 public/basis/ 资源版本）',
        );
    }

    const file = new M.KTX2File(bytes);
    try {
        if (!file.isValid()) {
            throw new Error('GLTFModel: KTX2 容器无效（Basis KTX2File.isValid() = false）');
        }
        const levels = file.getLevels();
        if (!Number.isFinite(levels) || levels < 1) {
            throw new Error(`GLTFModel: KTX2 层数非法 ${levels}`);
        }
        if (!file.startTranscoding()) {
            throw new Error('GLTFModel: KTX2 startTranscoding() 失败');
        }

        const mips: ImageBitmap[] = [];
        for (let level = 0; level < levels; level++) {
            const info = file.getImageLevelInfo(level, 0, 0);
            // RGBA32 输出按原始像素尺寸；info.width/height 是 block-padded 尺寸，
            // 对 UASTC 小 level 会偏大（如 2x2 实际像素报 4x4 padded），不能用于估算字节数。
            const width = info?.origWidth ?? 0;
            const height = info?.origHeight ?? 0;
            if (width <= 0 || height <= 0) {
                throw new Error(`GLTFModel: KTX2 level ${level} 尺寸非法 ${width}x${height}`);
            }
            const size = file.getImageTranscodedSizeInBytes(level, 0, 0, RGBA32);
            const expected = width * height * 4;
            if (size !== expected) {
                throw new Error(
                    `GLTFModel: KTX2 level ${level} RGBA8 转码尺寸不符（期望 ${expected}，实际 ${size}）`,
                );
            }
            const dst = new Uint8Array(size);
            const ok = file.transcodeImage(dst, level, 0, 0, RGBA32, 0, 0, 1);
            if (!ok) {
                throw new Error(`GLTFModel: KTX2 level ${level} transcodeImage() 失败`);
            }
            mips.push(
                await createImageBitmap(
                    new ImageData(new Uint8ClampedArray(dst.buffer), width, height),
                ),
            );
        }
        return mips;
    } finally {
        file.delete();
    }
}
