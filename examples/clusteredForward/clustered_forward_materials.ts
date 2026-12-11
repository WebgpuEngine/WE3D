import {
    createDefaultGltfMaterialDescription,
    DirectionalLight,
    E_renderPassName,
    E_ToneMappingType,
    formatGltfMaskHex,
    gltfFeatureIdsToMask,
    GltfPBRMaterial,
    IBL,
    initScene,
    Mesh,
    PerspectiveCamera,
    PlaneGeometry,
    PointLight,
    SphereGeometry,
    type IV_Pickup,
    type Scene,
} from '@we3d';
import { cameraOptions, readHDR } from './directLights';
import { renderFrame } from './frame';

const presetInfo = {
    coverage: '上排三个色块的 alpha 依次为 0.49、0.50、0.51，阈值为 0.50。第一个位置露出蓝底，其余两个保留。下排从左到右为镜像 unlit、普通 unlit 和双面背面。',
    ibl: '从左到右依次为基准 MR、clearcoat、clearcoat + sheen。环境光照采用固定的 sky 资源。',
    mixed: '材质和镜头沿用「仅 IBL」，加入有限范围的暖色点光和冷色方向光。两侧高光和漫反射应同步变化。',
    shadow: '第二帧移除表头的无阴影点光，对照方向光的灯表槽位、阴影层和投影绘制批次。当前 gltfPbr 全灯路径的直接光尚未应用阴影可见度。',
} as const;
type Preset = keyof typeof presetInfo;
type Description = ReturnType<typeof createDefaultGltfMaterialDescription>;
type Probe = readonly [label: string, x: number, y: number];

const selector = document.querySelector<HTMLSelectElement>('#preset')!;
const status = document.querySelector<HTMLOutputElement>('#status')!;
const requested = new URLSearchParams(location.search).get('preset');
const preset: Preset = requested && Object.hasOwn(presetInfo, requested) ? requested as Preset : 'coverage';
selector.value = preset;
selector.onchange = () => { location.search = new URLSearchParams({ preset: selector.value }).toString(); };
document.querySelector('#instructions')!.textContent = presetInfo[preset];

function makeMaterial(color: [number, number, number, number], edit?: (description: Description) => void) {
    const description = createDefaultGltfMaterialDescription();
    Object.assign(description.pbrMetallicRoughness, { baseColorFactor: color, metallicFactor: 0.15, roughnessFactor: 0.46 });
    edit?.(description);
    description.featureMask = formatGltfMaskHex(gltfFeatureIdsToMask(description.featureIds));
    return new GltfPBRMaterial({ description });
}

async function addPlate(scene: Scene, x: number, y: number, material: GltfPBRMaterial, side?: 'mirror' | 'back') {
    const mesh = new Mesh({
        material,
        attributes: { geometry: new PlaneGeometry({ width: 0.66, height: 0.66 }) },
        position: [x, y, 0.05],
        scale: [side === 'mirror' ? -1 : 1, 1, 1],
    });
    if (side === 'back') mesh.rotateY(Math.PI);
    await scene.add(mesh);
}

async function addCoverage(scene: Scene): Promise<Probe[]> {
    const background = makeMaterial([0.04, 0.22, 0.7, 1], (description) => { description.shadingModel = 'unlit'; });
    for (const [index, alpha] of [0.49, 0.5, 0.51].entries()) {
        const x = (index - 1) * 0.85;
        await addPlate(scene, x, 0.58, background);
        const foreground = new Mesh({
            attributes: { geometry: new PlaneGeometry({ width: 0.54, height: 0.54 }) },
            position: [x, 0.58, 0.14],
            material: makeMaterial([0.82, 0.21, 0.05, alpha], (description) => {
                description.alphaMode = 'MASK';
                description.alphaCutoff = 0.5;
                description.featureIds.push('core.alphaMask');
            }),
        });
        await scene.add(foreground);
    }
    const unlit = makeMaterial([0.07, 0.64, 0.32, 1], (description) => {
        description.shadingModel = 'unlit';
        description.featureIds.push('ext.unlit');
    });
    await addPlate(scene, -0.85, -0.52, unlit, 'mirror');
    await addPlate(scene, 0, -0.52, unlit);
    await addPlate(scene, 0.85, -0.52, makeMaterial([0.46, 0.21, 0.75, 1], (description) => {
        description.doubleSided = true;
        description.featureIds.push('core.doubleSided');
    }), 'back');
    return [['α 0.49', 103, 135], ['α 0.50', 210, 135], ['α 0.51', 317, 135], ['镜像 unlit', 105, 275], ['普通 unlit', 210, 275], ['双面背面', 315, 275]];
}

async function addEnvironment(scene: Scene): Promise<Probe[]> {
    const ibl = new IBL(scene, {
        enable: true,
        ibl: {
            sh: [
                0.77250689, 0.80576181, 0.82640797, 0.56628108, 0.64362586, 0.76547700,
                0.60380268, 0.61832565, 0.64640361, -0.43141305, -0.44988558, -0.46938396,
                -0.52562004, -0.52522647, -0.53477740, 0.67967868, 0.68403625, 0.70100331,
                0.00731663, 0.01012658, 0.01119400, -0.44655591, -0.44776991, -0.45820352,
                -0.11371084, -0.10430973, -0.10410786,
            ],
            prefilteredCubeMap: '/IBL/sky/ktx1/output_ibl.ktx',
        },
        shAlreadyPreMultiplyConst: true,
    });
    await ibl.init();
    for (let index = 0; index < 3; index++) {
        const material = makeMaterial([0.48, 0.17, 0.09, 1], (description) => {
            if (index >= 1) {
                description.featureIds.push('ext.clearcoat');
                description.extensions.KHR_materials_clearcoat = { clearcoatFactor: 1, clearcoatRoughnessFactor: 0.16 };
            }
            if (index === 2) {
                description.featureIds.push('ext.sheen');
                description.extensions.KHR_materials_sheen = { sheenColorFactor: [0.48, 0.24, 0.13], sheenRoughnessFactor: 0.72 };
            }
        });
        await scene.add(new Mesh({
            material,
            attributes: { geometry: new SphereGeometry({ radius: 0.4, widthSegments: 48, heightSegments: 32 }) },
            position: [(index - 1) * 0.95, 0, 0],
        }));
    }
    if (preset === 'mixed') {
        await scene.add(new PointLight({ position: [-0.78, 0.42, 0.68], distance: 1.45, intensity: 4, color: [1, 0.48, 0.22], shadow: false }));
        await scene.add(new DirectionalLight({ direction: [0, 0, 1], intensity: 0.45, color: [0.55, 0.75, 1], shadow: false }));
    }
    return [['MR', 95, 205], ['clearcoat', 210, 205], ['clearcoat + sheen', 346, 194]];
}

async function addShadowScene(scene: Scene) {
    const leading = new PointLight({ position: [-0.7, 0.25, 0.4], distance: 0.9, intensity: 0, shadow: false });
    const shadow = new DirectionalLight({ direction: [-0.6, 0.45, 1], intensity: 1.3, shadow: true });
    await scene.add(leading);
    await scene.add(shadow);
    await scene.add(new Mesh({
        attributes: { geometry: new PlaneGeometry({ width: 2.5, height: 2.5 }) },
        material: makeMaterial([0.56, 0.56, 0.56, 1]),
        shadow: { accept: true, generate: false },
    }));
    await scene.add(new Mesh({
        attributes: { geometry: new SphereGeometry({ radius: 0.36, widthSegments: 48, heightSegments: 32 }) },
        material: makeMaterial([0.22, 0.43, 0.64, 1]),
        position: [-0.28, 0.12, 0.48],
        shadow: { accept: true, generate: true },
    }));
    const snapshot = () => {
        const slot = scene.lightsManager.list.indexOf(shadow);
        const record = new DataView(scene.lightsManager.frameLightTable, 32 + slot * 112, 112);
        return [slot, record.getUint32(84, true), record.getInt32(92, true)] as const;
    };
    await renderFrame(scene);
    const before = snapshot();
    scene.remove(leading);
    await renderFrame(scene);
    const after = snapshot();
    if (before[0] !== 1 || after[0] !== 0 || before[1] !== after[1] || before[2] !== after[2] || after[2] < 0) {
        throw new Error('方向光槽位变更后的灯 ID 或阴影层不匹配');
    }
    const batches = Object.values(scene.renderManager.RC[E_renderPassName.shadowmapOpaque])
        .reduce((count, queue) => count + queue.size, 0);
    return { probes: [['受光面左', 83, 255], ['球体中心', 163, 188], ['受光面右', 285, 235]] as Probe[], details: `方向光槽位 ${before[0]} → ${after[0]}，阴影层 ${before[2]} → ${after[2]}，阴影绘制 ${batches} 批` };
}

function enableCanvasPicking(scene: Scene) {
    const canvas = scene.canvas;
    const output = document.querySelector<HTMLOutputElement>(`#${canvas.id}-pick`)!;
    const options: IV_Pickup = {
        action: { button: 0, onEvent: 'up' },
        callback: (target) => {
            if (!target || target.nodeID === 0) {
                output.value = '未命中物体';
                return;
            }
            output.value = `节点 ID ${target.nodeID} · 实例 ID ${target.instanceID} · 场景层 ID ${target.stageID}`;
        },
    };
    const pickup = scene.pickupManager.register(options);
    let pending = Promise.resolve();
    canvas.addEventListener('pointerup', (event) => {
        if (event.button !== 0) return;
        const rect = canvas.getBoundingClientRect();
        const x = Math.floor((event.clientX - rect.left) * canvas.width / rect.width);
        const y = Math.floor((event.clientY - rect.top) * canvas.height / rect.height);
        pending = pending.then(async () => {
            const target = await pickup.getTargetID(x, y);
            options.callback(target);
        }).catch((error) => {
            output.value = `拾取失败 · ${String(error)}`;
        });
    });
}

async function render(canvas: string, renderMode: 'forwardRender' | 'clusteredForward') {
    const scene = await initScene({
        runImmediately: true,
        initConfig: { canvas, renderMode, useDevicePixelRatio: false, toneMapping: E_ToneMappingType.linear, backgroudColor: [0, 0, 0, 1] },
    });
    scene.device.addEventListener('uncapturederror', ({ error }) => { status.value = error.message; });
    scene.device.pushErrorScope('validation');
    try {
        scene.lightsManager.ambientLight.Intensity = 0;
        const camera = new PerspectiveCamera({
            ...cameraOptions, position: [0, 0, 3], lookAt: [0, 0, 0], enablePicking: true,
        });
        await scene.add(camera);
        let probes: Probe[];
        let details = '';
        if (preset === 'shadow') {
            ({ probes, details } = await addShadowScene(scene));
        } else {
            if (preset === 'coverage') {
                await scene.add(new DirectionalLight({ direction: [0, 0, 1], intensity: 1.4, shadow: false }));
                probes = await addCoverage(scene);
            } else {
                probes = await addEnvironment(scene);
            }
            await renderFrame(scene);
        }
        const buffers = scene.cameraManager.GBufferManager.GBuffer[camera.UUID];
        const hdr = buffers.clusteredForward?.GBuffer.color ?? buffers.forward!.GBuffer.color;
        const rgb = await readHDR(scene, hdr, probes.map(([, x, y]) => [x, y]));
        enableCanvasPicking(scene);
        return { probes, rgb, details };
    } finally {
        const validation = await scene.device.popErrorScope();
        if (validation) throw new Error(validation.message);
    }
}

try {
    const forward = await render('forward', 'forwardRender');
    const clustered = await render('clustered', 'clusteredForward');
    let passed = true;
    for (const [index, [label, x, y]] of forward.probes.entries()) {
        const reference = forward.rgb[index];
        const candidate = clustered.rgb[index];
        passed &&= reference.every((value, channel) => Number.isFinite(value) && Number.isFinite(candidate[channel])
            && Math.abs(value - candidate[channel]) <= Math.max(0.002, 0.005 * Math.abs(value)));
        const row = document.createElement('li');
        const format = (rgb: number[]) => rgb.map((value) => value.toFixed(4)).join(', ');
        row.textContent = `${label} (${x}, ${y}) · S2 [${format(reference)}] / S3 [${format(candidate)}]`;
        document.querySelector('#probes')!.append(row);
    }
    status.value = passed ? '当前版本的 HDR 探针符合容差' : '当前版本的 HDR 探针超出容差';
    if (forward.details) status.value += ` · S2 ${forward.details} · S3 ${clustered.details}`;
} catch (error) {
    status.value = String(error);
    throw error;
}
