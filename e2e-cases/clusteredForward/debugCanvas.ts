import type ClusterFixture from '../../public/fixtures/clusteredForward/s3-2.json';

export async function loadFixture(): Promise<typeof ClusterFixture> {
    const response = await fetch('/fixtures/clusteredForward/s3-2.json');
    if (!response.ok) throw new Error(`Cluster fixture failed to load (${response.status})`);
    return await response.json();
}

export function getCanvas() {
    const canvas = document.querySelector<HTMLCanvasElement>('#render')!;
    canvas.width = canvas.clientWidth;
    canvas.height = canvas.clientHeight;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#000000';
    context.fillRect(0, 0, canvas.width, canvas.height);
    return { canvas, context };
}
