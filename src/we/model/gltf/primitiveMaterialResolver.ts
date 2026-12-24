/**
 * S9-2-b · primitive 材质选择（含 variant 重映射），从 gltf.ts 外提以保持文件 <1000 行。
 *
 * D2=A：加载期按 active variant 重映射 materialIndex；D3=A：所有被引用的材质已预建，
 * 此处只按索引取引用。不改 WGSL / lobe / bindgroup。
 */
import type { GLTF } from '@gltf-transform/core';
import { resolveVariantMaterialIndex, type T_VariantMapping } from './variantResolver';

export interface I_PrimitiveMaterialResult<TMaterial = unknown> {
    material: TMaterial | undefined;
    cullMode: GPUCullMode;
    materialIndex?: number;
}

/** 按 active variant 解析 primitive 的实际材质与 cullMode；无材质时由调用方取 default。 */
export function resolvePrimitiveMaterial<TMaterial = unknown>(
    primitive: GLTF.IMeshPrimitive,
    activeVariant: string | undefined,
    variantMapping: T_VariantMapping,
    getMaterialDef: (index: number) => GLTF.IMaterial | undefined,
    getMaterialMap: (index: number) => TMaterial | undefined,
): I_PrimitiveMaterialResult<TMaterial> {
    const materialIndex =
        primitive.material != undefined
            ? resolveVariantMaterialIndex(primitive.material, activeVariant, variantMapping)
            : undefined;
    let cullMode: GPUCullMode = 'back';
    if (materialIndex != undefined) {
        if (getMaterialDef(materialIndex)?.doubleSided === true) cullMode = 'none';
    }
    return {
        material: materialIndex != undefined ? getMaterialMap(materialIndex) : undefined,
        cullMode,
        materialIndex,
    };
}
