import { printSummary, runCompareClearcoatCase } from './s5_step5_parity_common';

const ok = await runCompareClearcoatCase();
printSummary('CompareClearcoat', ok);
