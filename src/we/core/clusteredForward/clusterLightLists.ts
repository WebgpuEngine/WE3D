import { vec3d, type Mat4Arg, type Vec3Arg } from 'wgpu-matrix';
import { E_lightType } from '../light/lightsManagerTypes';
import type { ClusterGrid } from './clusterGrid';

/** One record in the current direct-light table. Array position is the GPU light index. */
export interface I_ClusterLight {
    kind: number;
    position?: Vec3Arg;
    distance?: number;
    /** World-space direction from the light toward its receiver. */
    direction?: Vec3Arg;
    /** Outer cone half-angle in radians. */
    outerAngle?: number;
}

interface I_ClusterLightBounds {
    center: Float64Array;
    radius: number;
}

interface I_ClusterLightLists {
    globalLightIndices: number[];
    localLightIndices: number[][];
    /** Conservative spheres by light-table slot, in this camera's view space. */
    lightBounds: (I_ClusterLightBounds | undefined)[];
}

function isFiniteVector(value?: Vec3Arg): value is Vec3Arg {
    return (
        value !== undefined &&
        Number.isFinite(value[0]) &&
        Number.isFinite(value[1]) &&
        Number.isFinite(value[2])
    );
}

function getLightBounds(
    light: I_ClusterLight,
    worldToView: Mat4Arg,
): I_ClusterLightBounds | undefined {
    const { kind, position, distance, direction, outerAngle } = light;
    if (
        (kind !== E_lightType.point && kind !== E_lightType.spot) ||
        distance === undefined ||
        !Number.isFinite(distance) ||
        distance <= 0 ||
        !isFiniteVector(position)
    ) {
        return undefined;
    }

    const center = vec3d.transformMat4(position, worldToView);
    if (!isFiniteVector(center)) return undefined;
    if (
        kind === E_lightType.spot &&
        outerAngle !== undefined &&
        outerAngle > 0 &&
        outerAngle <= Math.PI / 4 &&
        isFiniteVector(direction)
    ) {
        const axis = vec3d.transformMat4Upper3x3(direction, worldToView);
        const length = Math.hypot(...axis);
        if (Number.isFinite(length) && length > 0) {
            // The shader limits radial distance from the light, so the sphere encloses the spherical sector.
            const radius = distance / (2 * Math.cos(outerAngle));
            const offset = vec3d.fromValues(
                (axis[0] / length) * radius,
                (axis[1] / length) * radius,
                (axis[2] / length) * radius,
            );
            vec3d.add(center, offset, center);
            return isFiniteVector(center) ? { center, radius } : undefined;
        }
    }
    return { center, radius: distance };
}

/** CPU oracle for the per-camera candidate sets. The view transform is rigid. */
export function buildClusterLightLists(
    grid: ClusterGrid,
    worldToView: Mat4Arg,
    lights: readonly I_ClusterLight[],
): I_ClusterLightLists {
    const { globalLightIndices, lightBounds } = prepareClusterLights(worldToView, lights);
    const localLightIndices = Array.from({ length: grid.clusterCount }, (): number[] => []);
    const far = grid.getDepthEdges()[grid.depthSlices];
    const localLights = lightBounds.flatMap((bounds, index) => {
        if (bounds === undefined) return [];
        const { center, radius } = bounds;
        const epsilon = 1e-6 * Math.max(1, far, radius, ...Array.from(center, Math.abs));
        return [{ center, minDistance: -radius - epsilon, index }];
    });
    if (localLights.length > 0) {
        for (let clusterIndex = 0; clusterIndex < grid.clusterCount; clusterIndex++) {
            const { planes } = grid.getClusterFrustum(clusterIndex);
            for (const { center, minDistance, index } of localLights) {
                const intersects = planes.every(
                    ([nx, ny, nz, offset]) =>
                        nx * center[0] + ny * center[1] + nz * center[2] + offset >= minDistance,
                );
                if (intersects) localLightIndices[clusterIndex].push(index);
            }
        }
    }
    return { globalLightIndices, localLightIndices, lightBounds };
}

/** Prepare the view-space bounds once, before CPU or GPU intersection tests. */
function prepareClusterLights(worldToView: Mat4Arg, lights: readonly I_ClusterLight[]) {
    if (worldToView.length !== 16 || !Array.from(worldToView).every(Number.isFinite)) {
        throw new RangeError('Cluster light lists require a finite world-to-view matrix');
    }
    const globalLightIndices: number[] = [];
    const lightBounds = lights.map((light, index) => {
        if (light.kind === E_lightType.ambient) return undefined;
        const bounds = getLightBounds(light, worldToView);
        if (bounds === undefined) globalLightIndices.push(index);
        return bounds;
    });
    return { globalLightIndices, lightBounds };
}

export default prepareClusterLights;
