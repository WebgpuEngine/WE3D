import { printSummary, runCompareSheenCase } from './s5_step5_parity_common';

const ok = await runCompareSheenCase();
printSummary('CompareSheen', ok);
