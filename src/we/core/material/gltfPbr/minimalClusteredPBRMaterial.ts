import { E_shaderRegisterAlianName } from '../../SHR/include';
import { GltfPBRMaterial, type IV_GltfPBRMaterial } from './GltfPBRMaterial';

/**
 * Sponza 多点光对照专用的精简 PBR 材质。
 *
 * 复用 GltfPBRMaterial 的 uniform / bindgroup 布局，但 clusteredForward 走
 * material.minimalClusteredPbr.* 着色器：特性编译期固定，无 IBL / 阴影 /
 * 透射 / 多 lobe，只做标准 Cook-Torrance 光照，用于同口径性能对照。
 */
export class MinimalClusteredPBRMaterial extends GltfPBRMaterial {
    constructor(input: IV_GltfPBRMaterial) {
        super(input);
        this.clusteredForwardShaderAliases = [
            E_shaderRegisterAlianName['material.minimalClusteredPbr.clusteredForward'],
            E_shaderRegisterAlianName['material.minimalClusteredPbr.clusteredForwardPicking'],
        ];
    }
}
