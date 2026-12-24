/**
 * S7-1 · glTF 静态 accessor 打包内部工具（非公共 API）。
 *
 * 只做数据收集与字节打包，不创建 GPUBuffer / BOL；S7-0 spike 与 S7-1/S7-2 共用同一顺序，
 * 保证 S7-1 预灌块的 offset 与 S7-2 的 pointer offset 严格一致。
 */
import type { GltfDataAtTransform } from '../model/gltf/gltfTransformLoaders';
import { E_accessorUseFor } from '../model/gltf/base';
import * as BaseFunction from '../model/gltf/function';

export interface I_GltfStaticEntry {
    offset: number;
    byteLength: number;
}

export interface I_GltfStaticJob {
    key: string;
    accessorID: number;
    useFor: E_accessorUseFor;
    semantic: string;
    source: Uint8Array;
    logicalBytes: number;
    alignedBytes: number;
}

export interface I_GltfStaticPack {
    jobs: I_GltfStaticJob[];
    packed: Uint8Array;
    entries: Map<string, I_GltfStaticEntry>;
}

export function align4(bytes: number): number {
    return bytes % 4 === 0 ? bytes : bytes + (4 - (bytes % 4));
}

export function bytesOf(view: ArrayBufferView): Uint8Array {
    return new Uint8Array(view.buffer as ArrayBuffer, view.byteOffset, view.byteLength);
}

export function modeToUseFor(mode: number): E_accessorUseFor {
    switch (mode) {
        case 0:
            return E_accessorUseFor.indexPointList;
        case 1:
            return E_accessorUseFor.indexLineList;
        case 2:
            return E_accessorUseFor.indexLineLoop;
        case 3:
            return E_accessorUseFor.indexLineStrip;
        case 5:
            return E_accessorUseFor.indexTriangleStrip;
        case 6:
            return E_accessorUseFor.indexTriangleFan;
        default:
            return E_accessorUseFor.indexTriangleList;
    }
}

/** 按 primitive 收集静态 accessor 字节，去重 key 与 getGPUBufferKey 一致。 */
export function collectStaticJobs(loader: GltfDataAtTransform): I_GltfStaticJob[] {
    const jobs = new Map<string, I_GltfStaticJob>();
    const json = loader.gltfJSON();
    for (const mesh of json.meshes ?? []) {
        for (const primitive of mesh.primitives ?? []) {
            for (const [semantic, accessorID] of Object.entries(primitive.attributes ?? {})) {
                const id = accessorID as number;
                const useFor = E_accessorUseFor.vertex;
                const key = `${id}:${useFor}`;
                if (jobs.has(key)) continue;
                const source = bytesOf(loader.getAccessorVertexArray(id));
                jobs.set(key, {
                    key,
                    accessorID: id,
                    useFor,
                    semantic,
                    source,
                    logicalBytes: source.byteLength,
                    alignedBytes: align4(source.byteLength),
                });
            }
            if (primitive.indices !== undefined) {
                const id = primitive.indices as number;
                const useFor = modeToUseFor(primitive.mode ?? 4);
                const key = `${id}:${useFor}`;
                if (jobs.has(key)) continue;
                const accessor = loader.getAccessorOfSource(id);
                if (!accessor) throw new Error(`GltfStaticBol: accessor ${id} not found`);
                let source: Uint8Array;
                if (useFor === E_accessorUseFor.indexLineLoop) {
                    source = bytesOf(
                        BaseFunction.convertLineIndexLoopToList(
                            loader.getAccessorForByte(id) as Uint32Array,
                            accessor.count,
                        ),
                    );
                } else if (useFor === E_accessorUseFor.indexTriangleFan) {
                    source = bytesOf(
                        BaseFunction.convertTriangleIndexFanToList(
                            loader.getAccessorForByte(id) as Uint32Array,
                            accessor.count,
                        ),
                    );
                } else {
                    source = bytesOf(loader.getAccessorForByte(id));
                }
                jobs.set(key, {
                    key,
                    accessorID: id,
                    useFor,
                    semantic: 'indices',
                    source,
                    logicalBytes: source.byteLength,
                    alignedBytes: align4(source.byteLength),
                });
            }
        }
    }
    return [...jobs.values()];
}

/** 按 jobs 顺序连续、4 字节对齐打包；entries 即 S7-2 的 offset 契约。 */
export function packStaticJobs(jobs: I_GltfStaticJob[]): I_GltfStaticPack {
    let total = 0;
    for (const job of jobs) total += job.alignedBytes;
    const packed = new Uint8Array(total);
    const entries = new Map<string, I_GltfStaticEntry>();
    let cursor = 0;
    for (const job of jobs) {
        packed.set(job.source, cursor);
        entries.set(job.key, { offset: cursor, byteLength: job.alignedBytes });
        cursor += job.alignedBytes;
    }
    return { jobs, packed, entries };
}
