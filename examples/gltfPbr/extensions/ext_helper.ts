import {
    PerspectiveCamera,
    IV_Scene,
    E_ToneMappingType,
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
    // 单变量实验：关闭 ACES tone mapping（linear 直通），验证暗色是否来自 tone mapping。
    const input: IV_Scene = {
        canvas: 'render',
        backgroudColor: [8, 8, 8, 1],
        toneMapping: E_ToneMappingType.linear,
    };
    const scene = await initScene({ initConfig: input });
    // pine_attic_2k 的 prefiltered 反射偏暗，示例提高 IBL 强度以显出清漆层差异（仅示例，不改引擎默认）。
    (scene as any).gltfPbrIblIntensity = 8;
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
            // IBL 环境：pine_attic_2k（polyhaven），SH 取该环境 sh.txt 原值；
            // 相比 sky/golden_gate_hills，室内环境反射结构更清晰，清漆层差异更易辨认。
            sh: [
                0.892405390739441, 0.822372555732727, 0.742882370948792,
                0.363260120153427, 0.287812232971191, 0.308403253555298,
                0.402881264686584, 0.481065690517426, 0.550189137458801,
                -0.088714323937893, -0.093073576688766, -0.096587993204594,
                -0.029264636337757, -0.042779047042131, -0.050324551761150,
                0.168970569968224, 0.236878886818886, 0.300929397344589,
                0.163660973310471, 0.184374451637268, 0.200629562139511,
                -0.203119948506355, -0.214579626917839, -0.220290645956993,
                -0.009975957684219, -0.002223560353741, 0.016269488260150,
            ],
            prefilteredCubeMap: '/IBL/pine_attic_2k/ktx1/output_ibl.ktx',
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
