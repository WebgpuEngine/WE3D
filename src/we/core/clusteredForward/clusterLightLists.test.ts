import { describe, expect, it } from 'vitest';
import { mat4d } from 'wgpu-matrix';
import { lightLists as fixture } from '../../../../public/fixtures/clusteredForward/s3-2.json';
import { E_lightType } from '../light/lightsManagerTypes';
import { ClusterGrid } from './clusterGrid';
import { buildClusterLightLists, type I_ClusterLight } from './clusterLightLists';

const grid = new ClusterGrid({
    ...fixture,
    depthMode: 'linear',
    projection: mat4d.perspective(
        (fixture.fovDegrees * Math.PI) / 180,
        1,
        fixture.near,
        fixture.far,
    ),
});
const view = mat4d.identity();

function getLightMembership(localLightIndices: number[][], lightIndex: number): number[] {
    return localLightIndices.flatMap((indices, clusterIndex) =>
        indices.includes(lightIndex) ? [clusterIndex] : [],
    );
}

describe('Cluster light lists', () => {
    it('matches the shared global and local expected lists, including empty input', () => {
        const initial = buildClusterLightLists(grid, view, fixture.lights);
        expect(initial.globalLightIndices).toEqual(fixture.expectedGlobal);
        expect(initial.localLightIndices).toEqual(fixture.expectedInitial);
        expect(buildClusterLightLists(grid, view, fixture.lights.slice(0, 2))).toMatchObject({
            globalLightIndices: fixture.expectedGlobal,
            localLightIndices: fixture.expectedGlobalsOnly,
        });
        expect(buildClusterLightLists(grid, view, [])).toMatchObject({
            globalLightIndices: [],
            localLightIndices: fixture.expectedGlobalsOnly,
        });
    });

    it.each(fixture.pointPresets)(
        'matches point membership at $label',
        ({ position, expectedClusters }) => {
            const lights: I_ClusterLight[] = [...fixture.lights];
            lights[2] = { ...lights[2], position };
            const result = buildClusterLightLists(grid, view, lights);
            expect(getLightMembership(result.localLightIndices, 2)).toEqual(expectedClusters);
        },
    );

    it.each(fixture.spotPresets)(
        'matches spot membership at $label',
        ({ direction, expectedClusters }) => {
            const lights: I_ClusterLight[] = [...fixture.lights];
            lights[3] = { ...lights[3], direction };
            const result = buildClusterLightLists(grid, view, lights);
            expect(getLightMembership(result.localLightIndices, 3)).toEqual(expectedClusters);
        },
    );

    it('uses a full range sphere for wide or degenerate spots', () => {
        const spot = fixture.lights[3];
        for (const light of [
            { ...spot, outerAngle: Math.PI / 3 },
            { ...spot, direction: [0, 0, 0] },
        ]) {
            const result = buildClusterLightLists(grid, view, [light]);
            expect(getLightMembership(result.localLightIndices, 0)).toEqual([0, 1]);
            expect(Array.from(result.lightBounds[0]!.center)).toEqual(spot.position);
            expect(result.lightBounds[0]?.radius).toBe(spot.distance);
        }
    });

    it('preserves slots and per-camera results while reordering and removing lights', () => {
        const [directional, infinite, point, spot] = fixture.lights;
        const lights = [spot, directional, point, infinite];
        const resultA = buildClusterLightLists(grid, view, lights);
        const resultB = buildClusterLightLists(grid, mat4d.translation([2, 0, 0]), lights);
        expect(resultA.globalLightIndices).toEqual([1, 3]);
        expect(resultA.localLightIndices[0]).toEqual([0, 2]);
        expect(getLightMembership(resultB.localLightIndices, 2)).toEqual([1]);
        expect(resultB.globalLightIndices).toEqual(resultA.globalLightIndices);
        expect(resultB.localLightIndices[0]).toEqual([]);
        expect(getLightMembership(resultA.localLightIndices, 2)).toEqual([0]);
        const removed = buildClusterLightLists(grid, view, lights.slice(1));
        expect(removed.globalLightIndices).toEqual([0, 2]);
        expect(removed.localLightIndices[0]).toEqual([1]);
    });

    it('transforms the spot axis without applying view translation to it', () => {
        const transform = mat4d.rotationZ(Math.PI / 2);
        mat4d.setTranslation(transform, [0, 0, -1], transform);
        const [spot] = buildClusterLightLists(grid, transform, [fixture.lights[3]]).lightBounds;
        expect(spot?.center[0]).toBeCloseTo(-1, 12);
        expect(spot?.center[1]).toBeCloseTo(-0.25 - spot!.radius, 12);
        expect(spot?.center[2]).toBeCloseTo(-3, 12);
    });

    it('keeps unbounded and unsupported direct lights global and leaves ambient out', () => {
        const point = fixture.lights[2];
        const lights: I_ClusterLight[] = [
            { ...point, distance: Infinity },
            { ...point, distance: NaN },
            { ...point, position: [NaN, 0, 0] },
            { kind: E_lightType.area },
            { kind: E_lightType.ambient },
            { ...fixture.lights[3], distance: -1 },
        ];
        expect(buildClusterLightLists(grid, view, lights)).toMatchObject({
            globalLightIndices: [0, 1, 2, 3, 5],
            localLightIndices: fixture.expectedGlobalsOnly,
        });
    });
});
