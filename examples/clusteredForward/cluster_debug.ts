import { ClusterGrid, type IV_ClusterGrid } from '@we3d';
import { mat4d, vec4d, type Mat4Arg, type Vec3Arg } from 'wgpu-matrix';

type S3Fixture = typeof import('../../public/fixtures/clusteredForward/s3-2.json');
type DebugCamera = Omit<IV_ClusterGrid, 'projection'> & { fovDegrees: number };

export async function loadClusterFixture(): Promise<S3Fixture> {
    const response = await fetch('/fixtures/clusteredForward/s3-2.json');
    if (!response.ok) throw new Error(`读取分簇样本失败 (${response.status})`);
    return response.json() as Promise<S3Fixture>;
}

export function createDebugCamera(input: DebugCamera, reversed = false) {
    const { width, height } = input.viewport ?? input.size;
    const perspective = reversed ? mat4d.perspectiveReverseZ : mat4d.perspective;
    const projection = perspective(input.fovDegrees * Math.PI / 180, width / height, input.near, input.far);
    return { projection, grid: new ClusterGrid({ ...input, projection }) };
}

export function projectViewPoint(projection: Mat4Arg, viewport: ClusterGrid['viewport'], position: Vec3Arg) {
    const [x, y, z, w] = vec4d.transformMat4([position[0], position[1], position[2], 1], projection);
    return {
        x: viewport.x + viewport.width * (1 + x / w) / 2,
        y: viewport.y + viewport.height * (1 - y / w) / 2,
        depth: z / w,
    };
}

export function createDebugCanvas(id: string, size: IV_ClusterGrid['size'], scale: number) {
    const canvas = document.querySelector<HTMLCanvasElement>(`#${id}`)!;
    canvas.width = size.width * scale;
    canvas.height = size.height * scale;
    const context = canvas.getContext('2d')!;
    context.scale(scale, scale);
    return { canvas, context };
}

export function getCanvasSample(event: MouseEvent, size: IV_ClusterGrid['size']): [number, number] {
    const bounds = (event.currentTarget as HTMLCanvasElement).getBoundingClientRect();
    return [
        (event.clientX - bounds.left) * size.width / bounds.width,
        (event.clientY - bounds.top) * size.height / bounds.height,
    ];
}
