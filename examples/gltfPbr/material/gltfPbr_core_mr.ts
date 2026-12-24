import {
    PerspectiveCamera,
    IV_Scene,
    E_ToneMappingType,
    initScene,
    IV_MeshEntity,
    Mesh,
    SphereGeometry,
    DirectionalLight,
    GltfPBRMaterial,
    AmbientLight,
    createDefaultGltfMaterialDescription,
} from '@we3d';

declare global {
    interface Window {
        scene: any;
        DC: any;
    }
}

// 与 e2e-cases/material/pbr_sphere.ts 使用同一相机 / 光照 / 球体 / 核心 MR 数值，
// 仅材质改为 GltfPBRMaterial；tests/e2e/gltfPbr.spec.ts 直接与该 legacy 基线逐帧比对。
const input: IV_Scene = {
    canvas: 'render',
    backgroudColor: [0, 0, 0, 1],
    toneMapping: E_ToneMappingType.linear,
};
const scene = await initScene({ initConfig: input });
window.scene = scene;

const camera = new PerspectiveCamera({
    fov: (2 * Math.PI) / 5,
    aspect: scene.aspect,
    near: 0.01,
    far: 100,
    position: [0, 0, 3],
    lookAt: [0, 0, 0],
    controlType: 'arcball',
});
await scene.add(camera);

const onelight = new DirectionalLight({
    color: [1, 1, 1],
    direction: [0, 1, 0],
    intensity: 1,
});
await scene.add(onelight);

const ambientLight = new AmbientLight({
    color: [1, 1, 1],
    intensity: 0.0006,
});
await scene.add(ambientLight);

const geometry = new SphereGeometry({
    widthSegments: 128,
    heightSegments: 128,
});

const description = createDefaultGltfMaterialDescription();
description.pbrMetallicRoughness.baseColorFactor = [1.0, 0.71, 0.29, 1.0];
description.pbrMetallicRoughness.metallicFactor = 0.91;
description.pbrMetallicRoughness.roughnessFactor = 0.31;
const material = new GltfPBRMaterial({ description });

const inputMesh: IV_MeshEntity = {
    attributes: { geometry },
    material,
};
const mesh = new Mesh(inputMesh);
await scene.add(mesh);
