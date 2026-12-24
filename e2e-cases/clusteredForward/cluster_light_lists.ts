import { buildClusterLightLists, ClusterGrid } from '@we3d';
import { mat4d } from 'wgpu-matrix';
import { getCanvas, loadFixture } from './debugCanvas';

const { lightLists: fixture } = await loadFixture();
const { canvas, context } = getCanvas();
const grid = new ClusterGrid({
    ...fixture,
    depthMode: 'linear',
    projection: mat4d.perspective(
        (fixture.fovDegrees * Math.PI) / 180,
        fixture.size.width / fixture.size.height,
        fixture.near,
        fixture.far,
    ),
});
const preset = fixture.pointPresets[1];
const lights = [...fixture.lights];
lights[2] = { ...lights[2], position: preset.position };
const { globalLightIndices, localLightIndices } = buildClusterLightLists(
    grid,
    mat4d.identity(),
    lights,
);
const affected = localLightIndices.flatMap((slots, i) => (slots.includes(2) ? [i] : []));
if (
    JSON.stringify(affected) !== JSON.stringify(preset.expectedClusters) ||
    JSON.stringify(globalLightIndices) !== JSON.stringify(fixture.expectedGlobal)
) {
    throw new Error('Light membership at the XY seam differs from the fixture');
}
const tileWidth = canvas.width / (grid.columns * grid.depthSlices);
const tileHeight = canvas.height / grid.rows;
for (let z = 0; z < grid.depthSlices; z++) {
    for (let y = 0; y < grid.rows; y++) {
        for (let x = 0; x < grid.columns; x++) {
            const slots = localLightIndices[grid.getClusterIndex(x, y, z)];
            context.fillStyle = ['#23324a', '#2176d4', '#e5a54d'][slots.length];
            context.fillRect(
                (z * grid.columns + x) * tileWidth,
                y * tileHeight,
                tileWidth - 2,
                tileHeight - 2,
            );
        }
    }
}
