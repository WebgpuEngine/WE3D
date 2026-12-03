import { setupExtScene } from './ext_helper';

// S2-E1 · KHR_materials_anisotropy：官方 CompareAnisotropy 两球对照（grooved / spiral + 法线纹理）。
await setupExtScene('CompareAnisotropy');

// P-01A：原始 UV 恒等采样（u=环向角，v=轴向），法线纹理竖线呈现在球面上为横向条纹。
for (const material of window.gltf.modelRes.material.values()) {
    const description = material.inputValues?.description;
    if (!description?.normalTexture) continue;
    description.normalUvMode = 15;
    material.writeUniformBuffer();
}
