import { E_renderPassName, E_ToneMappingType, initScene, PerspectiveCamera } from '@we3d';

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
const camera = new PerspectiveCamera({
    aspect: 1,
    fov: Math.PI / 3,
    near: 0.1,
    far: 10,
    position: [0, 0, 3],
    lookAt: [0, 0, 0],
    enablePicking: true,
});
await scene.add(camera);
scene.device.pushErrorScope('validation');
scene.clock.update();
await scene.onBeforeUpdate();
await scene.update();
scene.render();
await scene.renderToSurface();
await scene.cleanUp();
await scene.device.queue.onSubmittedWorkDone();
const validation = await scene.device.popErrorScope();
if (validation) throw new Error(validation.message);

const { color, id } =
    scene.cameraManager.GBufferManager.GBuffer[camera.UUID].clusteredForward!.GBuffer;
if (
    color.width !== scene.canvas.width ||
    color.height !== scene.canvas.height ||
    !id ||
    scene.renderManager.RC[E_renderPassName.clusteredForward][camera.UUID].size !== 0
) {
    throw new Error('Expected full-size color and picking attachments with an empty opaque queue');
}

// An untouched GPU texture and the page background both appear black. Check the clear alpha.
const readback = scene.device.createBuffer({
    size: 8,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
});
try {
    const encoder = scene.device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture: color }, { buffer: readback }, [1, 1]);
    scene.device.queue.submit([encoder.finish()]);
    await readback.mapAsync(GPUMapMode.READ);
    const [red, green, blue, alpha] = new Uint16Array(readback.getMappedRange());
    if (red !== 0 || green !== 0 || blue !== 0 || alpha !== 0x3c00) {
        throw new Error('Expected the opaque pass to clear the HDR attachment to opaque black');
    }
} finally {
    readback.destroy();
}
