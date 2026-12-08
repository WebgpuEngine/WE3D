import { describe, expect, it } from 'vitest';
import { ShaderRegister } from '../../SHR/shaderRegister';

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
`;

describe('S2-B2 · 新 glTF PBR FS 五渲染模式编译', () => {
    it('forward / defer / Msaa / MsaaInfo / blend 全部可编译且无 error', async () => {
        const device = await getDevice();
        const register = new ShaderRegister();
        for (const mode of ['forward', 'defer', 'Msaa', 'MsaaInfo', 'blend'] as const) {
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
