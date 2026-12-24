/**
 * LittlestTokyo · S8-3「BVH + 距离排序」对照示例（人工示例，不纳入 e2e）。
 *
 * 同一真实 skinned 模型（非压缩 .gltf，规避 Draco+skin 顶点缓冲范围错误），
 * 支持两种渲染模式（?renderMode=forwardRender|deferRender，默认 forwardRender），
 * 每种模式各按 URL 四档切换：visibility × sort：
 *   A 双关 / B 只 BVH / C 只排序 / D 双开（收口后默认 D）。
 *
 * deferRender 模式复用 examples/deferRender/LittlestTokyo_glb.ts 的同场景口径：
 * defer 全屏光照 pass 消费 gltfPbr 派生量，不透明几何仍走 forward pass 写 GBuffer，
 * 故 S8-3 的距离排序对 defer 通道同样生效，可对照两模式的收益差异。
 *
 * HUD 显示 FPS / CPU / GPU pass / drawcall / visible / culled / sorted /
 * pipelineSwitches，样本经 window.s8TokyoStats 暴露给采样脚本。
 *
 * 复用 examples/clusteredForward/LittlestTokyo_glb.ts 的 IBL + skybox +
 * 相机口径，不改既有示例。参照 design/design/WE3D-开发路线图-20261118/
 * s8-render-order/S8-3-不透明距离排序提交方案.md。
 */
import {
    BoxGeometry,
    ColorMaterial,
    createGLTFModel,
    CubeTextureMaterial,
    E_ToneMappingType,
    eventOfScene,
    frameStats,
    IBL,
    IV_MeshEntity,
    IV_Scene,
    initScene,
    Mesh,
    PerspectiveCamera,
    PrefilteredCubemap,
    type Scene,
    type userDefineEventCall,
} from '@we3d';

interface I_TokyoStats {
    renderMode: string;
    mode: string;
    drawcalls: number;
    visibleInstances: number;
    culledInstances: number;
    sortedCommands: number;
    pipelineSwitches: number;
    gpuTotalMS: number;
    /** S8-4-b：CPU 各阶段平均耗时（ms）。 */
    cpuPhases: { name: string; ms: number }[];
    /** S8-4-b：GPU 各阶段平均耗时（ms）与占比。 */
    gpuPhases: { phase: string; avgMS: number; ratio: number }[];
    /** S8-4-b：canvas copy 墙钟残差估算（非 timestamp）。 */
    copyResidualMS?: number;
    /** S8-6：depth prepass 开关状态（0/1）。 */
    prepass: number;
}

declare global {
    interface Window {
        scene: Scene;
        s8TokyoReady: boolean;
        s8TokyoStats: I_TokyoStats;
    }
}

const params = new URLSearchParams(location.search);
// 渲染模式：forwardRender（默认）/ deferRender，单独列出于索引页。
const renderMode = params.get('renderMode') === 'deferRender' ? 'deferRender' : 'forwardRender';
// 收口后默认双开（与 V_sortingDefault 同步）；显式 0 可关闭做 A/B/C/D 对照。
const visibility = params.get('visibility') ?? '1';
const sort = params.get('sort') ?? '1';
// S8-6：depth prepass 默认关闭，显式 1 开启做 A/B（defer 模式不作用）。
const prepass = params.get('prepass') ?? '0';
const mode = `${renderMode} · visibility=${visibility}&sort=${sort}&prepass=${prepass}`;
window.s8TokyoReady = false;

for (const link of document.querySelectorAll<HTMLAnchorElement>('#bar a')) {
    if (link.dataset.render) {
        // 模式切换按钮：保留当前 visibility/sort 档位。
        link.classList.toggle('on', link.dataset.render === renderMode);
        const next = new URLSearchParams({ renderMode: link.dataset.render, visibility, sort });
        link.href = `?${next.toString()}`;
    } else {
        // 四档按钮：保留当前渲染模式。
        link.classList.toggle(
            'on',
            link.dataset.vis === visibility && link.dataset.sort === sort,
        );
        const next = new URLSearchParams({ renderMode, visibility: link.dataset.vis!, sort: link.dataset.sort! });
        link.href = `?${next.toString()}`;
    }
}

const hud = document.querySelector<HTMLOutputElement>('#hud')!;

const input: IV_Scene = {
    canvas: 'render',
    backgroudColor: [0, 0, 0, 1],
    reversedZ: true,
    renderMode,
    toneMapping: E_ToneMappingType.linear,
    useDevicePixelRatio: false,
    perf: {
        enabled: true,
        gpu: true,
        maxPass: 64,
        sampleFrames: 60,
        output: 'none',
        exposeGlobal: true,
        copyProbe: true,
        copyProbeInterval: 60,
    },
    renderOrderOptimization: {
        visibility: visibility === '1',
        sorting: sort === '1',
        depthPrepass: prepass === '1',
    },
};

const scene = await initScene({ initConfig: input });
window.scene = scene;
scene.lightsManager.ambientLight.Intensity = 0;

const ibl = new IBL(scene, {
    enable: true,
    ibl: {
        sh: [
            0.892405390739441, 0.822372555732727, 0.742882370948792, 0.363260120153427,
            0.287812232971191, 0.308403253555298, 0.402881264686584, 0.481065690517426,
            0.550189137458801, -0.088714323937893, -0.093073576688766, -0.096587993204594,
            -0.029264636337757, -0.042779047042131, -0.05032455176115, 0.168970569968224,
            0.236878886818886, 0.300929397344589, 0.163660973310471, 0.184374451637268,
            0.200629562139511, -0.203119948506355, -0.214579626917839, -0.220290645956993,
            -0.009975957684219, -0.002223560353741, 0.01626948826015,
        ],
        prefilteredCubeMap: '/IBL/pine_attic_2k/ktx1/output_ibl.ktx',
    },
    shAlreadyPreMultiplyConst: true,
});
await ibl.init();
(scene as unknown as { gltfPbrIblIntensity: number }).gltfPbrIblIntensity = 1;

const skyTexture = new PrefilteredCubemap(
    { source: '/IBL/pine_attic_2k/ktx1/output_skybox.ktx' },
    scene.device,
    scene,
);
await skyTexture.init();
await scene.add(
    new Mesh({
        attributes: { geometry: new BoxGeometry() },
        material: new CubeTextureMaterial({ texture: skyTexture, cubeType: 'sky' }),
        primitive: { cullMode: 'none' },
        scale: [4000, 4000, 4000],
    } as IV_MeshEntity),
);

const camera = new PerspectiveCamera({
    fov: (2 * Math.PI) / 5,
    aspect: scene.aspect,
    near: 0.01,
    far: 5000,
    position: [3, 3, 650],
    lookAt: [0, 0, 0],
    controlType: 'orbit',
});
await scene.add(camera);

const gltf = await createGLTFModel({
    name: 'LittlestTokyo',
    scene,
    url: '/models/gltf/model/LittlestTokyo/LittlestTokyo.gltf',
    materialMode: 'gltfPbr',
});
const instance = await scene.add(gltf, { scale: [1, 1, 1] });
const animationGroup = (instance as unknown as { AnimationGroup?: { play(mode: string): void }[] })
    .AnimationGroup;
if (animationGroup?.[0]) animationGroup[0].play('loop');

// 帧末统计：PerfHarness 报告中的 GPU pass 总和 + frameStats 计数。
const statsEvent: userDefineEventCall = {
    name: 's8-tokyo-stats',
    state: true,
    event: eventOfScene.onAfterRender,
    call: (scope: Scene) => {
        const snap = frameStats.snapshot();
        const perfReport = scope.perfHarness?.report();
        const gpuReport = perfReport?.render.gpu;
        const gpuTotalMS = gpuReport?.totalAvgMS ?? 0;
        const cpuPhases = [...(perfReport?.render.cpu.phases.average ?? [])]
            .sort((a, b) => b.ms - a.ms)
            .slice(0, 3)
            .map((p) => ({ name: p.name, ms: p.ms }));
        const gpuPhases = (gpuReport?.phaseAvg ?? []).map((p) => ({
            phase: p.phase,
            avgMS: p.avgMS,
            ratio: p.ratio,
        }));
        window.s8TokyoStats = {
            renderMode,
            mode,
            prepass: Number(prepass),
            drawcalls: snap.drawcalls,
            visibleInstances: snap.visibleInstances,
            culledInstances: snap.culledInstances,
            sortedCommands: snap.sortedCommands,
            pipelineSwitches: snap.pipelineSwitches,
            gpuTotalMS,
            cpuPhases,
            gpuPhases,
            copyResidualMS: gpuReport?.copyResidualMS,
        };
        const s = window.s8TokyoStats;
        const cpuTop = s.cpuPhases.map((p) => `${p.name} ${p.ms.toFixed(2)}`).join(' | ');
        const gpuLine = s.gpuPhases
            .map((p) => `${p.phase} ${p.avgMS.toFixed(2)}ms(${(p.ratio * 100).toFixed(0)}%)`)
            .join(' | ');
        hud.value =
            `LittlestTokyo · ${mode}\n` +
            `drawcalls ${s.drawcalls} · GPU ${s.gpuTotalMS.toFixed(2)}ms\n` +
            `visible ${s.visibleInstances} · culled ${s.culledInstances}\n` +
            `sorted ${s.sortedCommands} · pipelineSwitches ${s.pipelineSwitches}\n` +
            `CPU top3: ${cpuTop || 'n/a'}\n` +
            `GPU phase: ${gpuLine || 'n/a'}\n` +
            `copyResidual(估): ${s.copyResidualMS?.toFixed(2) ?? 'n/a'}ms`;
    },
};
await scene.addUserDefineEvent(statsEvent);
window.s8TokyoReady = true;
