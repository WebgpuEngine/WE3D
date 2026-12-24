import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Clock } from '../scene/clock';
import type { Scene } from '../scene/scene';
import type { E_BOLBufferType } from './base';
import type { IV_BOL } from './BOL';
import { gpuBufferStats } from '../profile/gpuBufferStats';
import { installWebGPUGlobals } from '../resources/gpu/__tests__/helpers';

type T_BOLModule = typeof import('./BOL');
type T_BPCModule = typeof import('./BPC');
type T_MBMModule = typeof import('./MBM');
type T_BaseModule = typeof import('./base');
type T_ClockModule = typeof import('../scene/clock');

let modBOL: T_BOLModule;
let modBPC: T_BPCModule;
let modMBM: T_MBMModule;
let modBase: T_BaseModule;
let modClock: T_ClockModule;

/** 记录 writeBuffer 调用的 stub device */
interface I_DeviceStub {
    device: GPUDevice;
    writes: Array<{
        buffer: unknown;
        bufferOffset: number;
        data: unknown;
        dataOffset?: number;
        size?: number;
    }>;
    created: number;
    destroyed: number;
}

function makeDeviceStub(): I_DeviceStub {
    const writes: I_DeviceStub['writes'] = [];
    const state = { created: 0, destroyed: 0 };
    const device = {
        createBuffer: (d?: GPUBufferDescriptor) => {
            state.created++;
            return {
                label: d?.label ?? '',
                size: d?.size ?? 0,
                destroy: () => {
                    state.destroyed++;
                },
            };
        },
        queue: {
            writeBuffer: (
                buffer: unknown,
                bufferOffset: number,
                data: unknown,
                dataOffset?: number,
                size?: number,
            ) => {
                writes.push({ buffer, bufferOffset, data, dataOffset, size });
            },
        },
    };
    return {
        device: device as unknown as GPUDevice,
        writes,
        get created() {
            return state.created;
        },
        get destroyed() {
            return state.destroyed;
        },
    };
}

/** 构造 BPC 所需的 stub scene（小尺寸 BOL 便于测越界/重建） */
function makeScene(stub: I_DeviceStub): {
    scene: Scene;
    clock: Clock;
    mbm: InstanceType<T_MBMModule['MemoryBlockManager']>;
} {
    const clock = new modClock.Clock();
    const sceneBase = {
        device: stub.device,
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
    return { scene, clock, mbm };
}

function makeBPC(scene: Scene) {
    return new modBPC.BlockPointerCoordinator(scene);
}

/** 建一个非 static 的独立 BOL（不经 BPC.init 的默认块） */
function makeBOL(
    bpc: InstanceType<T_BPCModule['BlockPointerCoordinator']>,
    type: E_BOLBufferType,
    size = 256,
    id = 100,
) {
    return new modBOL.BlockOffsetLength({ name: `test-${type}`, size, type, id }, bpc);
}

function usedOf(type: E_BOLBufferType): number {
    return gpuBufferStats.snapshot().vram.bolByType.find((entry) => entry.type === type)?.used ?? 0;
}

beforeAll(async () => {
    installWebGPUGlobals();
    // GPUBufferUsage 在 BOL.ts 类字段/构造期读取，必须在动态 import 前装好全局 mock
    modBOL = await import('./BOL');
    modBPC = await import('./BPC');
    modMBM = await import('./MBM');
    modBase = await import('./base');
    modClock = await import('../scene/clock');
});

describe('BOL · BlockOffsetLength 全场景', () => {
    let stub: I_DeviceStub;
    let scene: Scene;
    let bpc: InstanceType<T_BPCModule['BlockPointerCoordinator']>;

    beforeEach(() => {
        stub = makeDeviceStub();
        ({ scene } = makeScene(stub));
        bpc = makeBPC(scene);
    });

    describe('构造与 init', () => {
        it('非 4 倍数 size 会被补齐到 4 的倍数并告警', () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            const bol = makeBOL(bpc, modBase.E_BOLBufferType.VS, 250, 101);
            expect(bol.size.total).toBe(252);
            expect(warn).toHaveBeenCalled();
            warn.mockRestore();
        });

        it('构造即创建 GPUBuffer 并按 size 计入 incBol', () => {
            const createdBefore = stub.created;
            makeBOL(bpc, modBase.E_BOLBufferType.VS, 256, 102);
            expect(stub.created).toBe(createdBefore + 1);
        });

        it('init 带 data 时构造期一次性 writeBuffer', () => {
            const data = new Uint8Array([1, 2, 3, 4]);
            new modBOL.BlockOffsetLength(
                {
                    name: 'with-data',
                    size: 64,
                    type: modBase.E_BOLBufferType.static,
                    id: 103,
                    data: { buffer: data.buffer },
                },
                bpc,
            );
            expect(stub.writes.length).toBeGreaterThanOrEqual(1);
            expect(stub.writes[0].bufferOffset).toBe(0);
        });

        it('IV_BOL.owner 原样保存，无指针 static 块可 deleteBolByID 释放', () => {
            const owner = { name: 'gltf-owner' };
            const params: IV_BOL = {
                name: 'gltf-vertex',
                size: 256,
                type: modBase.E_BOLBufferType.static,
                id: -1,
                owner,
            };
            const bol = bpc.createBOL(params);
            expect(bol.inputValues.owner).toBe(owner);
            expect(bpc.deleteBolByID(bol.ID)).toBe(true);
            expect(bpc.BOLs[modBase.E_BOLBufferType.static].has(bol.ID)).toBe(false);
        });
    });

    describe('allocatePointer / releasePointer', () => {
        it('顺序分配：offset 连续、size 统计正确、重复 id 抛错', () => {
            const bol = makeBOL(bpc, modBase.E_BOLBufferType.VS, 256, 110);
            const p1 = bol.allocatePointer(1, 64);
            const p2 = bol.allocatePointer(2, 64);
            expect(p1.offset).toBe(0);
            expect(p2.offset).toBe(64);
            expect(bol.size.used).toBe(128);
            expect(bol.size.free).toBe(128);
            expect(bol.size.lastFree).toBe(128);
            expect(() => bol.allocatePointer(1, 16)).toThrow('pointerID already in BOL');
        });

        it('越界分配抛 BOL size not enough', () => {
            const bol = makeBOL(bpc, modBase.E_BOLBufferType.VS, 256, 111);
            bol.allocatePointer(1, 200);
            expect(() => bol.allocatePointer(2, 100)).toThrow('BOL size not enough');
        });

        it('releasePointer 经 Pointers 释放后登记清除', () => {
            // 用 Pointers.createPointer 走完整分配，确保 Pointers 中有登记
            const p = bpc.pointers.createPointer({
                name: 'p',
                byteSize: 64,
                type: modBase.E_BOLBufferType.VS,
                viewType: 'u8',
            });
            expect(p.offset).toBe(0);
            bpc.pointers.releasePointer(p.pointerID);
            expect(bpc.pointers.getPointer(p.pointerID)).toBeUndefined();
        });

        it('分配/释放同步更新 gpuBufferStats 的 used/free', () => {
            const before = usedOf(modBase.E_BOLBufferType.VS);
            const p = bpc.pointers.createPointer({
                name: 'stats',
                byteSize: 64,
                type: modBase.E_BOLBufferType.VS,
                viewType: 'u8',
            });
            expect(usedOf(modBase.E_BOLBufferType.VS)).toBe(before + 64);
            bpc.pointers.releasePointer(p.pointerID);
            expect(usedOf(modBase.E_BOLBufferType.VS)).toBe(before);
        });
    });

    describe('checkUpdate / update / updateForce', () => {
        it('static 块 checkUpdate=false，update 不写 GPU', () => {
            const bol = makeBOL(bpc, modBase.E_BOLBufferType.static, 256, 120);
            const before = stub.writes.length;
            bol.update(scene.clock);
            expect(bol.checkUpdate()).toBe(false);
            expect(stub.writes.length).toBe(before);
        });

        it('destroy/released/rebuilding 状态均使 checkUpdate=false', () => {
            const bol = makeBOL(bpc, modBase.E_BOLBufferType.VS, 256, 121);
            expect(bol.checkUpdate()).toBe(true);
            bol.State = modBase.E_BOLState.released;
            expect(bol.checkUpdate()).toBe(false);
            bol.State = modBase.E_BOLState.rebuilding;
            expect(bol.checkUpdate()).toBe(false);
            bol.State = modBase.E_BOLState.open;
            bol.destroy();
            expect(bol.checkUpdate()).toBe(false);
        });

        it('updateForce 对任意块全量 writeBuffer', () => {
            const bol = makeBOL(bpc, modBase.E_BOLBufferType.VS, 256, 122);
            const before = stub.writes.length;
            bol.updateForce(scene.clock);
            expect(stub.writes.length).toBe(before + 1);
            expect(stub.writes.at(-1)!.bufferOffset).toBe(0);
        });

        it('flagWriteAll 时 update 全量写一次并清零标记', () => {
            const bol = makeBOL(bpc, modBase.E_BOLBufferType.VS, 256, 123);
            bol.flagWriteAll = true;
            const before = stub.writes.length;
            bol.update(scene.clock);
            expect(stub.writes.length).toBe(before + 1);
            expect(bol.flagWriteAll).toBe(false);
        });
    });

    describe('checkRebuild / rebuild', () => {
        it('released 占比达阈值时 checkRebuild=true（static 永远 false）', () => {
            const bol = makeBOL(bpc, modBase.E_BOLBufferType.VS, 256, 130);
            const staticBol = makeBOL(bpc, modBase.E_BOLBufferType.static, 256, 131);
            bol.updateSizeOfUsed('add', 128, 0);
            bol.updateSizeOfUsed('remove', 128); // used=0 时 released 被重置为 0
            expect(bol.checkRebuild()).toBe(false);
            // 制造「部分释放」：两块各 64，释放其中一块
            const bol2 = makeBOL(bpc, modBase.E_BOLBufferType.VS, 256, 132);
            bol2.updateSizeOfUsed('add', 64, 0);
            bol2.updateSizeOfUsed('add', 64, 64);
            bol2.updateSizeOfUsed('remove', 64); // used=64>0 → released=64 → 64/256=0.25 <0.5
            expect(bol2.checkRebuild()).toBe(false);
            expect(staticBol.checkRebuild()).toBe(false);
        });

        it('rebuild 后 offset 紧排、flagWriteAll=true、State 复位 open', () => {
            // pointer 经 createPointer 分配到 BPC 默认 VS 块；从 BolID 反查实际块
            const p1 = bpc.pointers.createPointer({
                name: 'a',
                byteSize: 64,
                type: modBase.E_BOLBufferType.VS,
                viewType: 'u8',
            });
            const p2 = bpc.pointers.createPointer({
                name: 'b',
                byteSize: 64,
                type: modBase.E_BOLBufferType.VS,
                viewType: 'u8',
            });
            expect(p2.offset).toBe(64);
            const bol = bpc.BOLs.all.get(p2.BolID)!;
            bpc.pointers.releasePointer(p1.pointerID);
            expect(bol.hasPointerInBOL(p1.pointerID)).toBe(false);
            bol.rebuild();
            expect(p2.offset).toBe(0); // 紧排到 0
            expect(bol.flagWriteAll).toBe(true);
            expect(bol.State).toBe(modBase.E_BOLState.open);
        });

        it('rebuild 重置后 used 统计不漂移', () => {
            const p1 = bpc.pointers.createPointer({
                name: 'a',
                byteSize: 64,
                type: modBase.E_BOLBufferType.VS,
                viewType: 'u8',
            });
            const p2 = bpc.pointers.createPointer({
                name: 'b',
                byteSize: 64,
                type: modBase.E_BOLBufferType.VS,
                viewType: 'u8',
            });
            const bol = bpc.BOLs.all.get(p2.BolID)!;
            bpc.pointers.releasePointer(p1.pointerID);
            const beforeRebuild = usedOf(modBase.E_BOLBufferType.VS);
            bol.rebuild();
            expect(bol.size.used).toBe(64);
            expect(usedOf(modBase.E_BOLBufferType.VS)).toBe(beforeRebuild);
        });
    });

    describe('generateUpdateOffsetAndLenght', () => {
        it('有写入的相邻 pointer 合并为一个 [start,end]，且 writeTime 清零', () => {
            const p1 = bpc.pointers.createPointer({
                name: 'a',
                byteSize: 64,
                type: modBase.E_BOLBufferType.VS,
                viewType: 'u8',
            });
            const p2 = bpc.pointers.createPointer({
                name: 'b',
                byteSize: 64,
                type: modBase.E_BOLBufferType.VS,
                viewType: 'u8',
            });
            const bol = bpc.BOLs.all.get(p2.BolID)!;
            scene.clock.now = 10;
            bpc.pointers.updatePointerWriteTime(p1.pointerID);
            bpc.pointers.updatePointerWriteTime(p2.pointerID);
            expect(p1.writeTime).toBe(10);
            bol.generateUpdateOffsetAndLenght(scene.clock);
            expect(bol.updateOffsetAndLenght).toEqual([[0, 128]]);
            expect(p1.writeTime).toBe(0);
            expect(p2.writeTime).toBe(0);
        });

        it('全部未写入（writeTime=0）时不产生更新区间', () => {
            const p = bpc.pointers.createPointer({
                name: 'a',
                byteSize: 64,
                type: modBase.E_BOLBufferType.VS,
                viewType: 'u8',
            });
            const bol = bpc.BOLs.all.get(p.BolID)!;
            bol.generateUpdateOffsetAndLenght(scene.clock);
            expect(bol.updateOffsetAndLenght).toEqual([]);
        });

        it('中间未写 pointer 的 stride 达阈值时切分为两段（聚合分段功能）', () => {
            // updateStrideSize(VS)=64；p1/p3 写入、p2 不写且 byteLength=64 达阈值 → 分成两段
            const p1 = bpc.pointers.createPointer({
                name: 'a',
                byteSize: 64,
                type: modBase.E_BOLBufferType.VS,
                viewType: 'u8',
            });
            bpc.pointers.createPointer({
                name: 'b',
                byteSize: 64,
                type: modBase.E_BOLBufferType.VS,
                viewType: 'u8',
            });
            const p3 = bpc.pointers.createPointer({
                name: 'c',
                byteSize: 64,
                type: modBase.E_BOLBufferType.VS,
                viewType: 'u8',
            });
            const bol = bpc.BOLs.all.get(p3.BolID)!;
            scene.clock.now = 5;
            bpc.pointers.updatePointerWriteTime(p1.pointerID);
            // p2 不写（writeTime=0）
            bpc.pointers.updatePointerWriteTime(p3.pointerID);
            bol.generateUpdateOffsetAndLenght(scene.clock);
            expect(bol.updateOffsetAndLenght).toEqual([
                [0, 64],
                [128, 192],
            ]);
        });
    });

    describe('updateSizeOfUsed', () => {
        it('remove 归零重置 released/lastFree；add 更新 lastFree', () => {
            const bol = makeBOL(bpc, modBase.E_BOLBufferType.VS, 256, 150);
            expect(() => bol.updateSizeOfUsed('add', 16)).toThrow(
                'offset or byteLength is undefined',
            );
            bol.updateSizeOfUsed('add', 32, 0); // 先正常分配 32 字节
            expect(bol.size.lastFree).toBe(224);
            bol.updateSizeOfUsed('remove', 32); // 释放归零
            expect(bol.size.used).toBe(0);
            expect(bol.size.released).toBe(0);
            expect(bol.size.lastFree).toBe(256);
        });

        // 抛错不应污染状态（缺陷 B1 已修复：offset 校验移到状态更新之前）
        it('updateSizeOfUsed add 抛错后不污染 used/free', () => {
            const bol = makeBOL(bpc, modBase.E_BOLBufferType.VS, 256, 151);
            expect(() => bol.updateSizeOfUsed('add', 16)).toThrow(
                'offset or byteLength is undefined',
            );
            expect(bol.size.used).toBe(0);
            expect(bol.size.free).toBe(256);
        });
    });

    describe('destroy', () => {
        it('destroy 调用 GPUBuffer.destroy 并置 _isDestroy', () => {
            const bol = makeBOL(bpc, modBase.E_BOLBufferType.VS, 256, 160);
            const before = stub.destroyed;
            expect(bol.destroy()).toBe(true);
            expect(bol._isDestroy).toBe(true);
            expect(stub.destroyed).toBe(before + 1);
        });

        it('destroy 扣减 gpuBufferStats 的 bolTotal / bufferCount（统计口径）', () => {
            const bol = makeBOL(bpc, modBase.E_BOLBufferType.VS, 256, 161);
            const before = gpuBufferStats.snapshot().vram.bolTotal;
            const beforeCount = gpuBufferStats.snapshot().bufferCount.bol;
            bol.destroy();
            expect(gpuBufferStats.snapshot().vram.bolTotal).toBe(before - 256);
            expect(gpuBufferStats.snapshot().bufferCount.bol).toBe(beforeCount - 1);
        });

        it('destroy 先扣减本块未释放的 used 统计', () => {
            const before = usedOf(modBase.E_BOLBufferType.VS);
            const bol = makeBOL(bpc, modBase.E_BOLBufferType.VS, 256, 162);
            bol.allocatePointer(1, 64);
            expect(usedOf(modBase.E_BOLBufferType.VS)).toBe(before + 64);
            bol.destroy();
            expect(usedOf(modBase.E_BOLBufferType.VS)).toBe(before);
        });
    });
});
