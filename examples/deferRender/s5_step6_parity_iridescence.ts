import {
    addCamera,
    addCompareModel,
    addPineIbl,
    printSummary,
    runParityCase,
} from './s5_step5_parity_common';

const ok = await runParityCase('S5-6 08 CompareIridescence parity', async (scene) => {
    await addPineIbl(scene);
    await addCompareModel(scene, 'CompareIridescence');
    return addCamera(scene, 2.4, 0, true);
}, true);
printSummary('CompareIridescence', ok);
