import { setupExtScene } from './ext_helper';

// S2-E1 · KHR_materials_transmission：官方 CompareTransmission 两球对照，模型自带棋盘背板。
await setupExtScene('CompareTransmission', { ibl: 'pine_attic_2k' });
