import {
    createDefaultGltfMaterialDescription,
    DirectionalLight,
    E_ToneMappingType,
    GltfPBRMaterial,
    initScene,
    Mesh,
    PerspectiveCamera,
    PlaneGeometry,
    type Scene,
} from '@we3d';

const canvas = document.querySelector<HTMLCanvasElement>('#render')!;
const preview = document.querySelector<HTMLCanvasElement>('#preview')!;
const status = document.querySelector<HTMLOutputElement>('#status')!;

function decodeHalf(bits: number): number {
    const exponent = (bits >> 10) & 31;
    const fraction = (bits & 1023) / 1024;
    const magnitude = exponent ? (1 + fraction) * 2 ** (exponent - 15) : fraction * 2 ** -14;
    return exponent === 31 ? NaN : (bits & 0x8000 ? -1 : 1) * magnitude;
}

async function readBuffer(
    device: GPUDevice,
    size: number,
    copy: (encoder: GPUCommandEncoder, buffer: GPUBuffer) => void,
) {
    const buffer = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    try {
        const encoder = device.createCommandEncoder();
        copy(encoder, buffer);
        device.queue.submit([encoder.finish()]);
        await buffer.mapAsync(GPUMapMode.READ);
        return buffer.getMappedRange().slice(0);
    } finally {
        buffer.unmap();
        buffer.destroy();
    }
}

async function showCamera(scene: Scene, camera: PerspectiveCamera, target: HTMLCanvasElement) {
    const texture = scene.cameraManager.GBufferManager.GBuffer[camera.UUID].finalRender.color;
    const pixelSize = 8;
    const bytesPerRow = Math.ceil((texture.width * pixelSize) / 256) * 256;
    const bytes = new DataView(
        await readBuffer(scene.device, texture.height * bytesPerRow, (encoder, buffer) =>
            encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, [texture.width, texture.height]),
        ),
    );
    target.width = texture.width;
    target.height = texture.height;
    const image = new ImageData(texture.width, texture.height);
    for (let y = 0; y < texture.height; y++) {
        for (let x = 0; x < texture.width; x++) {
            const src = y * bytesPerRow + x * pixelSize;
            const dst = (y * texture.width + x) * 4;
            for (let c = 0; c < 3; c++) {
                image.data[dst + c] = decodeHalf(bytes.getUint16(src + c * 2, true)) * 255;
            }
            image.data[dst + 3] = 255;
        }
    }
    target.getContext('2d')!.putImageData(image, 0, 0);
}

async function plate(
    scene: Scene,
    position: [number, number, number],
    size: number,
    color: [number, number, number, number],
    kind: 'opaque' | 'glass' | 'blend' = 'opaque',
) {
    const d = createDefaultGltfMaterialDescription();
    d.shadingModel = 'unlit';
    d.alphaMode = kind === 'blend' ? 'BLEND' : 'OPAQUE';
    Object.assign(d.pbrMetallicRoughness, { baseColorFactor: color, metallicFactor: 0, roughnessFactor: 1 });
    if (kind === 'glass') {
        d.shadingModel = 'pbr';
        d.extensions['KHR_materials_transmission'] = { transmissionFactor: 1 };
        d.extensions['KHR_materials_ior'] = { ior: 1.5, compatibilityMode: false };
        d.featureIds.push('ext.transmission', 'ext.ior');
        d.featureMask = '0x0000000002000000';
    }
    return await scene.add(
        new Mesh({
            position,
            material: new GltfPBRMaterial({ description: d }),
            attributes: { geometry: new PlaneGeometry({ width: size, height: size }) },
        }),
    );
}

const scene = await initScene({
    initConfig: {
        canvas: canvas.id,
        renderMode: 'deferRender',
        useDevicePixelRatio: false,
        toneMapping: E_ToneMappingType.linear,
        backgroudColor: [0, 0, 0, 1],
    },
});
scene.lightsManager.ambientLight.Intensity = 0;
await scene.add(new DirectionalLight({ direction: [0, 0, 1], intensity: 0.6, shadow: false }));

// 两组场景在世界空间上充分分离（X=-4 / +4），视野收窄，保证 A 只看暖色、B 只看冷色。
const AX = -4;
const BX = 4;

// 相机 A：默认相机，看暖色背板（X=-4）
const cameraA = new PerspectiveCamera({
    fov: Math.PI / 5, aspect: 4 / 3, near: 0.1, far: 20,
    position: [AX, 0, 2.4], lookAt: [AX, 0, 0],
});
await scene.add(cameraA);
// 相机 B：非默认相机，看冷色背板（X=+4），独立尺寸
const cameraB = new PerspectiveCamera({
    fov: Math.PI / 5, aspect: 4 / 3, near: 0.1, far: 20,
    position: [BX, 0, 2.4], lookAt: [BX, 0, 0],
    size: { width: 320, height: 240 },
    viewport: { x: 12, y: 16, width: 296, height: 208, minDepth: 0, maxDepth: 1 },
});
await scene.add(cameraB);

// A 的暖色不透明背板 + 透射薄面
await plate(scene, [AX, 0, -1.2], 2.2, [0.85, 0.32, 0.12, 1]);
await plate(scene, [AX, 0, 0], 1.4, [1, 1, 1, 1], 'glass');
// B 的冷色不透明背板 + 透射薄面
const bBackdrop = await plate(scene, [BX, 0, -1.2], 2.2, [0.1, 0.45, 0.9, 1]);
await plate(scene, [BX, 0, 0], 1.4, [1, 1, 1, 1], 'glass');
// B 侧遮挡块（unlit 不透明）
const blocker = await plate(scene, [BX - 0.34, 0.28, 0.5], 0.42, [0.95, 0.95, 0.3, 1]);
blocker.Visible = false;
// B 侧 BLEND 片
const blend = await plate(scene, [BX + 0.3, -0.3, 0.35], 0.5, [0.2, 0.9, 0.35, 0.45], 'blend');
blend.Visible = false;

async function draw() {
    scene.clock.update();
    await scene.onBeforeUpdate();
    await scene.update();
    scene.render();
    await scene.renderToSurface();
    await scene.cleanUp();
    await scene.device.queue.onSubmittedWorkDone();
    await showCamera(scene, cameraB, preview);
    const snapA = scene.cameraManager.getTransmissionBackdrop(cameraA.UUID);
    const snapB = scene.cameraManager.getTransmissionBackdrop(cameraB.UUID);
    status.value = [
        `A 快照 ${snapA ? `${snapA.width}×${snapA.height} · ${snapA.mipLevelCount} mip · v${snapA.version}` : '无'}`,
        `B 快照 ${snapB ? `${snapB.width}×${snapB.height} · ${snapB.mipLevelCount} mip · v${snapB.version}` : '无'}`,
        `B FixedSize ${cameraB.FixedSize}`,
        `预期：A 玻璃内暖色，B 玻璃内冷色`,
    ].join('\n');
}

document.querySelector<HTMLButtonElement>('#toggle-b-backdrop')!.onclick = () => {
    bBackdrop.Visible = !bBackdrop.Visible;
    void draw();
};
document.querySelector<HTMLButtonElement>('#toggle-blocker')!.onclick = () => {
    blocker.Visible = !blocker.Visible;
    void draw();
};
document.querySelector<HTMLButtonElement>('#toggle-blend')!.onclick = () => {
    blend.Visible = !blend.Visible;
    void draw();
};
document.querySelector<HTMLButtonElement>('#toggle-fixed')!.onclick = () => {
    cameraB.FixedSize = !cameraB.FixedSize;
    void draw().then(() => {
        status.value += '\n（FixedSize 仅影响后续 resize）';
    });
};

await draw();
