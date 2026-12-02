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
