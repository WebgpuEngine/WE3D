import type { Scene } from '@we3d';

export async function renderFrame(scene: Scene) {
    scene.clock.update();
    await scene.onBeforeUpdate();
    await scene.update();
    scene.render();
    await scene.renderToSurface();
    await scene.cleanUp();
    await scene.device.queue.onSubmittedWorkDone();
}

export async function resizeScene(scene: Scene, width: number, height: number) {
    scene.canvas.style.width = `${width}px`;
    scene.canvas.style.height = `${height}px`;
    scene.reSize(width, height);
    await scene.cameraManager.onResize();
}
