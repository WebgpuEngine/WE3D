import { setupExtScene } from './ext_helper';

// S2-E1 · KHR_materials_anisotropy：官方 CompareAnisotropy 两球对照（grooved / spiral + 法线纹理）。
// 渲染完全由 glTF 数据驱动：球面 grooved 材质的 normalTexture 带 KHR_texture_transform.scale=[6,2]，
// 端面 spiral 材质无 transform；sampler wrap 按 glTF 规范缺省为 REPEAT。无需任何手工改写。
await setupExtScene('CompareAnisotropy');
