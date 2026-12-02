import {
    PerspectiveCamera,
    IV_Scene,
    initScene,
    IV_MeshEntity,
    Mesh,
    SphereGeometry,
    DirectionalLight,
    GltfPBRMaterial,
    AmbientLight,
    createDefaultGltfMaterialDescription,
    Texture,
} from '@we3d';

declare global {
    interface Window {
        scene: any;
        DC: any;
    }
}

// S2-C1：纹理链端到端回归。
// 用程序化 2×2 棋盘格纹理覆盖 baseColor / metallicRoughness / normal / occlusion / emissive，
// 并给 baseColor 套 KHR_texture_transform T·R·S（offset / rotation / scale / texCoord=1）。
// 固定相机 / 光照 / 球体 / 参数，作为 GPU 视觉回归基线。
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
    controlType: 'arcball',
});
await scene.add(camera);

const onelight = new DirectionalLight({
    color: [1, 1, 1],
    direction: [0, 1, 0],
    intensity: 1,
});
await scene.add(onelight);
await scene.add(new AmbientLight({ color: [1, 1, 1], intensity: 0.0006 }));

const geometry = new SphereGeometry({ widthSegments: 128, heightSegments: 128 });

function makeCheckerCanvas(colors: string[]): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = 2;
    canvas.height = 2;
    const ctx = canvas.getContext('2d')!;
    for (let i = 0; i < 4; i++) {
        ctx.fillStyle = colors[i % colors.length];
        ctx.fillRect(i % 2, Math.floor(i / 2), 1, 1);
    }
    return canvas;
}

const nearestSampler: GPUSamplerDescriptor = {
    magFilter: 'nearest',
    minFilter: 'nearest',
    addressModeU: 'repeat',
    addressModeV: 'repeat',
};

function makeCheckerTexture(colors: string[]): Texture {
    return new Texture(
        {
            source: makeCheckerCanvas(colors),
            sampler: nearestSampler,
            samplerBindingType: 'filtering',
        },
        scene.device,
        scene,
    );
}

function makeTextureRef(): {
    index: number;
    texCoord: number;
    channels: 'rgb-srgb+a-linear';
    colorSpace: 'mixed:srgb-rgb,linear-a';
    sampler: {
        wrapS: null;
        wrapT: null;
        magFilter: null;
        minFilter: null;
    };
    transform: null;
    sourceStatus: 'ok';
} {
    return {
        index: 0,
        texCoord: 0,
        channels: 'rgb-srgb+a-linear',
        colorSpace: 'mixed:srgb-rgb,linear-a',
        sampler: { wrapS: null, wrapT: null, magFilter: null, minFilter: null },
        transform: null,
        sourceStatus: 'ok',
    };
}

const description = createDefaultGltfMaterialDescription();
description.pbrMetallicRoughness.baseColorFactor = [1, 1, 1, 1];
description.pbrMetallicRoughness.metallicFactor = 1;
description.pbrMetallicRoughness.roughnessFactor = 1;
description.emissiveFactor = [1, 1, 1];
description.pbrMetallicRoughness.baseColorTexture = {
    ...makeTextureRef(),
    transform: {
        offset: [0.1, 0.2],
        rotation: Math.PI / 8,
        scale: [2, 2],
        texCoordOverride: 1,
    },
};
description.pbrMetallicRoughness.metallicRoughnessTexture = makeTextureRef();
description.normalTexture = { ...makeTextureRef(), scale: 0.8 };
description.occlusionTexture = { ...makeTextureRef(), strength: 0.5 };
description.emissiveTexture = makeTextureRef();
description.featureMask = '0x000000000000037F'; // core 0..4 纹理 + texCoord1Plus + textureTransform
const material = new GltfPBRMaterial({
    description,
    textures: {
        baseColor: makeCheckerTexture(['#ff5050', '#50ff50', '#5050ff', '#ffff50']),
        metallicRoughness: makeCheckerTexture(['#000000', '#00ff00', '#0000ff', '#ffffff']),
        normal: makeCheckerTexture(['#8080ff', '#ff80ff', '#80ffff', '#8080ff']),
        occlusion: makeCheckerTexture(['#400000', '#ff0000', '#800000', '#200000']),
        emissive: makeCheckerTexture(['#140000', '#001400', '#000014', '#141414']),
    },
});

const mesh = new Mesh({
    attributes: { geometry },
    material,
} as IV_MeshEntity);
await scene.add(mesh);
