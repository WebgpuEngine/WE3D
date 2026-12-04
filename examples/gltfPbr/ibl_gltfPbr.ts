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

// 使用 glTF Sample Viewer 默认环境 Cannon_Exterior（Khronos glTF-Sample-Environments），
// 材质走 GltfPBRMaterial，用于目视确认 gltfPbr 路径的 IBL 反射颜色。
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
            5.240066196, 5.505549601, 5.734149948,
            -2.373175913, -2.574824063, -2.848303014,
            -0.39215289, -0.382541975, -0.353363999,
            -0.725764307, -0.824569222, -0.925501807,
            0.573431954, 0.607077198, 0.647250103,
            0.293642991, 0.314103387, 0.337435805,
            -0.408072295, -0.424308603, -0.436259382,
            0.129556656, 0.126047726, 0.107278611,
            -0.446779229, -0.419273439, -0.422883258,
        ],
        prefilteredCubeMap: '/IBL/gltfOfficial/Cannon_Exterior/ktx1/output_ibl.ktx',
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
    { source: '/IBL/gltfOfficial/Cannon_Exterior/ktx1/output_skybox.ktx' },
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
