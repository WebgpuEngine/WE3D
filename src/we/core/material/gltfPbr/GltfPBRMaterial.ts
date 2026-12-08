/**
 * GltfPBRMaterial（S2-B3）：glTF PBR v2 新材质族骨架。
 *
 * 只消费 GltfMaterialParser 产出的规范化描述，不回读 glTF JSON、不解码图片、不创建 GPU 纹理；
 * group(2) 沿用引擎动态注入约定：binding0 = common uniform，binding1 = gltfPbr uniform。
 * S2-C1（纹理链）：binding2..11 固定 5 组 texture/sampler（baseColor / metallicRoughness /
 * normal / occlusion / emissive），缺席槽用默认纹理+采样器占位，按 feature 位门控消费。
 * S2-D1/D2/D3：uniform 224 B 承载批 B 8 项 lobe 参数（ior 折入 specular 块）；纹理链再扩到 384 B。
 * P-02：clearcoat 三纹理 UV 再扩 96 B（512 → 608 B），binding22..27。
 */
import { E_MaterialType, E_materialTypeForBindGroup, IV_BaseMaterial } from '../base';
import { BaseMaterial } from '../baseMaterial';
import { E_BOLBufferType } from '../../bufferBlock/base';
import type { I_pointerCreateParams } from '../../bufferBlock/pointer';
import type { T_uniformEntries } from '../../command/base';
import { E_lifeState } from '../../base/coreDefine';
import { E_shaderRegisterAlianName } from '../../SHR/include';
import { Clock } from '../../scene/clock';
import { Texture } from '../../texture/texture';
import { BaseTexture } from '../../texture/baseTexture';
import type {
    I_GltfTextureRef,
    I_GltfTextureTransform,
    I_NormalizedMaterialDescription,
} from '../../../model/gltf/gltfMaterialTypes';

/** 新材质输入值：规范化描述 + 通用材质参数 + 已加载的 GPU 纹理（按槽位）。 */
export interface IV_GltfPBRMaterial extends IV_BaseMaterial {
    description: I_NormalizedMaterialDescription;
    textures?: Partial<Record<T_GltfPbrTextureSlot, Texture>>;
}

/** 纹理槽：前 5 个核心槽 binding2..11；anisotropy 14/15，specular 16..19，transmission 20/21，clearcoat 22..27，sheen 28..31，iridescence 32..35。 */
export type T_GltfPbrTextureSlot =
    | 'baseColor'
    | 'metallicRoughness'
    | 'normal'
    | 'occlusion'
    | 'emissive'
    | 'anisotropy'
    | 'specular'
    | 'specularColor'
    | 'transmission'
    | 'clearcoat'
    | 'clearcoatRoughness'
    | 'clearcoatNormal'
    | 'sheenColor'
    | 'sheenRoughness'
    | 'iridescence'
    | 'iridescenceThickness';

/** e2e 透射背景由场景注入；未注入时保持既有数值路径。 */
interface I_SceneWithTransmissionBackground {
    transmissionBackground?: BaseTexture;
    gltfPbrIblIntensity?: number;
}

const V_GLTF_PBR_TEXTURE_SLOTS: readonly T_GltfPbrTextureSlot[] = [
    'baseColor',
    'metallicRoughness',
    'normal',
    'occlusion',
    'emissive',
];
const V_GLTF_PBR_EXTRA_TEXTURE_SLOTS: readonly T_GltfPbrTextureSlot[] = [
    'anisotropy',
    'specular',
    'specularColor',
    'transmission',
    'clearcoat',
    'clearcoatRoughness',
    'clearcoatNormal',
    'sheenColor',
    'sheenRoughness',
    'iridescence',
    'iridescenceThickness',
];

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
    anisotropy: Float32Array; // [strength, rotation, anisotropyTexture 启用, 0(保留)]
    transmission: Float32Array; // [transmissionFactor, 透射背景可用, IBL 强度, 0(保留)]
    volume: Float32Array; // [thickness, attenuationDistance, 0, 0]
    volumeColor: Float32Array; // [r, g, b, 0]
    // S2-C1：每纹理 2×vec4f = [offset.xy, scale.xy] + [cos, sin, texCoord, scale/strength]
    uvBaseColor: Float32Array;
    uvBaseColorExtra: Float32Array;
    uvMetallicRoughness: Float32Array;
    uvMetallicRoughnessExtra: Float32Array;
    uvNormal: Float32Array;
    uvNormalExtra: Float32Array;
    uvOcclusion: Float32Array;
    uvOcclusionExtra: Float32Array;
    uvEmissive: Float32Array;
    uvEmissiveExtra: Float32Array;
    uvAnisotropy: Float32Array;
    uvAnisotropyExtra: Float32Array;
    uvSpecular: Float32Array;
    uvSpecularExtra: Float32Array;
    uvSpecularColor: Float32Array;
    uvSpecularColorExtra: Float32Array;
    uvTransmission: Float32Array;
    uvTransmissionExtra: Float32Array;
    uvClearcoat: Float32Array;
    uvClearcoatExtra: Float32Array;
    uvClearcoatRoughness: Float32Array;
    uvClearcoatRoughnessExtra: Float32Array;
    uvClearcoatNormal: Float32Array;
    uvClearcoatNormalExtra: Float32Array;
    // P-03：sheen 两纹理的 T·R·S（uv*.w 存纹理 flag）。
    uvSheenColor: Float32Array;
    uvSheenColorExtra: Float32Array;
    uvSheenRoughness: Float32Array;
    uvSheenRoughnessExtra: Float32Array;
    /** P-03 Q2：sheen 纹理 flag（bit0=sheenColorTexture、bit1=sheenRoughnessTexture）。 */
    sheenFlags: Uint32Array;
    // P-04：iridescence 两纹理的 T·R·S（uv*.w 保留）与存在 flag。
    uvIridescence: Float32Array;
    uvIridescenceExtra: Float32Array;
    uvIridescenceThickness: Float32Array;
    uvIridescenceThicknessExtra: Float32Array;
    /** P-04：bit0=iridescenceTexture、bit1=iridescenceThicknessTexture。 */
    iridescenceFlags: Uint32Array;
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

/** glTF 2.0 KHR_texture_transform 矩阵 T·R·S：u'=sx·cos·u−sy·sin·v+tx，v'=sx·sin·u+sy·cos·v+ty。 */
function writeUvTransformViews(
    transformView: Float32Array,
    extraView: Float32Array,
    ref: I_GltfTextureRef | null,
    semanticValue: number,
): void {
    const transform: I_GltfTextureTransform | null = ref?.transform ?? null;
    transformView[0] = transform?.offset[0] ?? 0;
    transformView[1] = transform?.offset[1] ?? 0;
    transformView[2] = transform?.scale[0] ?? 1;
    transformView[3] = transform?.scale[1] ?? 1;
    const rotation = transform?.rotation ?? 0;
    extraView[0] = Math.cos(rotation);
    extraView[1] = Math.sin(rotation);
    extraView[2] = transform?.texCoordOverride ?? ref?.texCoord ?? 0;
    // w 保留该槽语义参数：normal.scale / occlusion.strength，其余为 1。
    extraView[3] = semanticValue;
}

/** glTF PBR v2 材质（materialKind=1，feature 差异走 mask，不新增 kind）。 */
export class GltfPBRMaterial extends BaseMaterial {
    declare inputValues: IV_GltfPBRMaterial;

    /** 与 st_gltfPbr_Uniform 一一对应：core 80 B + 批 B 144 B + 纹理链 160 B + anisotropy UV 32 B + specular UV 64 B + transmission UV 32 B + clearcoat UV 96 B + sheen UV 64 B + sheenFlags 16 B + iridescence UV 64 B + iridescenceFlags 16 B = 768 B。 */
    uniformGPUBufferSize = 768;
    uniformArrayBufferViews!: T_GltfPbrUniformViews;

    /** P-07：transmission 材质需在 transparent 之外追加一个 forward DC 画不透明部分（logo）。 */
    needDualPassOfTransmission = false;
    /** @internal Whether the transparent draw needs the camera's opaque color. */
    readonly requiresTransmissionBackdrop: boolean;

    /**
     * P-03 按需绑定：只为本材质实际加载了 GPU 纹理的扩展槽声明 / 绑定 texture+sampler。
     * WebGPU 默认 maxSampledTexturesPerShaderStage=16，全量 9 扩展槽 + 5 核心 + 透射背景 + IBL=19 会超限。
     * 缺席槽的 uniform flag 恒 0，采样分支在 WGSL 里由 #ifTexture 预处理裁剪，数值路径不变。
     */
    private _activeExtraTextureSlots: T_GltfPbrTextureSlot[] = [];

    /** 5 个纹理槽：缺席槽用默认纹理 + 默认采样器占位，保证 binding 布局稳定。 */
    private _textureSlots: Record<T_GltfPbrTextureSlot, Texture | undefined> = {
        baseColor: undefined,
        metallicRoughness: undefined,
        normal: undefined,
        occlusion: undefined,
        emissive: undefined,
        anisotropy: undefined,
        specular: undefined,
        specularColor: undefined,
        transmission: undefined,
        clearcoat: undefined,
        clearcoatRoughness: undefined,
        clearcoatNormal: undefined,
        sheenColor: undefined,
        sheenRoughness: undefined,
        iridescence: undefined,
        iridescenceThickness: undefined,
    };

    constructor(input: IV_GltfPBRMaterial) {
        // RFC-04 D5：alphaMode 驱动 pipeline 选择；P-07：transmission>0 走透明队列。
        // 透射材质必须在 transparent pass（不透明之后）绘制，blend 才能透出已渲染背景；
        // MASK 的 alphaTest 仍不透明，仅 BLEND / transmission 进透明通道（与 §2.1 拆分方案一致）。
        const transmissionBlock = input.description.extensions['KHR_materials_transmission'] as
            { transmissionFactor?: number } | undefined;
        const hasTransmission = (transmissionBlock?.transmissionFactor ?? 0) > 0;
        const transparentMode =
            hasTransmission || input.description.alphaMode === 'BLEND'
                ? 'blend'
                : input.description.alphaMode === 'MASK'
                  ? 'alphaTest'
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
        this.requiresTransmissionBackdrop = hasTransmission;
        this.needDualPassOfTransmission = hasTransmission;
        this.DoubleSided = input.description.doubleSided || input.doubleSided || false;
        this.shtOfMaterialType = {
            opacityForward: E_shaderRegisterAlianName['material.gltfPbr.forward'],
            opacityDefer: E_shaderRegisterAlianName['material.gltfPbr.defer'],
            opacityMSAA: E_shaderRegisterAlianName['material.gltfPbr.Msaa'],
            opacityMSAAInfo: E_shaderRegisterAlianName['material.gltfPbr.MsaaInfo'],
            TT: E_shaderRegisterAlianName['material.gltfPbr.blend'],
        };
        for (const slot of [...V_GLTF_PBR_TEXTURE_SLOTS, ...V_GLTF_PBR_EXTRA_TEXTURE_SLOTS]) {
            this._textureSlots[slot] = input.textures?.[slot];
        }
        // 只为真实加载的扩展纹理建立绑定；feature 启用但纹理缺席时 uniform flag 恒 0，
        // WGSL 采样分支被 #ifTexture 裁掉，无需占用 sampled texture 槽。
        this._activeExtraTextureSlots = V_GLTF_PBR_EXTRA_TEXTURE_SLOTS.filter(
            (slot) => input.textures?.[slot] !== undefined,
        );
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
            uvBaseColor: new Float32Array(cpuBuffer, offset + 224, 4),
            uvBaseColorExtra: new Float32Array(cpuBuffer, offset + 240, 4),
            uvMetallicRoughness: new Float32Array(cpuBuffer, offset + 256, 4),
            uvMetallicRoughnessExtra: new Float32Array(cpuBuffer, offset + 272, 4),
            uvNormal: new Float32Array(cpuBuffer, offset + 288, 4),
            uvNormalExtra: new Float32Array(cpuBuffer, offset + 304, 4),
            uvOcclusion: new Float32Array(cpuBuffer, offset + 320, 4),
            uvOcclusionExtra: new Float32Array(cpuBuffer, offset + 336, 4),
            uvEmissive: new Float32Array(cpuBuffer, offset + 352, 4),
            uvEmissiveExtra: new Float32Array(cpuBuffer, offset + 368, 4),
            uvAnisotropy: new Float32Array(cpuBuffer, offset + 384, 4),
            uvAnisotropyExtra: new Float32Array(cpuBuffer, offset + 400, 4),
            uvSpecular: new Float32Array(cpuBuffer, offset + 416, 4),
            uvSpecularExtra: new Float32Array(cpuBuffer, offset + 432, 4),
            uvSpecularColor: new Float32Array(cpuBuffer, offset + 448, 4),
            uvSpecularColorExtra: new Float32Array(cpuBuffer, offset + 464, 4),
            uvTransmission: new Float32Array(cpuBuffer, offset + 480, 4),
            uvTransmissionExtra: new Float32Array(cpuBuffer, offset + 496, 4),
            uvClearcoat: new Float32Array(cpuBuffer, offset + 512, 4),
            uvClearcoatExtra: new Float32Array(cpuBuffer, offset + 528, 4),
            uvClearcoatRoughness: new Float32Array(cpuBuffer, offset + 544, 4),
            uvClearcoatRoughnessExtra: new Float32Array(cpuBuffer, offset + 560, 4),
            uvClearcoatNormal: new Float32Array(cpuBuffer, offset + 576, 4),
            uvClearcoatNormalExtra: new Float32Array(cpuBuffer, offset + 592, 4),
            uvSheenColor: new Float32Array(cpuBuffer, offset + 608, 4),
            uvSheenColorExtra: new Float32Array(cpuBuffer, offset + 624, 4),
            uvSheenRoughness: new Float32Array(cpuBuffer, offset + 640, 4),
            uvSheenRoughnessExtra: new Float32Array(cpuBuffer, offset + 656, 4),
            sheenFlags: new Uint32Array(cpuBuffer, offset + 672, 1),
            uvIridescence: new Float32Array(cpuBuffer, offset + 688, 4),
            uvIridescenceExtra: new Float32Array(cpuBuffer, offset + 704, 4),
            uvIridescenceThickness: new Float32Array(cpuBuffer, offset + 720, 4),
            uvIridescenceThicknessExtra: new Float32Array(cpuBuffer, offset + 736, 4),
            iridescenceFlags: new Uint32Array(cpuBuffer, offset + 752, 1),
        };
    }

    async readyForGPU(): Promise<void> {
        this.createUniformPointer();
        this.writeUniformCommon();
        // S2-C1：直接构造的纹理需显式 init + readyForGPU 才有 GPUTexture；
        // glTF 加载路径的纹理已由 getRes 初始化（getReady()===finished）。
        for (const slot of [...V_GLTF_PBR_TEXTURE_SLOTS, ...V_GLTF_PBR_EXTRA_TEXTURE_SLOTS]) {
            const texture = this._textureSlots[slot];
            if (texture && texture.getReady() !== E_lifeState.finished) {
                await texture.init(this.scene);
                await texture.readyForGPU();
            }
        }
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
            | {
                  specularFactor?: number;
                  specularColorFactor?: number[];
                  specularTexture?: I_GltfTextureRef | null;
                  specularColorTexture?: I_GltfTextureRef | null;
              }
            | undefined;
        const iorBlock = ext['KHR_materials_ior'] as
            { ior?: number; compatibilityMode?: boolean } | undefined;
        const clearcoatBlock = ext['KHR_materials_clearcoat'] as
            | {
                  clearcoatFactor?: number;
                  clearcoatRoughnessFactor?: number;
                  clearcoatTexture?: I_GltfTextureRef | null;
                  clearcoatRoughnessTexture?: I_GltfTextureRef | null;
                  clearcoatNormalTexture?: I_GltfTextureRef | null;
              }
            | undefined;
        const sheenBlock = ext['KHR_materials_sheen'] as
            | {
                  sheenColorFactor?: number[];
                  sheenRoughnessFactor?: number;
                  sheenColorTexture?: I_GltfTextureRef | null;
                  sheenRoughnessTexture?: I_GltfTextureRef | null;
              }
            | undefined;
        const iridescenceBlock = ext['KHR_materials_iridescence'] as
            | {
                  iridescenceFactor?: number;
                  iridescenceIor?: number;
                  iridescenceThicknessMinimum?: number;
                  iridescenceThicknessMaximum?: number;
                  iridescenceTexture?: I_GltfTextureRef | null;
                  iridescenceThicknessTexture?: I_GltfTextureRef | null;
              }
            | undefined;
        const anisotropyBlock = ext['KHR_materials_anisotropy'] as
            | {
                  anisotropyStrength?: number;
                  anisotropyRotation?: number;
                  anisotropyTexture?: I_GltfTextureRef | null;
              }
            | undefined;
        const transmissionBlock = ext['KHR_materials_transmission'] as
            | { transmissionFactor?: number; transmissionTexture?: I_GltfTextureRef | null }
            | undefined;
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

        // S2-D1 + P-01：specular + ior（ior=0 → compatibilityMode=1）；w 为纹理存在 flag（bit0/bit1）。
        views.specularIor[0] = specularBlock?.specularFactor ?? 1;
        views.specularIor[1] = iorBlock?.ior ?? 1.5;
        views.specularIor[2] = iorBlock?.compatibilityMode ? 1 : 0;
        views.specularIor[3] =
            (specularBlock?.specularTexture ? 1 : 0) |
            (specularBlock?.specularColorTexture ? 2 : 0);
        const specularColor = specularBlock?.specularColorFactor ?? [1, 1, 1];
        views.specularColor.set([specularColor[0], specularColor[1], specularColor[2], 0]);

        // S2-D2：clearcoat / sheen / iridescence / anisotropy。
        views.clearcoat[0] = clearcoatBlock?.clearcoatFactor ?? 0;
        views.clearcoat[1] = clearcoatBlock?.clearcoatRoughnessFactor ?? 0;
        views.clearcoat[2] = clearcoatBlock?.clearcoatNormalTexture?.scale ?? 1;
        views.clearcoat[3] =
            (clearcoatBlock?.clearcoatTexture ? 1 : 0) |
            (clearcoatBlock?.clearcoatRoughnessTexture ? 2 : 0) |
            (clearcoatBlock?.clearcoatNormalTexture ? 4 : 0);
        const sheenColor = sheenBlock?.sheenColorFactor ?? [0, 0, 0];
        views.sheen.set([
            sheenColor[0],
            sheenColor[1],
            sheenColor[2],
            sheenBlock?.sheenRoughnessFactor ?? 0,
        ]);
        // P-03 Q2：flag 独立于 sheen vec4，不占用 roughness 精度。
        views.sheenFlags[0] =
            (sheenBlock?.sheenColorTexture ? 1 : 0) | (sheenBlock?.sheenRoughnessTexture ? 2 : 0);
        views.iridescence[0] = iridescenceBlock?.iridescenceFactor ?? 0;
        views.iridescence[1] = iridescenceBlock?.iridescenceIor ?? 1.3;
        views.iridescence[2] = iridescenceBlock?.iridescenceThicknessMinimum ?? 100;
        views.iridescence[3] = iridescenceBlock?.iridescenceThicknessMaximum ?? 400;
        // P-04：纹理 flag 独立于 iridescence vec4（四通道已被标量占满）。
        views.iridescenceFlags[0] =
            (iridescenceBlock?.iridescenceTexture ? 1 : 0) |
            (iridescenceBlock?.iridescenceThicknessTexture ? 2 : 0);
        views.anisotropy[0] = anisotropyBlock?.anisotropyStrength ?? 0;
        views.anisotropy[1] = anisotropyBlock?.anisotropyRotation ?? 0;
        views.anisotropy[2] = anisotropyBlock?.anisotropyTexture ? 1 : 0;
        views.anisotropy[3] = 0; // 保留位：法线 UV 由各 textureInfo 的 KHR_texture_transform 决定，无全局模式开关。

        // S2-D3：transmission + volume。
        views.transmission[0] = transmissionBlock?.transmissionFactor ?? 0;
        views.transmission[1] = (this.scene as I_SceneWithTransmissionBackground)
            .transmissionBackground
            ? 1
            : 0;
        // IBL 强度：场景可配置，默认 1×（对齐官方 u_EnvIntensity 口径）。
        // 该值暂借 transmission.z 通道透传；后续按 IV_IBL.intensity 正规化为场景级参数。
        views.transmission[2] =
            (this.scene as I_SceneWithTransmissionBackground).gltfPbrIblIntensity ?? 1;
        views.transmission[3] = transmissionBlock?.transmissionTexture ? 1 : 0;
        views.volume[0] = volumeBlock?.thicknessFactor ?? 0;
        views.volume[1] = volumeBlock?.attenuationDistance ?? 0;
        views.volume[2] = 0;
        views.volume[3] = 0;
        const attenuationColor = volumeBlock?.attenuationColor ?? [1, 1, 1];
        views.volumeColor.set([attenuationColor[0], attenuationColor[1], attenuationColor[2], 0]);

        // S2-C1：5 纹理槽的 UV 变换 + texCoord + 语义参数（normal.scale / occlusion.strength）。
        // 纹理启用由 featureMask 的 core.baseColorTexture..emissiveTexture 位决定。
        writeUvTransformViews(views.uvBaseColor, views.uvBaseColorExtra, pbr.baseColorTexture, 1);
        writeUvTransformViews(
            views.uvMetallicRoughness,
            views.uvMetallicRoughnessExtra,
            pbr.metallicRoughnessTexture,
            1,
        );
        writeUvTransformViews(
            views.uvNormal,
            views.uvNormalExtra,
            description.normalTexture,
            description.normalTexture?.scale ?? 1,
        );
        writeUvTransformViews(
            views.uvOcclusion,
            views.uvOcclusionExtra,
            description.occlusionTexture,
            description.occlusionTexture?.strength ?? 1,
        );
        writeUvTransformViews(
            views.uvEmissive,
            views.uvEmissiveExtra,
            description.emissiveTexture,
            1,
        );
        writeUvTransformViews(
            views.uvAnisotropy,
            views.uvAnisotropyExtra,
            anisotropyBlock?.anisotropyTexture ?? null,
            1,
        );
        writeUvTransformViews(
            views.uvSpecular,
            views.uvSpecularExtra,
            specularBlock?.specularTexture ?? null,
            1,
        );
        writeUvTransformViews(
            views.uvSpecularColor,
            views.uvSpecularColorExtra,
            specularBlock?.specularColorTexture ?? null,
            1,
        );
        // P-07：transmissionTexture 的 R 通道做逐像素透射强度；extra.w 存硬切阈值 0.5（第一期）。
        writeUvTransformViews(
            views.uvTransmission,
            views.uvTransmissionExtra,
            transmissionBlock?.transmissionTexture ?? null,
            0.5,
        );
        // P-02：clearcoat 三纹理各自独立的 T·R·S；normal 槽的 scale 写入 clearcoat.z。
        writeUvTransformViews(
            views.uvClearcoat,
            views.uvClearcoatExtra,
            clearcoatBlock?.clearcoatTexture ?? null,
            1,
        );
        writeUvTransformViews(
            views.uvClearcoatRoughness,
            views.uvClearcoatRoughnessExtra,
            clearcoatBlock?.clearcoatRoughnessTexture ?? null,
            1,
        );
        writeUvTransformViews(
            views.uvClearcoatNormal,
            views.uvClearcoatNormalExtra,
            clearcoatBlock?.clearcoatNormalTexture ?? null,
            1,
        );
        // P-03：sheen 两纹理各自独立的 T·R·S（roughness 取 A 通道、线性）。
        writeUvTransformViews(
            views.uvSheenColor,
            views.uvSheenColorExtra,
            sheenBlock?.sheenColorTexture ?? null,
            1,
        );
        writeUvTransformViews(
            views.uvSheenRoughness,
            views.uvSheenRoughnessExtra,
            sheenBlock?.sheenRoughnessTexture ?? null,
            1,
        );
        // P-04：iridescence 两纹理各自独立的 T·R·S（factor 取 R / thickness 取 G，均线性）。
        writeUvTransformViews(
            views.uvIridescence,
            views.uvIridescenceExtra,
            iridescenceBlock?.iridescenceTexture ?? null,
            1,
        );
        writeUvTransformViews(
            views.uvIridescenceThickness,
            views.uvIridescenceThicknessExtra,
            iridescenceBlock?.iridescenceThicknessTexture ?? null,
            1,
        );

        this.scene.pointers.updatePointerWriteTime(this.uniformPointer);
    }

    /** RFC-04 D5：仅新材质使用直 alpha over，legacy BaseMaterial 保持预乘口径。 */
    override getBlend(): GPUBlendState[] {
        if (this._transparentMode.alphaOfTransparent) return [V_GLTF_STRAIGHT_ALPHA_BLEND];
        return [];
    }

    /** 取槽位对应 GPU Texture，缺席返回默认 2D 纹理。 */
    private _textureOf(slot: T_GltfPbrTextureSlot): Texture {
        return this._textureSlots[slot] ?? this.defaultTexture2D;
    }

    /** 取槽位对应 sampler，缺席返回默认采样器与 bindingType。 */
    private _samplerOf(slot: T_GltfPbrTextureSlot): {
        sampler: GPUSampler;
        type: GPUSamplerBindingType;
    } {
        const texture = this._textureSlots[slot];
        if (texture?.sampler) {
            return {
                sampler: texture.sampler,
                type: texture.samplerLayout.type ?? this.defaultSamplerBindingType,
            };
        }
        return { sampler: this.defaultSampler, type: this.defaultSamplerBindingType };
    }

    /**
     * P-03 按需绑定：扩展纹理 binding 从 14 起按 active 槽顺序连续分配。
     * 核心 binding2..11 + 透射背景 12/13 固定不变；缺席扩展槽不占 binding 号。
     * shader 声明（getGroupAndBindingString）与 layout/bindGroup 共用此映射，保证一致。
     */
    private _activeExtraBindings(): Map<T_GltfPbrTextureSlot, number> {
        const map = new Map<T_GltfPbrTextureSlot, number>();
        let binding = 14;
        for (const slot of this._activeExtraTextureSlots ?? []) {
            map.set(slot, binding);
            binding += 2; // 每槽占 texture + sampler 两个 binding
        }
        return map;
    }

    /**
     * P-03：裁剪 shader code 中未激活扩展纹理的采样块（//#ifTexture <slot> ... //#endif）。
     * 注释标记本身保留在 WGSL 中无副作用，块内引用未声明变量，必须删除。
     */
    private _filterInactiveTextureBlocks(code: string): string {
        const active = new Set(this._activeExtraTextureSlots ?? []);
        const lines = code.split('\n');
        const out: string[] = [];
        let skip = false;
        for (const line of lines) {
            const trimmed = line.trimStart();
            if (trimmed.startsWith('//#ifTexture ')) {
                const slot = trimmed.slice('//#ifTexture '.length).trim() as T_GltfPbrTextureSlot;
                skip = !active.has(slot);
                continue;
            }
            if (trimmed.startsWith('//#endif')) {
                skip = false;
                continue;
            }
            if (!skip) out.push(line);
        }
        return out.join('\n');
    }

    override composeShaderBundle(
        aliasName: string,
        materialType: E_materialTypeForBindGroup = E_materialTypeForBindGroup.opacityForward,
    ) {
        const bundle = super.composeShaderBundle(aliasName, materialType);
        return { ...bundle, code: this._filterInactiveTextureBlocks(bundle.code) };
    }

    getEntriesOfBindGroupLayout(
        _materialType: E_materialTypeForBindGroup,
    ): GPUBindGroupLayoutEntry[] {
        const entries: GPUBindGroupLayoutEntry[] = [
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
        let binding = 2;
        for (const slot of V_GLTF_PBR_TEXTURE_SLOTS) {
            entries.push({
                binding: binding++,
                visibility: GPUShaderStage.FRAGMENT,
                texture: this._textureOf(slot).defaultTextureLayout(),
            });
            entries.push({
                binding: binding++,
                visibility: GPUShaderStage.FRAGMENT,
                sampler: { type: this._samplerOf(slot).type },
            });
        }
        entries.push({
            binding: binding++,
            visibility: GPUShaderStage.FRAGMENT,
            texture: this._textureOf('baseColor').defaultTextureLayout(),
        });
        entries.push({
            binding: binding++,
            visibility: GPUShaderStage.FRAGMENT,
            sampler: { type: this._samplerOf('baseColor').type },
        });
        const activeBindings = this._activeExtraBindings();
        for (const slot of this._activeExtraTextureSlots ?? []) {
            const b = activeBindings.get(slot)!;
            entries.push({
                binding: b,
                visibility: GPUShaderStage.FRAGMENT,
                texture: this._textureOf(slot).defaultTextureLayout(),
            });
            entries.push({
                binding: b + 1,
                visibility: GPUShaderStage.FRAGMENT,
                sampler: { type: this._samplerOf(slot).type },
            });
        }
        return entries;
    }

    getEntriesOfBindGroup(
        _materialType: E_materialTypeForBindGroup,
        _uuid?: string,
    ): T_uniformEntries[] {
        const entries: T_uniformEntries[] = [
            { binding: 0, resource: this.uniformPointerCommon.gpuBufferView },
            { binding: 1, resource: this.uniformPointer.gpuBufferView },
        ];
        let binding = 2;
        for (const slot of V_GLTF_PBR_TEXTURE_SLOTS) {
            entries.push({
                binding: binding++,
                resource: this._textureOf(slot).texture.createView(),
            });
            entries.push({ binding: binding++, resource: this._samplerOf(slot).sampler });
        }
        const fallback = this._textureOf('baseColor');
        const background: BaseTexture =
            (this.scene as I_SceneWithTransmissionBackground).transmissionBackground ?? fallback;
        const bgTexture = background.texture ?? fallback.texture;
        entries.push({ binding: binding++, resource: bgTexture.createView() });
        entries.push({ binding: binding++, resource: this._samplerOf('baseColor').sampler });
        const activeBindings = this._activeExtraBindings();
        for (const slot of this._activeExtraTextureSlots ?? []) {
            const b = activeBindings.get(slot)!;
            entries.push({
                binding: b,
                resource: this._textureOf(slot).texture.createView(),
            });
            entries.push({ binding: b + 1, resource: this._samplerOf(slot).sampler });
        }
        return entries;
    }

    getGroupAndBindingString(_materialType: E_materialTypeForBindGroup): string {
        let code = `
 @group(${this.bindGroupNumber}) @binding(0) var<uniform> u_common_base : st_material_base_info;
 @group(${this.bindGroupNumber}) @binding(1) var<uniform> u_gltfPbr_uniform : st_gltfPbr_Uniform;
`;
        let binding = 2;
        for (const slot of V_GLTF_PBR_TEXTURE_SLOTS) {
            code += ` @group(${this.bindGroupNumber}) @binding(${binding++}) var u_texture_${slot} : texture_2d<f32>;\n`;
            code += ` @group(${this.bindGroupNumber}) @binding(${binding++}) var u_sampler_${slot} : sampler;\n`;
        }
        // 透射背景 12/13 常驻（无背景时用 baseColor 占位，少 1 个纹理，不参与 on-demand）。
        code += ` @group(${this.bindGroupNumber}) @binding(12) var u_transmissionBackground : texture_2d<f32>;\n`;
        code += ` @group(${this.bindGroupNumber}) @binding(13) var u_samplerTransmission : sampler;\n`;
        // P-03 按需绑定：只声明 active 扩展纹理，binding 与 layout/bindGroup 共用映射。
        const activeBindings = this._activeExtraBindings();
        for (const slot of this._activeExtraTextureSlots ?? []) {
            const b = activeBindings.get(slot)!;
            code += ` @group(${this.bindGroupNumber}) @binding(${b}) var u_texture_${slot} : texture_2d<f32>;\n`;
            code += ` @group(${this.bindGroupNumber}) @binding(${b + 1}) var u_sampler_${slot} : sampler;\n`;
        }
        return code;
    }

    setTO(): void {}
    setAlphaOfTT(): void {}
    updateSelf(_clock: Clock): void {}
    _destroy(): void {}
}
