import { describe, expect, it } from 'vitest';
import WGSL_ENCODE from '../shaders/function/encodeAndDecode.wgsl?raw';
import WGSL_PBR from '../shaders/material/PBR/PBR.fs.wgsl?raw';
import WGSL_PHONG from '../shaders/material/phong/phongcolor.fs.wgsl?raw';
import WGSL_GLTFPBR from '../shaders/material/gltfPBR/gltfPBR.fs.wgsl?raw';
import WGSL_GBUFFER_OUT from '../shaders/gbuffers/replace_gbuffer_output.fs.wgsl?raw';
import WGSL_MSAAINFO_OUT from '../shaders/gbuffers/replace_MSAAinfo_gbuffer_output.fs.wgsl?raw';
import WGSL_DEFER from '../shaders/defer/deferRender.fs.wgsl?raw';

async function getDevice(): Promise<GPUDevice> {
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error('WebGPU adapter 不可用');
    return adapter.requestDevice();
}

describe('S5-1 · shadow 字节编解码契约（D-14）', () => {
    it('encode/decode 在真实 GPU 上往返一致，默认 0x80，越界饱和', async () => {
        const device = await getDevice();
        const count = 40;
        const byteLength = count * 4;
        const result = device.createBuffer({
            size: byteLength,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
        });
        const readback = device.createBuffer({
            size: byteLength,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
        });
        try {
            const module = device.createShaderModule({
                code:
                    WGSL_ENCODE +
                    /* wgsl */ `
@group(0) @binding(0) var<storage, read_write> output: array<u32, 40>;
@compute @workgroup_size(1) fn probe() {
    var i = 0u;
    for (var a = 0u; a <= 1u; a = a + 1u) {
        for (var s = 0u; s <= 7u; s = s + 1u) {
            let packed = encodeShadowToU8bit(a, s);
            let decoded = decodeShadowFromU8bit(packed);
            output[i] = packed;
            output[i + 16u] = decoded.acceptShadow * 8u + decoded.shadowKind;
            i = i + 1u;
        }
    }
    output[32] = encodeShadowToU8bit(1u, 0u);
    let d = decodeShadowFromU8bit(128u);
    output[33] = d.acceptShadow;
    output[34] = d.shadowKind;
    output[35] = encodeShadowToU8bit(2u, 9u);
}
`,
            });
            const pipeline = await device.createComputePipelineAsync({
                layout: 'auto',
                compute: { module, entryPoint: 'probe' },
            });
            const group = device.createBindGroup({
                layout: pipeline.getBindGroupLayout(0),
                entries: [{ binding: 0, resource: { buffer: result } }],
            });
            const encoder = device.createCommandEncoder();
            const pass = encoder.beginComputePass();
            pass.setPipeline(pipeline);
            pass.setBindGroup(0, group);
            pass.dispatchWorkgroups(1);
            pass.end();
            encoder.copyBufferToBuffer(result, 0, readback, 0, byteLength);
            device.queue.submit([encoder.finish()]);
            await readback.mapAsync(GPUMapMode.READ);
            const data = new Uint32Array(readback.getMappedRange()).slice();
            readback.unmap();

            for (let a = 0; a <= 1; a++) {
                for (let s = 0; s <= 7; s++) {
                    const i = a * 8 + s;
                    expect(data[i], `encode(${a},${s})`).toBe(((a << 7) | (s << 4)) >>> 0);
                    expect(data[i + 16], `roundtrip(${a},${s})`).toBe(a * 8 + s);
                }
            }
            expect(data[32]).toBe(128);
            expect(data[33]).toBe(1);
            expect(data[34]).toBe(0);
            expect(data[35]).toBe(240);
        } finally {
            readback.destroy();
            result.destroy();
            device.destroy();
        }
    });

    it('三种材质 fs 以 encodeShadowToU8bit 赋值，移除死代码 defer_4xU8InF16', () => {
        for (const [name, code] of [
            ['PBR', WGSL_PBR],
            ['phongcolor', WGSL_PHONG],
            ['gltfPBR', WGSL_GLTFPBR],
        ] as const) {
            const assignsShadow =
                code.includes('shadow=encodeShadowToU8bit(acceptShadow,shadowKind)') ||
                code.includes('shadow = encodeShadowToU8bit(acceptShadow, shadowKind)');
            expect(assignsShadow, name).toBe(true);
            expect(code, name).not.toContain('defer_4xU8InF16=encodeLightAndShadowFromU8x4ToU8bit');
            expect(code, name).not.toContain(
                'defer_4xU8InF16 = encodeLightAndShadowFromU8x4ToU8bit',
            );
        }
    });

    it('GBuffer 输出写 16-bit 基础 BRDF 输入，材质开关移到 extraFlags', () => {
        for (const [name, code] of [
            ['forward/defer output', WGSL_GBUFFER_OUT],
            ['MsaaInfo output', WGSL_MSAAINFO_OUT],
        ] as const) {
            expect(code, name).toContain('packPbrRoughMetal(');
            expect(code, name).toContain('packPbrAlbedoRG(');
            expect(code, name).toContain('packPbrAlbedoBAo(');
            expect(code, name).toContain(
                'encode_vec3f_and_u8_to_u32(emissiveRGB, (lobeFlags << 2u) | materialKind)',
            );
        }
        expect(WGSL_DEFER).toContain('decode_u32_to_u16x2(pbr_data.r)');
        expect(WGSL_DEFER).toContain('decode_unorm16(pbr_r.x)');
        expect(WGSL_DEFER).toContain('mp.extraFlags >> 16u');
        expect(WGSL_ENCODE).toContain('fn encode_unorm16(');
        expect(WGSL_ENCODE).toContain('fn decode_u32_to_u16x2(');
    });

    it('S5-4：三模式统一 packLobePixel0，gltfPBR 写派生量且不改 gltfPbrLight 调用', () => {
        for (const [name, code] of [
            ['forward/defer output', WGSL_GBUFFER_OUT],
            ['MsaaInfo output', WGSL_MSAAINFO_OUT],
        ] as const) {
            expect(code, name).toContain('packLobePixel0(');
            expect(code, name).not.toContain('output.lobePixel0 = vec4u(0u)');
            expect(code, name).toContain('output.lobePixel1 = packAnisoLobe1(');
        }
        expect(WGSL_GLTFPBR).toContain('deferNdotV = max(dot(normal');
        expect(WGSL_ENCODE).toContain('fn packLobePixel0(');
        expect(WGSL_ENCODE).toContain('fn unpackLobePixel0(');
        expect(WGSL_ENCODE).toContain('fn encodeOctahedralToU8x2(');
        expect(WGSL_ENCODE).toContain('fn decodeU8x2ToOctahedral(');
        expect(WGSL_GLTFPBR).toContain('deferSpecularA = specularA');
        expect(WGSL_GLTFPBR).toContain('deferSheenColor = sheenColor');
        expect(WGSL_GLTFPBR).toContain('deferAnisoDir = anisotropyDir');
        expect(WGSL_GLTFPBR).toContain('gltfPbrLight(');
    });
});
