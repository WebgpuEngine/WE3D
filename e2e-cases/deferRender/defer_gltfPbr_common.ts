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
    PerspectiveCamera,
    PlaneGeometry,
    PBRMaterial,
    Scene,
    SphereGeometry,
} from '@we3d';

/**
 * S5-5 · defer gltfPbr e2e 自检公共工具。
 *
 * 每个用例：单画布 deferRender、e2e 约定 600×600、纯黑背景、固定 GLB/IBL/相机；
 * 几何 pass 之后读回 tone mapping 前 GBuffer.color 的 6 个固定 UV 探针，
 * 逐通道与硬编码的 forward(S2) 参考值按 D6 容差 ≤ max(0.002, 0.005×|S2|) 断言。
 * 断言失败用 console.error 抛出——examples.spec.ts 将 console error 视为硬失败。
 *
 * 参考值来源：2026-12-15 真实 GPU 上 parity 自检 forward 侧读回（s5_step5_parity_common.ts），
 * 修复全精度 NdotV 后 6/6 PASS；固化后不得随实现漂移。
 */

type T_RGB = readonly [number, number, number];
type T_Probe = readonly [label: string, x: number, y: number];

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

// 内联官方 Compare 示例的 sky IBL（V_EXTENSION_IBL.sky，不在 @we3d barrel 中）。
const V_SKY_IBL = {
    sh: [
        0.772506892681122, 0.805761814117432, 0.826407968997955, 0.566281080245972,
        0.643625855445862, 0.765477001667023, 0.603802680969238, 0.618325650691986,
        0.646403610706329, -0.431413054466248, -0.449885576963425, -0.469383955001831,
        -0.52562004327774, -0.525226473808289, -0.534777402877808, 0.679678678512573,
        0.684036254882813, 0.701003313064575, 0.007316626608372, 0.010126577690244,
        0.011194003745914, -0.446555912494659, -0.447769910097122, -0.45820352435112,
        -0.113710835576057, -0.104309730231762, -0.104107856750488,
    ],
    prefilteredCubeMap: '/IBL/sky/ktx1/output_ibl.ktx',
};

// D8 iridescence 用 pine_attic_2k IBL（与 s5_step6_parity_iridescence 同配置）。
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

/** 6×3 硬编码 S2(forward) 参考值，顺序同 V_PROBES。 */
const V_S2_REFERENCE: Record<string, T_RGB[]> = {
    specular: [
        [0.200928, 0.482178, 0.051025],
        [0.171631, 0.007458, 0.011833],
        [0, 0, 0],
        [0.461426, 0.004501, 0.004566],
        [0.184937, 0.026199, 0.00104],
        [0, 0, 0],
    ],
    clearcoat: [
        [0, 0, 0],
        [0.025909, 0.0513, 0.033752],
        [0.034912, 0.057831, 0.027756],
        [0.007236, 0.024124, 0.02182],
        [0, 0, 0],
        [0.041962, 0.054016, 0.013123],
    ],
    sheen: [
        [0.169189, 0.01059, 0.008804],
        [0.144165, 0.017319, 0.024139],
        [0, 0, 0],
        [0.098694, 0.024017, 0.028717],
        [0.419434, 0.952148, 0.138916],
        [0, 0, 0],
    ],
    unlit: [
        [1, 1, 1],
        [1, 1, 1],
        [1, 1, 1],
        [1, 1, 1],
        [1, 1, 1],
        [1, 1, 1],
    ],
    legacy: [
        [0.000016, 0.000011, 0.000005],
        [0.004028, 0.002909, 0.00123],
        [0.000016, 0.000011, 0.000005],
        [0.003998, 0.002888, 0.001222],
        [0.000016, 0.000011, 0.000005],
        [0.000016, 0.000011, 0.000005],
    ],
    // D8：来源 2026-12-16 真实 GPU s5_step6_parity_* forward 侧 6 探针 HDR 读回。
    anisotropy: [
        [0.220825, 0.528809, 0.060944],
        [0.023483, 0.018402, 0.018936],
        [0, 0, 0],
        [0.026474, 0.014671, 0.004307],
        [0.028244, 0.018555, 0.008286],
        [0, 0, 0],
    ],
    iridescence: [
        [0.000119, 0.000068, 0.000045],
        [0.003567, 0.001643, 0.000607],
        [0, 0, 0],
        [0.161133, 0.02153, 0.006809],
        [0.394043, 0.87793, 0.115906],
        [0, 0, 0],
    ],
};

/** identity 断言的 S2 参考（forward 侧，按非零掩码 + instanceID + shadow 对齐，不比全局 nodeID）。 */
const V_S2_IDENTITY = {
    mask: [true, true, false, true, true, false],
    instance: [0, 0, 0, 0, 0, 0],
    shadow: [26214, 26214, 0, 26214, 26214, 0],
};

function tolerance(reference: number): number {
    return Math.max(V_TOLERANCE_FLOOR, V_TOLERANCE_RATIO * Math.abs(reference));
}

function decodeHalf(bits: number): number {
    const exponent = (bits >> 10) & 31;
    const fraction = (bits & 1023) / 1024;
    return (
        (bits & 0x8000 ? -1 : 1) *
        (exponent === 31
            ? NaN
            : exponent
              ? (1 + fraction) * 2 ** (exponent - 15)
              : fraction * 2 ** -14)
    );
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

async function readHDR(
    scene: Scene,
    texture: GPUTexture,
    points: readonly (readonly [number, number])[],
) {
    const bytes = await readBuffer(scene.device, points.length * 256, (encoder, target) => {
        for (const [index, [x, y]] of points.entries()) {
            encoder.copyTextureToBuffer(
                { texture, origin: [x, y, 0] },
                { buffer: target, offset: index * 256 },
                [1, 1],
            );
        }
    });
    return points.map(
        (_, index) =>
            Array.from(new Uint16Array(bytes, index * 256, 3), decodeHalf) as unknown as T_RGB,
    );
}

async function readU32(
    scene: Scene,
    texture: GPUTexture,
    points: readonly (readonly [number, number])[],
) {
    const bytes = await readBuffer(scene.device, points.length * 256, (encoder, target) => {
        for (const [index, [x, y]] of points.entries()) {
            encoder.copyTextureToBuffer(
                { texture, origin: [x, y, 0] },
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

async function createScene(): Promise<Scene> {
    // runImmediately:true 阻止 initScene 在相机加入前启动 rAF；setup 完成后再显式 scene.run()。
    const scene = await initScene({
        initConfig: {
            canvas: 'render',
            renderMode: 'deferRender',
            useDevicePixelRatio: false,
            toneMapping: E_ToneMappingType.linear,
            backgroudColor: [0, 0, 0, 1],
        },
        runImmediately: true,
    });
    (scene as unknown as { gltfPbrIblIntensity: number }).gltfPbrIblIntensity = 1;
    return scene;
}

async function settleFrames(scene: Scene, frames = 4): Promise<void> {
    for (let i = 0; i < frames; i++) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
    await scene.device.queue.onSubmittedWorkDone();
}

async function addCamera(scene: Scene, cameraZ = 2.4, cameraY = 0): Promise<PerspectiveCamera> {
    const camera = new PerspectiveCamera({
        fov: (2 * Math.PI) / 7,
        aspect: scene.aspect,
        near: 0.01,
        far: 100,
        position: [0, cameraY, cameraZ],
        lookAt: [0, cameraY, 0],
    });
    await scene.add(camera);
    return camera;
}

async function addSkyIbl(scene: Scene): Promise<void> {
    const ibl = new IBL(scene, { enable: true, ibl: V_SKY_IBL, shAlreadyPreMultiplyConst: true });
    await ibl.init();
}

async function addPineIbl(scene: Scene): Promise<void> {
    const ibl = new IBL(scene, { enable: true, ibl: V_PINE_IBL, shAlreadyPreMultiplyConst: true });
    await ibl.init();
}

async function addCompareModel(scene: Scene, modelName: string): Promise<void> {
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
    await scene.add(
        new Mesh({
            material: new GltfPBRMaterial({ description }),
            attributes: { geometry: new PlaneGeometry({ width: 2.6, height: 2.6 }) },
        }),
    );
}

async function addLegacyMesh(scene: Scene): Promise<void> {
    await scene.add(new DirectionalLight({ direction: [0, 1, 0], intensity: 1, color: [1, 1, 1] }));
    await scene.add(new AmbientLight({ color: [1, 1, 1], intensity: 0.000016 }));
    await scene.add(
        new Mesh({
            material: new PBRMaterial({
                textures: {
                    albedo: { value: [1.0, 0.71, 0.29] },
                    metallic: { value: 0.91 },
                    roughness: { value: 0.31 },
                },
            }),
            attributes: { geometry: new SphereGeometry({ widthSegments: 64, heightSegments: 64 }) },
        }),
    );
}

/** 读 tone mapping 前 GBuffer.color（同 parity hdrTexture）。 */
function hdrTexture(scene: Scene, camera: PerspectiveCamera): GPUTexture {
    const buffers = scene.cameraManager.GBufferManager.GBuffer[camera.UUID] as any;
    const texture = buffers.forward?.GBuffer?.color ?? buffers.forward?.color ?? buffers.color;
    if (!texture) throw new Error('GBuffer HDR texture unavailable');
    return texture as GPUTexture;
}

function fail(message: string): void {
    // examples.spec.ts 把 console error 视为硬失败。
    console.error(`[S5-5-e2e] FAIL ${message}`);
}

async function runCase(
    caseName: string,
    setup: (scene: Scene) => Promise<PerspectiveCamera>,
): Promise<void> {
    const scene = await createScene();
    const camera = await setup(scene);
    scene.run();
    await settleFrames(scene);
    const points = probePixels();
    const got = await readHDR(scene, hdrTexture(scene, camera), points);
    const reference = V_S2_REFERENCE[caseName];
    let maxDelta = 0;
    let maxTol = 0;
    let passed = 0;
    for (const [index, ref] of reference.entries()) {
        const candidate = got[index] ?? [NaN, NaN, NaN];
        let probeOk = true;
        for (let channel = 0; channel < 3; channel++) {
            const delta = Math.abs(ref[channel] - candidate[channel]);
            const tol = tolerance(ref[channel]);
            maxDelta = Math.max(maxDelta, delta);
            maxTol = Math.max(maxTol, tol);
            probeOk &&= Number.isFinite(delta) && delta <= tol;
        }
        if (probeOk) passed++;
    }
    const ok = passed === reference.length;
    if (!ok) {
        fail(
            `${caseName} parity maxDelta=${maxDelta.toFixed(4)} tol=${maxTol.toFixed(4)} probes=${passed}/${reference.length}`,
        );
    } else {
        console.log(
            `[S5-5-e2e] PASS ${caseName} parity maxDelta=${maxDelta.toFixed(4)} tol=${maxTol.toFixed(4)} probes=${passed}/${reference.length}`,
        );
    }
    // identity 断言并入：与 specular 用例同场景，读回 id / shadow 与 S2 参考对齐。
    if (caseName === 'specular') {
        const idTexture = scene.cameraManager.getGBufferTextureByUUID(
            camera.UUID,
            E_GBufferNames.id,
        );
        const pbrTexture = scene.cameraManager.getGBufferTextureByUUID(
            camera.UUID,
            E_GBufferNames.pbr,
        );
        const [id, shadow] = await Promise.all([
            readU32(scene, idTexture, points),
            readU32(scene, pbrTexture, points),
        ]);
        const maskOk = id.every((v, i) => (v !== 0) === V_S2_IDENTITY.mask[i]);
        const instanceOk = id.every((v, i) => (v & 0x3fff) === V_S2_IDENTITY.instance[i]);
        const shadowOk = shadow.every((v, i) => v === V_S2_IDENTITY.shadow[i]);
        if (!(maskOk && instanceOk && shadowOk)) {
            fail(`identity mask=${maskOk} instance=${instanceOk} shadow=${shadowOk}`);
        } else {
            console.log('[S5-5-e2e] PASS identity mask/instance/shadow exact');
        }
    }
    (scene as unknown as { flags: { realTimeRender: boolean } }).flags.realTimeRender = false;
}

export function runSpecularCase(): Promise<void> {
    return runCase('specular', async (scene) => {
        await addSkyIbl(scene);
        await addCompareModel(scene, 'CompareSpecular');
        return addCamera(scene, 2.4);
    });
}

export function runClearcoatCase(): Promise<void> {
    return runCase('clearcoat', async (scene) => {
        await addSkyIbl(scene);
        await addCompareModel(scene, 'CompareClearcoat');
        return addCamera(scene, 3.8);
    });
}

export function runSheenCase(): Promise<void> {
    return runCase('sheen', async (scene) => {
        await addSkyIbl(scene);
        await addCompareModel(scene, 'CompareSheen');
        return addCamera(scene, 2.4);
    });
}

export function runUnlitCase(): Promise<void> {
    return runCase('unlit', async (scene) => {
        await addSkyIbl(scene);
        await addUnlitMesh(scene);
        return addCamera(scene, 2.4);
    });
}

export function runLegacyCase(): Promise<void> {
    return runCase('legacy', async (scene) => {
        await addLegacyMesh(scene);
        return addCamera(scene, 3);
    });
}

export function runAnisotropyCase(): Promise<void> {
    return runCase('anisotropy', async (scene) => {
        await addSkyIbl(scene);
        await addCompareModel(scene, 'CompareAnisotropy');
        return addCamera(scene, 2.4, 0.5);
    });
}

export function runIridescenceCase(): Promise<void> {
    return runCase('iridescence', async (scene) => {
        await addPineIbl(scene);
        await addCompareModel(scene, 'CompareIridescence');
        return addCamera(scene, 2.4);
    });
}
