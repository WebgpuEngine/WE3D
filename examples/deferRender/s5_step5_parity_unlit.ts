import { printSummary, runUnlitCase } from './s5_step5_parity_common';

const ok = await runUnlitCase();
printSummary('unlit', ok);
