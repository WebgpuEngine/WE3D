/**
 * glTF PBR v2 规范化描述类型（S2-A2 / RFC-01 §1）。
 *
 * 形状在 RFC-01 §1.1.1 冻结：TS interface 为源、JSON 后置生成（P1 拍板）；
 * 缺省字段显式补默认值、null 表示未提供纹理（不得省略键）；色彩空间 / 通道语义显式标注。
 * 本文件只声明数据形状，不解码图片、不创建 GPU 资源。
 */
import type { GLTF } from '@gltf-transform/core';
import type {
    E_GltfDiagnosticCode,
    E_GltfDiagnosticSeverity,
    I_GltfDiagnostic,
    T_GltfExtensionStatus,
} from './extensionValidator';

/** 描述 schema 版本（RFC-01 §1.1.1）。 */
export const V_GltfMaterialSchemaVersion = 'we3d.gltfPbr.v2';

/** 着色模型：pbr 或 unlit（KHR_materials_unlit）。 */
export type T_GltfShadingModel = 'pbr' | 'unlit';

/** alphaMode（O1 §3.9.4）。 */
export type T_GltfAlphaMode = 'OPAQUE' | 'MASK' | 'BLEND';

/** TextureRef.sourceStatus：ok 或 missing-image（WE3D 决策占位）。 */
export type T_GltfTextureSourceStatus = 'ok' | 'missing-image';

/** 采样器 wrap / filter 数值（O1 §5.30：REPEAT=10497）。 */
export interface I_GltfSamplerState {
    wrapS: number | null;
    wrapT: number | null;
    magFilter: number | null;
    minFilter: number | null;
}

/** KHR_texture_transform 规范化块：矩阵 T·R·S，texCoord 覆盖优先（O2）。 */
export interface I_GltfTextureTransform {
    offset: [number, number];
    rotation: number;
    scale: [number, number];
    texCoordOverride: number | null;
}

/**
 * 纹理引用（RFC-01 §1.1.2）：asset-local index + texCoord + 色彩空间 / 通道 + 采样器语义 + 可选 transform。
 * 不是 GPU Texture 对象。
 */
export interface I_GltfTextureRef {
    index: number;
    texCoord: number;
    channels: string;
    colorSpace: string;
    sampler: I_GltfSamplerState;
    transform: I_GltfTextureTransform | null;
    sourceStatus: T_GltfTextureSourceStatus;
    /** normalTextureInfo.scale（RFC-01 §1.2 字段 6，默认 1.0）；仅 normalTexture 落点写入。 */
    scale?: number;
    /** occlusionTextureInfo.strength（RFC-01 §1.2 字段 7，默认 1.0，范围 [0,1]）；仅 occlusionTexture 落点写入。 */
    strength?: number;
}

/** metallic-roughness 子对象（RFC-01 §1.2 字段 1–5）。 */
export interface I_GltfPbrMetallicRoughness {
    baseColorFactor: [number, number, number, number];
    baseColorTexture: I_GltfTextureRef | null;
    metallicFactor: number;
    metallicRoughnessTexture: I_GltfTextureRef | null;
    roughnessFactor: number;
}

/** vertexColor 上下文（primitive 属性，非 materials[] 字段）。 */
export interface I_GltfVertexColor {
    enabled: boolean;
    alphaWhenVec3: number;
}

/** 规范化材质描述（RFC-01 §1.1.1 冻结形状）。 */
export interface I_NormalizedMaterialDescription {
    schemaVersion: string;
    source: { materialIndex: number | null; name: string };
    shadingModel: T_GltfShadingModel;
    pbrMetallicRoughness: I_GltfPbrMetallicRoughness;
    normalTexture: I_GltfTextureRef | null;
    /** P-01A 参考：开启后法线纹理采样与 TBN 的 UV 同时转置，产生竖向条纹。 */
    normalUvSwizzle?: boolean;
    /** P-01A：法线 UV 重映射模式；1=参考，9=竖纹对照，15=原始 UV 恒等采样（横纹）。 */
    normalUvMode?: number;
    occlusionTexture: I_GltfTextureRef | null;
    emissiveTexture: I_GltfTextureRef | null;
    emissiveFactor: [number, number, number];
    alphaMode: T_GltfAlphaMode;
    alphaCutoff: number;
    doubleSided: boolean;
    vertexColor: I_GltfVertexColor;
    extensions: Record<string, unknown>;
    featureIds: string[];
    featureMask: string;
    diagnostics: I_GltfDiagnostic[];
}

/** FeatureSet：影响编译期代码路径的特征集合（RFC-01 §3）。 */
export interface I_GltfFeatureSet {
    featureIds: string[];
    featureMask: string;
}

/** 扩展 handler 的读取上下文（RFC-01 §2.6.3：统一 read(ctx) 入口）。 */
export interface I_GltfExtensionHandlerContext {
    /** 原始 material JSON（批 A 的 texture_transform 挂在 textureInfo 上，由 textureInfo 层单独处理）。 */
    material: GLTF.IMaterial;
    /** 原始 glTF 根，供 handler 读顶层资源（如 lights）。 */
    gltf: GLTF.IGLTF;
    /** 当前 materialIndex，用于诊断 path。 */
    materialIndex: number | null;
    /** 生成诊断的回调（handler 不自行 new Error）。 */
    report: (
        code: E_GltfDiagnosticCode,
        severity: E_GltfDiagnosticSeverity,
        message: string,
        fallback: string,
        path?: string,
    ) => void;
}

/** 单个扩展 handler 的读取结果。 */
export interface I_GltfExtensionReadResult {
    /** 规范化扩展块，写入 description.extensions[name]（unlit 等改变 shadingModel 的块可为 null）。 */
    block: unknown;
    /** 该扩展贡献的 featureId。 */
    features: string[];
}

/**
 * 扩展 handler 契约（RFC-04 §1.3）：每个扩展声明 name/status/consumesAt/dependencies/conflicts/read。
 * 新增扩展只允许加 handler + feature 位，不新增第二条消费路径。
 */
export interface I_GltfExtensionHandler {
    name: string;
    status: T_GltfExtensionStatus;
    consumesAt: string[];
    dependencies: string[];
    conflicts: string[];
    read(ctx: I_GltfExtensionHandlerContext): I_GltfExtensionReadResult | null;
}

/** primitive 上下文（RFC-01 §2.2 ParseInput.primitive）。 */
export interface I_GltfPrimitiveContext {
    attributes: Record<string, number>;
    targets?: Array<Record<string, number>>;
    weights?: number[];
    skin?: number | null;
}

/** 解析器输入（RFC-01 §2.2 ParseInput）。 */
export interface IV_GltfMaterialParseInput {
    gltf: GLTF.IGLTF;
    materialIndex: number | null;
    primitive: I_GltfPrimitiveContext;
    node?: { camera?: number | null };
    /** 扩展 handler 注册表；不传则使用默认 S2 注册表。 */
    extensionRegistry?: Map<string, I_GltfExtensionHandler>;
    /** 扩展状态覆盖（不传则用 createS2ExtensionSupportSet）。 */
    support?: Record<string, T_GltfExtensionStatus>;
}

/** 解析器输出（RFC-01 §2.2 ParseResult）。 */
export interface I_GltfMaterialParseResult {
    description: I_NormalizedMaterialDescription;
    features: I_GltfFeatureSet;
    diagnostics: I_GltfDiagnostic[];
}
