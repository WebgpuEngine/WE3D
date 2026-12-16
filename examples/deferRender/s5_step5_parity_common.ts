import {
    AmbientLight,
    createDefaultGltfMaterialDescription,
    createGLTFModel,
    DirectionalLight,
    E_GBufferNames,
    E_ToneMappingType,
    GltfPBRMaterial,
    IBL,
    initScene,
    Mesh,
    PBRMaterial,
    PerspectiveCamera,
    PlaneGeometry,
    Scene,
    SphereGeometry,
} from '@we3d';
import { V_EXTENSION_IBL } from '../gltfPbr/extensions/ext_helper';

type T_RenderMode = 'forwardRender' | 'deferRender';
type T_Probe = readonly [label: string, x: number, y: number];
type T_RGB = readonly [number, number, number];

// S5-5：长期采用 e2e 约定尺寸（与 playwright.config.ts 的 viewport 600×600 一致）。
const V_WIDTH = 600;
const V_HEIGHT = 600;
const V_PROBES: T_Probe[] = [
    ['left', 0.36, 0.5],
    ['left-up', 0.42, 0.4],
    ['center', 0.5, 0.5],
    ['right-up', 0.58, 0.4],
    ['right', 0.64, 0.5],
    ['bottom', 0.5, 0.62],
];
const V_TOLERANCE_FLOOR = 0.002;
const V_TOLERANCE_RATIO = 0.005;

export function printSummary(name: string, ok: boolean): void {
    console.log(
        `[S5-5] SUMMARY ${name} ${ok ? '1/1 PASS' : '0/1 FAIL'} · ` +
        `D6 tolerance ≤ max(${V_TOLERANCE_FLOOR}, ${V_TOLERANCE_RATIO}×|S2|)`,
    );
}

function tolerance(reference: number): number {
    return Math.max(V_TOLERANCE_FLOOR, V_TOLERANCE_RATIO * Math.abs(reference));
}

function decodeHalf(bits: number): number {
    const exponent = (bits >> 10) & 31;
    const fraction = (bits & 1023) / 1024;
    return (bits & 0x8000 ? -1 : 1) *
        (exponent === 31 ? NaN : exponent ? (1 + fraction) * 2 ** (exponent - 15) : fraction * 2 ** -14);
}

async function readBuffer(
    device: GPUDevice,
    size: number,
    copy: (encoder: GPUCommandEncoder, target: GPUBuffer) => void,
): Promise<ArrayBuffer> {
    const target = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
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

async function readHDR(scene: Scene, texture: GPUTexture, points: readonly (readonly [number, number])[]) {
    const bytes = await readBuffer(scene.device, points.length * 256, (encoder, target) => {
        for (const [index, [x, y]] of points.entries()) {
            encoder.copyTextureToBuffer(
                { texture, origin: [Math.floor(x), Math.floor(y), 0] },
                { buffer: target, offset: index * 256 },
                [1, 1],
            );
        }
    });
    return points.map((_, index) =>
        Array.from(new Uint16Array(bytes, index * 256, 3), decodeHalf) as unknown as T_RGB);
}

async function readU32(scene: Scene, texture: GPUTexture, points: readonly (readonly [number, number])[]) {
    const bytes = await readBuffer(scene.device, points.length * 256, (encoder, target) => {
        for (const [index, [x, y]] of points.entries()) {
            encoder.copyTextureToBuffer(
                { texture, origin: [Math.floor(x), Math.floor(y), 0] },
                { buffer: target, offset: index * 256 },
                [1, 1],
            );
        }
    });
    return points.map((_, index) => new Uint32Array(bytes, index * 256, 1)[0]);
}

function probePixels(): [number, number][] {
    return V_PROBES.map(([, x, y]) => [Math.floor(x * V_WIDTH), Math.floor(y * V_HEIGHT)]);
}

let caseCounter = 0;

async function createScene(mode: T_RenderMode): Promise<{ scene: Scene; canvas: HTMLCanvasElement }> {
    const canvas = document.createElement('canvas');
    canvas.id = `s55-case-${caseCounter++}`;
    canvas.width = V_WIDTH;
    canvas.height = V_HEIGHT;
    canvas.dataset.mode = mode;
    canvas.title = mode;
    canvas.style.cssText = `display:block;width:${V_WIDTH}px;height:${V_HEIGHT}px;background:#000`;
    const wrapper = document.createElement('div');
    wrapper.style.cssText = 'display:inline-block;margin:4px 12px 4px 0;vertical-align:top;text-align:center';
    const label = document.createElement('div');
    label.textContent = mode === 'forwardRender' ? 'S2 · forwardRender（基准）' : 'S5 · deferRender（候选）';
    label.style.cssText = 'font:12px/1.5 sans-serif;color:#b9c2cf;margin-bottom:4px';
    wrapper.append(label, canvas);
    document.body.append(wrapper);
    // runImmediately:true 阻止 initScene 在相机加入前启动 rAF（surface 会报「没有默认相机」）；
    // 等 setup 完成、相机就绪后再由 runCase 显式调用 scene.run()。
    const scene = await initScene({
        initConfig: {
            canvas: canvas.id,
            renderMode: mode,
            useDevicePixelRatio: false,
            toneMapping: E_ToneMappingType.linear,
            backgroudColor: [0, 0, 0, 1],
        },
        runImmediately: true,
    });
    (scene as unknown as { gltfPbrIblIntensity: number }).gltfPbrIblIntensity = 1;
    return { scene, canvas };
}

async function settleFrames(scene: Scene, frames = 4): Promise<void> {
    for (let i = 0; i < frames; i++) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
    await scene.device.queue.onSubmittedWorkDone();
}

function pauseScene(scene: Scene): void {
    (scene as unknown as { flags: { realTimeRender: boolean } }).flags.realTimeRender = false;
}

export async function addCamera(
    scene: Scene,
    cameraZ = 2.4,
    cameraY = 0,
    enableOrbit = false,
): Promise<PerspectiveCamera> {
    const camera = new PerspectiveCamera({
        fov: (2 * Math.PI) / 7,
        aspect: scene.aspect,
        near: 0.01,
        far: 100,
        position: [0, cameraY, cameraZ],
        lookAt: [0, cameraY, 0],
        controlType: enableOrbit ? 'orbit' : undefined,
    });
    await scene.add(camera);
    return camera;
}

export async function addSkyIbl(scene: Scene): Promise<void> {
    const ibl = new IBL(scene, {
        enable: true,
        ibl: V_EXTENSION_IBL.sky,
        shAlreadyPreMultiplyConst: true,
    });
    await ibl.init();
}

/** S5-6：iridescence 官方 e2e 使用 pine_attic_2k IBL，parity 示例必须同配置。 */
export async function addPineIbl(scene: Scene): Promise<void> {
    const ibl = new IBL(scene, {
        enable: true,
        ibl: V_EXTENSION_IBL.pine_attic_2k,
        shAlreadyPreMultiplyConst: true,
    });
    await ibl.init();
}

export async function addCompareModel(scene: Scene, modelName: string): Promise<void> {
    const gltf = await createGLTFModel({
        scene,
        url: `/models/gltf/base/extensions/${modelName}/${modelName}.glb`,
        materialMode: 'gltfPbr',
    });
    await scene.add(gltf);
}

async function addUnlitMesh(scene: Scene): Promise<void> {
    const description = createDefaultGltfMaterialDescription();
    description.shadingModel = 'unlit';
    await scene.add(new Mesh({
        material: new GltfPBRMaterial({ description }),
        attributes: { geometry: new PlaneGeometry({ width: 2.6, height: 2.6 }) },
    }));
}

async function addLegacyMesh(scene: Scene): Promise<void> {
    await scene.add(new DirectionalLight({ direction: [0, 1, 0], intensity: 1, color: [1, 1, 1] }));
    await scene.add(new AmbientLight({ color: [1, 1, 1], intensity: 0.000016 }));
    await scene.add(new Mesh({
        material: new PBRMaterial({
            textures: {
                albedo: { value: [1.0, 0.71, 0.29] },
                metallic: { value: 0.91 },
                roughness: { value: 0.31 },
            },
        }),
        attributes: { geometry: new SphereGeometry({ widthSegments: 64, heightSegments: 64 }) },
    }));
}

type T_CaseResult = {
    reference: T_RGB[];
    candidate: T_RGB[];
    forward: Scene;
    defer: Scene;
    cameras: Record<T_RenderMode, PerspectiveCamera>;
    forwardCanvas: HTMLCanvasElement;
    deferCanvas: HTMLCanvasElement;
};

function hdrTexture(scene: Scene, camera: PerspectiveCamera): GPUTexture {
    const buffers = scene.cameraManager.GBufferManager.GBuffer[camera.UUID] as any;
    // 两种模式都读 tone mapping 前的几何/合成结果 GBuffer.color。
    // finalRender.color 是 toneMapping 的输出（sRGB），不能与 forward 的线性 GBuffer 直接比。
    const texture = buffers.forward?.GBuffer?.color ?? buffers.forward?.color ?? buffers.color;
    if (!texture) throw new Error('HDR 纹理不可用');
    return texture as GPUTexture;
}

async function runCase(
    setup: (scene: Scene) => Promise<PerspectiveCamera>,
): Promise<T_CaseResult> {
    const forwardEntry = await createScene('forwardRender');
    const deferEntry = await createScene('deferRender');
    const cameras = {
        forwardRender: await setup(forwardEntry.scene),
        deferRender: await setup(deferEntry.scene),
    };
    forwardEntry.scene.run();
    deferEntry.scene.run();
    await settleFrames(forwardEntry.scene);
    await settleFrames(deferEntry.scene);
    const points = probePixels();
    const reference = await readHDR(
        forwardEntry.scene,
        hdrTexture(forwardEntry.scene, cameras.forwardRender),
        points,
    );
    const candidate = await readHDR(
        deferEntry.scene,
        hdrTexture(deferEntry.scene, cameras.deferRender),
        points,
    );
    return {
        reference,
        candidate,
        forward: forwardEntry.scene,
        defer: deferEntry.scene,
        cameras,
        forwardCanvas: forwardEntry.canvas,
        deferCanvas: deferEntry.canvas,
    };
}

function finishCase(result: T_CaseResult, keepRunning = false): void {
    // S5-5 的静态自检页停止 rAF 避免持续占用 GPU；S5-6 人工复核页保持实时渲染，
    // 否则 orbit 控制器虽然收到输入，画面也不会继续更新。
    if (keepRunning) return;
    pauseScene(result.forward);
    pauseScene(result.defer);
}

function compareRGB(name: string, reference: T_RGB[], candidate: T_RGB[]): boolean {
    let maxDelta = 0;
    let maxTol = 0;
    let passed = 0;
    const failures: string[] = [];
    for (const [index, ref] of reference.entries()) {
        const got = candidate[index] ?? [NaN, NaN, NaN];
        let probeOk = true;
        for (let channel = 0; channel < 3; channel++) {
            const delta = Math.abs(ref[channel] - got[channel]);
            const tol = tolerance(ref[channel]);
            maxDelta = Math.max(maxDelta, delta);
            maxTol = Math.max(maxTol, tol);
            probeOk &&= Number.isFinite(delta) && delta <= tol;
            if (!probeOk) {
                failures.push(`${V_PROBES[index][0]} ch${channel} S2=${ref[channel].toFixed(4)} S5=${got[channel].toFixed(4)} Δ=${delta.toFixed(4)} tol=${tol.toFixed(4)}`);
            }
        }
        if (probeOk) passed++;
    }
    const ok = passed === reference.length && failures.length === 0;
    console.log(
        `[S5-5] ${ok ? 'PASS' : 'FAIL'} ${name} — ` +
        `maxΔ=${maxDelta.toFixed(4)} tol=${maxTol.toFixed(4)} probes=${passed}/${reference.length}` +
        `${failures.length ? ` · ${failures[0]}` : ''}`,
    );
    return ok;
}

async function runRgbCase(
    name: string,
    setup: (scene: Scene) => Promise<PerspectiveCamera>,
    keepRunning = false,
): Promise<boolean> {
    const result = await runCase(setup);
    const ok = compareRGB(name, result.reference, result.candidate);
    finishCase(result, keepRunning);
    return ok;
}

/** S5-6：复用 S5-5 的双场景探针对照；keepRunning=true 保留实时渲染供 orbit 控制器交互。 */
export function runParityCase(
    name: string,
    setup: (scene: Scene) => Promise<PerspectiveCamera>,
    keepRunning = false,
): Promise<boolean> {
    return runRgbCase(name, setup, keepRunning);
}

export function runCompareSpecularCase(): Promise<boolean> {
    return runRgbCase('01 CompareSpecular parity', async (scene) => {
        await addSkyIbl(scene);
        await addCompareModel(scene, 'CompareSpecular');
        return addCamera(scene);
    });
}

export function runCompareClearcoatCase(): Promise<boolean> {
    return runRgbCase('02 CompareClearcoat parity', async (scene) => {
        await addSkyIbl(scene);
        await addCompareModel(scene, 'CompareClearcoat');
        return addCamera(scene, 3.8);
    });
}

export function runCompareSheenCase(): Promise<boolean> {
    return runRgbCase('03 CompareSheen parity', async (scene) => {
        await addSkyIbl(scene);
        await addCompareModel(scene, 'CompareSheen');
        return addCamera(scene);
    });
}

export function runUnlitCase(): Promise<boolean> {
    return runRgbCase('04 unlit early-out', async (scene) => {
        await addSkyIbl(scene);
        await addUnlitMesh(scene);
        return addCamera(scene);
    });
}

export function runLegacyCase(): Promise<boolean> {
    return runRgbCase('05 legacy defer unchanged', async (scene) => {
        await addLegacyMesh(scene);
        return addCamera(scene, 3);
    });
}

// 两个 Scene 的全局 nodeID 不同，按「非零掩码 + instanceID + shadowBits」对齐。
export async function runShadowIdIdentityCase(): Promise<boolean> {
    const result = await runCase(async (scene) => {
        await addSkyIbl(scene);
        await addCompareModel(scene, 'CompareSpecular');
        return addCamera(scene);
    });
    const points = probePixels();
    const idOf = (scene: Scene, mode: T_RenderMode) => {
        const camera = result.cameras[mode];
        const texture = scene.cameraManager.getGBufferTextureByUUID(camera.UUID, E_GBufferNames.id);
        return readU32(scene, texture, points);
    };
    const shadowOf = (scene: Scene, mode: T_RenderMode) => {
        const camera = result.cameras[mode];
        const texture = scene.cameraManager.getGBufferTextureByUUID(camera.UUID, E_GBufferNames.pbr);
        return readU32(scene, texture, points);
    };
    const [s2Id, s5Id, s2Shadow, s5Shadow] = await Promise.all([
        idOf(result.forward, 'forwardRender'),
        idOf(result.defer, 'deferRender'),
        shadowOf(result.forward, 'forwardRender'),
        shadowOf(result.defer, 'deferRender'),
    ]);
    const maskOk = s2Id.every((id, i) => (id !== 0) === (s5Id[i] !== 0));
    const instanceOk = s2Id.every((id, i) => (id & 0x3fff) === (s5Id[i] & 0x3fff));
    const shadowOk = s2Shadow.every((bits, i) => bits === s5Shadow[i]);
    const ok = maskOk && instanceOk && shadowOk;
    console.log(
        `[S5-5] ${ok ? 'PASS' : 'FAIL'} 06 shadow/ID identity — ` +
        `shadow=${shadowOk ? 'exact' : 'diff'} id=${maskOk && instanceOk ? 'exact' : 'diff'}`,
    );
    finishCase(result);
    return ok;
}
