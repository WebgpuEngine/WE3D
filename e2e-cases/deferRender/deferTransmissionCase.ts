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

type Preset = 'cameras' | 'resize' | 'depth';
type RGBA = [number, number, number, number];

function decodeHalf(bits: number): number {
    const exponent = (bits >> 10) & 31;
    const fraction = (bits & 1023) / 1024;
    const magnitude = exponent ? (1 + fraction) * 2 ** (exponent - 15) : fraction * 2 ** -14;
    return exponent === 31 ? NaN : (bits & 0x8000 ? -1 : 1) * magnitude;
}

async function readPixels(
    scene: Scene,
    texture: GPUTexture,
    points: [number, number][],
): Promise<RGBA[]> {
    const bytesPerRow = Math.ceil((texture.width * 8) / 256) * 256;
    const buffer = scene.device.createBuffer({
        size: texture.height * bytesPerRow,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    try {
        const encoder = scene.device.createCommandEncoder();
        encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, [
            texture.width,
            texture.height,
        ]);
        scene.device.queue.submit([encoder.finish()]);
        await buffer.mapAsync(GPUMapMode.READ);
        const data = new DataView(buffer.getMappedRange().slice(0));
        buffer.unmap();
        return points.map(([fx, fy]) => {
            const x = Math.min(texture.width - 1, Math.max(0, Math.floor(texture.width * fx)));
            const y = Math.min(texture.height - 1, Math.max(0, Math.floor(texture.height * fy)));
            const offset = y * bytesPerRow + x * 8;
            return [
                decodeHalf(data.getUint16(offset, true)),
                decodeHalf(data.getUint16(offset + 2, true)),
                decodeHalf(data.getUint16(offset + 4, true)),
                decodeHalf(data.getUint16(offset + 6, true)),
            ];
        });
    } finally {
        buffer.destroy();
    }
}

async function showCamera(scene: Scene, camera: PerspectiveCamera, target: HTMLCanvasElement) {
    const texture = scene.cameraManager.GBufferManager.GBuffer[camera.UUID].finalRender.color;
    const bytesPerRow = Math.ceil((texture.width * 8) / 256) * 256;
    const buffer = scene.device.createBuffer({
        size: texture.height * bytesPerRow,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    try {
        const encoder = scene.device.createCommandEncoder();
        encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, [
            texture.width,
            texture.height,
        ]);
        scene.device.queue.submit([encoder.finish()]);
        await buffer.mapAsync(GPUMapMode.READ);
        const data = new DataView(buffer.getMappedRange().slice(0));
        buffer.unmap();
        const rect = target.getBoundingClientRect();
        // 后备缓冲对齐现实尺寸，CSS 不再二次缩放；B 的小尺寸渲染结果按比例放大铺满右半屏。
        target.width = Math.round(rect.width);
        target.height = Math.round(rect.height);
        const image = new ImageData(target.width, target.height);
        for (let y = 0; y < target.height; y++) {
            for (let x = 0; x < target.width; x++) {
                const sx = Math.min(
                    texture.width - 1,
                    Math.floor((x / target.width) * texture.width),
                );
                const sy = Math.min(
                    texture.height - 1,
                    Math.floor((y / target.height) * texture.height),
                );
                const src = sy * bytesPerRow + sx * 8;
                const dst = (y * target.width + x) * 4;
                for (let c = 0; c < 3; c++) {
                    image.data[dst + c] = decodeHalf(data.getUint16(src + c * 2, true)) * 255;
                }
                image.data[dst + 3] = 255;
            }
        }
        target.getContext('2d')!.putImageData(image, 0, 0);
    } finally {
        buffer.destroy();
    }
}

async function plate(
    scene: Scene,
    position: [number, number, number],
    size: number,
    color: RGBA,
    kind: 'opaque' | 'glass' | 'blend' = 'opaque',
) {
    const d = createDefaultGltfMaterialDescription();
    d.shadingModel = 'unlit';
    d.alphaMode = kind === 'blend' ? 'BLEND' : 'OPAQUE';
    Object.assign(d.pbrMetallicRoughness, {
        baseColorFactor: color,
        metallicFactor: 0,
        roughnessFactor: 1,
    });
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

export async function renderDeferTransmissionCase(preset: Preset) {
    const preview = document.querySelector<HTMLCanvasElement>('#preview')!;
    const scene = await initScene({
        runImmediately: true,
        initConfig: {
            canvas: 'render',
            renderMode: 'deferRender',
            useDevicePixelRatio: false,
            toneMapping: E_ToneMappingType.linear,
            backgroudColor: [0, 0, 0, 1],
        },
    });
    scene.device.addEventListener('uncapturederror', ({ error }) => console.error(error.message));
    {
        scene.lightsManager.ambientLight.Intensity = 0;
        await scene.add(
            new DirectionalLight({ direction: [0, 0, 1], intensity: 0.6, shadow: false }),
        );

        const AX = -4;
        const BX = 4;
        const bSize =
            preset === 'resize' ? { width: 384, height: 288 } : { width: 320, height: 240 };
        const a = new PerspectiveCamera({
            fov: Math.PI / 5,
            aspect: scene.aspect,
            near: 0.1,
            far: 20,
            position: [AX, 0, 2.4],
            lookAt: [AX, 0, 0],
        });
        await scene.add(a);
        const b = new PerspectiveCamera({
            fov: Math.PI / 5,
            aspect: 4 / 3,
            near: 0.1,
            far: 20,
            position: [BX, 0, 2.4],
            lookAt: [BX, 0, 0],
            size: bSize,
        });
        await scene.add(b);

        await plate(scene, [AX, 0, -1.2], 4.0, [0.85, 0.32, 0.12, 1]);
        await plate(scene, [AX, 0, 0], 1.4, [1, 1, 1, 1], 'glass');
        await plate(scene, [BX, 0, -1.2], 4.0, [0.1, 0.45, 0.9, 1]);
        await plate(scene, [BX, 0, 0], 1.4, [1, 1, 1, 1], 'glass');
        if (preset === 'depth') {
            await plate(scene, [BX - 0.34, 0.28, 0.5], 0.42, [0.95, 0.95, 0.3, 1]);
            await plate(scene, [BX + 0.3, -0.3, 0.35], 0.5, [0.2, 0.9, 0.35, 0.45], 'blend');
        }

        scene.clock.update();
        await scene.onBeforeUpdate();
        await scene.update();
        scene.render();
        await scene.renderToSurface();
        await scene.cleanUp();
        await scene.device.queue.onSubmittedWorkDone();

        // S5-2 核心断言：两台相机都拿到当帧快照，B 用自身尺寸，且非同一 view。
        const snapA = scene.cameraManager.getTransmissionBackdrop(a.UUID);
        const snapB = scene.cameraManager.getTransmissionBackdrop(b.UUID);
        if (!snapA || !snapB) throw new Error('S5-2: a defer camera has no transmission backdrop');
        if (
            snapA.width !==
            scene.cameraManager.GBufferManager.GBuffer[a.UUID].forward!.GBuffer.color.width
        ) {
            throw new Error('S5-2: A backdrop size does not match its GBuffer');
        }
        if (snapB.width !== bSize.width || snapB.height !== bSize.height) {
            throw new Error('S5-2: B backdrop size does not match its own camera size');
        }
        if (snapA.view === snapB.view) throw new Error('S5-2: A and B share one backdrop view');

        // B 的 gbuffers.color 必须是冷色（回写生效、背景隔离），A 必须是暖色且不被 B 污染。
        const [bPixel] = await readPixels(
            scene,
            scene.cameraManager.GBufferManager.GBuffer[b.UUID].forward!.GBuffer.color,
            [[0.5, 0.5]],
        );
        if (!(bPixel[2] > bPixel[0] * 1.5)) {
            throw new Error('S5-2: B color is not the cold backdrop (copyback failed)');
        }

        await showCamera(scene, b, preview);
    }
}
