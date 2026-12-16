# S5 步骤 6 · D8 parity 偏离记录（anisotropy / iridescence）

> **状态**：待人工复核再议（2026-12-15）。已生成与 S5-5 同形态的 `forwardRender` ↔ `deferRender` 双画布对比渲染；数值 parity 未通过，按用户裁决**不建 e2e / 不生成基线**，也不放宽容差。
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
| anisotropy | FAIL maxΔ=0.0149，4/6；`right-up ch0 S2=0.0265 S5=0.0414` | **PASS 6/6**，三轮稳定 maxΔ=0.0019 / tol=0.0026 |
| iridescence | FAIL maxΔ=0.0044，5/6；`right ch0 S2=0.3940 S5=0.3984` | FAIL maxΔ=0.0044，5/6（D13 暂不修，保持不变） |

> anisotropy 修复后数值已达标，但按 `AGENTS.md` §三.5 仍需用户人工复核双画布示例，复核通过后才转 e2e / 生成局部 GPU 基线。

补充事实：

- 两页均无 WebGPU validation error；Console 仅有 GLB 材质构造的既有 warning。
- S5-5 的 5 项 parity 与 5 个 e2e 在完整 `npm run ci`（121 GPU e2e）中仍全绿，既有 GPU 基线零改动。
- 未创建 `e2e-cases/deferRender/defer_gltfPbr_anisotropy.*` / `defer_gltfPbr_iridescence.*`，未生成对应 GPU 基线。

---

## 4. 初步归因

| 项 | 已知数据缺口 | 影响 |
| --- | --- | --- |
| anisotropy | defer 缺 `vertexTangent` / 未扰动几何法线；当前用 per-material `mp.anisotropy` 近似 direction | 各向异性 D/G 与反射方向偏差被放大，6 探针中 2 点超差 |
| iridescence | 逐像素 factor / thickness 未进 GBuffer；当前用 material table 常量近似 | 薄膜干涉高光随纹理 / 视角变化时无法与 forward 完全一致，`right` ch0 超差 |

该归因与 [S5-5 执行方案](./S5-步骤5-defer接IBL与lobe-BRDF.md) §3.5 已裁决的「per-material 近似覆盖，超差则登记偏离」一致。不得通过放宽容差、改探针 UV 或改 S2 参考值来制造通过。

---

## 5. 本次处置与后续门槛

**本次处置**

1. anisotropy 已按 [D8 数据契约修复方案](./S5-步骤6-D8后续-anisotropy-iridescence数据契约修复方案.md) 实施：`lobePixel1` 扩为 `rgba32uint`，parity 6/6 PASS。
2. iridescence 按 D13 暂不修，保留 0.0044 数值偏离。
3. 当前仍未建 anisotropy e2e / 基线，等待用户人工复核；未改 D6 容差。

**后续门槛**

- 用户人工复核 `s5_step6_parity_anisotropy` 双画布通过后，新增 `defer_gltfPbr_anisotropy` e2e + 局部 GPU 基线。
- iridescence 若后续要求数值 parity，另立 GBuffer/WGSL 变更；本批不扩范围。
- 人工复核结论必须由用户明确给出；程序输出、软件渲染或官方截图定性一致不能替代。

---

## 6. 复核入口

1. `npm run dev`
2. 打开 `http://localhost:5173/examples/deferRender/s5_step6_parity_anisotropy.html`
3. 打开 `http://localhost:5173/examples/deferRender/s5_step6_parity_iridescence.html`
4. 在任一画布上拖拽 / 滚轮使用鼠标 orbit 控制器，多角度观察 forward / defer 差异
5. 看双画布视觉差异 + Console 的 `[S5-5] FAIL ...` / `SUMMARY` 行
6. 将结论回填本文 §5 与 [S5-步骤6-三模式回归与收口.md](./S5-步骤6-三模式回归与收口.md) §3 覆盖矩阵
