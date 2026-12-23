/**
 * S9-2-c · KHR_animation_pointer 材质 factor 动画（D1=A 限定子集 / D2=A 每帧回写）。
 *
 * 继承 BaseAnimation 复用 Interpolator + AnimationManager 驱动；parent 只为驱动载体
 * （提供 scene/manager），updateAttribute() 不写节点 TRS，而是把插值输出写回材质 uniform。
 * 写入通过注入的 `writeValue` 回调完成，动画层不依赖 GltfPBRMaterial。
 */
import { Clock } from '../scene/clock';
import { E_AnimationTargetType, E_AnimationType, E_PlayState } from './base';
import { BaseAnimation, type IV_AnimationValue } from './BaseAnimation';

/** 材质 factor 写入回调：slot 为 uniform 槽位名，offset 为槽内分量下标，value 为本帧插值值。 */
export type T_MaterialFactorWriter = (slot: string, offset: number, value: number) => void;

export interface IV_MaterialPointerAnimation extends IV_AnimationValue {
    /** uniform 槽位名（对应 T_GltfPbrUniformViews 字段）。 */
    uniformSlot: string;
    /** 槽内起始下标。 */
    slotOffset: number;
    /** 向量分量下标（0..3）；标量 factor 为 -1（写入 slotOffset 本身）。 */
    component: number;
    /** 写入回调。 */
    writeValue: T_MaterialFactorWriter;
}

export class MaterialPointerAnimation extends BaseAnimation {
    kind = E_AnimationType.keyFrame;
    private readonly uniformSlot: string;
    private readonly slotOffset: number;
    private readonly component: number;
    private readonly writeValue: T_MaterialFactorWriter;

    constructor(values: IV_MaterialPointerAnimation) {
        super(values, E_AnimationTargetType.materialFactor);
        this.uniformSlot = values.uniformSlot;
        this.slotOffset = values.slotOffset;
        this.component = values.component;
        this.writeValue = values.writeValue;
    }

    update(clock: Clock): void {
        super.update(clock);
        if (
            (this.playState === E_PlayState.playing || this.playState === E_PlayState.stop) &&
            this.parent != undefined
        ) {
            this.updateAttribute();
        }
        if (this.playState === E_PlayState.stop) this.stop();
    }

    updateAttribute(): void {
        const output = this.interpolator.output;
        if (!output || output.length === 0) return;
        if (this.component === -2) {
            // 整向量目标：逐分量写入 slotOffset..slotOffset+3（官方 AnimatedColorsCube）。
            for (let i = 0; i < Math.min(output.length, 4); i++) {
                if (Number.isFinite(output[i])) {
                    this.writeValue(this.uniformSlot, this.slotOffset + i, output[i]);
                }
            }
            return;
        }
        const value = output[0];
        if (!Number.isFinite(value)) return;
        // 向量分量写 slotOffset+component；标量 factor 写 slotOffset 本身。
        const offset = this.component >= 0 ? this.slotOffset + this.component : this.slotOffset;
        this.writeValue(this.uniformSlot, offset, value);
    }
}
