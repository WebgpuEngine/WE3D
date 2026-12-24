import { runModelPerfCompare } from './modelPerfCompare';

await runModelPerfCompare({
    label: 'Fox',
    asset: 'Fox.glb',
    url: '/models/gltf/model/Fox/glTF-Binary/Fox.glb',
    reversedZ: false,
    skyScale: 400,
    camera: {
        fov: (2 * Math.PI) / 5,
        near: 0.1,
        far: 500,
        position: [0, 10, 20],
        lookAt: [0, 0, 0],
    },
    instance: {
        position: [0, 0, 0],
        scale: [0.1, 0.1, 0.1],
        rotate: [0, 1, 0, Math.PI / 2],
    },
    animationIndex: 2,
});
