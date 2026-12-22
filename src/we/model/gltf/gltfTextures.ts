import { T_ModelResKind } from '../../core/model/BaseModel';
import { Texture } from '../../core/texture/texture';
import type { GLTFModel } from './gltf';

/**
 * 第 3 期巨型文件拆分（C7）：GLTFModel 的纹理/采样器初始化。
 * scope 用 import type 引入主类（编译后擦除，无运行时环）；
 * 自由函数内保留 scope.getRes() 等虚调用形式，写回全部作用于 scope 本体。
 * 函数体逐字搬移，仅把代码行里的 this. 改为 scope.；注释文本保持原样。
 */

/** glTF 2.0 §5.30 sampler 枚举。 */
const V_GLTF_NEAREST = 9728;
const V_GLTF_LINEAR = 9729;
const V_GLTF_NEAREST_MIPMAP_NEAREST = 9984;
const V_GLTF_LINEAR_MIPMAP_NEAREST = 9985;
const V_GLTF_NEAREST_MIPMAP_LINEAR = 9986;
const V_GLTF_LINEAR_MIPMAP_LINEAR = 9987;
const V_GLTF_CLAMP_TO_EDGE = 33071;
const V_GLTF_MIRRORED_REPEAT = 33648;
const V_GLTF_REPEAT = 10497;

/** 按 glTF wrap 枚举映射 WebGPU addressMode；缺省（含非法值）按规范回 REPEAT。 */
function mapGltfWrapMode(wrap: number | undefined): GPUAddressMode {
    switch (wrap) {
        case V_GLTF_CLAMP_TO_EDGE:
            return 'clamp-to-edge';
        case V_GLTF_MIRRORED_REPEAT:
            return 'mirror-repeat';
        case V_GLTF_REPEAT:
        default:
            return 'repeat';
    }
}

/**
 * 初始化采样器：按 glTF 2.0 §5.30 的 sampler 定义逐一映射，不含任何资产专属分支。
 * 缺省值：magFilter=LINEAR、minFilter=LINEAR_MIPMAP_LINEAR、wrapS/wrapT=REPEAT。
 * bindingType 由最终生效的 min/mag/mipmap 组合推导：三者全 nearest 才是 non-filtering。
 */
export function initSamplers(scope: GLTFModel) {
    scope.modelRes.sampler.set('default', scope.scene.resourcesGPU.defaults.getSampler('linear'));
    const samplers = scope.DataLoader.getSamplers();
    if (!samplers) return;

    for (const i in samplers) {
        const samplerData = samplers[i];

        const magFilter: GPUFilterMode =
            samplerData.magFilter === V_GLTF_NEAREST ? 'nearest' : 'linear';

        let minFilter: GPUFilterMode = 'linear';
        let mipmapFilter: GPUFilterMode = 'linear';
        switch (samplerData.minFilter ?? V_GLTF_LINEAR_MIPMAP_LINEAR) {
            case V_GLTF_NEAREST:
                minFilter = 'nearest';
                mipmapFilter = 'nearest';
                break;
            case V_GLTF_LINEAR:
                minFilter = 'linear';
                mipmapFilter = 'nearest';
                break;
            case V_GLTF_NEAREST_MIPMAP_NEAREST:
                minFilter = 'nearest';
                mipmapFilter = 'nearest';
                break;
            case V_GLTF_LINEAR_MIPMAP_NEAREST:
                minFilter = 'linear';
                mipmapFilter = 'nearest';
                break;
            case V_GLTF_NEAREST_MIPMAP_LINEAR:
                minFilter = 'nearest';
                mipmapFilter = 'linear';
                break;
            case V_GLTF_LINEAR_MIPMAP_LINEAR:
            default:
                minFilter = 'linear';
                mipmapFilter = 'linear';
                break;
        }

        // WebGPU 要求 non-filtering sampler 的 min/mag/mipmap 全为 nearest。
        const samplerBindingType: GPUSamplerBindingType =
            minFilter === 'nearest' && magFilter === 'nearest' && mipmapFilter === 'nearest'
                ? 'non-filtering'
                : 'filtering';

        const perSampler = scope.device.createSampler({
            label: samplerData.name || i,
            magFilter,
            minFilter,
            mipmapFilter,
            addressModeU: mapGltfWrapMode(samplerData.wrapS),
            addressModeV: mapGltfWrapMode(samplerData.wrapT),
        });
        scope.modelRes.sampler.set(Number(i), perSampler);
        scope.modelRes.GPUSamplerBindingType.set(Number(i), samplerBindingType);
    }
}

export async function initGPUTextures(scope: GLTFModel) {
    const defaultGPUTexture = scope.scene.resourcesGPU.defaults.defaultGPUTexture;
    scope.modelRes.GPUTexture.set('default', defaultGPUTexture);
    // let images = this.DataLoader.getImages();
    // if (images) {
    //     for (let i in images) {
    //         let perImageData = await this.DataLoader.getImage(Number(i));
    //         if (!perImageData) {
    //             continue;
    //         }
    //         let gpuTexture = this.device.createTexture({
    //             label: i,
    //             size: [perImageData.width, perImageData.height],
    //             format: "rgba8unorm-srgb",
    //             usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    //         });
    //         this.device.queue.copyExternalImageToTexture(
    //             { source: perImageData as ImageBitmap, flipY: false }, //翻转Y轴,纹理错误
    //             /**
    //              * 存储的纹理像素不得进行预乘
    //              * https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#reference-material-pbrmetallicroughness
    //              */
    //             { texture: gpuTexture, premultipliedAlpha: false },
    //             [perImageData.width, perImageData.height]
    //         );
    //         this.modelRes.GPUTexture.set(Number(i), gpuTexture);
    //     }
    // }
}

export async function getGPUTexture(
    scope: GLTFModel,
    id: number | string,
    format: GPUTextureFormat = 'rgba8unorm-srgb',
    premultipliedAlpha: boolean = false,
) {
    const images = scope.DataLoader.getImages();
    if (images) {
        const colorSpaceConversion: ColorSpaceConversion =
            format === 'rgba8unorm' ? 'none' : 'default';
        // S9-1-b：优先走完整 mip 链（KTX2 多级）；loader 未提供时回退单 level。
        const mipLevels = await scope.DataLoader.getImageLevels?.(Number(id), colorSpaceConversion);
        const levels: ImageBitmap[] | undefined =
            mipLevels && mipLevels.length > 0
                ? mipLevels
                : [await scope.DataLoader.getImage(Number(id), colorSpaceConversion)].filter(
                      (item): item is ImageBitmap => Boolean(item),
                  );
        if (!levels || levels.length === 0) {
            console.error('getGPUTextures error, id:', id);
            return;
        }
        const gpuTexture = scope.device.createTexture({
            label: id.toString(),
            size: [levels[0].width, levels[0].height],
            mipLevelCount: levels.length,
            format: format,
            usage:
                GPUTextureUsage.TEXTURE_BINDING |
                GPUTextureUsage.COPY_SRC |
                GPUTextureUsage.COPY_DST |
                GPUTextureUsage.RENDER_ATTACHMENT,
        });
        for (let i = 0; i < levels.length; i++) {
            const level = levels[i];
            scope.device.queue.copyExternalImageToTexture(
                { source: level as ImageBitmap, flipY: false }, //翻转Y轴,纹理错误
                /**
                 * 存储的纹理像素不得进行预乘
                 * https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#reference-material-pbrmetallicroughness
                 */
                { texture: gpuTexture, premultipliedAlpha: premultipliedAlpha, mipLevel: i },
                [level.width, level.height],
            );
        }
        scope.modelRes.GPUTexture.set(`${Number(id)}:${format}:${premultipliedAlpha}`, gpuTexture);
        return gpuTexture;
    } else {
        console.error('images not found.');
    }
}

/**
 * 初始化纹理
 * 1、按照gltf的texture，初始化纹理
 */
export async function initTextures(scope: GLTFModel) {
    const defaultTexture = scope.scene.resourcesGPU.defaults.defaultTexture;
    scope.modelRes.texture.set('default', defaultTexture);
    // let textures = this.DataLoader.getTextures();
    // if (textures)
    //     for (let i in textures) {
    //         let perTextureData = textures[i];
    //         let sampler: GPUSampler | undefined = undefined;
    //         if (perTextureData.sampler !== undefined) {
    //             // sampler = this.modelRes.sampler.get(Number(perTextureData.sampler));
    //             sampler = <GPUSampler>this.getRes(T_ModelResKind.sampler, perTextureData.sampler);
    //         }
    //         let gpuTexture: GPUTexture;
    //         if (perTextureData.source !== undefined) {
    //             gpuTexture = <GPUTexture>this.getRes(T_ModelResKind.GPUTexture, perTextureData.source);
    //         }
    //         else {
    //             gpuTexture = <GPUTexture>this.getRes(T_ModelResKind.GPUTexture, "default");
    //         }
    //         let perTexture = new Texture({
    //             source: gpuTexture,
    //             sampler: sampler,
    //             samplerBindingType: this.modelRes.GPUSamplerBindingType.get(Number(perTextureData.sampler)),
    //         }, this.device, this.scene);
    //         await perTexture.init(this.scene);
    //         this.modelRes.texture.set(Number(i), perTexture);
    //     }
}

export async function getTexture(
    scope: GLTFModel,
    id: number,
    format: GPUTextureFormat = 'rgba8unorm-srgb',
    premultipliedAlpha: boolean = false,
) {
    const textures = scope.DataLoader.getTextures();
    if (textures) {
        const perTextureData = textures[id];
        let sampler: GPUSampler | undefined = undefined;
        if (perTextureData.sampler !== undefined) {
            // sampler = this.modelRes.sampler.get(Number(perTextureData.sampler));
            sampler = (await scope.getRes(
                T_ModelResKind.sampler,
                perTextureData.sampler,
            )) as GPUSampler;
        }
        let gpuTexture: GPUTexture;
        if (perTextureData.source !== undefined) {
            gpuTexture = (await scope.getRes(T_ModelResKind.GPUTexture, perTextureData.source, {
                format,
                premultipliedAlpha,
            })) as GPUTexture;
        } else {
            gpuTexture = (await scope.getRes(T_ModelResKind.GPUTexture, 'default')) as GPUTexture;
        }
        const perTexture = new Texture(
            {
                name: scope.Name + ' texture:' + id.toString(),
                source: gpuTexture,
                sampler: sampler,
                samplerBindingType: scope.modelRes.GPUSamplerBindingType.get(
                    Number(perTextureData.sampler),
                ),
            },
            scope.device,
            scope.scene,
        );
        await perTexture.init(scope.scene);
        scope.modelRes.texture.set(`${id}:${format}:${premultipliedAlpha}`, perTexture);
        return perTexture;
    } else {
        throw new Error('textures not found.');
    }
}

/**
 * https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#reference-textureinfo
 *
 */
export function initTextureInfo(_scope: GLTFModel) {}
