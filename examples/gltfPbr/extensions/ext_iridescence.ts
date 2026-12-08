import { setupExtScene } from './ext_helper';

// S2-E1 · KHR_materials_iridescence：官方 CompareIridescence 两球对照（基准 / 薄膜干涉）。
// P-04：启用完整 pine_attic_2k IBL + 同源天空盒，避免暗背景下难以分辨干涉环。
await setupExtScene('CompareIridescence', { skybox: true });
