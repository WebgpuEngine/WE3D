import {
    createDefaultGltfMaterialDescription,
    DirectionalLight,
    E_ToneMappingType,
    GltfPBRMaterial,
    initScene,
    Mesh,
    PerspectiveCamera,
    PlaneGeometry,
    PointLight,
    SpotLight,
    type Scene,
} from '@we3d';

export const cameraOptions = {
    aspect: 1, fov: Math.PI / 3, near: 0.1, far: 10,
    position: [0, 0, 3], lookAt: [0, 0, 0],
} as const;

export async function createLitScene(canvas: string, renderMode: 'forwardRender' | 'clusteredForward') {
    const scene = await initScene({
        runImmediately: true,
        initConfig: {
            canvas, renderMode, useDevicePixelRatio: false,
            toneMapping: E_ToneMappingType.linear, backgroudColor: [0, 0, 0, 1],
        },
    });
    scene.lightsManager.ambientLight.Intensity = 0;
    scene.clusterLightManager.diagnostics = true;
    const camera = new PerspectiveCamera({ ...cameraOptions, position: [0, 0, 3], lookAt: [0, 0, 0] });
    await scene.add(camera);
    const description = createDefaultGltfMaterialDescription();
    Object.assign(description.pbrMetallicRoughness, {
        baseColorFactor: [0.64, 0.56, 0.46, 1], metallicFactor: 0, roughnessFactor: 0.7,
    });
    await scene.add(new Mesh({
        material: new GltfPBRMaterial({ description }),
        attributes: { geometry: new PlaneGeometry({ width: 3.2, height: 3.2 }) },
    }));
    return { scene, camera };
}

export async function addLights(scene: Scene) {
    const sun = new DirectionalLight({ direction: [0, 0, 1], intensity: 0.4, shadow: false });
    const point = new PointLight({ position: [-0.72, 0, 0.32], color: [1, 0.35, 0.12], distance: 0.9, intensity: 3, shadow: false });
    const spot = new SpotLight({
        position: [0.35, 0, 0.55], direction: [-0.35, 0, -1], isLookAt: false,
        angle: 0.28, angleOut: 0.6, distance: 1.2, intensity: 8, color: [0.12, 0.48, 1], shadow: false,
    });
    for (const light of [sun, point, spot]) await scene.add(light);
    return { sun, point, spot };
}

export async function readBuffer(device: GPUDevice, size: number, copy: (encoder: GPUCommandEncoder, target: GPUBuffer) => void) {
    const target = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    try {
        const encoder = device.createCommandEncoder();
        copy(encoder, target);
        device.queue.submit([encoder.finish()]);
        await target.mapAsync(GPUMapMode.READ);
        return target.getMappedRange().slice(0);
    } finally {
        target.destroy();
    }
}

export async function readTable(scene: Scene, camera: PerspectiveCamera) {
    const frame = scene.clusterLightManager.getFrame(camera.UUID)!;
    const words = new Uint32Array(await readBuffer(scene.device, frame.buffer.size, (encoder, target) =>
        encoder.copyBufferToBuffer(frame.buffer, 0, target, 0, target.size),
    ));
    const overflowCount = Array.from({ length: words[9] }, (_, i) => words[words[15] + i * 2 + 1])
        .filter((count) => count === 0xffffffff).length;
    return { words, frame, overflowCount };
}

export function describeProbe(table: Awaited<ReturnType<typeof readTable>>, x: number, y: number, depth = 3) {
    const { words, frame } = table;
    const coordinates = frame.grid?.getClusterCoordinates(x + 0.5, y + 0.5, depth);
    if (words[10] || !coordinates) return '全灯回退';
    const { index } = coordinates;
    const record = words[15] + 2 * index;
    const localCount = words[record + 1];
    const global = Array.from(words.subarray(words[13], words[13] + words[14]));
    if (localCount === 0xffffffff) return `簇 ${index} · 溢出，全灯回退`;
    const local = Array.from(words.subarray(words[record], words[record] + localCount));
    return `簇 ${index} · 全局 [${global}] · 局部 [${local}] · ${global.length + local.length} 个候选`;
}

function decodeHalf(bits: number) {
    const exponent = (bits >> 10) & 31;
    const fraction = (bits & 1023) / 1024;
    return (bits & 0x8000 ? -1 : 1) * (exponent === 31 ? NaN :
        exponent ? (1 + fraction) * 2 ** (exponent - 15) : fraction * 2 ** -14);
}

export async function readHDR(scene: Scene, texture: GPUTexture, points: readonly (readonly [number, number])[]) {
    const bytes = await readBuffer(scene.device, points.length * 256, (encoder, target) => {
        for (const [i, origin] of points.entries()) {
            encoder.copyTextureToBuffer({ texture, origin: [...origin] }, { buffer: target, offset: i * 256 }, [1, 1]);
        }
    });
    return points.map((_, index) => Array.from(new Uint16Array(bytes, index * 256, 3), decodeHalf));
}

export async function showCamera(scene: Scene, camera: PerspectiveCamera, canvas: HTMLCanvasElement) {
    const texture = scene.cameraManager.GBufferManager.GBuffer[camera.UUID].finalRender.color;
    const half = texture.format === 'rgba16float';
    const pixelSize = half ? 8 : 4;
    const bytesPerRow = Math.ceil(texture.width * pixelSize / 256) * 256;
    const bytes = new DataView(await readBuffer(scene.device, texture.height * bytesPerRow, (encoder, buffer) =>
        encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, [texture.width, texture.height]),
    ));
    canvas.width = texture.width;
    canvas.height = texture.height;
    const image = new ImageData(texture.width, texture.height);
    const bgra = texture.format.startsWith('bgra');
    for (let y = 0; y < texture.height; y++) {
        for (let x = 0; x < texture.width; x++) {
            const source = y * bytesPerRow + x * pixelSize;
            const target = (y * texture.width + x) * 4;
            for (let channel = 0; channel < 3; channel++) {
                image.data[target + channel] = half
                    ? decodeHalf(bytes.getUint16(source + channel * 2, true)) * 255
                    : bytes.getUint8(source + (bgra ? 2 - channel : channel));
            }
            image.data[target + 3] = 255;
        }
    }
    canvas.getContext('2d')!.putImageData(image, 0, 0);
}
