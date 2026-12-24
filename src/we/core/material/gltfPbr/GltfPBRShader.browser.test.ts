import { describe, expect, it } from 'vitest';
import { ShaderRegister } from '../../SHR/shaderRegister';
import WGSL_TRANSMISSION from '../../shaders/function/brdf/lobe_transmission.wgsl?raw';
import WGSL_SPECULAR from '../../shaders/function/brdf/lobe_specular.wgsl?raw';
import WGSL_VOLUME from '../../shaders/function/brdf/lobe_volume.wgsl?raw';

async function getDevice(): Promise<GPUDevice> {
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error('WebGPU adapter 不可用');
    return adapter.requestDevice();
}

const V_GROUP2_DECL = `
@group(2) @binding(0) var<uniform> u_common_base : st_material_base_info;
@group(2) @binding(1) var<uniform> u_gltfPbr_uniform : st_gltfPbr_Uniform;
@group(2) @binding(2) var u_texture_baseColor : texture_2d<f32>;
@group(2) @binding(3) var u_sampler_baseColor : sampler;
@group(2) @binding(4) var u_texture_metallicRoughness : texture_2d<f32>;
@group(2) @binding(5) var u_sampler_metallicRoughness : sampler;
@group(2) @binding(6) var u_texture_normal : texture_2d<f32>;
@group(2) @binding(7) var u_sampler_normal : sampler;
@group(2) @binding(8) var u_texture_occlusion : texture_2d<f32>;
@group(2) @binding(9) var u_sampler_occlusion : sampler;
@group(2) @binding(10) var u_texture_emissive : texture_2d<f32>;
@group(2) @binding(11) var u_sampler_emissive : sampler;
@group(2) @binding(12) var u_transmissionBackground : texture_2d<f32>;
@group(2) @binding(13) var u_samplerTransmission : sampler;
@group(2) @binding(14) var u_texture_anisotropy : texture_2d<f32>;
@group(2) @binding(15) var u_sampler_anisotropy : sampler;
@group(2) @binding(16) var u_texture_specular : texture_2d<f32>;
@group(2) @binding(17) var u_sampler_specular : sampler;
@group(2) @binding(18) var u_texture_specularColor : texture_2d<f32>;
@group(2) @binding(19) var u_sampler_specularColor : sampler;
@group(2) @binding(20) var u_texture_transmission : texture_2d<f32>;
@group(2) @binding(21) var u_sampler_transmission : sampler;
@group(2) @binding(22) var u_texture_clearcoat : texture_2d<f32>;
@group(2) @binding(23) var u_sampler_clearcoat : sampler;
@group(2) @binding(24) var u_texture_clearcoatRoughness : texture_2d<f32>;
@group(2) @binding(25) var u_sampler_clearcoatRoughness : sampler;
@group(2) @binding(26) var u_texture_clearcoatNormal : texture_2d<f32>;
@group(2) @binding(27) var u_sampler_clearcoatNormal : sampler;
@group(2) @binding(28) var u_texture_sheenColor : texture_2d<f32>;
@group(2) @binding(29) var u_sampler_sheenColor : sampler;
@group(2) @binding(30) var u_texture_sheenRoughness : texture_2d<f32>;
@group(2) @binding(31) var u_sampler_sheenRoughness : sampler;
@group(2) @binding(32) var u_texture_iridescence : texture_2d<f32>;
@group(2) @binding(33) var u_sampler_iridescence : sampler;
@group(2) @binding(34) var u_texture_iridescenceThickness : texture_2d<f32>;
@group(2) @binding(35) var u_sampler_iridescenceThickness : sampler;
@group(2) @binding(36) var u_texture_volumeThickness : texture_2d<f32>;
@group(2) @binding(37) var u_sampler_volumeThickness : sampler;
@group(2) @binding(38) var<uniform> u_transmissionViewport : vec4f;
`;

describe('S2-B2 · glTF PBR FS 渲染模式编译', () => {
    it('forward / defer / Msaa / MsaaInfo / blend / transmission 全部可编译且无 error', async () => {
        const device = await getDevice();
        const register = new ShaderRegister();
        for (const mode of [
            'forward',
            'defer',
            'Msaa',
            'MsaaInfo',
            'blend',
            'transmission',
        ] as const) {
            const code = V_GROUP2_DECL + register.getAliasShaderName(`material.gltfPbr.${mode}`);
            const module = device.createShaderModule({ code });
            const info = await module.getCompilationInfo();
            const errors = info.messages.filter((m) => m.type === 'error');
            expect(
                errors.map((m) => `${m.lineNum}:${m.message}`),
                mode,
            ).toEqual([]);
        }
    });
});

describe('S8-5 · defer geometry 未消费采样裁剪', () => {
    it('defer 模式裁掉四处 GBuffer 未消费采样，forward 保留', () => {
        const register = new ShaderRegister();
        const forward = register.getAliasShaderName('material.gltfPbr.forward');
        const defer = register.getAliasShaderName('material.gltfPbr.defer');
        // 四处白采样：transmission / volumeThickness / clearcoatNormal / iridescenceThickness
        const skipped = [
            'u_texture_transmission, u_sampler_transmission',
            'u_texture_volumeThickness, u_sampler_volumeThickness',
            'u_texture_clearcoatNormal, u_sampler_clearcoatNormal',
            'u_texture_iridescenceThickness, u_sampler_iridescenceThickness',
        ];
        for (const token of skipped) {
            expect(forward, `forward 应保留 ${token}`).toContain(token);
            expect(defer, `defer 应裁掉 ${token}`).not.toContain(token);
        }
        // 被 GBuffer 消费的采样不得裁掉
        for (const token of [
            'u_texture_baseColor, u_sampler_baseColor',
            'u_texture_metallicRoughness, u_sampler_metallicRoughness',
            'u_texture_normal, u_sampler_normal',
        ]) {
            expect(defer, `defer 应保留 ${token}`).toContain(token);
        }
    });
});

describe('S5-5 · shared gltfPbrLight source contract', () => {
    it('defer 全屏 pass 可编译且无 error', async () => {
        const device = await getDevice();
        const code = new ShaderRegister().getAliasShaderName('defer');
        const module = device.createShaderModule({ code });
        const info = await module.getCompilationInfo();
        expect(
            info.messages.filter((m) => m.type === 'error').map((m) => `${m.lineNum}:${m.message}`),
        ).toEqual([]);
    });

    it('forward 薄包装与 defer 全屏 pass 都消费同一共享光照体', () => {
        const register = new ShaderRegister();
        const forward = register.getAliasShaderName('material.gltfPbr.forward');
        const deferCode = register.getAliasShaderName('defer');
        expect(forward).toContain('fn gltfPbrLightShared(');
        expect(forward).toContain('return gltfPbrLightShared(p);');
        expect(forward).toContain('gltfPbrLightTransmissionBackdropHook(');
        expect(deferCode).toContain('fn gltfPbrLightShared(');
        expect(deferCode).toContain('gltfPbrLightShared(p)');
        expect(deferCode).toContain('textureLoad(u_lobePixel0');
        expect(deferCode).toContain('0x80000000u');
        // S5-5：全精度 NdotV 链路——defer 读回 lobePixel1 并注入共享函数，forward 用 -1 哨兵保持零漂移。
        expect(deferCode).toContain('textureLoad(u_lobePixel1');
        expect(deferCode).toContain('unpackAnisoLobe1(');
        expect(deferCode).toContain('p.tbn = mat3x3f(lobe1.ta');
        // S5-6 D8 iridescence：defer 从 lobePixel1.b 取 forward 同款逐像素 factor。
        expect(deferCode).toContain('p.iridescenceFactor = lobe1.iridescenceFactor;');
        expect(deferCode).toContain('p.ndotvOverride = ndotvFull');
        expect(forward).toContain('p.ndotvOverride = -1.0');
        expect(forward).toContain('p.ndotvOverride, p.ndotvOverride >= 0.0');
    });
});

describe('P-06 transmission math on WebGPU', () => {
    it('projects viewport coordinates and verifies IOR, LOD, and back lighting', async () => {
        const device = await getDevice();
        const byteLength = 8 * 4 * Float32Array.BYTES_PER_ELEMENT;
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
                    WGSL_SPECULAR +
                    WGSL_TRANSMISSION +
                    WGSL_VOLUME +
                    /* wgsl */ `
@group(0) @binding(0) var<storage, read_write> output: array<vec4f, 8>;
@compute @workgroup_size(1) fn probe() {
    let N = vec3f(0, 0, 1);
    let viewport = vec4f(16, 8, 64, 32);
    let fragment = vec2f(44.5, 20.5);
    let clip = vec4f(0.5, 0.5, 0.5, 1);
    output[0] = vec4f(gltfPbrTransmissionPixel(fragment, clip, viewport, false),
        gltfPbrTransmissionPixel(fragment, clip, viewport, true));
    output[1] = vec4f(
        gltfPbrTransmissionLod(1280, 11, 0.0, gltfPbrTransmissionIorScale(1.5, false)),
        gltfPbrTransmissionLod(1280, 11, 0.8, gltfPbrTransmissionIorScale(1.0, false)),
        gltfPbrTransmissionLod(1280, 11, 0.5, gltfPbrTransmissionIorScale(1.25, false)),
        gltfPbrTransmissionLod(1280, 11, 1.0, gltfPbrTransmissionIorScale(0.0, true)));
    let back = gltfPbrPunctualTransmission(N, N, -N, 0.25, vec3f(0.04), vec3f(1)).r;
    let front = gltfPbrPunctualTransmission(N, N, N, 0.25, vec3f(0.04), vec3f(1)).r;
    let ray = gltfPbrTransmissionRay(N, N, 0.5, vec3f(1, 2, 3), 2.0 / 3.0);
    output[2] = vec4f(back, front, ray.z, length(gltfPbrTransmissionRay(N, N, 0.0, vec3f(1, 2, 3), 2.0 / 3.0)));
    output[3] = vec4f(gltfPbrIorToF0(1.0, 0.0), gltfPbrIorToF0(1.33, 0.0),
        gltfPbrIorToF0(1.5, 0.0), gltfPbrIorToF0(2.42, 0.0));
    let V = vec3f(sqrt(0.75), 0.0, 0.5);
    let volumeRay = gltfPbrTransmissionRay(N, V, 1.0, vec3f(1), 1.0 / 2.42);
    let maxIor = 3.4028234663852886e38;
    output[4] = vec4f(volumeRay.x, volumeRay.z,
        gltfPbrIorToF0(0.0, 1.0), gltfPbrIorToF0(maxIor, 0.0) * gltfPbrTransmissionIorScale(maxIor, false));
    let c = vec3f(0.15, 1.0, 0.5);
    let scaled = gltfPbrTransmissionRay(N, V, 0.5, vec3f(2, 1, 1), 2.0 / 3.0);
    output[5] = vec4f(gltfPbrVolumeAttenuation(0.5, 0.25, c), length(scaled));
    output[6] = vec4f(gltfPbrVolumeAttenuation(0.75, 0.25, c),
        gltfPbrVolumeAttenuation(length(scaled), 0.25, c).r);
    output[7] = vec4f(gltfPbrVolumeAttenuation(1.0, 0.125, vec3f(0, 1, 0.5)).rg,
        gltfPbrVolumeAttenuation(0.0, 0.25, vec3f(0)).r,
        gltfPbrVolumeAttenuation(1.0, 0.0, vec3f(0)).r);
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
            const data = new Float32Array(readback.getMappedRange()).slice();
            readback.unmap();

            expect(Array.from(data.slice(0, 6))).toEqual([44.5, 20.5, 64, 16, 0, 0]);
            expect(data[6]).toBeCloseTo(Math.log2(1280) * 0.5 * 0.5, 5);
            expect(data[7]).toBe(10);
            expect(data[8]).toBeCloseTo(0.96 / (4 * Math.PI * 0.25 ** 2), 5);
            expect(Array.from(data.slice(9, 12))).toEqual([0, -1.5, 0]);
            expect(data[12]).toBe(0);
            expect(data[13]).toBeCloseTo(0.020059312, 7);
            expect(data[14]).toBeCloseTo(0.04, 7);
            expect(data[15]).toBeCloseTo(0.172394925, 7);
            const sinTransmission = Math.sqrt(0.75) / 2.42;
            expect(data[16]).toBeCloseTo(-sinTransmission, 7);
            expect(data[17]).toBeCloseTo(-Math.sqrt(1 - sinTransmission ** 2), 7);
            expect(Array.from(data.slice(18, 20))).toEqual([1, 1]);
            expect(data[20]).toBeCloseTo(0.0225, 6);
            expect(data[21]).toBe(1);
            expect(data[22]).toBeCloseTo(0.25, 6);
            expect(data[23]).toBeCloseTo(Math.sqrt(0.5), 6);
            expect(data[24]).toBeCloseTo(0.003375, 6);
            expect(data[25]).toBe(1);
            expect(data[26]).toBeCloseTo(0.125, 6);
            expect(data[27]).toBeCloseTo(0.004673413, 6);
            expect(Array.from(data.slice(28))).toEqual([0, 1, 1, 1]);
        } finally {
            readback.destroy();
            result.destroy();
            device.destroy();
        }
    });
});
