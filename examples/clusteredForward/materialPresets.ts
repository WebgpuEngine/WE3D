import {
    createDefaultGltfMaterialDescription,
    DirectionalLight,
    E_renderPassName,
    formatGltfMaskHex,
    gltfFeatureIdsToMask,
    GltfPBRMaterial,
    IBL,
    Mesh,
    PlaneGeometry,
    PointLight,
    SphereGeometry,
    type Scene,
} from '@we3d';
import { renderFrame } from './frame';

type Description = ReturnType<typeof createDefaultGltfMaterialDescription>;
export type Probe = readonly [label: string, x: number, y: number];

function makeMaterial(color: [number, number, number, number], edit?: (description: Description) => void) {
    const description = createDefaultGltfMaterialDescription();
    Object.assign(description.pbrMetallicRoughness, { baseColorFactor: color, metallicFactor: 0.15, roughnessFactor: 0.46 });
    edit?.(description);
    description.featureMask = formatGltfMaskHex(gltfFeatureIdsToMask(description.featureIds));
    return new GltfPBRMaterial({ description });
}

async function addPlate(scene: Scene, x: number, y: number, material: GltfPBRMaterial, side?: 'mirror' | 'back') {
    const mesh = new Mesh({
        material,
        attributes: { geometry: new PlaneGeometry({ width: 0.66, height: 0.66 }) },
        position: [x, y, 0.05],
        scale: [side === 'mirror' ? -1 : 1, 1, 1],
    });
    if (side === 'back') mesh.rotateY(Math.PI);
    await scene.add(mesh);
}

export async function addCoverage(scene: Scene): Promise<Probe[]> {
    const background = makeMaterial([0.04, 0.22, 0.7, 1], (description) => { description.shadingModel = 'unlit'; });
    for (const [index, alpha] of [0.49, 0.5, 0.51].entries()) {
        const x = (index - 1) * 0.85;
        await addPlate(scene, x, 0.58, background);
        const foreground = new Mesh({
            attributes: { geometry: new PlaneGeometry({ width: 0.54, height: 0.54 }) },
            position: [x, 0.58, 0.14],
            material: makeMaterial([0.82, 0.21, 0.05, alpha], (description) => {
                description.alphaMode = 'MASK';
                description.alphaCutoff = 0.5;
                description.featureIds.push('core.alphaMask');
            }),
        });
        await scene.add(foreground);
    }
    const unlit = makeMaterial([0.07, 0.64, 0.32, 1], (description) => {
        description.shadingModel = 'unlit';
        description.featureIds.push('ext.unlit');
    });
    await addPlate(scene, -0.85, -0.52, unlit, 'mirror');
    await addPlate(scene, 0, -0.52, unlit);
    await addPlate(scene, 0.85, -0.52, makeMaterial([0.46, 0.21, 0.75, 1], (description) => {
        description.doubleSided = true;
        description.featureIds.push('core.doubleSided');
    }), 'back');
    return [['α 0.49', 103, 135], ['α 0.50', 210, 135], ['α 0.51', 317, 135], ['镜像 unlit', 105, 275], ['普通 unlit', 210, 275], ['双面背面', 315, 275]];
}

export async function addEnvironment(scene: Scene, mixed: boolean): Promise<Probe[]> {
    const ibl = new IBL(scene, {
        enable: true,
        ibl: {
            sh: [
                0.77250689, 0.80576181, 0.82640797, 0.56628108, 0.64362586, 0.76547700,
                0.60380268, 0.61832565, 0.64640361, -0.43141305, -0.44988558, -0.46938396,
                -0.52562004, -0.52522647, -0.53477740, 0.67967868, 0.68403625, 0.70100331,
                0.00731663, 0.01012658, 0.01119400, -0.44655591, -0.44776991, -0.45820352,
                -0.11371084, -0.10430973, -0.10410786,
            ],
            prefilteredCubeMap: '/IBL/sky/ktx1/output_ibl.ktx',
        },
        shAlreadyPreMultiplyConst: true,
    });
    await ibl.init();
    for (let index = 0; index < 3; index++) {
        const material = makeMaterial([0.48, 0.17, 0.09, 1], (description) => {
            if (index >= 1) {
                description.featureIds.push('ext.clearcoat');
                description.extensions.KHR_materials_clearcoat = { clearcoatFactor: 1, clearcoatRoughnessFactor: 0.16 };
            }
            if (index === 2) {
                description.featureIds.push('ext.sheen');
                description.extensions.KHR_materials_sheen = { sheenColorFactor: [0.48, 0.24, 0.13], sheenRoughnessFactor: 0.72 };
            }
        });
        await scene.add(new Mesh({
            material,
            attributes: { geometry: new SphereGeometry({ radius: 0.4, widthSegments: 48, heightSegments: 32 }) },
            position: [(index - 1) * 0.95, 0, 0],
        }));
    }
    if (mixed) {
        await scene.add(new PointLight({ position: [-0.78, 0.42, 0.68], distance: 1.45, intensity: 4, color: [1, 0.48, 0.22], shadow: false }));
        await scene.add(new DirectionalLight({ direction: [0, 0, 1], intensity: 0.45, color: [0.55, 0.75, 1], shadow: false }));
    }
    return [['MR', 95, 205], ['clearcoat', 210, 205], ['clearcoat + sheen', 346, 194]];
}

export async function addShadowScene(scene: Scene) {
    const leading = new PointLight({ position: [-0.7, 0.25, 0.4], distance: 0.9, intensity: 0, shadow: false });
    const shadow = new DirectionalLight({ direction: [-0.6, 0.45, 1], intensity: 1.3, shadow: true });
    await scene.add(leading);
    await scene.add(shadow);
    await scene.add(new Mesh({
        attributes: { geometry: new PlaneGeometry({ width: 2.5, height: 2.5 }) },
        material: makeMaterial([0.56, 0.56, 0.56, 1]),
        shadow: { accept: true, generate: false },
    }));
    await scene.add(new Mesh({
        attributes: { geometry: new SphereGeometry({ radius: 0.36, widthSegments: 48, heightSegments: 32 }) },
        material: makeMaterial([0.22, 0.43, 0.64, 1]),
        position: [-0.28, 0.12, 0.48],
        shadow: { accept: true, generate: true },
    }));
    const snapshot = () => {
        const slot = scene.lightsManager.list.indexOf(shadow);
        const record = new DataView(scene.lightsManager.frameLightTable, 32 + slot * 112, 112);
        return [slot, record.getUint32(84, true), record.getInt32(92, true)] as const;
    };
    await renderFrame(scene);
    const before = snapshot();
    scene.remove(leading);
    await renderFrame(scene);
    const after = snapshot();
    if (before[0] !== 1 || after[0] !== 0 || before[1] !== after[1] || before[2] !== after[2] || after[2] < 0) {
        throw new Error('方向光槽位变更后的灯 ID 或阴影层不匹配');
    }
    const batches = Object.values(scene.renderManager.RC[E_renderPassName.shadowmapOpaque])
        .reduce((count, queue) => count + queue.size, 0);
    return { batches, probes: [['受光面左', 83, 255], ['球体中心', 163, 188], ['受光面右', 285, 235]] as Probe[], details: `方向光槽位 ${before[0]} → ${after[0]}，阴影层 ${before[2]} → ${after[2]}，阴影绘制 ${batches} 批` };
}
