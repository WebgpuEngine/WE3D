import {
    PerspectiveCamera,
    IV_Scene,
    initScene,
    IBL,
    createGLTFModel,
    PlaneGeometry,
    Mesh,
    IV_MeshEntity,
    TextureMaterial,
    Texture,
} from '@we3d';

declare global {
    interface Window {
        scene: any;
        gltf: any;
        ibl: any;
    }
}

/**
 * S2-E1：8 项扩展 e2e 统一加载 Khronos O5 官方 Compare* 资产。
 * 官方 GLB 自带两球（clearcoat 为三球）对照场景、内嵌纹理与棋盘背板，
 * 与官网 Babylon.js Sandbox 截图采用同一模型，避免程序化单球无法体现扩展差异。
 */
export async function setupExtScene(modelName: string): Promise<void> {
    // ACES 会把线性 1.0 映射到约 0.8，需提高清屏值使最终背景为纯白
    const input: IV_Scene = { canvas: 'render', backgroudColor: [8, 8, 8, 1] };
    const scene = await initScene({ initConfig: input });
    window.scene = scene;

    // CompareClearcoat 的三球横向跨度 ±1.1，需更远的相机避免左右球被裁切；
    // CompareAnisotropy 的球体网格中心在局部 z=0.5，旋转后整体偏上，需抬高相机视点使其居中。
    const cameraZ = modelName === 'CompareClearcoat' ? 3.8 : 2.4;
    const cameraY = modelName === 'CompareAnisotropy' ? 0.5 : 0;
    const camera = new PerspectiveCamera({
        fov: (2 * Math.PI) / 7,
        aspect: scene.aspect,
        near: 0.01,
        far: 100,
        position: [0, cameraY, cameraZ],
        lookAt: [0, cameraY, 0],
        controlType: 'arcball',
    });
    await scene.add(camera);

    const ibl = new IBL(scene, {
        enable: true,
        ibl: {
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
            ].map((v) => v * 4),
            prefilteredCubeMap: '/IBL/sky/ktx1/output_ibl.ktx',
        },
        shAlreadyPreMultiplyConst: true,
    });
    await ibl.init();
    window.ibl = ibl;

    // 透明类用例：官方截图为满屏棋盘格，模型自带背板只覆盖中间，补一张全屏背板。
    if (['CompareIor', 'CompareTransmission', 'CompareVolume'].includes(modelName)) {
        const bgTexture = new Texture(
            { source: '/resource/images/checkerboard_512.png' },
            scene.device,
            scene,
        );
        await bgTexture.init(scene);
        await bgTexture.readyForGPU();
        (scene as any).transmissionBackground = bgTexture;

        const checker = new Mesh({
            attributes: { geometry: new PlaneGeometry({ width: 8, height: 8 }) },
            material: new TextureMaterial({ texture: '/resource/images/checkerboard_512.png' }),
            position: [0, 0, -0.9],
        } as IV_MeshEntity);
        await scene.add(checker);
    }

    const gltf = await createGLTFModel({
        scene,
        url: `/models/gltf/base/extensions/${modelName}/${modelName}.glb`,
        materialMode: 'gltfPbr',
    });
    window.gltf = gltf;
    await scene.add(gltf);
}
