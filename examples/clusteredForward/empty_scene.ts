import { E_renderPassName, E_ToneMappingType, initScene, PerspectiveCamera } from '@we3d';
import { renderFrame, resizeScene } from './frame';

const resize = document.querySelector<HTMLButtonElement>('#resize')!;
const status = document.querySelector<HTMLOutputElement>('#status')!;
const enablePicking = new URLSearchParams(location.search).get('picking') === '1';

try {
    const scene = await initScene({
        runImmediately: true,
        initConfig: {
            canvas: 'render',
            renderMode: 'clusteredForward',
            useDevicePixelRatio: false,
            toneMapping: E_ToneMappingType.linear,
            backgroudColor: [0.125, 0.25, 0.5, 1],
        },
    });
    scene.lightsManager.ambientLight.Intensity = 0;
    const camera = new PerspectiveCamera({
        aspect: 1, fov: Math.PI / 3, near: 0.1, far: 10, position: [0, 0, 3], lookAt: [0, 0, 0], enablePicking,
    });
    await scene.add(camera);
    const draw = async () => {
        await renderFrame(scene);
        const buffers = scene.cameraManager.GBufferManager.GBuffer[camera.UUID].clusteredForward!.GBuffer;
        const commands = scene.renderManager.RC[E_renderPassName.clusteredForward][camera.UUID];
        status.value = `已呈现 ${buffers.color.width}×${buffers.color.height} · ${Object.keys(buffers).join(' + ')} · ${commands.size} 组不透明绘制`;
    };
    await draw();
    resize.disabled = false;
    resize.onclick = async () => {
        resize.disabled = true;
        try {
            await resizeScene(scene, scene.canvas.width === 600 ? 800 : 600, 600);
            await draw();
        } catch (error) {
            status.value = String(error);
            throw error;
        } finally {
            resize.disabled = false;
        }
    };
} catch (error) {
    status.value = String(error);
    throw error;
}
