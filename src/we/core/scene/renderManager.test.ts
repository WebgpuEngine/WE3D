import { describe, it, expect, beforeAll, vi } from 'vitest';
import type { Scene } from './scene';
import type { I_renderPassOptions } from './renderManager';

// WebGPU 全局在 node 环境缺失；RenderManager 的导入链在模块顶层引用了 GPUTextureUsage 等。
// 与 scene.test.ts / DrawCommandGenerator.test.ts 保持一致，在动态 import 前补齐数值常量。
beforeAll(() => {
    const flags: Record<string, number> = {};
    for (const k of [
        'COPY_SRC',
        'COPY_DST',
        'TEXTURE_BINDING',
        'STORAGE_BINDING',
        'RENDER_ATTACHMENT',
        'TRANSIENT_ATTACHMENT',
        'VERTEX',
        'INDEX',
        'UNIFORM',
        'INDIRECT',
        'QUERY_RESOLVE',
        'MAP_READ',
        'MAP_WRITE',
    ]) {
        flags[k] = 1;
    }
    Object.assign(globalThis, {
        GPUTextureUsage: { ...flags },
        GPUBufferUsage: { ...flags },
        GPUMapMode: { READ: 1, WRITE: 2 },
    });
});

/**
 * 第 3 期巨型文件拆分的行为特征基线（C0）：
 * C3 会把 E_renderPassName 枚举与 5 个接口抽到同目录新模块并 re-export，
 * 此处固化枚举值/声明顺序、RC 队列集合、listCommandType 引用与 push 分类规则。
 */
describe('RenderManager — 渲染阶段特征基线（C0）', () => {
    const EXPECTED_ENUM_VALUES = [
        'compute',
        'texture',
        'material',
        'renderTarget',
        'shadowmapOpaque',
        'shadowmapTransparent',
        'depthPrepass',
        'MSAA',
        'forward',
        'clusteredForward',
        'beforeDeferRender',
        'changePbrParamsBeforeDeferRender',
        'defer',
        'quadAddDrawAfterDeferRender',
        'afterDeferRender',
        'transparent',
        'sprite',
        'toneMapping',
        'postprocess',
        'stage2', // E_renderPassName.stage1 的值是 'stage2'（历史取值，勿改）
        'stage3', // E_renderPassName.stage2 的值是 'stage3'（历史取值，勿改）
        'ui',
        'ndc',
    ];

    const EXPECTED_RC_KEYS = [
        'compute',
        'texture',
        'material',
        'renderTarget',
        'shadowmapOpaque',
        'shadowmapTransparent',
        'MSAA',
        'forward',
        'clusteredForward',
        'defer',
        'afterDeferRender',
        'transparent',
        'sprite',
        'toneMapping',
        'postprocess',
        'stage2',
        'stage3',
        'ui',
        'ndc',
    ];

    it('E_renderPassName 的枚举值与声明顺序固定（23 项）', async () => {
        const { E_renderPassName } = await import('./renderManager');
        expect(Object.values(E_renderPassName)).toEqual(EXPECTED_ENUM_VALUES);
        expect(E_renderPassName.stage1).toBe('stage2');
        expect(E_renderPassName.stage2).toBe('stage3');
    });

    it('RC 队列键集合与顺序固定；listCommandType 是前四个通道的同一引用', async () => {
        const { RenderManager, E_renderPassName } = await import('./renderManager');
        const manager = new RenderManager({ device: {} } as unknown as Scene);

        expect(Object.keys(manager.RC)).toEqual(EXPECTED_RC_KEYS);
        expect(manager.listCommandType).toHaveLength(4);
        expect(manager.listCommandType[0]).toBe(manager.RC[E_renderPassName.compute]);
        expect(manager.listCommandType[1]).toBe(manager.RC[E_renderPassName.texture]);
        expect(manager.listCommandType[2]).toBe(manager.RC[E_renderPassName.material]);
        expect(manager.listCommandType[3]).toBe(manager.RC[E_renderPassName.renderTarget]);
    });

    it('push 分类：前四通道/后处理/UI/NDC 进入各自数组，顺序与入参一致', async () => {
        const { RenderManager, E_renderPassName } = await import('./renderManager');
        const manager = new RenderManager({ device: {} } as unknown as Scene);
        const command = { label: 'cmd' } as unknown as I_renderPassOptions['command'];

        const kinds = [
            E_renderPassName.compute,
            E_renderPassName.texture,
            E_renderPassName.material,
            E_renderPassName.renderTarget,
            E_renderPassName.afterDeferRender,
            E_renderPassName.postprocess,
            E_renderPassName.stage1,
            E_renderPassName.stage2,
            E_renderPassName.ui,
            E_renderPassName.ndc,
        ];
        for (const kind of kinds) {
            manager.push({ command, kind } as I_renderPassOptions);
        }

        const queues = manager.RC as unknown as Record<string, unknown[]>;
        for (const kind of kinds) {
            expect(queues[kind]).toEqual([command]);
        }
        // 前四通道与 listCommandType 的引用未被 push 替换
        expect(manager.listCommandType[0]).toBe(manager.RC[E_renderPassName.compute]);
    });

    it('push 分类：sorting 关闭时 forward 走 pipeline→DC 双层 Map，transparent 走距离数组', async () => {
        const { RenderManager, E_renderPassName } = await import('./renderManager');
        // 收口后 sorting 默认开启；此处显式关闭以固化原 Map 合批路径（S8-3 §2.6）。
        const manager = new RenderManager({
            device: {},
            inputValue: { renderOrderOptimization: { sorting: false } },
        } as unknown as Scene);
        const command = { label: 'cmd' } as unknown as I_renderPassOptions['command'];
        const pipeline = { label: 'pipeline' } as unknown as GPURenderPipeline;
        const drawData: I_renderPassOptions['drawData'] = [];

        manager.push({
            command,
            kind: E_renderPassName.forward,
            uuid: 'cam-1',
            pipeline,
            drawData,
        } as I_renderPassOptions);
        const forwardMap = manager.RC[E_renderPassName.forward]['cam-1'] as unknown as Map<
            unknown,
            Map<unknown, unknown>
        >;
        expect(forwardMap.get(pipeline)!.get(command)).toBe(drawData);

        manager.push({
            command,
            kind: E_renderPassName.clusteredForward,
            uuid: 'cam-2',
            pipeline,
            drawData,
        });
        expect(
            Array.from(manager.RC[E_renderPassName.clusteredForward]['cam-2'].get(pipeline)!),
        ).toEqual([[command, drawData]]);

        manager.push({
            command,
            kind: E_renderPassName.transparent,
            uuid: 'cam-1',
            pipeline,
            drawData,
            distance: 12.5,
        } as I_renderPassOptions);
        const transparentQueue = manager.RC[E_renderPassName.transparent]['cam-1'] as unknown as {
            distance: number;
        }[];
        expect(transparentQueue).toHaveLength(1);
        expect(transparentQueue[0].distance).toBe(12.5);
    });

    it('push 缺参校验：forward/transparent/shadowmap 缺 uuid 或 pipeline 抛错', async () => {
        const { RenderManager, E_renderPassName } = await import('./renderManager');
        const manager = new RenderManager({ device: {} } as unknown as Scene);
        const command = { label: 'cmd' } as unknown as I_renderPassOptions['command'];

        expect(() =>
            manager.push({ command, kind: E_renderPassName.forward } as I_renderPassOptions),
        ).toThrow(/必须有camera ID/);
        expect(() =>
            manager.push({
                command,
                kind: E_renderPassName.shadowmapOpaque,
            } as I_renderPassOptions),
        ).toThrow(/必须有light mergeID/);
        expect(() =>
            manager.push({
                command,
                kind: E_renderPassName.forward,
                uuid: 'cam-1',
            } as I_renderPassOptions),
        ).toThrow(/必须有pipeline和drawData/);
        expect(() =>
            manager.push({
                command,
                kind: 'not-a-pass',
            } as unknown as I_renderPassOptions),
        ).toThrow(/不支持推送绘制命令/);
    });

    it.each(['forwardRender', 'MSAARender', 'deferRender', 'clusteredForward'] as const)(
        '%s dispatches the matching opaque camera queue before tone mapping',
        async (renderMode) => {
            const { RenderManager, E_renderPassName } = await import('./renderManager');
            const order: string[] = [];
            const end = vi.fn();
            const descriptor: GPURenderPassDescriptor = {
                label: 'clusteredForward opaque',
                colorAttachments: [],
            };
            const beginRenderPass = vi.fn(() => {
                order.push('opaque pass');
                return { end };
            });
            const manager = new RenderManager({
                renderMode,
                finalTarget: { NDC: false },
                device: {
                    createCommandEncoder: () => ({ beginRenderPass, finish: () => ({}) }),
                    queue: { submit: vi.fn() },
                },
                getRenderPassDescriptor: () => descriptor,
                lightsManager: { getShdowMapsStructArray: () => [] },
                cameraManager: {
                    canDrawClusteredForward: () => true,
                    toneMappingDCG: { encodeClusteredForwardPresentation: vi.fn() },
                },
            } as unknown as Scene);
            manager.initRenderCommandForCamera('cam');
            const renderOpaque = vi.spyOn(manager, 'renderForwaredDC');
            vi.spyOn(manager, 'renderComplexQuad').mockImplementation((_, pass) => {
                order.push(pass);
            });
            manager.render();
            const clustered = renderMode === 'clusteredForward';
            const expected = clustered
                ? E_renderPassName.clusteredForward
                : E_renderPassName.forward;
            expect(renderOpaque.mock.calls[1]).toEqual([
                manager.RC[expected],
                expected,
                manager.sortedOpaque[expected],
            ]);
            expect(beginRenderPass).toHaveBeenCalledTimes(clustered ? 1 : 0);
            if (clustered) {
                expect(beginRenderPass).toHaveBeenCalledWith(descriptor);
                expect(end).toHaveBeenCalledOnce();
                expect(order.indexOf('opaque pass')).toBeLessThan(
                    order.indexOf(E_renderPassName.toneMapping),
                );
            }
        },
    );
});

describe('RenderManager — S8-3 不透明距离排序（收口后默认开启）', () => {
    const V_sceneWithSorting = (sorting: boolean): Scene =>
        ({
            device: {},
            inputValue: { renderOrderOptimization: { sorting } },
        }) as unknown as Scene;

    const V_command = () => ({ label: 'cmd' }) as unknown as I_renderPassOptions['command'];
    const V_pipeline = (label: string) => ({ label }) as unknown as GPURenderPipeline;

    it('显式 sorting:false 时 forward push 走原 RC pipeline Map，sortedOpaque 为空', async () => {
        const { RenderManager, E_renderPassName } = await import('./renderManager');
        const manager = new RenderManager(V_sceneWithSorting(false));
        manager.push({
            command: V_command(),
            kind: E_renderPassName.forward,
            uuid: 'cam-1',
            pipeline: V_pipeline('p'),
            drawData: [],
            distance: 5,
            sortable: true,
        });
        expect(manager.RC[E_renderPassName.forward]['cam-1'].size).toBe(1);
        expect(manager.sortedOpaque[E_renderPassName.forward]['cam-1']?.size ?? 0).toBe(0);
    });

    it('显式 sorting:true 时按 pipeline 聚合入队，MASK 的 distance 为 +∞', async () => {
        const { RenderManager, E_renderPassName } = await import('./renderManager');
        const manager = new RenderManager(V_sceneWithSorting(true));
        const pipeline = V_pipeline('p');
        manager.push({
            command: V_command(),
            kind: E_renderPassName.clusteredForward,
            uuid: 'cam-1',
            pipeline,
            drawData: [],
            distance: 3,
            sortable: true,
        });
        manager.push({
            command: V_command(),
            kind: E_renderPassName.clusteredForward,
            uuid: 'cam-1',
            pipeline,
            drawData: [],
            distance: 1,
            sortable: false,
        });
        const queue = manager.sortedOpaque[E_renderPassName.clusteredForward]['cam-1'];
        expect(queue.size).toBe(1); // 同 pipeline 仍聚合为一组
        expect([...queue.values()][0]).toHaveLength(2);
        expect([...queue.values()][0][0].distance).toBe(3);
        expect([...queue.values()][0][1].distance).toBe(Number.POSITIVE_INFINITY);
        expect([...queue.values()][0][1].sortable).toBe(false);
    });

    it('shadowmapOpaque 与 sprite 不进入 sortedOpaque，无论 sorting 开关', async () => {
        const { RenderManager, E_renderPassName } = await import('./renderManager');
        const manager = new RenderManager(V_sceneWithSorting(true));
        for (const kind of [E_renderPassName.shadowmapOpaque, E_renderPassName.sprite]) {
            manager.push({
                command: V_command(),
                kind,
                uuid: 'cam-1',
                pipeline: V_pipeline(kind),
                drawData: [],
                distance: 1,
                sortable: true,
            });
        }
        expect(manager.sortedOpaque[E_renderPassName.forward]['cam-1']?.size ?? 0).toBe(0);
        expect(manager.sortedOpaque[E_renderPassName.clusteredForward]['cam-1']?.size ?? 0).toBe(0);
        expect(manager.sortedOpaque[E_renderPassName.MSAA]['cam-1']?.size ?? 0).toBe(0);
    });

    it('clean 清空 sortedOpaque，init/remove 管理队列生命周期', async () => {
        const { RenderManager, E_renderPassName } = await import('./renderManager');
        const manager = new RenderManager(V_sceneWithSorting(true));
        manager.initRenderCommandForCamera('cam-1');
        expect(manager.sortedOpaque[E_renderPassName.forward]['cam-1']).toBeInstanceOf(Map);
        manager.removeCameraCommands('cam-1');
        expect(manager.sortedOpaque[E_renderPassName.forward]['cam-1']).toBeUndefined();
    });
});
