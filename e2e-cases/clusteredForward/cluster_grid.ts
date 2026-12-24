import { ClusterGrid } from '@we3d';
import { mat4d } from 'wgpu-matrix';
import { getCanvas, loadFixture } from './debugCanvas';

const { grid: fixture } = await loadFixture();
const { canvas, context } = getCanvas();
const [viewport] = fixture.viewports;
const grid = new ClusterGrid({
    ...fixture,
    depthMode: 'linear',
    viewport,
    projection: mat4d.perspective(
        (fixture.fovDegrees * Math.PI) / 180,
        viewport.width / viewport.height,
        fixture.near,
        fixture.far,
    ),
});
for (const { sample, expected } of fixture.probes) {
    const [x, y, depth] = sample;
    const result = grid.getClusterCoordinates(x, y, depth);
    const actual = result ? [result.tx, result.ty, result.tz, result.index] : null;
    if (JSON.stringify(actual) !== JSON.stringify(expected[0])) {
        throw new Error(`Unexpected cluster at ${sample}`);
    }
}
const selected = grid.getClusterCoordinates(32, 24, 3)!;
const scaleX = canvas.width / fixture.size.width;
const scaleY = canvas.height / fixture.size.height;
for (let y = 0; y < grid.rows; y++) {
    for (let x = 0; x < grid.columns; x++) {
        const tile = grid.getTileBounds(x, y);
        const highlighted = x === selected.tx && y === selected.ty;
        const clipped = tile.width < fixture.tileWidth || tile.height < fixture.tileHeight;
        context.fillStyle = highlighted ? '#2176d4' : clipped ? '#455c78' : '#b7d3ef';
        context.fillRect(
            tile.x * scaleX,
            tile.y * scaleY,
            tile.width * scaleX - 2,
            tile.height * scaleY - 2,
        );
    }
}
