import { describe, expect, it } from 'vitest';

// 由 vitest.browser.config.ts 的 define 注入：云端 CI（SwiftShader）为 true，本机真 GPU 为 false。
declare const __WE3D_CI_SWIFTSHADER__: boolean;
import { PerspectiveCamera } from '../../camera/perspectiveCamera';
import { Mesh } from '../../entity/mesh/mesh';
import { E_GBufferNames } from '../../gbuffers/base';
import { PlaneGeometry } from '../../geometry/planeGeomertry';
import { DirectionalLight } from '../../light/DirectionalLight';
import { PointLight } from '../../light/pointLight';
import { Scene } from '../../scene/scene';
import { Texture } from '../../texture/texture';
import { createDefaultGltfMaterialDescription } from '../../../model/gltf/gltfMaterialParser';
import { GltfPBRMaterial } from './GltfPBRMaterial';

function readFloat16(bits: number): number {
    const exponent = (bits >> 10) & 31;
    const fraction = (bits & 1023) / 1024;
    const magnitude = exponent ? (1 + fraction) * 2 ** (exponent - 15) : fraction * 2 ** -14;
    return exponent === 31 ? NaN : (bits & 0x8000 ? -1 : 1) * magnitude;
}

describe('P-06 transmission in the transparent render pass', () => {
    // 云端 SwiftShader 软件渲染下，volume 出射光积分读回 NaN（真 GPU 正常）；
    // 这 3 例仅在真 GPU 验证，SwiftShader 下跳过，保留其余用例的云端门禁。
    it
        .skipIf(__WE3D_CI_SWIFTSHADER__)
        .each(['forwardRender', 'MSAARender', 'clusteredForward'] as const)(
        '%s uses continuous transmission and preserves coverage',
        async (renderMode) => {
            const canvas = document.createElement('canvas');
            canvas.id = 'p06-transmission';
            canvas.style.width = '65px';
            canvas.style.height = '65px';
            document.body.append(canvas);
            const background = [0.5, 0.25, 0.125, 1] as const;
            const scene = new Scene({
                canvas: canvas.id,
                useDevicePixelRatio: false,
                renderMode,
                backgroudColor: [...background],
            });
            await scene.init();
            const device = scene.device;
            const source = device.createTexture({
                size: [1, 1],
                format: 'rgba8unorm',
                usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
            });
            const emissiveSource = device.createTexture({
                size: [2, 1],
                format: 'rgba8unorm-srgb',
                usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
            });
            const readback = device.createBuffer({
                size: 256,
                usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
            });
            device.pushErrorScope('validation');
            try {
                const camera = new PerspectiveCamera({
                    aspect: 1,
                    fov: Math.PI / 3,
                    near: 0.1,
                    far: 10,
                    position: [0, 0, 2],
                    lookAt: [0, 0, 0],
                });
                await scene.add(camera);
                scene.lightsManager.ambientLight.Intensity = 0;
                const texture = new Texture({ source }, device, scene);
                await texture.init(scene);
                const description = createDefaultGltfMaterialDescription();
                const transmission = { transmissionFactor: 1 };
                description.extensions['KHR_materials_transmission'] = transmission;
                description.featureMask = '0x0000000002000000';
                const pbr = description.pbrMetallicRoughness;
                pbr.baseColorFactor = [0.8, 0.6, 0.4, 0.25];
                pbr.metallicFactor = 0;
                pbr.roughnessFactor = 0.5;
                description.emissiveFactor = [0.02, 0.03, 0.04];
                const material = new GltfPBRMaterial({
                    description,
                    textures: {
                        transmission: texture,
                        volumeThickness: texture,
                        specular: texture,
                        specularColor: texture,
                        clearcoat: texture,
                        clearcoatRoughness: texture,
                    },
                });
                const surface = new Mesh({
                    attributes: { geometry: new PlaneGeometry({ width: 1, height: 1 }) },
                    material,
                });
                await scene.add(surface);

                const renderPixel = async (r: number, g = 255) => {
                    device.queue.writeTexture(
                        { texture: source },
                        new Uint8Array([r, g, 255, 255]),
                        { bytesPerRow: 4 },
                        [1, 1],
                    );
                    scene.clock.update();
                    await scene.onBeforeUpdate();
                    material.writeUniformBuffer();
                    await scene.update();
                    scene.render();
                    await scene.cleanUp();

                    const encoder = device.createCommandEncoder();
                    const target = scene.cameraManager.GBufferManager.getTextureByNameAndUUID(
                        camera.UUID,
                        E_GBufferNames.color,
                    );
                    encoder.copyTextureToBuffer(
                        { texture: target, origin: [32, 32] },
                        { buffer: readback, bytesPerRow: 256 },
                        [1, 1],
                    );
                    device.queue.submit([encoder.finish()]);
                    await readback.mapAsync(GPUMapMode.READ);
                    const pixel = Array.from(
                        new Uint16Array(readback.getMappedRange(), 0, 4),
                        readFloat16,
                    );
                    readback.unmap();
                    return pixel;
                };

                const emission = await renderPixel(0);
                const full = await renderPixel(255);
                expect(
                    scene.cameraManager.getTransmissionBackdrop(camera.UUID)?.mipLevelCount,
                ).toBe(7);
                expect(full[3]).toBe(1);
                for (let channel = 0; channel < 3; channel++) {
                    expect(emission[channel]).toBeCloseTo(description.emissiveFactor[channel], 3);
                    expect(full[channel]).toBeGreaterThan(emission[channel]);
                    expect(full[channel]).toBeLessThan(background[channel] + emission[channel]);
                }
                const fresnelWeight =
                    (full[0] - emission[0]) / (background[0] * pbr.baseColorFactor[0]);
                expect(fresnelWeight).toBeGreaterThan(0.7);
                expect(fresnelWeight).toBeLessThan(1);
                for (const channel of [1, 2]) {
                    expect(full[channel] - emission[channel]).toBeCloseTo(
                        background[channel] * pbr.baseColorFactor[channel] * fresnelWeight,
                        3,
                    );
                }
                for (const r of [125, 128, 130]) {
                    const pixel = await renderPixel(r);
                    expect(pixel[0]).toBeCloseTo(
                        emission[0] + ((full[0] - emission[0]) * r) / 255,
                        3,
                    );
                }
                transmission.transmissionFactor = 0.8;
                const weighted = await renderPixel(128);
                expect(weighted[0]).toBeCloseTo(
                    emission[0] + ((full[0] - emission[0]) * 0.8 * 128) / 255,
                    3,
                );
                transmission.transmissionFactor = 1;

                description.alphaMode = 'MASK';
                expect(await renderPixel(255)).toEqual([...background]);
                pbr.baseColorFactor[3] = 0.5;
                expect(await renderPixel(255)).toEqual(full);
                pbr.baseColorFactor[3] = 0.25;
                description.alphaMode = 'BLEND';
                const coverage = await renderPixel(255);
                expect(coverage[0]).toBeCloseTo(full[0] * 0.25 + background[0] * 0.75, 3);

                description.alphaMode = 'OPAQUE';
                pbr.metallicFactor = 1;
                expect(await renderPixel(255)).toEqual(await renderPixel(0));

                pbr.metallicFactor = 0;
                const light = new DirectionalLight({
                    direction: [0, 0, -1],
                    color: [1, 1, 1],
                    intensity: 0.1,
                    shadow: false,
                });
                await scene.add(light);
                const diffuseWithBackLight = await renderPixel(0);
                const transmissionWithBackLight = await renderPixel(255);
                expect(diffuseWithBackLight[0]).toBeCloseTo(emission[0], 3);
                expect(transmissionWithBackLight[0]).toBeGreaterThan(full[0]);

                light.Intensity = 0;
                pbr.roughnessFactor = 0;
                const sharp = await renderPixel(255);
                const panelDescription = createDefaultGltfMaterialDescription();
                panelDescription.shadingModel = 'unlit';
                panelDescription.pbrMetallicRoughness.baseColorFactor = [0.125, 0.5, 0.25, 1];
                const panel = new Mesh({
                    attributes: { geometry: new PlaneGeometry({ width: 1, height: 1 }) },
                    material: new GltfPBRMaterial({ description: panelDescription }),
                    position: [0, 0, -0.5],
                });
                await scene.add(panel);
                const overPanel = await renderPixel(255);
                expect(overPanel[0]).toBeCloseTo(emission[0] + (sharp[0] - emission[0]) / 4, 3);
                panel.Position = [2, 0, -0.5];
                expect(await renderPixel(255)).toEqual(sharp);

                const ior = { ior: 2.42, compatibilityMode: false };
                description.extensions['KHR_materials_ior'] = ior;
                description.extensions['KHR_materials_specular'] = {
                    specularFactor: 0,
                    specularColorFactor: [0.2, 0.4, 0.6],
                };
                description.featureMask = '0x0000000003800000';
                const unreflected = await renderPixel(255);
                for (let channel = 0; channel < 3; channel++) {
                    expect(unreflected[channel]).toBeCloseTo(
                        emission[channel] + background[channel] * pbr.baseColorFactor[channel],
                        3,
                    );
                }

                const volume = {
                    thicknessFactor: 0.75,
                    attenuationDistance: 0.25,
                    attenuationColor: [0.15, 1, 0.5],
                };
                description.extensions['KHR_materials_volume'] = volume;
                description.featureMask = '0x0000000007800000';
                description.doubleSided = true;
                for (const g of [0, 85, 170, 255]) {
                    const pixel = await renderPixel(255, g);
                    for (let channel = 0; channel < 3; channel++) {
                        const attenuation = volume.attenuationColor[channel] ** (g / 85);
                        expect(pixel[channel]).toBeCloseTo(
                            emission[channel] +
                                (unreflected[channel] - emission[channel]) * attenuation,
                            3,
                        );
                    }
                }
                const volumeFront = await renderPixel(255, 170);
                const exitOnly = new PointLight({
                    position: [0, 0, -0.92],
                    distance: 0.29,
                    intensity: 2,
                    shadow: false,
                });
                await scene.add(exitOnly);
                // At the center the entry is at Z=0, and the 0.75-unit ray exits at Z=-0.75.
                // Only the exit lies inside the point light's range.
                const volumeWithExitLight = await renderPixel(255, 255);
                exitOnly.Intensity = 0;
                const volumeWithoutExitLight = await renderPixel(255, 255);
                expect(volumeWithExitLight[1]).toBeGreaterThan(volumeWithoutExitLight[1] + 0.001);
                scene.remove(exitOnly);
                surface.Position = [2, 0, 0];
                const mirroredVolume = new Mesh({
                    attributes: { geometry: new PlaneGeometry({ width: 1, height: 1 }) },
                    material,
                    scale: [-1, 1, 1],
                });
                await scene.add(mirroredVolume);
                expect(await renderPixel(255, 170)).toEqual(volumeFront);
                mirroredVolume.Position = [2, 0, 0];
                surface.Position = [0, 0, 0];
                delete description.extensions['KHR_materials_volume'];
                description.doubleSided = false;

                ior.ior = 0;
                ior.compatibilityMode = true;
                pbr.roughnessFactor = 0.5;
                scene.lightsManager.ambientLight.Intensity = 0.2;
                description.extensions['KHR_materials_specular'] = {
                    specularFactor: 0.4,
                    specularColorFactor: [0.2, 0.4, 0.6],
                };
                description.extensions['KHR_materials_iridescence'] = {
                    iridescenceFactor: 1,
                    iridescenceIor: 1.3,
                    iridescenceThicknessMinimum: 400,
                    iridescenceThicknessMaximum: 400,
                };
                description.featureMask = '0x0000000003c00000';
                const compat = await renderPixel(255);
                expect(compat[0]).toBeGreaterThan(emission[0]);
                expect(await renderPixel(0)).toEqual(compat);
                light.Intensity = 0.1;
                expect(await renderPixel(255)).toEqual(compat);
                light.Intensity = 0;
                description.featureMask = '0x0000000001c00000';
                expect(await renderPixel(255)).toEqual(compat);
                description.featureMask = '0x0000000001800000';
                expect(await renderPixel(255)).toEqual(compat);
                delete description.extensions['KHR_materials_specular'];
                description.featureMask = '0x0000000001400000';
                expect(await renderPixel(255)).toEqual(emission);
                delete description.extensions['KHR_materials_ior'];
                delete description.extensions['KHR_materials_iridescence'];
                scene.lightsManager.ambientLight.Intensity = 0;

                // A single draw submits the marked near surface before the far surface.
                surface.Position = [2, 0, 0];
                device.queue.writeTexture(
                    { texture: emissiveSource },
                    new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255]),
                    { bytesPerRow: 8 },
                    [2, 1],
                );
                const emissive = new Texture({ source: emissiveSource }, device, scene);
                await emissive.init(scene);
                for (const alphaMode of ['OPAQUE', 'MASK', 'BLEND'] as const) {
                    const layers = createDefaultGltfMaterialDescription();
                    layers.alphaMode = alphaMode;
                    layers.extensions['KHR_materials_transmission'] = { transmissionFactor: 1 };
                    layers.featureMask = '0x0000000002000010';
                    layers.pbrMetallicRoughness.baseColorFactor = [0, 0, 0, 0.5];
                    layers.pbrMetallicRoughness.metallicFactor = 0;
                    layers.emissiveFactor = [0.25, 0.25, 0.25];
                    const overlap = new Mesh({
                        attributes: {
                            data: {
                                vertices: {
                                    position: [
                                        -0.5, -0.5, 0.25, 0.5, -0.5, 0.25, 0, 0.5, 0.25, -0.5, -0.5,
                                        -0.25, 0.5, -0.5, -0.25, 0, 0.5, -0.25,
                                    ],
                                    uv: [
                                        0.25, 0.5, 0.25, 0.5, 0.25, 0.5, 0.75, 0.5, 0.75, 0.5, 0.75,
                                        0.5,
                                    ],
                                },
                            },
                        },
                        material: new GltfPBRMaterial({
                            description: layers,
                            textures: { emissive },
                        }),
                    });
                    await scene.add(overlap);
                    const pixel = await renderPixel(255);
                    expect(pixel, alphaMode).toEqual(
                        alphaMode === 'BLEND' ? [0.1875, 0.1875, 0.03125, 1] : [0.25, 0, 0, 1],
                    );
                    overlap.Position = [2, 0, 0];
                }
            } finally {
                const error = await device.popErrorScope();
                readback.destroy();
                source.destroy();
                emissiveSource.destroy();
                device.destroy();
                canvas.remove();
                expect(error?.message).toBeUndefined();
            }
        },
    );
});
