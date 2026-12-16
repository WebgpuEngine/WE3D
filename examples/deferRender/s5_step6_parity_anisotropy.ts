import { addCamera, addCompareModel, addSkyIbl, printSummary, runParityCase } from './s5_step5_parity_common';

const ok = await runParityCase('S5-6 07 CompareAnisotropy parity', async (scene) => {
    await addSkyIbl(scene);
    await addCompareModel(scene, 'CompareAnisotropy');
    return addCamera(scene, 2.4, 0.5, true);
}, true);
printSummary('CompareAnisotropy', ok);
