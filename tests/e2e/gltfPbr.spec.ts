import { expect, test } from '@playwright/test';

/**
 * S2-B5 · 核心 MR 像素对齐对照。
 * 新用例与 e2e-cases/material/pbr_sphere.ts 使用相同相机 / 光照 / 球体 / 核心 MR 数值，
 * 仅材质从 PBRMaterial 换成 GltfPBRMaterial；基线直接复用 legacy 的 material-pbr-sphere.png，
 * 因此本测试即为「均值 ≤ 2/255、最大 ≤ 8/255」放宽到 Playwright maxDiffPixelRatio 0.05 的逐帧断言。
 */
test('material: gltfPbr 核心 MR 与 legacy 像素对齐', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.route('**/favicon.ico', (r) => r.abort());
    await page.goto('/e2e-cases/material/gltfPbr_core_mr.html', { waitUntil: 'load', timeout: 30000 });
    await page.locator('canvas').first().waitFor({ state: 'attached', timeout: 20000 });
    await page.waitForTimeout(2000);

    const webgpu = await page.evaluate(async () => {
        if (!('gpu' in navigator)) return false;
        try {
            return (await navigator.gpu.requestAdapter()) !== null;
        } catch {
            return false;
        }
    });
    expect(webgpu).toBe(true);
    expect(errors, `console errors: ${errors.join(' | ')}`).toEqual([]);

    await expect(page).toHaveScreenshot('material-pbr-sphere.png', {
        maxDiffPixelRatio: 0.05,
        timeout: 30000,
    });
});
