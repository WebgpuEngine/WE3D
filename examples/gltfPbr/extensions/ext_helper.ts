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
            // IBL 单变量实验：统一换为 glTF 官方 Cannon_Exterior 环境（与 ibl_gltfPbr.html 一致），
            // SH 取 sh.txt 原值，无 sky 专用的经验 ×4。
            sh: [
                5.240066196, 5.505549601, 5.734149948,
                -2.373175913, -2.574824063, -2.848303014,
                -0.39215289, -0.382541975, -0.353363999,
                -0.725764307, -0.824569222, -0.925501807,
                0.573431954, 0.607077198, 0.647250103,
                0.293642991, 0.314103387, 0.337435805,
                -0.408072295, -0.424308603, -0.436259382,
                0.129556656, 0.126047726, 0.107278611,
                -0.446779229, -0.419273439, -0.422883258,
            ],
            prefilteredCubeMap: '/IBL/gltfOfficial/Cannon_Exterior/ktx1/output_ibl.ktx',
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
