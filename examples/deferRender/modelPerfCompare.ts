import {
    BoxGeometry,
    createGLTFModel,
    CubeTextureMaterial,
    E_ToneMappingType,
    frameStats,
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

interface I_ModelPerfCompareConfig {
    label: string;
    asset: string;
    url: string;
    reversedZ: boolean;
    skyScale: number;
    camera: {
        fov: number;
        near: number;
        far: number;
        position: [number, number, number];
        lookAt: [number, number, number];
    };
    instance?: {
        position?: [number, number, number];
        scale?: [number, number, number];
        rotate?: [number, number, number, number];
    };
    animationIndex: number;
}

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

const V_PINE_IBL = {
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
};

export async function runModelPerfCompare(config: I_ModelPerfCompareConfig): Promise<void> {
    const query = new URLSearchParams(location.search);
    const renderMode = query.get('mode') === 'forwardRender' ? 'forwardRender' : 'deferRender';
    const hud = document.querySelector<HTMLOutputElement>('#hud')!;
    document.querySelector<HTMLAnchorElement>('#btn-defer')!.classList.toggle('on', renderMode === 'deferRender');
    document.querySelector<HTMLAnchorElement>('#btn-forward')!.classList.toggle('on', renderMode === 'forwardRender');

    const canvas = document.querySelector<HTMLCanvasElement>('#render')!;
    const scene = new Scene({
        canvas: canvas.id,
        renderMode,
        useDevicePixelRatio: false,
        backgroudColor: [0, 0, 0, 1],
        reversedZ: config.reversedZ,
        toneMapping: E_ToneMappingType.linear,
    });
    await scene.init();
    scene.lightsManager.ambientLight.Intensity = 0;

    const profiler = new BenchmarkProfiler(scene.device);
    scene.perfHarness = profiler;

    const errors: string[] = [];
    scene.device.addEventListener('uncapturederror', ({ error }) => errors.push(error.message));

    const ibl = new IBL(scene, {
        enable: true,
        ibl: V_PINE_IBL,
        shAlreadyPreMultiplyConst: true,
    });
    await ibl.init();
    (scene as unknown as { gltfPbrIblIntensity: number }).gltfPbrIblIntensity = 1;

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
        scale: [config.skyScale, config.skyScale, config.skyScale],
    } as IV_MeshEntity));

    const camera = new PerspectiveCamera({
        fov: config.camera.fov,
        aspect: scene.aspect,
        near: config.camera.near,
        far: config.camera.far,
        position: config.camera.position,
        lookAt: config.camera.lookAt,
        controlType: 'orbit',
    });
    await scene.add(camera);

    const gltf = await createGLTFModel({
        name: config.label,
        scene,
        url: config.url,
        materialMode: 'gltfPbr',
    });
    const instance = await scene.add(gltf, config.instance ?? {});
    if ((instance as unknown as { AnimationGroup?: unknown[] }).AnimationGroup?.[config.animationIndex]) {
        ((instance as unknown as { AnimationGroup: { play: (name: string) => void }[] }).AnimationGroup[
            config.animationIndex
        ]).play('loop');
    }

    const pendings: Promise<void>[] = [];
    let latestPasses: I_GpuPassTiming[] | null = null;
    async function drawFrame(frame: number): Promise<number> {
        const start = performance.now();
        frameStats.beginFrame(frame);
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
    for (let i = 0; i < 30; i++) await drawFrame(i);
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
                        ? `GPU ${latestPasses.reduce((sum, pass) => sum + pass.ms, 0).toFixed(2)}ms (${latestPasses.length} passes)`
                        : 'GPU n/a'
                    : 'GPU n/a (no timestamp-query)';
                const top = latestPasses
                    ? [...latestPasses]
                          .sort((a, b) => b.ms - a.ms)
                          .slice(0, 4)
                          .map((pass) => `  ${pass.name}: ${pass.ms.toFixed(2)}ms`)
                          .join('\n')
                    : '';
                hud.value =
                    `${renderMode} · ${config.label} · ${config.asset} · ${canvas.width}×${canvas.height}\n` +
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
