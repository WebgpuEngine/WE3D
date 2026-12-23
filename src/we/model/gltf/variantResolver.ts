/**
 * S9-2-b · KHR_materials_variants 消费点（RFC-04 §2.2 / S9-2-b D1=A / D2=A / D3=A）。
 *
 * 解析 glTF JSON 里的 variant 定义与 primitive mapping，建立：
 * - 全局 variant 名集合（listVariants）；
 * - (primitive 的初始 materialIndex, variantName) → 目标 materialIndex 的映射（首个命中规则）。
 *
 * 纯函数 + import type，零运行时依赖；加载期按 active variant 重映射 materialIndex（D2=A），
 * 不改 WGSL / lobe / bindgroup 契约（bit31 仅作数据标记，不参与 FS 特化）。
 */
import type { GLTF } from '@gltf-transform/core';

/** variant 映射表：初始 materialIndex → (variantName → 目标 materialIndex)。 */
export type T_VariantMapping = Map<number, Map<string, number>>;

interface I_VariantBlock {
    variants?: number[];
    material?: number;
}

/** 从 glTF 顶层 extensions.KHR_materials_variants 读 variant 名列表。 */
export function listMaterialVariants(gltf: GLTF.IGLTF | undefined): string[] {
    const block = gltf?.extensions?.['KHR_materials_variants'] as
        { variants?: { name?: string }[] } | undefined;
    return (block?.variants ?? []).map((v, i) => v.name ?? `variant_${i}`);
}

/**
 * 建立 variant 映射表。遍历所有 mesh primitives 的 extensions.KHR_materials_variants.mappings：
 * 每个 mapping 的 variants（索引数组）对应一个 material；对同一初始 materialIndex，
 * 取**首个命中 active variant 的 mapping**（官方规则）。
 */
export function buildVariantMapping(gltf: GLTF.IGLTF): T_VariantMapping {
    const names = listMaterialVariants(gltf);
    const result: T_VariantMapping = new Map();
    for (const mesh of gltf.meshes ?? []) {
        for (const primitive of mesh.primitives ?? []) {
            const initialMaterial = primitive.material;
            if (typeof initialMaterial !== 'number') continue;
            const ext = primitive.extensions?.['KHR_materials_variants'] as
                { mappings?: I_VariantBlock[] } | undefined;
            for (const mapping of ext?.mappings ?? []) {
                const targetMaterial = mapping.material;
                if (typeof targetMaterial !== 'number') continue;
                for (const variantIndex of mapping.variants ?? []) {
                    const name = names[variantIndex];
                    if (name === undefined) continue;
                    let perMaterial = result.get(initialMaterial);
                    if (!perMaterial) {
                        perMaterial = new Map();
                        result.set(initialMaterial, perMaterial);
                    }
                    // 首个命中规则：已存在则不覆盖。
                    if (!perMaterial.has(name)) perMaterial.set(name, targetMaterial);
                }
            }
        }
    }
    return result;
}

/** 按 active variant 解析实际 materialIndex；无匹配时返回初始 materialIndex（默认材质）。 */
export function resolveVariantMaterialIndex(
    initialMaterial: number,
    variantName: string | undefined,
    mapping: T_VariantMapping,
): number {
    if (!variantName) return initialMaterial;
    return mapping.get(initialMaterial)?.get(variantName) ?? initialMaterial;
}
