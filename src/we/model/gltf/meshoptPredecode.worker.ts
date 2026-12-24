/**
 * S9-1-c · Meshopt 预解码 Worker（classic IIFE，由 scripts/build-meshopt-worker.mjs 构建）。
 *
 * 职责：在 Worker 内完成 EXT_meshopt_compression 的 CPU 侧解码，并把「去 meshopt 后」
 * 的 Document 序列化回传主线程，主线程再 readJSON 重建后进入既有 GPU 流程。
 *
 * 与 Draco worker 的差异：
 *   - Draco glue 是 IIFE，靠 importScripts 加载；meshoptimizer 是 ESM + inline WASM，
 *     由 esbuild 在构建时**内联进本 IIFE**（spike 验证 184KB，含 decodeGltfBuffer），
 *     故 Worker 运行时无需 importScripts，也无 module worker 依赖。
 *   - 其余「readJSON → dispose 扩展 → writeJSON + resources transfer」范式与 Draco 一致。
 */
import { WebIO, type GLTF, type JSONDocument } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

interface IMeshoptPredecodeRequest {
    type: 'predecode';
    json: GLTF.IGLTF;
    resources: JSONDocument['resources'];
}

type TMeshoptPredecodeResponse =
    | { type: 'ok'; json: GLTF.IGLTF; resources: JSONDocument['resources'] }
    | { type: 'error'; message: string };

interface IMeshoptWorkerGlobal {
    onmessage: ((event: MessageEvent<IMeshoptPredecodeRequest>) => void) | null;
    postMessage(message: TMeshoptPredecodeResponse, transfer?: Transferable[]): void;
}

const workerGlobal = globalThis as unknown as IMeshoptWorkerGlobal;

async function predecode(
    req: IMeshoptPredecodeRequest,
): Promise<Extract<TMeshoptPredecodeResponse, { type: 'ok' }>> {
    const { json, resources } = req;

    await MeshoptDecoder.ready;

    const io = new WebIO().registerExtensions(ALL_EXTENSIONS);
    io.registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
    const doc = await io.readJSON({ json, resources });

    for (const ext of doc.getRoot().listExtensionsUsed()) {
        if (ext.extensionName === EXTMeshoptCompression.EXTENSION_NAME) {
            ext.dispose();
        }
    }

    const out = await io.writeJSON(doc);
    return { type: 'ok', json: out.json, resources: out.resources };
}

workerGlobal.onmessage = (event) => {
    void predecode(event.data).then(
        (ok) => {
            const transfer = Object.values(ok.resources).map(
                (value) => value.buffer as ArrayBuffer,
            );
            workerGlobal.postMessage(ok, transfer);
        },
        (error: unknown) => {
            workerGlobal.postMessage({
                type: 'error',
                message: error instanceof Error ? error.message : String(error),
            });
        },
    );
};
