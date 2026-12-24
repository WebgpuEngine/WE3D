import { buildClusterLightLists, type I_ClusterLight } from '@we3d';
import { mat4d, vec3d, type Vec3Arg } from 'wgpu-matrix';
import { createDebugCamera, createDebugCanvas, getCanvasSample, loadClusterFixture, projectViewPoint } from './cluster_debug';

const { lightLists: fixture } = await loadClusterFixture();
const { grid, projection } = createDebugCamera(fixture);
const { canvas, context } = createDebugCanvas('light-grid', fixture.size, 6);
const slice = document.querySelector<HTMLSelectElement>('#slice')!;
const pointPreset = document.querySelector<HTMLSelectElement>('#point-preset')!;
const spotPreset = document.querySelector<HTMLSelectElement>('#spot-preset')!;
const localEnabled = document.querySelector<HTMLInputElement>('#local-enabled')!;
const globalLights = document.querySelector<HTMLElement>('#global-lights')!;
const pointClusters = document.querySelector<HTMLElement>('#point-clusters')!;
const spotClusters = document.querySelector<HTMLElement>('#spot-clusters')!;
const selectedCluster = document.querySelector<HTMLElement>('#selected-cluster')!;
const status = document.querySelector<HTMLElement>('#light-status')!;
const depthEdges = grid.getDepthEdges();
const view = mat4d.identity();
const heatColors = ['#e3ebf5', '#8dcdd0', '#267c88'];
let selected = { tx: 0, ty: 0 };

for (let z = 0; z < grid.depthSlices; z++) {
    slice.add(new Option(`Z${z} · ${depthEdges[z]}–${depthEdges[z + 1]}`, String(z)));
}
for (const [index, preset] of fixture.pointPresets.entries()) pointPreset.add(new Option(preset.label, String(index)));
for (const [index, preset] of fixture.spotPresets.entries()) spotPreset.add(new Option(preset.label, String(index)));

function drawSphere(center: Vec3Arg, radius: number, color: string, dash: number[]) {
    const origin = projectViewPoint(projection, grid.viewport, center);
    const right = projectViewPoint(projection, grid.viewport, [center[0] + radius, center[1], center[2]]);
    context.strokeStyle = color;
    context.lineWidth = 0.4;
    context.setLineDash(dash);
    context.beginPath();
    context.arc(origin.x, origin.y, Math.abs(right.x - origin.x), 0, 2 * Math.PI);
    context.stroke();
    context.setLineDash([]);
}

function drawSpotAxis(position: Vec3Arg, direction: Vec3Arg, distance: number) {
    const start = projectViewPoint(projection, grid.viewport, position);
    const tip = projectViewPoint(projection, grid.viewport, vec3d.addScaled(position, direction, distance));
    context.strokeStyle = '#922171';
    context.fillStyle = '#922171';
    context.lineWidth = 0.5;
    context.beginPath();
    context.moveTo(start.x, start.y);
    context.lineTo(tip.x, tip.y);
    context.stroke();
    const angle = Math.atan2(tip.y - start.y, tip.x - start.x);
    context.beginPath();
    context.moveTo(tip.x, tip.y);
    for (const side of [-1, 1]) {
        context.lineTo(tip.x - 2 * Math.cos(angle + side * Math.PI / 6), tip.y - 2 * Math.sin(angle + side * Math.PI / 6));
    }
    context.fill();
}

function draw() {
    const layer = Number(slice.value);
    const point = fixture.pointPresets[Number(pointPreset.value)];
    const spot = fixture.spotPresets[Number(spotPreset.value)];
    const lights: I_ClusterLight[] = fixture.lights.slice(0, 2);
    if (localEnabled.checked) {
        lights.push({ ...fixture.lights[2], position: point.position });
        lights.push({ ...fixture.lights[3], direction: spot.direction });
    }
    const lists = buildClusterLightLists(grid, view, lights);
    const selectedIndex = grid.getClusterIndex(selected.tx, selected.ty, layer);
    const tiles = [];
    for (let ty = 0; ty < grid.rows; ty++) {
        for (let tx = 0; tx < grid.columns; tx++) {
            const tile = grid.getTileBounds(tx, ty);
            const index = grid.getClusterIndex(tx, ty, layer);
            const count = lists.localLightIndices[index].length;
            context.fillStyle = heatColors[Math.min(count, heatColors.length - 1)];
            context.fillRect(tile.x, tile.y, tile.width, tile.height);
            tiles.push({ tile, index, count });
        }
    }
    if (localEnabled.checked) {
        const [pointBound, spotBound] = lists.lightBounds.slice(2);
        drawSphere(pointBound!.center, pointBound!.radius, '#934900', []);
        drawSphere(spotBound!.center, spotBound!.radius, '#922171', [1.2, 0.7]);
        drawSpotAxis(fixture.lights[3].position!, spot.direction, fixture.lights[3].distance!);
    }
    context.textAlign = 'left';
    context.textBaseline = 'top';
    context.font = '2.55px system-ui';
    for (const { tile, index, count } of tiles) {
        context.strokeStyle = index === selectedIndex ? '#17263e' : '#5c7489';
        context.lineWidth = index === selectedIndex ? 0.65 : 0.2;
        context.strokeRect(tile.x + 0.25, tile.y + 0.25, tile.width - 0.5, tile.height - 0.5);
        context.fillStyle = count >= 2 ? '#fff' : '#17263e';
        context.fillText(`簇 ${index} · ${count} 灯`, tile.x + 1.25, tile.y + 1.25);
    }

    const getMembership = (light: number) => lists.localLightIndices.flatMap((indices, cluster) => indices.includes(light) ? [cluster] : []);
    globalLights.textContent = `[${lists.globalLightIndices.join(', ')}] · 方向光与无限点光`;
    pointClusters.textContent = `[${getMembership(2).join(', ')}]`;
    spotClusters.textContent = `[${getMembership(3).join(', ')}]`;
    selectedCluster.textContent = `${selectedIndex} → [${lists.localLightIndices[selectedIndex].join(', ')}]`;
    status.textContent = `Z${layer} · 8 个簇 · ${localEnabled.checked ? '局部候选覆盖' : '局部列表全空'}`;
}

canvas.onclick = (event) => {
    const [x, y] = getCanvasSample(event, fixture.size);
    const hit = grid.getClusterCoordinates(x, y, depthEdges[Number(slice.value)]);
    if (hit) {
        selected = { tx: hit.tx, ty: hit.ty };
        draw();
    }
};
for (const control of [slice, pointPreset, spotPreset, localEnabled]) {
    control.onchange = draw;
    control.disabled = false;
}
draw();
