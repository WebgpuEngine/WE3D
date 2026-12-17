import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Scene } from '../scene/scene';
import type { I_pointerStruct } from './pointer';
import { installWebGPUGlobals } from '../resources/gpu/__tests__/helpers';

type T_BPCModule = typeof import('./BPC');
type T_MBMModule = typeof import('./MBM');
type T_BaseModule = typeof import('./base');
type T_ClockModule = typeof import('../scene/clock');
type T_BaseDrawCommandModule = typeof import('../command/BaseDrawCommand');

let modBPC: T_BPCModule;
let modMBM: T_MBMModule;
let modBase: T_BaseModule;
let modClock: T_ClockModule;
let modDC: T_BaseDrawCommandModule;

function makeDeviceStub(): GPUDevice {
    return {
        createBuffer: (d?: GPUBufferDescriptor) => ({
            label: d?.label ?? '',
            size: d?.size ?? 0,
            destroy: () => {},
        }),
        queue: { writeBuffer: () => {} },
    } as unknown as GPUDevice;
}

function makeScene(): { scene: Scene; bpc: InstanceType<T_BPCModule['BlockPointerCoordinator']> } {
    const device = makeDeviceStub();
    const clock = new modClock.Clock();
    const sceneBase = {
        device,
        clock,
        configBOL: {
            size: {
                [modBase.E_BOLBufferType.VS]: 256,
                [modBase.E_BOLBufferType.dynamicVS]: 256,
                [modBase.E_BOLBufferType.uniform]: 256,
                [modBase.E_BOLBufferType.storage]: 256,
                [modBase.E_BOLBufferType.static]: 256,
            },
            updateStrideSize: {
                [modBase.E_BOLBufferType.VS]: 64,
                [modBase.E_BOLBufferType.dynamicVS]: 64,
                [modBase.E_BOLBufferType.uniform]: 256,
                [modBase.E_BOLBufferType.storage]: 64,
            },
            rebuildPecent: {
                [modBase.E_BOLBufferType.VS]: 0.5,
                [modBase.E_BOLBufferType.dynamicVS]: 0.5,
                [modBase.E_BOLBufferType.uniform]: 0.5,
                [modBase.E_BOLBufferType.storage]: 0.5,
            },
        },
    };
    const scene = sceneBase as unknown as Scene;
    const mbm = new modMBM.MemoryBlockManager(scene);
    (scene as unknown as { memoryBlockManager: unknown }).memoryBlockManager = mbm;
    return { scene, bpc: new modBPC.BlockPointerCoordinator(scene) };
}

/** 构造一个最小的 DrawCommand，顶点与索引都指向传入的 pointer */
function makeDCWithPointers(
    scene: Scene,
    vertexPointer: I_pointerStruct,
    indexPointer: I_pointerStruct,
) {
    return new modDC.BaseDrawCommand({
        device: scene.device,
        label: 'pointer-dc-test',
        drawInfo: {
            pipeline: {} as GPURenderPipeline,
            vertexBuffers: [vertexPointer],
            indexBuffer: indexPointer,
            indexFormat: 'uint32',
            drawMode: { indexCount: 3 } as never,
        },
    });
}

/** spy passEncoder：记录 setVertexBuffer / setIndexBuffer 的实参 */
function makePassEncoderSpy() {
    return {
        setVertexBuffer: vi.fn(),
        setIndexBuffer: vi.fn(),
        setViewport: vi.fn(),
        setBindGroup: vi.fn(),
        drawIndexed: vi.fn(),
        draw: vi.fn(),
    } as unknown as GPURenderPassEncoder & {
        setVertexBuffer: ReturnType<typeof vi.fn>;
        setIndexBuffer: ReturnType<typeof vi.fn>;
    };
}

beforeAll(async () => {
    installWebGPUGlobals();
    modBPC = await import('./BPC');
    modMBM = await import('./MBM');
    modBase = await import('./base');
    modClock = await import('../scene/clock');
    modDC = await import('../command/BaseDrawCommand');
});

describe('pointer.gpuBufferView 经 DC 传递（node 单测，验证绑定参数链）', () => {
    let scene: Scene;
    let bpc: InstanceType<T_BPCModule['BlockPointerCoordinator']>;

    beforeEach(() => {
        ({ scene, bpc } = makeScene());
    });

    function makePointers() {
        const v = bpc.pointers.createPointer({
            name: 'v',
            byteSize: 64,
            type: modBase.E_BOLBufferType.VS,
            viewType: 'f32',
        });
        const idx = bpc.pointers.createPointer({
            name: 'i',
            byteSize: 64,
            type: modBase.E_BOLBufferType.VS,
            viewType: 'u32',
        });
        return { v, idx };
    }

    it('doDraw 顶点/索引绑定直接取 pointer.gpuBufferView 的 buffer/offset/size', () => {
        const { v, idx } = makePointers();
        const dc = makeDCWithPointers(scene, v, idx);
        const enc = makePassEncoderSpy();
        dc.doDraw({ passEncoder: enc });

        expect(enc.setVertexBuffer).toHaveBeenCalledWith(
            0,
            v.gpuBufferView.buffer,
            v.gpuBufferView.offset,
            v.gpuBufferView.size,
        );
        expect(enc.setIndexBuffer).toHaveBeenCalledWith(
            idx.gpuBufferView.buffer,
            'uint32',
            idx.gpuBufferView.offset,
            idx.gpuBufferView.size,
        );
    });

    it('rebuild 改变 gpuBufferView.offset 后，doDraw 取到变换后的 offset', () => {
        const { v, idx } = makePointers();
        const bol = bpc.BOLs.all.get(v.BolID)!;
        // 制造空洞：再建一个 pointer 放在 v 之后，释放 v，触发 rebuild 让 idx 前移
        const after = bpc.pointers.createPointer({
            name: 'after',
            byteSize: 64,
            type: modBase.E_BOLBufferType.VS,
            viewType: 'u8',
        });
        const offsetIdxBefore = idx.gpuBufferView.offset!;
        const offsetAfterBefore = after.gpuBufferView.offset!;
        expect(offsetIdxBefore).toBeGreaterThan(0);

        bpc.pointers.releasePointer(v.pointerID);
        bol.rebuild();

        // rebuild 后 pointer 紧排：idx / after 的 offset 应前移，gpuBufferView.offset 同步
        expect(idx.offset).toBeLessThan(offsetIdxBefore);
        expect(idx.gpuBufferView.offset).toBe(idx.offset);
        expect(after.gpuBufferView.offset).toBe(after.offset);
        expect(after.offset).toBeLessThan(offsetAfterBefore);

        // DC 用变换后的 pointer 重新编码，setIndexBuffer 实参必须是新 offset
        const dc = makeDCWithPointers(scene, idx, after);
        const enc = makePassEncoderSpy();
        dc.doDraw({ passEncoder: enc });
        expect(enc.setVertexBuffer).toHaveBeenCalledWith(
            0,
            idx.gpuBufferView.buffer,
            idx.gpuBufferView.offset,
            idx.gpuBufferView.size,
        );
        expect(enc.setIndexBuffer).toHaveBeenCalledWith(
            after.gpuBufferView.buffer,
            'uint32',
            after.gpuBufferView.offset,
            after.gpuBufferView.size,
        );
        // 关键：传给 DC 的 offset 确实变了
        expect(enc.setIndexBuffer.mock.calls[0][2]).not.toBe(offsetAfterBefore);
    });
});
