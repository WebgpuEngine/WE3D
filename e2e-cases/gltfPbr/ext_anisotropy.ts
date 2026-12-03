import { PerspectiveCamera, IV_Scene, initScene, IBL, createGLTFModel } from '@we3d';

declare global {
    interface Window {
        scene: any;
        gltf: any;
        ibl: any;
    }
}

// P-01 · KHR_materials_anisotropy：官方 CompareAnisotropy 两球对照。
// 与 examples/gltfPbr/extensions/ext_anisotropy.ts 同源；ACES 下用高值清屏得到纯白背景。
const input: IV_Scene = { canvas: 'render', backgroudColor: [8, 8, 8, 1] };
const scene = await initScene({ initConfig: input });
window.scene = scene;

const camera = new PerspectiveCamera({
    fov: (2 * Math.PI) / 7,
    aspect: scene.aspect,
    near: 0.01,
    far: 100,
    position: [0, 0.5, 2.4],
    lookAt: [0, 0.5, 0],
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
        ].map((v) => v * 4),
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

// P-01A 参考状态：与 example 同步启用法线 UV 转置。
for (const material of window.gltf.modelRes.material.values()) {
    const description = material.inputValues?.description;
    if (!description?.normalTexture) continue;
    description.normalUvSwizzle = true;
    material.writeUniformBuffer();
}
