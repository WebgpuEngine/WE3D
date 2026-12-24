import { describe, expect, it } from 'vitest';
import { E_materialTypeForBindGroup } from '../base';
import { createDefaultGltfMaterialDescription } from '../../../model/gltf/gltfMaterialParser';
import type {
    I_GltfTextureRef,
    I_NormalizedMaterialDescription,
} from '../../../model/gltf/gltfMaterialTypes';
import { GltfPBRMaterial } from './GltfPBRMaterial';

/** S6-4：与 GltfPBRMaterial.ts:70-83 的 V_GLTF_PBR_EXTRA_TEXTURE_SLOTS 顺序一致。 */
const V_S6_TEST_EXTRA_SLOTS = [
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
    'volumeThickness',
] as const;

/** S6-4：只覆盖 active 扩展槽列表，不触碰构造期纹理加载与 device。 */
function withActiveExtraSlots(
    material: GltfPBRMaterial,
    slots: readonly string[],
): GltfPBRMaterial {
    (material as unknown as { _activeExtraTextureSlots: string[] })._activeExtraTextureSlots = [
        ...slots,
    ];
    return material;
}

function makeMaterial(description: I_NormalizedMaterialDescription) {
    const material = Object.create(GltfPBRMaterial.prototype) as GltfPBRMaterial;
    const buffer = new ArrayBuffer(800);
    material.inputValues = { description };
    material.bindGroupNumber = 2;
    material.uniformPointer = {} as GltfPBRMaterial['uniformPointer'];
    material.scene = {
        pointers: { updatePointerWriteTime: () => undefined },
    } as unknown as GltfPBRMaterial['scene'];
    material.uniformArrayBufferViews = {
        baseColorFactor: new Float32Array(buffer, 0, 4),
        emissiveFactor: new Float32Array(buffer, 16, 4),
        mrAlpha: new Float32Array(buffer, 32, 4),
        featureMaskLow: new Uint32Array(buffer, 48, 1),
        featureMaskHigh: new Uint32Array(buffer, 52, 1),
        alphaMode: new Uint32Array(buffer, 56, 1),
        shadingModel: new Uint32Array(buffer, 60, 1),
        doubleSided: new Uint32Array(buffer, 64, 1),
        specularIor: new Float32Array(buffer, 80, 4),
        specularColor: new Float32Array(buffer, 96, 4),
        clearcoat: new Float32Array(buffer, 112, 4),
        sheen: new Float32Array(buffer, 128, 4),
        iridescence: new Float32Array(buffer, 144, 4),
        anisotropy: new Float32Array(buffer, 160, 4),
        transmission: new Float32Array(buffer, 176, 4),
        volume: new Float32Array(buffer, 192, 4),
        volumeColor: new Float32Array(buffer, 208, 4),
        uvBaseColor: new Float32Array(buffer, 224, 4),
        uvBaseColorExtra: new Float32Array(buffer, 240, 4),
        uvMetallicRoughness: new Float32Array(buffer, 256, 4),
        uvMetallicRoughnessExtra: new Float32Array(buffer, 272, 4),
        uvNormal: new Float32Array(buffer, 288, 4),
        uvNormalExtra: new Float32Array(buffer, 304, 4),
        uvOcclusion: new Float32Array(buffer, 320, 4),
        uvOcclusionExtra: new Float32Array(buffer, 336, 4),
        uvEmissive: new Float32Array(buffer, 352, 4),
        uvEmissiveExtra: new Float32Array(buffer, 368, 4),
        uvAnisotropy: new Float32Array(buffer, 384, 4),
        uvAnisotropyExtra: new Float32Array(buffer, 400, 4),
        uvSpecular: new Float32Array(buffer, 416, 4),
        uvSpecularExtra: new Float32Array(buffer, 432, 4),
        uvSpecularColor: new Float32Array(buffer, 448, 4),
        uvSpecularColorExtra: new Float32Array(buffer, 464, 4),
        uvTransmission: new Float32Array(buffer, 480, 4),
        uvTransmissionExtra: new Float32Array(buffer, 496, 4),
        uvClearcoat: new Float32Array(buffer, 512, 4),
        uvClearcoatExtra: new Float32Array(buffer, 528, 4),
        uvClearcoatRoughness: new Float32Array(buffer, 544, 4),
        uvClearcoatRoughnessExtra: new Float32Array(buffer, 560, 4),
        uvClearcoatNormal: new Float32Array(buffer, 576, 4),
        uvClearcoatNormalExtra: new Float32Array(buffer, 592, 4),
        uvSheenColor: new Float32Array(buffer, 608, 4),
        uvSheenColorExtra: new Float32Array(buffer, 624, 4),
        uvSheenRoughness: new Float32Array(buffer, 640, 4),
        uvSheenRoughnessExtra: new Float32Array(buffer, 656, 4),
        sheenFlags: new Uint32Array(buffer, 672, 1),
        uvIridescence: new Float32Array(buffer, 688, 4),
        uvIridescenceExtra: new Float32Array(buffer, 704, 4),
        uvIridescenceThickness: new Float32Array(buffer, 720, 4),
        uvIridescenceThicknessExtra: new Float32Array(buffer, 736, 4),
        iridescenceFlags: new Uint32Array(buffer, 752, 1),
        uvVolumeThickness: new Float32Array(buffer, 768, 4),
        uvVolumeThicknessExtra: new Float32Array(buffer, 784, 4),
    };
    return { material, buffer };
}

describe('S2-B3 · GltfPBRMaterial 规范化描述 → group(2) uniform', () => {
    it('P-07：transmission>0 走透明队列（getTransparent=true），OPAQUE/MASK 不变', () => {
        const transmissive = createDefaultGltfMaterialDescription();
        transmissive.extensions['KHR_materials_transmission'] = { transmissionFactor: 1 };
        const transmissiveMaterial = new GltfPBRMaterial({ description: transmissive });
        expect(transmissiveMaterial.getTransparent()).toBe(true);
        expect(transmissiveMaterial.requiresTransmissionBackdrop).toBe(true);

        const opaque = createDefaultGltfMaterialDescription();
        expect(new GltfPBRMaterial({ description: opaque }).getTransparent()).toBe(false);

        const masked = createDefaultGltfMaterialDescription();
        masked.alphaMode = 'MASK';
        expect(new GltfPBRMaterial({ description: masked }).getTransparent()).toBe(false);
    });

    it('core MR 因子与 featureMask 按 st_gltfPbr_Uniform 布局写入', () => {
        const description = createDefaultGltfMaterialDescription();
        description.pbrMetallicRoughness.baseColorFactor = [0.8, 0.6, 0.4, 0.9];
        description.pbrMetallicRoughness.metallicFactor = 0.2;
        description.pbrMetallicRoughness.roughnessFactor = 0.7;
        description.emissiveFactor = [0.1, 0.2, 0.3];
        description.featureMask = '0x0000000100130241';
        description.alphaMode = 'MASK';
        description.alphaCutoff = 0.25;
        description.extensions['KHR_materials_emissive_strength'] = { emissiveStrength: 2 };
        const { material, buffer } = makeMaterial(description);

        material.writeUniformBuffer();

        const floats = new Float32Array(buffer);
        const u32 = new Uint32Array(buffer);
        for (const [index, expected] of [0.8, 0.6, 0.4, 0.9].entries()) {
            expect(floats[index]).toBeCloseTo(expected, 6);
        }
        for (const [index, expected] of [0.1, 0.2, 0.3, 2].entries()) {
            expect(floats[4 + index]).toBeCloseTo(expected, 6);
        }
        for (const [index, expected] of [0.2, 0.7, 1, 0.25].entries()) {
            expect(floats[8 + index]).toBeCloseTo(expected, 6);
        }
        expect(u32[12]).toBe(0x00130241);
        expect(u32[13]).toBe(1);
        expect(u32[14]).toBe(1); // MASK
        expect(u32[15]).toBe(0); // pbr
    });

    it('S2-C1：group(2) 声明 common + gltfPbr uniform + 5 组 texture/sampler（binding2..11）', () => {
        const { material } = makeMaterial(createDefaultGltfMaterialDescription());
        const code = material.getGroupAndBindingString(E_materialTypeForBindGroup.opacityForward);
        expect(code).toContain('@group(2) @binding(0) var<uniform> u_common_base');
        expect(code).toContain('@group(2) @binding(1) var<uniform> u_gltfPbr_uniform');
        for (const slot of ['baseColor', 'metallicRoughness', 'normal', 'occlusion', 'emissive']) {
            expect(code).toContain(`var u_texture_${slot} : texture_2d<f32>`);
            expect(code).toContain(`var u_sampler_${slot} : sampler`);
        }
    });

    it('S6-4：12 个扩展纹理全激活时 binding 14..37 紧凑分配，前槽缺席时后续前移', () => {
        const description = createDefaultGltfMaterialDescription();

        const allSlots = withActiveExtraSlots(
            makeMaterial(description).material,
            V_S6_TEST_EXTRA_SLOTS,
        );
        const fullCode = allSlots.getGroupAndBindingString(
            E_materialTypeForBindGroup.opacityForward,
        );
        V_S6_TEST_EXTRA_SLOTS.forEach((slot, index) => {
            const textureBinding = 14 + index * 2;
            expect(fullCode).toContain(
                `@group(2) @binding(${textureBinding}) var u_texture_${slot} : texture_2d<f32>`,
            );
            expect(fullCode).toContain(
                `@group(2) @binding(${textureBinding + 1}) var u_sampler_${slot} : sampler`,
            );
        });

        const partialSlots = withActiveExtraSlots(makeMaterial(description).material, [
            'specularColor',
            'sheenColor',
            'volumeThickness',
        ]);
        const partialCode = partialSlots.getGroupAndBindingString(
            E_materialTypeForBindGroup.opacityForward,
        );
        expect(partialCode).toContain('@group(2) @binding(14) var u_texture_specularColor');
        expect(partialCode).toContain('@group(2) @binding(16) var u_texture_sheenColor');
        expect(partialCode).toContain('@group(2) @binding(18) var u_texture_volumeThickness');
        expect(partialCode).not.toContain('u_texture_anisotropy');
        expect(partialCode).not.toContain('@group(2) @binding(20)');
    });

    it('S2-C1：KHR_texture_transform 的 T·R·S 参数与 texCoord 写入 uv 槽', () => {
        const description = createDefaultGltfMaterialDescription();
        const transform = {
            offset: [0.25, 0.5] as [number, number],
            rotation: Math.PI / 2,
            scale: [2, 3] as [number, number],
            texCoordOverride: 1,
        };
        description.pbrMetallicRoughness.baseColorTexture = {
            index: 0,
            texCoord: 0,
            channels: 'rgb-srgb+a-linear',
            colorSpace: 'mixed:srgb-rgb,linear-a',
            sampler: { wrapS: null, wrapT: null, magFilter: null, minFilter: null },
            transform,
            sourceStatus: 'ok',
        };
        description.featureMask = '0x0000000000000241'; // core.baseColorTexture + texCoord1Plus + textureTransform
        const { material, buffer } = makeMaterial(description);
        material.writeUniformBuffer();
        const f = new Float32Array(buffer);
        expect(f[56]).toBeCloseTo(0.25, 6); // uvBaseColor.offset.x @224
        expect(f[57]).toBeCloseTo(0.5, 6); // uvBaseColor.offset.y
        expect(f[58]).toBeCloseTo(2, 6); // scale.x
        expect(f[59]).toBeCloseTo(3, 6); // scale.y
        expect(f[60]).toBeCloseTo(Math.cos(Math.PI / 2), 6); // uvExtra.cos @240
        expect(f[61]).toBeCloseTo(Math.sin(Math.PI / 2), 6); // uvExtra.sin
        expect(f[62]).toBeCloseTo(1, 6); // texCoordOverride
        expect(f[63]).toBeCloseTo(1, 6); // semanticValue=1
    });

    it('S2-D1/D2/D3：批 B 8 项参数按 224 B 布局写入（float 槽）', () => {
        const description = createDefaultGltfMaterialDescription();
        description.extensions['KHR_materials_specular'] = {
            specularFactor: 0.7,
            specularColorFactor: [0.8, 0.6, 0.4],
        };
        description.extensions['KHR_materials_ior'] = { ior: 0, compatibilityMode: true };
        description.extensions['KHR_materials_clearcoat'] = {
            clearcoatFactor: 0.5,
            clearcoatRoughnessFactor: 0.2,
        };
        description.extensions['KHR_materials_sheen'] = {
            sheenColorFactor: [0.1, 0.2, 0.3],
            sheenRoughnessFactor: 0.4,
        };
        description.extensions['KHR_materials_iridescence'] = {
            iridescenceFactor: 0.6,
            iridescenceIor: 1.4,
            iridescenceThicknessMinimum: 120,
            iridescenceThicknessMaximum: 480,
        };
        description.extensions['KHR_materials_anisotropy'] = {
            anisotropyStrength: 0.8,
            anisotropyRotation: 0.25,
        };
        description.extensions['KHR_materials_transmission'] = { transmissionFactor: 0.9 };
        description.extensions['KHR_materials_volume'] = {
            thicknessFactor: 1.5,
            attenuationDistance: 3,
            attenuationColor: [0.4, 0.5, 0.6],
        };
        const { material, buffer } = makeMaterial(description);

        material.writeUniformBuffer();

        const f = new Float32Array(buffer);
        const slot = (byteOffset: number) => byteOffset / 4;
        // specularIor @80 / specularColor @96
        expect(f[slot(80)]).toBeCloseTo(0.7, 6);
        expect(f[slot(84)]).toBeCloseTo(0, 6);
        expect(f[slot(88)]).toBeCloseTo(1, 6);
        expect(f[slot(96)]).toBeCloseTo(0.8, 6);
        expect(f[slot(100)]).toBeCloseTo(0.6, 6);
        expect(f[slot(104)]).toBeCloseTo(0.4, 6);
        // clearcoat @112 / sheen @128
        expect(f[slot(112)]).toBeCloseTo(0.5, 6);
        expect(f[slot(116)]).toBeCloseTo(0.2, 6);
        expect(f[slot(128)]).toBeCloseTo(0.1, 6);
        expect(f[slot(132)]).toBeCloseTo(0.2, 6);
        expect(f[slot(136)]).toBeCloseTo(0.3, 6);
        expect(f[slot(140)]).toBeCloseTo(0.4, 6);
        // iridescence @144 / anisotropy @160
        expect(f[slot(144)]).toBeCloseTo(0.6, 6);
        expect(f[slot(148)]).toBeCloseTo(1.4, 6);
        expect(f[slot(152)]).toBeCloseTo(120, 6);
        expect(f[slot(156)]).toBeCloseTo(480, 6);
        expect(f[slot(160)]).toBeCloseTo(0.8, 6);
        expect(f[slot(164)]).toBeCloseTo(0.25, 6);
        // transmission @176 / volume @192 / volumeColor @208
        expect(f[slot(176)]).toBeCloseTo(0.9, 6);
        expect(f[slot(192)]).toBeCloseTo(1.5, 6);
        expect(f[slot(196)]).toBeCloseTo(3, 6);
        expect(f[slot(208)]).toBeCloseTo(0.4, 6);
        expect(f[slot(212)]).toBeCloseTo(0.5, 6);
        expect(f[slot(216)]).toBeCloseTo(0.6, 6);
    });

    it('P-02：ior 写入 specularIor.y/z 且 featureMask bit24 独立置位', () => {
        const description = createDefaultGltfMaterialDescription();
        const ior = { ior: 2.42, compatibilityMode: false };
        description.extensions['KHR_materials_ior'] = ior;
        description.featureMask = '0x0000000001000000'; // bit24 = ext.ior
        const { material, buffer } = makeMaterial(description);
        material.writeUniformBuffer();
        const f = new Float32Array(buffer);
        const u32 = new Uint32Array(buffer);
        const slot = (byteOffset: number) => byteOffset / 4;
        expect(f[slot(84)]).toBeCloseTo(2.42, 6); // specularIor.y = ior
        expect(f[slot(88)]).toBeCloseTo(0, 6); // specularIor.z = compatibilityMode
        expect(f[slot(92)]).toBe(0); // ior 无纹理：specularIor.w 纹理 flag 为 0
        expect(u32[12] & (1 << 24)).toBe(1 << 24); // bit24 独立置位

        ior.ior = Number.MAX_VALUE;
        material.writeUniformBuffer();
        expect(f[slot(84)]).toBe((2 - 2 ** -23) * 2 ** 127);
        expect(f[slot(88)]).toBe(0);
    });

    it('P-01：两张 specular 纹理的存在 flag 与 T·R·S 写入 416..479', () => {
        const description = createDefaultGltfMaterialDescription();
        const ref = (offsetX: number) => ({
            index: 1,
            texCoord: 0,
            channels: 'a-linear',
            colorSpace: 'linear',
            sampler: { wrapS: null, wrapT: null, magFilter: null, minFilter: null },
            transform: {
                offset: [offsetX, 0],
                rotation: 0,
                scale: [1, 1],
                texCoordOverride: null,
            },
            sourceStatus: 'ok',
        });
        description.extensions['KHR_materials_specular'] = {
            specularFactor: 1,
            specularColorFactor: [10, 10, 10],
            specularTexture: ref(0.25),
            specularColorTexture: ref(0.75),
        };
        const { material, buffer } = makeMaterial(description);
        material.writeUniformBuffer();
        const f = new Float32Array(buffer);
        const slot = (byteOffset: number) => byteOffset / 4;
        expect(f[slot(92)]).toBe(3); // specularIor.w: bit0 + bit1
        expect(f[slot(416)]).toBeCloseTo(0.25, 6); // uvSpecular.offset.x
        expect(f[slot(448)]).toBeCloseTo(0.75, 6); // uvSpecularColor.offset.x
        expect(f[slot(424)]).toBeCloseTo(1, 6); // scale.x 默认 1
        expect(f[slot(456)]).toBeCloseTo(1, 6);
    });

    it('无扩展时 9 个 vec4 槽使用 RFC 默认值，不改变核心 MR 语义', () => {
        const { material, buffer } = makeMaterial(createDefaultGltfMaterialDescription());
        material.writeUniformBuffer();
        const f = new Float32Array(buffer);
        expect(f[20]).toBeCloseTo(1, 6); // specularFactor
        expect(f[21]).toBeCloseTo(1.5, 6); // ior
        expect(f[22]).toBeCloseTo(0, 6); // compatibilityMode
        expect(f[24]).toBeCloseTo(1, 6); // specularColor.r
        expect(f[30]).toBeCloseTo(1, 6); // clearcoat.normalScale
        expect(f[44]).toBeCloseTo(0, 6); // transmission.factor
        expect(f[45]).toBeCloseTo(1, 6); // S6-3: transmission.y = IBL intensity 默认值
        expect(f[46]).toBeCloseTo(0, 6); // S6-3: transmission.z 恢复保留位
        expect(f[48]).toBeCloseTo(0, 6); // volume.thickness
        expect(f[52]).toBeCloseTo(1, 6); // volumeColor.r
    });

    it('S6-3：非 1 值 IBL 强度写入 transmission.y，旧 transmission.z 不再承载', () => {
        const { material, buffer } = makeMaterial(createDefaultGltfMaterialDescription());
        material.scene = {
            pointers: { updatePointerWriteTime: () => undefined },
            gltfPbrIblIntensity: 0.37,
        } as unknown as GltfPBRMaterial['scene'];
        material.writeUniformBuffer();

        const f = new Float32Array(buffer);
        expect(f[45]).toBeCloseTo(0.37, 6); // byte 180 = transmission.y
        expect(f[46]).toBeCloseTo(0, 6); // byte 184 = transmission.z
    });

    it('P-02：clearcoat factor/roughness/flags 与三纹理 UV 写入 512..607', () => {
        const ref = (offsetX: number, scale?: number): I_GltfTextureRef => ({
            index: 0,
            texCoord: 0,
            channels: 'r-linear',
            colorSpace: 'linear',
            sampler: { wrapS: null, wrapT: null, magFilter: null, minFilter: null },
            transform: {
                offset: [offsetX, 0],
                rotation: 0,
                scale: [1, 1],
                texCoordOverride: null,
            },
            sourceStatus: 'ok',
            ...(scale === undefined ? {} : { scale }),
        });
        const description = createDefaultGltfMaterialDescription();
        description.extensions['KHR_materials_clearcoat'] = {
            clearcoatFactor: 1,
            clearcoatRoughnessFactor: 0.4,
            clearcoatTexture: ref(0.25),
            clearcoatRoughnessTexture: ref(0.5),
            clearcoatNormalTexture: ref(0.75, 2),
        };
        const { material, buffer } = makeMaterial(description);
        material.writeUniformBuffer();
        const f = new Float32Array(buffer);
        const slot = (byteOffset: number) => byteOffset / 4;
        expect(f[slot(112)]).toBeCloseTo(1, 6); // clearcoat.factor
        expect(f[slot(116)]).toBeCloseTo(0.4, 6); // clearcoat.roughness
        expect(f[slot(120)]).toBeCloseTo(2, 6); // clearcoat.normalScale
        expect(f[slot(124)]).toBe(7); // clearcoat.w: bit0 + bit1 + bit2
        expect(f[slot(512)]).toBeCloseTo(0.25, 6); // uvClearcoat.offset.x
        expect(f[slot(544)]).toBeCloseTo(0.5, 6); // uvClearcoatRoughness.offset.x
        expect(f[slot(576)]).toBeCloseTo(0.75, 6); // uvClearcoatNormal.offset.x
    });

    it('P-03：sheen color/roughness/flags 与两纹理 UV 写入 608..675', () => {
        const ref = (offsetX: number): I_GltfTextureRef => ({
            index: 0,
            texCoord: 0,
            channels: 'rgb-srgb',
            colorSpace: 'srgb',
            sampler: { wrapS: null, wrapT: null, magFilter: null, minFilter: null },
            transform: {
                offset: [offsetX, 0],
                rotation: 0,
                scale: [1, 1],
                texCoordOverride: null,
            },
            sourceStatus: 'ok',
        });
        const description = createDefaultGltfMaterialDescription();
        description.extensions['KHR_materials_sheen'] = {
            sheenColorFactor: [1, 0, 0],
            sheenRoughnessFactor: 0.3,
            sheenColorTexture: ref(0.25),
            sheenRoughnessTexture: ref(0.5),
        };
        const { material, buffer } = makeMaterial(description);
        material.writeUniformBuffer();
        const f = new Float32Array(buffer);
        const u = new Uint32Array(buffer);
        const slot = (byteOffset: number) => byteOffset / 4;
        expect(f[slot(128)]).toBeCloseTo(1, 6); // sheen.r
        expect(f[slot(132)]).toBeCloseTo(0, 6); // sheen.g
        expect(f[slot(136)]).toBeCloseTo(0, 6); // sheen.b
        expect(f[slot(140)]).toBeCloseTo(0.3, 6); // sheen.roughness
        expect(u[slot(672)]).toBe(3); // sheenFlags: bit0 + bit1
        expect(f[slot(608)]).toBeCloseTo(0.25, 6); // uvSheenColor.offset.x
        expect(f[slot(640)]).toBeCloseTo(0.5, 6); // uvSheenRoughness.offset.x
    });

    it('P-04：iridescence 标量/flags/两纹理 UV 写入 144/752/688..751', () => {
        const ref = (offsetX: number): I_GltfTextureRef => ({
            index: 0,
            texCoord: 0,
            channels: 'r-linear',
            colorSpace: 'linear',
            sampler: { wrapS: null, wrapT: null, magFilter: null, minFilter: null },
            transform: {
                offset: [offsetX, 0],
                rotation: 0,
                scale: [1, 1],
                texCoordOverride: null,
            },
            sourceStatus: 'ok',
        });
        const description = createDefaultGltfMaterialDescription();
        description.extensions['KHR_materials_iridescence'] = {
            iridescenceFactor: 1,
            iridescenceIor: 1.5,
            iridescenceThicknessMinimum: 100,
            iridescenceThicknessMaximum: 400,
            iridescenceTexture: ref(0.25),
            iridescenceThicknessTexture: ref(0.5),
        };
        const { material, buffer } = makeMaterial(description);
        material.writeUniformBuffer();
        const f = new Float32Array(buffer);
        const u = new Uint32Array(buffer);
        const slot = (byteOffset: number) => byteOffset / 4;
        expect(f[slot(144)]).toBeCloseTo(1, 6); // factor
        expect(f[slot(148)]).toBeCloseTo(1.5, 6); // ior
        expect(f[slot(152)]).toBeCloseTo(100, 6); // thicknessMin
        expect(f[slot(156)]).toBeCloseTo(400, 6); // thicknessMax
        expect(u[slot(752)]).toBe(3); // iridescenceFlags: bit0 + bit1
        expect(f[slot(688)]).toBeCloseTo(0.25, 6); // uvIridescence.offset.x
        expect(f[slot(720)]).toBeCloseTo(0.5, 6); // uvIridescenceThickness.offset.x
    });
});
