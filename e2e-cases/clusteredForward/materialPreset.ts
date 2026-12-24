import { DirectionalLight, E_ToneMappingType, initScene, PerspectiveCamera } from '@we3d';
import { cameraOptions, readHDR } from '../../examples/clusteredForward/directLights';
import { renderFrame } from '../../examples/clusteredForward/frame';
import {
    addCoverage,
    addEnvironment,
    addShadowScene,
} from '../../examples/clusteredForward/materialPresets';

type Preset = 'coverage' | 'ibl' | 'mixed' | 'shadow';

export async function renderMaterialPreset(preset: Preset) {
    const scene = await initScene({
        runImmediately: true,
        initConfig: {
            canvas: 'render',
            renderMode: 'clusteredForward',
            useDevicePixelRatio: false,
            toneMapping: E_ToneMappingType.linear,
            backgroudColor: [0, 0, 0, 1],
        },
    });
    scene.device.addEventListener('uncapturederror', ({ error }) => {
        console.error(error.message);
    });
    scene.device.pushErrorScope('validation');
    try {
        scene.lightsManager.ambientLight.Intensity = 0;
        const camera = new PerspectiveCamera({
            ...cameraOptions,
            position: [0, 0, 3],
            lookAt: [0, 0, 0],
            enablePicking: true,
        });
        await scene.add(camera);
        const { color } =
            scene.cameraManager.GBufferManager.GBuffer[camera.UUID].clusteredForward!.GBuffer;
        const toPixel = (x: number, y: number): [number, number] => [
            Math.floor(((x + 0.5) * color.width) / 420),
            Math.floor(((y + 0.5) * color.height) / 420),
        ];

        if (preset === 'coverage') {
            await scene.add(
                new DirectionalLight({ direction: [0, 0, 1], intensity: 1.4, shadow: false }),
            );
            const probes = await addCoverage(scene);
            await renderFrame(scene);
            const rgb = await readHDR(
                scene,
                color,
                probes.slice(0, 5).map(([, x, y]) => toPixel(x, y)),
            );
            if (!(rgb[0][2] > rgb[0][0] && rgb[1][0] > rgb[1][2] && rgb[2][0] > rgb[2][2])) {
                throw new Error('MASK coverage differs below, at, or above the cutoff');
            }
            // S3-4 镜像绕序：负行列式单面探针（rgb[3]）须与普通 unlit 探针（rgb[4]）同色且非黑。
            const mirror = rgb[3];
            const normal = rgb[4];
            if (
                !mirror.every(Number.isFinite) ||
                !(mirror[1] > 0.05) ||
                mirror.some((v, i) => Math.abs(v - normal[i]) > 0.02)
            ) {
                throw new Error('Mirrored single-sided probe must match the normal unlit probe');
            }
            const pick = scene.pickupManager.register({
                action: { button: 0 },
                callback: () => {},
            });
            const [, holeX, holeY] = probes[0];
            const [, keptX, keptY] = probes[1];
            const hole = await pick.getTargetID(...toPixel(holeX, holeY));
            const kept = await pick.getTargetID(...toPixel(keptX, keptY));
            const clear = await pick.getTargetID(0, 0);
            if (
                !hole ||
                !kept ||
                !hole.nodeID ||
                !kept.nodeID ||
                hole.nodeID === kept.nodeID ||
                (clear && clear.nodeID !== 0)
            ) {
                throw new Error(
                    'Expected distinct foreground and background picks and an empty corner',
                );
            }
        } else if (preset === 'shadow') {
            const { batches } = await addShadowScene(scene);
            if (batches === 0) throw new Error('No shadow caster submitted after light removal');
            const [shadow, lit] = await readHDR(scene, color, [
                toPixel(221, 245),
                toPixel(285, 235),
            ]);
            if (!Number.isFinite(shadow[0]) || !(lit[0] > 0.05 && shadow[0] < lit[0] * 0.5)) {
                throw new Error(
                    'The expected shadow on the receiver is not darker than the lit probe',
                );
            }
        } else {
            const probes = await addEnvironment(scene, preset === 'mixed');
            await renderFrame(scene);
            const rgb = await readHDR(
                scene,
                color,
                probes.map(([, x, y]) => toPixel(x, y)),
            );
            if (
                !rgb.every(
                    (sample) => sample.every(Number.isFinite) && sample.some((v) => v > 0.02),
                )
            ) {
                throw new Error('An IBL material probe is dark or invalid');
            }
        }
    } finally {
        const validation = await scene.device.popErrorScope();
        if (validation) throw new Error(validation.message);
    }
}
