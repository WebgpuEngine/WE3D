import {
    createDefaultGltfMaterialDescription,
    formatGltfMaskHex,
    getDeferLobeWriteDiagnostics,
    gltfFeatureIdsToMask,
    GltfPBRMaterial,
    Mesh,
    PerspectiveCamera,
    PlaneGeometry,
    Scene,
    type I_NormalizedMaterialDescription,
} from '@we3d';

type T_Check = { name: string; ok: boolean };
const V_Checks: T_Check[] = [];

function check(name: string, ok: boolean, detail = ''): void {
    V_Checks.push({ name, ok });
    console.log(`[S5-4] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}

function fmtSlots(s: {
    specularA: number;
    specularColor: number[];
    ccFactor: number;
    ccRoughness: number;
    ccNormalOct: number[];
    sheenColor: number[];
    sheenRoughness: number;
    anisoDir: number[];
}): string {
    return (
        `specA=${s.specularA} specRGB=(${s.specularColor.join(',')}) ` +
        `cc=(${s.ccFactor},${s.ccRoughness},${s.ccNormalOct.join(',')}) ` +
        `sheen=(${s.sheenColor.join(',')},${s.sheenRoughness}) ` +
        `aniso=(${s.anisoDir.join(',')})`
    );
}

let V_caseIndex = 0;

async function renderCase(
    configure?: (d: I_NormalizedMaterialDescription) => void,
    shadingModel: 'pbr' | 'unlit' = 'pbr',
) {
    // 每个用例独立 canvas：initScene 会为每个 Scene 申请独立 GPUDevice，
    // 复用同一 canvas 会让后续 device 操作前一个 device 的 swapchain 纹理 → validation error。
    const canvas = document.createElement('canvas');
    canvas.id = `s54-case-${V_caseIndex++}`;
    canvas.width = 96;
    canvas.height = 96;
    // 必须是正常布局且有尺寸的 canvas：display:none / 屏幕外定位在 Chrome 下 swapchain 尺寸为 0，
    // 会触发 WebGPU 纹理尺寸校验失败。用例渲染完即可移除。
    canvas.style.cssText = 'width:96px;height:96px;margin:4px;background:#000;vertical-align:top';
    document.body.append(canvas);
    // 用 new Scene + init（不调用 run），与 browser test 一致；
    // initScene 会启动 rAF 循环，多个用例的旧 scene 会持续渲染已移除的 canvas。
    const scene = new Scene({
        canvas: canvas.id,
        renderMode: 'deferRender',
        useDevicePixelRatio: false,
        backgroudColor: [0, 0, 0, 1],
    });
    await scene.init();
    await scene.add(
        new PerspectiveCamera({ fov: Math.PI / 3, aspect: 4 / 3, near: 0.1, far: 10, position: [0, 0, 3] }),
    );
    const d = createDefaultGltfMaterialDescription();
    d.shadingModel = shadingModel;
    configure?.(d);
    d.featureMask = formatGltfMaskHex(gltfFeatureIdsToMask(d.featureIds));
    await scene.add(
        new Mesh({
            position: [0, 0, 0],
            material: new GltfPBRMaterial({ description: d }),
            attributes: { geometry: new PlaneGeometry({ width: 6, height: 6 }) },
        }),
    );
    await scene.onBeforeUpdate();
    await scene.update();
    scene.render();
    await scene.cleanUp();
    await scene.device.queue.onSubmittedWorkDone();
    const diag = await getDeferLobeWriteDiagnostics(scene, scene.defaultCamera.UUID);
    canvas.remove();
    return diag;
}

const base = await renderCase();
check(
    '01 base only',
    base.slots.specularA === 255 &&
        base.slots.specularColor.every((v) => v === 255) &&
        base.slots.ccFactor === 0 &&
        base.slots.ccRoughness === 0 &&
        base.slots.sheenColor.every((v) => v === 0) &&
        base.slots.sheenRoughness === 0 &&
        base.lobeFlags === 0 &&
        base.materialKind === 1,
    `${fmtSlots(base.slots)} flags=0x${base.lobeFlags.toString(16)}`,
);

const specIor = await renderCase((d) => {
    d.extensions['KHR_materials_specular'] = {
        specularFactor: 0.4,
        specularColorFactor: [0.8, 0.6, 0.4],
    };
    d.extensions['KHR_materials_ior'] = { ior: 1.5, compatibilityMode: false };
    d.featureIds.push('ext.specular', 'ext.ior');
});
check(
    '02 specular+ior',
    specIor.slots.specularA === 255 &&
        specIor.slots.specularColor.every((v) => v === 255) &&
        specIor.lobeFlags === 0x30,
    `${fmtSlots(specIor.slots)} flags=0x${specIor.lobeFlags.toString(16)} (bit4 specular + bit5 ior)`,
);

const ccSheen = await renderCase((d) => {
    d.extensions['KHR_materials_clearcoat'] = {
        clearcoatFactor: 0.8,
        clearcoatRoughnessFactor: 0.2,
    };
    d.extensions['KHR_materials_sheen'] = {
        sheenColorFactor: [1, 0.5, 0.25],
        sheenRoughnessFactor: 0.3,
    };
    d.featureIds.push('ext.clearcoat', 'ext.sheen');
});
check(
    '03 cc+sheen combo',
    ccSheen.slots.ccFactor === 204 &&
        ccSheen.slots.ccRoughness === 51 &&
        ccSheen.slots.sheenColor.join(',') === '255,128,64' &&
        ccSheen.slots.sheenRoughness === 77 &&
        ccSheen.lobeFlags === 0x06,
    `${fmtSlots(ccSheen.slots)} flags=0x${ccSheen.lobeFlags.toString(16)}`,
);

const unlit = await renderCase(undefined, 'unlit');
check(
    '04 unlit 早退',
    unlit.materialKind === 0 && unlit.slots.specularA === 255 && unlit.lobeFlags === 0,
    `materialKind=${unlit.materialKind} ${fmtSlots(unlit.slots)} flags=0x${unlit.lobeFlags.toString(16)}`,
);

const failed = V_Checks.filter((r) => !r.ok);
console.log(
    `[S5-4] SUMMARY ${V_Checks.length - failed.length}/${V_Checks.length} PASS · ${failed.length} FAIL · forward/MSAA 像素零漂移由 e2e 基线保证`,
);
