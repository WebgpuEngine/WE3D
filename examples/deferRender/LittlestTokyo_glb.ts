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
    PrefilteredCubemap,
    Scene,
    type I_GpuPassTiming,
} from '@we3d';

/**
 * S5-5 · LittlestTokyo deferRender / forwardRender 渲染效率对照（人工示例，不纳入 e2e）。
 *
 * 两个渲染模式用完全相同的场景：pine_attic_2k IBL + skybox + LittlestTokyo.gltf
 * （同名 .glb 为 KHR_draco_mesh_compression 版，Draco + skin 组合在当前引擎会报顶点缓冲范围错误，
 *  故沿用已验证的非压缩 .gltf，画面与官方模型一致）。差异只在 renderMode。
 * ?mode=deferRender（默认）/ ?mode=forwardRender 切换；HUD 实时显示 FPS / CPU 帧时间 / GPU pass 耗时。
 *
 * GPU 耗时用 GpuProfiler（timestamp-query），设备不支持时 HUD 标注降级，只显示 CPU/FPS。
 *
 * 实测（600×600，本机 6750 GPU）：forward GPU 5.61ms → defer 1.63ms（约 3.4×），
 * 显卡使用率 70% → 35%；两模式画面一致。FPS 受 60Hz 刷新率封顶，看 GPU 耗时/占用率更能体现差异。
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

const query = new URLSearchParams(location.search);
const renderMode = query.get('mode') === 'forwardRender' ? 'forwardRender' : 'deferRender';
const hud = document.querySelector<HTMLOutputElement>('#hud')!;
document.querySelector<HTMLAnchorElement>('#btn-defer')!.classList.toggle('on', renderMode === 'deferRender');
document.querySelector<HTMLAnchorElement>('#btn-forward')!.classList.toggle('on', renderMode === 'forwardRender');
const asset = query.get('asset') === 'glb' ? 'glb' : 'gltf';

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
                0.236878886818886, 0.300929397344589, 0.163660973310471, 0.184374417637268,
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

    const pendings: Promise<void>[] = [];
    let latestPasses: I_GpuPassTiming[] | null = null;
    async function drawFrame(frame: number): Promise<number> {
        const start = performance.now();
        frameStats.beginFrame(frame);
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
                hud.value =
                    `${renderMode} · LittlestTokyo.${asset} · ${canvas.width}×${canvas.height}\n` +
                    `FPS ${fps} · CPU ${cpuAvg}ms · ${gpuText}\n` +
                    `drawcalls ${counts.drawcalls} · compute ${counts.computeDispatches}\n${top}`;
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
