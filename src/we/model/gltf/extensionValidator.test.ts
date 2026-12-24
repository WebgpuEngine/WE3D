import { describe, it, expect } from 'vitest';
import type { GLTF } from '@gltf-transform/core';
import {
    ExtensionValidator,
    validateGltfExtensions,
    createS2ExtensionSupportSet,
    E_GltfDiagnosticCode,
    E_GltfDiagnosticSeverity,
    type T_GltfExtensionSupportSet,
} from './extensionValidator';

function makeGltf(patch: Record<string, unknown> = {}): GLTF.IGLTF {
    return { asset: { version: '2.0' }, ...patch } as GLTF.IGLTF;
}

const SUPPORT = createS2ExtensionSupportSet();

function codesOf(diagnostics: Array<{ code: E_GltfDiagnosticCode }>): E_GltfDiagnosticCode[] {
    return diagnostics.map((item) => item.code);
}

describe('A1 · ExtensionValidator 全层级 extensions 遍历（RFC-04 §1.2）', () => {
    it('收集根/scene/node/mesh/primitive/material/textureInfo 各层 extensions', () => {
        const gltf = makeGltf({
            extensionsUsed: ['KHR_texture_transform', 'KHR_materials_unlit'],
            extensions: { EXT_custom_root: {} },
            scenes: [{ extensions: { EXT_custom_scene: {} } }],
            nodes: [{ extensions: { KHR_lights_punctual: { light: 0 } } }],
            meshes: [
                {
                    primitives: [
                        {
                            extensions: { EXT_custom_primitive: {} },
                            material: 0,
                        },
                    ],
                },
            ],
            materials: [
                {
                    extensions: {
                        KHR_materials_unlit: {},
                        KHR_materials_clearcoat: { clearcoatFactor: 1 },
                    },
                    pbrMetallicRoughness: {
                        baseColorTexture: { index: 0, extensions: { KHR_texture_transform: {} } },
                        extensions: { EXT_custom_pbr: {} },
                    },
                },
            ],
            textures: [{ extensions: { EXT_custom_texture: {} } }],
        });
        const result = new ExtensionValidator({ support: SUPPORT }).validate(gltf);
        const observed = result.observation.observed;
        expect(observed).toContain('EXT_custom_root');
        expect(observed).toContain('EXT_custom_scene');
        expect(observed).toContain('KHR_lights_punctual');
        expect(observed).toContain('EXT_custom_primitive');
        expect(observed).toContain('KHR_materials_unlit');
        expect(observed).toContain('KHR_texture_transform');
        expect(observed).toContain('EXT_custom_pbr');
        expect(observed).toContain('EXT_custom_texture');
        expect(result.observation.observedPaths['KHR_texture_transform']).toContain(
            'baseColorTexture',
        );
    });

    it('嵌套 extensions 对象内部的 extensions 键也能收集（深度遍历）', () => {
        const gltf = makeGltf({
            extensions: {
                EXT_outer: {
                    nested: { extensions: { EXT_inner: {} } },
                },
            },
        });
        const result = validateGltfExtensions(gltf);
        expect(result.observation.observed).toContain('EXT_outer');
        expect(result.observation.observed).toContain('EXT_inner');
    });

    it('数组各层（animations/cameras/skins/accessors/bufferViews/images）均覆盖', () => {
        const gltf = makeGltf({
            animations: [{ extensions: { EXT_anim: {} }, channels: [], samplers: [] }],
            cameras: [{ type: 'perspective', extensions: { EXT_cam: {} } }],
            skins: [{ joints: [0], extensions: { EXT_skin: {} } }],
            accessors: [
                { componentType: 5126, count: 1, type: 'VEC3', extensions: { EXT_acc: {} } },
            ],
            bufferViews: [{ buffer: 0, byteLength: 1, extensions: { EXT_bv: {} } }],
            images: [{ uri: 'x.png', extensions: { EXT_img: {} } }],
        });
        const result = validateGltfExtensions(gltf);
        for (const name of ['EXT_anim', 'EXT_cam', 'EXT_skin', 'EXT_acc', 'EXT_bv', 'EXT_img']) {
            expect(result.observation.observed).toContain(name);
        }
    });
});

describe('A1 · required ⊆ used 硬校验（O1 §5.17）', () => {
    it('required ⊄ used → E_REQUIRED_NOT_IN_USED，拒载优先于视觉 fallback', () => {
        const result = validateGltfExtensions(
            makeGltf({
                extensionsUsed: ['KHR_materials_unlit'],
                extensionsRequired: ['KHR_materials_clearcoat'],
                materials: [{ extensions: { KHR_materials_clearcoat: {} } }],
            }),
        );
        expect(result.accepted).toBe(false);
        expect(codesOf(result.diagnostics)).toContain(E_GltfDiagnosticCode.E_REQUIRED_NOT_IN_USED);
        expect(
            result.diagnostics.find((d) => d.code === E_GltfDiagnosticCode.E_REQUIRED_NOT_IN_USED)
                ?.fallback,
        ).toBe('reject-load');
    });

    it('required ⊆ used 且支持 → 通过', () => {
        const result = validateGltfExtensions(
            makeGltf({
                extensionsUsed: ['KHR_materials_unlit'],
                extensionsRequired: ['KHR_materials_unlit'],
                materials: [{ extensions: { KHR_materials_unlit: {} } }],
            }),
        );
        expect(result.accepted).toBe(true);
        expect(result.diagnostics).toHaveLength(0);
    });

    it('对象树出现但未列入 extensionsUsed → E_SCHEMA_INVALID，拒载', () => {
        const result = validateGltfExtensions(
            makeGltf({ materials: [{ extensions: { KHR_materials_clearcoat: {} } }] }),
        );
        expect(result.accepted).toBe(false);
        expect(codesOf(result.diagnostics)).toContain(E_GltfDiagnosticCode.E_SCHEMA_INVALID);
        expect(
            result.diagnostics.find((d) => d.code === E_GltfDiagnosticCode.E_SCHEMA_INVALID)
                ?.fallback,
        ).toBe('reject-load');
    });
});

describe('A1 · 互斥扩展冲突（RFC-01 §1.4 / RFC-04 §1.4）', () => {
    it('required 同时声明 unlit 与批 B lobe → E_EXTENSION_CONFLICT 拒载', () => {
        const result = validateGltfExtensions(
            makeGltf({
                extensionsUsed: ['KHR_materials_unlit', 'KHR_materials_clearcoat'],
                extensionsRequired: ['KHR_materials_unlit', 'KHR_materials_clearcoat'],
                materials: [{ extensions: { KHR_materials_unlit: {} } }],
                textures: [{ extensions: { KHR_materials_clearcoat: {} } }],
            }),
        );
        expect(result.accepted).toBe(false);
        expect(codesOf(result.diagnostics)).toContain(E_GltfDiagnosticCode.E_EXTENSION_CONFLICT);
        expect(
            result.diagnostics.find((d) => d.code === E_GltfDiagnosticCode.E_EXTENSION_CONFLICT)
                ?.fallback,
        ).toBe('reject-load');
    });

    it('仅 used 同现不拒载，交给解析器按优先级告警忽略', () => {
        const result = validateGltfExtensions(
            makeGltf({
                extensionsUsed: ['KHR_materials_unlit', 'KHR_materials_clearcoat'],
                materials: [
                    {
                        extensions: {
                            KHR_materials_unlit: {},
                            KHR_materials_clearcoat: {},
                        },
                    },
                ],
            }),
        );
        expect(result.accepted).toBe(true);
        expect(codesOf(result.diagnostics)).not.toContain(
            E_GltfDiagnosticCode.E_EXTENSION_CONFLICT,
        );
    });
});

describe('A1 · required 命中 deferred/unknown 拒载（RFC-04 §1.3 / P8）', () => {
    it('required 命中 deferred → E_REQUIRED_UNSUPPORTED', () => {
        // S9-2-b：variants 已转 supported，改用仍 deferred 的 retroreflection。
        const result = validateGltfExtensions(
            makeGltf({
                extensionsUsed: ['KHR_materials_retroreflection'],
                extensionsRequired: ['KHR_materials_retroreflection'],
                materials: [{ extensions: { KHR_materials_retroreflection: {} } }],
            }),
        );
        expect(result.accepted).toBe(false);
        expect(codesOf(result.diagnostics)).toContain(E_GltfDiagnosticCode.E_REQUIRED_UNSUPPORTED);
    });

    it('required 命中未注册扩展 → E_REQUIRED_UNSUPPORTED（unknown 状态）', () => {
        const result = validateGltfExtensions(
            makeGltf({
                extensionsUsed: ['EXT_brand_new'],
                extensionsRequired: ['EXT_brand_new'],
                extensions: { EXT_brand_new: {} },
            }),
        );
        expect(result.accepted).toBe(false);
        expect(codesOf(result.diagnostics)).toContain(E_GltfDiagnosticCode.E_REQUIRED_UNSUPPORTED);
    });

    it('required 命中 archived spec-gloss → 拒载', () => {
        const result = validateGltfExtensions(
            makeGltf({
                extensionsUsed: ['KHR_materials_pbrSpecularGlossiness'],
                extensionsRequired: ['KHR_materials_pbrSpecularGlossiness'],
                materials: [{ extensions: { KHR_materials_pbrSpecularGlossiness: {} } }],
            }),
        );
        expect(result.accepted).toBe(false);
        expect(codesOf(result.diagnostics)).toContain(E_GltfDiagnosticCode.E_REQUIRED_UNSUPPORTED);
    });
});

describe('A1 · used 命中 deferred/unknown 告警（RFC-04 §1.3）', () => {
    it('used 未注册 → W_UNKNOWN_USED_EXTENSION，仍接受加载', () => {
        const result = validateGltfExtensions(
            makeGltf({ extensionsUsed: ['EXT_brand_new'], extensions: { EXT_brand_new: {} } }),
        );
        expect(result.accepted).toBe(true);
        expect(codesOf(result.diagnostics)).toContain(
            E_GltfDiagnosticCode.W_UNKNOWN_USED_EXTENSION,
        );
        expect(result.diagnostics[0].fallback).toBe('ignore-extension');
    });

    it('used deferred → W_DEFERRED_USED_EXTENSION', () => {
        // S9-1-d：dispersion 已转 supported，改用仍 deferred 的 retroreflection（Q3=B Unsupported）。
        const result = validateGltfExtensions(
            makeGltf({
                extensionsUsed: ['KHR_materials_retroreflection'],
                materials: [{ extensions: { KHR_materials_retroreflection: {} } }],
            }),
        );
        expect(result.accepted).toBe(true);
        expect(codesOf(result.diagnostics)).toContain(
            E_GltfDiagnosticCode.W_DEFERRED_USED_EXTENSION,
        );
    });

    it('required 声明但对象树未出现 → W_REQUIRED_DECLARED_UNUSED', () => {
        const result = validateGltfExtensions(
            makeGltf({
                extensionsUsed: ['KHR_materials_unlit'],
                extensionsRequired: ['KHR_materials_unlit'],
            }),
        );
        expect(result.accepted).toBe(true);
        expect(codesOf(result.diagnostics)).toContain(
            E_GltfDiagnosticCode.W_REQUIRED_DECLARED_UNUSED,
        );
    });
});

describe('A1 · schema 非法与 OpenPBR 告警', () => {
    it('extensionsUsed 非数组 → E_SCHEMA_INVALID', () => {
        const result = validateGltfExtensions(makeGltf({ extensionsUsed: 'KHR_materials_unlit' }));
        expect(result.accepted).toBe(false);
        expect(codesOf(result.diagnostics)).toContain(E_GltfDiagnosticCode.E_SCHEMA_INVALID);
    });

    it('extensionsRequired 重复元素 → E_SCHEMA_INVALID', () => {
        const result = validateGltfExtensions(
            makeGltf({
                extensionsUsed: ['KHR_materials_unlit'],
                extensionsRequired: ['KHR_materials_unlit', 'KHR_materials_unlit'],
            }),
        );
        expect(codesOf(result.diagnostics)).toContain(E_GltfDiagnosticCode.E_SCHEMA_INVALID);
    });

    it('OpenPBR 命名空间 → W_OPENPBR_IGNORED', () => {
        const result = validateGltfExtensions(
            makeGltf({
                extensionsUsed: ['openpbr.surface'],
                extensions: { 'openpbr.surface': {} },
            }),
        );
        expect(result.accepted).toBe(true);
        expect(codesOf(result.diagnostics)).toContain(E_GltfDiagnosticCode.W_OPENPBR_IGNORED);
    });
});

describe('A1 · 支持集合与接口一致性', () => {
    it('默认 S2 支持集合覆盖批 A 4 项 + 批 B 8 项 + 存量 4 项', () => {
        const support: T_GltfExtensionSupportSet = SUPPORT;
        for (const name of [
            'KHR_texture_transform',
            'KHR_materials_emissive_strength',
            'KHR_materials_unlit',
            'KHR_lights_punctual',
            'KHR_materials_anisotropy',
            'KHR_materials_clearcoat',
            'KHR_materials_sheen',
            'KHR_materials_iridescence',
            'KHR_materials_specular',
            'KHR_materials_ior',
            'KHR_materials_transmission',
            'KHR_materials_volume',
            // S9-1-a：节点类扩展由 deferred 转 supported。
            'KHR_node_visibility',
            'KHR_node_hoverability',
            'KHR_node_selectability',
        ]) {
            expect(support[name]).toBe('supported');
        }
        expect(support['KHR_draco_mesh_compression']).toBe('supported');
        // S9-1-d：diffuse_transmission / dispersion 转 supported（Q1=A）。
        expect(support['KHR_materials_dispersion']).toBe('supported');
        expect(support['KHR_materials_diffuse_transmission']).toBe('supported');
        // S9-1-d Q3=B：retroreflection 标 Unsupported（validator 仍 deferred，required 拒载）。
        expect(support['KHR_materials_retroreflection']).toBe('deferred');
        // S9-2-b：variants 转 supported（加载期选择）。
        expect(support['KHR_materials_variants']).toBe('supported');
    });

    it('S9-1-a：节点三兄弟 required 可加载、used 不再告警', () => {
        for (const name of [
            'KHR_node_visibility',
            'KHR_node_hoverability',
            'KHR_node_selectability',
        ]) {
            const required = validateGltfExtensions(
                makeGltf({
                    extensionsUsed: [name],
                    extensionsRequired: [name],
                    nodes: [{ extensions: { [name]: {} } }],
                }),
            );
            expect(required.accepted).toBe(true);
            expect(codesOf(required.diagnostics)).not.toContain(
                E_GltfDiagnosticCode.E_REQUIRED_UNSUPPORTED,
            );
            expect(codesOf(required.diagnostics)).not.toContain(
                E_GltfDiagnosticCode.W_DEFERRED_USED_EXTENSION,
            );
        }
    });

    it('自定义 support 集合可改变判定（依赖注入）', () => {
        const validator = new ExtensionValidator({ support: { EXT_custom: 'supported' } });
        const result = validator.validate(
            makeGltf({
                extensionsUsed: ['EXT_custom'],
                extensionsRequired: ['EXT_custom'],
                extensions: { EXT_custom: {} },
            }),
        );
        expect(result.accepted).toBe(true);
        expect(result.diagnostics).toHaveLength(0);
    });

    it('诊断 severity 与 code 一一对应（error 拒载 / warn 继续）', () => {
        const result = validateGltfExtensions(
            makeGltf({
                extensionsUsed: ['EXT_brand_new'],
                extensions: { EXT_brand_new: {} },
            }),
        );
        expect(result.diagnostics[0].severity).toBe(E_GltfDiagnosticSeverity.warn);
        expect(
            result.diagnostics.every((d) => typeof d.message === 'string' && d.path.length > 0),
        ).toBe(true);
    });
});
