/**
 * S8-5 P0 · PCSS 泊松盘边界与双重生成专项 e2e 用例（简短示例）。
 * 触发 shadowMapVisibilityPCSS：点光源 shadow:true + 遮挡球 + 接影地面；
 * 两个重叠球制造半影，覆盖 findBlocker 与 PCF 两段泊松盘采样。
 * 固定相机 / 无动画，保证截图基线稳定。
 */
import {
    AmbientLight,
    IV_MeshEntity,
    IV_PBRMaterial,
    IV_Scene,
    initScene,
    Mesh,
    PerspectiveCamera,
    PBRMaterial,
    PlaneGeometry,
    PointLight,
    SphereGeometry,
} from '@we3d';

declare global {
    interface Window {
        scene: unknown;
    }
}

const input: IV_Scene = {
    canvas: 'render',
    backgroudColor: [0, 0, 0, 1],
};
const scene = await initScene({ initConfig: input });
window.scene = scene;

const camera = new PerspectiveCamera({
    fov: (2 * Math.PI) / 5,
    aspect: scene.aspect,
    near: 0.01,
    far: 100,
    position: [0, 5, 7],
    lookAt: [0, 0, 0],
    controlType: 'arcball',
});
await scene.add(camera);

const materialOption: IV_PBRMaterial = {
    color: [0.8, 0.8, 0.85, 1],
    roughness: 0.6,
    metallic: 0.0,
};
const sphereGeometry = new SphereGeometry({ radius: 0.8, widthSegments: 32, heightSegments: 32 });
await scene.add({
    entity: new Mesh({
        attributes: { geometry: sphereGeometry },
        material: new PBRMaterial(materialOption),
    } as IV_MeshEntity),
    name: 'occluder-a',
    position: [-0.6, 0.8, 0],
});
await scene.add({
    entity: new Mesh({
        attributes: { geometry: sphereGeometry },
        material: new PBRMaterial(materialOption),
    } as IV_MeshEntity),
    name: 'occluder-b',
    position: [0.6, 0.8, 0],
});

const ground = new Mesh({
    attributes: { geometry: new PlaneGeometry({ width: 12, height: 12 }) },
    material: new PBRMaterial({ color: [0.5, 0.5, 0.5, 1], roughness: 1, metallic: 0 }),
    rotate: [1, 0, 0, -Math.PI / 2],
} as IV_MeshEntity);
await scene.add(ground);

// 三盏 shadow 灯放大 PCSS 采样（修越界前每灯每像素 2×101 次、含 1 次越界零值样本），覆盖 findBlocker 与 PCF 两段。
for (const pos of [
    [0, 4, 2],
    [2, 3.5, -1],
    [-2, 3.5, -1],
] as [number, number, number][]) {
    await scene.add(
        new PointLight({ position: pos, color: [1, 1, 1], intensity: 8, shadow: true }),
    );
}

await scene.add(new AmbientLight({ color: [1, 1, 1], intensity: 0.05 }));
