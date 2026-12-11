import type { Mat4Arg } from 'wgpu-matrix';
import type { ClusterGrid } from './clusterGrid';
import prepareClusterLights, { type I_ClusterLight } from './clusterLightLists';

const ST_lightTableHeader_Size = 32;
const ST_lightRecord_Size = 112;
const V_clusterHeaderWords = 16;
const V_maxTableBytes = 8 * 1024 * 1024;
const V_maxClusterCapacity = 64;
const V_overflow = 0xffffffff;
const V_workgroupSize = 64;

type T_clusterTableLimits = Pick<
    GPUSupportedLimits,
    | 'maxStorageBufferBindingSize'
    | 'maxBufferSize'
    | 'maxComputeWorkgroupsPerDimension'
    | 'maxComputeWorkgroupSizeX'
    | 'maxComputeInvocationsPerWorkgroup'
    | 'maxComputeWorkgroupStorageSize'
    | 'maxStorageBuffersPerShaderStage'
>;

class ClusterLightTable {
    static decodeLights(snapshot: ArrayBuffer): I_ClusterLight[] {
        const view = new DataView(snapshot);
        return Array.from({ length: view.getUint32(0, true) }, (_, slot) => {
            const offset = ST_lightTableHeader_Size + slot * ST_lightRecord_Size;
            return {
                position: new Float32Array(snapshot, offset, 3),
                direction: new Float32Array(snapshot, offset + 32, 3),
                distance: view.getFloat32(offset + 44, true),
                outerAngle: view.getFloat32(offset + 52, true),
                kind: view.getInt32(offset + 80, true),
            };
        });
    }

    static prepare(
        grid: ClusterGrid,
        view: Mat4Arg,
        lights: readonly I_ClusterLight[],
        limits: T_clusterTableLimits,
        localLimit = V_maxClusterCapacity,
        gpu = true,
    ) {
        const { globalLightIndices, lightBounds } = prepareClusterLights(view, lights);
        const depthEdges = grid.getDepthEdges();
        const globalOffset = V_clusterHeaderWords + depthEdges.length;
        const clusterOffset = globalOffset + globalLightIndices.length;
        const localOffset = clusterOffset + 2 * grid.clusterCount;
        const localCount = lightBounds.reduce((count, bounds) => count + Number(!!bounds), 0);
        const bindingBytes = Math.min(limits.maxStorageBufferBindingSize, limits.maxBufferSize);
        const availableWords = Math.floor(Math.min(V_maxTableBytes, bindingBytes) / 4);
        const capacity = Math.max(
            0,
            Math.min(
                V_maxClusterCapacity,
                Math.floor(localLimit),
                localCount,
                Math.floor((availableWords - localOffset) / grid.clusterCount),
            ),
        );
        const tiles = grid.columns * grid.rows;
        const inputWords = 4 + 16 * tiles + 8 * localCount;
        const canDispatch =
            !gpu ||
            localCount === 0 ||
            (inputWords * 4 <= bindingBytes &&
                limits.maxStorageBuffersPerShaderStage >= 2 &&
                limits.maxComputeWorkgroupStorageSize >= V_workgroupSize * 4 &&
                Math.min(
                    limits.maxComputeWorkgroupSizeX,
                    limits.maxComputeInvocationsPerWorkgroup,
                ) >= V_workgroupSize &&
                Math.max(grid.columns, grid.rows, grid.depthSlices) <=
                    limits.maxComputeWorkgroupsPerDimension);
        if (localOffset > availableWords || (localCount > 0 && !capacity) || !canDispatch) {
            return { words: this.createFallback(), input: undefined, localCount };
        }

        const words = new Uint32Array(localOffset + grid.clusterCount * capacity);
        const { x, y, width, height } = grid.viewport;
        const floats = new Float32Array(words.buffer);
        floats.set([x, y, width, height]);
        words.set(
            [
                grid.tileWidth,
                grid.tileHeight,
                grid.columns,
                grid.rows,
                grid.depthSlices,
                grid.clusterCount,
                0,
                words.length,
                V_clusterHeaderWords,
                globalOffset,
                globalLightIndices.length,
                clusterOffset,
            ],
            4,
        );
        floats.set(depthEdges, V_clusterHeaderWords);
        words.set(globalLightIndices, globalOffset);
        for (let cluster = 0; cluster < grid.clusterCount; cluster++) {
            words[clusterOffset + cluster * 2] = localOffset + cluster * capacity;
        }
        if (localCount === 0) return { words, input: undefined, localCount };

        const input = new Uint32Array(inputWords);
        const inputFloats = new Float32Array(input.buffer);
        const lightOffset = 4 + 16 * tiles;
        input.set([localCount, capacity, lightOffset, 0]);
        for (let tile = 0; tile < tiles; tile++) {
            const { planes } = grid.getClusterFrustum(tile);
            for (let side = 0; side < 4; side++) {
                inputFloats.set(planes[side], 4 + tile * 16 + side * 4);
            }
        }
        let offset = lightOffset;
        const far = depthEdges[grid.depthSlices];
        for (const [slot, bounds] of lightBounds.entries()) {
            if (!bounds) continue;
            const { center, radius } = bounds;
            const epsilon = 1e-6 * Math.max(1, far, radius, ...Array.from(center, Math.abs));
            inputFloats.set(center, offset);
            inputFloats[offset + 3] = -radius - epsilon;
            if (!inputFloats.subarray(offset, offset + 4).every(Number.isFinite)) {
                return { words: this.createFallback(), input: undefined, localCount };
            }
            input[offset + 4] = slot;
            offset += 8;
        }
        return { words, input, localCount };
    }

    static createFallback(): Uint32Array<ArrayBuffer> {
        const words = new Uint32Array(V_clusterHeaderWords);
        words[10] = 1;
        words[11] = words.length;
        return words;
    }

    static fillOnCPU(words: Uint32Array, input: Uint32Array): void {
        const outputFloats = new Float32Array(words.buffer, words.byteOffset, words.length);
        const floats = new Float32Array(input.buffer, input.byteOffset, input.length);
        const [localCount, capacity, lightOffset] = input;
        const tiles = words[6] * words[7];
        for (let cluster = 0; cluster < words[9]; cluster++) {
            const z = Math.floor(cluster / tiles);
            const sideOffset = 4 + (cluster % tiles) * 16;
            const near = outputFloats[words[12] + z];
            const far = outputFloats[words[12] + z + 1];
            const record = words[15] + cluster * 2;
            let hitCount = 0;
            for (let light = 0; light < localCount; light++) {
                const offset = lightOffset + light * 8;
                const x = floats[offset];
                const y = floats[offset + 1];
                const viewZ = floats[offset + 2];
                const minDistance = floats[offset + 3];
                if (-viewZ - near < minDistance || viewZ + far < minDistance) continue;
                let inside = true;
                for (let side = sideOffset; side < sideOffset + 16; side += 4) {
                    const distance =
                        floats[side] * x + floats[side + 1] * y + floats[side + 2] * viewZ;
                    if (distance >= minDistance) continue;
                    inside = false;
                    break;
                }
                if (!inside) continue;
                if (hitCount === capacity) {
                    hitCount = V_overflow;
                    break;
                }
                words[words[record] + hitCount++] = input[offset + 4];
            }
            words[record + 1] = hitCount;
        }
    }
}

export default ClusterLightTable;
