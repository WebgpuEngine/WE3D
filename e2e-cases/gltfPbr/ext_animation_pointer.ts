import {
    IV_Scene,
    initScene,
    PerspectiveCamera,
    AmbientLight,
    DirectionalLight,
    createGLTFModel,
    E_AnimationPlayType,
} from '@we3d';

declare global {
    interface Window {
        scene: any;
        gltf: any;
        node: any;
    }
}

// S9-2-c · KHR_animation_pointer：官方 AnimatedColorsCube。
// 与 examples/gltfPbr/extensions/ext_animation_pointer.ts 同相机 / 光照 / 播放参数；
// pointer 指向 /materials/0/pbrMetallicRoughness/baseColorFactor（整向量 VEC4），
// MaterialPointerAnimation 每帧把插值颜色写回材质 uniform（D1=A / D2=A）。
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
    position: [0, 0, 3],
    lookAt: [0, 0, 0],
});
await scene.add(camera);

await scene.add(new DirectionalLight({ color: [1, 1, 1], direction: [1, 1, 1], intensity: 3 }));
await scene.add(new AmbientLight({ color: [1, 1, 1], intensity: 0.2 }));

const gltf = await createGLTFModel({
    scene,
    url: '/models/gltf/base/official_s9/AnimatedColorsCube/AnimatedColorsCube.glb',
});
window.gltf = gltf;
const node = await scene.add(gltf);
window.node = node;

// e2e 约定：固定播放 0.5 秒后停在当前帧，保证 pointer 颜色写入结果可复现
node.AnimationGroup?.forEach((group: any) => {
    group.play({
        speed: 1,
        mode: { type: E_AnimationPlayType.time, time: 0.5 },
        stopToFirst: false,
    });
});
