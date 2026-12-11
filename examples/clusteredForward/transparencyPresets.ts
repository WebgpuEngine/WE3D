import {
    createDefaultGltfMaterialDescription, DirectionalLight, E_ToneMappingType, FXAA,
    formatGltfMaskHex, gltfFeatureIdsToMask, GltfPBRMaterial, initScene, Mesh,
    PerspectiveCamera, PlaneGeometry, PointLight, type Scene,
} from '@we3d';
import { cameraOptions, readHDR, showCamera } from './directLights';
import { renderFrame, resizeScene } from './frame';

type Color = [number, number, number, number];
type Preset = 'depth' | 'exit' | 'cameras';
const root = document.querySelector<HTMLElement>('main')!;
const preset = root.dataset.preset as Preset;
const mode = document.querySelector<HTMLSelectElement>('#mode')!;
const action = document.querySelector<HTMLButtonElement>('#action')!;
const status = document.querySelector<HTMLOutputElement>('#status')!;
const canvas = document.querySelector<HTMLCanvasElement>('#render')!;
const preview = document.querySelector<HTMLCanvasElement>('#camera-b')!;
const profiles = {
    volume: { ior: 1.5, thickness: 0.75, attenuation: [0.72, 0.9, 0.96] },
    thin: { ior: 1.5, thickness: 0, attenuation: [1, 1, 1] },
    highIor: { ior: 2.42, thickness: 0.75, attenuation: [0.72, 0.9, 0.96] },
    clearVolume: { ior: 1.5, thickness: 0.75, attenuation: [1, 1, 1] },
} as const;
const query = new URLSearchParams(location.search);
const renderMode = query.get('mode') === 'forward' ? 'forwardRender' : 'clusteredForward';
const requestedProfile = query.get('profile');
const profile = requestedProfile && Object.hasOwn(profiles, requestedProfile)
    ? requestedProfile as keyof typeof profiles : 'volume';
const profileSelect = document.querySelector<HTMLSelectElement>('#profile');
function reload(key: string, value: string) {
    query.set(key, value);
    location.search = query.toString();
}
mode.value = renderMode;
mode.onchange = () => reload('mode', mode.value === 'forwardRender' ? 'forward' : 'clustered');
if (profileSelect) {
    profileSelect.value = profile;
    profileSelect.onchange = () => reload('profile', profileSelect.value);
}

async function plate(scene: Scene, position: [number, number, number], size: number, color: Color,
    materialKind: 'opaque' | 'blend' | 'glass' | 'volume' = 'opaque') {
    const d = createDefaultGltfMaterialDescription();
    const optical = materialKind === 'glass' || materialKind === 'volume';
    d.shadingModel = optical ? 'pbr' : 'unlit';
    d.alphaMode = materialKind === 'blend' ? 'BLEND' : 'OPAQUE';
    Object.assign(d.pbrMetallicRoughness, { baseColorFactor: color, metallicFactor: 0, roughnessFactor: 0.36 });
    if (optical) {
        d.extensions.KHR_materials_transmission = { transmissionFactor: 1 };
        d.extensions.KHR_materials_ior = {
            ior: materialKind === 'volume' ? profiles[profile].ior : 1.5, compatibilityMode: false,
        };
        d.featureIds.push('ext.transmission', 'ext.ior');
    }
    if (materialKind === 'volume') {
        d.extensions.KHR_materials_volume = {
            thicknessFactor: profiles[profile].thickness, attenuationDistance: 1.45,
            attenuationColor: [...profiles[profile].attenuation],
        };
        d.featureIds.push('ext.volume');
    }
    d.featureMask = formatGltfMaskHex(gltfFeatureIdsToMask(d.featureIds));
    return await scene.add(new Mesh({
        position,
        material: new GltfPBRMaterial({ description: d }),
        attributes: { geometry: new PlaneGeometry({ width: size, height: size }) },
    }));
}

async function addBackdrop(scene: Scene) {
    await plate(scene, [0, 0, -1.4], 3.7, [0.12, 0.27, 0.48, 1]);
    for (const [x, color] of [[-0.8, [0.8, 0.33, 0.09, 1]], [0.8, [0.12, 0.7, 0.3, 1]]] as const) {
        await plate(scene, [x, 0, -1.35], 0.84, [...color]);
    }
}

function getHDR(scene: Scene, camera: PerspectiveCamera) {
    const entry = scene.cameraManager.GBufferManager.GBuffer[camera.UUID];
    return entry.clusteredForward?.GBuffer.color ?? entry.forward!.GBuffer.color;
}

function installPicking(scene: Scene, display: HTMLCanvasElement, camera?: PerspectiveCamera) {
    const output = document.querySelector<HTMLOutputElement>('#pick')!;
    const pick = scene.pickupManager.register({ action: { button: 0 }, callback: () => {} });
    let pending = Promise.resolve();
    display.addEventListener('click', (event) => {
        const rect = display.getBoundingClientRect();
        const x = Math.floor((event.clientX - rect.left) * display.width / rect.width);
        const y = Math.floor((event.clientY - rect.top) * display.height / rect.height);
        pending = pending.then(async () => {
            const result = await pick.getTargetID(x, y, camera?.UUID);
            const label = camera ? 'B' : 'A';
            output.value = result && result.nodeID
                ? `${label} · 节点 ${result.nodeID} · 实例 ${result.instanceID} · 场景层 ${result.stageID}`
                : `${label} · 未命中物体`;
        }).catch((error) => { output.value = String(error); });
    });
}

try {
    const scene = await initScene({
        runImmediately: true,
        initConfig: { canvas: canvas.id, renderMode, useDevicePixelRatio: false,
            toneMapping: E_ToneMappingType.linear, backgroudColor: [0.015, 0.018, 0.024, 1] },
    });
    scene.lightsManager.ambientLight.Intensity = 0;
    const a = new PerspectiveCamera({ ...cameraOptions, position: [0, 0, 3], lookAt: [0, 0, 0], enablePicking: true });
    await scene.add(a);
    let state = 0;
    let update: () => void | Promise<void> = () => {};
    let describe: () => string | Promise<string>;
    await addBackdrop(scene);

    if (preset === 'depth') {
        const glass = await plate(scene, [-0.15, 0.1, 0], 1.5, [0.95, 0.9, 0.82, 1], 'glass');
        const green = await plate(scene, [0.22, -0.16, 0.14], 0.94, [0.1, 0.85, 0.26, 0.45], 'blend');
        await plate(scene, [0.45, 0.08, -0.24], 0.94, [0.8, 0.14, 0.24, 0.55], 'blend');
        const blocker = await plate(scene, [-0.5, 0.25, 0.46], 0.39, [0.85, 0.8, 0.25, 1]);
        update = () => {
            state = (state + 1) % 3;
            green.Position = [0.22, -0.16, state === 1 ? -0.52 : 0.14];
            glass.Visible = state !== 2;
            blocker.Visible = state !== 2;
        };
        describe = () => `${['玻璃、混排与前景遮挡', '绿色 BLEND 改到玻璃后方', '纯 BLEND'][state]} · 快照 ${scene.cameraManager.getTransmissionBackdrop(a.UUID) ? '已生成' : '未生成'}`;
    } else if (preset === 'exit') {
        const slab = await plate(scene, [0, 0, 0], 1.45, [0.94, 0.94, 0.94, 1], 'volume');
        const light = new PointLight({ position: [0, 0, -0.92], distance: 0.29, intensity: 2, shadow: false });
        await scene.add(light);
        update = () => {
            state = (state + 1) % 3;
            light.Intensity = state === 1 ? 0 : 2;
            slab.Position = [0, 0, state === 2 ? 0.4 : 0];
        };
        describe = async () => {
            const texture = getHDR(scene, a);
            const [rgb] = await readHDR(scene, texture, [[Math.floor(texture.width / 2), Math.floor(texture.height / 2)]]);
            const grid = scene.clusterLightManager.getFrame(a.UUID)?.grid;
            const depth = state === 2 ? 2.6 : 3;
            const indices = [depth, depth + profiles[profile].thickness].map((z) => grid?.getClusterCoordinates(texture.width / 2, texture.height / 2, z)?.index);
            return `点光 ${light.Intensity ? '开' : '关'} · 中心 HDR ${rgb.map((v) => v.toFixed(4)).join(', ')}${grid ? ` · 表面簇 ${indices[0]} → 出射簇 ${indices[1]}` : ''}`;
        };
    } else {
        preview.hidden = false;
        const b = new PerspectiveCamera({ ...cameraOptions, position: [0.58, 0, 3],
            lookAt: [0.58, 0, 0], size: { width: 320, height: 240 },
            viewport: { x: 16, y: 20, width: 288, height: 200 },
            enablePicking: true, backGroundColor: [0.08, 0.16, 0.24, 1] });
        await scene.add(b);
        installPicking(scene, preview, b);
        await plate(scene, [0.32, 0, 0], 1.46, [0.9, 0.95, 1, 1], 'glass');
        await scene.add(new DirectionalLight({ direction: [0, 0, 1], intensity: 0.5, shadow: false }));
        const fxaa = new FXAA({ scene });
        update = async () => {
            state = (state + 1) % 3;
            if (renderMode === 'clusteredForward') {
                b.size = state ? { width: 360, height: 280 } : { width: 320, height: 240 };
            }
            b.viewport = state
                ? { x: 28, y: 24, width: renderMode === 'clusteredForward' ? 300 : 280,
                    height: renderMode === 'clusteredForward' ? 230 : 200 }
                : { x: 16, y: 20, width: 288, height: 200 };
            const width = state === 2 ? 440 : 420;
            if (scene.canvas.width !== width) {
                await resizeScene(scene, width, 360);
                await scene.postProcessManager.onResize();
            } else {
                await scene.cameraManager.onResize();
            }
            fxaa.setShowEdges(Number(state === 2));
        };
        describe = async () => {
            await showCamera(scene, b, preview);
            return [a, b].map((camera, i) => {
                const snap = scene.cameraManager.getTransmissionBackdrop(camera.UUID);
                return `${i === 0 ? 'A' : 'B'} 快照 ${snap ? `${snap.width}×${snap.height} · ${snap.mipLevelCount} mip · v${snap.version}` : '无'}`;
            }).join(' / ');
        };
    }

    const draw = async () => {
        scene.device.pushErrorScope('validation');
        try {
            await renderFrame(scene);
            status.value = await describe();
        } finally {
            const error = await scene.device.popErrorScope();
            if (error) throw new Error(error.message);
        }
    };
    installPicking(scene, canvas);
    await draw();
    action.disabled = false;
    action.onclick = async () => {
        action.disabled = true;
        try { await update(); await draw(); }
        catch (error) { status.value = String(error); throw error; }
        finally { action.disabled = false; }
    };
} catch (error) {
    status.value = String(error);
    throw error;
}
