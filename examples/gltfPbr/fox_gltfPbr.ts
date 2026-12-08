import {
    BoxGeometry,
    createGLTFModel,
    CubeTextureMaterial,
    E_ToneMappingType,
    IBL,
    IV_MeshEntity,
    IV_Scene,
    initScene,
    Mesh,
    PerspectiveCamera,
    PrefilteredCubemap,
} from '@we3d';

declare global {
    interface Window {
        scene: any;
        gltf: any;
        ibl: any;
    }
}

// 从 examples/model/gltf/base/mesh/fox.ts 迁移：官方 Fox GLB + skin 动画，改走 gltfPbr 材质路径。
// 相机 / 缩放 / 旋转 / 动画沿用原示例；照明仅用 IBL + skybox（pine_attic_2k），无 DirectionalLight / AmbientLight。
// 渲染模式为 forwardRender：当前引擎 deferRender 的全屏光照 pass 不消费 gltfPbr 的 IBL，
// 纯 IBL 下模型会全黑；待 defer 路径接入 IBL 后可切回以降低 GPU 占用。
// 仅作为人工示例，不纳入 e2e（AGENTS.md §三.5）。
const input: IV_Scene = {
    canvas: 'render',
    backgroudColor: [0, 0, 0, 0.1],
    renderMode: 'forwardRender',
    toneMapping: E_ToneMappingType.linear,
};
const scene = await initScene({ initConfig: input });
window.scene = scene;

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
// shader 修复二次 baseColor 衰减后使用引擎默认 1×（原 8× 补偿会过亮）。
(scene as any).gltfPbrIblIntensity = 1;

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

const camera = new PerspectiveCamera({
    fov: (2 * Math.PI) / 5,
    aspect: scene.aspect,
    near: 0.1,
    far: 500,
    position: [0, 10, 20],
    lookAt: [0, 0, 0],
    controlType: 'orbit',
});
await scene.add(camera);

const gltf = await createGLTFModel({
    name: 'Fox',
    scene,
    url: '/models/gltf/model/Fox/glTF-Binary/Fox.glb',
    materialMode: 'gltfPbr',
});
window.gltf = gltf;
const instance = await scene.add(gltf, {
    position: [0, 0, 0],
    scale: [0.1, 0.1, 0.1],
    rotate: [0, 1, 0, Math.PI / 2],
});
if ((instance as any).AnimationGroup?.[2]) {
    (instance as any).AnimationGroup[2].play('loop');
}
