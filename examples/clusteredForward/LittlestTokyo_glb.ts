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

// LittlestTokyo（带 skin + animation）走 gltfPbr 材质路径。
// 注意：同名 .glb 为 KHR_draco_mesh_compression 版本，当前引擎在 Draco + skin 组合下
// 会产生顶点缓冲范围错误（legacy / gltfPbr 两条路径均复现，非本材质路径问题），
// 因此示例加载同目录的非压缩 .gltf，画面与官方模型一致。
// 照明使用与天空盒同源的 IBL（pine_attic_2k），无 DirectionalLight / AmbientLight。
// clusteredForward 允许 cubeSky 材质作为天空盒，模型仍走 gltfPbr 分簇光照路径。
// 使用 clusteredForward 渲染模式：场景灯表为空，但仍走分簇光照 pass 与对应 GBuffer。
// 相机 / 缩放沿用已验证的 examples/model/gltf/base/mesh/LittlestTokyo.ts；
// 仅作为人工示例，不纳入 e2e（AGENTS.md §三.5）。
const input: IV_Scene = {
    canvas: 'render',
    backgroudColor: [0, 0, 0, 0.31],
    reversedZ: true,
    renderMode: 'clusteredForward',
    toneMapping: E_ToneMappingType.linear,
};
const scene = await initScene({ initConfig: input });
window.scene = scene;
scene.lightsManager.ambientLight.Intensity = 0;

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

// skybox：与 IBL 同源的 pine_attic_2k，便于肉眼确认反射内容。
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
    scale: [4000, 4000, 4000],
} as IV_MeshEntity);
await scene.add(skyMesh);

const camera = new PerspectiveCamera({
    fov: (2 * Math.PI) / 5,
    aspect: scene.aspect,
    near: 0.01,
    far: 5000,
    position: [3, 3, 650],
    lookAt: [0, 0, 0],
    controlType: 'orbit',
});
await scene.add(camera);

const gltf = await createGLTFModel({
    name: 'LittlestTokyo',
    scene,
    url: '/models/gltf/model/LittlestTokyo/LittlestTokyo.gltf',
    materialMode: 'gltfPbr',
});
window.gltf = gltf;
const instance = await scene.add(gltf, { scale: [1, 1, 1] });
if ((instance as any).AnimationGroup?.[0]) {
    (instance as any).AnimationGroup[0].play('loop');
}
