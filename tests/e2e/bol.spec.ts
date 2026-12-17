import { test, expect, chromium } from '@playwright/test';

/**
 * BOL 专用 e2e：大量基础 entity 建立/注销下渲染正确性。
 * - 被测页 e2e-cases/bol/bol-dynamic-churn.html：最简单的 Box Mesh 大量创建 + 销毁，
 *   覆盖 BOL pointer 的 allocate / release / rebuild（对齐 BOL 单测的基础功能），
 *   不引入物理引擎。固定 300 帧 ≈ 5s、固定创建/销毁序列与位置公式，5s 后冻结并置
 *   window.__e2eReady。
 * - 与 examples.spec.ts 不同：这里等待 __e2eReady（最长 60s）而非固定 2000ms，
 *   保证截图发生在「足够长的动画之后」且状态确定。
 * - 该目录已从 examples.spec.ts 的自动扫描中排除（见 examples-e2e.ts DEDICATED_SPEC_DIRS），
 *   避免被通用 spec 用 2000ms 等待重复截图。
 */

const FLAGS = [
    '--enable-unsafe-webgpu',
    '--use-webgpu-adapter=swiftshader',
    '--enable-unsafe-swiftshader',
];

const URL = '/e2e-cases/bol/bol-dynamic-churn.html';

function snapName(url: string): string {
    const rel = url.replace(/^\/e2e-cases\//, '').replace(/\.html$/, '');
    return `${rel.replace(/[/\s]+/g, '-')}.png`;
}

async function probe(page: import('@playwright/test').Page) {
    const errors: string[] = [];
    page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.route('**/favicon.ico', (r) => r.abort());
    await page.goto(URL, { waitUntil: 'load', timeout: 30000 });
    const canvas = page.locator('canvas').first();
    await canvas.waitFor({ state: 'attached', timeout: 20000 });

    // 等 5s churn（固定 300 帧基础 Mesh 建立/注销）跑完：__e2eReady 由页面置位
    await page.waitForFunction(() => window.__e2eReady === true, undefined, { timeout: 60000 });

    const churn = await page.evaluate(() => window.__bolChurn);
    const webgpu = await page.evaluate(async () => {
        if (!('gpu' in navigator)) return false;
        try {
            return (await navigator.gpu.requestAdapter()) !== null;
        } catch {
            return false;
        }
    });
    return { errors, webgpu, churn };
}

test.describe('bol', () => {
    test(`${URL} · 5s 基础实体动态建销后渲染`, async ({ page }) => {
        let activePage = page;
        let headedBrowser: import('@playwright/test').Browser | null = null;

        let r = await probe(page);
        if (!r.webgpu) {
            headedBrowser = await chromium.launch({ channel: 'chromium', headless: false, args: FLAGS });
            const hp = await headedBrowser.newPage();
            r = await probe(hp);
            if (!r.webgpu) {
                await headedBrowser.close();
                throw new Error(`WebGPU 渲染不可用（${URL}）`);
            }
            activePage = hp;
        }

        expect(r.errors, `console errors: ${r.errors.join(' | ')}`).toEqual([]);
        // 确认 churn 真的发生（create > 初始 POOL_SIZE、destroy > 0），否则没测到 BOL 释放/rebuild
        expect(r.churn?.created, '应有动态新建实体').toBeGreaterThan(12);
        expect(r.churn?.destroyed, '应有实体注销（触发 BOL release）').toBeGreaterThan(0);
        expect(r.churn?.rebuilds, '应触发 BOL rebuild（动态建销碎片整理）').toBeGreaterThan(0);

        await expect(activePage).toHaveScreenshot(snapName(URL), {
            maxDiffPixelRatio: 0.05,
            timeout: 30000,
        });

        if (headedBrowser) await headedBrowser.close();
    });
});
