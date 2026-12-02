import {
    BoxGeometry,
    CubeTextureMaterial,
    GltfPBRMaterial,
    IBL,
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

// 与 examples/system/IBL/sphere_sh_filament_2.ts 同款 pine_attic_2k 环境 + 同款球体，
// 但材质走 GltfPBRMaterial，用于肉眼确认 gltfPbr 路径的 IBL 反射颜色是否正确。
const scene = await initScene({
    initConfig: {
        canvas: 'render',
        backgroudColor: [0, 0, 0, 0],
        renderMode: 'forwardRender',
    } as IV_Scene,
});
window.scene = scene;

// 按用户确认使用 1×（默认 8× 仅用于扩展用例）；该值在材质创建时写入 uniform，修改后需刷新页面。
(scene as any).gltfPbrIblIntensity = 1;

const ibl = new IBL(scene, {
    enable: true,
    ibl: {
        sh: [
            0.892405390739441, 0.822372555732727, 0.742882370948792,
            0.363260120153427, 0.287812232971191, 0.308403253555298,
            0.402881264686584, 0.481065690517426, 0.550189137458801,
            -0.088714323937893, -0.093073576688766, -0.096587993204594,
            -0.029264636337757, -0.042779047042131, -0.050324551761150,
            0.168970569968224, 0.236878886818886, 0.300929397344589,
            0.163660973310471, 0.184374451637268, 0.200629562139511,
            -0.203119948506355, -0.214579626917839, -0.220290645956993,
            -0.009975957684219, -0.002223560353741, 0.016269488260150,
        ],
        prefilteredCubeMap: '/IBL/pine_attic_2k/ktx1/output_ibl.ktx',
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
    { source: '/IBL/pine_attic_2k/ktx1/output_skybox.ktx' },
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
