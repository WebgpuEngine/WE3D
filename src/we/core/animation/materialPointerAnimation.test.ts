import { describe, it, expect, vi } from 'vitest';
import { E_AnimationTargetType, E_InterpolationModes } from './base';
import { MaterialPointerAnimation } from './materialPointerAnimation';
import type { I_AnimationSampler } from './base';

/** 构造最小 MaterialPointerAnimation：parent 仅需 scene/animationManager，updateAttribute 不读 TRS。 */
function makeAnimation(component: number, writeValue: (s: string, o: number, v: number) => void) {
    const sampler: I_AnimationSampler = {
        interpolation: E_InterpolationModes.linear,
        frames: [0, 1] as number[],
        values: [0.1, 0.2, 0.3, 1, 0.4, 0.5, 0.6, 1] as number[],
        target: E_AnimationTargetType.materialFactor,
        targetStride: component === -2 ? 4 : 1,
    };
    const scene = {
        animationManager: { add: () => undefined, remove: () => undefined },
    };
    const parent = { scene, Animation: [] } as never;
    const animation = new MaterialPointerAnimation({
        parent,
        sampler,
        uniformSlot: 'baseColorFactor',
        slotOffset: 0,
        component,
        writeValue,
    });
    return { animation, sampler };
}

describe('S9-2-c · MaterialPointerAnimation 每帧写材质 uniform', () => {
    it('整向量目标（component=-2）逐分量写入 4 个值', () => {
        const write = vi.fn();
        const { animation } = makeAnimation(-2, write);
        animation.interpolator.output = [0.25, 0.5, 0.75, 1];
        animation.updateAttribute();
        expect(write).toHaveBeenCalledTimes(4);
        expect(write).toHaveBeenNthCalledWith(1, 'baseColorFactor', 0, 0.25);
        expect(write).toHaveBeenNthCalledWith(2, 'baseColorFactor', 1, 0.5);
        expect(write).toHaveBeenNthCalledWith(3, 'baseColorFactor', 2, 0.75);
        expect(write).toHaveBeenNthCalledWith(4, 'baseColorFactor', 3, 1);
    });

    it('单分量目标只写指定 offset', () => {
        const write = vi.fn();
        const { animation } = makeAnimation(2, write);
        animation.interpolator.output = [0.3];
        animation.updateAttribute();
        expect(write).toHaveBeenCalledTimes(1);
        expect(write).toHaveBeenCalledWith('baseColorFactor', 2, 0.3);
    });

    it('Interpolator 对 materialFactor 用 stride 线性插值（播放不抛错）', () => {
        const { animation } = makeAnimation(-2, () => undefined);
        expect(() => animation.interpolator.update({ deltaTime: 0.5 } as never)).not.toThrow();
        expect(animation.interpolator.output).toHaveLength(4);
        expect(animation.interpolator.output[0]).toBeCloseTo(0.25, 6);
    });
});
