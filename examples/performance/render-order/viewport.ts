import {
    AmbientLight,
    BoxGeometry,
    ColorMaterial,
    ConeGeometry,
    CopyCommandT2T,
    DirectionalLight,
    eventOfScene,
    frameStats,
    IcosahedronGeometry,
    initScene,
    Mesh,
    PerspectiveCamera,
    SphereGeometry,
    TorusGeometry,
    type cameracCntrolType,
    type IV_MeshEntity,
    type IV_Scene,
    type Scene,
    type userDefineEventCall,
} from '@we3d';

declare global {
    interface Window {
        scene: Scene;
        s8ViewportReady: boolean;
        s8ViewportStats: {
            entityCount: number;
            drawcalls: number;
            visibleInstances: number;
            culledInstances: number;
        };
    }
}

const params = new URLSearchParams(location.search);
const visibility = params.get('visibility') !== '0';

// 画布 1200×600；两个视口各占满左/右半屏 600×600，标签 overlay 与视口顶部对齐。
const VIEW_WIDTH = 600;
const VIEW_HEIGHT = 600;
const VIEW_Y = 0;
const ENTITY_COUNT = 3000;

window.s8ViewportReady = false;

const sceneConfig: IV_Scene = {
    canvas: 'render',
    backgroudColor: [0.04, 0.05, 0.08, 1],
    reversedZ: true,
    renderOrderOptimization: {
        visibility,
        sorting: false,
    },
    perf: {
        enabled: true,
        gpu: true,
        maxPass: 64,
        sampleFrames: 60,
        output: 'none',
        exposeGlobal: true,
    },
};

const scene = await initScene({ initConfig: sceneConfig });
window.scene = scene;

await scene.add(new AmbientLight({ color: [1, 1, 1], intensity: 0.55 }));
await scene.add(
    new DirectionalLight({ color: [1, 1, 1], direction: [1, 1, 1], intensity: 2.4 }),
);

// 9 种随机色：每个几何体独立随机取色，与几何体种类无关。
const COLORS: [number, number, number, number][] = [
    [0.95, 0.25, 0.28, 1],
    [0.98, 0.55, 0.18, 1],
    [0.95, 0.82, 0.2, 1],
    [0.35, 0.8, 0.35, 1],
    [0.2, 0.75, 0.85, 1],
    [0.25, 0.45, 0.95, 1],
    [0.6, 0.35, 0.9, 1],
    [0.95, 0.4, 0.7, 1],
    [0.85, 0.85, 0.9, 1],
];

const V_makeGeometry = (kind: number) => {
    switch (kind) {
        case 0:
            return new BoxGeometry({ width: 0.7, height: 0.7, depth: 0.7 });
        case 1:
            return new SphereGeometry({ radius: 0.35, widthSegments: 10, heightSegments: 6 });
        case 2:
            return new ConeGeometry({ radius: 0.35, height: 0.7, radialSegments: 10 });
        case 3:
            return new TorusGeometry({ radius: 0.3, tube: 0.1, radialSegments: 6, tubularSegments: 12 });
        default:
            return new IcosahedronGeometry(0.4, 0);
    }
};

// 固定种子随机：每次刷新分布一致，便于 visibility=1 / 0 对照与截图比对。
let seed = 0x2f6e2b1;
const V_rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
};

// 几何体小而密：满布以左侧相机初始位置（原点）为中心的三维空间。
for (let i = 0; i < ENTITY_COUNT; i++) {
    const kind = i % 5;
    const position: [number, number, number] = [
        (V_rand() * 2 - 1) * 45,
        (V_rand() * 2 - 1) * 28,
        (V_rand() * 2 - 1) * 45,
    ];
    const color = COLORS[Math.floor(V_rand() * COLORS.length)];
    const inputMesh: IV_MeshEntity = {
        attributes: { geometry: V_makeGeometry(kind) },
        material: new ColorMaterial({ color }),
    };
    const mesh = new Mesh(inputMesh);
    const instance = await scene.add(mesh);
    instance.Position = position;
    instance.SpaceType = 'fixed';
}

const V_makeCamera = (
    name: string,
    viewportX: number,
    position: [number, number, number],
    lookAt: [number, number, number],
    fov: number,
    far: number,
    controlType?: cameracCntrolType,
) => {
    return new PerspectiveCamera({
        name,
        fov,
        aspect: VIEW_WIDTH / VIEW_HEIGHT,
        near: 0.1,
        far,
        position,
        lookAt,
        controlType,
        viewport: {
            x: viewportX,
            y: VIEW_Y,
            width: VIEW_WIDTH,
            height: VIEW_HEIGHT,
            minDepth: 0,
            maxDepth: 1,
        },
    });
};

// 左侧：WASD 相机，初始位置在原点，沿 -Z 方向观察；WASD 移动、鼠标拖拽转向。
const leftCamera = V_makeCamera(
    'viewport-left',
    0,
    [0, 0, 0],
    [0, 0, -45],
    Math.PI / 3,
    300,
    'wasd',
);
// 右侧：固定俯视相机，位于 +Y 轴正上方，垂直向下看向原点。
const rightCamera = V_makeCamera(
    'viewport-right',
    VIEW_WIDTH,
    [0, 115, 0],
    [0, 0, 0],
    Math.PI / 4,
    400,
);
await scene.add(leftCamera);
await scene.add(rightCamera);

// 关键：右侧俯视相机复用左侧相机的 BVH 可见集合，
// 两个视口都只渲染左侧视锥内的几何体；左相机 WASD 移动/转向时右视口内容随之联动。
rightCamera.getVisibleInBVH = leftCamera.getVisibleInBVH.bind(leftCamera);

// 非默认相机（右视口）的 finalRender 需显式合成到最终目标纹理。
const rightFinal = scene.cameraManager.GBufferManager.GBuffer[rightCamera.UUID].finalRender.color;
const finalTarget = scene.finalTarget.color!;
const copyRightViewport = new CopyCommandT2T({
    A: { texture: rightFinal, origin: [VIEW_WIDTH, VIEW_Y, 0] },
    B: { texture: finalTarget, origin: [VIEW_WIDTH, VIEW_Y, 0] },
    size: { width: VIEW_WIDTH, height: VIEW_HEIGHT },
    device: scene.device,
});

const mergeEvent: userDefineEventCall = {
    name: 's8-viewport-merge',
    state: true,
    event: eventOfScene.onAfterRender,
    call: () => {
        const encoder = scene.device.createCommandEncoder();
        copyRightViewport.copy(encoder);
        scene.device.queue.submit([encoder.finish()]);
    },
};
await scene.addUserDefineEvent(mergeEvent);

const statsEvent: userDefineEventCall = {
    name: 's8-viewport-demo-stats',
    state: true,
    event: eventOfScene.onAfterRender,
    call: () => {
        const snap = frameStats.snapshot();
        window.s8ViewportStats = {
            entityCount: ENTITY_COUNT,
            drawcalls: snap.drawcalls,
            visibleInstances: snap.visibleInstances,
            culledInstances: snap.culledInstances,
        };
        const perf = window.__WE3D_PERF__;
        const statsEl = document.getElementById('stats');
        if (!statsEl) return;
        const gpu = perf ? perf.render.gpu.totalAvgMS.toFixed(3) : 'warming';
        statsEl.textContent =
            `visibility=${visibility ? 1 : 0} · entity=${ENTITY_COUNT} · drawcalls=${snap.drawcalls}\n` +
            `visible=${snap.visibleInstances} · culled=${snap.culledInstances}（左右视口对左视锥的合计判定）· gpu=${gpu} ms`;
    },
};
await scene.addUserDefineEvent(statsEvent);

window.s8ViewportReady = true;
