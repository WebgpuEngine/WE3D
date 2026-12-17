import { beforeAll, describe, expect, it } from 'vitest';
import { E_BOLBufferType } from '../bufferBlock/base';
import type { I_pointerStruct } from '../bufferBlock/pointer';
import { installWebGPUGlobals } from '../resources/gpu/__tests__/helpers';
import type { DrawCommandGenerator as T_DrawCommandGenerator } from './DrawCommandGenerator';
import type { T_indexAttribute, T_vsAttribute } from './drawCommandGeneratorTypes';

type T_DCGClass = typeof import('./DrawCommandGenerator').DrawCommandGenerator;
type T_Guards = typeof import('./drawCommandGeneratorTypes');

let DrawCommandGenerator: T_DCGClass;
let isVSGPUBufferBundle: T_Guards['isVSGPUBufferBundle'];
let isIndexGPUBufferBundle: T_Guards['isIndexGPUBufferBundle'];

beforeAll(async () => {
    installWebGPUGlobals();
    ({ DrawCommandGenerator } = await import('./DrawCommandGenerator'));
    ({ isVSGPUBufferBundle, isIndexGPUBufferBundle } = await import('./drawCommandGeneratorTypes'));
});

function makeFakePointer(): I_pointerStruct {
    const gpuBuffer = {} as unknown as GPUBuffer;
    return {
        pointerID: 9301,
        type: E_BOLBufferType.static,
        name: 's7-3-fake',
        viewType: 'f32',
        writeTime: 0,
        cpuBufferView: new Float32Array(4),
        gpuBufferView: { buffer: gpuBuffer, offset: 0, size: 16 },
        BolID: 1,
        offset: 0,
        byteLength: 16,
        cpuBuffer: new ArrayBuffer(16),
        gpuBuffer,
        rebuildTime: 0,
    };
}

function makeGenerator() {
    const createPointerCalls: unknown[] = [];
    const createPointer = (params: unknown, owner?: unknown) => {
        createPointerCalls.push({ params, owner });
        return makeFakePointer();
    };
    const device = {
        createBuffer: () => ({}) as unknown as GPUBuffer,
        queue: { writeBuffer: () => {} },
    } as unknown as GPUDevice;
    const scene = {
        device,
        MSAA: false,
        clock: {},
        pointers: { createPointer },
        depthMode: {},
        finalTarget: { NDC: false },
    } as unknown as ConstructorParameters<T_DCGClass>[0];
    return {
        generator: new DrawCommandGenerator({
            scene,
        } as unknown as ConstructorParameters<T_DCGClass>[0]),
        createPointerCalls,
    };
}

function vertexValues(
    vertices: Record<string, unknown>,
    extra: Record<string, unknown> = {},
): Parameters<T_DrawCommandGenerator['initVertexPart']>[0] {
    const { data, ...rest } = extra;
    return {
        label: 'mesh',
        data: {
            vertices,
            ...((data as Record<string, unknown> | undefined) ?? {}),
        },
        ...rest,
    } as unknown as Parameters<T_DrawCommandGenerator['initVertexPart']>[0];
}

describe('S7-3 · bundle 守卫与 DCG pointer 直通', () => {
    it('顶点与索引守卫接受 pointer bundle', () => {
        const pointer = makeFakePointer();
        expect(
            isVSGPUBufferBundle({
                format: 'float32x3',
                arrayStride: 12,
                count: 3,
                wgslFormat: 'vec3f',
                min: [0, 0, 0],
                max: [1, 1, 1],
                buffer: pointer,
            } as unknown as T_vsAttribute),
        ).toBe(true);
        expect(
            isIndexGPUBufferBundle({
                format: 'uint32',
                count: 3,
                buffer: pointer,
            } as unknown as T_indexAttribute),
        ).toBe(true);
    });

    it('顶点 pointer bundle 直接进入 DC_vertexBuffers，不包装、不误分配', () => {
        const pointer = makeFakePointer();
        const { generator, createPointerCalls } = makeGenerator();
        const result = generator.initVertexPart(
            vertexValues({
                position: {
                    format: 'float32x3',
                    arrayStride: 12,
                    count: 3,
                    byteSize: 36,
                    offset: 0,
                    min: [0, 0, 0],
                    max: [1, 1, 1],
                    buffer: pointer,
                },
            }),
        );
        expect(result.DC_vertexBuffers[0]).toBe(pointer);
        expect(createPointerCalls).toHaveLength(0);
    });

    it('索引 pointer bundle 直接进入 DC_indexBuffer，不误分配', () => {
        const pointer = makeFakePointer();
        const { generator, createPointerCalls } = makeGenerator();
        const result = generator.initVertexPart(
            vertexValues(
                {},
                {
                    data: {
                        indices: {
                            format: 'uint32',
                            count: 3,
                            byteSize: 12,
                            buffer: pointer,
                        },
                    },
                },
            ),
        );
        expect(result.DC_indexBuffer).toBe(pointer);
        expect(createPointerCalls).toHaveLength(0);
    });
});
