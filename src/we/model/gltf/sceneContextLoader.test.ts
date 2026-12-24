import { describe, expect, it } from 'vitest';
import type { GLTF } from '@gltf-transform/core';
import { loadGltfPunctualLights, rotateByQuaternion } from './sceneContextLoader';

function makeGltf(patch: Record<string, unknown> = {}): GLTF.IGLTF {
    return { asset: { version: '2.0' }, ...patch } as GLTF.IGLTF;
}

describe('C4 · KHR_lights_punctual 场景语义加载', () => {
    it('三类光源字段无损映射，decay 固定 2', () => {
        const gltf = makeGltf({
            extensions: {
                KHR_lights_punctual: {
                    lights: [
                        { type: 'directional', color: [1, 0.5, 0.25], intensity: 2 },
                        { type: 'point', color: [0.2, 0.4, 0.6], range: 12 },
                        {
                            type: 'spot',
                            intensity: 3,
                            spot: { innerConeAngle: 0.2, outerConeAngle: 0.6 },
                        },
                    ],
                },
            },
            nodes: [
                {
                    extensions: { KHR_lights_punctual: { light: 0 } },
                    translation: [1, 2, 3],
                },
                { extensions: { KHR_lights_punctual: { light: 1 } } },
                { extensions: { KHR_lights_punctual: { light: 2 } } },
            ],
        });
        const result = loadGltfPunctualLights(gltf);
        expect(result).toHaveLength(3);
        expect(result[0].type).toBe(0); // direction
        expect(result[0].options.color).toEqual([1, 0.5, 0.25]);
        expect(result[0].options.intensity).toBe(2);
        expect(result[0].options.position).toEqual([1, 2, 3]);
        expect(result[0].options.decay).toBe(2);
        expect(result[0].options.direction).toBeDefined();

        expect(result[1].type).toBe(1); // point
        expect(result[1].options.distance).toBe(12);

        expect(result[2].type).toBe(2); // spot
        expect(result[2].options.angle).toBe(0.2);
        expect(result[2].options.angleOut).toBe(0.6);
    });

    it('无扩展返回空；缺 light 索引不生成光源', () => {
        expect(loadGltfPunctualLights(makeGltf())).toEqual([]);
        expect(
            loadGltfPunctualLights(
                makeGltf({
                    extensions: { KHR_lights_punctual: { lights: [{ type: 'point' }] } },
                    nodes: [{ extensions: { KHR_lights_punctual: { light: 99 } } }],
                }),
            ),
        ).toEqual([]);
    });

    it('四元数旋转把 -Z 转到预期方向', () => {
        expect(rotateByQuaternion([0, 0, -1], [0, 0, 0, 1])).toEqual([0, 0, -1]);
    });
});
