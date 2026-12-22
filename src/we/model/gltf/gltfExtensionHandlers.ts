/**
 * glTF 材质扩展 handler 注册表（S2-A2 / RFC-01 §2.6.3 + §1.3/§1.4）。
 *
 * 每个扩展一个 `I_GltfExtensionHandler`，统一 `read(ctx)` 入口；新增扩展只允许加 handler + feature 位，
 * 不新增第二条消费路径。本层只产出规范化块与 featureId，不解码图片、不创建 GPU 资源。
 *
 * 批 A：texture_transform（挂 textureInfo，由 parser 单独消费）/ emissive_strength / unlit / lights_punctual（场景级）。
 * 批 B：specular / ior / clearcoat / sheen / iridescence / anisotropy / transmission / volume。
 * 推迟项（dispersion / spec-gloss / scatter 等）不注册 handler，由 ExtensionValidator 拒载或告警。
 */
import type { GLTF } from '@gltf-transform/core';
import {
    createS2ExtensionSupportSet,
    E_GltfDiagnosticCode,
    E_GltfDiagnosticSeverity,
    type T_GltfExtensionStatus,
} from './extensionValidator';
import type { I_GltfExtensionHandler, I_GltfExtensionHandlerContext } from './gltfMaterialTypes';

function readRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

function asNumber(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function asFactor3(value: unknown, fallback: [number, number, number]): [number, number, number] {
    if (!Array.isArray(value) || value.length !== 3 || value.some((v) => typeof v !== 'number'))
        return fallback;
    return [value[0] as number, value[1] as number, value[2] as number];
}

function readTextureInfo(value: unknown): Record<string, unknown> | null {
    return readRecord(value);
}

function booleans(ctx: I_GltfExtensionHandlerContext, name: string, message: string): void {
    ctx.report(
        E_GltfDiagnosticCode.E_EXTENSION_CONFLICT,
        E_GltfDiagnosticSeverity.warn,
        message,
        'ignore-extension',
        `extensions.${name}`,
    );
}

/** 构造批 A/B 默认扩展 handler 注册表（Map：扩展名 → handler）。 */
export function createS2ExtensionHandlers(): Map<string, I_GltfExtensionHandler> {
    const map = new Map<string, I_GltfExtensionHandler>();
    const add = (handler: I_GltfExtensionHandler): void => {
        map.set(handler.name, handler);
    };

    // 批 A · KHR_materials_emissive_strength（默认 1.0 / minimum 0 / 无单位乘数）。
    add({
        name: 'KHR_materials_emissive_strength',
        status: 'supported',
        consumesAt: ['material'],
        dependencies: [],
        conflicts: ['KHR_materials_unlit'],
        read: (ctx) => {
            const ext = readRecord(ctx.material.extensions?.['KHR_materials_emissive_strength']);
            if (!ext) return null;
            if (ctx.material.extensions?.['KHR_materials_unlit'] !== undefined) {
                booleans(
                    ctx,
                    'KHR_materials_emissive_strength',
                    'emissive_strength 与 unlit 互斥，忽略 strength',
                );
                return null;
            }
            const strength = asNumber(ext['emissiveStrength'], 1);
            if (strength < 0) {
                ctx.report(
                    E_GltfDiagnosticCode.E_SCHEMA_INVALID,
                    E_GltfDiagnosticSeverity.warn,
                    `emissiveStrength=${strength} < 0，按 minimum 0 处理`,
                    'clamp-to-zero',
                );
            }
            return {
                block: { emissiveStrength: Math.max(0, strength) },
                features: ['ext.emissiveStrength'],
            };
        },
    });

    // 批 A · KHR_materials_unlit（空对象布尔开关；改变 shadingModel，其余 lobe 由 A2 清位）。
    add({
        name: 'KHR_materials_unlit',
        status: 'supported',
        consumesAt: ['material'],
        dependencies: [],
        conflicts: [
            'KHR_materials_emissive_strength',
            'KHR_materials_pbrSpecularGlossiness',
            'KHR_materials_specular',
            'KHR_materials_ior',
            'KHR_materials_clearcoat',
            'KHR_materials_sheen',
            'KHR_materials_iridescence',
            'KHR_materials_anisotropy',
            'KHR_materials_transmission',
            'KHR_materials_volume',
        ],
        read: (ctx) => {
            if (ctx.material.extensions?.['KHR_materials_unlit'] === undefined) return null;
            return { block: { enabled: true }, features: ['ext.unlit'] };
        },
    });

    // 批 B · KHR_materials_specular（F0/IOR 组合 clamp 到 1，O2）。
    add({
        name: 'KHR_materials_specular',
        status: 'supported',
        consumesAt: ['material'],
        dependencies: [],
        conflicts: ['KHR_materials_pbrSpecularGlossiness', 'KHR_materials_unlit'],
        read: (ctx) => {
            const ext = readRecord(ctx.material.extensions?.['KHR_materials_specular']);
            if (!ext) return null;
            return {
                block: {
                    specularFactor: asNumber(ext['specularFactor'], 1),
                    specularTexture: readTextureInfo(ext['specularTexture']),
                    specularColorFactor: asFactor3(ext['specularColorFactor'], [1, 1, 1]),
                    specularColorTexture: readTextureInfo(ext['specularColorTexture']),
                },
                features: ['ext.specular'],
            };
        },
    });

    // 批 B · KHR_materials_ior（默认 1.5；ior=0 为 spec-gloss 兼容模式，不可动态切换）。
    add({
        name: 'KHR_materials_ior',
        status: 'supported',
        consumesAt: ['material'],
        dependencies: [],
        conflicts: ['KHR_materials_pbrSpecularGlossiness', 'KHR_materials_unlit'],
        read: (ctx) => {
            const ext = readRecord(ctx.material.extensions?.['KHR_materials_ior']);
            if (!ext) return null;
            const ior = asNumber(ext['ior'], 1.5);
            if (ior !== 0 && ior < 1) {
                ctx.report(
                    E_GltfDiagnosticCode.E_SCHEMA_INVALID,
                    E_GltfDiagnosticSeverity.warn,
                    `ior=${ior} 非法（只能为 0 或 >= 1），回退默认 1.5`,
                    'use-default',
                );
                return { block: { ior: 1.5, compatibilityMode: false }, features: ['ext.ior'] };
            }
            return { block: { ior, compatibilityMode: ior === 0 }, features: ['ext.ior'] };
        },
    });

    // 批 B · KHR_materials_clearcoat（factor=0 关闭整层；R/G 通道 + normalTextureInfo）。
    add({
        name: 'KHR_materials_clearcoat',
        status: 'supported',
        consumesAt: ['material'],
        dependencies: [],
        conflicts: ['KHR_materials_pbrSpecularGlossiness', 'KHR_materials_unlit'],
        read: (ctx) => {
            const ext = readRecord(ctx.material.extensions?.['KHR_materials_clearcoat']);
            if (!ext) return null;
            const factor = asNumber(ext['clearcoatFactor'], 0);
            if (factor === 0) {
                return {
                    block: {
                        clearcoatFactor: 0,
                        clearcoatTexture: null,
                        clearcoatRoughnessFactor: 0,
                        clearcoatRoughnessTexture: null,
                        clearcoatNormalTexture: null,
                    },
                    features: ['ext.clearcoat'],
                };
            }
            return {
                block: {
                    clearcoatFactor: factor,
                    clearcoatTexture: readTextureInfo(ext['clearcoatTexture']),
                    clearcoatRoughnessFactor: asNumber(ext['clearcoatRoughnessFactor'], 0),
                    clearcoatRoughnessTexture: readTextureInfo(ext['clearcoatRoughnessTexture']),
                    clearcoatNormalTexture: readTextureInfo(ext['clearcoatNormalTexture']),
                },
                features: ['ext.clearcoat'],
            };
        },
    });

    // 批 B · KHR_materials_sheen（colorFactor=0 关闭整层；clearcoat 覆盖 sheen）。
    add({
        name: 'KHR_materials_sheen',
        status: 'supported',
        consumesAt: ['material'],
        dependencies: [],
        conflicts: ['KHR_materials_pbrSpecularGlossiness', 'KHR_materials_unlit'],
        read: (ctx) => {
            const ext = readRecord(ctx.material.extensions?.['KHR_materials_sheen']);
            if (!ext) return null;
            return {
                block: {
                    sheenColorFactor: asFactor3(ext['sheenColorFactor'], [0, 0, 0]),
                    sheenColorTexture: readTextureInfo(ext['sheenColorTexture']),
                    sheenRoughnessFactor: asNumber(ext['sheenRoughnessFactor'], 0),
                    sheenRoughnessTexture: readTextureInfo(ext['sheenRoughnessTexture']),
                },
                features: ['ext.sheen'],
            };
        },
    });

    // 批 B · KHR_materials_iridescence（factor=0 关闭；thickness min>max 允许）。
    add({
        name: 'KHR_materials_iridescence',
        status: 'supported',
        consumesAt: ['material'],
        dependencies: [],
        conflicts: ['KHR_materials_pbrSpecularGlossiness', 'KHR_materials_unlit'],
        read: (ctx) => {
            const ext = readRecord(ctx.material.extensions?.['KHR_materials_iridescence']);
            if (!ext) return null;
            return {
                block: {
                    iridescenceFactor: asNumber(ext['iridescenceFactor'], 0),
                    iridescenceTexture: readTextureInfo(ext['iridescenceTexture']),
                    iridescenceIor: asNumber(ext['iridescenceIor'], 1.3),
                    iridescenceThicknessMinimum: asNumber(ext['iridescenceThicknessMinimum'], 100),
                    iridescenceThicknessMaximum: asNumber(ext['iridescenceThicknessMaximum'], 400),
                    iridescenceThicknessTexture: readTextureInfo(
                        ext['iridescenceThicknessTexture'],
                    ),
                },
                features: ['ext.iridescence'],
            };
        },
    });

    // 批 B · KHR_materials_anisotropy（需 NORMAL/TANGENT 或 base normal texture；A2 只校验并告警）。
    add({
        name: 'KHR_materials_anisotropy',
        status: 'supported',
        consumesAt: ['material'],
        dependencies: [],
        conflicts: ['KHR_materials_pbrSpecularGlossiness', 'KHR_materials_unlit'],
        read: (ctx) => {
            const ext = readRecord(ctx.material.extensions?.['KHR_materials_anisotropy']);
            if (!ext) return null;
            return {
                block: {
                    anisotropyStrength: asNumber(ext['anisotropyStrength'], 0),
                    anisotropyRotation: asNumber(ext['anisotropyRotation'], 0),
                    anisotropyTexture: readTextureInfo(ext['anisotropyTexture']),
                },
                features: ['ext.anisotropy'],
            };
        },
    });

    // 批 B · KHR_materials_transmission（光学透射，不复用 alphaMode）。
    add({
        name: 'KHR_materials_transmission',
        status: 'supported',
        consumesAt: ['material'],
        dependencies: [],
        conflicts: ['KHR_materials_pbrSpecularGlossiness', 'KHR_materials_unlit'],
        read: (ctx) => {
            const ext = readRecord(ctx.material.extensions?.['KHR_materials_transmission']);
            if (!ext) return null;
            return {
                block: {
                    transmissionFactor: asNumber(ext['transmissionFactor'], 0),
                    transmissionTexture: readTextureInfo(ext['transmissionTexture']),
                },
                features: ['ext.transmission'],
            };
        },
    });

    // S9-1-d · KHR_materials_diffuse_transmission（仅 forward lobe；defer 保守跳过）。
    add({
        name: 'KHR_materials_diffuse_transmission',
        status: 'supported',
        consumesAt: ['material'],
        dependencies: ['KHR_materials_transmission'],
        conflicts: ['KHR_materials_unlit'],
        read: (ctx) => {
            const ext = readRecord(ctx.material.extensions?.['KHR_materials_diffuse_transmission']);
            if (!ext) return null;
            return {
                block: {
                    diffuseTransmissionFactor: asNumber(ext['diffuseTransmissionFactor'], 0),
                    diffuseTransmissionColorFactor: asFactor3(
                        ext['diffuseTransmissionColorFactor'],
                        [1, 1, 1],
                    ),
                },
                features: ['ext.diffuseTransmission'],
            };
        },
    });

    // S9-1-d · KHR_materials_dispersion（标量，依赖 transmission + volume + ior）。
    add({
        name: 'KHR_materials_dispersion',
        status: 'supported',
        consumesAt: ['material'],
        dependencies: ['KHR_materials_transmission'],
        conflicts: ['KHR_materials_unlit'],
        read: (ctx) => {
            const ext = readRecord(ctx.material.extensions?.['KHR_materials_dispersion']);
            if (!ext) return null;
            return {
                block: { dispersion: Math.max(asNumber(ext['dispersion'], 0), 0) },
                features: ['ext.dispersion'],
            };
        },
    });

    // 批 B · KHR_materials_volume（无透射时只置位并告警，不推断透射）。
    add({
        name: 'KHR_materials_volume',
        status: 'supported',
        consumesAt: ['material'],
        dependencies: ['KHR_materials_transmission'],
        conflicts: ['KHR_materials_pbrSpecularGlossiness', 'KHR_materials_unlit'],
        read: (ctx) => {
            const ext = readRecord(ctx.material.extensions?.['KHR_materials_volume']);
            if (!ext) return null;
            const thicknessFactor = Math.max(asNumber(ext['thicknessFactor'], 0), 0);
            const attenuationDistance = asNumber(ext['attenuationDistance'], 0);
            return {
                block: {
                    thicknessFactor,
                    thicknessTexture: readTextureInfo(ext['thicknessTexture']),
                    attenuationDistance: attenuationDistance > 0 ? attenuationDistance : null,
                    attenuationColor: asFactor3(ext['attenuationColor'], [1, 1, 1]),
                },
                features: ['ext.volume'],
            };
        },
    });

    return map;
}

/** 默认 support 集合与默认 handler 注册表共用同一状态口径（避免两处漂移）。 */
export function createS2ExtensionStatusSet(): Record<string, T_GltfExtensionStatus> {
    return { ...createS2ExtensionSupportSet() } as Record<string, T_GltfExtensionStatus>;
}

/** KHR_lights_punctual 顶层 lights 计数（场景级 feature，由 SceneContextLoader 消费，不进材质描述）。 */
export function countPunctualLights(gltf: GLTF.IGLTF): number {
    const ext = readRecord(readRecord(gltf.extensions)?.['KHR_lights_punctual']);
    const lights = ext?.['lights'];
    return Array.isArray(lights) ? lights.length : 0;
}
