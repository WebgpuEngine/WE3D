import {
    createDefaultGltfMaterialDescription, formatGltfMaskHex, gltfFeatureIdsToMask,
    GltfPBRMaterial, Mesh, PerspectiveCamera, PlaneGeometry, PointLight, type Scene,
} from '@we3d';
import { cameraOptions } from './directLights';

type Color = [number, number, number, number];

export const profiles = {
    volume: { ior: 1.5, thickness: 0.75, attenuation: [0.72, 0.9, 0.96] },
    thin: { ior: 1.5, thickness: 0, attenuation: [1, 1, 1] },
    highIor: { ior: 2.42, thickness: 0.75, attenuation: [0.72, 0.9, 0.96] },
    clearVolume: { ior: 1.5, thickness: 0.75, attenuation: [1, 1, 1] },
} as const;

export async function plate(scene: Scene, position: [number, number, number], size: number, color: Color,
    materialKind: 'opaque' | 'blend' | 'glass' | 'volume' = 'opaque',
    profile: keyof typeof profiles = 'volume') {
    const d = createDefaultGltfMaterialDescription();
    const optical = materialKind === 'glass' || materialKind === 'volume';
    d.shadingModel = optical ? 'pbr' : 'unlit';
    d.alphaMode = materialKind === 'blend' ? 'BLEND' : 'OPAQUE';
    Object.assign(d.pbrMetallicRoughness, { baseColorFactor: color, metallicFactor: 0, roughnessFactor: 0.36 });
    if (optical) {
        d.extensions.KHR_materials_transmission = { transmissionFactor: 1 };
        d.extensions.KHR_materials_ior = {
            ior: materialKind === 'volume' ? profiles[profile].ior : 1.5, compatibilityMode: false,
        };
        d.featureIds.push('ext.transmission', 'ext.ior');
    }
    if (materialKind === 'volume') {
        d.extensions.KHR_materials_volume = {
            thicknessFactor: profiles[profile].thickness, attenuationDistance: 1.45,
            attenuationColor: [...profiles[profile].attenuation],
        };
        d.featureIds.push('ext.volume');
    }
    d.featureMask = formatGltfMaskHex(gltfFeatureIdsToMask(d.featureIds));
    return await scene.add(new Mesh({
        position,
        material: new GltfPBRMaterial({ description: d }),
        attributes: { geometry: new PlaneGeometry({ width: size, height: size }) },
    }));
}

export async function addBackdrop(scene: Scene) {
    await plate(scene, [0, 0, -1.4], 3.7, [0.12, 0.27, 0.48, 1]);
    for (const [x, color] of [[-0.8, [0.8, 0.33, 0.09, 1]], [0.8, [0.12, 0.7, 0.3, 1]]] as const) {
        await plate(scene, [x, 0, -1.35], 0.84, [...color]);
    }
}

export function getHDR(scene: Scene, camera: PerspectiveCamera) {
    const entry = scene.cameraManager.GBufferManager.GBuffer[camera.UUID];
    return entry.clusteredForward?.GBuffer.color ?? entry.forward!.GBuffer.color;
}

export async function addMixedTransparency(scene: Scene) {
    const glass = await plate(scene, [-0.15, 0.1, 0], 1.5, [0.95, 0.9, 0.82, 1], 'glass');
    const green = await plate(scene, [0.22, -0.16, 0.14], 0.94, [0.1, 0.85, 0.26, 0.45], 'blend');
    await plate(scene, [0.45, 0.08, -0.24], 0.94, [0.8, 0.14, 0.24, 0.55], 'blend');
    const blocker = await plate(scene, [-0.5, 0.25, 0.46], 0.39, [0.85, 0.8, 0.25, 1]);
    return { glass, green, blocker };
}

export async function addExitScene(scene: Scene, profile: keyof typeof profiles = 'volume') {
    const slab = await plate(scene, [0, 0, 0], 1.45, [0.94, 0.94, 0.94, 1], 'volume', profile);
    const light = new PointLight({ position: [0, 0, -0.92], distance: 0.29, intensity: 2, shadow: false });
    await scene.add(light);
    return { slab, light };
}

export async function addSecondCamera(scene: Scene) {
    const b = new PerspectiveCamera({ ...cameraOptions, position: [0.58, 0, 3],
        lookAt: [0.58, 0, 0], size: { width: 320, height: 240 },
        viewport: { x: 16, y: 20, width: 288, height: 200 },
        enablePicking: true, backGroundColor: [0.08, 0.16, 0.24, 1] });
    await scene.add(b);
    return b;
}
