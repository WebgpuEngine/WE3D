/**
 * glTF 扩展声明校验器（S2-A1）。
 *
 * 依据：RFC-04 §1.1–§1.4（O1 §3.12 / §5.17）；`extensionsRequired ⊆ extensionsUsed` 为规范 MUST，
 * required 命中 deferred/unknown 拒载（P8 拍板），used 命中 deferred/unknown 告警并忽略该扩展块。
 *
 * 本模块是数据层纯逻辑：不改像素、不接加载路径（A 组边界）；遍历 glTF 对象树中所有 `extensions` 键，
 * 不只查 material（O1 §3.12 允许任意 glTF 对象挂扩展，含 extensions 内嵌套对象的 extensions）。
 */
import type { GLTF } from '@gltf-transform/core';

/** 诊断严重度（RFC-01 §2.5 / RFC-04 §1.4）。 */
export enum E_GltfDiagnosticSeverity {
    error = 'error',
    warn = 'warn',
    info = 'info',
}

/** 诊断码全集（RFC-04 §1.4 + RFC-01 §2.5 的 warn 码）。 */
export enum E_GltfDiagnosticCode {
    E_SCHEMA_INVALID = 'E_SCHEMA_INVALID',
    E_REQUIRED_NOT_IN_USED = 'E_REQUIRED_NOT_IN_USED',
    E_REQUIRED_UNSUPPORTED = 'E_REQUIRED_UNSUPPORTED',
    W_UNKNOWN_USED_EXTENSION = 'W_UNKNOWN_USED_EXTENSION',
    W_DEFERRED_USED_EXTENSION = 'W_DEFERRED_USED_EXTENSION',
    E_EXTENSION_CONFLICT = 'E_EXTENSION_CONFLICT',
    W_REQUIRED_DECLARED_UNUSED = 'W_REQUIRED_DECLARED_UNUSED',
    W_MISSING_IMAGE_SOURCE = 'W_MISSING_IMAGE_SOURCE',
    W_TEXTURE_DROP = 'W_TEXTURE_DROP',
    W_CUSTOM_ALPHA_MODE = 'W_CUSTOM_ALPHA_MODE',
    W_OPENPBR_IGNORED = 'W_OPENPBR_IGNORED',
}

/** 诊断条目形状：`{ severity, code, path, message, fallback }`（RFC-01 §2.2）。 */
export interface I_GltfDiagnostic {
    severity: E_GltfDiagnosticSeverity;
    code: E_GltfDiagnosticCode;
    path: string;
    message: string;
    fallback: string;
}

/** 扩展支持状态（RFC-04 §1.3）：supported 通过 / deferred 取舍后不实现 / unknown 未注册。 */
export type T_GltfExtensionStatus = 'supported' | 'deferred' | 'unknown';

/** support 集合：扩展名 → 状态；未列出的扩展一律按 unknown 处理。 */
export type T_GltfExtensionSupportSet = Readonly<Record<string, T_GltfExtensionStatus>>;

/** 对象树中实际出现的扩展观测结果。 */
export interface I_GltfExtensionObservation {
    used: string[];
    required: string[];
    observed: string[];
    /** 每个扩展名首次出现的 JSON 路径，便于 diagnostics 定位。 */
    observedPaths: Readonly<Record<string, string>>;
}

/** 校验结果：accepted=false 表示命中 error 诊断，必须拒载。 */
export interface I_GltfExtensionValidationResult {
    accepted: boolean;
    diagnostics: I_GltfDiagnostic[];
    observation: I_GltfExtensionObservation;
}

/** 支持集合构造器输入（IV_：初始化输入值包）。 */
export interface IV_ExtensionValidator {
    support: T_GltfExtensionSupportSet;
}

/**
 * S2 实施态 support 集合（RFC-04 §1.3 / §2.2、工作方案 0-D 遗留实施项）。
 *
 * - 存量容器/压缩/纹理扩展 KHR_draco_mesh_compression / EXT_meshopt_compression / KHR_texture_basisu /
 *   EXT_texture_webp 为 supported（已实现）。
 * - 批 A 4 项 + 批 B 8 项按 D2「支持」判定列入 supported（S2 批次 C/D 实现；handler 注册见 A2）。
 * - S9-1-a：节点类 KHR_node_visibility / hoverability / selectability 由 deferred 转 supported
 *   （消费点 `nodeExtensionApplier.ts`；visibility → NodeObject.Enable 递归，另两项仅数据落点）。
 * - D2 判定「推迟 / Unsupported」的项列入 deferred：required 拒载、used 告警。
 * - 未在 RFC-04 取舍表登记的扩展名返回函数时为 unknown（由下方兜底处理）。
 */
const V_SUPPORTED_EXTENSIONS: readonly string[] = [
    'KHR_draco_mesh_compression',
    'EXT_meshopt_compression',
    // S9-2-a：EXT_mesh_gpu_instancing 从 unknown 转 supported（消费点 gpuInstancingApplier.ts）。
    'EXT_mesh_gpu_instancing',
    // S9-2-b：KHR_materials_variants 从 deferred 转 supported（消费点 variantResolver.ts）。
    'KHR_materials_variants',
    // S9-2-c：KHR_animation_pointer 从 deferred 转 supported（限定材质 factor 子集，消费点 animationPointerResolver.ts）。
    'KHR_animation_pointer',
    'KHR_mesh_quantization', // glTF-Transform 已在 I/O 层解码，资产 required 声明可通过。
    'KHR_texture_basisu',
    'EXT_texture_webp',
    'KHR_texture_transform',
    'KHR_materials_emissive_strength',
    'KHR_materials_unlit',
    'KHR_lights_punctual',
    'KHR_materials_anisotropy',
    'KHR_materials_clearcoat',
    'KHR_materials_sheen',
    'KHR_materials_iridescence',
    'KHR_materials_specular',
    'KHR_materials_ior',
    'KHR_materials_transmission',
    'KHR_materials_volume',
    // S9-1-d：diffuse_transmission / dispersion 转 supported（仅 forward lobe，见 S9-1-d 方案）。
    'KHR_materials_diffuse_transmission',
    'KHR_materials_dispersion',
    // S9-1-a：节点类扩展，消费点见 nodeExtensionApplier.ts。
    'KHR_node_visibility',
    'KHR_node_hoverability',
    'KHR_node_selectability',
];

/** 逐项「推迟 / Unsupported」：required 拒载、used 告警（RFC-04 §2.2/§2.3）。 */
const V_DEFERRED_EXTENSIONS: readonly string[] = [
    // S9-1-d：retroreflection 拍板标 Unsupported（本地无规范/GLSL/模型），required 拒载。
    'KHR_materials_retroreflection',
    'KHR_materials_scatter',
    'KHR_materials_pbrSpecularGlossiness',
    'KHR_gaussian_splatting',
    'KHR_interactivity',
    'KHR_xmp_json_ld',
];

/** 互斥扩展对（RFC-01 §1.4 / §3.2）：两者同时 required → 拒载；仅 used → 由解析器按优先级告警忽略。 */
const V_BATCH_B_EXTENSIONS: readonly string[] = [
    'KHR_materials_specular',
    'KHR_materials_ior',
    'KHR_materials_clearcoat',
    'KHR_materials_sheen',
    'KHR_materials_iridescence',
    'KHR_materials_anisotropy',
    'KHR_materials_transmission',
    'KHR_materials_volume',
];

const V_CONFLICTING_EXTENSION_PAIRS: readonly (readonly [string, string])[] = [
    ['KHR_materials_unlit', 'KHR_materials_emissive_strength'],
    ['KHR_materials_unlit', 'KHR_materials_pbrSpecularGlossiness'],
    ...V_BATCH_B_EXTENSIONS.map((name): readonly [string, string] => ['KHR_materials_unlit', name]),
    ...V_BATCH_B_EXTENSIONS.map((name): readonly [string, string] => [
        'KHR_materials_pbrSpecularGlossiness',
        name,
    ]),
];

export function createS2ExtensionSupportSet(): T_GltfExtensionSupportSet {
    const support: Record<string, T_GltfExtensionStatus> = {};
    for (const name of V_SUPPORTED_EXTENSIONS) support[name] = 'supported';
    for (const name of V_DEFERRED_EXTENSIONS) support[name] = 'deferred';
    return support;
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

/**
 * 递归收集对象树中所有 `extensions` 键名（含嵌套 extensions 对象内部的 extensions）。
 * 用 WeakSet 防循环引用（正常 glTF JSON 为树，此处为健壮性兜底）。
 */
function observeExtensions(
    root: unknown,
    seen: WeakSet<object>,
    observed: Set<string>,
    paths: Record<string, string>,
    path: string,
    depth: number,
): void {
    if (depth > 64) return;
    const record = asRecord(root);
    if (!record || seen.has(record)) return;
    seen.add(record);

    const extensions = asRecord(record['extensions']);
    if (extensions) {
        for (const name of Object.keys(extensions)) {
            if (!observed.has(name)) {
                observed.add(name);
                paths[name] = `${path}.extensions.${name}`;
            }
            observeExtensions(
                extensions[name],
                seen,
                observed,
                paths,
                `${path}.extensions.${name}`,
                depth + 1,
            );
        }
    }

    for (const [key, value] of Object.entries(record)) {
        if (key === 'extensions') continue;
        if (Array.isArray(value)) {
            for (let i = 0; i < value.length; i += 1) {
                observeExtensions(
                    value[i],
                    seen,
                    observed,
                    paths,
                    `${path}.${key}[${i}]`,
                    depth + 1,
                );
            }
        } else {
            observeExtensions(value, seen, observed, paths, `${path}.${key}`, depth + 1);
        }
    }
}

function readStringArray(value: unknown, name: string, diagnostics: I_GltfDiagnostic[]): string[] {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
        diagnostics.push({
            severity: E_GltfDiagnosticSeverity.error,
            code: E_GltfDiagnosticCode.E_SCHEMA_INVALID,
            path: name,
            message: `${name} 必须是字符串数组`,
            fallback: 'reject-load',
        });
        return [];
    }
    const result = value as string[];
    if (new Set(result).size !== result.length) {
        diagnostics.push({
            severity: E_GltfDiagnosticSeverity.error,
            code: E_GltfDiagnosticCode.E_SCHEMA_INVALID,
            path: name,
            message: `${name} 元素必须唯一`,
            fallback: 'reject-load',
        });
    }
    return result;
}

function pushDiagnostic(
    diagnostics: I_GltfDiagnostic[],
    severity: E_GltfDiagnosticSeverity,
    code: E_GltfDiagnosticCode,
    path: string,
    message: string,
    fallback: string,
): void {
    diagnostics.push({ severity, code, path, message, fallback });
}

/** 校验器：按 support 集合校验声明，产出 diagnostics 与观测结果。 */
export class ExtensionValidator {
    private readonly support: T_GltfExtensionSupportSet;

    constructor(input: IV_ExtensionValidator) {
        this.support = input.support;
    }

    validate(gltf: GLTF.IGLTF): I_GltfExtensionValidationResult {
        const diagnostics: I_GltfDiagnostic[] = [];
        const root = asRecord(gltf) ?? {};
        const used = readStringArray(root['extensionsUsed'], 'extensionsUsed', diagnostics);
        const required = readStringArray(
            root['extensionsRequired'],
            'extensionsRequired',
            diagnostics,
        );
        const usedSet = new Set(used);
        const requiredSet = new Set(required);

        const observed = new Set<string>();
        const paths: Record<string, string> = {};
        observeExtensions(gltf, new WeakSet<object>(), observed, paths, '$', 0);

        // O1 §5.17.1–2：required MUST ⊆ used。
        for (const name of required) {
            if (!usedSet.has(name)) {
                pushDiagnostic(
                    diagnostics,
                    E_GltfDiagnosticSeverity.error,
                    E_GltfDiagnosticCode.E_REQUIRED_NOT_IN_USED,
                    'extensionsRequired',
                    `required 扩展 "${name}" 未列入 extensionsUsed`,
                    'reject-load',
                );
            }
        }

        // O1 §3.12：对象树中出现的扩展必须全部列入 extensionsUsed。
        for (const name of [...observed].sort()) {
            if (usedSet.has(name)) continue;
            pushDiagnostic(
                diagnostics,
                E_GltfDiagnosticSeverity.error,
                E_GltfDiagnosticCode.E_SCHEMA_INVALID,
                paths[name],
                `对象树中使用的扩展 "${name}" 未列入 extensionsUsed`,
                'reject-load',
            );
        }

        // required 命中 deferred/unknown → 拒载（P8）。
        for (const name of required) {
            const status = this.support[name] ?? 'unknown';
            if (status !== 'supported') {
                pushDiagnostic(
                    diagnostics,
                    E_GltfDiagnosticSeverity.error,
                    E_GltfDiagnosticCode.E_REQUIRED_UNSUPPORTED,
                    paths[name] ?? `extensionsRequired.${name}`,
                    `required 扩展 "${name}" 状态为 ${status}，拒绝加载`,
                    'reject-load',
                );
            }
        }

        // 互斥扩展同时 required → 拒载（RFC-01 §1.4 / RFC-04 §1.4）。
        for (const [first, second] of V_CONFLICTING_EXTENSION_PAIRS) {
            if (!requiredSet.has(first) || !requiredSet.has(second)) continue;
            pushDiagnostic(
                diagnostics,
                E_GltfDiagnosticSeverity.error,
                E_GltfDiagnosticCode.E_EXTENSION_CONFLICT,
                'extensionsRequired',
                `required 扩展 "${first}" 与 "${second}" 互斥，拒绝加载`,
                'reject-load',
            );
        }

        // used 命中 unknown → warn+忽略；deferred → warn+忽略。
        for (const name of used) {
            if (requiredSet.has(name)) continue;
            const status = this.support[name] ?? 'unknown';
            const path = paths[name] ?? `extensionsUsed.${name}`;
            if (status === 'unknown') {
                pushDiagnostic(
                    diagnostics,
                    E_GltfDiagnosticSeverity.warn,
                    E_GltfDiagnosticCode.W_UNKNOWN_USED_EXTENSION,
                    path,
                    `used 扩展 "${name}" 未注册，忽略该扩展块`,
                    'ignore-extension',
                );
            } else if (status === 'deferred') {
                pushDiagnostic(
                    diagnostics,
                    E_GltfDiagnosticSeverity.warn,
                    E_GltfDiagnosticCode.W_DEFERRED_USED_EXTENSION,
                    path,
                    `used 扩展 "${name}" 已取舍但本阶段不实现，忽略该扩展块`,
                    'ignore-extension',
                );
            }
        }

        // required 声明但对象树未出现 → warn（不违反规范，仅记录）。
        for (const name of required) {
            if (!observed.has(name)) {
                pushDiagnostic(
                    diagnostics,
                    E_GltfDiagnosticSeverity.warn,
                    E_GltfDiagnosticCode.W_REQUIRED_DECLARED_UNUSED,
                    `extensionsRequired.${name}`,
                    `required 扩展 "${name}" 在对象树中未实际出现`,
                    'continue-load',
                );
            }
        }

        // OpenPBR 命名空间：S1/S2 零实现；used 命中告警（required 已由 E_REQUIRED_UNSUPPORTED 拒载）。
        for (const name of observed) {
            if (name.startsWith('OPENPBR_') || name.startsWith('openpbr')) {
                pushDiagnostic(
                    diagnostics,
                    E_GltfDiagnosticSeverity.warn,
                    E_GltfDiagnosticCode.W_OPENPBR_IGNORED,
                    paths[name],
                    `OpenPBR 扩展 "${name}" 本阶段零实现，忽略`,
                    'ignore-extension',
                );
            }
        }

        const accepted = diagnostics.every(
            (item) => item.severity !== E_GltfDiagnosticSeverity.error,
        );
        return {
            accepted,
            diagnostics,
            observation: {
                used,
                required,
                observed: [...observed].sort(),
                observedPaths: paths,
            },
        };
    }
}

/** 便捷函数：以 S2 实施态 support 集合执行一次校验。 */
export function validateGltfExtensions(
    gltf: GLTF.IGLTF,
    support: T_GltfExtensionSupportSet = createS2ExtensionSupportSet(),
): I_GltfExtensionValidationResult {
    return new ExtensionValidator({ support }).validate(gltf);
}
