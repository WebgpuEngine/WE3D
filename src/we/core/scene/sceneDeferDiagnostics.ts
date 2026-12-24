/**
 * S5-3 · defer 资源与 RPD 自检诊断。
 * 从 Scene 拆出独立模块，避免 Scene 越过 1000 行质量门禁。
 * 全部字段对应 console 自检示例（examples/deferRender/s5_step3_resource_probe.ts）的 11 项检查。
 */
import {
    E_GBufferNames,
    getColorAttachmentTargetsOfForward,
    getColorAttachmentTargetsOfMSAAinfo,
    V_ForwardGBufferNames,
} from '../gbuffers/base';
import {
    DeferMaterialTableManager,
    computeDeferLobePixelSlots,
    ST_materialParam_Size,
    V_lobePixel0SlotCapacity,
    V_lobePixelBudgetCombos,
    type I_DeferResourceDiagnostics,
} from '../gbuffers/deferMaterialTable';
import type { Scene } from './scene';

/** 参数表按 scene 惰性创建并缓存；S5-3 仅建资源，无消费者，故可由诊断模块持有。 */
const V_deferMaterialTables = new WeakMap<Scene, DeferMaterialTableManager>();

export function getDeferMaterialTable(scene: Scene): DeferMaterialTableManager {
    let table = V_deferMaterialTables.get(scene);
    if (!table) {
        table = new DeferMaterialTableManager({ device: scene.device });
        V_deferMaterialTables.set(scene, table);
    }
    return table;
}

function getFormatBytesOf(format: GPUTextureFormat): number {
    switch (format) {
        case 'rgba32uint':
        case 'rgba32float':
            return 16;
        case 'rgba16float':
            return 8;
        case 'r32uint':
        case 'r32float':
            return 4;
        default:
            return 8;
    }
}

/** 读回 lobePixel0 中非 0 的 u32 字数；本步期望为 0（退化路径） */
async function readDeferLobePixel0NonZeroWords(scene: Scene, uuid: string): Promise<number> {
    const texture = scene.cameraManager.getGBufferTextureByUUID(uuid, E_GBufferNames.lobePixel0);
    if (!texture) return -1;
    const bytesPerRow = Math.ceil((texture.width * 16) / 256) * 256;
    const buffer = scene.device.createBuffer({
        size: bytesPerRow * texture.height,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    try {
        const encoder = scene.device.createCommandEncoder();
        encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, [
            texture.width,
            texture.height,
        ]);
        scene.device.queue.submit([encoder.finish()]);
        await buffer.mapAsync(GPUMapMode.READ);
        const data = new Uint32Array(buffer.getMappedRange().slice(0));
        let nonZero = 0;
        for (const word of data) if (word !== 0) nonZero++;
        return nonZero;
    } finally {
        buffer.unmap();
        buffer.destroy();
    }
}

/** 汇总 S5-3 资源与 RPD 诊断 */
export async function getDeferResourceDiagnostics(
    scene: Scene,
): Promise<I_DeferResourceDiagnostics> {
    const uuid = scene.defaultCamera?.UUID;
    const lobe = uuid
        ? scene.cameraManager.getGBufferTextureByUUID(uuid, E_GBufferNames.lobePixel0)
        : undefined;
    const forwardTargets = getColorAttachmentTargetsOfForward();
    const msaaInfoTargets = getColorAttachmentTargetsOfMSAAinfo();
    const table = getDeferMaterialTable(scene);
    const budgetCombos = Object.entries(V_lobePixelBudgetCombos).map(([combo, bits]) => {
        let maskLow = 0;
        let maskHigh = 0;
        for (const bit of bits) {
            if (bit < 32) maskLow |= 1 << bit;
            else maskHigh |= 1 << (bit - 32);
        }
        const result = computeDeferLobePixelSlots(maskLow, maskHigh);
        return { combo, slots: result.slots, overBudget: result.overBudget };
    });
    return {
        requiredBytesPerSample: scene.webGPULimits.maxColorAttachmentBytesPerSample,
        adapterBytesPerSample: scene.device.limits.maxColorAttachmentBytesPerSample,
        forwardTargets: forwardTargets.length,
        forwardBytes: forwardTargets.reduce((sum, t) => sum + getFormatBytesOf(t.format), 0),
        msaaInfoTargets: msaaInfoTargets.length,
        msaaInfoBytes: msaaInfoTargets.reduce((sum, t) => sum + getFormatBytesOf(t.format), 0),
        lobePixel0: lobe
            ? { format: lobe.format, width: lobe.width, height: lobe.height, usage: lobe.usage }
            : null,
        lobePixel0NonZeroWords: uuid ? await readDeferLobePixel0NonZeroWords(scene, uuid) : -1,
        materialTable: table
            ? await (async () => {
                  const probe = table.probe();
                  const gpuReadback = await table.readbackProbe();
                  return {
                      capacity: table.getCapacity(),
                      stride: table.getStride(),
                      bufferBytes: table.getBufferBytes(),
                      version: probe.versionBefore,
                      versionAfterUpdate: probe.versionAfter,
                      registered: table.getRegisteredCount(),
                      lookupOk: probe.lookupOk,
                      gpuReadback,
                  };
              })()
            : {
                  capacity: 0,
                  stride: 0,
                  bufferBytes: 0,
                  version: 0,
                  registered: 0,
                  lookupOk: false,
                  versionAfterUpdate: 0,
              },
        deferBindings: { ...scene.cameraManager.deferDCG.lastBindingsInfo },
        slotBudget: budgetCombos,
        expectedStride: ST_materialParam_Size,
        lobePixel0SlotCapacity: V_lobePixel0SlotCapacity,
        lobePixel0Name: E_GBufferNames.lobePixel0,
        forwardTargetNames: Object.keys(V_ForwardGBufferNames),
    };
}
