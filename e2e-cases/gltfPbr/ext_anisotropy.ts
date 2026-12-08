import {
    PerspectiveCamera,
    IV_Scene,
    initScene,
    E_ToneMappingType,
    IBL,
    createGLTFModel,
} from '@we3d';

declare global {
    interface Window {
        scene: any;
        gltf: any;
        ibl: any;
    }
}

// S2-E1 · KHR_materials_anisotropy：官方 CompareAnisotropy 两球对照（grooved / spiral + 法线纹理）。
// 与 examples/gltfPbr/extensions/ext_anisotropy.ts 同相机 / IBL / tone mapping：
// sky IBL + 默认 1× 强度、linear tone mapping、cameraY=0.5 / cameraZ=2.4、无天空盒。
// 当前 IBL 为诊断期配置（详见 P-05A §5 / P-05B）；复核通过后按需回退。
const input: IV_Scene = {
    canvas: 'render',
    backgroudColor: [8, 8, 8, 1],
    toneMapping: E_ToneMappingType.linear,
};
const scene = await initScene({ initConfig: input });
(scene as any).gltfPbrIblIntensity = 1;
window.scene = scene;

const cameraY = 0.5;
const camera = new PerspectiveCamera({
    fov: (2 * Math.PI) / 7,
    aspect: scene.aspect,
    near: 0.01,
    far: 100,
    position: [0, cameraY, 2.4],
    lookAt: [0, cameraY, 0],
    controlType: 'arcball',
});
await scene.add(camera);

const ibl = new IBL(scene, {
    enable: true,
    ibl: {
        sh: [
            0.772506892681122, 0.805761814117432, 0.826407968997955, 0.566281080245972,
            0.643625855445862, 0.765477001667023, 0.603802680969238, 0.618325650691986,
            0.646403610706329, -0.431413054466248, -0.449885576963425, -0.469383955001831,
            -0.52562004327774, -0.525226473808289, -0.534777402877808, 0.679678678512573,
            0.684036254882813, 0.701003313064575, 0.007316626608372, 0.010126577690244,
            0.011194003745914, -0.446555912494659, -0.447769910097122, -0.45820352435112,
            -0.113710835576057, -0.104309730231762, -0.104107856750488,
        ],
        prefilteredCubeMap: '/IBL/sky/ktx1/output_ibl.ktx',
    },
    shAlreadyPreMultiplyConst: true,
});
await ibl.init();
window.ibl = ibl;

const gltf = await createGLTFModel({
    scene,
    url: '/models/gltf/base/extensions/CompareAnisotropy/CompareAnisotropy.glb',
    materialMode: 'gltfPbr',
});
window.gltf = gltf;
await scene.add(gltf);
