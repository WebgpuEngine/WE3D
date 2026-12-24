import {
    IV_Scene,
    initScene,
    PerspectiveCamera,
    AmbientLight,
    DirectionalLight,
    createGLTFModel,
} from '@we3d';

declare global {
    interface Window {
        scene: any;
        gltf: any;
    }
}

// S9-2-a · EXT_mesh_gpu_instancing：官方 SimpleInstancing（125 个实例，5×5×5 网格，范围 0..10）。
// 扩展挂在 node.extensions，消费点 gpuInstancingApplier → I_entityInstance。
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
    // 实例为 5×5×5 网格（0..10，中心 (5,5,5)），高俯视角俯瞰全阵列
    position: [5, 32, 18],
    lookAt: [5, 5, 5],
});
await scene.add(camera);

await scene.add(new DirectionalLight({ color: [1, 1, 1], direction: [1, 1, 1], intensity: 3 }));
await scene.add(new AmbientLight({ color: [1, 1, 1], intensity: 0.2 }));

const gltf = await createGLTFModel({
    scene,
    url: '/models/gltf/base/official_s9/SimpleInstancing/SimpleInstancing.glb',
});
window.gltf = gltf;
await scene.add(gltf);
