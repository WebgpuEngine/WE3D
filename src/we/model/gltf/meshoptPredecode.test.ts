import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { JSONDocument } from '@gltf-transform/core';
import { predecodeMeshoptViaWorker } from './meshoptPredecode';

/**
 * S9-1-c · meshopt Worker 预解码入口单测（预测优先）。
 * mock 全局 Worker：验证 ok / error 路径、resources transfer 与 terminate 调用。
 */
const V_WORKER_URL = '/meshopt/meshopt-predecode-worker.js';

function makeDoc(): JSONDocument {
    // JSONDocument.resources 的值是 TypedArray（Uint8Array），transfer 取其 .buffer。
    return {
        json: { asset: { version: '2.0' }, extensionsUsed: ['EXT_meshopt_compression'] },
        resources: { 'mesh.bin': new Uint8Array([1, 2, 3]) },
    } as unknown as JSONDocument;
}

interface IMockWorker {
    onmessage: ((event: MessageEvent) => void) | null;
    onerror: ((event: { message: string }) => void) | null;
    postMessage: ReturnType<typeof vi.fn>;
    terminate: ReturnType<typeof vi.fn>;
    respond: (data: unknown) => void;
    fail: (message: string) => void;
}

let lastWorker: IMockWorker | undefined;

function installMockWorker(): void {
    vi.stubGlobal(
        'Worker',
        class {
            onmessage: ((event: MessageEvent) => void) | null = null;
            onerror: ((event: { message: string }) => void) | null = null;
            postMessage = vi.fn();
            terminate = vi.fn();
            constructor(_url: string) {
                lastWorker = this as unknown as IMockWorker;
            }
            respond(data: unknown): void {
                this.onmessage?.({ data } as MessageEvent);
            }
            fail(message: string): void {
                this.onerror?.({ message });
            }
        },
    );
}

describe('S9-1-c · predecodeMeshoptViaWorker', () => {
    beforeEach(() => {
        installMockWorker();
        lastWorker = undefined;
    });

    it('ok 路径：回传 decoded JSONDocument，resources 走 transfer，worker 被 terminate', async () => {
        const doc = makeDoc();
        const promise = predecodeMeshoptViaWorker(doc, V_WORKER_URL);
        const worker = lastWorker!;
        expect(worker.postMessage).toHaveBeenCalledTimes(1);
        const transfer = worker.postMessage.mock.calls[0][1];
        expect(transfer).toContain((doc.resources['mesh.bin'] as Uint8Array).buffer);

        const decoded = makeDoc();
        worker.respond({ type: 'ok', json: decoded.json, resources: decoded.resources });
        const result = await promise;
        expect(result.json).toEqual(decoded.json);
        expect(result.resources).toEqual(decoded.resources);
        expect(worker.terminate).toHaveBeenCalledTimes(1);
    });

    it('error 路径：抛错并 terminate', async () => {
        const promise = predecodeMeshoptViaWorker(makeDoc(), V_WORKER_URL);
        const worker = lastWorker!;
        worker.fail('wasm compile failed');
        await expect(promise).rejects.toThrow(/Meshopt Worker 预解码失败.*wasm compile failed/);
        expect(worker.terminate).toHaveBeenCalledTimes(1);
    });

    it('worker error 消息路径：抛错并 terminate', async () => {
        const promise = predecodeMeshoptViaWorker(makeDoc(), V_WORKER_URL);
        const worker = lastWorker!;
        worker.respond({ type: 'error', message: 'decode failed' });
        await expect(promise).rejects.toThrow(/decode failed/);
        expect(worker.terminate).toHaveBeenCalledTimes(1);
    });
});
