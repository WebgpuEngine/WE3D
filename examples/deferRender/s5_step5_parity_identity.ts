import { printSummary, runShadowIdIdentityCase } from './s5_step5_parity_common';

const ok = await runShadowIdIdentityCase();
printSummary('shadow/ID identity', ok);
