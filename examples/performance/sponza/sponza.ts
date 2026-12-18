/**
 * Sponza · S8-6 depth prepass 收益对照示例（人工示例，不纳入 e2e）。
 *
 * 与 littleTokyo 对照：Sponza 中庭有大量前后重叠的拱廊 / 立柱 / 墙面，深度遮挡高，
 * 是 depth prepass 靠 Early-Z 剔除被遮挡片元能发挥的场景（littleTokyo 低深度遮挡、高双色面，prepass 负收益）。
 *
 * 同场景按 URL 切换：?prepass=0|1（默认 0），固定 visibility=1 / sort=1（S8-4 拍板保留双开）。
 * 相机固定在能同时看到多层拱廊的中庭视角，关闭动画与移动灯，保证 A/B 稳定。
 * HUD 显示 GPU phase / CPU / drawcall，样本经 window.s8SponzaStats 暴露给采样脚本。
 */
import {
    BoxGeometry,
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

interface I_SponzaStats {
    mode: string;
    prepass: number;
    drawcalls: number;
    visibleInstances: number;
    culledInstances: number;
    sortedCommands: number;
    gpuTotalMS: number;
    gpuPhases: { phase: string; avgMS: number; ratio: number }[];
    cpuFrameMS: number;
}

declare global {
    interface Window {
        scene: Scene;
        s8SponzaReady: boolean;
        s8SponzaStats: I_SponzaStats;
    }
}

const params = new URLSearchParams(location.search);
const prepass = params.get('prepass') ?? '0';
const mode = `sponza · prepass=${prepass}`;
window.s8SponzaReady = false;
const hud = document.querySelector<HTMLOutputElement>('#hud')!;

const input: IV_Scene = {
    canvas: 'render',
    backgroudColor: [0, 0, 0, 1],
    reversedZ: true,
    renderMode: 'forwardRender',
    toneMapping: E_ToneMappingType.linear,
    useDevicePixelRatio: false,
    perf: {
        enabled: true,
        gpu: true,
        maxPass: 64,
        sampleFrames: 60,
        output: 'none',
        exposeGlobal: true,
    },
    renderOrderOptimization: {
        visibility: true,
        sorting: true,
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
            0.550189137458801, -0.088714232971893, -0.093073576688766, -0.096587993204594,
            -0.029264636337513, -0.042779047042133, -0.05032455176115, 0.168970569968224,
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

// 相机预设：corridor=中庭长廊（默认）/ low=低角度贴地看立柱密集遮挡 / top=俯视。
const camPreset = params.get('cam') ?? 'corridor';
const camPresets: Record<string, { pos: [number, number, number]; look: [number, number, number] }> = {
    corridor: { pos: [0, 1.6, 8], look: [0, 1.6, -14] },
    low: { pos: [0, 0.35, 12], look: [0, 0.8, -20] },
    top: { pos: [0, 8, 0], look: [0, 0, 0] },
};
const camCfg = camPresets[camPreset] ?? camPresets.corridor;
const camera = new PerspectiveCamera({
    fov: Math.PI / 2.5,
    aspect: scene.aspect,
    near: 0.2,
    far: 500,
    position: camCfg.pos,
    lookAt: camCfg.look,
});
await scene.add(camera);

const gltf = await createGLTFModel({
    name: 'Sponza',
    scene,
    url: '/models/gltf/toji-sponza/sponza.glb',
    materialMode: 'gltfPbr',
});
await scene.add(gltf);

const statsEvent: userDefineEventCall = {
    name: 's8-sponza-stats',
    state: true,
    event: eventOfScene.onAfterRender,
    call: (scope: Scene) => {
        const snap = frameStats.snapshot();
        const perfReport = scope.perfHarness?.report();
        const gpuReport = perfReport?.render.gpu;
        const gpuPhases = (gpuReport?.phaseAvg ?? []).map((p) => ({
            phase: p.phase,
            avgMS: p.avgMS,
            ratio: p.ratio,
        }));
        window.s8SponzaStats = {
            mode,
            prepass: Number(prepass),
            drawcalls: snap.drawcalls,
            visibleInstances: snap.visibleInstances,
            culledInstances: snap.culledInstances,
            sortedCommands: snap.sortedCommands,
            gpuTotalMS: gpuReport?.totalAvgMS ?? 0,
            gpuPhases,
            cpuFrameMS: perfReport?.render.cpu.average.cpuFrameMS ?? 0,
        };
        const s = window.s8SponzaStats;
        const gpuLine = s.gpuPhases
            .map((p) => `${p.phase} ${p.avgMS.toFixed(2)}ms(${(p.ratio * 100).toFixed(0)}%)`)
            .join(' | ');
        hud.value =
            `Sponza · ${mode}\n` +
            `drawcalls ${s.drawcalls} · GPU ${s.gpuTotalMS.toFixed(2)}ms · CPU ${s.cpuFrameMS.toFixed(2)}ms\n` +
            `visible ${s.visibleInstances} · culled ${s.culledInstances} · sorted ${s.sortedCommands}\n` +
            `GPU phase: ${gpuLine || 'n/a'}`;
    },
};
await scene.addUserDefineEvent(statsEvent);
window.s8SponzaReady = true;
