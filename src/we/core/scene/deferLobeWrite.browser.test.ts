import { describe, expect, it } from 'vitest';
import { PerspectiveCamera } from '../camera/perspectiveCamera';
import { Mesh } from '../entity/mesh/mesh';
import { PlaneGeometry } from '../geometry/planeGeomertry';
import { GltfPBRMaterial } from '../material/gltfPbr/GltfPBRMaterial';
import { createDefaultGltfMaterialDescription } from '../../model/gltf/gltfMaterialParser';
import type { I_NormalizedMaterialDescription } from '../../model/gltf/gltfMaterialTypes';
import { formatGltfMaskHex, gltfFeatureIdsToMask } from '../material/gltfPbr/variantKey';
import { Scene } from './scene';
import { getDeferLobeWriteDiagnostics } from './sceneDeferLobeDiagnostics';
import { getDeferMaterialTable } from './sceneDeferDiagnostics';

async function renderCase(
    configure: (d: I_NormalizedMaterialDescription) => void,
    shadingModel: 'pbr' | 'unlit' = 'pbr',
    configureScene?: (scene: Scene) => void,
) {
    const canvas = document.createElement('canvas');
    canvas.id = 's54-lobe-write';
    canvas.style.width = '96px';
    canvas.style.height = '96px';
    document.body.append(canvas);
    const scene = new Scene({
        canvas: canvas.id,
        useDevicePixelRatio: false,
        renderMode: 'deferRender',
        backgroudColor: [0, 0, 0, 1],
    });
    await scene.init();
    configureScene?.(scene);
    scene.device.pushErrorScope('validation');
    try {
        const camera = new PerspectiveCamera({
            aspect: 1,
            fov: Math.PI / 3,
            near: 0.1,
            far: 10,
            position: [0, 0, 3],
        });
        await scene.add(camera);
        const d = createDefaultGltfMaterialDescription();
        d.shadingModel = shadingModel;
        configure(d);
        d.featureMask = formatGltfMaskHex(gltfFeatureIdsToMask(d.featureIds));
        const material = new GltfPBRMaterial({ description: d });
        await scene.add(
            new Mesh({
                position: [0, 0, 0],
                material,
                attributes: { geometry: new PlaneGeometry({ width: 6, height: 6 }) },
            }),
        );
        await scene.onBeforeUpdate();
        await scene.update();
        scene.render();
        await scene.device.queue.onSubmittedWorkDone();
        const diag = await getDeferLobeWriteDiagnostics(scene, scene.defaultCamera.UUID);
        return { diag, error: await scene.device.popErrorScope(), scene, material };
    } finally {
        canvas.remove();
    }
}

describe('S5-4 · 几何 pass 写 lobe 派生量（GPU 读回）', () => {
    it('无任何 lobe 材质写 C5 退化默认（specular 槽 255，其余 0，D7）', async () => {
        const { diag, error } = await renderCase(() => {});
        expect(error?.message).toBeUndefined();
        expect(diag.slots.specularA).toBe(255);
        expect(diag.slots.specularColor).toEqual([255, 255, 255]);
        expect(diag.slots.ccFactor).toBe(0);
        expect(diag.slots.ccRoughness).toBe(0);
        expect(diag.slots.ccNormalOct).toEqual([128, 128]); // 默认 +Z 的 oct 编码
        expect(diag.slots.sheenColor).toEqual([0, 0, 0]);
        expect(diag.slots.sheenRoughness).toBe(0);
        expect(diag.slots.anisoDir).toEqual([255, 128]); // gltfPBR 局部 anisotropyDir 默认 (1,0)
        expect(diag.lobeFlags).toBe(0);
        expect(diag.materialKind).toBe(1);
    });

    it('specular+ior factor-only：逐像素槽保持乘性单位，lobeFlags 置 bit0+bit5', async () => {
        const { diag, error } = await renderCase((d) => {
            d.extensions['KHR_materials_specular'] = {
                specularFactor: 0.4,
                specularColorFactor: [0.8, 0.6, 0.4],
            };
            d.extensions['KHR_materials_ior'] = { ior: 1.5, compatibilityMode: false };
            d.featureIds.push('ext.specular', 'ext.ior');
        });
        expect(error?.message).toBeUndefined();
        expect(diag.slots.specularA).toBe(255);
        expect(diag.slots.specularColor).toEqual([255, 255, 255]);
        expect(diag.lobeFlags).toBe(0x30); // specular=bit4, ior=bit5
    });

    it('clearcoat + sheen factor-only：g/b 槽分别写入，组合互不覆盖', async () => {
        const { diag, error } = await renderCase((d) => {
            d.extensions['KHR_materials_clearcoat'] = {
                clearcoatFactor: 0.8,
                clearcoatRoughnessFactor: 0.2,
            };
            d.extensions['KHR_materials_sheen'] = {
                sheenColorFactor: [1, 0.5, 0.25],
                sheenRoughnessFactor: 0.3,
            };
            d.featureIds.push('ext.clearcoat', 'ext.sheen');
        });
        expect(error?.message).toBeUndefined();
        expect(diag.slots.ccFactor).toBe(204);
        expect(diag.slots.ccRoughness).toBe(51);
        expect(diag.slots.sheenColor).toEqual([255, 128, 64]);
        expect(diag.slots.sheenRoughness).toBe(77);
        expect(diag.lobeFlags).toBe(0x06);
    });

    it('unlit：materialKind=0 且 lobePixel0 仍写退化默认', async () => {
        const { diag, error } = await renderCase(() => {}, 'unlit');
        expect(error?.message).toBeUndefined();
        expect(diag.materialKind).toBe(0);
        expect(diag.slots.specularA).toBe(255);
        expect(diag.slots.ccFactor).toBe(0);
        expect(diag.lobeFlags).toBe(0);
        expect(diag.id).toBeGreaterThan(0);
    });

    it('S6-3：defer 材质表登记与 forward 同源的 IBL 强度', async () => {
        const { error, scene, material } = await renderCase(
            () => {},
            'pbr',
            (s) => {
                (s as unknown as { gltfPbrIblIntensity: number }).gltfPbrIblIntensity = 0.37;
            },
        );
        expect(error?.message).toBeUndefined();
        expect(getDeferMaterialTable(scene).getMaterialIblIntensity(material.UUID)).toBeCloseTo(
            0.37,
            6,
        );
    });
});
