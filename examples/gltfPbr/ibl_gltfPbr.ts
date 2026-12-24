import {
    BoxGeometry,
    CubeTextureMaterial,
    GltfPBRMaterial,
    IBL,
    E_ToneMappingType,
    IV_MeshEntity,
    IV_Scene,
    Mesh,
    PerspectiveCamera,
    PrefilteredCubemap,
    SphereGeometry,
    createDefaultGltfMaterialDescription,
    initScene,
} from '@we3d';

declare global {
    interface Window {
        scene: any;
        ibl: any;
        mesh: any;
    }
}

// 使用 sky 环境（polyhaven golden_gate_hills），材质走 GltfPBRMaterial，
// 用于目视确认 gltfPbr 路径的 IBL 反射颜色。
const scene = await initScene({
    initConfig: {
        canvas: 'render',
        backgroudColor: [0, 0, 0, 0],
        renderMode: 'forwardRender',
        toneMapping: E_ToneMappingType.linear,
    } as IV_Scene,
});
window.scene = scene;

// 按用户确认使用 1×（默认 8× 仅用于扩展用例）；该值在材质创建时写入 uniform，修改后需刷新页面。
(scene as any).gltfPbrIblIntensity = 1;

const ibl = new IBL(scene, {
    enable: true,
    ibl: {
        sh: [
            0.772506892681122, 0.805761814117432, 0.826407968997955,
            0.566281080245972, 0.643625855445862, 0.765477001667023,
            0.603802680969238, 0.618325650691986, 0.646403610706329,
            -0.431413054466248, -0.449885576963425, -0.469383955001831,
            -0.525620043277740, -0.525226473808289, -0.534777402877808,
            0.679678678512573, 0.684036254882813, 0.701003313064575,
            0.007316626608372, 0.010126577690244, 0.011194003745914,
            -0.446555912494659, -0.447769910097122, -0.458203524351120,
            -0.113710835576057, -0.104309730231762, -0.104107856750488,
        ],
        prefilteredCubeMap: '/IBL/sky/ktx1/output_ibl.ktx',
    },
    shAlreadyPreMultiplyConst: true,
});
await ibl.init();
window.ibl = ibl;

const camera = new PerspectiveCamera({
    fov: (2 * Math.PI) / 5,
    aspect: scene.aspect,
    near: 0.01,
    far: 500,
    position: [0, 0, 3],
    lookAt: [0, 0, 0],
    controlType: 'orbit',
});
await scene.add(camera);

const description = createDefaultGltfMaterialDescription();
description.pbrMetallicRoughness.baseColorFactor = [1.0, 0.71, 0.29, 1.0];
description.pbrMetallicRoughness.metallicFactor = 0.91;
description.pbrMetallicRoughness.roughnessFactor = 0.31;

const sphere = new Mesh({
    attributes: {
        geometry: new SphereGeometry({ widthSegments: 128, heightSegments: 128 }),
    },
    material: new GltfPBRMaterial({ description }),
} as IV_MeshEntity);
window.mesh = sphere;
await scene.add(sphere);

// 天空盒，和参考示例一致，便于肉眼比对反射内容。
const skyTexture = new PrefilteredCubemap(
    { source: '/IBL/sky/ktx1/output_skybox.ktx' },
    scene.device,
    scene,
);
await skyTexture.init();
const skyMesh = new Mesh({
    attributes: { geometry: new BoxGeometry() },
    material: new CubeTextureMaterial({ texture: skyTexture, cubeType: 'sky' }),
    primitive: { cullMode: 'none' },
    scale: [400, 400, 400],
} as IV_MeshEntity);
await scene.add(skyMesh);
