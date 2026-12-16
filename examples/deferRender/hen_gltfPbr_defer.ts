import { runModelPerfCompare } from './modelPerfCompare';

await runModelPerfCompare({
    label: 'hen',
    asset: 'hen.glb',
    url: '/models/gltf/model/hen.glb',
    reversedZ: true,
    skyScale: 60,
    camera: {
        fov: (2 * Math.PI) / 5,
        near: 0.01,
        far: 100,
        position: [3, 3, 2],
        lookAt: [0, 0, 0],
    },
    instance: { scale: [3, 3, 3] },
    animationIndex: 0,
});
