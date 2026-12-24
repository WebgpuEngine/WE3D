/**
 * S9-2-a · EXT_mesh_gpu_instancing 消费点（RFC-04 §2.3 / S9-2-a D1=A / D2=A）。
 *
 * 从 glTF node 的扩展块读 instance 属性（accessor 索引），把 TRANSLATION / SCALE / ROTATION
 * 转成引擎 `I_entityInstance`（position / scale / rotate 轴角）。ROTATION 是四元数，
 * 加载期转轴角写入既有 rotate 字段（D1=A，不改 WGSL / 核心数据契约）。
 *
 * 纯函数 + `import type`，零运行时依赖 NodeObject / GPU，便于 node 单测。
 */
import type { I_entityInstance } from '../../core/entity/base';

/** 四元数 (x,y,z,w) → 轴角 (axis.xyz, angle)，对齐 wgpu-matrix mat4.axisRotate 口径。 */
export function quaternionToAxisAngle(q: readonly number[]): [number, number, number, number] {
    const [x, y, z, w] = [q[0] ?? 0, q[1] ?? 0, q[2] ?? 0, q[3] ?? 1];
    const length = Math.hypot(x, y, z);
    if (length < 1e-8) {
        // 单位四元数 / 180° 退化：恒等旋转（angle=0，轴任意）。
        return [0, 1, 0, 0];
    }
    // 归一化 sin(theta/2) 部分，angle = 2·atan2(|xyz|, w)。
    const angle = 2 * Math.atan2(length, w);
    return [x / length, y / length, z / length, angle];
}

/** 从 accessor 索引读取的 instance 属性集合。 */
export interface I_GpuInstancingAccessorData {
    translation?: number[];
    scale?: number[];
    rotation?: number[];
}

/**
 * 把 glTF 扩展属性（裸 JSON 的 accessor 索引）经 accessor 读取回调转成 I_entityInstance。
 * `readAccessor(index)` 由调用方注入（gltfTransformLoaders.getAccessorArray，async），保持本模块纯函数。
 */
export async function applyGpuInstancing(
    extensions: Record<string, unknown> | undefined,
    readAccessor: (index: number) => Promise<number[]>,
): Promise<I_entityInstance | undefined> {
    if (!extensions) return undefined;
    const ext = extensions['EXT_mesh_gpu_instancing'];
    if (typeof ext !== 'object' || ext === null || Array.isArray(ext)) return undefined;
    const attributes = (ext as Record<string, unknown>)['attributes'];
    if (typeof attributes !== 'object' || attributes === null || Array.isArray(attributes)) {
        return undefined;
    }
    const attrs = attributes as Record<string, unknown>;
    const translationIndex = attrs['TRANSLATION'];
    if (typeof translationIndex !== 'number') {
        // TRANSLATION 是 required 语义：缺失不生成 instance（由加载层按需报错）。
        return undefined;
    }

    const translation = await readAccessor(translationIndex);
    const numInstances = Math.floor(translation.length / 3);
    if (numInstances < 1) return undefined;

    const result: I_entityInstance = { numInstances, position: translation };

    if (typeof attrs['SCALE'] === 'number') {
        const scale = await readAccessor(attrs['SCALE']);
        if (scale.length >= numInstances * 3) result.scale = scale;
    }

    if (typeof attrs['ROTATION'] === 'number') {
        const rotation = await readAccessor(attrs['ROTATION']);
        if (rotation.length >= numInstances * 4) {
            const axisAngles: number[] = [];
            for (let i = 0; i < numInstances; i++) {
                const q = rotation.slice(i * 4, i * 4 + 4);
                axisAngles.push(...quaternionToAxisAngle(q));
            }
            result.rotate = axisAngles;
        }
    }

    return result;
}
