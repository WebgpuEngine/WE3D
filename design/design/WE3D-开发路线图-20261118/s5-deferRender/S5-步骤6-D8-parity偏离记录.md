# S5 步骤 6 · D8 parity 偏离记录（anisotropy / iridescence）

> **状态**：两项数值 parity 均已达标且**人工复核通过（2026-12-16）**，已新增 `defer_gltfPbr_anisotropy` / `defer_gltfPbr_iridescence` e2e 与局部 GPU 基线，既有基线零改动；未放宽容差。iridescence 修复见 [专项方案](./S5-步骤6-D8后续-iridescence-parity偏离专项方案.md)。
> **归属**：[S5 步骤 6 三模式回归与收口](./S5-步骤6-三模式回归与收口.md) §6 D8；覆盖矩阵 M8 / M9。
> **依据**：[S5 工作方案](./S5-工作方案.md) §2 D6；[AGENTS.md](../../../../AGENTS.md) §三.3 / §三.5；[S5-5 parity 工具](../../../../examples/deferRender/s5_step5_parity_common.ts)。

---

## 1. 目的

记录 S5-6 D8 的两项 defer parity 未达标事实，保留双画布对比页面供后续人工复核；本次**不把未达标项转成 e2e / GPU 基线**，避免把已知近似边界固化为通过基线。

---

## 2. 对比页面与固定口径

| 项 | 页面 | forward 既有基线 | 固定场景 |
| --- | --- | --- | --- |
| anisotropy | `examples/deferRender/s5_step6_parity_anisotropy.html` / `.ts` | `e2e-cases/gltfPbr/ext_anisotropy.html`、`tests/e2e/baseline/examples.spec.ts-snapshots/gltfPbr-ext-anisotropy.png` | `CompareAnisotropy.glb` + sky IBL + `cameraY=0.5` / `cameraZ=2.4` |
| iridescence | `examples/deferRender/s5_step6_parity_iridescence.html` / `.ts` | `e2e-cases/gltfPbr/ext_iridescence.html`、`tests/e2e/baseline/examples.spec.ts-snapshots/gltfPbr-ext-iridescence.png` | `CompareIridescence.glb` + pine_attic_2k IBL + `cameraZ=2.4` |

两个页面均沿用 S5-5 parity 形态：

- 左画布 `S2 · forwardRender（基准）`，右画布 `S5 · deferRender（候选）`；
- 600×600、`toneMapping: linear`、纯黑背景；
- 读取 tone mapping 前的 `GBuffer.color` HDR 探针，6 点 UV：`left / left-up / center / right-up / right / bottom`；
- 逐通道判据 `≤ max(0.002, 0.005 × abs(S2))`（D6）；
- 探针读回后保持双画布实时渲染（`keepRunning=true`），确保 orbit 控制器输入能产生可见画面更新；S5-5 既有 parity 示例仍保持读回后停帧行为；
- Console 输出逐探针差异与 SUMMARY。

---

## 3. 实测结果（真实 GPU）

| 项 | 初测 2026-12-15 | 修复后复测 2026-12-16 |
| --- | --- | --- |
| anisotropy | FAIL maxΔ=0.0149，4/6；`right-up ch0 S2=0.0265 S5=0.0414` | **PASS 9/9**（6 固定探针 + 3 端面临时探针，验证后已移除），maxΔ=0.0006 / tol=0.0026；端面临时探针初测 FAIL 7/9 maxΔ=0.0975，根因为 octahedral 解码折叠符号写反，已修 |
| iridescence | FAIL maxΔ=0.0044，5/6；`right ch0 S2=0.3940 S5=0.3984` | **PASS 9/9**，maxΔ=0.0015 / tol=0.0044（目标模型只有 factor 纹理，经 GBuffer 透传逐像素 factor） |

> 两项修复后数值均已达标，且 `AGENTS.md` §三.5 要求的人工复核已由用户确认通过；已按同口径新增两项 e2e / 局部 GPU 基线，既有基线零改动。

补充事实：

- 两页均无 WebGPU validation error；Console 仅有 GLB 材质构造的既有 warning。
- S5-5 的 5 项 parity 与 5 个 e2e 在完整 `npm run ci` 中仍全绿；D8 复核通过后已创建 `e2e-cases/deferRender/defer_gltfPbr_anisotropy.*` / `defer_gltfPbr_iridescence.*` 与对应局部 GPU 基线，既有 GPU 基线零改动。

---

## 4. 初步归因

| 项 | 已知数据缺口 | 影响 |
| --- | --- | --- |
| anisotropy | 初测：defer 缺真实切线基与逐像素强度；根因后确认为 octahedral 解码折叠符号写反，已修正 | 初测 6 探针 4/6；端面临时探针初测 7/9 maxΔ=0.0975，修正后 9/9 maxΔ=0.0006 |
| iridescence | 初测：逐像素 factor 未进 GBuffer；现已经 GBuffer 透传 factor。厚度纹理场景仍用 material table 常量 | 初测 `right` ch0 超差；目标模型无厚度纹理，修复后 9/9 maxΔ=0.0015；带厚度纹理的模型仍是已知边界 |

该归因与 [S5-5 执行方案](./S5-步骤5-defer接IBL与lobe-BRDF.md) §3.5 已裁决的「per-material 近似覆盖，超差则登记偏离」一致。不得通过放宽容差、改探针 UV 或改 S2 参考值来制造通过。

---

## 5. 本次处置与后续门槛

**本次处置**

1. anisotropy 已按 [D8 数据契约修复方案](./S5-步骤6-D8后续-anisotropy-iridescence数据契约修复方案.md) 实施：`lobePixel1` 扩为 `rgba32uint`，并修正 octahedral 解码折叠符号消除端面楔形，parity 9/9 PASS（端面 0.0975 → 0.0006）。
2. iridescence 已按 [专项方案](./S5-步骤6-D8后续-iridescence-parity偏离专项方案.md) 实施：经 GBuffer 透传逐像素 factor，parity 9/9 PASS（0.0044 → 0.0015）；厚度纹理场景仍登记为已知边界。
3. 人工复核通过，已建两项 e2e / 局部 GPU 基线，既有基线零改动；未改 D6 容差；`npm run ci` 全绿。

**后续门槛**

- 用户人工复核已通过，`defer_gltfPbr_anisotropy` / `defer_gltfPbr_iridescence` e2e + 局部 GPU 基线已建，`AGENTS.md` §三.5 的示例复核门槛已满足。
- 带 `iridescenceThicknessTexture` 的模型若要数值 parity，另立 GBuffer/WGSL 变更；本批不扩范围。
- 人工复核结论必须由用户明确给出；程序输出、软件渲染或官方截图定性一致不能替代。

---

## 6. 复核入口

1. `npm run dev`
2. 打开 `http://localhost:5173/examples/deferRender/s5_step6_parity_anisotropy.html`
3. 打开 `http://localhost:5173/examples/deferRender/s5_step6_parity_iridescence.html`
4. 在任一画布上拖拽 / 滚轮使用鼠标 orbit 控制器，多角度观察 forward / defer 差异
5. 看双画布视觉差异 + Console 的 `[S5-5] FAIL ...` / `SUMMARY` 行
6. 将结论回填本文 §5 与 [S5-步骤6-三模式回归与收口.md](./S5-步骤6-三模式回归与收口.md) §3 覆盖矩阵
