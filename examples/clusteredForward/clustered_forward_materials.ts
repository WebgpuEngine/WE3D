import {
    DirectionalLight,
    E_ToneMappingType,
    initScene,
    PerspectiveCamera,
    type IV_Pickup,
    type Scene,
} from '@we3d';
import { cameraOptions, readHDR } from './directLights';
import { renderFrame } from './frame';
import { addCoverage, addEnvironment, addShadowScene, type Probe } from './materialPresets';

const presetInfo = {
    coverage: '上排三个色块的 alpha 依次为 0.49、0.50、0.51，阈值为 0.50。第一个位置露出蓝底，其余两个保留。下排从左到右为镜像 unlit、普通 unlit 和双面背面。',
    ibl: '从左到右依次为基准 MR、clearcoat、clearcoat + sheen。环境光照采用固定的 sky 资源。',
    mixed: '材质和镜头沿用「仅 IBL」，加入有限范围的暖色点光和冷色方向光。两侧高光和漫反射应同步变化。',
    shadow: '第二帧移除表头的无阴影点光，对照方向光的灯表槽位、阴影层和投影绘制批次。S3 在球体旁的受光面上应显示投影。',
} as const;
type Preset = keyof typeof presetInfo;

const selector = document.querySelector<HTMLSelectElement>('#preset')!;
const status = document.querySelector<HTMLOutputElement>('#status')!;
const requested = new URLSearchParams(location.search).get('preset');
const preset: Preset = requested && Object.hasOwn(presetInfo, requested) ? requested as Preset : 'coverage';
selector.value = preset;
selector.onchange = () => { location.search = new URLSearchParams({ preset: selector.value }).toString(); };
document.querySelector('#instructions')!.textContent = presetInfo[preset];

function enableCanvasPicking(scene: Scene) {
    const canvas = scene.canvas;
    const output = document.querySelector<HTMLOutputElement>(`#${canvas.id}-pick`)!;
    const options: IV_Pickup = {
        action: { button: 0, onEvent: 'up' },
        callback: (target) => {
            if (!target || target.nodeID === 0) {
                output.value = '未命中物体';
                return;
            }
            output.value = `节点 ID ${target.nodeID} · 实例 ID ${target.instanceID} · 场景层 ID ${target.stageID}`;
        },
    };
    const pickup = scene.pickupManager.register(options);
    let pending = Promise.resolve();
    canvas.addEventListener('pointerup', (event) => {
        if (event.button !== 0) return;
        const rect = canvas.getBoundingClientRect();
        const x = Math.floor((event.clientX - rect.left) * canvas.width / rect.width);
        const y = Math.floor((event.clientY - rect.top) * canvas.height / rect.height);
        pending = pending.then(async () => {
            const target = await pickup.getTargetID(x, y);
            options.callback(target);
        }).catch((error) => {
            output.value = `拾取失败 · ${String(error)}`;
        });
    });
}

async function render(canvas: string, renderMode: 'forwardRender' | 'clusteredForward') {
    const scene = await initScene({
        runImmediately: true,
        initConfig: { canvas, renderMode, useDevicePixelRatio: false, toneMapping: E_ToneMappingType.linear, backgroudColor: [0, 0, 0, 1] },
    });
    scene.device.addEventListener('uncapturederror', ({ error }) => { status.value = error.message; });
    scene.device.pushErrorScope('validation');
    try {
        scene.lightsManager.ambientLight.Intensity = 0;
        const camera = new PerspectiveCamera({
            ...cameraOptions, position: [0, 0, 3], lookAt: [0, 0, 0], enablePicking: true,
        });
        await scene.add(camera);
        let probes: Probe[];
        let details = '';
        if (preset === 'shadow') {
            ({ probes, details } = await addShadowScene(scene));
        } else {
            if (preset === 'coverage') {
                await scene.add(new DirectionalLight({ direction: [0, 0, 1], intensity: 1.4, shadow: false }));
                probes = await addCoverage(scene);
            } else {
                probes = await addEnvironment(scene, preset === 'mixed');
            }
            await renderFrame(scene);
        }
        const buffers = scene.cameraManager.GBufferManager.GBuffer[camera.UUID];
        const hdr = buffers.clusteredForward?.GBuffer.color ?? buffers.forward!.GBuffer.color;
        const rgb = await readHDR(scene, hdr, probes.map(([, x, y]) => [x, y]));
        enableCanvasPicking(scene);
        return { probes, rgb, details };
    } finally {
        const validation = await scene.device.popErrorScope();
        if (validation) throw new Error(validation.message);
    }
}

try {
    const forward = await render('forward', 'forwardRender');
    const clustered = await render('clustered', 'clusteredForward');
    let passed = true;
    for (const [index, [label, x, y]] of forward.probes.entries()) {
        const reference = forward.rgb[index];
        const candidate = clustered.rgb[index];
        passed &&= reference.every((value, channel) => Number.isFinite(value) && Number.isFinite(candidate[channel])
            && Math.abs(value - candidate[channel]) <= Math.max(0.002, 0.005 * Math.abs(value)));
        const row = document.createElement('li');
        const format = (rgb: number[]) => rgb.map((value) => value.toFixed(4)).join(', ');
        row.textContent = `${label} (${x}, ${y}) · S2 [${format(reference)}] / S3 [${format(candidate)}]`;
        document.querySelector('#probes')!.append(row);
    }
    status.value = passed ? '当前版本的 HDR 探针符合容差' : '当前版本的 HDR 探针超出容差';
    if (forward.details) status.value += ` · S2 ${forward.details} · S3 ${clustered.details}`;
} catch (error) {
    status.value = String(error);
    throw error;
}
