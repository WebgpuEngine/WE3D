import { mat4d, vec3d, vec4d, type Mat4Arg } from 'wgpu-matrix';
import type { I_viewport } from '../command/base';

type T_ClusterRect = Readonly<Pick<I_viewport, 'x' | 'y' | 'width' | 'height'>>;

export interface IV_ClusterGrid {
    size: { width: number; height: number };
    viewport?: T_ClusterRect;
    near: number;
    far: number;
    /** Camera projection as used for rendering, with forward along view-space −Z. */
    projection: Mat4Arg;
    tileWidth?: number;
    tileHeight?: number;
    /** Screen-space tile count; tileWidth/tileHeight take precedence when provided. */
    tileCountX?: number;
    tileCountY?: number;
    depthSlices?: number;
    depthMode?: 'linear' | 'exponential';
}

interface I_ClusterCoordinates {
    tx: number;
    ty: number;
    tz: number;
    index: number;
}

type T_ClusterPlane = readonly [nx: number, ny: number, nz: number, offset: number];

/** Per-camera CPU reference for physical-pixel tiles and positive view-depth slices. */
export class ClusterGrid {
    readonly viewport: T_ClusterRect;
    readonly columns: number;
    readonly rows: number;
    readonly depthSlices: number;
    readonly tileWidth: number;
    readonly tileHeight: number;
    readonly clusterCount: number;
    private readonly depthEdges: Float32Array;
    private readonly inverseProjection: Float64Array;

    constructor(input: IV_ClusterGrid) {
        const {
            size,
            near,
            far,
            projection,
            tileWidth,
            tileHeight,
            tileCountX = 32,
            tileCountY = 18,
            depthSlices = 48,
            depthMode = 'exponential',
        } = input;
        if (
            ![size.width, size.height, tileCountX, tileCountY, depthSlices].every(
                (value) => Number.isSafeInteger(value) && value > 0,
            )
        ) {
            throw new RangeError(
                'Cluster grid requires positive integer texture, tile count and slice dimensions',
            );
        }
        const { x, y, width, height } = input.viewport ?? { x: 0, y: 0, ...size };
        if (
            ![x, y, width, height].every(Number.isFinite) ||
            x < 0 ||
            y < 0 ||
            width <= 0 ||
            height <= 0 ||
            x + width > size.width ||
            y + height > size.height
        ) {
            throw new RangeError('Cluster viewport must fit inside the camera texture');
        }
        const resolvedTileWidth = tileWidth ?? Math.max(1, Math.round(width / tileCountX));
        const resolvedTileHeight = tileHeight ?? Math.max(1, Math.round(height / tileCountY));
        if (
            ![resolvedTileWidth, resolvedTileHeight].every(
                (value) => Number.isSafeInteger(value) && value > 0,
            )
        ) {
            throw new RangeError('Cluster tile dimensions must be positive integers');
        }
        if (!Number.isFinite(near) || !Number.isFinite(far) || !(near > 0 && far > near)) {
            throw new RangeError('Cluster depth range must satisfy 0 < near < far');
        }
        if (
            projection.length !== 16 ||
            !Array.from(projection).every(Number.isFinite) ||
            projection[11] >= 0 ||
            projection[15] !== 0
        ) {
            throw new RangeError('Cluster grid requires a finite perspective projection');
        }
        this.inverseProjection = mat4d.inverse(projection);
        if (!this.inverseProjection.every(Number.isFinite)) {
            throw new RangeError('Cluster projection must be invertible');
        }

        this.viewport = Object.freeze({ x, y, width, height });
        this.tileWidth = resolvedTileWidth;
        this.tileHeight = resolvedTileHeight;
        this.columns = Math.ceil(width / resolvedTileWidth);
        this.rows = Math.ceil(height / resolvedTileHeight);
        this.depthSlices = depthSlices;
        this.clusterCount = this.columns * this.rows * depthSlices;
        if (!Number.isSafeInteger(this.clusterCount) || this.clusterCount > 0xffffffff) {
            throw new RangeError('Cluster grid exceeds the cluster index range');
        }

        this.depthEdges = new Float32Array(depthSlices + 1);
        this.depthEdges[0] = near;
        if (!(
            this.depthEdges[0] > 0 &&
            Math.fround(far) > this.depthEdges[0] &&
            Number.isFinite(Math.fround(far))
        )) {
            throw new RangeError('Cluster depth bounds must be distinct positive f32 values');
        }
        const ratio = far / near;
        for (let edge = 1; edge <= depthSlices; edge++) {
            this.depthEdges[edge] =
                edge === depthSlices
                    ? far
                    : depthMode === 'exponential'
                      ? near * Math.pow(ratio, edge / depthSlices)
                      : near + (far - near) * (edge / depthSlices);
            if (this.depthEdges[edge] <= this.depthEdges[edge - 1]) {
                throw new RangeError('Cluster depth edges must increase after f32 rounding');
            }
        }
    }

    getDepthEdges(): Float32Array {
        return this.depthEdges.slice();
    }

    getClusterCoordinates(
        pixelX: number,
        pixelY: number,
        viewDepth: number,
    ): I_ClusterCoordinates | undefined {
        const { x, y, width, height } = this.viewport;
        const localX = pixelX - x;
        const localY = pixelY - y;
        const depth = Math.fround(viewDepth);
        if (!(
            localX >= 0 &&
            localX < width &&
            localY >= 0 &&
            localY < height &&
            depth >= this.depthEdges[0] &&
            depth <= this.depthEdges[this.depthSlices]
        )) {
            return undefined;
        }
        const tx = Math.floor(localX / this.tileWidth);
        const ty = Math.floor(localY / this.tileHeight);
        let low = 0;
        let high = this.depthSlices;
        while (high - low > 1) {
            const mid = Math.floor((low + high) / 2);
            if (depth < this.depthEdges[mid]) high = mid;
            else low = mid;
        }
        return { tx, ty, tz: low, index: this.getClusterIndex(tx, ty, low) };
    }

    getClusterIndex(tx: number, ty: number, tz: number): number {
        if (
            !Number.isInteger(tx) ||
            !Number.isInteger(ty) ||
            !Number.isInteger(tz) ||
            tx < 0 ||
            tx >= this.columns ||
            ty < 0 ||
            ty >= this.rows ||
            tz < 0 ||
            tz >= this.depthSlices
        ) {
            throw new RangeError('Cluster coordinates are out of range');
        }
        return tx + this.columns * (ty + this.rows * tz);
    }

    getTileBounds(tx: number, ty: number): T_ClusterRect {
        this.getClusterIndex(tx, ty, 0);
        const localX = tx * this.tileWidth;
        const localY = ty * this.tileHeight;
        return {
            x: this.viewport.x + localX,
            y: this.viewport.y + localY,
            width: Math.min(this.tileWidth, this.viewport.width - localX),
            height: Math.min(this.tileHeight, this.viewport.height - localY),
        };
    }

    /** Returns near corners followed by far corners, each in clockwise screen order. */
    getClusterFrustum(index: number): {
        corners: readonly Float64Array[];
        planes: readonly T_ClusterPlane[];
    } {
        if (!Number.isInteger(index) || index < 0 || index >= this.clusterCount) {
            throw new RangeError('Cluster index is out of range');
        }
        const tx = index % this.columns;
        const row = Math.floor(index / this.columns);
        const ty = row % this.rows;
        const tz = Math.floor(row / this.rows);
        const tile = this.getTileBounds(tx, ty);
        const left = tile.x;
        const right = left + tile.width;
        const top = tile.y;
        const bottom = top + tile.height;
        const rays = [
            this.getRay(left, top),
            this.getRay(right, top),
            this.getRay(right, bottom),
            this.getRay(left, bottom),
        ];
        const inside = this.getRay(left + tile.width / 2, top + tile.height / 2);
        const near = this.depthEdges[tz];
        const far = this.depthEdges[tz + 1];
        const corners = [near, far].flatMap((depth) => rays.map((ray) => vec3d.scale(ray, depth)));
        const planes: T_ClusterPlane[] = rays.map((ray, i) => {
            const normal = vec3d.cross(ray, rays[(i + 1) % rays.length]);
            const scale = (vec3d.dot(normal, inside) < 0 ? -1 : 1) / Math.hypot(...normal);
            return [normal[0] * scale, normal[1] * scale, normal[2] * scale, 0];
        });
        planes.push([0, 0, -1, -near], [0, 0, 1, far]);
        return { corners, planes };
    }

    private getRay(pixelX: number, pixelY: number): Float64Array {
        const { x, y, width, height } = this.viewport;
        const ndcX = (2 * (pixelX - x)) / width - 1;
        const ndcY = 1 - (2 * (pixelY - y)) / height;
        // At a fixed clip depth the homogeneous divide cancels when setting view Z to −1.
        const ray = vec4d.transformMat4([ndcX, ndcY, 0.5, 1], this.inverseProjection);
        return vec3d.fromValues(ray[0] / -ray[2], ray[1] / -ray[2], -1);
    }
}
