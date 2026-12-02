/**
 * glTF 场景语义消费（S2-C4 / RFC-04 §2.2）：KHR_lights_punctual。
 *
 * 只把 glTF JSON 的 lights[] 与 node.extensions.KHR_lights_punctual.light 映射为引擎光源选项；
 * 不创建 GPU 资源、不改 lightsManager 冻结签名、不接 shadow 绑定。
 */
import type { GLTF } from '@gltf-transform/core';
import type { I_optionBaseLight } from '../../core/light/baseLight';

/** 与 E_lightType 前三项数值一致；此处用数值避免 node 单测触发 WebGPU 全局依赖。 */
export type T_GltfPunctualLightType = 0 | 1 | 2;

export interface I_GltfPunctualLightDescriptor {
    nodeIndex: number;
    lightIndex: number;
    type: T_GltfPunctualLightType;
    options: I_optionBaseLight;
}

type T_JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): T_JsonRecord | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as T_JsonRecord)
        : null;
}

function asNumber(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function asColor(value: unknown): [number, number, number] | undefined {
    if (!Array.isArray(value) || value.length < 3 || value.some((v) => typeof v !== 'number')) {
        return undefined;
    }
    return [value[0] as number, value[1] as number, value[2] as number];
}

/** 四元数旋转向量（glTF node.rotation = [x,y,z,w]，逆时针）。 */
export function rotateByQuaternion(
    v: [number, number, number],
    q: readonly number[],
): [number, number, number] {
    const [x, y, z, w] = [q[0] ?? 0, q[1] ?? 0, q[2] ?? 0, q[3] ?? 1];
    const [vx, vy, vz] = v;
    const ix = w * vx + y * vz - z * vy;
    const iy = w * vy + z * vx - x * vz;
    const iz = w * vz + x * vy - y * vx;
    const iw = -x * vx - y * vy - z * vz;
    return [
        ix * w + iw * -x + iy * -z - iz * -y,
        iy * w + iw * -y + iz * -x - ix * -z,
        iz * w + iw * -z + ix * -y - iy * -x,
    ];
}

function toLightType(type: unknown): T_GltfPunctualLightType | null {
    if (type === 'directional') return 0;
    if (type === 'point') return 1;
    if (type === 'spot') return 2;
    return null;
}

/** 加载 glTF 场景级 punctual lights；无扩展时返回空数组。 */
export function loadGltfPunctualLights(gltf: GLTF.IGLTF): I_GltfPunctualLightDescriptor[] {
    const rootExtensions = asRecord(gltf.extensions);
    const punctual = asRecord(rootExtensions?.['KHR_lights_punctual']);
    const lights = Array.isArray(punctual?.['lights']) ? (punctual!['lights'] as unknown[]) : [];
    const result: I_GltfPunctualLightDescriptor[] = [];
    const nodes = gltf.nodes ?? [];

    nodes.forEach((node, nodeIndex) => {
        const nodeExtensions = asRecord(node.extensions);
        const lightRef = asRecord(nodeExtensions?.['KHR_lights_punctual']);
        const lightIndex = lightRef?.['light'];
        if (typeof lightIndex !== 'number' || !Number.isInteger(lightIndex)) return;
        const light = asRecord(lights[lightIndex]);
        if (!light) return;

        const type = toLightType(light['type']);
        if (type === null) return;

        const translation = Array.isArray(node.translation) ? node.translation : [0, 0, 0];
        const rotation = Array.isArray(node.rotation) ? node.rotation : [0, 0, 0, 1];
        const direction = rotateByQuaternion([0, 0, -1], rotation);
        const options: I_optionBaseLight = {
            position: [
                asNumber(translation[0], 0),
                asNumber(translation[1], 0),
                asNumber(translation[2], 0),
            ],
            color: asColor(light['color']) ?? [1, 1, 1],
            intensity: asNumber(light['intensity'], 1),
            distance: asNumber(light['range'], 0),
            decay: 2, // RFC-03 §1.3：decay 固定 2，不开放配置
        };
        if (type === 0 || type === 2) {
            options.direction = direction;
        }
        if (type === 2) {
            const spot = asRecord(light['spot']);
            options.angle = asNumber(spot?.['innerConeAngle'], 0);
            options.angleOut = asNumber(spot?.['outerConeAngle'], Math.PI / 4);
        }
        result.push({ nodeIndex, lightIndex, type, options });
    });

    return result;
}
