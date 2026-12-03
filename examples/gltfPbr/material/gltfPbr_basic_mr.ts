import {
    PerspectiveCamera,
    IV_Scene,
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
const input: IV_Scene = { canvas: 'render', backgroudColor: [0, 0, 0, 1] };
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
        sh: [
            0.892405390739441,
            0.822372555732727,
            0.742882370948792,
            0.363260120153427,
            0.287812232971191,
            0.308403253555298,
            0.402881264686584,
            0.481065690517426,
            0.550189137458801,
            -0.088714323937893,
            -0.093073576688766,
            -0.096587993204594,
            -0.029264636337757,
            -0.042779047042131,
            -0.05032455176115,
            0.168970569968224,
            0.236878886818886,
            0.300929397344589,
            0.163660973310471,
            0.184374451637268,
            0.200629562139511,
            -0.203119948506355,
            -0.214579626917839,
            -0.220290645956993,
            -0.009975957684219,
            -0.002223560353741,
            0.01626948826015,
        ],
        prefilteredCubeMap: '/IBL/pine_attic_2k/ktx1/output_ibl.ktx',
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
