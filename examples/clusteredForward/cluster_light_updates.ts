import { PerspectiveCamera, PointLight } from '@we3d';
import { addLights, cameraOptions, createLitScene, describeProbe, readTable, showCamera } from './directLights';
import { renderFrame } from './frame';

const controls = document.querySelector<HTMLFieldSetElement>('#controls')!;
const preview = document.querySelector<HTMLCanvasElement>('#secondary')!;
const status = document.querySelector<HTMLOutputElement>('#status')!;
const backend = document.querySelector<HTMLSelectElement>('#backend')!;
const limit = document.querySelector<HTMLInputElement>('#limit')!;

try {
    const { scene, camera: a } = await createLitScene('primary', 'clusteredForward');
    const b = new PerspectiveCamera({
        ...cameraOptions, position: [0, 0, 3], lookAt: [0, 0, 0], enablePicking: true,
        size: { width: 320, height: 240 },
        viewport: { x: 16, y: 24, width: 288, height: 192 },
        backGroundColor: [0.02, 0.035, 0.05, 1],
    });
    await scene.add(b);
    const { sun, point, spot } = await addLights(scene);
    point.Position = [0, 0, 0.32];
    async function draw() {
        await renderFrame(scene);
        await showCamera(scene, b, preview);
        for (const [camera, id] of [[a, 'a'], [b, 'b']] as const) {
            const data = await readTable(scene, camera);
            const { words, overflowCount } = data;
            const x = camera.viewport ? camera.viewport.x + camera.viewport.width / 2 : 192;
            const y = camera.viewport ? camera.viewport.y + camera.viewport.height / 2 : 192;
            document.querySelector<HTMLOutputElement>(`#${id}`)!.value =
                `${scene.clusterLightManager.backend.toUpperCase()} · 帧 ${scene.clock.frame} · ${words[6]}×${words[7]}×${words[8]} · ${describeProbe(data, x, y)} · ${overflowCount} 簇溢出`;
        }
        status.value = scene.lightsManager.list.map((light, index) => `${index}: ${light.constructor.name} (${light.ID})`).join(' · ');
    }
    function change(action: () => void | Promise<void>) {
        return async () => {
            controls.disabled = true;
            try {
                await action();
                await draw();
            } catch (error) {
                status.value = String(error);
            } finally {
                controls.disabled = false;
            }
        };
    }
    const button = (id: string) => document.querySelector<HTMLButtonElement>(`#${id}`)!;
    let moved = false;
    let flipped = false;
    let resized = false;
    button('move').onclick = change(() => {
        moved = !moved;
        point.Position = [moved ? -0.72 : 0, 0, 0.32];
    });
    button('flip').onclick = change(() => {
        flipped = !flipped;
        spot.Direction = flipped ? [0.35, 0, 1] : [-0.35, 0, -1];
    });
    button('remove').onclick = change(() => {
        scene.remove(sun);
        button('remove').disabled = true;
    });
    button('add').onclick = change(async () => {
        await scene.add(new PointLight({ position: [0, 0.12, 0.35], color: [0.2, 1, 0.45], distance: 1, intensity: 2, shadow: false }));
    });
    button('resize').onclick = change(async () => {
        resized = !resized;
        b.size = resized ? { width: 352, height: 280 } : { width: 320, height: 240 };
        b.viewport = resized ? { x: 32, y: 16, width: 288, height: 240 } : { x: 16, y: 24, width: 288, height: 192 };
        await scene.cameraManager.onResize();
    });
    backend.onchange = change(() => { scene.clusterLightManager.backend = backend.value === 'cpu' ? 'cpu' : 'gpu'; });
    limit.onchange = change(() => { scene.clusterLightManager.localLimit = limit.checked ? 1 : 64; });
    await draw();
    controls.disabled = false;
} catch (error) {
    status.value = String(error);
    throw error;
}
