import { mat4d, vec3d } from 'wgpu-matrix';
import { createDebugCamera, createDebugCanvas, getCanvasSample, loadClusterFixture, projectViewPoint } from './cluster_debug';

type Sample = [x: number, y: number, depth: number];

const { grid: fixture } = await loadClusterFixture();
const probe = document.querySelector<HTMLSelectElement>('#probe')!;
const slice = document.querySelector<HTMLSelectElement>('#slice')!;
const reversed = document.querySelector<HTMLInputElement>('#reversed')!;
const moveCamera = document.querySelector<HTMLButtonElement>('#move-camera')!;
const status = document.querySelector<HTMLParagraphElement>('#grid-status')!;
const displays = ['camera-a', 'camera-b'].map((id) => ({
    ...createDebugCanvas(id, fixture.size, 5),
    output: document.querySelector<HTMLOutputElement>(`#${id}-result`)!,
}));

probe.add(new Option('画布取样', 'canvas'));
for (const [index, sample] of fixture.probes.entries()) probe.add(new Option(sample.label, String(index)));
probe.value = String(fixture.probes.findIndex((item) => item.expectedDepth));
for (let index = 0; index < fixture.depthSlices; index++) {
    const [near, far] = fixture.expectedDepthEdges.slice(index, index + 2);
    slice.add(new Option(`Z${index} · ${near}–${far}`, String(index)));
}
const getProbeSample = (): Sample => {
    const [x, y, depth] = fixture.probes[Number(probe.value)].sample;
    return [x, y, depth];
};
let sample = getProbeSample();
let motionStep: number | undefined;

function draw() {
    for (const [index, display] of displays.entries()) {
        const { grid, projection } = createDebugCamera({ ...fixture, viewport: fixture.viewports[index] }, reversed.checked);
        const { context, output } = display;
        const viewport = grid.viewport;
        let [x, y, depth] = sample;
        if (motionStep !== undefined) {
            const { eye } = fixture.cameraMotion[motionStep];
            const view = mat4d.lookAt(eye, vec3d.add(eye, [0, 0, -1]), [0, 1, 0]);
            const point = vec3d.transformMat4(fixture.worldPoint, view);
            const pixel = projectViewPoint(projection, viewport, point);
            x = pixel.x;
            y = pixel.y;
            depth = -point[2];
        }
        const hit = grid.getClusterCoordinates(x, y, depth);
        const layer = grid.getClusterCoordinates(viewport.x, viewport.y, depth)?.tz ?? Number(slice.value);
        if (index === 0) slice.value = String(layer);
        context.fillStyle = '#cbd3df';
        context.fillRect(0, 0, fixture.size.width, fixture.size.height);
        context.font = '2.25px system-ui';
        context.textAlign = 'left';
        context.textBaseline = 'top';
        context.lineWidth = 0.18;

        for (let ty = 0; ty < grid.rows; ty++) {
            for (let tx = 0; tx < grid.columns; tx++) {
                const tile = grid.getTileBounds(tx, ty);
                const clusterIndex = grid.getClusterIndex(tx, ty, layer);
                context.fillStyle = hit?.index === clusterIndex ? '#2176d4'
                    : (tile.width < grid.tileWidth || tile.height < grid.tileHeight) ? '#91a6bd' : '#e7f1ff';
                context.fillRect(tile.x, tile.y, tile.width, tile.height);
                context.strokeStyle = '#344b62';
                context.strokeRect(tile.x, tile.y, tile.width, tile.height);
                if (tile.height >= 4) {
                    context.fillStyle = hit?.index === clusterIndex ? '#fff' : '#223850';
                    context.fillText(String(clusterIndex), tile.x + 0.4, tile.y + 0.7);
                }
            }
        }
        context.strokeStyle = '#a02b14';
        context.lineWidth = 0.5;
        context.beginPath();
        context.arc(x, y, 1.15, 0, 2 * Math.PI);
        context.stroke();

        const bufferDepth = projectViewPoint(projection, viewport, [0, 0, -depth]).depth;
        const coordinates = `像素 (${x.toFixed(2)}, ${y.toFixed(2)}) · 局部 (${(x - viewport.x).toFixed(2)}, ${(y - viewport.y).toFixed(2)})`;
        output.textContent = `${coordinates} · d=${depth.toFixed(3)} · 缓冲深度=${bufferDepth.toFixed(5)} · ${hit ? `(${hit.tx},${hit.ty},${hit.tz}) → ${hit.index}` : '无簇'}`;
    }
    status.textContent = motionStep === undefined
        ? `当前 ${reversed.checked ? 'Reversed-Z' : '普通深度'} · Z${slice.value}`
        : `相机位置 [${fixture.cameraMotion[motionStep].eye.join(', ')}] · 世界点 [${fixture.worldPoint.join(', ')}]`;
}

probe.onchange = () => {
    motionStep = undefined;
    if (probe.value !== 'canvas') sample = getProbeSample();
    draw();
};
slice.onchange = () => {
    motionStep = undefined;
    probe.value = 'canvas';
    const index = Number(slice.value);
    sample[2] = (fixture.expectedDepthEdges[index] + fixture.expectedDepthEdges[index + 1]) / 2;
    draw();
};
reversed.onchange = draw;
moveCamera.onclick = () => {
    motionStep = motionStep === undefined ? 0 : (motionStep + 1) % fixture.cameraMotion.length;
    probe.value = 'canvas';
    draw();
};
for (const { canvas } of displays) {
    canvas.onclick = (event) => {
        const [x, y] = getCanvasSample(event, fixture.size);
        const layer = Number(slice.value);
        const depth = motionStep === undefined
            ? sample[2]
            : (fixture.expectedDepthEdges[layer] + fixture.expectedDepthEdges[layer + 1]) / 2;
        sample = [x, y, depth];
        motionStep = undefined;
        probe.value = 'canvas';
        draw();
    };
}
draw();
for (const control of [probe, slice, reversed, moveCamera]) control.disabled = false;
