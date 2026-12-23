import {
    IV_Scene,
    initScene,
    PerspectiveCamera,
    E_ToneMappingType,
    IBL,
    createGLTFModel,
} from '@we3d';
import { V_EXTENSION_IBL } from './ext_helper';

declare global {
    interface Window {
        scene: any;
        gltf: any;
        ibl: any;
    }
}

// S9-2-b · KHR_materials_variants：官方 MaterialsVariantsShoe（midnight / beach / street 三变体）。
// 加载期通过 variant 选项选择（D2=A）；此处选 street 验证非默认变体材质映射生效。
const input: IV_Scene = {
    canvas: 'render',
    backgroudColor: [8, 8, 8, 1],
    toneMapping: E_ToneMappingType.linear,
};
const scene = await initScene({ initConfig: input });
(scene as any).gltfPbrIblIntensity = 1;
window.scene = scene;

const camera = new PerspectiveCamera({
    fov: (2 * Math.PI) / 7,
    aspect: scene.aspect,
    near: 0.01,
    far: 100,
    position: [0, 0, 2.4],
    lookAt: [0, 0, 0],
    controlType: 'arcball',
});
await scene.add(camera);

const ibl = new IBL(scene, {
    enable: true,
    ibl: V_EXTENSION_IBL.sky,
    shAlreadyPreMultiplyConst: true,
});
await ibl.init();
window.ibl = ibl;

const gltf = await createGLTFModel({
    scene,
    url: '/models/gltf/base/official_s9/MaterialsVariantsShoe/MaterialsVariantsShoe.glb',
    materialMode: 'gltfPbr',
    variant: 'street',
});
window.gltf = gltf;
await scene.add(gltf);
