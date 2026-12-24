/**
 * S9-2-b/c · KHR_animation_pointer 消费点（S9-2-c D1=A：限定材质 factor 子集）。
 *
 * 解析 glTF animation channel 的 JSON Pointer（如
 * `/materials/0/pbrMetallicRoughness/baseColorFactor/1`），映射到可写的 uniform 目标。
 * 纯函数 + import type，零运行时依赖；非支持目标返回 undefined（加载层 warn + skip）。
 */
export type T_AnimatedMaterialFactor =
    | 'baseColorFactor'
    | 'emissiveFactor'
    | 'metallicFactor'
    | 'roughnessFactor'
    | 'transmissionFactor'
    | 'diffuseTransmissionFactor'
    | 'dispersion';

/** 材质 factor 目标：materialIndex + factor 名 + 可选分量下标（标量 factor 为 -1）。 */
export interface I_MaterialFactorPointer {
    materialIndex: number;
    factor: T_AnimatedMaterialFactor;
    /** 向量分量下标（0..3）；标量 factor 取 -1；整向量取 -2（官方 AnimatedColorsCube 指向整个 baseColorFactor）。 */
    component: number;
    /** 逐帧写入 uniform 的槽位键（对应 T_GltfPbrUniformViews 的字段名）。 */
    uniformSlot: 'baseColorFactor' | 'emissiveFactor' | 'mrAlpha' | 'transmission';
    /** 在 uniformSlot 内的起始下标（baseColorFactor:0..3, mrAlpha: metallic=0/roughness=1, transmission: dispersion=2/diffuse=3）。 */
    slotOffset: number;
}

const V_FACTOR_MAP: Record<string, Omit<I_MaterialFactorPointer, 'materialIndex' | 'component'>> = {
    baseColorFactor: { factor: 'baseColorFactor', uniformSlot: 'baseColorFactor', slotOffset: 0 },
    emissiveFactor: { factor: 'emissiveFactor', uniformSlot: 'emissiveFactor', slotOffset: 0 },
    metallicFactor: { factor: 'metallicFactor', uniformSlot: 'mrAlpha', slotOffset: 0 },
    roughnessFactor: { factor: 'roughnessFactor', uniformSlot: 'mrAlpha', slotOffset: 1 },
    transmissionFactor: {
        factor: 'transmissionFactor',
        uniformSlot: 'transmission',
        slotOffset: 0,
    },
    diffuseTransmissionFactor: {
        factor: 'diffuseTransmissionFactor',
        uniformSlot: 'transmission',
        slotOffset: 3,
    },
    dispersion: { factor: 'dispersion', uniformSlot: 'transmission', slotOffset: 2 },
};

/** 解析 JSON Pointer 字符串；非 `/materials/i/...` 材质 factor 子集返回 undefined。 */
export function parseMaterialFactorPointer(pointer: string): I_MaterialFactorPointer | undefined {
    if (typeof pointer !== 'string' || !pointer.startsWith('/')) return undefined;
    const parts = pointer.split('/').slice(1); // 去掉开头的空串
    if (parts[0] !== 'materials' || parts.length < 3) return undefined;
    const materialIndex = Number(parts[1]);
    if (!Number.isInteger(materialIndex) || materialIndex < 0) return undefined;

    // 支持 pbrMetallicRoughness 前缀，也支持顶层 emissiveFactor（glTF 材质字段在 pbr 内）。
    let property = parts[2];
    let componentPart = parts[3];
    if (property === 'pbrMetallicRoughness') {
        property = parts[3];
        componentPart = parts[4];
    }
    const mapped = V_FACTOR_MAP[property];
    if (!mapped) return undefined;

    // 向量 factor（baseColorFactor / emissiveFactor）：无分量 = 整向量（-2），有分量 = 0..3；
    // 标量 factor 无分量（-1）。官方 AnimatedColorsCube 的 pointer 指向整个 baseColorFactor。
    const isVector = property === 'baseColorFactor' || property === 'emissiveFactor';
    if (isVector) {
        if (componentPart === undefined || componentPart === '') {
            return { materialIndex, ...mapped, component: -2 };
        }
        const component = Number(componentPart);
        if (!Number.isInteger(component) || component < 0 || component > 3) return undefined;
        return { materialIndex, ...mapped, component };
    }
    return { materialIndex, ...mapped, component: -1 };
}
