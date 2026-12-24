// BOL e2e · 大量基础 entity 建立/注销下的渲染正确性
// 目的：用最简单的 Box Mesh 大量创建 + 销毁，覆盖 BOL 的 allocate / release / rebuild
// （对齐 BOL 单测的基础功能），不引入物理引擎等复杂依赖。
// 确定性保证：固定 step 数（300 帧 ≈ 5s @60fps）、固定创建/销毁序列、固定位置公式，
// 不用墙钟时间 / 随机数；跑完冻结并置 window.__e2eReady，供 bol.spec.ts 在 5s 后截图。
import {
    AmbientLight,
    BoxGeometry,
    ColorMaterial,
    DirectionalLight,
    E_ToneMappingType,
    IV_MeshEntity,
    IV_Scene,
    Mesh,
    PerspectiveCamera,
    gpuBufferStats,
    initScene,
} from '@we3d';
import type { Scene } from '../../src/we/core/scene/scene';

declare global {
    interface Window {
        __e2eReady?: boolean;
        __bolChurn?: { created: number; destroyed: number; rebuilds: number };
    }
}

const TOTAL_FRAMES = 300; // 固定 5s（300 帧 × 1/60s），每帧渲染一次
const CHURN_INTERVAL = 20; // 每 20 帧销毁最早一批、再创建一批
const BATCH = 8; // 每批创建/销毁的 Mesh 数
const POOL_LIMIT = 40; // 同时存在的 Mesh 上限（超过则销毁最早批次）

let input: IV_Scene = {
    canvas: 'render',
    backgroudColor: [0, 0, 0, 1], // e2e 约定：纯黑不透明背景
    toneMapping: E_ToneMappingType.linear,
    useDevicePixelRatio: false,
    // 小 BOL 块 + 低阈值：让 demo 级顶点量真正触发 rebuild（默认 10MB 不会触发）
    BOL: {
        size: { VS: 32 * 1024, dynamicVS: 32 * 1024, uniform: 1024, storage: 32 * 1024 },
        rebuildPecent: { VS: 0.3, dynamicVS: 0.3, uniform: 0.2, storage: 0.1 },
        updateStrideSize: { VS: 512, dynamicVS: 512, uniform: 256, storage: 512 },
    },
};

// runImmediately:true → 不自动 run，由本页手动逐帧渲染
const scene: Scene = await initScene({ initConfig: input, runImmediately: true });

await scene.add(new AmbientLight({ color: [1, 1, 1], intensity: 0.6 }));
await scene.add(new DirectionalLight({ color: [1, 1, 1], direction: [0, 1, 1], intensity: 1.0 }));
await scene.add(
    new PerspectiveCamera({
        fov: Math.PI / 3,
        aspect: scene.aspect,
        near: 0.1,
        far: 100,
        position: [0, 3, 12],
        lookAt: [0, 0, 0],
    }),
);

const geometry = new BoxGeometry();
const colors: Array<[number, number, number, number]> = [
    [0.8, 0.3, 0.2, 1],
    [0.2, 0.6, 0.8, 1],
    [0.4, 0.8, 0.3, 1],
    [0.9, 0.8, 0.2, 1],
];
let created = 0;
let destroyed = 0;
const liveMeshes: Array<{ mesh: Mesh; slot: number }> = [];

/** 创建一个基础 Box Mesh（独立 entity → 独立 BOL pointer），位置由 slot 确定性推导 */
async function createBatch(startSlot: number, count: number) {
    for (let k = 0; k < count; k++) {
        const slot = startSlot + k;
        const material = new ColorMaterial({ color: colors[slot % colors.length] });
        const inputMesh: IV_MeshEntity = {
            attributes: { geometry },
            material,
        };
        const mesh = new Mesh(inputMesh);
        // 固定位置公式：行列网格，保证确定性与可复现的渲染内容
        const col = slot % 8;
        const row = Math.floor(slot / 8) % 5;
        mesh.Position = [(col - 3.5) * 1.3, (row - 2) * 1.3, 0];
        await scene.add(mesh);
        liveMeshes.push({ mesh, slot });
        created++;
    }
}

/** 销毁最早的一批 Mesh → 释放其 BOL pointer */
function destroyOldest(count: number) {
    const n = Math.min(count, liveMeshes.length);
    for (let k = 0; k < n; k++) {
        const item = liveMeshes.shift()!;
        item.mesh.destroy(); // → entityManager.remove → baseEntity._destroy → BOL.releasePointer
        destroyed++;
    }
}

async function renderFrame() {
    scene.clock.update();
    await scene.onBeforeUpdate();
    await scene.update();
    scene.render();
    await scene.renderToSurface();
    await scene.cleanUp();
}

let errors = 0;
window.addEventListener('error', () => errors++);

window.__bolChurn = { created: 0, destroyed: 0, rebuilds: 0 };

await createBatch(0, BATCH * 2); // 初始 16 个基础 Mesh

for (let frame = 0; frame < TOTAL_FRAMES; frame++) {
    if (frame > 0 && frame % CHURN_INTERVAL === 0) {
        destroyOldest(BATCH); // 释放最早 8 个
        await createBatch(created, BATCH); // 再创建 8 个（新 slot，确定性）
        // 控制存活上限，避免块耗尽：超过上限时再销毁一批
        if (liveMeshes.length > POOL_LIMIT) destroyOldest(BATCH);
    }
    await renderFrame();
    // 每帧累加本帧 BOL rebuild 次数（gpuBufferStats 每帧 beginFrame 会清零 rebuildCount）
    if (window.__bolChurn) {
        window.__bolChurn.rebuilds += gpuBufferStats.snapshot().gpu.rebuildCount;
    }
    if (frame % 50 === 0) await new Promise((r) => setTimeout(r, 0)); // 让出主线程
}

if (window.__bolChurn) {
    window.__bolChurn.created = created;
    window.__bolChurn.destroyed = destroyed;
}
window.__e2eReady = errors === 0; // 5s 动画完成且无运行时错误
