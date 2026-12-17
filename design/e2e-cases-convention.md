# e2e-cases 约定

> 定位：`e2e-cases/` 目录（Playwright e2e 被测页面）的编写与维护约定。
> 关联方案：`design/engineering/testing/phase4-playwright-e2e.md`（§3.6 用例源目录与 e2e 链）。
> 生成：2026-10-28　状态：生效中。

## 一、目录结构

- `e2e-cases/` 下为**一级目录（节点，仅一层）**，如 `baseEntity/`、`geometry/`、`primitive/`。
- 每个一级目录下**直接放置** `*.html` 测试页，及其引用的 `*.ts`（类型脚本，从 `@we3d` 导入）。
- 完整 url = `/e2e-cases/<一级目录>/<文件>.html`（由 vite dev 服务器 `localhost:5173` 提供）。
- Playwright 在运行期自动扫描 `e2e-cases/*/*.html`（见 `tests/e2e/examples-e2e.ts`），新增用例**无需改清单**，放下 html 即自动纳入。
- 索引页 `e2e-cases/index.html` 由 `npm run e2e-index` 生成，用于人工开发与手动测试入口；新增用例后需重跑该命令刷新索引。
- **专用 spec 目录（例外）**：默认所有一级目录用例由 `examples.spec.ts` 扫描并用固定 2000ms 等待后截图；若某类用例需要**自定义等待/前置**（如长动画后才截图），可将目录名加入 `tests/e2e/examples-e2e.ts` 的 `DEDICATED_SPEC_DIRS`，使其从通用扫描中排除，并新建同名专用 spec。当前实例：`bol/` → `tests/e2e/bol.spec.ts`（等 `window.__e2eReady`，5s 物理动画后截图，验证 BOL 动态建销）。专用 spec 仍需遵守纯黑背景 / `@we3d` 导入 / 确定性 / GPU 基线与 `e2e-index` 收尾约定。

## 二、背景约定（必须遵守）

> 目的：让截图基线与视觉比对稳定、可复现，避免棋盘格/半透明/渐变背景带来的抗锯齿与平台差异；点、线等单像素几何在纯黑背景上对比度最高、便于观察。

1. **所有测试对象的背景必须是纯黑色单色背景**（opaque black）。
2. 两层背景必须同时满足：
   - **HTML 画布层**：`canvas` 的 CSS 背景设为纯黑 `#000000`，**不得**使用棋盘格、渐变、图片等任何纹理背景。
   - **引擎场景层**：`IV_Scene.backgroudColor` 设为不透明纯黑 `[0, 0, 0, 1]`（归一化 RGBA，顺序 `[r, g, b, a]`，取值 0~1）。
3. 二者一致（均纯黑），确保 WebGPU 清屏色与页面背景色完全相同，无透明/合成差异。
4. **例外——透明相关用例不改变背景色**：涉及透明度测试的用例（如 `e2e-cases/transparent/`）需靠不同背景色来分辨透明/半透明效果，故**保留原始背景**（HTML 棋盘格纹理 + `backgroudColor` 透明 `[0,0,0,0]`），不改为纯黑；此类用例仅做 `@we3d` 导入适配。

## 三、适配方法（本次已据此适配全部测试对象，日后新增照此执行）

### HTML 侧

画布样式只保留布局（铺满视口）+ 纯黑背景，删除棋盘格与 `background-size`/`background-position`：

```html
<style>
    html,
    body {
        margin: 0;
        height: 100%;
    }

    canvas {
        display: block;
        width: 100%;
        height: 100%;
        /* e2e 约定：纯黑色单色背景，便于截图基线比对 */
        background-color: #000000;
    }
</style>
```

### TS 侧

`initScene` 的 `initConfig.backgroudColor` 统一设为不透明纯黑：

```ts
let input: IV_Scene = {
    canvas: "render",
    backgroudColor: [0, 0, 0, 1],
    // reversedZ: true,   // 按用例需要决定是否开启
};
let scene = await initScene({ initConfig: input });
```

### 导入适配（`@we3d`）

> 依据 `AGENTS.md` 二.5「别名约定」：e2e 用例一律从 `@we3d`（`src/we/index.ts` 唯一公共入口）导入，**不写深层相对路径**。每次适配都必须检查并修正。

1. 迁移来的文件常带错误深度的相对导入（如 `../../../src/we/core/...`），统一替换为 `@we3d` 单行导入。
2. 只从 `@we3d`（curated barrel）导入已导出的符号；若某符号未导出，需先在 `src/we/index.ts` 追加导出（并跑 `npm run check:exports`）。
3. 类型与值可在同一 `import` 中混写（与 `box.ts` 现有写法一致）：

```ts
import { PerspectiveCamera, IV_Scene, initScene, ColorMaterial, IV_LinesEntity, Lines } from "@we3d";
```

- 外部依赖（如 `wgpu-matrix`）不属于 `@we3d`，保持不变。

### 动画用例播放时间固定（e2e）

> 目的：Playwright 在页面 `load` 后固定等待 2000ms 才截图；动画若用 `loop` 或时长超过 2s 的 `count` 播放，截图时仍在运动中，帧位置随机器帧率漂移，基线不可复现。

1. 所有动画用例的 `play()` 统一改为**按时长播放 1 秒**，`speed: 1`、`stopToFirst: false`（停在当前帧，不回到第一帧）：

```ts
// e2e 约定：固定播放 1 秒后停在当前帧，保证截图基线稳定
keyFrame.play({ speed: 1, mode: { type: E_AnimationPlayType.time, time: 1 }, stopToFirst: false });
```

2. `MorphTargetAnimation` 与 `AnimationGroup` 传同一参数（动画组会透传给组内每个关键帧动画）；`SkinAnimation` 由动画组启停，无需单独传参。
3. `speed` 必须为 1：`Interpolator` 的 `playTime` 按 `clock.deltaTime * speed` 累加，`speed: 1` 才等价于真实 1 秒；1 秒后停止，早于 e2e 的 2000ms 截图等待。
4. 不使用 `loop`；`stopToFirst: false` 保证播放结束后保持最后一帧，而非回到首帧。

### 最小模板

```html
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>用例标题</title>
    <style>
        html, body { margin: 0; height: 100%; }
        canvas {
            display: block; width: 100%; height: 100%;
            background-color: #000000; /* e2e 约定：纯黑背景 */
        }
    </style>
    <script src="./<同名>.ts" type="module"></script>
</head>
<body>
    <canvas id="render"></canvas>
</body>
</html>
```

### 适配收尾（每次批量适配后必跑）

批量适配（新增 / 修改 / 删除用例）完成后，必须执行以下收尾，确保入口索引与截图基线同步：

1. **`npm run e2e-index`** —— 重新扫描 `e2e-cases/` 一级目录下的 `*.html`，刷新 `e2e-cases/index.html` 人工入口索引。凡涉及用例新增、删除、改名，都必须重跑，否则索引页不会包含最新用例（见 §四）。
2. **`npm run test:baseline`** —— 当背景色 / 几何 / 材质 / 相机 / 着色等**渲染结果发生变更**时，用**GPU 硬件版**刷新对应截图基线，并随代码同一次提交（依据 `AGENTS.md` §三.3）。基线由 GPU 硬件版产出；默认 `npm run test:e2e` 为 GPU 硬件版，与 GPU 基线比对差值、不覆写基线。

> 收尾顺序建议：先 `npm run e2e-index`（刷新索引入口），再 `npm run test:baseline`（刷新基线），最后按 `AGENTS.md` 门禁跑 `npm run ci` 后提交。

## 四、索引页与 URL

- 生成索引：`npm run e2e-index`（脚本 `scripts/generate-e2e-index.mjs`），扫描 `e2e-cases/` 一级目录下的 `*.html`（排除 `index.html`），生成 `e2e-cases/index.html`。
- 访问入口：`http://localhost:5173/e2e-cases/index.html`（需先 `npm run dev`）；根页 `http://localhost:5173/` 亦有 `E2E Cases` 入口。
- 每次 e2e 批量适配（新增 / 删除 / 改名用例）后，**必须**重跑 `npm run e2e-index` 刷新索引（强制步骤，见 §三·适配收尾）；索引页不随用例自动更新，漏跑会导致 `e2e-cases/index.html` 与目录实际用例不一致。

## 五、适配范围

已将以下测试对象统一为纯黑单色背景（HTML 画布 `#000000` + `backgroudColor: [0,0,0,1]`），并完成 `@we3d` 导入适配：

| 用例 | 文件 | 改动 |
| --- | --- | --- |
| 盒子 | `e2e-cases/geometry/box.html` + `box.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]` |
| 球体 | `e2e-cases/geometry/sphere.html` + `sphere.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]` |
| 三角形 | `e2e-cases/primitive/triangle.html` + `triangle.ts` | 棋盘格背景 → 纯黑；`[0,0,0.1,0.91]` → `[0,0,0,1]` |
| 线段列表 | `e2e-cases/primitive/line_list.html` + `line_list.ts` | 棋盘格背景 → 纯黑；`[0,0,0.1,0.91]` → `[0,0,0,1]`；深层相对导入 → `@we3d` |
| 线段条带 | `e2e-cases/primitive/line_strip.html` + `line_strip.ts` | 棋盘格背景 → 纯黑；`[0,0,0.1,0.91]` → `[0,0,0,1]`；深层相对导入 → `@we3d` |
| 点 | `e2e-cases/primitive/points.html` + `points.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0.95]` → `[0,0,0,1]`；深层相对导入 → `@we3d` |
| 环境光 | `e2e-cases/lights/AmbientLight.html` + `AmbientLight.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d` |
| 方向光 | `e2e-cases/lights/DirectionalLight_1.html` + `DirectionalLight_1.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d` |
| 点光源 | `e2e-cases/lights/pointLight.html` + `pointLight.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d` |
| 聚光灯 | `e2e-cases/lights/spotLight.html` + `spotLight.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d` |
| 铁桶 PBR | `e2e-cases/material/pbr_list_iron.html` + `pbr_list_iron.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d` |
| 锈蚀 PBR | `e2e-cases/material/pbr_rust.html` + `pbr_rust.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d` |
| 球体 PBR | `e2e-cases/material/pbr_sphere.html` + `pbr_sphere.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d`；修正 script src |
| Phong 法线 | `e2e-cases/material/phong_normal.html` + `phong_normal.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d`；修正 script src |
| Phong 球体 | `e2e-cases/material/phong_sphere.html` + `phong_sphere.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d`；修正 script src |
| 透明距离 | `e2e-cases/transparent/alpha_distance_1.html` + `alpha_distance_1.ts` | 仅深层相对导入 → `@we3d`（背景保持，透明用例例外） |
| 贴图距离 | `e2e-cases/transparent/img_distance_test_1.html` + `img_distance_test_1.ts` | 仅深层相对导入 → `@we3d`（背景保持，透明用例例外） |
| 像素透明 | `e2e-cases/transparent/img_pixcel_alpha_1.html` + `img_pixcel_alpha_1.ts` | 仅深层相对导入 → `@we3d`（背景保持，透明用例例外） |
| PBR 方向光 | `e2e-cases/shadow/PBR_dirlight_1.html` + `PBR_dirlight_1.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d` |
| PBR 点光 | `e2e-cases/shadow/PBR_point_oneEntity_1.html` + `PBR_point_oneEntity_1.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d` |
| PBR 聚光 | `e2e-cases/shadow/PBR_spot_0.html` + `PBR_spot_0.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d` |
| Phong 方向光 | `e2e-cases/shadow/phong_dirlight_sphere.html` + `phong_dirlight_sphere.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d`；修正 script src |
| Phong 点光 | `e2e-cases/shadow/phong_pointLight_1.html` + `phong_pointLight_1.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d`；修正 script src；注释时间动画 |
| Phong 聚光 | `e2e-cases/shadow/phong_spot_1.html` + `phong_spot_1.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d`；修正 script src |
| 正交相机 | `e2e-cases/camera/otrho_1.html` + `otrho_1.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d`；注释时间动画 |
| 透视相机 | `e2e-cases/camera/PerspectiveCamera_1.html` + `PerspectiveCamera_1.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d`；注释时间动画 |
| 延迟盒子 | `e2e-cases/deferRender/box.html` + `box.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d` |
| 延迟 PBR 球体 | `e2e-cases/deferRender/pbr_1.html` + `pbr_1.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d` |
| 延迟 PBR 方向光 | `e2e-cases/deferRender/PBR_dirlight_1.html` + `PBR_dirlight_1.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d`；注释时间动画 |
| 延迟 PBR 点光 | `e2e-cases/deferRender/PBR_point_oneEntity_1.html` + `PBR_point_oneEntity_1.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d` |
| 延迟锈蚀 PBR | `e2e-cases/deferRender/pbr_rust.html` + `pbr_rust.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d`；注释时间动画 |
| 延迟 PBR 聚光 | `e2e-cases/deferRender/pbr_spot_1.html` + `pbr_spot_1.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d`；注释时间动画 |
| IBL 球体（SH 预滤） | `e2e-cases/IBL/sphere_sh_filament_2.html` + `sphere_sh_filament_2.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d` |
| 后处理 3x3 模糊 | `e2e-cases/postprocess/blur3x3.html` + `blur3x3.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d` |
| 后处理 FXAA | `e2e-cases/postprocess/FXAA.html` + `FXAA.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0.2]` → `[0,0,0,1]`；深层相对导入 → `@we3d` |
| 后处理 RedToOne | `e2e-cases/postprocess/RedToOne.html` + `RedToOne.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d` |
| 位置关键帧（cubicSpline） | `e2e-cases/animations/box_position_cubeSpline.html` + `box_position_cubeSpline.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d`；`play` → 固定播放 1 秒 |
| 位置关键帧（linear） | `e2e-cases/animations/box_position_linear.html` + `box_position_linear.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d`；`play` → 固定播放 1 秒 |
| 位置关键帧（step） | `e2e-cases/animations/box_position_step.html` + `box_position_step.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d`；`play` → 固定播放 1 秒 |
| 旋转关键帧 | `e2e-cases/animations/box_rotation_linear.html` + `box_rotation_linear.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d`；`loop` → 固定播放 1 秒 |
| 缩放关键帧 | `e2e-cases/animations/box_scale_linear.html` + `box_scale_linear.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d`；`play` → 固定播放 1 秒 |
| 缩放关键帧（ArrayBuffer） | `e2e-cases/animations/box_scale_linear_arrayBuffer.html` + `box_scale_linear_arrayBuffer.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d`；`play` → 固定播放 1 秒 |
| 变形目标动画 | `e2e-cases/animations/morphTarget_base2_Animation.html` + `morphTarget_base2_Animation.ts` | 棋盘格背景 → 纯黑；`[0.1,0.1,0.1,1]` → `[0,0,0,1]`；深层相对导入 → `@we3d`；`loop` → 固定播放 1 秒 |
| 骨骼蒙皮动画组 | `e2e-cases/animations/skin_base3_withSkins.html` + `skin_base3_withSkins.ts` | 棋盘格背景 → 纯黑；`[0.1,0.1,0.1,1]` → `[0,0,0,1]`；深层相对导入 → `@we3d`；`loop` → 固定播放 1 秒 |
| 四元数关键帧 | `e2e-cases/animations/triangle_quaternion_linear.html` + `triangle_quaternion_linear.ts` | 棋盘格背景 → 纯黑；`[0,0,0,0]` → `[0,0,0,1]`；深层相对导入 → `@we3d`；`play` → 固定播放 1 秒 |

> 注：背景色改动会影响截图基线，需重跑 `npm run test:baseline` 刷新对应基线（`geometry-box.png`、`geometry-sphere.png`、`primitive-triangle.png`、`primitive-line-list.png`、`primitive-line-strip.png`、`primitive-points.png`、`lights-AmbientLight.png`、`lights-DirectionalLight-1.png`、`lights-pointLight.png`、`lights-spotLight.png`、`material-pbr-list-iron.png`、`material-pbr-rust.png`、`material-pbr-sphere.png`、`material-phong-normal.png`、`material-phong-sphere.png`、`transparent-alpha-distance-1.png`、`transparent-img-distance-test-1.png`、`transparent-img-pixcel-alpha-1.png`、`shadow-PBR-dirlight-1.png`、`shadow-PBR-point-oneEntity-1.png`、`shadow-PBR-spot-0.png`、`shadow-phong-dirlight-sphere.png`、`shadow-phong-pointLight-1.png`、`shadow-phong-spot-1.png`、`camera-otrho-1.png`、`camera-PerspectiveCamera-1.png`、`deferRender-box.png`、`deferRender-pbr-1.png`、`deferRender-PBR-dirlight-1.png`、`deferRender-PBR-point-oneEntity-1.png`、`deferRender-pbr-rust.png`、`deferRender-pbr-spot-1.png`、`IBL-sphere-sh-filament-2.png`、`postprocess-blur3x3.png`、`postprocess-FXAA.png`、`postprocess-RedToOne.png`）。
>
> 动画用例新增基线（GPU 硬件版产出，提交 git）：`animations-box-position-cubeSpline.png`、`animations-box-position-linear.png`、`animations-box-position-step.png`、`animations-box-rotation-linear.png`、`animations-box-scale-linear.png`、`animations-box-scale-linear-arrayBuffer.png`、`animations-morphTarget-base2-Animation.png`、`animations-skin-base3-withSkins.png`、`animations-triangle-quaternion-linear.png`。
