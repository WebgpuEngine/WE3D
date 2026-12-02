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
