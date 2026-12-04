import {
    PerspectiveCamera,
    IV_Scene,
    E_ToneMappingType,
    initScene,
    DirectionalLight,
    AmbientLight,
    createGLTFModel,
    IBL,
} from '@we3d';

declare global {
    interface Window {
        scene: any;
        gltf: any;
    }
}

// S2 · 新 GltfPBRMaterial 基础能力验证：走真实 GLB 加载路径（无扩展，仅核心 MR）。
// 与 pbr_basic_mr_legacy.ts 同相机 / 光照 / 资产，仅 materialMode 不同。
const input: IV_Scene = {
    canvas: 'render',
    backgroudColor: [0, 0, 0, 1],
    toneMapping: E_ToneMappingType.linear,
};
const scene = await initScene({ initConfig: input });
window.scene = scene;
// legacy 路径无 IBL 强度增强；基础 MR 对照保持 1×。
(scene as any).gltfPbrIblIntensity = 1;

const camera = new PerspectiveCamera({
    fov: (2 * Math.PI) / 5,
    aspect: scene.aspect,
    near: 0.01,
    far: 100,
    position: [0, 0, 2],
    lookAt: [0, 0, 0],
    controlType: 'arcball',
});
await scene.add(camera);
await scene.add(
    new DirectionalLight({ color: [1, 1, 1], direction: [0, 1, 0], intensity: 1 }),
);
await scene.add(new AmbientLight({ color: [1, 1, 1], intensity: 0.0006 }));


const ibl = new IBL(scene, {
    enable: true,
    ibl: {
        // IBL 单变量实验：统一换为 glTF 官方 Cannon_Exterior 环境（与 ibl_gltfPbr.html 一致）。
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

const gltf = await createGLTFModel({
    scene,
    url: '/models/gltf/base/basic/MetalRoughBox.glb',
    materialMode: 'gltfPbr',
});
window.gltf = gltf;
await scene.add(gltf);
