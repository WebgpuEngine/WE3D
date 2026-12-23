/**
 * S9-2-c · pointer channel → MaterialPointerAnimation 构造（外提以保持 gltf.ts <1000 行）。
 *
 * 纯加载辅助：解析 channel 的 KHR_animation_pointer.pointer，查目标材质，构造动画。
 * 非支持目标返回 undefined（调用方 warn + skip）。
 */
import type { GLTF } from '@gltf-transform/core';
import type { NodeObject } from '../../core/organization/nodeObject';
import type { TypedArray } from 'webgpu-utils';
import {
    E_AnimationTargetType,
    E_InterpolationModes,
    type I_AnimationSampler,
} from '../../core/animation/base';
import { E_accessorUseFor } from './base';
import {
    MaterialPointerAnimation,
    type T_MaterialFactorWriter,
} from '../../core/animation/materialPointerAnimation';
import { parseMaterialFactorPointer } from './animationPointerResolver';

/** 绑定到具体材质的 uniform 写入器（每帧插值时调用，D2=A）。 */
export function bindMaterialFactorWriter(material: unknown): T_MaterialFactorWriter {
    const views = (
        material as { uniformArrayBufferViews?: Record<string, Float32Array> } | undefined
    )?.uniformArrayBufferViews;
    return (slot, offset, value) => {
        const view = views?.[slot];
        if (view && offset >= 0 && offset < view.length) view[offset] = value;
    };
}

export interface I_PointerChannelContext {
    channel: GLTF.IAnimationChannel;
    sampler: I_AnimationSampler;
    /** 驱动载体节点（提供 scene / manager，不参与 TRS 动画）。 */
    driver: NodeObject;
    /** 按 materialIndex 取材质的回调。 */
    getMaterial: (index: number) => unknown;
}

const V_INTERPOLATION_MODES = new Map<string, E_InterpolationModes>([
    ['LINEAR', E_InterpolationModes.linear],
    ['STEP', E_InterpolationModes.step],
    ['CUBICSPLINE', E_InterpolationModes.cubicSpline],
]);

/**
 * 处理无 target.node 的 channel：构造 pointer 材质动画并推入列表；非支持目标返回 false（调用方 warn）。
 * 把 glTF 细节留在 loader，gltf.ts 只保留一行调用以维持 <1000 行。
 */
export interface I_PointerChannelScope {
    driver: NodeObject;
    materialMap: Map<unknown, unknown>;
    getAccessor: (index: number, useFor: E_accessorUseFor) => Promise<unknown>;
    sink: { push(animation: MaterialPointerAnimation): void };
}

/** 从 GLTFModel 结构构造 pointer scope（结构类型避免循环导入）。 */
export function createPointerScope(
    model: {
        modelRes: { [key: string]: Map<unknown, unknown> };
        getAccessor: (index: number, useFor: E_accessorUseFor) => Promise<TypedArray | unknown>;
    },
    driver: NodeObject,
    sink: { push(animation: MaterialPointerAnimation): void },
): I_PointerChannelScope {
    return {
        driver,
        materialMap: model.modelRes?.material ?? new Map<unknown, unknown>(),
        getAccessor: model.getAccessor,
        sink,
    };
}

type T_PointerModelScope = Parameters<typeof createPointerScope>[0];

/** 一行式处理入口：channel + animation JSON + model/driver/sink，成功推入动画返回 true。 */
export async function handlePointerChannel(
    channel: GLTF.IAnimationChannel,
    animationJSON: GLTF.IAnimation,
    model: T_PointerModelScope,
    driver: NodeObject,
    sink: { push(animation: MaterialPointerAnimation): void },
    channelIndex: string | number,
): Promise<void> {
    const scope = createPointerScope(model, driver, sink);
    const animation = await loadPointerChannelAnimation(
        channel,
        animationJSON,
        scope.driver,
        (idx) => scope.materialMap.get(idx),
        async (idx) => (await scope.getAccessor(idx, E_accessorUseFor.array)) as TypedArray,
    );
    if (!animation) {
        console.warn(
            `[GLTFModel] animation channel[${channelIndex}] 缺少 target.node 且非支持 pointer，跳过`,
        );
        return;
    }
    scope.sink.push(animation);
}

/** 从 glTF channel + animation JSON 构造 pointer 动画（含 sampler 解析）；非支持目标 undefined。 */
export async function loadPointerChannelAnimation(
    channel: GLTF.IAnimationChannel,
    animationJSON: GLTF.IAnimation,
    driver: NodeObject,
    getMaterial: (index: number) => unknown,
    readAccessor: (index: number) => Promise<TypedArray>,
): Promise<MaterialPointerAnimation | undefined> {
    const ext = channel.extensions?.['KHR_animation_pointer'] as { pointer?: string } | undefined;
    const target = parseMaterialFactorPointer(ext?.pointer ?? '');
    if (!target) return undefined;
    const material = getMaterial(target.materialIndex);
    if (!material) return undefined;

    const samplerJSON = animationJSON.samplers?.[channel.sampler];
    if (!samplerJSON) return undefined;
    const interpolation =
        V_INTERPOLATION_MODES.get((samplerJSON.interpolation ?? 'LINEAR').toUpperCase()) ??
        E_InterpolationModes.linear;
    const frames = await readAccessor(samplerJSON.input);
    const values = await readAccessor(samplerJSON.output);
    const sampler: I_AnimationSampler = {
        interpolation,
        frames,
        values,
        target: E_AnimationTargetType.materialFactor,
        // 整向量 pointer（-2）的 output 是 VEC4，插值 stride=4；标量/单分量为 1。
        targetStride: target.component === -2 ? 4 : 1,
    };
    return new MaterialPointerAnimation({
        parent: driver,
        sampler,
        uniformSlot: target.uniformSlot,
        slotOffset: target.slotOffset,
        component: target.component,
        writeValue: bindMaterialFactorWriter(material),
    });
}

/** 尝试把 pointer channel 构造为材质 factor 动画；非支持路径返回 undefined。 */
export function tryCreateMaterialPointerAnimation(
    ctx: I_PointerChannelContext,
): MaterialPointerAnimation | undefined {
    const ext = ctx.channel.extensions?.['KHR_animation_pointer'] as
        { pointer?: string } | undefined;
    const pointer = ext?.pointer;
    const target = parseMaterialFactorPointer(pointer ?? '');
    if (!target) return undefined;
    const material = ctx.getMaterial(target.materialIndex);
    if (!material) return undefined;

    return new MaterialPointerAnimation({
        parent: ctx.driver,
        sampler: ctx.sampler,
        uniformSlot: target.uniformSlot,
        slotOffset: target.slotOffset,
        component: target.component,
        writeValue: bindMaterialFactorWriter(material),
    });
}
