import { describe, expect, it } from 'vitest';
import { mat4d } from 'wgpu-matrix';
import { lightLists as fixture } from '../../../../public/fixtures/clusteredForward/s3-2.json';
import { ClusterGrid } from './clusterGrid';
import ClusterLightTable from './clusterLightTable';

const V_grid = new ClusterGrid({
    ...fixture,
    projection: mat4d.perspective(Math.PI / 2, 1, fixture.near, fixture.far),
});
const V_limits = {
    maxStorageBufferBindingSize: 8 * 1024 * 1024,
    maxBufferSize: 8 * 1024 * 1024,
    maxComputeWorkgroupsPerDimension: 65535,
    maxComputeWorkgroupSizeX: 256,
    maxComputeInvocationsPerWorkgroup: 256,
    maxComputeWorkgroupStorageSize: 16384,
    maxStorageBuffersPerShaderStage: 8,
};

function getLists(words: Uint32Array) {
    return Array.from({ length: words[9] }, (_, cluster) => {
        const record = words[15] + 2 * cluster;
        const offset = words[record];
        const count = words[record + 1];
        return count === 0xffffffff ? null : Array.from(words.subarray(offset, offset + count));
    });
}

describe('Cluster light table', () => {
    it('packs the S3-2 fixture and writes the fixed regions in slot order', () => {
        const { words, input } = ClusterLightTable.prepare(
            V_grid,
            mat4d.identity(),
            fixture.lights,
            V_limits,
            2,
        );
        ClusterLightTable.fillOnCPU(words, input!);
        expect(Array.from(words.slice(4, 16))).toEqual([32, 32, 2, 2, 2, 8, 0, 53, 16, 19, 2, 21]);
        expect(words.byteLength).toBe(212);
        expect(Array.from(words.slice(19, 21))).toEqual(fixture.expectedGlobal);
        expect(getLists(words)).toEqual(fixture.expectedInitial);
    });

    it('distinguishes exact capacity, overflow, and a valid empty table', () => {
        const view = mat4d.identity();
        const { words, input } = ClusterLightTable.prepare(
            V_grid,
            view,
            fixture.lights,
            V_limits,
            1,
        );
        ClusterLightTable.fillOnCPU(words, input!);
        expect(getLists(words)[0]).toBeNull();
        const empty = ClusterLightTable.prepare(V_grid, view, [], V_limits);
        expect(empty.input).toBeUndefined();
        expect(empty.words[10]).toBe(0);
        expect(getLists(empty.words)).toEqual(fixture.expectedGlobalsOnly);
    });

    it('publishes a fallback header for output, dispatch, or input budget failures', () => {
        const view = mat4d.identity();
        for (const limits of [
            { ...V_limits, maxBufferSize: 64 },
            { ...V_limits, maxComputeWorkgroupsPerDimension: 1 },
            { ...V_limits, maxStorageBufferBindingSize: 216 },
        ]) {
            const { words, input } = ClusterLightTable.prepare(
                V_grid,
                view,
                fixture.lights,
                limits,
            );
            expect(input).toBeUndefined();
            expect(words.byteLength).toBe(64);
            expect(words[10]).toBe(1);
        }
    });
});
