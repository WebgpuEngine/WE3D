import {
    createDefaultGltfMaterialDescription,
    DirectionalLight,
    E_ToneMappingType,
    GltfPBRMaterial,
    initScene,
    Mesh,
    PerspectiveCamera,
    PlaneGeometry,
    type IV_PerspectiveCamera,
} from '@we3d';
import { renderFrame, resizeScene } from './frame';

const params = new URLSearchParams(location.search);
const renderMode = params.get('mode') === 'forwardRender' ? 'forwardRender' : 'clusteredForward';
const singleLight = params.get('lights') === '1';
const url = (mode: string, light: boolean) => `?mode=${mode}&lights=${light ? '1' : '0'}`;
document.querySelector('#example')!.innerHTML = `
    <nav><a href="/examples/clusteredForward/index.html">返回 Clustered Forward 示例</a></nav>
    <h1>gltfPbr 相机附件与 HDR</h1>
    <nav aria-label="验证模式">
        <a href="${url('clusteredForward', singleLight)}">Clustered Forward</a> ·
        <a href="${url('forwardRender', singleLight)}">S2 Forward 对照</a> ·
        <a href="${url(renderMode, false)}">无灯与自发光</a> ·
        <a href="${url(renderMode, true)}">单灯 MR</a>
    </nav>
    <p><button id="clear" type="button" disabled>清空几何</button>
        <button id="resize" type="button" disabled>调整 A 尺寸</button></p>
    <p><output id="status" role="status">正在初始化 WebGPU</output></p>
    <div style="display:flex; align-items:flex-start; gap:16px; flex-wrap:wrap">
        <figure style="margin:0"><figcaption>相机 A · Canvas</figcaption>
            <canvas id="render" style="display:block; width:600px; height:600px; background:black"></canvas></figure>
        <figure id="secondary" style="margin:0"><figcaption>相机 B · 离屏输出</figcaption>
            <canvas id="preview" width="320" height="240" style="display:block; background:black"></canvas></figure>
    </div>`;

const clear = document.querySelector<HTMLButtonElement>('#clear')!;
const resize = document.querySelector<HTMLButtonElement>('#resize')!;
const preview = document.querySelector<HTMLCanvasElement>('#preview')!;
const status = document.querySelector<HTMLOutputElement>('#status')!;

function createPlane(size: number, z: number, emissive: [number, number, number], strength = 1) {
    const description = createDefaultGltfMaterialDescription();
    description.pbrMetallicRoughness.baseColorFactor = singleLight ? [0.6, 0.35, 0.15, 1] : [0, 0, 0, 1];
    description.pbrMetallicRoughness.metallicFactor = 0.25;
    description.pbrMetallicRoughness.roughnessFactor = 0.5;
    description.emissiveFactor = singleLight ? [0, 0, 0] : emissive;
    description.extensions.KHR_materials_emissive_strength = { emissiveStrength: strength };
    return new Mesh({
        material: new GltfPBRMaterial({ description }),
        attributes: { geometry: new PlaneGeometry({ width: size, height: size }) },
        position: [0, 0, z],
    });
}

async function updatePreview(device: GPUDevice, texture: GPUTexture) {
    const { width, height, format } = texture;
    const bytesPerPixel = format === 'rgba16float' ? 8 : 4;
    const bytesPerRow = Math.ceil(width * bytesPerPixel / 256) * 256;
    const buffer = device.createBuffer({ size: height * bytesPerRow, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    try {
        const encoder = device.createCommandEncoder();
        encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, { width, height });
        device.queue.submit([encoder.finish()]);
        await buffer.mapAsync(GPUMapMode.READ);
        const input = new DataView(buffer.getMappedRange());
        const output = new ImageData(width, height);
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const offset = y * bytesPerRow + x * bytesPerPixel;
                for (let channel = 0; channel < 4; channel++) {
                    const index = (y * width + x) * 4 + channel;
                    if (format === 'rgba16float') {
                        const bits = input.getUint16(offset + 2 * channel, true);
                        const exponent = (bits >> 10) & 31;
                        const fraction = (bits & 1023) / 1024;
                        const value = exponent === 0 ? fraction * 2 ** -14 : (1 + fraction) * 2 ** (exponent - 15);
                        output.data[index] = bits & 0x8000 ? 0 : value * 255;
                    } else {
                        const source = format.startsWith('bgra') && channel < 3 ? 2 - channel : channel;
                        output.data[index] = input.getUint8(offset + source);
                    }
                }
            }
        }
        preview.getContext('2d')!.putImageData(output, 0, 0);
    } finally {
        buffer.destroy();
    }
}

try {
    const scene = await initScene({
        runImmediately: true,
        initConfig: { canvas: 'render', renderMode, useDevicePixelRatio: false, toneMapping: E_ToneMappingType.linear, backgroudColor: [0, 0, 0, 1] },
    });
    scene.lightsManager.ambientLight.Intensity = 0;
    const cameraOptions: IV_PerspectiveCamera = { aspect: 1, fov: Math.PI / 3, near: 0.1, far: 10, position: [0, 0, 3], lookAt: [0, 0, 0] };
    const a = new PerspectiveCamera(cameraOptions);
    await scene.add(a);
    const b = renderMode === 'clusteredForward' ? new PerspectiveCamera({
        ...cameraOptions, enablePicking: true, size: { width: 320, height: 240 },
        viewport: { x: 16, y: 24, width: 288, height: 192, minDepth: 0, maxDepth: 1 },
        backGroundColor: [0, 0.125, 0.25, 1],
    }) : undefined;
    if (b) await scene.add(b);
    else document.querySelector<HTMLElement>('#secondary')!.hidden = true;

    const near = await scene.add(createPlane(1.2, 0.25, [1, 0.125, 0.0625], 2));
    const far = await scene.add(createPlane(2.4, 0, [0.125, 0.25, 0.5]));
    if (singleLight) await scene.add(new DirectionalLight({ direction: [0, 0, 1], color: [1, 1, 1], intensity: 2, shadow: false }));
    scene.cameraManager.toneMappingDCG.setToneMappingExposure(singleLight ? 1 : 0.25);

    const draw = async () => {
        clear.disabled = true;
        resize.disabled = true;
        scene.device.pushErrorScope('validation');
        try {
            await renderFrame(scene);
            if (b) await updatePreview(scene.device, scene.cameraManager.GBufferManager.GBuffer[b.UUID].finalRender.color);
        } finally {
            const error = await scene.device.popErrorScope();
            if (error) throw new Error(error.message);
        }
        status.value = `已呈现 ${renderMode} · A ${scene.canvas.width}×${scene.canvas.height}${b ? ' · B 320×240（含 ID）' : ''}`;
        clear.disabled = !b;
        resize.disabled = false;
    };
    await draw();
    clear.onclick = async () => {
        near.Visible = !near.Visible;
        far.Visible = near.Visible;
        clear.textContent = near.Visible ? '清空几何' : '恢复几何';
        await draw();
    };
    resize.onclick = async () => {
        await resizeScene(scene, scene.canvas.width === 600 ? 800 : 600, 600);
        await draw();
    };
} catch (error) {
    status.value = String(error);
    throw error;
}
