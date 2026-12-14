import {
    createGLTFModel, E_ToneMappingType, PerspectiveCamera, PointLight, Scene,
} from '@we3d';
import { createClusterDiagnostics } from './sponzaDiagnostics';

let diagnostics: ReturnType<typeof createClusterDiagnostics> | undefined;

async function renderWithoutSync(scene: Scene) {
    diagnostics?.beginFrame();
    scene.clock.update();
    await scene.onBeforeUpdate();
    await scene.update();
    scene.render();
    await scene.renderToSurface();
    await scene.cleanUp();
}

type Vector = [number, number, number];
const params = new URLSearchParams(location.search);
const mode = document.querySelector<HTMLSelectElement>('#mode')!;
const materialSelect = document.querySelector<HTMLSelectElement>('#material')!;
const count = document.querySelector<HTMLSelectElement>('#count')!;
const range = document.querySelector<HTMLInputElement>('#range')!;
const animate = document.querySelector<HTMLButtonElement>('#animate')!;
const fullscreenButton = document.querySelector<HTMLButtonElement>('#fullscreen')!;
const diagToggle = document.querySelector<HTMLButtonElement>('#diagToggle')!;
const status = document.querySelector<HTMLOutputElement>('#status')!;
const diag = document.querySelector<HTMLElement>('#diag')!;
const renderMode = params.get('mode') === 'forwardRender' ? 'forwardRender' : 'clusteredForward';
const materialMode = params.get('materialMode') === 'minimalClusteredPbr' ? 'minimalClusteredPbr' : 'gltfPbr';
const lightCount = Number([...count.options].find((option) => option.value === params.get('count'))?.value ?? 16);
const requestedRange = Number(params.get('range') ?? 2);
const lightRange = requestedRange >= 0.1 && requestedRange <= 5 ? requestedRange : 2;
const fullscreen = params.get('fullscreen') === '1';
document.body.classList.toggle('sponza-fullscreen', fullscreen);
fullscreenButton.textContent = fullscreen ? '退出全屏' : '全屏';
mode.value = renderMode;
materialSelect.value = materialMode;
count.value = String(lightCount);
range.value = String(lightRange);
const writeParams = (nextFullscreen = fullscreen) => {
    const search = new URLSearchParams({
        mode: mode.value,
        materialMode: materialSelect.value,
        count: count.value,
        range: range.value,
    });
    if (nextFullscreen) search.set('fullscreen', '1');
    location.search = search.toString();
};
const reload = () => {
    if (!range.reportValidity()) return;
    writeParams();
};
mode.onchange = reload;
materialSelect.onchange = reload;
count.onchange = reload;
range.onchange = reload;
fullscreenButton.onclick = () => writeParams(!fullscreen);

let seed = 14821;
function randomBetween(min: number, max: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return min + (max - min) * seed / 4294967296;
}
function randomPosition(): Vector {
    return [randomBetween(-11, 10), randomBetween(0.2, 6.5), randomBetween(-4.5, 4)];
}

function createCameraMotion(canvas: HTMLCanvasElement, camera: PerspectiveCamera) {
    const keys = new Set<string>();
    const position: Vector = [0, 1.5, 0];
    let yaw = -Math.PI / 2;
    let pitch = 0;
    canvas.tabIndex = 0;
    canvas.addEventListener('keydown', (event) => {
        if (!['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(event.code)) return;
        keys.add(event.code);
        event.preventDefault();
    });
    canvas.addEventListener('keyup', (event) => keys.delete(event.code));
    canvas.addEventListener('blur', () => keys.clear());
    canvas.addEventListener('pointerdown', (event) => {
        canvas.focus({ preventScroll: true });
        canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', (event) => {
        if (!canvas.hasPointerCapture(event.pointerId)) return;
        yaw += event.movementX * 0.005;
        pitch = Math.max(-1.5, Math.min(1.5, pitch - event.movementY * 0.005));
    });
    return (step: number) => {
        const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
        const right = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
        const distance = 3 * step / 1000 / Math.max(1, Math.hypot(forward, right));
        position[0] += (Math.sin(yaw) * forward + Math.cos(yaw) * right) * distance;
        position[2] += (-Math.cos(yaw) * forward + Math.sin(yaw) * right) * distance;
        camera.Position = position;
        camera.LookAt = [
            position[0] + Math.sin(yaw) * Math.cos(pitch),
            position[1] + Math.sin(pitch),
            position[2] - Math.cos(yaw) * Math.cos(pitch),
        ];
    };
}

try {
    const scene = new Scene({
        canvas: 'render',
        renderMode,
        useDevicePixelRatio: false,
        toneMapping: E_ToneMappingType.linear,
        backgroudColor: [0, 0, 0, 1],
    });
    await scene.init();
    scene.device.addEventListener('uncapturederror', ({ error }) => {
        status.value = error.message;
        console.error(error.message);
    });
    const camera = new PerspectiveCamera({
        fov: Math.PI / 2, aspect: scene.aspect, near: 0.2, far: 100,
        position: [0, 1.5, 0], lookAt: [-1, 1.5, 0],
    });
    await scene.add(camera);
    diagnostics = createClusterDiagnostics(scene, camera, diag);
    let diagnosticsEnabled = true;
    diagToggle.onclick = () => {
        diagnosticsEnabled = !diagnosticsEnabled;
        diagnostics?.setEnabled(diagnosticsEnabled);
        diagToggle.textContent = diagnosticsEnabled ? '关闭数据输出' : '开启数据输出';
    };
    const moveCamera = createCameraMotion(scene.canvas, camera);
    scene.cameraManager.toneMappingDCG.setToneMappingExposure(3);
    scene.lightsManager.ambientLight.Color = [1, 1, 1];
    scene.lightsManager.ambientLight.Intensity = 0.002;
    const model = await createGLTFModel({
        scene, url: '/models/gltf/toji-sponza/sponza.glb', materialMode,
    });
    await scene.add(model);

    const anchorPositions: Vector[] = [[8.95, 1.25, -3.55], [8.95, 1.25, 3.2], [-9.65, 1.25, -3.55], [-9.65, 1.25, 3.2]];
    const lights: { light: PointLight; position: Vector; velocity: Vector; target: Vector; remaining: number }[] = [];
    for (let i = 0; i < lightCount; i++) {
        const position: Vector = i < 4
            ? [...anchorPositions[i]]
            : i === 4 ? [0, 1.5, 0] : randomPosition();
        const color: Vector = i < 2 ? [1, 0.2, 0.2] : i < 4 ? [0.2, 0.2, 1] : i === 4
            ? [1, 1, 1] : [randomBetween(0.1, 1), randomBetween(0.1, 1), randomBetween(0.1, 1)];
        const light = new PointLight({
            position, color, intensity: i < 5 ? 5 : 1,
            distance: i < 4 ? 4 : i === 4 ? 5 : lightRange, shadow: false,
        });
        await scene.add(light);
        lights.push({ light, position, velocity: [0, 0, 0], target: [0, 0, 0], remaining: 0 });
    }
    let moving = false;
    let time = 0;
    function advanceLights(step: number) {
        time += step;
        for (const [i, entry] of lights.entries()) {
            if (i < 4) {
                entry.position[1] = 1.25 + Math.sin((time + i * 250) / 500) * 0.25;
            } else {
                entry.remaining -= step;
                if (entry.remaining <= 0) {
                    entry.remaining = randomBetween(500, 2000);
                    entry.target = randomPosition();
                }
                for (const axis of [0, 1, 2] as const) {
                    entry.velocity[axis] += (entry.target[axis] - entry.position[axis]) * 0.000005 * step;
                }
                const scale = 0.05 / Math.max(0.05, Math.hypot(...entry.velocity));
                for (const axis of [0, 1, 2] as const) {
                    entry.velocity[axis] *= scale;
                    entry.position[axis] += entry.velocity[axis] * step / (1000 / 60);
                }
            }
            entry.light.Position = entry.position;
        }
    }

    scene.device.pushErrorScope('validation');
    await renderWithoutSync(scene);
    const validation = await scene.device.popErrorScope();
    if (validation) throw new Error(validation.message);
    status.value = `${renderMode} · ${lightCount} 盏点光 · ${scene.canvas.width}×${scene.canvas.height}`;
    animate.disabled = false;
    animate.onclick = () => {
        moving = !moving;
        animate.textContent = moving ? '暂停流动灯' : '播放流动灯';
    };
    let previous = performance.now();
    let frames = 0;
    let reportAt = previous;
    const tick = async (now: number) => {
        try {
            const step = Math.min(50, now - previous);
            moveCamera(step);
            if (moving) advanceLights(step);
            previous = now;
            await renderWithoutSync(scene);
            frames++;
            if (now - reportAt >= 1000) {
                status.value = `${renderMode} · ${lightCount} 盏点光 · ${scene.canvas.width}×${scene.canvas.height} · ${(frames * 1000 / (now - reportAt)).toFixed(1)} FPS`;
                void diagnostics?.refresh();
                reportAt = now;
                frames = 0;
            }
            requestAnimationFrame(tick);
        } catch (error) {
            status.value = String(error);
            console.error(error);
        }
    };
    requestAnimationFrame(tick);
} catch (error) {
    status.value = String(error);
    throw error;
}
