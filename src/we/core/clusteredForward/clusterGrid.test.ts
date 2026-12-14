import { describe, expect, it } from 'vitest';
import { mat4d, vec3d, vec4d } from 'wgpu-matrix';
import { grid as fixture } from '../../../../public/fixtures/clusteredForward/s3-2.json';
import { ClusterGrid, type IV_ClusterGrid } from './clusterGrid';

function getInput(camera: number, reversed = false): IV_ClusterGrid {
    const { size, near, far, fovDegrees, tileWidth, tileHeight, depthSlices } = fixture;
    const viewport = fixture.viewports[camera];
    const projection = (reversed ? mat4d.perspectiveReverseZ : mat4d.perspective)(
        (fovDegrees * Math.PI) / 180,
        viewport.width / viewport.height,
        near,
        far,
    );
    return {
        size,
        viewport,
        near,
        far,
        tileWidth,
        tileHeight,
        depthSlices,
        depthMode: 'linear',
        projection,
    };
}

describe('ClusterGrid', () => {
    it.each([false, true])('maps the shared fixture (reversed depth: %s)', (reversed) => {
        const grids = fixture.viewports.map(
            (_, camera) => new ClusterGrid(getInput(camera, reversed)),
        );
        for (const grid of grids)
            expect(Array.from(grid.getDepthEdges())).toEqual(fixture.expectedDepthEdges);
        for (const {
            label,
            sample: [x, y, depth],
            expected,
        } of fixture.probes) {
            for (const [camera, grid] of grids.entries()) {
                const result = grid.getClusterCoordinates(x, y, depth);
                const values = result ? [result.tx, result.ty, result.tz, result.index] : null;
                expect(values, label).toEqual(expected[camera]);
            }
        }
    });

    it('uses camera view-space Z for the fixed point and native projection for the depth buffer', () => {
        for (const reversed of [false, true]) {
            const input = getInput(0, reversed);
            const grid = new ClusterGrid(input);
            const { x, y, width, height } = grid.viewport;
            for (const { eye, expectedSample, expectedIndex } of fixture.cameraMotion) {
                const target = vec3d.add(eye, [0, 0, -1]);
                const view = mat4d.lookAt(eye, target, [0, 1, 0]);
                const viewPosition = vec3d.transformMat4(fixture.worldPoint, view);
                const clip = vec4d.transformMat4([...viewPosition, 1], input.projection);
                const sample = [
                    x + (width * (1 + clip[0] / clip[3])) / 2,
                    y + (height * (1 - clip[1] / clip[3])) / 2,
                    -viewPosition[2],
                ] as const;
                expect(sample).toEqual(expectedSample);
                expect(grid.getClusterCoordinates(...sample)?.index).toBe(expectedIndex);
            }
            const probe = fixture.probes.find(({ expectedDepth }) => expectedDepth)!;
            const clip = vec4d.transformMat4([0, 0, -probe.sample[2], 1], input.projection);
            expect(clip[2] / clip[3]).toBeCloseTo(probe.expectedDepth![Number(reversed)], 12);
        }
    });

    it('clips the last tile and shares the side and depth planes between adjacent clusters', () => {
        const grid = new ClusterGrid(getInput(0));
        expect([grid.columns, grid.rows, grid.depthSlices, grid.clusterCount]).toEqual([
            5, 4, 4, 80,
        ]);
        expect(grid.getTileBounds(4, 3)).toEqual({ x: 80, y: 56, width: 6, height: 2 });
        const tile = grid.getClusterFrustum(0);
        const right = grid.getClusterFrustum(1);
        const nextSlice = grid.getClusterFrustum(grid.getClusterIndex(0, 0, 1));
        expect(tile.corners[1]).toEqual(right.corners[0]);
        expect(tile.corners[2]).toEqual(right.corners[3]);
        expect(tile.corners.slice(4)).toEqual(nextSlice.corners.slice(0, 4));
        expect(vec3d.dot(tile.planes[1], right.planes[3])).toBeCloseTo(-1, 12);
        expect(tile.planes[5]).toEqual([0, 0, 1, 3]);
        expect(nextSlice.planes[4]).toEqual([0, 0, -1, -3]);
        expect(
            grid
                .getClusterFrustum(79)
                .corners.slice(4)
                .map((corner) => corner[2]),
        ).toEqual([-9, -9, -9, -9]);
    });

    it('uses defaults for a full texture and makes independent grids after resize', () => {
        const projection = mat4d.perspective(Math.PI / 3, 1, 1, 10);
        const build = (width: number) =>
            new ClusterGrid({ size: { width, height: 64 }, near: 1, far: 10, projection });
        const initial = build(64);
        const resized = build(65);
        expect(initial.viewport).toEqual({ x: 0, y: 0, width: 64, height: 64 });
        expect(initial.clusterCount).toBe(24576);
        expect(resized.clusterCount).toBe(25344);
        expect(initial.getClusterCoordinates(64, 16, 2)).toBeUndefined();
        expect(resized.getTileBounds(2, 0).width).toBe(2);
        const edges = initial.getDepthEdges();
        edges[0] = 0;
        expect(initial.getDepthEdges()[0]).toBe(1);
    });

    it('rejects invalid dimensions, projection, depth edges and probes', () => {
        const input = getInput(0);
        expect(() => new ClusterGrid({ ...input, tileWidth: 0 })).toThrow(RangeError);
        expect(() => new ClusterGrid({ ...input, depthSlices: 0.5 })).toThrow(RangeError);
        expect(() => new ClusterGrid({ ...input, size: { width: Infinity, height: 64 } })).toThrow(
            RangeError,
        );
        expect(
            () => new ClusterGrid({ ...input, viewport: { x: 80, y: 0, width: 20, height: 64 } }),
        ).toThrow(RangeError);
        expect(() => new ClusterGrid({ ...input, near: 0 })).toThrow(RangeError);
        expect(() => new ClusterGrid({ ...input, far: Infinity })).toThrow(RangeError);
        expect(() => new ClusterGrid({ ...input, far: 1 + 2 ** -23 })).toThrow(/f32/);
        expect(() => new ClusterGrid({ ...input, projection: mat4d.identity() })).toThrow(
            /perspective/,
        );
        const singular = mat4d.copy(input.projection);
        singular[0] = 0;
        expect(() => new ClusterGrid({ ...input, projection: singular })).toThrow(/invertible/);
        const grid = new ClusterGrid(input);
        expect(grid.getClusterCoordinates(16, 8, NaN)).toBeUndefined();
        expect(grid.getClusterCoordinates(Infinity, 8, 2)).toBeUndefined();
        expect(() => grid.getClusterIndex(5, 0, 0)).toThrow(RangeError);
        expect(() => grid.getClusterFrustum(-1)).toThrow(RangeError);
    });
});
