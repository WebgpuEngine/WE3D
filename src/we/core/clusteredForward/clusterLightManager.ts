import type { BaseCamera } from '../camera/baseCamera';
import type { I_viewport } from '../command/base';
import { ComputeCommand } from '../command/ComputeCommand';
import { E_shaderRegisterAlianName } from '../SHR/include';
import { E_renderPassName } from '../scene/renderPassName';
import type { Scene } from '../scene/scene';
import { E_lightType } from '../light/lightsManagerTypes';
import { ClusterGrid } from './clusterGrid';
import ClusterLightTable from './clusterLightTable';

interface I_clusterFrame {
    key: string;
    buffer: GPUBuffer;
    input?: GPUBuffer;
    viewport?: I_viewport;
    grid?: ClusterGrid;
    gridKey: string;
    command?: ComputeCommand;
    buildCount: number;
}

class ClusterLightManager {
    backend: 'gpu' | 'cpu' = 'gpu';
    localLimit = 256;
    diagnostics = false;
    private readonly frames = new Map<string, I_clusterFrame>();
    private readonly changes: (() => void | Promise<void>)[] = [];
    private published = false;
    private pipeline?: GPUComputePipeline;
    private fallback?: GPUBuffer;

    constructor(private readonly scene: Scene) {}

    getFrame(uuid: string): Readonly<I_clusterFrame> | undefined {
        return this.frames.get(uuid);
    }

    supportsFragmentTable(): boolean {
        if (this.scene.renderMode !== 'clusteredForward') return false;
        const { limits } = this.scene.device;
        // System lights, shadow matrices, IBL data, and the cluster table.
        return limits.maxStorageBuffersPerShaderStage >= 4 && limits.maxBindingsPerBindGroup >= 6;
    }

    getFragmentBuffer(uuid: string): GPUBuffer | undefined {
        if (!this.supportsFragmentTable()) return undefined;
        const active = this.frames.get(uuid)?.buffer;
        if (active) return active;
        this.fallback ??= this.upload(
            undefined,
            ClusterLightTable.createFallback(),
            'Cluster light table fallback',
        );
        return this.fallback;
    }

    markSubmitted() {
        this.published = false;
    }

    async applyPendingChanges() {
        this.published = false;
        for (const change of this.changes.splice(0)) await change();
    }

    deferChange<T>(node: { type?: string }, change: () => T): T | undefined {
        if (!this.published || (node.type !== 'Camera' && node.type !== 'Light')) return change();
        this.changes.push(() => {
            change();
        });
    }

    async deferAddition<T>(node: { type?: string }, add: () => Promise<T>): Promise<T> {
        if (!this.published || (node.type !== 'Camera' && node.type !== 'Light'))
            return await add();
        return await new Promise<T>((resolve, reject) => {
            this.changes.push(async () => {
                try {
                    resolve(await add());
                } catch (error) {
                    reject(error);
                }
            });
        });
    }

    update() {
        const { cameraManager, lightsManager } = this.scene;
        const snapshot = lightsManager.frameLightTable;
        const lights = ClusterLightTable.decodeLights(snapshot);
        const bits = new Uint32Array(snapshot);
        const lightKey = lights
            .map((light, slot) => {
                const start = 8 + slot * 28;
                const identity = [light.kind, bits[start + 21]];
                if (light.kind !== E_lightType.point && light.kind !== E_lightType.spot)
                    return identity;
                identity.push(...bits.subarray(start, start + 3), bits[start + 11]);
                if (light.kind === E_lightType.spot) {
                    identity.push(...bits.subarray(start + 8, start + 11), bits[start + 13]);
                }
                return identity;
            })
            .join('/');
        const live = new Set<string>();
        for (const camera of cameraManager.list) {
            if (!cameraManager.canDrawClusteredForward(camera.UUID)) continue;
            live.add(camera.UUID);
            this.prepareCamera(camera, lights, lightKey);
        }
        for (const [uuid, frame] of this.frames) {
            if (live.has(uuid)) continue;
            this.frames.delete(uuid);
            delete this.scene._bindGroupZeroOfCamera[uuid];
            this.release(frame.buffer);
            this.release(frame.input);
        }
        this.published = true;
    }

    private prepareCamera(
        camera: BaseCamera,
        lights: ReturnType<typeof ClusterLightTable.decodeLights>,
        lightKey: string,
    ) {
        const { scene } = this;
        const { device, renderManager } = scene;
        const uuid = camera.UUID;
        const previous = this.frames.get(uuid);
        const texture =
            scene.cameraManager.GBufferManager.GBuffer[uuid].clusteredForward!.GBuffer.color;
        const size = { width: texture.width, height: texture.height };
        const viewport = camera.viewport ? { ...camera.viewport } : undefined;
        const view = camera.MVP[1];
        const projection = camera.MVP[2];
        const { near, far } = camera.inpuValues;
        const gridKey = [
            size.width,
            size.height,
            viewport?.x,
            viewport?.y,
            viewport?.width,
            viewport?.height,
            near,
            far,
            ...projection,
        ].join(',');
        const key = [
            gridKey,
            ...view,
            lightKey,
            this.backend,
            this.localLimit,
            this.diagnostics,
        ].join('|');
        if (previous?.key === key) {
            previous.viewport = viewport;
            return;
        }

        let grid: ClusterGrid | undefined;
        let table: ReturnType<typeof ClusterLightTable.prepare>;
        try {
            grid = previous?.gridKey === gridKey ? previous.grid : undefined;
            grid ??= new ClusterGrid({
                size,
                viewport,
                near,
                far,
                projection,
            });
            table = ClusterLightTable.prepare(
                grid,
                view,
                lights,
                device.limits,
                this.localLimit,
                this.backend === 'gpu',
            );
        } catch (error) {
            if (!(error instanceof RangeError)) throw error;
            table = { words: ClusterLightTable.createFallback(), input: undefined, localCount: 0 };
        }
        const { words, input } = table;
        if (input && this.backend === 'cpu') ClusterLightTable.fillOnCPU(words, input);
        const buffer = this.upload(
            previous?.buffer,
            words,
            'Cluster light table',
            this.diagnostics,
        );
        const frame: I_clusterFrame = {
            key,
            buffer,
            viewport,
            grid,
            gridKey,
            buildCount: (previous?.buildCount ?? 0) + 1,
        };
        if (input && grid && this.backend === 'gpu') {
            frame.input = this.upload(previous?.input, input, 'Cluster light table compute input');
            if (
                previous?.buffer === buffer &&
                previous.input === frame.input &&
                previous.gridKey === gridKey
            ) {
                frame.command = previous.command;
            }
            frame.command ??= this.createCommand(grid, frame.input, buffer);
            renderManager.push({ kind: E_renderPassName.compute, command: frame.command });
        }
        this.frames.set(uuid, frame);
        if (previous?.buffer !== buffer) {
            delete scene._bindGroupZeroOfCamera[uuid];
            this.release(previous?.buffer);
        }
        if (previous?.input !== frame.input) this.release(previous?.input);
    }

    private upload(
        previous: GPUBuffer | undefined,
        words: Uint32Array<ArrayBuffer>,
        label: string,
        readback = false,
    ) {
        const usage =
            GPUBufferUsage.STORAGE |
            GPUBufferUsage.COPY_DST |
            (readback ? GPUBufferUsage.COPY_SRC : 0);
        const { device } = this.scene;
        const reusable = previous?.size === words.byteLength && previous.usage === usage;
        const buffer = reusable
            ? previous
            : device.createBuffer({ label, size: words.byteLength, usage });
        device.queue.writeBuffer(buffer, 0, words);
        return buffer;
    }

    private createCommand(grid: ClusterGrid, input: GPUBuffer, buffer: GPUBuffer) {
        const { device, shaderRegister } = this.scene;
        const label = 'Cluster light table';
        if (!this.pipeline) {
            const layout = device.createBindGroupLayout({
                entries: [
                    {
                        binding: 0,
                        visibility: GPUShaderStage.COMPUTE,
                        buffer: { type: 'read-only-storage' },
                    },
                    { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                ],
            });
            this.pipeline = device.createComputePipeline({
                label,
                layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
                compute: {
                    module: device.createShaderModule({
                        label,
                        code: shaderRegister.getAliasShaderName(
                            E_shaderRegisterAlianName['clusteredForward.buildLightTable'],
                        ),
                    }),
                    entryPoint: 'buildLightTable',
                },
            });
        }
        const bindGroup = device.createBindGroup({
            layout: this.pipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: input } },
                { binding: 1, resource: { buffer } },
            ],
        });
        return new ComputeCommand({
            device,
            label,
            computeInfo: {
                pipeline: this.pipeline,
                bindGroups: [bindGroup],
                dispatchCount: [grid.columns, grid.rows, grid.depthSlices],
            },
        });
    }

    private release(buffer?: GPUBuffer) {
        if (buffer) {
            const destroy = () => buffer.destroy();
            void this.scene.device.queue.onSubmittedWorkDone().then(destroy, destroy);
        }
    }
}

export default ClusterLightManager;
