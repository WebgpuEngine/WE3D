/**
 * S9-0 · glTF 扩展支持矩阵（代码可查 / 机器可验证）。
 *
 * 把 S1 RFC-04 §2.2/§2.3 的纸面取舍表升级为代码可查的矩阵：
 * - 双字段（D2=A）：`decision` = RFC 原始判定（支持/推迟/Unsupported），
 *   `status` = validator 实施态（supported/deferred/unknown）。
 * - 四要素齐备：`feature` / `consumer` / `referenceModel` / `acceptance`。
 * - 偏差显式登记（`deviation`）：判定与实施态不一致的项（S9-P 偏差清单 + S9-1 拍板）。
 *
 * 本模块是**只读可查层**，不参与 ExtensionValidator 的拒载 / 告警逻辑（零渲染副作用）。
 */
import type { T_GltfExtensionStatus } from './extensionValidator';

/** RFC 原始判定（RFC-04 §2.2/§2.3 的判定列）。 */
export type T_GltfExtensionDecision = '支持' | '推迟' | 'Unsupported';

/** 矩阵条目：双字段 + 四要素 + 偏差登记。 */
export interface I_GltfExtensionMatrixEntry {
    name: string;
    decision: T_GltfExtensionDecision;
    status: T_GltfExtensionStatus;
    feature: string;
    consumer: string;
    referenceModel: string;
    acceptance: string;
    deviation?: string;
}

/** 全部扩展矩阵（冻结数组；按 RFC 取舍表 + 批 A/B/C + 核心规范组织）。 */
export const V_GltfExtensionMatrix: readonly I_GltfExtensionMatrixEntry[] = Object.freeze([
    // === 批 A / 存量容器纹理（RFC 判定「支持」） ===
    {
        name: 'KHR_texture_transform',
        decision: '支持',
        status: 'supported',
        feature: 'ext.textureTransform',
        consumer: 'gltfMaterialParser.parseTextureRef',
        referenceModel: 'TextureTransformTest',
        acceptance: '数据契约测试 + GPU 基线',
    },
    {
        name: 'KHR_materials_emissive_strength',
        decision: '支持',
        status: 'supported',
        feature: 'ext.emissiveStrength',
        consumer: 'gltfExtensionHandlers.emissive_strength',
        referenceModel: 'CompareEmissiveStrength',
        acceptance: '数据契约测试 + GPU 基线；与 unlit 互斥',
    },
    {
        name: 'KHR_materials_unlit',
        decision: '支持',
        status: 'supported',
        feature: 'ext.unlit',
        consumer: 'gltfExtensionHandlers.unlit → shadingModel',
        referenceModel: 'UnlitTest',
        acceptance: '数据契约测试 + GPU 基线；不丢语义',
    },
    {
        name: 'KHR_lights_punctual',
        decision: '支持',
        status: 'supported',
        feature: 'ext.lightsPunctual',
        consumer: 'sceneContextLoader + gltf.ts 实例化三类灯',
        referenceModel: 'LightsPunctualLamp',
        acceptance: '数据契约测试 + 场景灯实例化',
    },
    {
        name: 'KHR_draco_mesh_compression',
        decision: '支持',
        status: 'supported',
        feature: 'geometry.draco',
        consumer: 'gltfTransformLoaders + dracoPredecode.worker',
        referenceModel: 'Avocado Draco / Box Draco',
        acceptance: 'Worker 预解码 + 主线程回退；e2e box_draco',
    },
    {
        name: 'EXT_meshopt_compression',
        decision: '支持',
        status: 'supported',
        feature: 'geometry.meshopt',
        consumer: 'extensionDependencies + gltfTransformLoaders',
        referenceModel: 'MeshoptCubeTest',
        acceptance: '主线程解码（S9-1-c Worker 默认关闭）；e2e box_meshopt',
        deviation: 'S9-1-c：Worker spike 可行但 writeJSON 往返数据缺陷，默认关闭回退主线程',
    },
    {
        name: 'KHR_texture_basisu',
        decision: '支持',
        status: 'supported',
        feature: 'texture.basisu',
        consumer: 'ktx2ImageDecoder + gltfTextures.getGPUTexture',
        referenceModel: 'CarConcept KTX-BasisU / BoxTexturedETC1S',
        acceptance: 'S9-1-b 完整 mip 链；e2e texture_ktx2_etc1s / uastc',
    },
    {
        name: 'EXT_texture_webp',
        decision: '支持',
        status: 'supported',
        feature: 'texture.webp',
        consumer: 'imageMimeType + gltfTransformLoaders.getImage',
        referenceModel: 'WebP 纹理样本',
        acceptance: 'e2e texture_webp',
    },
    {
        name: 'KHR_mesh_quantization',
        decision: '推迟',
        status: 'supported',
        feature: 'geometry.meshQuantization',
        consumer: 'glTF-Transform I/O 层解码（accessorFormat）',
        referenceModel: 'Avocado Quantized',
        acceptance: 'I/O 层解码即可，required 声明可通过',
        deviation: 'S9-P 偏差②：RFC 标推迟，glTF-Transform I/O 已解码、代码按 supported 处理',
    },

    // === 批 B 材质八项（RFC 判定「支持」） ===
    {
        name: 'KHR_materials_anisotropy',
        decision: '支持',
        status: 'supported',
        feature: 'ext.anisotropy',
        consumer: 'gltfExtensionHandlers.anisotropy → lobe_anisotropy.wgsl',
        referenceModel: 'CompareAnisotropy',
        acceptance: '数据契约 + GPU 基线；defer parity 9 探针',
    },
    {
        name: 'KHR_materials_clearcoat',
        decision: '支持',
        status: 'supported',
        feature: 'ext.clearcoat',
        consumer: 'gltfExtensionHandlers.clearcoat → lobe_clearcoat.wgsl',
        referenceModel: 'CompareClearcoat',
        acceptance: '数据契约 + GPU 基线；factor=0 关整层',
    },
    {
        name: 'KHR_materials_sheen',
        decision: '支持',
        status: 'supported',
        feature: 'ext.sheen',
        consumer: 'gltfExtensionHandlers.sheen → lobe_sheen.wgsl',
        referenceModel: 'CompareSheen',
        acceptance: '数据契约 + GPU 基线',
    },
    {
        name: 'KHR_materials_iridescence',
        decision: '支持',
        status: 'supported',
        feature: 'ext.iridescence',
        consumer: 'gltfExtensionHandlers.iridescence → lobe_iridescence.wgsl',
        referenceModel: 'CompareIridescence',
        acceptance: '数据契约 + GPU 基线；厚度 min>max 允许',
    },
    {
        name: 'KHR_materials_specular',
        decision: '支持',
        status: 'supported',
        feature: 'ext.specular',
        consumer: 'gltfExtensionHandlers.specular → dielectric F0',
        referenceModel: 'CompareSpecular',
        acceptance: '数据契约 + GPU 基线；F0 clamp 与 IOR 组合',
    },
    {
        name: 'KHR_materials_ior',
        decision: '支持',
        status: 'supported',
        feature: 'ext.ior',
        consumer: 'gltfExtensionHandlers.ior → dielectric Fresnel',
        referenceModel: 'CompareIor',
        acceptance: '数据契约 + GPU 基线；ior=0 兼容模式',
    },
    {
        name: 'KHR_materials_transmission',
        decision: '支持',
        status: 'supported',
        feature: 'ext.transmission',
        consumer: 'gltfExtensionHandlers.transmission → 透明链 backdrop',
        referenceModel: 'CompareTransmission',
        acceptance: '数据契约 + GPU 基线；不复用 alpha coverage',
    },
    {
        name: 'KHR_materials_volume',
        decision: '支持',
        status: 'supported',
        feature: 'ext.volume',
        consumer: 'gltfExtensionHandlers.volume → lobe_volume.wgsl',
        referenceModel: 'CompareVolume',
        acceptance: '数据契约 + GPU 基线；无透射时告警不推断',
    },

    // === 第一期 / 第二期推迟项（含 S9-1 转 supported 与标注项） ===
    {
        name: 'KHR_materials_diffuse_transmission',
        decision: '推迟',
        status: 'supported',
        feature: 'ext.diffuseTransmission',
        consumer: 'gltfExtensionHandlers + gltfPbrLight.wgsl（仅 forward）',
        referenceModel: 'DiffuseTransmissionPlant（O5 在线，本地待取）',
        acceptance: 'S9-1-d：官方 GLSL 对照 + WGSL 编译 + 既有 e2e 零漂移；无视觉复核',
        deviation: 'S9-1-d Q1=A：转 supported、仅 forward，colorFactor 默认白（未消费纹理调制）',
    },
    {
        name: 'KHR_materials_dispersion',
        decision: '推迟',
        status: 'supported',
        feature: 'ext.dispersion',
        consumer: 'gltfExtensionHandlers + gltfPBR.fs.wgsl backdrop（仅 forward）',
        referenceModel: 'CompareDispersion（O5 在线，本地待取）',
        acceptance: 'S9-1-d：三通道 ior 采样 + WGSL 编译 + 既有 e2e 零漂移',
        deviation: 'S9-1-d Q1=A：转 supported、仅 forward，defer 保守跳过',
    },
    {
        name: 'KHR_materials_retroreflection',
        decision: 'Unsupported',
        status: 'deferred',
        feature: 'ext.retroreflection',
        consumer: '未实现（required 拒载 / used 告警）',
        referenceModel: 'TrafficCone（O5 在线，本地无）',
        acceptance: 'S9-1-d Q3=B：标 Unsupported + required 拒载，不实现',
        deviation: 'S9-P 偏差：本地零规范/零 GLSL/零模型；RFC 标推迟，拍板改 Unsupported',
    },
    {
        name: 'KHR_materials_scatter',
        decision: '推迟',
        status: 'deferred',
        feature: 'ext.scatter',
        consumer: '未实现（required 拒载 / used 告警）',
        referenceModel: 'ScatterAnemone / ScatterTest（O5 在线，本地无 README）',
        acceptance: 'S9-1-d：标「参考模型待补」，不实现',
        deviation: 'O2 本地快照无 README；待官方资料到位后注册',
    },
    {
        name: 'KHR_materials_pbrSpecularGlossiness',
        decision: '推迟',
        status: 'deferred',
        feature: 'ext.pbrSpecularGlossiness',
        consumer: '未实现（required 拒载 / used 告警）',
        referenceModel: 'SpecGlossVsMetalRough（O5 在线）',
        acceptance: 'S9-1-d Q4=A：仅降级转换建议，不承诺像素级支持',
        deviation: 'Archived 扩展；未接入 metalRough() 转换',
    },
    {
        name: 'KHR_materials_variants',
        decision: '推迟',
        status: 'supported',
        feature: 'ext.variants',
        consumer: 'variantResolver → GLTFModel.listVariants/getActiveVariant（加载期选择）',
        referenceModel: 'MaterialsVariantsShoe（O5 在线，本地待取）',
        acceptance: 'S9-2-b：mapping 解析 + 首个命中单测 + 既有 e2e 零漂移；无视觉复核',
        deviation:
            'S9-2-b D1/D2=A：转 supported、GLTFModel 级加载期选择；bit31 仅数据标记不参与 FS 特化',
    },
    {
        name: 'KHR_animation_pointer',
        decision: '推迟',
        status: 'supported',
        feature: 'animation.materialPointer',
        consumer: 'animationPointerResolver + MaterialPointerAnimation（每帧写材质 uniform）',
        referenceModel: 'PotOfCoalsAnimationPointer（O5 在线，本地待取）',
        acceptance: 'S9-2-c D1=A：材质 factor 子集 + pointer 解析/回写单测 + 既有 e2e 零漂移',
        deviation:
            'S9-2-c D1=A：转 supported 但仅限定 /materials/i/... factor 子集；其他目标 warn+skip，不改动画核心',
    },
    {
        name: 'KHR_node_visibility',
        decision: '推迟',
        status: 'supported',
        feature: 'node.visibility',
        consumer: 'nodeExtensionApplier → NodeObject.Enable（递归）',
        referenceModel: 'CubeVisibility / LightVisibility',
        acceptance: 'S9-1-a：契约单测 + required 可加载',
        deviation: 'S9-1-a D1=A：转 supported，映射递归 Enable',
    },
    {
        name: 'KHR_node_hoverability',
        decision: '推迟',
        status: 'supported',
        feature: 'node.hoverability',
        consumer: 'nodeExtensionApplier → NodeObject.hoverable（仅数据落点）',
        referenceModel: '无 O5 明确模型',
        acceptance: 'S9-1-a：契约单测；不接交互链',
        deviation: 'S9-1-a D1=A：转 supported，仅数据落点',
    },
    {
        name: 'KHR_node_selectability',
        decision: '推迟',
        status: 'supported',
        feature: 'node.selectability',
        consumer: 'nodeExtensionApplier → NodeObject.selectable（仅数据落点）',
        referenceModel: '无 O5 明确模型',
        acceptance: 'S9-1-a：契约单测；不接交互链',
        deviation: 'S9-1-a D1=A：转 supported，仅数据落点',
    },
    {
        name: 'EXT_mesh_gpu_instancing',
        decision: '支持',
        status: 'supported',
        feature: 'geometry.gpuInstancing',
        consumer: 'gpuInstancingApplier → I_entityInstance（inside instance）',
        referenceModel: 'InstancedMesh 样本（O5 在线，本地待取）',
        acceptance: 'S9-2-a：TRANSLATION/SCALE/ROTATION 数据契约单测 + 既有 e2e 零漂移；无视觉复核',
        deviation: 'S9-P 偏差④已修复：validator 从 unknown 转 supported；I/O 注册与引擎消费一致',
    },
    {
        name: 'KHR_interactivity',
        decision: '推迟',
        status: 'deferred',
        feature: 'interactivity.behaviorGraph',
        consumer: '未实现（required 拒载 / used 告警）',
        referenceModel: 'PotOfCoalsAnimationPointer（相邻能力）',
        acceptance: 'S9-2 同批评估，不承诺实现',
    },
    {
        name: 'KHR_gaussian_splatting',
        decision: 'Unsupported',
        status: 'deferred',
        feature: 'render.gaussianSplatting',
        consumer: '无消费点（required 拒载）',
        referenceModel: '无 O5 明确模型',
        acceptance: '不列入渲染主批；另立 RFC',
        deviation: 'S9-P 偏差①：RFC Unsupported，validator 以 deferred 表达拒载',
    },
    {
        name: 'KHR_xmp_json_ld',
        decision: 'Unsupported',
        status: 'deferred',
        feature: 'metadata.xmpJsonLd',
        consumer: '无渲染消费点（used 告警）',
        referenceModel: 'XmpMetadataRoundedCube',
        acceptance: '资产元数据另议',
        deviation: 'S9-P 偏差③：RFC Unsupported，validator 以 deferred 表达',
    },
]);

const V_MATRIX_BY_NAME = new Map(V_GltfExtensionMatrix.map((item) => [item.name, item]));

/** 按扩展名查询矩阵条目；未登记返回 undefined。 */
export function getExtensionMatrixEntry(name: string): I_GltfExtensionMatrixEntry | undefined {
    return V_MATRIX_BY_NAME.get(name);
}

/** 查询 RFC 原始判定；未登记返回 undefined。 */
export function getExtensionDecision(name: string): T_GltfExtensionDecision | undefined {
    return getExtensionMatrixEntry(name)?.decision;
}

/** 查询偏差登记；无偏差返回 undefined。 */
export function getExtensionDeviation(name: string): string | undefined {
    return getExtensionMatrixEntry(name)?.deviation;
}

/** 矩阵中已显式登记偏差的扩展名列表（机器可验证）。 */
export function getExtensionsWithDeviation(): string[] {
    return V_GltfExtensionMatrix.filter((item) => Boolean(item.deviation)).map((item) => item.name);
}
