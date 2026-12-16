import { getDeferResourceDiagnostics, initScene, PerspectiveCamera } from '@we3d';

type T_Check = { name: string; ok: boolean };
const V_Checks: T_Check[] = [];

function check(name: string, ok: boolean, detail = ''): void {
    V_Checks.push({ name, ok });
    console.log(`[S5-3] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}

const canvas = document.querySelector<HTMLCanvasElement>('#render')!;
const scene = await initScene({
    initConfig: { canvas: canvas.id, renderMode: 'deferRender', backgroudColor: [0, 0, 0, 1] },
});
await scene.add(
    new PerspectiveCamera({ fov: Math.PI / 3, aspect: 4 / 3, near: 0.1, far: 10, position: [0, 0, 3] }),
);

scene.device.pushErrorScope('validation');
try {
    await scene.onBeforeUpdate();
    await scene.update();
    scene.render();
    await scene.renderToSurface();
    await scene.cleanUp();
    await scene.device.queue.onSubmittedWorkDone();

    const d = await getDeferResourceDiagnostics(scene);

    check(
        '01 limits',
        d.requiredBytesPerSample === 68 && d.adapterBytesPerSample >= 68,
        `required=${d.requiredBytesPerSample} adapter=${d.adapterBytesPerSample}`,
    );
    check(
        '02 forward targets/bytes',
        d.forwardTargets === 6 && d.forwardBytes === 68,
        `期望 6/68 / 实际 ${d.forwardTargets}/${d.forwardBytes}`,
    );
    check(
        '03 MSAAinfo targets/bytes',
        d.msaaInfoTargets === 5 && d.msaaInfoBytes === 60,
        `期望 5/60 / 实际 ${d.msaaInfoTargets}/${d.msaaInfoBytes}`,
    );
    check(
        '04 lobePixel0 target',
        d.lobePixel0?.format === 'rgba32uint' &&
            d.lobePixel0.width > 0 &&
            (d.lobePixel0.usage & GPUTextureUsage.RENDER_ATTACHMENT) !== 0 &&
            (d.lobePixel0.usage & GPUTextureUsage.TEXTURE_BINDING) !== 0 &&
            (d.lobePixel0.usage & GPUTextureUsage.COPY_SRC) !== 0,
        JSON.stringify(d.lobePixel0),
    );
    check('05 lobePixel0 默认值为 0', d.lobePixel0NonZeroWords === 0, `nonZero=${d.lobePixel0NonZeroWords}`);

    const m = d.materialTable;
    check(
        '06 material storage buffer',
        m.stride === d.expectedStride && m.bufferBytes === m.capacity * d.expectedStride && m.registered >= 1,
        `capacity=${m.capacity} stride=${m.stride} bufferBytes=${m.bufferBytes} registered=${m.registered}`,
    );
    check(
        '07 material mapping/version',
        m.lookupOk && m.versionAfterUpdate > m.version,
        `lookupOk=${m.lookupOk} version ${m.version}→${m.versionAfterUpdate}`,
    );

    const r = m.gpuReadback;
    check(
        '08 gpu material id (map 读回)',
        !!r && r.matchesCPU && r.entity0MaterialId >= 0 && r.entity0FeatureMaskLow !== 0,
        r
            ? `entity0: gpu materialId=${r.entity0MaterialId} featureMask=${r.entity0FeatureMaskLow.toString(16)} / cpu materialId=${r.cpuMaterialId} featureMask=${r.cpuFeatureMaskLow.toString(16)}`
            : '无 GPU 读回结果',
    );

    const b = d.deferBindings;
    check(
        '09 defer bindings/layout',
        b.groupCount >= 3 &&
            b.idBinding === 2 &&
            b.lobePixelBinding === 9 &&
            b.materialStorageGroup === 2,
        `groups=${b.groupCount} id=${b.idBinding} lobePixel=${b.lobePixelBinding} storage=g${b.materialStorageGroup} ibl=g${b.iblGroup}`,
    );

    const full = d.slotBudget.find((s) => s.combo === 'full');
    check(
        '10 slot budget',
        d.slotBudget.every((s) => s.slots <= d.lobePixel0SlotCapacity || s.overBudget) && !!full?.overBudget,
        d.slotBudget.map((s) => `${s.combo}:${s.slots}${s.overBudget ? '!' : ''}`).join(' '),
    );

    await scene.cameraManager.onResize();
    const after = await getDeferResourceDiagnostics(scene);
    check('11 lobePixel0 换代重建', after.lobePixel0?.format === 'rgba32uint', JSON.stringify(after.lobePixel0));
} finally {
    const err = await scene.device.popErrorScope();
    check('12 无 GPU validation error', err === null, err?.message ?? 'null');
}

const failed = V_Checks.filter((r) => !r.ok);
console.log(
    `[S5-3] SUMMARY ${V_Checks.length - failed.length}/${V_Checks.length} PASS · ${failed.length} FAIL · forward 像素零漂移由 e2e 基线保证`,
);
