import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Clock } from '../scene/clock';
import type { Scene } from '../scene/scene';
import type { T_pointerDataType } from './pointer';
import { gpuBufferStats } from '../profile/gpuBufferStats';
import { installWebGPUGlobals } from '../resources/gpu/__tests__/helpers';

type T_PointerModule = typeof import('./pointer');
type T_BPCModule = typeof import('./BPC');
type T_MBMModule = typeof import('./MBM');
type T_BaseModule = typeof import('./base');
type T_ClockModule = typeof import('../scene/clock');

let modPointer: T_PointerModule;
let modBPC: T_BPCModule;
let modMBM: T_MBMModule;
let modBase: T_BaseModule;
let modClock: T_ClockModule;

function makeDeviceStub() {
    const writes: unknown[][] = [];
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
            writeBuffer: (...args: unknown[]) => {
                writes.push(args);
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

type T_DeviceStub = ReturnType<typeof makeDeviceStub>;

function makeScene(stub: T_DeviceStub): {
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

beforeAll(async () => {
    installWebGPUGlobals();
    modPointer = await import('./pointer');
    modBPC = await import('./BPC');
    modMBM = await import('./MBM');
    modBase = await import('./base');
    modClock = await import('../scene/clock');
});

describe('Pointers 全场景', () => {
    let stub: T_DeviceStub;
    let scene: Scene;
    let clock: Clock;
    let bpc: InstanceType<T_BPCModule['BlockPointerCoordinator']>;
    let pointers: InstanceType<T_PointerModule['Pointers']>;

    beforeEach(() => {
        stub = makeDeviceStub();
        ({ scene, clock } = makeScene(stub));
        bpc = new modBPC.BlockPointerCoordinator(scene);
        pointers = bpc.pointers;
    });

    describe('isI_pointerStruct', () => {
        it('含 pointerID 对象的判定；对 null/普通对象返回 false', () => {
            expect(modPointer.isI_pointerStruct({ pointerID: 1 })).toBe(true);
            expect(modPointer.isI_pointerStruct({})).toBe(false);
            expect(modPointer.isI_pointerStruct(null)).toBe(false);
        });
    });

    describe('createPointer', () => {
        it('指针 ID 从 0 自增，结构字段完整，owner 可挂载', () => {
            const owner = { tag: 'model-a' };
            const p = pointers.createPointer(
                { name: 'p0', byteSize: 64, type: modBase.E_BOLBufferType.VS, viewType: 'f32' },
                owner,
            );
            expect(p.pointerID).toBe(0);
            expect(p.name).toBe('p0');
            expect(p.type).toBe(modBase.E_BOLBufferType.VS);
            expect(p.viewType).toBe('f32');
            expect(p.byteLength).toBe(64);
            expect(p.offset).toBe(0);
            expect(p.writeTime).toBe(0);
            expect(p.owner).toBe(owner);
            expect(p.cpuBufferView).toBeInstanceOf(Float32Array);
            expect((p.cpuBufferView as Float32Array).length).toBe(16); // 64/4
            expect(p.gpuBufferView.size).toBe(64);
        });

        it('各 viewType 生成对应 TypedArray 视图', () => {
            const cases: Array<[T_pointerDataType, unknown]> = [
                ['i8', Int8Array],
                ['u8', Uint8Array],
                ['i16', Int16Array],
                ['u16', Uint16Array],
                ['i32', Int32Array],
                ['u32', Uint32Array],
                ['f32', Float32Array],
            ];
            for (const [viewType, Ctor] of cases) {
                const p = pointers.createPointer({
                    name: viewType,
                    byteSize: 64,
                    type: modBase.E_BOLBufferType.VS,
                    viewType,
                });
                expect(p.cpuBufferView).toBeInstanceOf(Ctor as never);
            }
        });

        it('byteSize 非 4 倍数被 checkSizeOfTypedArray 补齐并告警', () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            const p = pointers.createPointer({
                name: 'align',
                byteSize: 7,
                type: modBase.E_BOLBufferType.VS,
                viewType: 'u8',
            });
            expect(p.byteLength).toBe(8);
            expect(warn).toHaveBeenCalled();
            warn.mockRestore();
        });

        it('createPointer 带 data 时写入 CPU 视图并设置 writeTime', () => {
            clock.now = 42;
            const p = pointers.createPointer({
                name: 'with-data',
                byteSize: 16,
                type: modBase.E_BOLBufferType.VS,
                viewType: 'f32',
                data: { sourceData: { data: [1, 2, 3, 4] } },
            });
            expect(Array.from(p.cpuBufferView as Float32Array)).toEqual([1, 2, 3, 4]);
            expect(p.writeTime).toBe(42);
        });
    });

    describe('updatePointerData', () => {
        function mk() {
            return pointers.createPointer({
                name: 'upd',
                byteSize: 16,
                type: modBase.E_BOLBufferType.VS,
                viewType: 'f32',
            });
        }

        it('number[] 写入并按 viewType 换算元素数', () => {
            const p = mk();
            pointers.updatePointerData(p, { sourceData: { data: [10, 20, 30, 40] } });
            expect(Array.from(p.cpuBufferView as Float32Array)).toEqual([10, 20, 30, 40]);
        });

        it('number[] 超长时截断到指针容量', () => {
            const p = mk();
            pointers.updatePointerData(p, { sourceData: { data: [1, 2, 3, 4, 5, 6] } });
            expect(Array.from(p.cpuBufferView as Float32Array)).toEqual([1, 2, 3, 4]);
        });

        it('TypedArray 类型一致时写入', () => {
            const p = mk();
            pointers.updatePointerData(p, { sourceData: { data: new Float32Array([5, 6, 7, 8]) } });
            expect(Array.from(p.cpuBufferView as Float32Array)).toEqual([5, 6, 7, 8]);
        });

        it('TypedArray 类型不一致时告警且不写入', () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            const p = mk();
            pointers.updatePointerData(p, { sourceData: { data: new Uint32Array([9, 9, 9, 9]) } });
            expect(warn).toHaveBeenCalled();
            expect(Array.from(p.cpuBufferView as Float32Array)).toEqual([0, 0, 0, 0]);
            warn.mockRestore();
        });

        it('ArrayBuffer 按字节写入', () => {
            const p = mk();
            const buf = new ArrayBuffer(4);
            new Uint8Array(buf).set([1, 2, 3, 4]);
            pointers.updatePointerData(p, { sourceData: { data: buf } });
            expect(new Uint8Array(p.cpuBufferView.buffer, p.cpuBufferView.byteOffset, 4)).toEqual(
                new Uint8Array([1, 2, 3, 4]),
            );
        });

        it('sourceData.data 缺失时告警并返回', () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            const p = mk();
            pointers.updatePointerData(p, { sourceData: { data: undefined as never } });
            expect(warn).toHaveBeenCalled();
            warn.mockRestore();
        });

        it('offsetByteOfWriteToPointer 按字节偏移换算为元素偏移', () => {
            const p = mk();
            pointers.updatePointerData(p, {
                sourceData: { data: [7, 8] },
                offsetByteOfWriteToPointer: 8, // f32 → 元素偏移 2
            });
            expect(Array.from(p.cpuBufferView as Float32Array)).toEqual([0, 0, 7, 8]);
        });
    });

    describe('updatePointerWriteTime / updatePointerOffset', () => {
        it('updatePointerWriteTime 设置 writeTime（含 struct 入参）', () => {
            clock.now = 99;
            const p = pointers.createPointer({
                name: 'wt',
                byteSize: 16,
                type: modBase.E_BOLBufferType.VS,
                viewType: 'u8',
            });
            pointers.updatePointerWriteTime(p.pointerID);
            expect(p.writeTime).toBe(99);
        });

        it('updatePointerOffset 同步 offset 与 gpuBufferView.offset', () => {
            const p = pointers.createPointer({
                name: 'off',
                byteSize: 16,
                type: modBase.E_BOLBufferType.VS,
                viewType: 'u8',
            });
            pointers.updatePointerOffset(p.pointerID, 32, p.BolID, 5);
            expect(p.offset).toBe(32);
            expect(p.gpuBufferView.offset).toBe(32);
            expect(p.rebuildTime).toBe(5);
        });
    });

    describe('getter / releasePointer', () => {
        it('getGPUBufferBinding / getCPUBufferView / getCPUBuffer 返回同一 pointer 的数据', () => {
            const p = pointers.createPointer({
                name: 'get',
                byteSize: 16,
                type: modBase.E_BOLBufferType.VS,
                viewType: 'u8',
            });
            expect(pointers.getGPUBufferBindingByPointerID(p.pointerID)).toBe(p.gpuBufferView);
            expect(pointers.getCPUBufferViewByPointerID(p.pointerID)).toBe(p.cpuBufferView);
            expect(pointers.getCPUBufferByPointerID(p.pointerID)).toMatchObject({
                buffer: p.cpuBuffer,
                offset: p.offset,
                byteLength: p.byteLength,
            });
        });

        it('查询不存在的 ID 时 console.error 并返回 undefined', () => {
            const err = vi.spyOn(console, 'error').mockImplementation(() => {});
            expect(pointers.getGPUBufferBindingByPointerID(999)).toBeUndefined();
            expect(pointers.getCPUBufferViewByPointerID(999)).toBeUndefined();
            expect(pointers.getCPUBufferByPointerID(999)).toBeUndefined();
            expect(err).toHaveBeenCalled();
            err.mockRestore();
        });

        it('releasePointer 移除登记与 ID 集合，重复释放返回 false', () => {
            const p = pointers.createPointer({
                name: 'rel',
                byteSize: 16,
                type: modBase.E_BOLBufferType.VS,
                viewType: 'u8',
            });
            expect(pointers.releasePointer(p.pointerID)).toBe(true);
            expect(pointers.getPointer(p.pointerID)).toBeUndefined();
            expect(pointers.pointerID.has(p.pointerID)).toBe(false);
            const err = vi.spyOn(console, 'error').mockImplementation(() => {});
            expect(pointers.releasePointer(p.pointerID)).toBe(false);
            err.mockRestore();
        });
    });

    describe('resizePointer', () => {
        it('resizing 存在指针：byteLength/view 更新、ID 保留', () => {
            // 先建一个占位指针，使被测指针 id≠0（规避 id=0 的已知缺陷）
            pointers.createPointer({
                name: 'placeholder',
                byteSize: 16,
                type: modBase.E_BOLBufferType.VS,
                viewType: 'u8',
            });
            const p = pointers.createPointer(
                { name: 'rz', byteSize: 16, type: modBase.E_BOLBufferType.VS, viewType: 'f32' },
                { tag: 'x' },
            );
            const resized = pointers.resizePointer(p.pointerID, 64);
            expect(resized).not.toBe(false);
            if (resized) {
                expect(resized.pointerID).toBe(p.pointerID);
                expect(resized.byteLength).toBe(64);
                expect((resized.cpuBufferView as Float32Array).length).toBe(16);
            }
        });

        // D7 引用计数依赖 owner；resize 作为同一指针重建保留 owner（缺陷 B3 已修复）
        it('resizePointer 保留原 pointer 的 owner', () => {
            pointers.createPointer({
                name: 'placeholder',
                byteSize: 16,
                type: modBase.E_BOLBufferType.VS,
                viewType: 'u8',
            });
            const owner = { tag: 'keep-me' };
            const p = pointers.createPointer(
                { name: 'rz', byteSize: 16, type: modBase.E_BOLBufferType.VS, viewType: 'f32' },
                owner,
            );
            const resized = pointers.resizePointer(p.pointerID, 64);
            expect(resized).not.toBe(false);
            if (resized) expect(resized.owner).toBe(owner);
        });

        // resize 保留原 pointerID（缺陷 B2 已修复：`params.pointerID !== undefined` 判定）
        it('id=0 的指针 resize 后保留 ID=0', () => {
            const p = pointers.createPointer({
                name: 'zero',
                byteSize: 16,
                type: modBase.E_BOLBufferType.VS,
                viewType: 'u8',
            });
            expect(p.pointerID).toBe(0);
            const resized = pointers.resizePointer(0, 32);
            expect(resized).not.toBe(false);
            if (resized) expect(resized.pointerID).toBe(0);
        });

        it('不存在的指针 resize 返回 false', () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            expect(pointers.resizePointer(999, 32)).toBe(false);
            expect(warn).toHaveBeenCalled();
            warn.mockRestore();
        });
    });
});

describe('BPC / MBM 协同全场景', () => {
    let stub: T_DeviceStub;
    let scene: Scene;
    let clock: Clock;
    let mbm: InstanceType<T_MBMModule['MemoryBlockManager']>;
    let bpc: InstanceType<T_BPCModule['BlockPointerCoordinator']>;

    beforeEach(() => {
        stub = makeDeviceStub();
        ({ scene, clock, mbm } = makeScene(stub));
        bpc = new modBPC.BlockPointerCoordinator(scene);
    });

    it('构造期为 4 类默认 BOL 各建一个 GPUBuffer（共 4 次 createBuffer）', () => {
        expect(stub.created).toBe(4);
        expect(bpc.BOLs.all.size).toBe(4);
    });

    it('getBOLsByType 对 static 抛错，createPointer(static) 不可用（C2 偏差）', () => {
        expect(() => bpc.getBOLsByType(modBase.E_BOLBufferType.static, 64)).toThrow(
            'staticVertex BOL 不能申请分配',
        );
    });

    it('createStaticPointerFromBOL 复用分配 ID 并注册 static pointer', () => {
        const owner = { name: 'gltf' };
        const bol = bpc.createBOL({
            name: 's2',
            size: 256,
            type: modBase.E_BOLBufferType.static,
            id: -1,
            owner,
        });
        const pointerID = bpc.pointers.createPointerID();
        const info = bol.allocatePointer(pointerID, 64);
        const pointer = bpc.pointers.createStaticPointerFromBOL(info, {
            name: 'POSITION',
            viewType: 'f32',
            owner,
        });
        expect(pointer.pointerID).toBe(pointerID);
        expect(pointer.owner).toBe(owner);
        expect(pointer.type).toBe(modBase.E_BOLBufferType.static);
        expect(pointer.gpuBufferView).toEqual({
            buffer: info.gpuBuffer,
            offset: info.offset,
            size: info.byteLength,
        });
        expect(bpc.pointers.getPointer(pointerID)).toBe(pointer);
        expect(bol.hasPointerInBOL(pointerID)).toBe(true);
    });

    it('createStaticBolWithData 建 static 块且不入 MBM', () => {
        const countBefore = mbm.count();
        const id = bpc.createStaticBolWithData({
            name: 's',
            size: 256,
            type: modBase.E_BOLBufferType.static,
            id: -1,
        });
        const countAfter = mbm.count();
        expect(countAfter).toBe(countBefore);
        expect(bpc.BOLs.static.has(id)).toBe(true);
    });

    it('getBOLsByType 返回的 BOL 容量不小于请求字节数（4 字节对齐）', () => {
        // 按 API 语义：返回的块必须能容纳请求大小；实际配置尺寸(256)远大于请求。
        const bol = bpc.getBOLsByType(modBase.E_BOLBufferType.VS, 64);
        expect(bol.size.total).toBeGreaterThanOrEqual(64);
        expect(bol.size.total % 4).toBe(0);
    });

    it('deleteBolByID：有 pointer 时拒绝；无 pointer 时销毁并清理', () => {
        const bol = bpc.getBOLsByType(modBase.E_BOLBufferType.VS, 64);
        bpc.pointers.createPointer({
            name: 'guard',
            byteSize: 16,
            type: modBase.E_BOLBufferType.VS,
            viewType: 'u8',
        });
        // pointer 落在该 bol 上 → 拒绝
        expect(bpc.deleteBolByID(bol.ID)).toBe(false);
        // 释放 pointer 后成功
        const p = [...bpc.pointers.pointers.values()][0];
        bpc.pointers.releasePointer(p.pointerID);
        const destroyedBefore = stub.destroyed;
        expect(bpc.deleteBolByID(bol.ID)).toBe(true);
        expect(stub.destroyed).toBe(destroyedBefore + 1);
        expect(bpc.BOLs.all.has(bol.ID)).toBe(false);
    });

    it('deleteBolByID 非 number 入参返回 false', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        expect(bpc.deleteBolByID('x' as never)).toBe(false);
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });

    // 删除 BOL 应从所有类型索引（含 dynamicVS）清理（缺陷 B4 已修复）
    it('deleteBolByID 清理 dynamicVS 索引，不残留已删除块', () => {
        const bol = bpc.getBOLsByType(modBase.E_BOLBufferType.dynamicVS, 64);
        expect(bpc.BOLs.dynamicVS.has(bol.ID)).toBe(true);
        expect(bpc.deleteBolByID(bol.ID)).toBe(true);
        expect(bpc.BOLs.all.has(bol.ID)).toBe(false);
        expect(bpc.BOLs.dynamicVS.has(bol.ID)).toBe(false);
    });

    it('MBM.update 驱动所有 BOL.update（flagWriteAll 时产生 writeBuffer）', () => {
        const bol = bpc.getBOLsByType(modBase.E_BOLBufferType.VS, 64);
        bol.flagWriteAll = true;
        const before = stub.writes.length;
        mbm.update(clock);
        expect(stub.writes.length).toBeGreaterThan(before);
    });

    /** 构造「p1 写 / p2 不写达阈值 / p3 写」的两段聚合场景，返回实际块与 writeBuffer 调用 */
    function captureTwoSegmentUpdate() {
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
        clock.now = 5;
        p1.cpuBufferView.fill(0xaa);
        p3.cpuBufferView.fill(0xbb);
        bpc.pointers.updatePointerWriteTime(p1.pointerID);
        bpc.pointers.updatePointerWriteTime(p3.pointerID);
        const uploadBefore = gpuBufferStats.snapshot().gpu.uploadBytes;
        const before = stub.writes.length;
        bol.update(clock);
        return { writes: stub.writes.slice(before), uploadBefore };
    }

    it('update 按聚合区间分片 writeBuffer：区间起点/数据内容正确', () => {
        const { writes } = captureTwoSegmentUpdate();
        expect(writes.length).toBe(2);
        // writeBuffer(gpu, bufferOffset, data, dataOffset, size)：前 4 个参数语义正确
        expect(writes[0][1]).toBe(0); // 第一段 bufferOffset
        expect(writes[0][3]).toBe(0); // 第一段 dataOffset
        expect(writes[1][1]).toBe(128); // 第二段 bufferOffset
        expect(writes[1][3]).toBe(128); // 第二段 dataOffset
        // 数据内容：第一段 0xAA，第二段 0xBB
        const data = writes[0][2] as ArrayBuffer;
        expect(new Uint8Array(data, 0, 64).every((b) => b === 0xaa)).toBe(true);
        expect(new Uint8Array(data, 128, 64).every((b) => b === 0xbb)).toBe(true);
    });

    // writeBuffer 的 size 为「区间长度」(end-start)，非区间终点（缺陷 B5 已修复）
    it('分片 writeBuffer 的 size 为区间长度(64/64)', () => {
        const { writes } = captureTwoSegmentUpdate();
        expect(writes[0][4]).toBe(64); // [0,64] 长度 64
        expect(writes[1][4]).toBe(64); // [128,192] 长度 64
    });

    // uploadBytes 按实际写入字节(64+64=128)统计（缺陷 B6 已修复）
    it('addGpuUpload 按区间长度累计(128)', () => {
        const { uploadBefore } = captureTwoSegmentUpdate();
        expect(gpuBufferStats.snapshot().gpu.uploadBytes - uploadBefore).toBe(128);
    });

    it('update 后 writeTime 清零，重复 update 不再写 GPU（幂等）', () => {
        const p1 = bpc.pointers.createPointer({
            name: 'a',
            byteSize: 64,
            type: modBase.E_BOLBufferType.VS,
            viewType: 'u8',
        });
        const bol = bpc.BOLs.all.get(p1.BolID)!;
        clock.now = 5;
        bpc.pointers.updatePointerWriteTime(p1.pointerID);
        const before = stub.writes.length;
        bol.update(clock);
        expect(stub.writes.length - before).toBe(1); // 首帧写一次
        expect(p1.writeTime).toBe(0); // generateUpdateOffsetAndLenght 清零
        bol.update(clock);
        expect(stub.writes.length - before).toBe(1); // 次帧不再写
    });
});
