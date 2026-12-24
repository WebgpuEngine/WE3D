import {
    createDefaultGltfMaterialDescription, E_ToneMappingType, frameStats, GltfPBRMaterial,
    GpuProfiler, gpuBufferStats, Mesh, PerfHarness, PerspectiveCamera, PlaneGeometry,
    PointLight, Scene, SpotLight, type I_GpuPassTiming,
} from '@we3d';

class BenchmarkProfiler extends PerfHarness {
    private readonly timestamps: GpuProfiler;
    private stamped = false;
    readonly supported: boolean;
    constructor(device: GPUDevice) {
        super(device, { gpu: false, output: 'none' });
        this.timestamps = new GpuProfiler(device);
        this.supported = this.timestamps.enable();
    }
    beginFrame() {
        this.stamped = false;
        this.timestamps.beginFrame();
    }
    stampRenderPass<T extends GPURenderPassDescriptor>(descriptor: T, name: string): T {
        const stamped = this.timestamps.stampRenderPass(descriptor, name);
        this.stamped ||= Boolean(stamped.timestampWrites);
        return stamped;
    }
    stampComputePass<T extends GPUComputePassDescriptor>(descriptor: T, name: string): T {
        const stamped = this.timestamps.stampComputePass(descriptor, name);
        this.stamped ||= Boolean(stamped.timestampWrites);
        return stamped;
    }
    resolve(encoder: GPUCommandEncoder) {
        this.timestamps.resolve(encoder);
    }
    async sample(): Promise<I_GpuPassTiming[] | null> {
        if (!this.stamped) return null;
        const { passTimings } = await this.timestamps.read();
        return passTimings.length ? passTimings : null;
    }
    destroy() {
        this.timestamps.destroy();
        super.destroy();
    }
}

const query = new URLSearchParams(location.search);
function numberOption(name: string, fallback: number, min: number, max: number) {
    const value = Number(query.get(name) ?? fallback);
    if (!Number.isInteger(value) || value < min || value > max) throw new Error(`Invalid ${name}`);
    return value;
}
const route = query.get('route') ?? 'forward';
const motion = query.get('motion') ?? 'static';
const distribution = query.get('distribution') ?? 'spread';
const surface = query.get('surface') ?? 'opaque';
const status = document.querySelector<HTMLOutputElement>('#status')!;

async function benchmark() {
    if (!['forward', 'gpu', 'cpu'].includes(route)) throw new Error('Invalid route');
    if (!['static', 'intensity', 'move'].includes(motion)) throw new Error('Invalid motion');
    if (!['spread', 'dense'].includes(distribution)) throw new Error('Invalid distribution');
    if (!['opaque', 'blend', 'transmission'].includes(surface)) throw new Error('Invalid surface');
    const lights = numberOption('lights', 8, 0, 1024);
    const width = numberOption('width', 1280, 64, 1920);
    const height = numberOption('height', 720, 64, 1080);
    const warmup = numberOption('warmup', 120, 0, 1000);
    const frames = numberOption('frames', 300, 1, 2000);
    const seed = numberOption('seed', 12345, 0, 0xffffffff);
    let randomState = seed;
    function random() {
        randomState = (Math.imul(1664525, randomState) + 1013904223) >>> 0;
        return randomState / 0x100000000;
    }

    const canvas = document.querySelector<HTMLCanvasElement>('#render')!;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    canvas.style.maxWidth = 'none';
    const scene = new Scene({
        canvas: canvas.id,
        useDevicePixelRatio: false,
        renderMode: route === 'forward' ? 'forwardRender' : 'clusteredForward',
        backgroudColor: [0, 0, 0, 1],
        toneMapping: E_ToneMappingType.linear,
    });
    await scene.init();
    if (canvas.width !== width || canvas.height !== height) {
        throw new Error(`Unexpected render size ${canvas.width}×${canvas.height}`);
    }
    scene.lightsManager.ambientLight.Intensity = 0;
    scene.clusterLightManager.backend = route === 'cpu' ? 'cpu' : 'gpu';
    const profiler = new BenchmarkProfiler(scene.device);
    scene.perfHarness = profiler;
    const errors: string[] = [];
    scene.device.addEventListener('uncapturederror', ({ error }) => errors.push(error.message));
    scene.device.pushErrorScope('validation');
    try {
        const camera = new PerspectiveCamera({
            aspect: width / height, fov: Math.PI / 3, near: 0.1, far: 20,
            position: [0, 0, 7.5], lookAt: [0, 0, 0], enablePicking: false,
        });
        await scene.add(camera);
        const material = createDefaultGltfMaterialDescription();
        material.pbrMetallicRoughness.baseColorFactor = [0.55, 0.36, 0.18, 1];
        material.pbrMetallicRoughness.metallicFactor = 0.1;
        material.pbrMetallicRoughness.roughnessFactor = 0.55;
        if (lights !== 0 || surface !== 'opaque') {
            await scene.add(new Mesh({
                material: new GltfPBRMaterial({ description: material }),
                attributes: { geometry: new PlaneGeometry({ width: 13, height: 7 }) },
            }));
        }
        if (surface !== 'opaque') {
            const glass = createDefaultGltfMaterialDescription();
            glass.pbrMetallicRoughness.metallicFactor = 0;
            glass.pbrMetallicRoughness.roughnessFactor = 0.3;
            glass.pbrMetallicRoughness.baseColorFactor = [0.85, 0.93, 0.98, 0.45];
            glass.alphaMode = 'BLEND';
            if (surface === 'transmission') {
                glass.featureMask = '0x0000000002000000';
                glass.extensions.KHR_materials_transmission = { transmissionFactor: 0.9 };
            }
            await scene.add(new Mesh({
                position: [0, 0, 0.4],
                material: new GltfPBRMaterial({ description: glass }),
                attributes: { geometry: new PlaneGeometry({ width: 4, height: 2.5 }) },
            }));
        }
        const fixtures: { light: PointLight | SpotLight; x: number; y: number; z: number }[] = [];
        for (let index = 0; index < lights; index++) {
            const dense = distribution === 'dense';
            const x = (random() - 0.5) * (dense ? 0.3 : 13);
            const y = (random() - 0.5) * (dense ? 0.3 : 7);
            const z = 0.3 + random() * 0.35;
            const position: [number, number, number] = [x, y, z];
            const values = { position, intensity: 0.35, distance: dense ? 1.6 : 0.85, shadow: false };
            const light = index % 8 === 7
                ? new SpotLight({ ...values, isLookAt: false, direction: [0, 0, -1], angle: 0.23, angleOut: 0.48 })
                : new PointLight(values);
            await scene.add(light);
            fixtures.push({ light, x, y, z });
        }

        let clusterUpdateMS = 0;
        const updateClusters = scene.clusterLightManager.update.bind(scene.clusterLightManager);
        scene.clusterLightManager.update = () => {
            const start = performance.now();
            updateClusters();
            clusterUpdateMS = performance.now() - start;
        };
        const samples: Array<{
            frame: number; frameMS: number; intervalMS: number | null; updateMS: number;
            clusterUpdateMS: number; encodeAndPresentMS: number; drawcalls: number;
            computeDispatches: number; lightsUploadBytes: number; shadowUploadBytes: number;
            clusterUploadBytes: number; tableBytes: number; inputBytes: number;
            passes: I_GpuPassTiming[] | null;
        }> = [];
        const pending: Promise<void>[] = [];
        let previousTime: number | undefined;
        let previousBuildCount = 0;
        for (let frame = 0; frame < warmup + frames; frame++) {
            const raf = await new Promise<number>((resolve) => requestAnimationFrame(resolve));
            const start = performance.now();
            scene.clock.update();
            frameStats.beginFrame(frame);
            gpuBufferStats.beginFrame();
            profiler.beginFrame();
            clusterUpdateMS = 0;
            await scene.onBeforeUpdate();
            if (motion === 'intensity') {
                for (const { light } of fixtures) light.Intensity = 0.35 + 0.05 * Math.sin(frame / 17);
            } else if (motion === 'move') {
                for (const [index, { light, x, y, z }] of fixtures.entries()) {
                    light.Position = [x + 0.22 * Math.sin(frame / 19 + index), y, z];
                }
            }
            const updateStart = performance.now();
            await scene.update();
            const encodeStart = performance.now();
            scene.render();
            await scene.renderToSurface();
            await scene.cleanUp();
            const end = performance.now();
            frameStats.endFrame(end - start);
            const gpu = profiler.sample();
            const entry = scene.clusterLightManager.getFrame(camera.UUID);
            const buildCount = entry?.buildCount ?? 0;
            const tableBytes = entry?.buffer.size ?? 0;
            const inputBytes = entry?.input?.size ?? 0;
            if (frame >= warmup) {
                const counts = frameStats.snapshot();
                const sample = {
                    frame, frameMS: end - start, intervalMS: previousTime === undefined ? null : raf - previousTime,
                    updateMS: encodeStart - updateStart, clusterUpdateMS, encodeAndPresentMS: end - encodeStart,
                    drawcalls: counts.drawcalls, computeDispatches: counts.computeDispatches,
                    lightsUploadBytes: counts.lightsUploadBytes, shadowUploadBytes: counts.shadowUploadBytes,
                    clusterUploadBytes: buildCount !== previousBuildCount ? tableBytes + inputBytes : 0,
                    tableBytes, inputBytes, passes: null as I_GpuPassTiming[] | null,
                };
                samples.push(sample);
                pending.push(gpu.then((passes) => { sample.passes = passes; }));
            }
            previousTime = raf;
            previousBuildCount = buildCount;
        }
        await scene.device.queue.onSubmittedWorkDone();
        await Promise.all(pending);
        const { vendor, architecture, device, description, isFallbackAdapter } = scene.adapter.info;
        return {
            config: { route, motion, distribution, surface, lights, width, height, warmup, frames, seed },
            adapter: { vendor, architecture, device, description, isFallbackAdapter },
            timestampQuery: profiler.supported,
            opaqueLighting: 'allLights',
            browser: navigator.userAgent,
            limits: {
                maxStorageBufferBindingSize: scene.device.limits.maxStorageBufferBindingSize,
                maxBufferSize: scene.device.limits.maxBufferSize,
                maxComputeWorkgroupsPerDimension: scene.device.limits.maxComputeWorkgroupsPerDimension,
            },
            samples,
        };
    } finally {
        const validation = await scene.device.popErrorScope();
        profiler.destroy();
        scene.device.destroy();
        if (validation) throw new Error(validation.message);
        if (errors.length) throw new Error(errors.join('\n'));
    }
}

const result = benchmark();
Object.assign(window, { clusteredBenchmark: result });
try {
    const { config, samples } = await result;
    const gpuSamples = samples.filter(({ passes }) => passes !== null).length;
    status.value = `已采样 ${config.route} · ${config.lights} 灯 · CPU ${samples.length} 帧 · GPU ${gpuSamples} 帧`;
} catch (error) {
    status.value = String(error);
    throw error;
}
