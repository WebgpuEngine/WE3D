import { printSummary, runLegacyCase } from './s5_step5_parity_common';

const ok = await runLegacyCase();
printSummary('legacy', ok);
