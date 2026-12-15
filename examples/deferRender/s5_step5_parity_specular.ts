import { printSummary, runCompareSpecularCase } from './s5_step5_parity_common';

const ok = await runCompareSpecularCase();
printSummary('CompareSpecular', ok);
