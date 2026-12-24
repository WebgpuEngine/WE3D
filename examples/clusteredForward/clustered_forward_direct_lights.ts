import { addLights, createLitScene, describeProbe, readHDR, readTable } from './directLights';
import { renderFrame } from './frame';

const status = document.querySelector<HTMLOutputElement>('#status')!;
const controls = document.querySelector<HTMLFieldSetElement>('#controls')!;
const preset = document.querySelector<HTMLSelectElement>('#preset')!;
const flip = document.querySelector<HTMLInputElement>('#flip')!;
const probes = [
    ['左侧', 100, 192], ['接缝左', 191, 192], ['接缝右', 192, 192],
    ['右侧', 283, 192], ['远端', 192, 55],
] as const;

try {
    const forward = await createLitScene('forward', 'forwardRender');
    const clustered = await createLitScene('clustered', 'clusteredForward');
    const scenes = await Promise.all([forward, clustered].map(async (entry) => ({
        ...entry, ...await addLights(entry.scene),
    })));
    async function draw() {
        controls.disabled = true;
        const active = preset.value !== 'global' && preset.value !== 'dark';
        const x = preset.value === 'left' ? -0.72 : preset.value === 'right' ? 0.72 : 0;
        for (const { scene, sun, point, spot } of scenes) {
            sun.Intensity = preset.value === 'dark' ? 0 : 0.4;
            point.Intensity = active ? 3 : 0;
            point.Position = [active ? x : 8, 0, 0.32];
            spot.Intensity = active ? 8 : 0;
            spot.Position = [active ? 0.35 : 8, 0, 0.55];
            spot.Direction = flip.checked ? [0.35, 0, 1] : [-0.35, 0, -1];
            await renderFrame(scene);
        }
        const table = await readTable(clustered.scene, clustered.camera);
        const coordinates = probes.map(([, px, py]) => [px, py] as const);
        const [reference, candidate] = await Promise.all(scenes.map(({ scene, camera }) => {
            const buffers = scene.cameraManager.GBufferManager.GBuffer[camera.UUID];
            const texture = scene === forward.scene ? buffers.forward.GBuffer.color : buffers.clusteredForward!.GBuffer.color;
            return readHDR(scene, texture, coordinates);
        }));
        const passed = reference.every((rgb, index) => rgb.every((value, channel) => (
            Number.isFinite(value) &&
            Math.abs(value - candidate[index][channel]) <= Math.max(0.002, 0.005 * Math.abs(value))
        )));
        status.value = `${passed ? 'HDR 探针符合容差' : 'HDR 探针超出容差'} · 灯表共 ${clustered.scene.lightsManager.list.length} 槽`;
        document.querySelector('#probes')!.replaceChildren(...probes.map(([name, px, py], index) => {
            const row = document.createElement('li');
            const format = (rgb: number[]) => rgb.map((value) => value.toFixed(4)).join(', ');
            row.textContent = `${name} (${px}, ${py}) · ${describeProbe(table, px, py)} · S2 [${format(reference[index])}] / S3 [${format(candidate[index])}]`;
            return row;
        }));
        controls.disabled = false;
    }
    const redraw = () => void draw().catch((error) => { status.value = String(error); });
    controls.onchange = redraw;
    await draw();
} catch (error) {
    status.value = String(error);
    throw error;
}
