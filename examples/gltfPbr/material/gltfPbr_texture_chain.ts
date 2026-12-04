import {
    PerspectiveCamera,
    IV_Scene,
    E_ToneMappingType,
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

// S2-C1 / P-09：纹理链端到端验证。
// baseColor 使用 2×2 四色棋盘 + KHR_texture_transform（绕中心旋转 -22.5°，uv0），
// MR/normal/occlusion/emissive 保持均匀语义，避免与颜色判读互相干扰。
// 固定相机 / 光照 / 球体 / 参数，作为人工确认用的视觉示例。
const input: IV_Scene = {
    canvas: 'render',
    backgroudColor: [0, 0, 0, 1],
    toneMapping: E_ToneMappingType.linear,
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
// 球体默认 UV 的正面半球只覆盖 u∈[0,0.5]，2×2 纹理的右半列会落到背面。
// 纹理链验证需要正面完整覆盖 [0,1]²，因此改用基于局部 XY 的平面 UV。
const planarUv: number[] = [];
const rotation = -Math.PI / 8;
const c = Math.cos(rotation);
const s = Math.sin(rotation);
for (let i = 0; i < geometry.buffer.position.length; i += 3) {
    const u = geometry.buffer.position[i] * 0.5 + 0.5;
    const v = geometry.buffer.position[i + 1] * 0.5 + 0.5;
    // 绕棋盘中心旋转 -22.5°，直接烘焙进 UV，避免 transform 的中心补偿在球面上产生歧义。
    planarUv.push(0.5 + c * (u - 0.5) - s * (v - 0.5), 0.5 + s * (u - 0.5) + c * (v - 0.5));
}
geometry.buffer.uv = planarUv;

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
        offset: [0, 0],
        rotation: 0,
        scale: [1, 1],
        texCoordOverride: 0,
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
        // MR/normal/occlusion/emissive 保持均匀语义，让高光只由 baseColor 的色区决定，
        // 避免把 2×2 棋盘的 metallic/roughness/normal 差异误判为纹理链错误。
        metallicRoughness: makeCheckerTexture(['#004c80', '#004c80', '#004c80', '#004c80']),
        normal: makeCheckerTexture(['#8080ff', '#8080ff', '#8080ff', '#8080ff']),
        occlusion: makeCheckerTexture(['#ffffff', '#ffffff', '#ffffff', '#ffffff']),
        emissive: makeCheckerTexture(['#000000', '#000000', '#000000', '#000000']),
    },
});

const mesh = new Mesh({
    attributes: { geometry },
    material,
} as IV_MeshEntity);
await scene.add(mesh);
