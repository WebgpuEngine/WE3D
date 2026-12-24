import {
    BoxGeometry,
    createGLTFModel,
    CubeTextureMaterial,
    E_ToneMappingType,
    frameStats,
    gpuBufferStats,
    GpuProfiler,
    IBL,
    IV_MeshEntity,
    Mesh,
    PerfHarness,
    PerspectiveCamera,
    PointLight,
    PrefilteredCubemap,
    Scene,
    type I_GpuPassTiming,
} from '@we3d';

/**
 * LittlestTokyo · clusteredForward / forwardRender 效率对照（人工示例，不纳入 e2e）。
 *
 * 与 deferRender/LittlestTokyo_glb.html 使用同一场景：pine_attic_2k IBL + skybox
 * + LittlestTokyo.gltf（非压缩 .gltf，Draco+skin 组合当前引擎会报顶点缓冲范围错误）。
 * 差异只在 renderMode 与可选动态点光数量。
 *
 * ?mode=clusteredForward（默认）/ ?mode=forwardRender 切换。
 * ?lights=N 注入 N 盏动态点光（默认 0，与 deferRender 示例场景一致）；
 * 灯数为 0 时分簇无灯可剔除，性能与 forward 持平属预期，详见
 * design/design/WE3D-开发路线图-20261118/s3-clustered-forward/
 * S3-LittlestTokyo-分簇与延迟渲染对照复核.md。
 *
 * HUD 口径与 deferRender 示例一致：FPS / CPU / GPU pass / drawcall，
 * 额外显示簇数、每簇灯数、建表耗时与 compute 耗时。
 * GPU 耗时用 GpuProfiler（timestamp-query），设备不支持时 HUD 标注降级。
 */

class BenchmarkProfiler extends PerfHarness {
    private readonly timestamps: GpuProfiler;
    private stamped = false;
    readonly supported: boolean;

    constructor(device: GPUDevice) {
        super(device, { gpu: false, output: 'none' });
        this.timestamps = new GpuProfiler(device);
        this.supported = this.timestamps.enable();
    }

    beginFrame(): void {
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

    resolve(encoder: GPUCommandEncoder): void {
        this.timestamps.resolve(encoder);
    }

    async sample(): Promise<I_GpuPassTiming[] | null> {
        if (!this.stamped) return null;
        const { passTimings } = await this.timestamps.read();
        return passTimings.length ? passTimings : null;
    }

    destroy(): void {
        this.timestamps.destroy();
        super.destroy();
    }
}

async function readBuffer(
    device: GPUDevice,
    size: number,
    copy: (encoder: GPUCommandEncoder, target: GPUBuffer) => void,
): Promise<ArrayBuffer> {
    const target = device.createBuffer({
        size,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    try {
        const encoder = device.createCommandEncoder();
        copy(encoder, target);
        device.queue.submit([encoder.finish()]);
        await target.mapAsync(GPUMapMode.READ);
        return target.getMappedRange().slice(0);
    } finally {
        target.destroy();
    }
}

const query = new URLSearchParams(location.search);
const renderMode = query.get('mode') === 'forwardRender' ? 'forwardRender' : 'clusteredForward';
const asset = query.get('asset') === 'glb' ? 'glb' : 'gltf';
const lightCount = Math.max(0, Math.min(1024, Number(query.get('lights') ?? 0) || 0));
const hud = document.querySelector<HTMLOutputElement>('#hud')!;
const btnClustered = document.querySelector<HTMLAnchorElement>('#btn-clustered')!;
const btnForward = document.querySelector<HTMLAnchorElement>('#btn-forward')!;
btnClustered.classList.toggle('on', renderMode === 'clusteredForward');
btnForward.classList.toggle('on', renderMode === 'forwardRender');
// 切换模式时保留 lights 参数，便于同灯数直接对照。
for (const [button, mode] of [
    [btnClustered, 'clusteredForward'],
    [btnForward, 'forwardRender'],
] as const) {
    const next = new URLSearchParams({ mode });
    if (lightCount > 0) next.set('lights', String(lightCount));
    button.href = `?${next.toString()}`;
}

async function main(): Promise<void> {
    const canvas = document.querySelector<HTMLCanvasElement>('#render')!;
    const scene = new Scene({
        canvas: canvas.id,
        renderMode,
        useDevicePixelRatio: false,
        backgroudColor: [0, 0, 0, 1],
        reversedZ: true,
        toneMapping: E_ToneMappingType.linear,
    });
    await scene.init();
    (window as unknown as { scene: Scene }).scene = scene;
    scene.lightsManager.ambientLight.Intensity = 0;

    const profiler = new BenchmarkProfiler(scene.device);
    scene.perfHarness = profiler;
    (window as unknown as { perfHarness: PerfHarness }).perfHarness = profiler;
    // 让簇表缓冲区带 COPY_SRC，HUD 才能回读簇统计（与 sponzaDiagnostics 一致）。
    scene.clusterLightManager.diagnostics = true;

    const errors: string[] = [];
    scene.device.addEventListener('uncapturederror', ({ error }) => errors.push(error.message));

    const ibl = new IBL(scene, {
        enable: true,
        ibl: {
            sh: [
                0.892405390739441, 0.822372555732727, 0.742882370948792, 0.363260120153427,
                0.287812232971191, 0.308403253555298, 0.402881264686584, 0.481065690517426,
                0.550189137458801, -0.088714323937893, -0.093073576688766, -0.096587993204594,
                -0.029264636337757, -0.042779047042131, -0.05032455176115, 0.168970569968224,
                0.236878886818886, 0.300929397344589, 0.163660973310471, 0.184374451637268,
                0.200629562139511, -0.203119948506355, -0.214579626917839, -0.220290645956993,
                -0.009975957684219, -0.002223560353741, 0.01626948826015,
            ],
            prefilteredCubeMap: '/IBL/pine_attic_2k/ktx1/output_ibl.ktx',
        },
        shAlreadyPreMultiplyConst: true,
    });
    await ibl.init();
    (scene as any).gltfPbrIblIntensity = 1;

    const skyTexture = new PrefilteredCubemap(
        { source: '/IBL/pine_attic_2k/ktx1/output_skybox.ktx' },
        scene.device,
        scene,
    );
    await skyTexture.init();
    await scene.add(new Mesh({
        attributes: { geometry: new BoxGeometry() },
        material: new CubeTextureMaterial({ texture: skyTexture, cubeType: 'sky' }),
        primitive: { cullMode: 'none' },
        scale: [4000, 4000, 4000],
    } as IV_MeshEntity));

    const camera = new PerspectiveCamera({
        fov: (2 * Math.PI) / 5,
        aspect: scene.aspect,
        near: 0.01,
        far: 5000,
        position: [3, 3, 650],
        lookAt: [0, 0, 0],
        controlType: 'orbit',
    });
    await scene.add(camera);

    const url = asset === 'glb'
        ? '/models/gltf/model/LittlestTokyo/LittlestTokyo.glb'
        : '/models/gltf/model/LittlestTokyo/LittlestTokyo.gltf';
    const gltf = await createGLTFModel({ name: 'LittlestTokyo', scene, url, materialMode: 'gltfPbr' });
    const instance = await scene.add(gltf, { scale: [1, 1, 1] });
    if ((instance as any).AnimationGroup?.[0]) {
        (instance as any).AnimationGroup[0].play('loop');
    }

    // 默认 0 灯保持与原示例相同的画面；?lights=N 注入点光以观察分簇剔除收益。
    // 模型在 scale=1 下半径约 150~200，故光强按 intensity/d² 取 15000、作用距离 400。
    let seed = 12345;
    const random = () => {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
        return seed / 0x100000000;
    };
    for (let index = 0; index < lightCount; index++) {
        await scene.add(new PointLight({
            position: [(random() - 0.5) * 300, (random() - 0.5) * 200, (random() - 0.5) * 120],
            color: [0.55 + random() * 0.45, 0.55 + random() * 0.45, 0.55 + random() * 0.45],
            intensity: 15000,
            distance: 400,
            shadow: false,
        }));
    }

    let cpuBuildMS = 0;
    const originalUpdate = scene.clusterLightManager.update.bind(scene.clusterLightManager);
    scene.clusterLightManager.update = () => {
        const start = performance.now();
        originalUpdate();
        cpuBuildMS = performance.now() - start;
    };

    async function readClusterStats(): Promise<string> {
        const frame = scene.clusterLightManager.getFrame(camera.UUID);
        if (!frame) return '簇表 n/a';
        const words = new Uint32Array(
            await readBuffer(scene.device, frame.buffer.size, (encoder, target) =>
                encoder.copyBufferToBuffer(frame.buffer, 0, target, 0, target.size)),
        );
        if (words.length < 16 || (words[10] & 1) !== 0) return '簇表回退：每像素全灯';
        const clusters = words[9];
        if (!clusters) return '簇表未就绪';
        const recordBase = words[15];
        const capacity = clusters > 1 ? words[recordBase + 2] - words[recordBase] : 0;
        let sum = 0;
        let max = 0;
        for (let i = 0; i < clusters; i++) {
            const count = words[recordBase + i * 2 + 1];
            sum += count;
            max = Math.max(max, count);
        }
        return `簇 ${clusters} · 平均/最大灯 ${(sum / clusters).toFixed(1)}/${max} · 容量 ${capacity}`;
    }

    const pendings: Promise<void>[] = [];
    let latestPasses: I_GpuPassTiming[] | null = null;
    async function drawFrame(index: number): Promise<number> {
        const start = performance.now();
        frameStats.beginFrame(index);
        gpuBufferStats.beginFrame(scene.resourcesGPU.stats());
        profiler.beginFrame();
        scene.clock.update();
        await scene.onBeforeUpdate();
        await scene.update();
        scene.render();
        await scene.renderToSurface();
        await scene.cleanUp();
        const cpu = performance.now() - start;
        frameStats.endFrame(cpu);
        const pending = profiler.sample();
        if (pending) {
            pendings.push(pending.then((passes) => { latestPasses = passes; }));
        }
        return cpu;
    }

    scene.device.pushErrorScope('validation');
    for (let i = 0; i < 30; i++) await drawFrame(i); // warmup
    await scene.device.queue.onSubmittedWorkDone();
    await Promise.all(pendings.splice(0));

    let frames = 0;
    let cpuSum = 0;
    let reportAt = performance.now();
    let frame = 30;
    const tick = async (now: number): Promise<void> => {
        try {
            const cpu = await drawFrame(frame++);
            frames++;
            cpuSum += cpu;
            if (now - reportAt >= 1000) {
                const fps = (frames * 1000 / (now - reportAt)).toFixed(1);
                const cpuAvg = (cpuSum / frames).toFixed(2);
                const counts = frameStats.snapshot();
                const gpuText = profiler.supported
                    ? latestPasses
                        ? `GPU ${latestPasses.reduce((s, p) => s + p.ms, 0).toFixed(2)}ms (${latestPasses.length} passes)`
                        : 'GPU n/a'
                    : 'GPU n/a (no timestamp-query)';
                const top = latestPasses
                    ? [...latestPasses].sort((a, b) => b.ms - a.ms).slice(0, 4)
                        .map((p) => `  ${p.name}: ${p.ms.toFixed(2)}ms`).join('\n')
                    : '';
                const computeMS = latestPasses?.find(({ name }) => name === 'compute')?.ms;
                const buildCount = scene.clusterLightManager.getFrame(camera.UUID)?.buildCount ?? 0;
                const clusterText = renderMode === 'clusteredForward'
                    ? await readClusterStats()
                    : 'forward：每像素全灯';
                hud.value =
                    `${renderMode} · LittlestTokyo.${asset} · ${canvas.width}×${canvas.height} · ${lightCount} 灯\n` +
                    `FPS ${fps} · CPU ${cpuAvg}ms · ${gpuText}\n` +
                    `drawcalls ${counts.drawcalls} · compute ${counts.computeDispatches}\n` +
                    `${clusterText} · 重建 ${buildCount} · CPU 建表 ${cpuBuildMS.toFixed(2)}ms · ` +
                    `GPU compute ${computeMS === undefined ? 'n/a' : `${computeMS.toFixed(2)}ms`}\n${top}`;
                reportAt = now;
                frames = 0;
                cpuSum = 0;
            }
            if (errors.length) throw new Error(errors.join('\n'));
            requestAnimationFrame(tick);
        } catch (error) {
            hud.value = String(error);
            console.error(error);
        }
    };
    requestAnimationFrame(tick);
}

try {
    await main();
} catch (error) {
    hud.value = String(error);
    throw error;
}
