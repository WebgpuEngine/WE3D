/**
 * glTF 材质唯一语义消费点（S2-A2 / RFC-01 §2）。
 *
 * 所有 glTF 材质语义（核心 MR 字段、material.extensions、textureInfo.extensions、primitive 上下文）
 * 必须经本解析器进入 WE3D；`GltfPBRMaterial`（S2-B）只读规范化描述，不读 `GLTF.IGLTF`。
 *
 * 职责：读 core material 字段与 extensions，产出 `NormalizedMaterialDescription` + FeatureSet + diagnostics；
 * 执行扩展校验钩子。不解码图片、不创建 GPUBuffer/Texture、不创建 GltfPBRMaterial（A 组不改像素）。
 *
 * 核心规范消费路径（RFC-01 §2.4 / O1）：Default Material（§3.9.6）、COLOR_0（§3.9.2 / §3.7.2）、
 * morph NORMAL·TANGENT（§3.7.2.2）、JOINTS/WEIGHTS（§3.7.2.1）、cameras（§3.10）。
 */
import type { GLTF } from '@gltf-transform/core';
import {
    E_GltfDiagnosticCode,
    E_GltfDiagnosticSeverity,
    type I_GltfDiagnostic,
    type T_GltfExtensionStatus,
} from './extensionValidator';
import { GltfParseError } from './gltfParseError';
import {
    applyGltfFeatureExclusions,
    formatGltfMaskHex,
    gltfFeatureIdsToMask,
} from '../../core/material/gltfPbr/variantKey';
import {
    createS2ExtensionHandlers,
    createS2ExtensionStatusSet,
    countPunctualLights,
} from './gltfExtensionHandlers';
import {
    V_GltfMaterialSchemaVersion,
    type I_GltfTextureRef,
    type I_GltfTextureTransform,
    type I_NormalizedMaterialDescription,
    type IV_GltfMaterialParseInput,
    type I_GltfMaterialParseResult,
    type I_GltfExtensionHandler,
    type I_GltfSamplerState,
} from './gltfMaterialTypes';

const DEFAULT_SAMPLER: I_GltfSamplerState = {
    wrapS: 10497,
    wrapT: 10497,
    magFilter: null,
    minFilter: null,
};

function readRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

function defaultDescription(
    materialIndex: number | null,
    name: string,
): I_NormalizedMaterialDescription {
    return {
        schemaVersion: V_GltfMaterialSchemaVersion,
        source: { materialIndex, name },
        shadingModel: 'pbr',
        pbrMetallicRoughness: {
            baseColorFactor: [1, 1, 1, 1],
            baseColorTexture: null,
            metallicFactor: 1,
            metallicRoughnessTexture: null,
            roughnessFactor: 1,
        },
        normalTexture: null,
        occlusionTexture: null,
        emissiveTexture: null,
        emissiveFactor: [0, 0, 0],
        alphaMode: 'OPAQUE',
        alphaCutoff: 0.5,
        doubleSided: false,
        vertexColor: { enabled: false, alphaWhenVec3: 1 },
        extensions: {},
        featureIds: [],
        featureMask: '0x0000000000000000',
        diagnostics: [],
    };
}

/** 唯一消费点解析器：输入 ParseInput，输出 ParseResult。 */
export class GltfMaterialParser {
    private readonly registry: Map<string, I_GltfExtensionHandler>;
    private readonly support: Record<string, T_GltfExtensionStatus>;

    constructor(input?: {
        extensionRegistry?: Map<string, I_GltfExtensionHandler>;
        support?: Record<string, T_GltfExtensionStatus>;
    }) {
        this.registry = input?.extensionRegistry ?? createS2ExtensionHandlers();
        this.support = input?.support ?? createS2ExtensionStatusSet();
    }

    parse(input: IV_GltfMaterialParseInput): I_GltfMaterialParseResult {
        const diagnostics: I_GltfDiagnostic[] = [];
        const featureIds = new Set<string>();
        const report = (
            code: E_GltfDiagnosticCode,
            severity: E_GltfDiagnosticSeverity,
            message: string,
            fallback: string,
            path = 'material',
        ): void => {
            diagnostics.push({ severity, code, path, message, fallback });
        };

        const material =
            input.materialIndex === null
                ? null
                : (input.gltf.materials?.[input.materialIndex] ?? null);
        const description = defaultDescription(
            input.materialIndex,
            material?.name ??
                (input.materialIndex === null
                    ? 'default-material'
                    : `material-${input.materialIndex}`),
        );

        if (material) {
            this.parseCoreMaterial(
                material,
                input.gltf,
                description,
                featureIds,
                report,
                input.materialIndex,
            );
            this.parseExtensions(
                material,
                input.gltf,
                description,
                featureIds,
                report,
                input.materialIndex,
            );
            this.normalizeAnisotropyTexture(material, input.gltf, description, featureIds, report);
            this.normalizeSpecularTextures(material, input.gltf, description, featureIds, report);
            const transmission = description.extensions['KHR_materials_transmission'] as
                { transmissionTexture?: unknown } | undefined;
            if (transmission?.transmissionTexture != null) {
                const ref = this.parseTextureRef(
                    transmission.transmissionTexture,
                    input.gltf,
                    'r-linear',
                    'linear',
                    report,
                );
                transmission.transmissionTexture = ref;
                if (ref) this.trackTextureFeatures(ref, featureIds);
            }
            const volume = description.extensions['KHR_materials_volume'] as
                { thicknessTexture?: unknown } | undefined;
            if (volume?.thicknessTexture != null) {
                const ref = this.parseTextureRef(
                    volume.thicknessTexture,
                    input.gltf,
                    'g-linear',
                    'linear',
                    report,
                );
                volume.thicknessTexture = ref;
                if (ref?.sourceStatus === 'ok') this.trackTextureFeatures(ref, featureIds);
            }
            this.normalizeClearcoatTextures(material, input.gltf, description, featureIds, report);
            this.normalizeSheenTextures(material, input.gltf, description, featureIds, report);
            this.normalizeIridescenceTextures(
                material,
                input.gltf,
                description,
                featureIds,
                report,
            );
        }

        this.parsePrimitiveContext(input, description, featureIds, report);
        this.applyAlphaFeatures(description, featureIds, report);
        if (featureIds.has('ext.unlit')) description.shadingModel = 'unlit';
        this.applyUnlitClearing(description, featureIds, report);
        this.checkVolumeWithoutTransmission(description, featureIds, report);

        if (diagnostics.some((item) => item.severity === E_GltfDiagnosticSeverity.error)) {
            throw new GltfParseError(diagnostics);
        }

        description.diagnostics = diagnostics;
        const finalIds = applyGltfFeatureExclusions([...featureIds]);
        description.featureIds = finalIds;
        description.featureMask = formatGltfMaskHex(gltfFeatureIdsToMask(finalIds));

        return {
            description,
            features: { featureIds: finalIds, featureMask: description.featureMask },
            diagnostics,
        };
    }

    /** 核心 MR 字段逐项勾稽（RFC-01 §1.2 的 12 字段）。 */
    private parseCoreMaterial(
        material: GLTF.IMaterial,
        gltf: GLTF.IGLTF,
        description: I_NormalizedMaterialDescription,
        featureIds: Set<string>,
        report: (
            code: E_GltfDiagnosticCode,
            severity: E_GltfDiagnosticSeverity,
            message: string,
            fallback: string,
            path?: string,
        ) => void,
        materialIndex: number | null,
    ): void {
        const pbr = readRecord(material.pbrMetallicRoughness);

        if (pbr) {
            const baseColorFactor = pbr['baseColorFactor'];
            if (Array.isArray(baseColorFactor) && baseColorFactor.length === 4) {
                description.pbrMetallicRoughness.baseColorFactor = baseColorFactor as [
                    number,
                    number,
                    number,
                    number,
                ];
            } else if (baseColorFactor !== undefined) {
                report(
                    E_GltfDiagnosticCode.E_SCHEMA_INVALID,
                    E_GltfDiagnosticSeverity.error,
                    'baseColorFactor 必须是 4 元数组',
                    'reject-load',
                    'pbrMetallicRoughness.baseColorFactor',
                );
            }

            const baseColorTexture = pbr['baseColorTexture'];
            if (baseColorTexture !== undefined && baseColorTexture !== null) {
                const ref = this.parseTextureRef(
                    baseColorTexture,
                    gltf,
                    'rgb-srgb+a-linear',
                    'mixed:srgb-rgb,linear-a',
                    report,
                );
                if (ref) {
                    description.pbrMetallicRoughness.baseColorTexture = ref;
                    featureIds.add('core.baseColorTexture');
                    this.trackTextureFeatures(ref, featureIds);
                }
            }

            if (typeof pbr['metallicFactor'] === 'number') {
                description.pbrMetallicRoughness.metallicFactor = pbr['metallicFactor'];
            }
            if (typeof pbr['roughnessFactor'] === 'number') {
                description.pbrMetallicRoughness.roughnessFactor = pbr['roughnessFactor'];
            }

            const mrTexture = pbr['metallicRoughnessTexture'];
            if (mrTexture !== undefined && mrTexture !== null) {
                const ref = this.parseTextureRef(mrTexture, gltf, 'gb-linear', 'linear', report);
                if (ref) {
                    description.pbrMetallicRoughness.metallicRoughnessTexture = ref;
                    featureIds.add('core.metallicRoughnessTexture');
                    this.trackTextureFeatures(ref, featureIds);
                }
            }
        }

        const normalTexture = material.normalTexture;
        if (normalTexture !== undefined && normalTexture !== null) {
            const ref = this.parseTextureRef(normalTexture, gltf, 'rgb-linear', 'linear', report);
            if (ref) {
                if (ref.scale === undefined) ref.scale = 1;
                description.normalTexture = ref;
                featureIds.add('core.normalTexture');
                this.trackTextureFeatures(ref, featureIds);
            }
        }

        const occlusionTexture = material.occlusionTexture;
        if (occlusionTexture !== undefined && occlusionTexture !== null) {
            const ref = this.parseTextureRef(occlusionTexture, gltf, 'r-linear', 'linear', report);
            if (ref) {
                if (ref.strength === undefined) ref.strength = 1;
                description.occlusionTexture = ref;
                featureIds.add('core.occlusionTexture');
                this.trackTextureFeatures(ref, featureIds);
            }
        }

        const emissiveTexture = material.emissiveTexture;
        if (emissiveTexture !== undefined && emissiveTexture !== null) {
            const ref = this.parseTextureRef(emissiveTexture, gltf, 'rgb-srgb', 'srgb', report);
            if (ref) {
                description.emissiveTexture = ref;
                featureIds.add('core.emissiveTexture');
                this.trackTextureFeatures(ref, featureIds);
            }
        }

        const emissiveFactor = material.emissiveFactor;
        if (Array.isArray(emissiveFactor) && emissiveFactor.length === 3) {
            description.emissiveFactor = emissiveFactor as [number, number, number];
        }

        const alphaMode = material.alphaMode;
        if (alphaMode === 'OPAQUE' || alphaMode === 'MASK' || alphaMode === 'BLEND') {
            description.alphaMode = alphaMode;
        } else if (alphaMode !== undefined) {
            report(
                E_GltfDiagnosticCode.W_CUSTOM_ALPHA_MODE,
                E_GltfDiagnosticSeverity.warn,
                `alphaMode "${alphaMode}" 未知，回退 OPAQUE（WE3D 决策）`,
                'use-default OPAQUE',
                'alphaMode',
            );
        }

        if (typeof material.alphaCutoff === 'number')
            description.alphaCutoff = material.alphaCutoff;
        if (typeof material.doubleSided === 'boolean')
            description.doubleSided = material.doubleSided;

        void materialIndex;
    }

    /** textureInfo → TextureRef；KHR_texture_transform 挂 textureInfo.extensions，不写 material 顶层。 */
    private parseTextureRef(
        value: unknown,
        gltf: GLTF.IGLTF,
        channels: string,
        colorSpace: string,
        report: (
            code: E_GltfDiagnosticCode,
            severity: E_GltfDiagnosticSeverity,
            message: string,
            fallback: string,
            path?: string,
        ) => void,
    ): I_GltfTextureRef | null {
        const info = readRecord(value);
        if (!info) return null;
        const index = info['index'];
        if (typeof index !== 'number') {
            report(
                E_GltfDiagnosticCode.E_SCHEMA_INVALID,
                E_GltfDiagnosticSeverity.error,
                'textureInfo.index 必填且为数字',
                'reject-load',
                'textureInfo.index',
            );
            return null;
        }
        if (gltf.textures && (index < 0 || index >= gltf.textures.length)) {
            report(
                E_GltfDiagnosticCode.E_SCHEMA_INVALID,
                E_GltfDiagnosticSeverity.error,
                `texture index ${index} 越界`,
                'reject-load',
                'textureInfo.index',
            );
            return null;
        }

        const texCoord = typeof info['texCoord'] === 'number' ? info['texCoord'] : 0;
        const texture = gltf.textures?.[index];
        const samplerIndex = texture?.sampler;
        const samplerDef = samplerIndex === undefined ? null : gltf.samplers?.[samplerIndex];
        const sampler: I_GltfSamplerState = samplerDef
            ? {
                  wrapS: samplerDef.wrapS ?? DEFAULT_SAMPLER.wrapS,
                  wrapT: samplerDef.wrapT ?? DEFAULT_SAMPLER.wrapT,
                  magFilter: samplerDef.magFilter ?? null,
                  minFilter: samplerDef.minFilter ?? null,
              }
            : { ...DEFAULT_SAMPLER };

        const extensions = readRecord(info['extensions']);
        const transformExt = readRecord(extensions?.['KHR_texture_transform']);
        let transform: I_GltfTextureTransform | null = null;
        if (transformExt) {
            const offset: [number, number] =
                Array.isArray(transformExt['offset']) && transformExt['offset'].length === 2
                    ? (transformExt['offset'] as [number, number])
                    : [0, 0];
            const scale: [number, number] =
                Array.isArray(transformExt['scale']) && transformExt['scale'].length === 2
                    ? (transformExt['scale'] as [number, number])
                    : [1, 1];
            transform = {
                offset,
                rotation:
                    typeof transformExt['rotation'] === 'number' ? transformExt['rotation'] : 0,
                scale,
                texCoordOverride:
                    typeof transformExt['texCoord'] === 'number' ? transformExt['texCoord'] : null,
            };
        }

        const sourceStatus = texture?.source === undefined ? 'missing-image' : 'ok';
        if (sourceStatus === 'missing-image') {
            report(
                E_GltfDiagnosticCode.W_MISSING_IMAGE_SOURCE,
                E_GltfDiagnosticSeverity.warn,
                `texture ${index} 缺少 source，使用占位纹理`,
                'use-placeholder',
                `textures[${index}].source`,
            );
        }

        const ref: I_GltfTextureRef = {
            index,
            texCoord,
            channels,
            colorSpace,
            sampler,
            transform,
            sourceStatus,
        };
        // normalTextureInfo.scale / occlusionTextureInfo.strength（RFC-01 §1.2 字段 6/7）。
        if (typeof info['scale'] === 'number') ref.scale = info['scale'];
        if (typeof info['strength'] === 'number') ref.strength = info['strength'];
        return ref;
    }

    /** textureInfo 挂点独立贡献：transform 存在 → ext.textureTransform；TEXCOORD_n (n>0) → core.texCoord1Plus。 */
    private trackTextureFeatures(ref: I_GltfTextureRef, featureIds: Set<string>): void {
        if (ref.transform !== null) featureIds.add('ext.textureTransform');
        const coord = ref.transform?.texCoordOverride ?? ref.texCoord;
        if (coord > 0) featureIds.add('core.texCoord1Plus');
    }

    /** anisotropy 扩展里的 textureInfo 与核心纹理同源，统一规范化为 TextureRef。 */
    private normalizeAnisotropyTexture(
        material: GLTF.IMaterial,
        gltf: GLTF.IGLTF,
        description: I_NormalizedMaterialDescription,
        featureIds: Set<string>,
        report: (
            code: E_GltfDiagnosticCode,
            severity: E_GltfDiagnosticSeverity,
            message: string,
            fallback: string,
            path?: string,
        ) => void,
    ): void {
        const materialExt = readRecord(material.extensions);
        if (!materialExt?.['KHR_materials_anisotropy']) return;
        const block = description.extensions['KHR_materials_anisotropy'] as
            { anisotropyTexture?: unknown } | undefined;
        if (!block || block.anisotropyTexture == null) return;
        const ref = this.parseTextureRef(
            block.anisotropyTexture,
            gltf,
            'rg-linear',
            'linear',
            report,
        );
        if (!ref) return;
        block.anisotropyTexture = ref;
        this.trackTextureFeatures(ref, featureIds);
    }

    /** KHR_materials_specular 的两张 textureInfo 与核心纹理同源，统一规范化为 TextureRef。 */
    private normalizeSpecularTextures(
        material: GLTF.IMaterial,
        gltf: GLTF.IGLTF,
        description: I_NormalizedMaterialDescription,
        featureIds: Set<string>,
        report: (
            code: E_GltfDiagnosticCode,
            severity: E_GltfDiagnosticSeverity,
            message: string,
            fallback: string,
            path?: string,
        ) => void,
    ): void {
        const materialExt = readRecord(material.extensions);
        if (!materialExt?.['KHR_materials_specular']) return;
        const block = description.extensions['KHR_materials_specular'] as
            { specularTexture?: unknown; specularColorTexture?: unknown } | undefined;
        if (!block) return;
        const slots: ReadonlyArray<[keyof typeof block, string, string]> = [
            ['specularTexture', 'a-linear', 'linear'],
            ['specularColorTexture', 'rgb-srgb', 'srgb'],
        ];
        for (const [key, channels, colorSpace] of slots) {
            const raw = block[key];
            if (raw == null) continue;
            const ref = this.parseTextureRef(raw, gltf, channels, colorSpace, report);
            if (!ref) continue;
            block[key] = ref;
            this.trackTextureFeatures(ref, featureIds);
        }
    }

    /** P-02 · KHR_materials_clearcoat 的三张 textureInfo 统一规范化为 TextureRef。 */
    private normalizeClearcoatTextures(
        material: GLTF.IMaterial,
        gltf: GLTF.IGLTF,
        description: I_NormalizedMaterialDescription,
        featureIds: Set<string>,
        report: (
            code: E_GltfDiagnosticCode,
            severity: E_GltfDiagnosticSeverity,
            message: string,
            fallback: string,
            path?: string,
        ) => void,
    ): void {
        const materialExt = readRecord(material.extensions);
        if (!materialExt?.['KHR_materials_clearcoat']) return;
        const block = description.extensions['KHR_materials_clearcoat'] as
            | {
                  clearcoatTexture?: unknown;
                  clearcoatRoughnessTexture?: unknown;
                  clearcoatNormalTexture?: unknown;
              }
            | undefined;
        if (!block) return;
        const slots: ReadonlyArray<[keyof typeof block, string, string]> = [
            ['clearcoatTexture', 'r-linear', 'linear'],
            ['clearcoatRoughnessTexture', 'g-linear', 'linear'],
            ['clearcoatNormalTexture', 'rgb-linear', 'linear'],
        ];
        for (const [key, channels, colorSpace] of slots) {
            const raw = block[key];
            if (raw == null) continue;
            const ref = this.parseTextureRef(raw, gltf, channels, colorSpace, report);
            if (!ref) continue;
            if (key === 'clearcoatNormalTexture' && ref.scale === undefined) ref.scale = 1;
            block[key] = ref;
            this.trackTextureFeatures(ref, featureIds);
        }
    }

    /** P-03 · KHR_materials_sheen 的两张 textureInfo 统一规范化为 TextureRef。 */
    private normalizeSheenTextures(
        material: GLTF.IMaterial,
        gltf: GLTF.IGLTF,
        description: I_NormalizedMaterialDescription,
        featureIds: Set<string>,
        report: (
            code: E_GltfDiagnosticCode,
            severity: E_GltfDiagnosticSeverity,
            message: string,
            fallback: string,
            path?: string,
        ) => void,
    ): void {
        const materialExt = readRecord(material.extensions);
        if (!materialExt?.['KHR_materials_sheen']) return;
        const block = description.extensions['KHR_materials_sheen'] as
            { sheenColorTexture?: unknown; sheenRoughnessTexture?: unknown } | undefined;
        if (!block) return;
        const slots: ReadonlyArray<[keyof typeof block, string, string]> = [
            ['sheenColorTexture', 'rgb-srgb', 'srgb'],
            ['sheenRoughnessTexture', 'a-linear', 'linear'],
        ];
        for (const [key, channels, colorSpace] of slots) {
            const raw = block[key];
            if (raw == null) continue;
            const ref = this.parseTextureRef(raw, gltf, channels, colorSpace, report);
            if (!ref) continue;
            block[key] = ref;
            this.trackTextureFeatures(ref, featureIds);
        }
    }

    /** P-04 · KHR_materials_iridescence 的两张 textureInfo 统一规范化为 TextureRef。 */
    private normalizeIridescenceTextures(
        material: GLTF.IMaterial,
        gltf: GLTF.IGLTF,
        description: I_NormalizedMaterialDescription,
        featureIds: Set<string>,
        report: (
            code: E_GltfDiagnosticCode,
            severity: E_GltfDiagnosticSeverity,
            message: string,
            fallback: string,
            path?: string,
        ) => void,
    ): void {
        const materialExt = readRecord(material.extensions);
        if (!materialExt?.['KHR_materials_iridescence']) return;
        const block = description.extensions['KHR_materials_iridescence'] as
            { iridescenceTexture?: unknown; iridescenceThicknessTexture?: unknown } | undefined;
        if (!block) return;
        const slots: ReadonlyArray<[keyof typeof block, string, string]> = [
            ['iridescenceTexture', 'r-linear', 'linear'],
            ['iridescenceThicknessTexture', 'g-linear', 'linear'],
        ];
        for (const [key, channels, colorSpace] of slots) {
            const raw = block[key];
            if (raw == null) continue;
            const ref = this.parseTextureRef(raw, gltf, channels, colorSpace, report);
            if (!ref) continue;
            block[key] = ref;
            this.trackTextureFeatures(ref, featureIds);
        }
    }

    /** 扩展统一入口：遍历 material.extensions，按注册表 read(ctx)；未注册扩展不静默消费（由校验器告警）。 */
    private parseExtensions(
        material: GLTF.IMaterial,
        gltf: GLTF.IGLTF,
        description: I_NormalizedMaterialDescription,
        featureIds: Set<string>,
        report: (
            code: E_GltfDiagnosticCode,
            severity: E_GltfDiagnosticSeverity,
            message: string,
            fallback: string,
            path?: string,
        ) => void,
        materialIndex: number | null,
    ): void {
        const extensions = readRecord(material.extensions);
        if (!extensions) return;
        for (const name of Object.keys(extensions).sort()) {
            const handler = this.registry.get(name);
            if (!handler) {
                const status = this.support[name] ?? 'unknown';
                report(
                    status === 'deferred'
                        ? E_GltfDiagnosticCode.W_DEFERRED_USED_EXTENSION
                        : E_GltfDiagnosticCode.W_UNKNOWN_USED_EXTENSION,
                    E_GltfDiagnosticSeverity.warn,
                    `扩展 "${name}" 无 handler，忽略该扩展块`,
                    'ignore-extension',
                    `extensions.${name}`,
                );
                continue;
            }
            if (handler.status !== 'supported') {
                report(
                    E_GltfDiagnosticCode.W_DEFERRED_USED_EXTENSION,
                    E_GltfDiagnosticSeverity.warn,
                    `扩展 "${name}" 状态为 ${handler.status}，忽略`,
                    'ignore-extension',
                    `extensions.${name}`,
                );
                continue;
            }
            const result = handler.read({
                material,
                gltf,
                materialIndex,
                report: (code, severity, message, fallback, path) =>
                    report(code, severity, message, fallback, path ?? `extensions.${name}`),
            });
            if (!result) continue;
            if (result.block !== null) description.extensions[name] = result.block;
            for (const feature of result.features) featureIds.add(feature);
        }
    }

    /** 核心规范路径：COLOR_0 / morph NORMAL·TANGENT / JOINTS·WEIGHTS / cameras。 */
    private parsePrimitiveContext(
        input: IV_GltfMaterialParseInput,
        description: I_NormalizedMaterialDescription,
        featureIds: Set<string>,
        report: (
            code: E_GltfDiagnosticCode,
            severity: E_GltfDiagnosticSeverity,
            message: string,
            fallback: string,
            path?: string,
        ) => void,
    ): void {
        const { primitive } = input;
        const color0 = primitive.attributes['COLOR_0'];
        if (color0 !== undefined) {
            description.vertexColor.enabled = true;
            description.vertexColor.alphaWhenVec3 = 1;
            featureIds.add('core.vertexColor');
        }

        const targets = primitive.targets ?? [];
        if (targets.some((t) => t['POSITION'] !== undefined)) featureIds.add('geo.morphPosition');
        if (targets.some((t) => t['NORMAL'] !== undefined)) featureIds.add('geo.morphNormal');
        if (targets.some((t) => t['TANGENT'] !== undefined)) featureIds.add('geo.morphTangent');

        if (
            primitive.attributes['JOINTS_0'] !== undefined &&
            primitive.attributes['WEIGHTS_0'] !== undefined
        ) {
            featureIds.add('geo.skinJoints0');
        }
        const joints1Plus = Object.keys(primitive.attributes).some(
            (key) =>
                /^JOINTS_[1-9]/.test(key) &&
                primitive.attributes[`WEIGHTS${key.slice(6)}`] !== undefined,
        );
        if (joints1Plus) featureIds.add('geo.skinJoints1Plus');

        // O1 §3.7.2.1：JOINTS_n 必须与 WEIGHTS_n 成对出现，缺配对不得静默忽略。
        for (const key of Object.keys(primitive.attributes)) {
            if (!/^JOINTS_\d+$/.test(key)) continue;
            const weightsKey = `WEIGHTS${key.slice(6)}`;
            if (primitive.attributes[weightsKey] === undefined) {
                report(
                    E_GltfDiagnosticCode.E_SCHEMA_INVALID,
                    E_GltfDiagnosticSeverity.warn,
                    `${key} 缺少配对的 ${weightsKey}，该组 skin 不置位`,
                    'ignore-joint-set',
                    `primitive.attributes.${key}`,
                );
            }
        }

        if (input.node?.camera !== undefined && input.node.camera !== null) {
            featureIds.add('scene.camera');
        }
        if (countPunctualLights(input.gltf) > 0) featureIds.add('ext.lightsPunctual');
    }

    private applyAlphaFeatures(
        description: I_NormalizedMaterialDescription,
        featureIds: Set<string>,
        report: (
            code: E_GltfDiagnosticCode,
            severity: E_GltfDiagnosticSeverity,
            message: string,
            fallback: string,
            path?: string,
        ) => void,
    ): void {
        if (description.alphaMode === 'MASK') featureIds.add('core.alphaMask');
        if (description.alphaMode === 'BLEND') {
            featureIds.add('core.alphaBlend');
            featureIds.add('blend.overOperator');
        }
        if (description.doubleSided) featureIds.add('core.doubleSided');
        void report;
    }

    /** unlit 清位：保留 baseColor/COLOR_0/alpha/doubleSided/texCoord，清掉其余 lobe 位（RFC-01 §3.2）。 */
    private applyUnlitClearing(
        description: I_NormalizedMaterialDescription,
        featureIds: Set<string>,
        report: (
            code: E_GltfDiagnosticCode,
            severity: E_GltfDiagnosticSeverity,
            message: string,
            fallback: string,
            path?: string,
        ) => void,
    ): void {
        if (description.shadingModel !== 'unlit') return;
        const droppedExtensions = Object.keys(description.extensions).filter(
            (name) => name !== 'KHR_materials_unlit',
        );
        const kept = new Set([
            'core.baseColorTexture',
            'core.vertexColor',
            'core.alphaMask',
            'core.alphaBlend',
            'core.doubleSided',
            'core.texCoord1Plus',
            'ext.textureTransform',
            'ext.unlit',
            'blend.overOperator',
        ]);
        const droppedFeatures = [...featureIds].filter((id) => !kept.has(id)).sort();

        if (droppedExtensions.length > 0 || droppedFeatures.length > 0) {
            const dropped = [
                ...droppedExtensions.map((name) => `extension:${name}`),
                ...droppedFeatures,
            ];
            report(
                E_GltfDiagnosticCode.E_EXTENSION_CONFLICT,
                E_GltfDiagnosticSeverity.warn,
                `unlit 与以下扩展/特征互斥，按优先级忽略：${dropped.join(', ')}`,
                'ignore-extension',
                'extensions.KHR_materials_unlit',
            );
        }

        description.extensions = { KHR_materials_unlit: { enabled: true } };
        description.pbrMetallicRoughness.metallicFactor = 1;
        description.pbrMetallicRoughness.metallicRoughnessTexture = null;
        description.normalTexture = null;
        description.occlusionTexture = null;
        description.emissiveTexture = null;
        description.emissiveFactor = [0, 0, 0];
        for (const id of droppedFeatures) featureIds.delete(id);
    }

    private checkVolumeWithoutTransmission(
        description: I_NormalizedMaterialDescription,
        featureIds: Set<string>,
        report: (
            code: E_GltfDiagnosticCode,
            severity: E_GltfDiagnosticSeverity,
            message: string,
            fallback: string,
            path?: string,
        ) => void,
    ): void {
        if (!featureIds.has('ext.volume') || featureIds.has('ext.transmission')) return;
        report(
            E_GltfDiagnosticCode.E_SCHEMA_INVALID,
            E_GltfDiagnosticSeverity.warn,
            'KHR_materials_volume 无透射类扩展，仅置位不推断透射',
            'ignore-transmission',
            'extensions.KHR_materials_volume',
        );
    }
}

/** 便捷函数：以默认 S2 注册表解析单个材质。 */
export function parseGltfMaterial(input: IV_GltfMaterialParseInput): I_GltfMaterialParseResult {
    return new GltfMaterialParser().parse(input);
}

/** 创建全默认描述（Default Material / materialIndex=null 的公开入口）。 */
export function createDefaultGltfMaterialDescription(): I_NormalizedMaterialDescription {
    return defaultDescription(null, 'default-material');
}
