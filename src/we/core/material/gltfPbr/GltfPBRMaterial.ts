/**
 * GltfPBRMaterial（S2-B3）：glTF PBR v2 新材质族骨架。
 *
 * 只消费 GltfMaterialParser 产出的规范化描述，不回读 glTF JSON、不解码图片、不创建 GPU 纹理；
 * group(2) 沿用引擎动态注入约定：binding0 = common uniform，binding1 = gltfPbr uniform。
 * 纹理绑定按 feature mask 确定性分配：本批核心 MR 无纹理位，分配 0 项；纹理扩展随 C/D 批接入。
 * S2-D1/D2/D3：uniform 扩展为 224 B，承载批 B 8 项 lobe 参数（ior 折入 specular 块）。
 */
import { E_MaterialType, E_materialTypeForBindGroup, IV_BaseMaterial } from '../base';
import { BaseMaterial } from '../baseMaterial';
import { E_BOLBufferType } from '../../bufferBlock/base';
import type { I_pointerCreateParams } from '../../bufferBlock/pointer';
import type { T_uniformEntries } from '../../command/base';
import { E_lifeState } from '../../base/coreDefine';
import { E_shaderRegisterAlianName } from '../../SHR/include';
import { Clock } from '../../scene/clock';
import type { I_NormalizedMaterialDescription } from '../../../model/gltf/gltfMaterialTypes';

/** 新材质输入值：规范化描述 + 通用材质参数。 */
export interface IV_GltfPBRMaterial extends IV_BaseMaterial {
    description: I_NormalizedMaterialDescription;
}

type T_GltfPbrUniformViews = {
    baseColorFactor: Float32Array;
    emissiveFactor: Float32Array;
    mrAlpha: Float32Array;
    featureMaskLow: Uint32Array;
    featureMaskHigh: Uint32Array;
    alphaMode: Uint32Array;
    shadingModel: Uint32Array;
    doubleSided: Uint32Array;
    // S2-D1/D2/D3：批 B 扩展参数，布局与 st_gltfPbr_Uniform 一一对应。
    specularIor: Float32Array; // [specularFactor, ior, compatibilityMode, 0]
    specularColor: Float32Array; // [r, g, b, 0]
    clearcoat: Float32Array; // [factor, roughness, normalScale, 0]
    sheen: Float32Array; // [colorR, colorG, colorB, roughness]
    iridescence: Float32Array; // [factor, ior, thicknessMin, thicknessMax]
    anisotropy: Float32Array; // [strength, rotation, 0, 0]
    transmission: Float32Array; // [factor, 0, 0, 0]
    volume: Float32Array; // [thickness, attenuationDistance, 0, 0]
    volumeColor: Float32Array; // [r, g, b, 0]
};

const V_ALPHA_MODE_CODE = { OPAQUE: 0, MASK: 1, BLEND: 2 } as const;

/** RFC-04 D5：直 alpha over 合成因子；legacy BaseMaterial 的预乘口径为冻结值，不在此复用。 */
const V_GLTF_STRAIGHT_ALPHA_BLEND: GPUBlendState = {
    color: {
        operation: 'add',
        srcFactor: 'src-alpha',
        dstFactor: 'one-minus-src-alpha',
    },
    alpha: {
        operation: 'add',
        srcFactor: 'one',
        dstFactor: 'one-minus-src-alpha',
    },
};

/** glTF PBR v2 材质（materialKind=1，feature 差异走 mask，不新增 kind）。 */
export class GltfPBRMaterial extends BaseMaterial {
    declare inputValues: IV_GltfPBRMaterial;

    /** 与 st_gltfPbr_Uniform 一一对应：core 80 B + 9×vec4f 扩展 = 224 B，16 B 对齐。 */
    uniformGPUBufferSize = 224;
    uniformArrayBufferViews!: T_GltfPbrUniformViews;

    constructor(input: IV_GltfPBRMaterial) {
        // RFC-04 D5：alphaMode 必须驱动 pipeline 选择；BaseMaterial 的 transparentMode 由规范化描述决定。
        const transparentMode =
            input.description.alphaMode === 'MASK'
                ? 'alphaTest'
                : input.description.alphaMode === 'BLEND'
                  ? 'blend'
                  : 'opaque';
        super({
            ...input,
            transparentMode,
            alphaTransparent: {
                alphaCutOff: input.description.alphaCutoff,
                blendParams: input.alphaTransparent?.blendParams,
            },
        });
        this.inputValues = input;
        this.kind = E_MaterialType.PBR;
        this.DoubleSided = input.description.doubleSided || input.doubleSided || false;
        this.shtOfMaterialType = {
            opacityForward: E_shaderRegisterAlianName['material.gltfPbr.forward'],
            opacityDefer: E_shaderRegisterAlianName['material.gltfPbr.defer'],
            opacityMSAA: E_shaderRegisterAlianName['material.gltfPbr.Msaa'],
            opacityMSAAInfo: E_shaderRegisterAlianName['material.gltfPbr.MsaaInfo'],
            TT: E_shaderRegisterAlianName['material.gltfPbr.blend'],
        };
    }

    _writeUniformCommon(): void {}

    createUniformPointer(): void {
        if (this.uniformPointer !== undefined) return;
        const pointerParams: I_pointerCreateParams = {
            name: `uniform gltfPbr material: ${this.UUID}`,
            byteSize: this.getPointerByteSize(this.uniformGPUBufferSize),
            type: E_BOLBufferType.uniform,
            viewType: 'f32',
        };
        this.uniformPointer = this.scene.pointers.createPointer(pointerParams);
        const offset = this.uniformPointer.offset;
        const cpuBuffer = this.uniformPointer.cpuBuffer;
        this.uniformArrayBufferViews = {
            baseColorFactor: new Float32Array(cpuBuffer, offset + 0, 4),
            emissiveFactor: new Float32Array(cpuBuffer, offset + 16, 4),
            mrAlpha: new Float32Array(cpuBuffer, offset + 32, 4),
            featureMaskLow: new Uint32Array(cpuBuffer, offset + 48, 1),
            featureMaskHigh: new Uint32Array(cpuBuffer, offset + 52, 1),
            alphaMode: new Uint32Array(cpuBuffer, offset + 56, 1),
            shadingModel: new Uint32Array(cpuBuffer, offset + 60, 1),
            doubleSided: new Uint32Array(cpuBuffer, offset + 64, 1),
            specularIor: new Float32Array(cpuBuffer, offset + 80, 4),
            specularColor: new Float32Array(cpuBuffer, offset + 96, 4),
            clearcoat: new Float32Array(cpuBuffer, offset + 112, 4),
            sheen: new Float32Array(cpuBuffer, offset + 128, 4),
            iridescence: new Float32Array(cpuBuffer, offset + 144, 4),
            anisotropy: new Float32Array(cpuBuffer, offset + 160, 4),
            transmission: new Float32Array(cpuBuffer, offset + 176, 4),
            volume: new Float32Array(cpuBuffer, offset + 192, 4),
            volumeColor: new Float32Array(cpuBuffer, offset + 208, 4),
        };
    }

    async readyForGPU(): Promise<void> {
        this.createUniformPointer();
        this.writeUniformCommon();
        this.writeUniformBuffer();
        this._state = E_lifeState.finished;
    }

    /** 规范化描述 → group(2) uniform，全程不回读 glTF JSON。 */
    writeUniformBuffer(): void {
        const description = this.inputValues.description;
        const pbr = description.pbrMetallicRoughness;
        const ext = description.extensions;
        const strengthBlock = ext['KHR_materials_emissive_strength'] as
            { emissiveStrength?: number } | undefined;
        const specularBlock = ext['KHR_materials_specular'] as
            { specularFactor?: number; specularColorFactor?: number[] } | undefined;
        const iorBlock = ext['KHR_materials_ior'] as
            { ior?: number; compatibilityMode?: boolean } | undefined;
        const clearcoatBlock = ext['KHR_materials_clearcoat'] as
            { clearcoatFactor?: number; clearcoatRoughnessFactor?: number } | undefined;
        const sheenBlock = ext['KHR_materials_sheen'] as
            { sheenColorFactor?: number[]; sheenRoughnessFactor?: number } | undefined;
        const iridescenceBlock = ext['KHR_materials_iridescence'] as
            | {
                  iridescenceFactor?: number;
                  iridescenceIor?: number;
                  iridescenceThicknessMinimum?: number;
                  iridescenceThicknessMaximum?: number;
              }
            | undefined;
        const anisotropyBlock = ext['KHR_materials_anisotropy'] as
            { anisotropyStrength?: number; anisotropyRotation?: number } | undefined;
        const transmissionBlock = ext['KHR_materials_transmission'] as
            { transmissionFactor?: number } | undefined;
        const volumeBlock = ext['KHR_materials_volume'] as
            | {
                  thicknessFactor?: number;
                  attenuationDistance?: number | null;
                  attenuationColor?: number[];
              }
            | undefined;
        const views = this.uniformArrayBufferViews;

        views.baseColorFactor.set(pbr.baseColorFactor);
        views.emissiveFactor[0] = description.emissiveFactor[0];
        views.emissiveFactor[1] = description.emissiveFactor[1];
        views.emissiveFactor[2] = description.emissiveFactor[2];
        views.emissiveFactor[3] = strengthBlock?.emissiveStrength ?? 1;
        views.mrAlpha[0] = pbr.metallicFactor;
        views.mrAlpha[1] = pbr.roughnessFactor;
        views.mrAlpha[2] = description.occlusionTexture?.strength ?? 1;
        views.mrAlpha[3] = description.alphaCutoff;
        const mask = BigInt(description.featureMask);
        views.featureMaskLow[0] = Number(mask & 0xffffffffn) >>> 0;
        views.featureMaskHigh[0] = Number((mask >> 32n) & 0xffffffffn) >>> 0;
        views.alphaMode[0] = V_ALPHA_MODE_CODE[description.alphaMode];
        views.shadingModel[0] = description.shadingModel === 'unlit' ? 1 : 0;
        views.doubleSided[0] = description.doubleSided ? 1 : 0;

        // S2-D1：specular + ior（ior=0 → compatibilityMode=1）。
        views.specularIor[0] = specularBlock?.specularFactor ?? 1;
        views.specularIor[1] = iorBlock?.ior ?? 1.5;
        views.specularIor[2] = iorBlock?.compatibilityMode ? 1 : 0;
        views.specularIor[3] = 0;
        const specularColor = specularBlock?.specularColorFactor ?? [1, 1, 1];
        views.specularColor.set([specularColor[0], specularColor[1], specularColor[2], 0]);

        // S2-D2：clearcoat / sheen / iridescence / anisotropy。
        views.clearcoat[0] = clearcoatBlock?.clearcoatFactor ?? 0;
        views.clearcoat[1] = clearcoatBlock?.clearcoatRoughnessFactor ?? 0;
        views.clearcoat[2] = 1; // normalScale，本阶段无 normal texture 采样。
        views.clearcoat[3] = 0;
        const sheenColor = sheenBlock?.sheenColorFactor ?? [0, 0, 0];
        views.sheen.set([
            sheenColor[0],
            sheenColor[1],
            sheenColor[2],
            sheenBlock?.sheenRoughnessFactor ?? 0,
        ]);
        views.iridescence[0] = iridescenceBlock?.iridescenceFactor ?? 0;
        views.iridescence[1] = iridescenceBlock?.iridescenceIor ?? 1.3;
        views.iridescence[2] = iridescenceBlock?.iridescenceThicknessMinimum ?? 100;
        views.iridescence[3] = iridescenceBlock?.iridescenceThicknessMaximum ?? 400;
        views.anisotropy[0] = anisotropyBlock?.anisotropyStrength ?? 0;
        views.anisotropy[1] = anisotropyBlock?.anisotropyRotation ?? 0;
        views.anisotropy[2] = 0;
        views.anisotropy[3] = 0;

        // S2-D3：transmission + volume。
        views.transmission[0] = transmissionBlock?.transmissionFactor ?? 0;
        views.transmission[1] = 0;
        views.transmission[2] = 0;
        views.transmission[3] = 0;
        views.volume[0] = volumeBlock?.thicknessFactor ?? 0;
        views.volume[1] = volumeBlock?.attenuationDistance ?? 0;
        views.volume[2] = 0;
        views.volume[3] = 0;
        const attenuationColor = volumeBlock?.attenuationColor ?? [1, 1, 1];
        views.volumeColor.set([attenuationColor[0], attenuationColor[1], attenuationColor[2], 0]);

        this.scene.pointers.updatePointerWriteTime(this.uniformPointer);
    }

    /** RFC-04 D5：仅新材质使用直 alpha over，legacy BaseMaterial 保持预乘口径。 */
    override getBlend(): GPUBlendState[] {
        if (this._transparentMode.alphaOfTransparent) return [V_GLTF_STRAIGHT_ALPHA_BLEND];
        return [];
    }

    getEntriesOfBindGroupLayout(
        _materialType: E_materialTypeForBindGroup,
    ): GPUBindGroupLayoutEntry[] {
        return [
            {
                binding: 0,
                visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
                buffer: { type: 'uniform' },
            },
            {
                binding: 1,
                visibility: GPUShaderStage.FRAGMENT,
                buffer: { type: 'uniform' },
            },
        ];
    }

    getEntriesOfBindGroup(
        _materialType: E_materialTypeForBindGroup,
        _uuid?: string,
    ): T_uniformEntries[] {
        return [
            { binding: 0, resource: this.uniformPointerCommon.gpuBufferView },
            { binding: 1, resource: this.uniformPointer.gpuBufferView },
        ];
    }

    getGroupAndBindingString(_materialType: E_materialTypeForBindGroup): string {
        return `
 @group(${this.bindGroupNumber}) @binding(0) var<uniform> u_common_base : st_material_base_info;
 @group(${this.bindGroupNumber}) @binding(1) var<uniform> u_gltfPbr_uniform : st_gltfPbr_Uniform;
`;
    }

    setTO(): void {}
    setAlphaOfTT(): void {}
    updateSelf(_clock: Clock): void {}
    _destroy(): void {}
}
