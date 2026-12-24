import { describe, it, expect } from 'vitest';
import type { GLTF } from '@gltf-transform/core';
import {
    GltfMaterialParser,
    parseGltfMaterial,
    createDefaultGltfMaterialDescription,
} from './gltfMaterialParser';
import { E_GltfDiagnosticCode, type I_GltfDiagnostic } from './extensionValidator';
import { GltfParseError } from './gltfParseError';
import type { IV_GltfMaterialParseInput, I_GltfExtensionHandler } from './gltfMaterialTypes';

const EMPTY_PRIMITIVE = { attributes: {} };

function makeGltf(patch: Record<string, unknown> = {}): GLTF.IGLTF {
    return {
        asset: { version: '2.0' },
        textures: [{ source: 0 }],
        images: [{ uri: 'x.png' }],
        ...patch,
    } as GLTF.IGLTF;
}

function parse(
    material: unknown,
    patch: Record<string, unknown> = {},
    primitive: IV_GltfMaterialParseInput['primitive'] = EMPTY_PRIMITIVE,
) {
    const gltf = makeGltf({ materials: [material ?? {}], ...patch });
    return parseGltfMaterial({ gltf, materialIndex: 0, primitive });
}

function codesOf(diagnostics: readonly I_GltfDiagnostic[]): E_GltfDiagnosticCode[] {
    return diagnostics.map((d) => d.code);
}

describe('P-06 · transmission textureInfo', () => {
    const material = {
        extensions: {
            KHR_materials_transmission: {
                transmissionFactor: 0.8,
                transmissionTexture: {
                    index: 0,
                    texCoord: 0,
                    extensions: {
                        KHR_texture_transform: {
                            texCoord: 1,
                            offset: [0.25, 0.5],
                            scale: [2, 3],
                            rotation: Math.PI / 2,
                        },
                    },
                },
            },
        },
    };

    it('normalizes the linear R channel, sampler and texture UV override', () => {
        const { description } = parse(material, {
            textures: [{ source: 0, sampler: 0 }],
            samplers: [{ wrapS: 33071, minFilter: 9987 }],
        });
        expect(description.extensions['KHR_materials_transmission']).toMatchObject({
            transmissionFactor: 0.8,
            transmissionTexture: {
                index: 0,
                texCoord: 0,
                channels: 'r-linear',
                colorSpace: 'linear',
                sampler: { wrapS: 33071, minFilter: 9987 },
                transform: {
                    texCoordOverride: 1,
                    offset: [0.25, 0.5],
                    scale: [2, 3],
                    rotation: Math.PI / 2,
                },
                sourceStatus: 'ok',
            },
        });
        expect(description.featureIds).toEqual(
            expect.arrayContaining([
                'ext.transmission',
                'ext.textureTransform',
                'core.texCoord1Plus',
            ]),
        );
    });

    it('identifies a missing image so loading can use the neutral multiplier', () => {
        const { description, diagnostics } = parse(material, { textures: [{}] });
        expect(description.extensions['KHR_materials_transmission']).toMatchObject({
            transmissionTexture: { sourceStatus: 'missing-image' },
        });
        expect(codesOf(diagnostics)).toContain(E_GltfDiagnosticCode.W_MISSING_IMAGE_SOURCE);
    });
});

describe('A4 · Default Material（O1 §3.9.6）', () => {
    it('materialIndex=null → 全默认 metallic-roughness 描述，不是 ColorMaterial', () => {
        const desc = createDefaultGltfMaterialDescription();
        expect(desc.schemaVersion).toBe('we3d.gltfPbr.v2');
        expect(desc.source).toEqual({ materialIndex: null, name: 'default-material' });
        expect(desc.shadingModel).toBe('pbr');
        expect(desc.pbrMetallicRoughness).toEqual({
            baseColorFactor: [1, 1, 1, 1],
            baseColorTexture: null,
            metallicFactor: 1,
            metallicRoughnessTexture: null,
            roughnessFactor: 1,
        });
        expect(desc.alphaMode).toBe('OPAQUE');
        expect(desc.alphaCutoff).toBe(0.5);
        expect(desc.doubleSided).toBe(false);
        expect(desc.vertexColor).toEqual({ enabled: false, alphaWhenVec3: 1 });
        expect(desc.featureIds).toEqual([]);
        expect(desc.featureMask).toBe('0x0000000000000000');
    });

    it('无 material 字段时 materialIndex=null 的 parse 结果同默认', () => {
        const result = parseGltfMaterial({
            gltf: makeGltf(),
            materialIndex: null,
            primitive: EMPTY_PRIMITIVE,
        });
        expect(result.description.source.materialIndex).toBeNull();
        expect(result.features.featureIds).toEqual([]);
    });
});

describe('A4 · 核心 MR 12 字段勾稽（RFC-01 §1.2 / O1 §5.19）', () => {
    it('逐字段：5 子字段 + 7 其余字段全展开，无省略键', () => {
        const result = parse({
            name: 'full',
            pbrMetallicRoughness: {
                baseColorFactor: [0.8, 0.6, 0.4, 0.9],
                baseColorTexture: { index: 0, texCoord: 0 },
                metallicFactor: 0.2,
                metallicRoughnessTexture: { index: 0 },
                roughnessFactor: 0.7,
            },
            normalTexture: { index: 0, scale: 1.5 },
            occlusionTexture: { index: 0, strength: 0.8 },
            emissiveTexture: { index: 0 },
            emissiveFactor: [0.1, 0.2, 0.3],
            alphaMode: 'MASK',
            alphaCutoff: 0.25,
            doubleSided: true,
        });
        const d = result.description;
        expect(d.pbrMetallicRoughness.baseColorFactor).toEqual([0.8, 0.6, 0.4, 0.9]);
        expect(d.pbrMetallicRoughness.baseColorTexture?.channels).toBe('rgb-srgb+a-linear');
        expect(d.pbrMetallicRoughness.metallicFactor).toBe(0.2);
        expect(d.pbrMetallicRoughness.roughnessFactor).toBe(0.7);
        expect(d.pbrMetallicRoughness.metallicRoughnessTexture?.channels).toBe('gb-linear');
        expect(d.normalTexture?.colorSpace).toBe('linear');
        expect(d.normalTexture?.scale).toBe(1.5);
        expect(d.occlusionTexture?.channels).toBe('r-linear');
        expect(d.occlusionTexture?.strength).toBe(0.8);
        expect(d.emissiveTexture?.channels).toBe('rgb-srgb');
        expect(d.emissiveFactor).toEqual([0.1, 0.2, 0.3]);
        expect(d.alphaMode).toBe('MASK');
        expect(d.alphaCutoff).toBe(0.25);
        expect(d.doubleSided).toBe(true);
        expect(Object.keys(d)).toEqual(
            expect.arrayContaining([
                'schemaVersion',
                'source',
                'shadingModel',
                'pbrMetallicRoughness',
                'normalTexture',
                'occlusionTexture',
                'emissiveTexture',
                'emissiveFactor',
                'alphaMode',
                'alphaCutoff',
                'doubleSided',
                'vertexColor',
                'extensions',
                'featureIds',
                'featureMask',
                'diagnostics',
            ]),
        );
    });

    it('缺省字段显式补默认值：factor=1 / 纹理=null / 无纹理分量=1', () => {
        const d = parse({}).description;
        expect(d.pbrMetallicRoughness.metallicFactor).toBe(1);
        expect(d.pbrMetallicRoughness.roughnessFactor).toBe(1);
        expect(d.emissiveFactor).toEqual([0, 0, 0]);
        expect(d.normalTexture).toBeNull();
        expect(d.occlusionTexture).toBeNull();
        expect(d.emissiveTexture).toBeNull();
    });

    it('normalTexture.scale / occlusionTexture.strength 缺省显式补 1.0', () => {
        const d = parse({
            normalTexture: { index: 0 },
            occlusionTexture: { index: 0 },
        }).description;
        expect(d.normalTexture?.scale).toBe(1);
        expect(d.occlusionTexture?.strength).toBe(1);
    });

    it('未定义 sampler → wrapS/wrapT=REPEAT(10497)、magFilter/minFilter=null', () => {
        const d = parse({ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }).description;
        expect(d.pbrMetallicRoughness.baseColorTexture?.sampler).toEqual({
            wrapS: 10497,
            wrapT: 10497,
            magFilter: null,
            minFilter: null,
        });
    });

    it('定义 sampler → 取 sampler 值', () => {
        const result = parse(
            { pbrMetallicRoughness: { baseColorTexture: { index: 0 } } },
            {
                textures: [{ source: 0, sampler: 0 }],
                samplers: [{ wrapS: 33071, wrapT: 33071, magFilter: 9728, minFilter: 9987 }],
            },
        );
        expect(result.description.pbrMetallicRoughness.baseColorTexture?.sampler).toEqual({
            wrapS: 33071,
            wrapT: 33071,
            magFilter: 9728,
            minFilter: 9987,
        });
        expect(result.description.pbrMetallicRoughness.baseColorTexture?.sourceStatus).toBe('ok');
    });

    it('alphaMode 未知 → W_CUSTOM_ALPHA_MODE + 回退 OPAQUE', () => {
        const result = parse({ alphaMode: 'CUSTOM' });
        expect(result.description.alphaMode).toBe('OPAQUE');
        expect(codesOf(result.diagnostics)).toContain(E_GltfDiagnosticCode.W_CUSTOM_ALPHA_MODE);
    });

    it('texture index 越界 → 抛 GltfParseError（携带 E_SCHEMA_INVALID diagnostics）', () => {
        let thrown: GltfParseError | null = null;
        try {
            parse({ pbrMetallicRoughness: { baseColorTexture: { index: 99 } } });
        } catch (error) {
            thrown = error as GltfParseError;
        }
        expect(thrown).toBeInstanceOf(GltfParseError);
        expect(codesOf(thrown?.diagnostics ?? [])).toContain(E_GltfDiagnosticCode.E_SCHEMA_INVALID);
    });

    it('texture 缺 source → W_MISSING_IMAGE_SOURCE + missing-image', () => {
        const result = parse(
            { pbrMetallicRoughness: { baseColorTexture: { index: 0 } } },
            { textures: [{}] },
        );
        expect(result.description.pbrMetallicRoughness.baseColorTexture?.sourceStatus).toBe(
            'missing-image',
        );
        expect(codesOf(result.diagnostics)).toContain(E_GltfDiagnosticCode.W_MISSING_IMAGE_SOURCE);
    });
});

describe('A4 · KHR_texture_transform（批 A / O2）', () => {
    it('挂 textureInfo → TextureRef.transform，矩阵 T·R·S 字段与 texCoord 覆盖', () => {
        const result = parse({
            pbrMetallicRoughness: {
                baseColorTexture: {
                    index: 0,
                    texCoord: 0,
                    extensions: {
                        KHR_texture_transform: {
                            offset: [0.5, 0.25],
                            rotation: 1.57079632679,
                            scale: [0.5, 0.5],
                            texCoord: 1,
                        },
                    },
                },
            },
        });
        const ref = result.description.pbrMetallicRoughness.baseColorTexture;
        expect(ref?.transform).toEqual({
            offset: [0.5, 0.25],
            rotation: 1.57079632679,
            scale: [0.5, 0.5],
            texCoordOverride: 1,
        });
        expect(result.features.featureIds).toContain('ext.textureTransform');
        expect(result.features.featureIds).toContain('core.texCoord1Plus');
        expect(result.description.extensions['KHR_texture_transform']).toBeUndefined();
    });

    it('transform 默认值 offset=[0,0] rotation=0 scale=[1,1]', () => {
        const result = parse({
            emissiveTexture: {
                index: 0,
                extensions: { KHR_texture_transform: {} },
            },
        });
        expect(result.description.emissiveTexture?.transform).toEqual({
            offset: [0, 0],
            rotation: 0,
            scale: [1, 1],
            texCoordOverride: null,
        });
    });
});

describe('A4 · KHR_materials_emissive_strength（批 A / O2）', () => {
    it('默认 1.0；显式值写入 extensions 与 feature', () => {
        const result = parse({
            extensions: { KHR_materials_emissive_strength: { emissiveStrength: 2.5 } },
        });
        expect(result.description.extensions['KHR_materials_emissive_strength']).toEqual({
            emissiveStrength: 2.5,
        });
        expect(result.features.featureIds).toContain('ext.emissiveStrength');
    });

    it('minimum 0：负值告警并 clamp', () => {
        const result = parse({
            extensions: { KHR_materials_emissive_strength: { emissiveStrength: -1 } },
        });
        expect(
            (
                result.description.extensions['KHR_materials_emissive_strength'] as {
                    emissiveStrength: number;
                }
            ).emissiveStrength,
        ).toBe(0);
        expect(codesOf(result.diagnostics)).toContain(E_GltfDiagnosticCode.E_SCHEMA_INVALID);
    });

    it('与 unlit 互斥：used 命中忽略 strength 并告警', () => {
        const result = parse({
            extensions: {
                KHR_materials_unlit: {},
                KHR_materials_emissive_strength: { emissiveStrength: 3 },
            },
        });
        expect(result.description.extensions['KHR_materials_emissive_strength']).toBeUndefined();
        expect(codesOf(result.diagnostics)).toContain(E_GltfDiagnosticCode.E_EXTENSION_CONFLICT);
    });
});

describe('A4 · KHR_materials_unlit（批 A / O2）', () => {
    it('shadingModel=unlit，保留 baseColor/COLOR_0/alpha/doubleSided，清空其余 lobe', () => {
        const result = parse(
            {
                extensions: { KHR_materials_unlit: {} },
                pbrMetallicRoughness: {
                    baseColorFactor: [0.5, 0.5, 0.5, 1],
                    baseColorTexture: { index: 0 },
                    metallicRoughnessTexture: { index: 0 },
                },
                normalTexture: { index: 0 },
                emissiveFactor: [1, 1, 1],
                alphaMode: 'MASK',
                doubleSided: true,
            },
            {},
            { attributes: { COLOR_0: 0 } },
        );
        expect(result.description.shadingModel).toBe('unlit');
        expect(result.description.pbrMetallicRoughness.baseColorFactor).toEqual([0.5, 0.5, 0.5, 1]);
        expect(result.description.pbrMetallicRoughness.baseColorTexture).not.toBeNull();
        expect(result.description.doubleSided).toBe(true);
        expect(result.description.alphaMode).toBe('MASK');
        expect(result.description.vertexColor.enabled).toBe(true);
        expect(result.description.pbrMetallicRoughness.metallicRoughnessTexture).toBeNull();
        expect(result.description.normalTexture).toBeNull();
        expect(result.description.emissiveFactor).toEqual([0, 0, 0]);
        expect(result.features.featureIds).toContain('ext.unlit');
        expect(result.features.featureIds).not.toContain('ext.clearcoat');
    });

    it('unlit 与批 B lobe 同现 → E_EXTENSION_CONFLICT 告警，绝不静默清位', () => {
        const result = parse({
            extensions: {
                KHR_materials_unlit: {},
                KHR_materials_clearcoat: { clearcoatFactor: 1 },
                KHR_materials_volume: { thicknessFactor: 0.2 },
            },
        });
        expect(result.description.extensions['KHR_materials_clearcoat']).toBeUndefined();
        expect(result.description.extensions['KHR_materials_volume']).toBeUndefined();
        expect(codesOf(result.diagnostics)).toContain(E_GltfDiagnosticCode.E_EXTENSION_CONFLICT);
    });
});

describe('A4 · 核心规范路径（RFC-01 §2.4）', () => {
    it('COLOR_0 → vertexColor.enabled + core.vertexColor bit', () => {
        const result = parse({}, {}, { attributes: { COLOR_0: 0 } });
        expect(result.description.vertexColor.enabled).toBe(true);
        expect(result.features.featureIds).toContain('core.vertexColor');
    });

    it('morph NORMAL/TANGENT（VEC3）→ geo 位', () => {
        const result = parse(
            {},
            {},
            {
                attributes: {},
                targets: [{ POSITION: 0, NORMAL: 1, TANGENT: 2 }],
                weights: [0.5],
            },
        );
        expect(result.features.featureIds).toEqual(
            expect.arrayContaining(['geo.morphPosition', 'geo.morphNormal', 'geo.morphTangent']),
        );
    });

    it('JOINTS_0 + WEIGHTS_0 成对 → geo.skinJoints0；单独 JOINTS 不置位', () => {
        const paired = parse({}, {}, { attributes: { JOINTS_0: 0, WEIGHTS_0: 1 } });
        expect(paired.features.featureIds).toContain('geo.skinJoints0');
        const single = parse({}, {}, { attributes: { JOINTS_0: 0 } });
        expect(single.features.featureIds).not.toContain('geo.skinJoints0');
    });

    it('JOINTS_1 + WEIGHTS_1 成对 → geo.skinJoints1Plus；缺 WEIGHTS 不置位', () => {
        const paired = parse({}, {}, { attributes: { JOINTS_1: 0, WEIGHTS_1: 1 } });
        expect(paired.features.featureIds).toContain('geo.skinJoints1Plus');
        const single = parse({}, {}, { attributes: { JOINTS_1: 0 } });
        expect(single.features.featureIds).not.toContain('geo.skinJoints1Plus');
    });

    it('node.camera → scene.camera bit', () => {
        const gltf = makeGltf({ materials: [{}] });
        const result = parseGltfMaterial({
            gltf,
            materialIndex: 0,
            primitive: EMPTY_PRIMITIVE,
            node: { camera: 0 },
        });
        expect(result.features.featureIds).toContain('scene.camera');
    });

    it('KHR_lights_punctual 顶层 lights → ext.lightsPunctual 场景级 bit', () => {
        const gltf = makeGltf({
            materials: [{}],
            extensions: { KHR_lights_punctual: { lights: [{ type: 'point' }] } },
        });
        const result = parseGltfMaterial({ gltf, materialIndex: 0, primitive: EMPTY_PRIMITIVE });
        expect(result.features.featureIds).toContain('ext.lightsPunctual');
    });
});

describe('A4 · 批 B 扩展（O2 逐项）', () => {
    it('specular：默认 specularFactor=1 / specularColorFactor=[1,1,1]', () => {
        const result = parse({ extensions: { KHR_materials_specular: {} } });
        expect(result.description.extensions['KHR_materials_specular']).toEqual({
            specularFactor: 1,
            specularTexture: null,
            specularColorFactor: [1, 1, 1],
            specularColorTexture: null,
        });
        expect(result.features.featureIds).toContain('ext.specular');
    });

    it('specular：两张 textureInfo 规范化为 TextureRef（A 线性 / RGB sRGB）', () => {
        const result = parse({
            extensions: {
                KHR_materials_specular: {
                    specularTexture: { index: 0 },
                    specularColorTexture: { index: 0 },
                },
            },
        });
        const block = result.description.extensions['KHR_materials_specular'] as {
            specularTexture: { channels: string; colorSpace: string } | null;
            specularColorTexture: { channels: string; colorSpace: string } | null;
        };
        expect(block.specularTexture).toMatchObject({ channels: 'a-linear', colorSpace: 'linear' });
        expect(block.specularColorTexture).toMatchObject({
            channels: 'rgb-srgb',
            colorSpace: 'srgb',
        });
    });

    it('clearcoat：三张 textureInfo 规范化为 TextureRef（R/G/RGB 线性，normal 默认 scale=1）', () => {
        const result = parse({
            extensions: {
                KHR_materials_clearcoat: {
                    clearcoatFactor: 1,
                    clearcoatTexture: { index: 0 },
                    clearcoatRoughnessTexture: { index: 0 },
                    clearcoatNormalTexture: { index: 0 },
                },
            },
        });
        const block = result.description.extensions['KHR_materials_clearcoat'] as {
            clearcoatTexture: { channels: string; colorSpace: string } | null;
            clearcoatRoughnessTexture: { channels: string; colorSpace: string } | null;
            clearcoatNormalTexture: { channels: string; colorSpace: string; scale?: number } | null;
        };
        expect(block.clearcoatTexture).toMatchObject({
            channels: 'r-linear',
            colorSpace: 'linear',
        });
        expect(block.clearcoatRoughnessTexture).toMatchObject({
            channels: 'g-linear',
            colorSpace: 'linear',
        });
        expect(block.clearcoatNormalTexture).toMatchObject({
            channels: 'rgb-linear',
            colorSpace: 'linear',
            scale: 1,
        });
    });

    it('ior：默认 1.5；ior=0 为 spec-gloss 兼容模式', () => {
        const def = parse({ extensions: { KHR_materials_ior: {} } });
        expect((def.description.extensions['KHR_materials_ior'] as { ior: number }).ior).toBe(1.5);
        const compat = parse({ extensions: { KHR_materials_ior: { ior: 0 } } });
        expect(compat.description.extensions['KHR_materials_ior']).toEqual({
            ior: 0,
            compatibilityMode: true,
        });
        expect(compat.features.featureIds).toContain('ext.ior');
    });

    it('ior 非法值（0<ior<1）告警 + 回退 1.5', () => {
        const result = parse({ extensions: { KHR_materials_ior: { ior: 0.5 } } });
        expect((result.description.extensions['KHR_materials_ior'] as { ior: number }).ior).toBe(
            1.5,
        );
        expect(codesOf(result.diagnostics)).toContain(E_GltfDiagnosticCode.E_SCHEMA_INVALID);
    });

    it('clearcoat：factor=0 关闭整层；factor>0 走 R/G 通道字段', () => {
        const off = parse({ extensions: { KHR_materials_clearcoat: { clearcoatFactor: 0 } } });
        expect(
            (off.description.extensions['KHR_materials_clearcoat'] as { clearcoatFactor: number })
                .clearcoatFactor,
        ).toBe(0);
        const on = parse({
            extensions: {
                KHR_materials_clearcoat: { clearcoatFactor: 0.8, clearcoatRoughnessFactor: 0.1 },
            },
        });
        expect(
            (on.description.extensions['KHR_materials_clearcoat'] as { clearcoatFactor: number })
                .clearcoatFactor,
        ).toBe(0.8);
        expect(on.features.featureIds).toContain('ext.clearcoat');
    });

    it('sheen：默认 colorFactor=[0,0,0]（关闭整层）', () => {
        const result = parse({ extensions: { KHR_materials_sheen: {} } });
        expect(
            (result.description.extensions['KHR_materials_sheen'] as { sheenColorFactor: number[] })
                .sheenColorFactor,
        ).toEqual([0, 0, 0]);
        expect(result.features.featureIds).toContain('ext.sheen');
    });

    it('iridescence：默认 ior=1.3 / min=100 / max=400；min>max 允许', () => {
        const def = parse({ extensions: { KHR_materials_iridescence: {} } });
        expect(def.description.extensions['KHR_materials_iridescence']).toMatchObject({
            iridescenceIor: 1.3,
            iridescenceThicknessMinimum: 100,
            iridescenceThicknessMaximum: 400,
        });
        const inverted = parse({
            extensions: {
                KHR_materials_iridescence: {
                    iridescenceThicknessMinimum: 500,
                    iridescenceThicknessMaximum: 100,
                },
            },
        });
        expect(inverted.description.extensions['KHR_materials_iridescence']).toMatchObject({
            iridescenceThicknessMinimum: 500,
            iridescenceThicknessMaximum: 100,
        });
    });

    it('iridescence：两张 textureInfo 规范化为 TextureRef（factor R / thickness G，均线性）', () => {
        const result = parse({
            extensions: {
                KHR_materials_iridescence: {
                    iridescenceFactor: 1,
                    iridescenceTexture: { index: 0 },
                    iridescenceThicknessTexture: { index: 0 },
                },
            },
        });
        const block = result.description.extensions['KHR_materials_iridescence'] as {
            iridescenceTexture: { channels: string; colorSpace: string } | null;
            iridescenceThicknessTexture: { channels: string; colorSpace: string } | null;
        };
        expect(block.iridescenceTexture).toMatchObject({
            channels: 'r-linear',
            colorSpace: 'linear',
        });
        expect(block.iridescenceThicknessTexture).toMatchObject({
            channels: 'g-linear',
            colorSpace: 'linear',
        });
    });

    it('anisotropy：默认 strength=0 / rotation=0', () => {
        const result = parse({ extensions: { KHR_materials_anisotropy: {} } });
        expect(result.description.extensions['KHR_materials_anisotropy']).toEqual({
            anisotropyStrength: 0,
            anisotropyRotation: 0,
            anisotropyTexture: null,
        });
        expect(result.features.featureIds).toContain('ext.anisotropy');
    });

    it('transmission：默认 factor=0；不复用 alphaMode', () => {
        const result = parse({
            alphaMode: 'OPAQUE',
            extensions: { KHR_materials_transmission: { transmissionFactor: 0.5 } },
        });
        expect(
            (
                result.description.extensions['KHR_materials_transmission'] as {
                    transmissionFactor: number;
                }
            ).transmissionFactor,
        ).toBe(0.5);
        expect(result.description.alphaMode).toBe('OPAQUE');
        expect(result.features.featureIds).toContain('ext.transmission');
    });

    it('volume：无透射只置位并告警，不推断透射', () => {
        const result = parse({ extensions: { KHR_materials_volume: { thicknessFactor: 0.1 } } });
        expect(result.features.featureIds).toContain('ext.volume');
        expect(result.features.featureIds).not.toContain('ext.transmission');
        expect(codesOf(result.diagnostics)).toContain(E_GltfDiagnosticCode.E_SCHEMA_INVALID);
    });

    it('S9-1-d：dispersion / diffuse_transmission 注册 handler 并产出 featureId', () => {
        const dispersion = parse({
            extensions: {
                KHR_materials_transmission: { transmissionFactor: 1 },
                KHR_materials_dispersion: { dispersion: 0.5 },
            },
        });
        expect(dispersion.features.featureIds).toContain('ext.dispersion');
        expect(
            (
                dispersion.description.extensions['KHR_materials_dispersion'] as {
                    dispersion: number;
                }
            ).dispersion,
        ).toBe(0.5);

        const diffuse = parse({
            extensions: {
                KHR_materials_diffuse_transmission: {
                    diffuseTransmissionFactor: 0.4,
                    diffuseTransmissionColorFactor: [0.8, 0.6, 0.5],
                },
            },
        });
        expect(diffuse.features.featureIds).toContain('ext.diffuseTransmission');
        expect(
            (
                diffuse.description.extensions['KHR_materials_diffuse_transmission'] as {
                    diffuseTransmissionFactor: number;
                }
            ).diffuseTransmissionFactor,
        ).toBe(0.4);
    });

    it('volume：厚度贴图使用线性 G、独立 sampler 和 UV override', () => {
        const result = parse(
            {
                extensions: {
                    KHR_materials_transmission: { transmissionFactor: 1 },
                    KHR_materials_volume: {
                        thicknessFactor: 0.75,
                        thicknessTexture: {
                            index: 0,
                            extensions: { KHR_texture_transform: { texCoord: 1 } },
                        },
                    },
                },
            },
            { textures: [{ source: 0, sampler: 0 }], samplers: [{ wrapS: 33071 }] },
        );
        expect(result.description.extensions['KHR_materials_volume']).toMatchObject({
            thicknessFactor: 0.75,
            attenuationDistance: null,
            attenuationColor: [1, 1, 1],
            thicknessTexture: {
                index: 0,
                texCoord: 0,
                channels: 'g-linear',
                colorSpace: 'linear',
                transform: { texCoordOverride: 1 },
                sampler: { wrapS: 33071, wrapT: 10497 },
            },
        });
        expect(result.features.featureIds).toContain('core.texCoord1Plus');
    });
});

describe('A4 · handler 注册边界（RFC-01 §2.6.3）', () => {
    it('自定义 handler 只需注册即可新增扩展消费，不新增第二条消费路径', () => {
        // 新增扩展须同时分配 feature 位（RFC-01 §2.6.3）；本例复用已注册位验证注册机制本身。
        const custom: I_GltfExtensionHandler = {
            name: 'EXT_custom',
            status: 'supported',
            consumesAt: ['material'],
            dependencies: [],
            conflicts: [],
            read: () => ({ block: { ok: true }, features: ['ext.textureTransform'] }),
        };
        const registry = new Map<string, I_GltfExtensionHandler>();
        registry.set('EXT_custom', custom);
        const result = new GltfMaterialParser({ extensionRegistry: registry }).parse({
            gltf: makeGltf({ materials: [{ extensions: { EXT_custom: {} } }] }),
            materialIndex: 0,
            primitive: EMPTY_PRIMITIVE,
        } as IV_GltfMaterialParseInput);
        expect(result.description.extensions['EXT_custom']).toEqual({ ok: true });
    });

    it('未注册扩展不静默消费：产出 deferred/unknown 告警', () => {
        // S9-1-d：dispersion 已注册 handler，改用仍无 handler 的 retroreflection。
        const result = parse({ extensions: { KHR_materials_retroreflection: {} } });
        expect(result.description.extensions['KHR_materials_retroreflection']).toBeUndefined();
        expect(codesOf(result.diagnostics)).toContain(
            E_GltfDiagnosticCode.W_DEFERRED_USED_EXTENSION,
        );
    });
});
