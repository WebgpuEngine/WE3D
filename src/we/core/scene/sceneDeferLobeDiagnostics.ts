/**
 * S5-4 · defer lobe 写入自检诊断。
 * 读回 GBuffer 的 lobePixel0 / pbr / id 单像素，按 encodeAndDecode.wgsl 的固定槽语义解码，
 * 供 console 自检示例（examples/deferRender/s5_step4_lobe_write.ts）与 browser test 使用。
 */
import { E_GBufferNames } from '../gbuffers/base';
import type { Scene } from './scene';

/** lobePixel0 解码后的 16 槽（u8 原值，便于逐项核对） */
export interface I_DeferLobePixelSlots {
    specularA: number;
    specularColor: [number, number, number];
    ccFactor: number;
    ccRoughness: number;
    ccNormalOct: [number, number];
    sheenColor: [number, number, number];
    sheenRoughness: number;
    anisoDir: [number, number];
}

/** 单像素诊断结果 */
export interface I_DeferLobeWriteDiagnostics {
    lobePixel0Raw: [number, number, number, number];
    slots: I_DeferLobePixelSlots;
    lobeFlags: number;
    materialKind: number;
    id: number;
}

function decodeU32ToU8x4(v: number): [number, number, number, number] {
    return [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
}

function decodeU32ToU16x2(v: number): [number, number] {
    return [v & 0xffff, (v >>> 16) & 0xffff];
}

/** 16-bit unorm 折算回 u8，保持 S5-4 诊断值域不变。 */
function u16ToU8(v: number): number {
    return Math.round((v / 65535) * 255);
}

/** 读回单像素的 4 个 u32（rgba32uint / r32uint 均适用，后者只读第 0 字） */
async function readPixelU32(
    scene: Scene,
    texture: GPUTexture,
    x: number,
    y: number,
): Promise<Uint32Array> {
    const buffer = scene.device.createBuffer({
        size: 256,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    try {
        const encoder = scene.device.createCommandEncoder();
        encoder.copyTextureToBuffer(
            { texture, origin: { x, y } },
            { buffer, bytesPerRow: 256 },
            [1, 1],
        );
        scene.device.queue.submit([encoder.finish()]);
        await buffer.mapAsync(GPUMapMode.READ);
        return new Uint32Array(buffer.getMappedRange().slice(0, 16));
    } finally {
        buffer.unmap();
        buffer.destroy();
    }
}

/**
 * 读回某相机 GBuffer 中心像素并解码 lobePixel0 / pbr / id。
 * 镜像 encodeAndDecode.wgsl 的 packLobePixel0 / encode_vec3f_and_u8_to_u32 布局。
 */
export async function getDeferLobeWriteDiagnostics(
    scene: Scene,
    cameraUUID: string,
): Promise<I_DeferLobeWriteDiagnostics> {
    const cm = scene.cameraManager;
    const lobeTex = cm.getGBufferTextureByUUID(cameraUUID, E_GBufferNames.lobePixel0);
    const pbrTex = cm.getGBufferTextureByUUID(cameraUUID, E_GBufferNames.pbr);
    const idTex = cm.getGBufferTextureByUUID(cameraUUID, E_GBufferNames.id);
    if (!lobeTex || !pbrTex || !idTex) {
        throw new Error(`S5-4: GBuffer 纹理不完整 (${cameraUUID})，无法读回 lobePixel0`);
    }
    const x = Math.floor(lobeTex.width / 2);
    const y = Math.floor(lobeTex.height / 2);
    const lobe = await readPixelU32(scene, lobeTex, x, y);
    const pbr = await readPixelU32(scene, pbrTex, x, y);
    const id = await readPixelU32(scene, idTex, x, y);

    const r = decodeU32ToU8x4(lobe[0]);
    const g = decodeU32ToU16x2(lobe[1]);
    const b = decodeU32ToU16x2(lobe[2]);
    const a = decodeU32ToU16x2(lobe[3]);
    const pbrA = decodeU32ToU8x4(pbr[3]);
    const lobeFlags = pbrA[3] >> 2;
    return {
        lobePixel0Raw: [lobe[0], lobe[1], lobe[2], lobe[3]],
        slots: {
            specularA: r[0],
            specularColor: [r[1], r[2], r[3]],
            ccFactor: u16ToU8(g[0]),
            ccRoughness: u16ToU8(g[1]),
            ccNormalOct: [128, 128],
            sheenColor: [u16ToU8(b[0]), u16ToU8(b[1]), u16ToU8(a[0])],
            sheenRoughness: u16ToU8(a[1]),
            anisoDir: [255, 128],
        },
        lobeFlags,
        materialKind: pbrA[3] & 3,
        id: id[0],
    };
}
