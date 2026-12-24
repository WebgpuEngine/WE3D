import { describe, expect, it } from 'vitest';
import { createGLTFModel, GltfDataAtTransform, initScene } from '../../index';
import { E_BOLBufferType } from '../../core/bufferBlock/base';
import { isI_pointerStruct } from '../../core/bufferBlock/pointer';
import { gpuBufferStats } from '../../core/profile/gpuBufferStats';
import type { Scene } from '../../core/scene/scene';
import { collectStaticJobs, packStaticJobs } from '../../export/gltfStaticBol';
import { E_accessorUseFor } from './base';

const FOX_URL = '/models/gltf/model/Fox/glTF-Binary/Fox.glb';

async function withScene(run: (scene: Scene) => Promise<void>): Promise<void> {
    const canvas = document.createElement('canvas');
    canvas.id = 's7-2-pointer-canvas';
    document.body.appendChild(canvas);
    let scene: Scene | undefined;
    try {
        scene = await initScene({
            runImmediately: true,
            initConfig: {
                canvas: canvas.id,
                backgroudColor: [0, 0, 0, 1],
                useDevicePixelRatio: false,
            },
        });
        await run(scene);
    } finally {
        if (scene) {
            await scene.device.queue.onSubmittedWorkDone();
            scene.device.destroy();
        }
        canvas.remove();
    }
}

describe('S7-2 · glTF accessor → static BOL pointer', () => {
    it('pointer 绑定、owner、offset 契约与统计归属正确，且缓存复用同一 pointer', async () => {
        await withScene(async (scene) => {
            gpuBufferStats.reset();
            const gltf = await createGLTFModel({ scene, url: FOX_URL });
            const loader = gltf.DataLoader as GltfDataAtTransform;
            const jobs = collectStaticJobs(loader);
            const pack = packStaticJobs(jobs);

            expect(pack.jobs.length).toBe(4);
            expect(loader.gltfStaticPointers.size).toBe(pack.jobs.length);

            let expectedUsed = 0;
            for (const job of pack.jobs) {
                const kind = job.useFor === E_accessorUseFor.vertex ? 'vertex' : 'index';
                const entry = loader.gltfStaticBolEntries[kind]!.get(job.key)!;
                const pointer = loader.gltfStaticPointers.get(job.key)!;
                const bol = scene.BPC.BOLs[E_BOLBufferType.static].get(
                    loader.gltfStaticBolIds[kind]!,
                )!;
                expectedUsed += entry.byteLength;

                expect(pointer.BolID).toBe(bol.ID);
                expect(pointer.owner).toBe(gltf);
                expect(pointer.type).toBe(E_BOLBufferType.static);
                expect(pointer.gpuBufferView.buffer).toBe(bol.gpuBuffer);
                expect(pointer.gpuBufferView.offset).toBe(entry.offset);
                expect(pointer.gpuBufferView.size).toBe(entry.byteLength);
                expect(scene.pointers.getPointer(pointer.pointerID)).toBe(pointer);
                expect(scene.pointers.getGPUBufferBindingByPointerID(pointer.pointerID)).toBe(
                    pointer.gpuBufferView,
                );

                const actual = new Uint8Array(
                    bol.inputValues.data!.buffer,
                    entry.offset,
                    job.logicalBytes,
                );
                expect([...actual]).toEqual([...job.source]);
            }

            const bundle = (await loader.generateAccessor(
                0,
                'POSITION',
                E_accessorUseFor.vertex,
            )) as { buffer: unknown };
            const cached = await loader.generateAccessor(0, 'POSITION', E_accessorUseFor.vertex);
            expect(isI_pointerStruct(bundle.buffer)).toBe(true);
            expect((cached as { buffer: unknown }).buffer).toBe(bundle.buffer);
            expect(isI_pointerStruct(loader.getGPUBuffer(0, E_accessorUseFor.vertex))).toBe(true);

            const after = gpuBufferStats.snapshot();
            const stat = after.vram.bolByType.find(
                (entry) => entry.type === E_BOLBufferType.static,
            );
            expect(stat?.used).toBe(expectedUsed);
            expect(after.bufferCount.bol).toBe(1);
            expect(after.vram.bolTotal).toBeLessThanOrEqual(64 * 1024 + expectedUsed);

            gltf.releaseGltfStaticBols();
            expect(loader.gltfStaticPointers.size).toBe(0);
            expect(scene.BPC.BOLs[E_BOLBufferType.static].size).toBe(0);
        });
    });
});
