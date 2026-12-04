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

// S2-D1/D2/D3：批 B 8 项扩展同时启用（ior 折入 specular 块），
// 固定相机 / 光照 / 球体 / 参数，作为 GPU 视觉回归基线。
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
description.pbrMetallicRoughness.baseColorFactor = [0.8, 0.7, 0.6, 1.0];
description.pbrMetallicRoughness.metallicFactor = 0.1;
description.pbrMetallicRoughness.roughnessFactor = 0.4;
description.extensions['KHR_materials_specular'] = {
    specularFactor: 0.75,
    specularColorFactor: [0.9, 0.8, 0.7],
};
description.extensions['KHR_materials_ior'] = { ior: 1.7, compatibilityMode: false };
description.extensions['KHR_materials_clearcoat'] = {
    clearcoatFactor: 0.6,
    clearcoatRoughnessFactor: 0.15,
};
description.extensions['KHR_materials_sheen'] = {
    sheenColorFactor: [0.2, 0.3, 0.4],
    sheenRoughnessFactor: 0.35,
};
description.extensions['KHR_materials_iridescence'] = {
    iridescenceFactor: 0.5,
    iridescenceIor: 1.4,
    iridescenceThicknessMinimum: 120,
    iridescenceThicknessMaximum: 480,
};
description.extensions['KHR_materials_anisotropy'] = {
    anisotropyStrength: 0.8,
    anisotropyRotation: 0.3,
};
description.extensions['KHR_materials_transmission'] = { transmissionFactor: 0.65 };
description.extensions['KHR_materials_volume'] = {
    thicknessFactor: 1.2,
    attenuationDistance: 2.5,
    attenuationColor: [0.5, 0.6, 0.7],
};
// featureMask 与加载路径一致：bits 19–26 全置位（8 项扩展，WGSL 中 ior 折入 specular 块）。
description.featureMask = '0x0000000007F80000';
const material = new GltfPBRMaterial({ description });

const inputMesh: IV_MeshEntity = {
    attributes: { geometry },
    material,
};
const mesh = new Mesh(inputMesh);
await scene.add(mesh);
