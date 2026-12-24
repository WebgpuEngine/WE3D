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
        // IBL 环境：sky（polyhaven golden_gate_hills），SH 取 hdrSH.txt 原值。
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

const gltf = await createGLTFModel({
    scene,
    url: '/models/gltf/base/basic/MetalRoughBox.glb',
    materialMode: 'gltfPbr',
});
window.gltf = gltf;
await scene.add(gltf);
