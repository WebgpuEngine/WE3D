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

// P-02 · KHR_materials_clearcoat：官方 CompareClearcoat 三球对照（glossy / rough / clearcoat）。
// 与人工验证通过的 examples/gltfPbr/extensions/ext_clearcoat.ts 同相机 / IBL / 光照 / tone mapping：
// pine_attic_2k IBL + 8× 强度（示例已复核），linear tone mapping，cameraZ=3.8。
const input: IV_Scene = {
    canvas: 'render',
    backgroudColor: [8, 8, 8, 1],
    toneMapping: E_ToneMappingType.linear,
};
const scene = await initScene({ initConfig: input });
// 与示例一致：pine_attic_2k 的 prefiltered 反射偏暗，示例/用例提高 IBL 强度以显出清漆层差异。
(scene as any).gltfPbrIblIntensity = 8;
window.scene = scene;

const camera = new PerspectiveCamera({
    fov: (2 * Math.PI) / 7,
    aspect: scene.aspect,
    near: 0.01,
    far: 100,
    position: [0, 0, 3.8],
    lookAt: [0, 0, 0],
    controlType: 'arcball',
});
await scene.add(camera);

const ibl = new IBL(scene, {
    enable: true,
    ibl: {
        sh: [
            0.892405390739441, 0.822372555732727, 0.742882370948792, 0.363260120153427,
            0.287812232971191, 0.308403253555298, 0.402881264686584, 0.481065690517426,
            0.550189137458801, -0.088714323937893, -0.093073576688766, -0.096587993204594,
            -0.029264636337757, -0.042779047042131, -0.05032455176115, 0.168970569968224,
            0.236878886818886, 0.300929397344589, 0.163660973310471, 0.184374451637268,
            0.200629562139511, -0.203119948506355, -0.214579626917839, -0.220290645956993,
            -0.009975957684219, -0.002223560353741, 0.01626948826015,
        ],
        prefilteredCubeMap: '/IBL/pine_attic_2k/ktx1/output_ibl.ktx',
    },
    shAlreadyPreMultiplyConst: true,
});
await ibl.init();
window.ibl = ibl;

const gltf = await createGLTFModel({
    scene,
    url: '/models/gltf/base/extensions/CompareClearcoat/CompareClearcoat.glb',
    materialMode: 'gltfPbr',
});
window.gltf = gltf;
await scene.add(gltf);
