import { setupExtScene } from './ext_helper';

// S2-E1 · KHR_materials_anisotropy：官方 CompareAnisotropy 两球对照（grooved / spiral + 法线纹理）。
await setupExtScene('CompareAnisotropy');

// P-01A 参考状态：法线 UV 转置，产生满布竖向条纹；仅用于后续横向条纹修正的起点。
for (const material of window.gltf.modelRes.material.values()) {
    const description = material.inputValues?.description;
    if (!description?.normalTexture) continue;
    description.normalUvSwizzle = true;
    material.writeUniformBuffer();
}
