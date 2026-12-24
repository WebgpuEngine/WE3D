/**
 * S9-1-c · 主线程侧 Meshopt Worker 预解码入口。
 *
 * 把 readAsJSON 得到的 JSONDocument 交给 Worker 整包预解码（整包 readJSON → dispose → writeJSON），
 * 回传「去 meshopt 后」的 JSONDocument，主线程再 readJSON 重建 Document。
 * 协议与 Draco 一致；失败抛错由调用方回退主线程解码。
 */
import { type JSONDocument } from '@gltf-transform/core';

interface IWorkerOk {
    type: 'ok';
    json: JSONDocument['json'];
    resources: JSONDocument['resources'];
}

interface IWorkerError {
    type: 'error';
    message: string;
}

interface IMeshoptPredecodeRequest {
    type: 'predecode';
    json: JSONDocument['json'];
    resources: JSONDocument['resources'];
}

export async function predecodeMeshoptViaWorker(
    jsonDoc: JSONDocument,
    meshoptWorkerUrl: string,
): Promise<JSONDocument> {
    const worker = new Worker(meshoptWorkerUrl);
    try {
        const transfer = Object.values(jsonDoc.resources).map(
            (value) => value.buffer as ArrayBuffer,
        );
        const request: IMeshoptPredecodeRequest = {
            type: 'predecode',
            json: jsonDoc.json,
            resources: jsonDoc.resources,
        };
        const result = await new Promise<IWorkerOk | IWorkerError>((resolve) => {
            worker.onmessage = (event: MessageEvent<IWorkerOk | IWorkerError>) =>
                resolve(event.data);
            worker.onerror = (event) => resolve({ type: 'error', message: event.message });
            worker.postMessage(request, transfer);
        });
        if (result.type === 'error') {
            throw new Error(`Meshopt Worker 预解码失败：${result.message}`);
        }
        return { json: result.json, resources: result.resources };
    } finally {
        worker.terminate();
    }
}
