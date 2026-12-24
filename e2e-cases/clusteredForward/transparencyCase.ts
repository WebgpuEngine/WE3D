import { DirectionalLight, E_ToneMappingType, FXAA, initScene, PerspectiveCamera } from '@we3d';
import { cameraOptions, readHDR } from '../../examples/clusteredForward/directLights';
import { renderFrame } from '../../examples/clusteredForward/frame';
import {
    addBackdrop,
    addExitScene,
    addMixedTransparency,
    addSecondCamera,
    getHDR,
    plate,
} from '../../examples/clusteredForward/transparencyScenes';

type Preset = 'mixed' | 'blend' | 'exit' | 'volume' | 'resize' | 'picking';

export async function renderTransparencyCase(preset: Preset) {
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
    scene.device.addEventListener('uncapturederror', ({ error }) => console.error(error.message));
    scene.device.pushErrorScope('validation');
    try {
        scene.lightsManager.ambientLight.Intensity = 0;
        const a = new PerspectiveCamera({
            ...cameraOptions,
            position: [0, 0, 3],
            lookAt: [0, 0, 0],
            enablePicking: true,
        });
        await scene.add(a);
        await addBackdrop(scene);
        const backdrop = (camera: PerspectiveCamera) =>
            scene.cameraManager.getTransmissionBackdrop(camera.UUID);
        const draw = () => renderFrame(scene);
        const sample = async (x = 0.5, y = 0.5) => {
            const hdr = getHDR(scene, a);
            const [pixel] = await readHDR(scene, hdr, [
                [Math.floor(hdr.width * x), Math.floor(hdr.height * y)],
            ]);
            return pixel;
        };

        if (preset === 'mixed' || preset === 'blend') {
            const { glass, green, blocker } = await addMixedTransparency(scene);
            if (preset === 'blend') {
                glass.Visible = false;
                blocker.Visible = false;
                await draw();
                if (backdrop(a)) throw new Error('Pure BLEND prepared a transmission backdrop');
                return;
            }
            await draw();
            const [r, g, b] = await sample(0.33, 0.415);
            if (!(r > 0.8 && g > 0.75 && b < 0.3)) {
                throw new Error('The opaque foreground no longer occludes the transparent pass');
            }
            const front = await sample(0.56, 0.55);
            const snapshot = backdrop(a);
            green.Position = [0.22, -0.16, -0.52];
            await draw();
            const behind = await sample(0.56, 0.55);
            if (!snapshot || backdrop(a) !== snapshot || !(front[1] > behind[1] + 0.05)) {
                throw new Error(
                    'Transparent order or backdrop reuse differs after moving the green plate',
                );
            }
            return;
        }

        if (preset === 'exit' || preset === 'volume') {
            const { slab, light } = await addExitScene(
                scene,
                preset === 'volume' ? 'highIor' : 'volume',
            );
            light.Intensity = 0;
            await draw();
            const unlit = await sample();
            if (preset === 'volume') {
                slab.Visible = false;
                await draw();
                const receiver = await sample();
                slab.Visible = true;
                await draw();
                if (!(unlit[0] > 0 && unlit[0] < receiver[0] && unlit[2] > 0.2)) {
                    throw new Error('Unexpected tint through the high-IOR volume');
                }
                return;
            }
            const hdr = getHDR(scene, a);
            const grid = scene.clusterLightManager.getFrame(a.UUID)?.grid;
            const entryTile = grid?.getClusterCoordinates(hdr.width / 2, hdr.height / 2, 3);
            const exitTile = grid?.getClusterCoordinates(hdr.width / 2, hdr.height / 2, 3.75);
            if (!entryTile || !exitTile || entryTile.tz === exitTile.tz) {
                throw new Error('The light probe must cross a depth-slice boundary');
            }
            light.Intensity = 2;
            await draw();
            const lit = await sample();
            if (!(lit[0] > unlit[0] + 0.05)) {
                throw new Error(`Missing exit-only point light: off [${unlit}], on [${lit}]`);
            }
            return;
        }

        const b = await addSecondCamera(scene);
        await plate(scene, [0.32, 0, 0], 1.46, [0.9, 0.95, 1, 1], 'glass');
        await scene.add(
            new DirectionalLight({ direction: [0, 0, 1], intensity: 0.5, shadow: false }),
        );
        if (preset === 'resize') new FXAA({ scene });
        await draw();
        const aFirst = backdrop(a);
        const bFirst = backdrop(b);
        if (!aFirst || !bFirst || aFirst.view === bFirst.view) {
            throw new Error('The two cameras must have independent transmission views');
        }
        b.size = { width: 360, height: 280 };
        b.viewport = { x: 28, y: 24, width: 300, height: 230 };
        await scene.cameraManager.onResize();
        if (preset === 'resize') {
            await draw();
            const resized = backdrop(b);
            if (
                backdrop(a) !== aFirst ||
                !resized ||
                resized.version <= bFirst.version ||
                resized.view === bFirst.view ||
                resized.width !== 360 ||
                resized.height !== 280 ||
                resized.mipLevelCount !== 9
            ) {
                throw new Error('Resizing camera B must replace only its transmission view');
            }
            scene.reSize(scene.canvas.width, scene.canvas.height);
            await scene.postProcessManager.onResize();
            await draw();
        } else {
            const pick = scene.pickupManager.register({
                action: { button: 0 },
                callback: () => {},
            });
            await draw();
            const hit = await pick.getTargetID(178, 139, b.UUID);
            const empty = await pick.getTargetID(4, 4, b.UUID);
            if (!hit || !hit.nodeID || (empty && empty.nodeID !== 0)) {
                throw new Error(
                    'Camera B must pick the opaque receiver through glass and miss outside the viewport',
                );
            }
            scene.remove(b);
            await draw();
            if (backdrop(b) || (await pick.getTargetID(178, 139, b.UUID))) {
                throw new Error('A removed camera must expose neither a backdrop nor a pick');
            }
        }
    } finally {
        const validation = await scene.device.popErrorScope();
        if (validation) throw new Error(validation.message);
    }
}
