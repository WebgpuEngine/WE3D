import {
    PerspectiveCamera,
    type IV_Scene,
    initScene,
    BoxGeometry,
    ColorMaterial,
    type IV_MeshEntity,
    Mesh,
    DirectionalLight,
    AmbientLight,
    type Scene,
    type NodeObject,
    eventOfScene,
    type userDefineEventCall,
    E_renderPassName,
    frameStats,
} from '@we3d';

declare global {
    interface Window {
        scene: Scene;
        s8Ready: boolean;
        s8Params: { mode: string; visibility: string; sort: string };
        s8SceneStats: {
            entityCount: number;
            nodeCount: number;
            dcCount: number;
            submittedInstances: number;
            drawcalls: number;
            visibleInstances: number;
            culledInstances: number;
            sortedCommands: number;
            pipelineSwitches: number;
            /** S8-4-b：CPU/GPU 阶段摘要（top1 与 GPU total）。 */
            cpuTop: string;
            gpuPhases: string;
            frustumOutsideEstimate: number;
        };
    }
}

// ============================================================
// S8-0 perf baseline 场景（examples/performance/render-order）双布局
// 左：WebGPU 透视视图（perf 度量 + scene 规模统计 + BVH 裁剪目标）
// 右：2D canvas 俯视视图（全场景点位 + 相机视锥范围，纯 HTML 绘制，不参与 perf）
// mode=overlap 高 overdraw / sparse 低 overdraw / culling 大量视锥外 entity
// visibility=0|1 与 sort=0|1 为 S8-2/S8-3 预留，本步不接入实现
// ============================================================
const params = new URLSearchParams(location.search);
const rawMode = params.get('mode');
const mode = rawMode === 'sparse' || rawMode === 'culling' ? rawMode : 'overlap';
const visibility = params.get('visibility') ?? '1';
// S8-3 收口后默认开启（与 V_sortingDefault 同步）；显式 sort=0 可关闭做 A/B 对照。
const sort = params.get('sort') ?? '1';
window.s8Params = { mode, visibility, sort };
window.s8Ready = false;

type BoxSpec = { pos: [number, number, number]; color: [number, number, number, number] };
const specs: BoxSpec[] = [];
let frustumOutsideEstimate = 0;

if (mode === 'culling') {
    // 16×16 网格，绝大多数在相机视锥体外
    const gridSide = 16;
    for (let gx = 0; gx < gridSide; gx++) {
        for (let gz = 0; gz < gridSide; gz++) {
            specs.push({
                pos: [(gx - gridSide / 2) * 6, 0, (gz - gridSide / 2) * 6],
                color: [
                    0.4 + ((gx * 7 + gz * 3) % 5) * 0.1,
                    0.4 + ((gx + gz * 2) % 5) * 0.1,
                    0.6,
                    1,
                ],
            });
        }
    }
    frustumOutsideEstimate = specs.length - 20;
} else {
    for (let i = 0; i < 20; i++) {
        const color: [number, number, number, number] = [0.8, 0.3 + (i % 5) * 0.1, 0.3, 1];
        if (mode === 'overlap') {
            specs.push({
                pos: [(i % 3) * 0.15 - 0.15, (i % 4) * 0.12 - 0.18, -i * 0.35],
                color,
            });
        } else {
            specs.push({
                pos: [((i % 5) - 2) * 2.4, (Math.floor(i / 5) - 1.5) * 2.4, 0],
                color,
            });
        }
    }
}

const perfConfig: IV_Scene = {
    canvas: 'render',
    backgroudColor: [0.05, 0.06, 0.08, 1],
    reversedZ: true,
    perf: {
        enabled: true,
        gpu: true,
        maxPass: 64,
        sampleFrames: 60,
        output: 'none',
        exposeGlobal: true,
    },
    renderOrderOptimization: {
        visibility: visibility === '1',
        sorting: sort === '1',
    },
};

const scene = await initScene({ initConfig: perfConfig });
window.scene = scene;
await scene.add(new DirectionalLight({ color: [1, 1, 1], direction: [1, 1, 1], intensity: 3 }));
await scene.add(new AmbientLight({ color: [1, 1, 1], intensity: 0.2 }));

const instances: NodeObject[] = [];
for (const spec of specs) {
    const inputMesh: IV_MeshEntity = {
        attributes: { geometry: new BoxGeometry() },
        material: new ColorMaterial({ color: spec.color }),
    };
    const mesh = new Mesh(inputMesh);
    const instance = await scene.add(mesh);
    instance.Position = spec.pos;
    instances.push(instance);
}

const camera = new PerspectiveCamera({
    fov: (2 * Math.PI) / 5,
    aspect: scene.aspect,
    near: 0.01,
    far: 100,
    position: mode === 'overlap' ? [0, 0, 8] : mode === 'culling' ? [2, 3, 8] : [0, 0, 14],
    lookAt: [0, 0, 0],
    controlType: 'orbit',
});
await scene.add(camera);

// ---- 右：2D canvas 俯视图（纯 HTML；视锥覆盖由左侧相机真实参数计算，每帧联动，不参与 perf）----
const overheadCanvas = document.getElementById('renderOverhead') as HTMLCanvasElement;
const octx = overheadCanvas.getContext('2d')!;

type Vec3 = [number, number, number];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const norm = (a: Vec3): Vec3 => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
};

/** 用相机真实视锥（4 条棱）判定一个点是否在视锥内（近似：4 侧棱半空间 + near/far） */
function isInFrustum(cam: PerspectiveCamera, point: Vec3): boolean {
    const origin: Vec3 = [
        cam.worldPosition[0],
        cam.worldPosition[1],
        cam.worldPosition[2],
    ];
    const to = sub(point, origin);
    const back = norm([cam.BackOfViewMatrix[0], cam.BackOfViewMatrix[1], cam.BackOfViewMatrix[2]]);
    const forward = scale(back, -1);
    const right = norm([cam.RightOfViewMatrix[0], cam.RightOfViewMatrix[1], cam.RightOfViewMatrix[2]]);
    const up = norm([cam.UpOfViewMatrix[0], cam.UpOfViewMatrix[1], cam.UpOfViewMatrix[2]]);
    const depth = dot(to, forward); // 正数=前方
    if (depth < cam.Near || depth > cam.Far) return false;
    const x = dot(to, right);
    const y = dot(to, up);
    const tanHalfFovY = Math.tan(cam.inpuValues.fov / 2);
    const tanHalfFovX = tanHalfFovY * cam.aspect;
    return Math.abs(x) <= depth * tanHalfFovX && Math.abs(y) <= depth * tanHalfFovY;
}

function drawOverhead(culledSet?: Set<number>) {
    const w = overheadCanvas.width;
    const h = overheadCanvas.height;
    octx.clearRect(0, 0, w, h);
    octx.fillStyle = '#0d0f13';
    octx.fillRect(0, 0, w, h);
    const extent = mode === 'culling' ? 52 : 8;
    const toXY = (x: number, z: number): [number, number] => [
        w / 2 + (x / extent) * (w / 2 - 12),
        h / 2 + (z / extent) * (h / 2 - 12),
    ];

    // 真实视锥地面覆盖：在 y=0 平面网格采样，用 isInFrustum（真实相机参数）逐点判定并画半透明覆盖格
    // 比「四棱求交成多边形」稳健：相机朝上时上棱不相交，采样法始终能画出实际覆盖区域，且每帧联动
    if (mode === 'culling') {
        const cells = 72;
        const step = (extent * 2) / cells;
        octx.fillStyle = 'rgba(255,210,63,0.10)';
        for (let gx = 0; gx < cells; gx++) {
            for (let gz = 0; gz < cells; gz++) {
                const wx = -extent + (gx + 0.5) * step;
                const wz = -extent + (gz + 0.5) * step;
                if (!isInFrustum(camera, [wx, 0, wz])) continue;
                const [cx, cy] = toXY(wx, wz);
                const [nx, ny] = toXY(wx + step, wz + step);
                octx.fillRect(cx, cy, Math.max(1, nx - cx), Math.max(1, ny - cy));
            }
        }
    }
    // 相机位置标记
    const origin: Vec3 = [camera.worldPosition[0], camera.worldPosition[1], camera.worldPosition[2]];
    const [camX, camY] = toXY(origin[0], origin[2]);
    octx.fillStyle = '#ffffff';
    octx.beginPath();
    octx.arc(camX, camY, 3, 0, Math.PI * 2);
    octx.fill();

    // entity 点位：真实视锥内外判定（与左侧相机每帧联动；S8-2 后 culledSet 生效）
    specs.forEach((s, i) => {
        const [x, y] = toXY(s.pos[0], s.pos[2]);
        const inFrustum = isInFrustum(camera, s.pos);
        const culled = culledSet?.has(i) ?? false;
        octx.beginPath();
        octx.arc(x, y, mode === 'culling' ? 2.5 : 5, 0, Math.PI * 2);
        octx.fillStyle = culled
            ? '#ff4444'
            : inFrustum
              ? `rgb(${Math.round(s.color[0] * 255)},${Math.round(s.color[1] * 255)},${Math.round(s.color[2] * 255)})`
              : '#5a6070';
        octx.fill();
    });
}
function resizeOverhead() {
    const wrap = overheadCanvas.parentElement!;
    overheadCanvas.width = Math.max(1, Math.floor(wrap.clientWidth));
    overheadCanvas.height = Math.max(1, Math.floor(wrap.clientHeight));
    drawOverhead();
}
resizeOverhead();
window.addEventListener('resize', resizeOverhead);

// ---- 场景规模统计：帧末从公开字段采样（RC 在 onBeforeUpdate 清空，故 onAfterRender 采）----
const countDCAndInstances = (scope: Scene): { dc: number; inst: number } => {
    const rc = scope.renderManager.RC;
    let dc = 0;
    let inst = 0;
    const opaquePasses = [
        E_renderPassName.forward,
        E_renderPassName.clusteredForward,
        E_renderPassName.MSAA,
        E_renderPassName.shadowmapOpaque,
        E_renderPassName.sprite,
    ];
    for (const pass of opaquePasses) {
        const queue = rc[pass];
        if (!queue) continue;
        for (const pipelineMap of Object.values(queue)) {
            for (const commandMap of (
                pipelineMap as Map<unknown, Map<unknown, unknown[]>>
            ).values()) {
                dc += commandMap.size;
                for (const drawData of commandMap.values()) {
                    for (const d of drawData) {
                        const item = d as { instanceCount?: number };
                        inst += item.instanceCount ?? 1;
                    }
                }
            }
        }
    }
    const distancePasses = [E_renderPassName.transparent, E_renderPassName.shadowmapTransparent];
    for (const pass of distancePasses) {
        const queue = rc[pass];
        if (!queue) continue;
        for (const list of Object.values(queue)) {
            dc += list.length;
            for (const item of list) {
                const cmd = item as { drawData?: unknown[] };
                for (const d of cmd.drawData ?? []) {
                    const draw = d as { instanceCount?: number };
                    inst += draw.instanceCount ?? 1;
                }
            }
        }
    }
    // S8-3：排序开启时命令在 sortedOpaque（按 pipeline 聚合）中，RC Map 为空。
    const sorted = scope.renderManager.sortedOpaque;
    for (const pass of ['forward', 'clusteredForward', 'MSAA'] as const) {
        for (const queue of Object.values(sorted[pass])) {
            for (const list of queue.values()) {
                dc += list.length;
                for (const item of list) {
                    for (const d of item.drawData) {
                        inst += (d as { instanceCount?: number }).instanceCount ?? 1;
                    }
                }
            }
        }
    }
    return { dc, inst };
};

const statsEvent: userDefineEventCall = {
    name: 's8-scene-stats',
    state: true,
    event: eventOfScene.onAfterRender,
    call: (scope: Scene) => {
        const { dc, inst } = countDCAndInstances(scope);
        const snap = frameStats.snapshot();
        const perf = scope.perfHarness?.report();
        const cpuTop = [...(perf?.render.cpu.phases.average ?? [])]
            .sort((a, b) => b.ms - a.ms)
            .slice(0, 1)
            .map((p) => `${p.name}:${p.ms.toFixed(2)}ms`)
            .join('');
        const gpuPhases = (perf?.render.gpu.phaseAvg ?? [])
            .map((p) => `${p.phase}:${p.avgMS.toFixed(2)}ms(${(p.ratio * 100).toFixed(0)}%)`)
            .join(' ');
        let nodeCount = 0;
        for (const arr of scope.entityManager.instances.values()) nodeCount += arr.length;
        window.s8SceneStats = {
            entityCount: scope.entityManager.list.length,
            nodeCount,
            dcCount: dc,
            submittedInstances: inst,
            drawcalls: snap.drawcalls,
            visibleInstances: snap.visibleInstances,
            culledInstances: snap.culledInstances,
            sortedCommands: snap.sortedCommands,
            pipelineSwitches: snap.pipelineSwitches,
            cpuTop,
            gpuPhases,
            frustumOutsideEstimate,
        };
        const s = window.s8SceneStats;
        const statsEl = document.getElementById('stats');
        if (statsEl) {
            statsEl.textContent =
                `mode=${mode} visibility=${visibility} sort=${sort}\n` +
                `entity=${s.entityCount} node=${s.nodeCount} dc=${s.dcCount} ` +
                `instances=${s.submittedInstances} drawcalls=${s.drawcalls}\n` +
                `visible=${s.visibleInstances} culled=${s.culledInstances} ` +
                `sorted=${s.sortedCommands} pipelineSwitches=${s.pipelineSwitches}\n` +
                `CPU top: ${s.cpuTop || 'n/a'} · GPU: ${s.gpuPhases || 'n/a'}\n` +
                `frustumOutside≈${s.frustumOutsideEstimate}`;
        }
        const overheadEl = document.getElementById('statsOverhead');
        if (overheadEl) {
            const inCount = specs.filter((s) => isInFrustum(camera, s.pos)).length;
            overheadEl.textContent =
                `俯视全场景：${specs.length} 个 entity，视锥内 ${inCount}（彩色）/ 视锥外 ${specs.length - inCount}（灰）\n` +
                `黄色网格 = 左侧相机真实视锥在地面覆盖（每帧联动）；白点 = 相机位置\n` +
                `S8-2 BVH 接入后：视锥外实体将不提交，透视视图 dc/drawcall 应下降`;
        }
        drawOverhead();
    },
};
await scene.addUserDefineEvent(statsEvent);

window.s8Ready = true;
