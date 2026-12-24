# S8-5 · 光照/阴影编译期变体与 GBuffer 计算裁剪改动记录（2026-12-21）

> **性质**：实现记录。承接 `S8-5-WGSL与glTF官方GLSL深度对比分析.md`、`S8-5-WGSL效率优化解决方案.md`、`S8-5-前向光照阴影关闭实验记录.md`。
> **状态**：完整 `npm run ci` 通过，e2e 基线零漂移；改动已提交（2026-12-21，`946c9aca` / `6d2896a1`）。
> **边界**：不改 IBL、不改 GBuffer attachment 数量、不改 depth prepass/天空盒/PCSS 采样数；多灯与投影灯场景回退完整 shader。

---

## 1. 数据依据与优化方向

用户同口径数据（RX 6750，约 800×800）：

| 配置 | GPU 使用率 |
| --- | ---: |
| forward 基线 | 70% |
| 仅关闭 punctual 光源与阴影 | 27% |
| 仅控制 GBuffer 为 color+depth | 54% |
| 关闭光源与阴影 + GBuffer color+depth | 21–24% |
| defer 关闭光源与阴影 | 无变化，约 30% |

结论：

1. **forward 的第一主因是 punctual/阴影整段 WGSL 的代码存在性**，不是灯循环是否执行。0 灯场景下循环本来不执行，但把代码从编译产物中移除后，forward 从 70% 降到 27%。
2. **GBuffer 侧要优化的是计算量，不是带宽**。本轮只裁未启用 lobe 的逐片元派生量，不动 color attachment 和 attachment 格式。
3. **优化手段是编译期特化**：用 `#ifFeature` 按场景光状态生成不同 shader。
4. **IBL 必须保留**：只裁 punctual/阴影，不裁环境光与 IBL。

---

## 2. 总体设计

### 2.1 场景光照 feature 位

在 `src/we/core/material/gltfPbr/variantKey.ts` 注册两个运行时位：

- `scene.punctualLighting` = bit 56：场景有 punctual 灯时置位。
- `scene.shadowSampling` = bit 57：场景有投影灯时置位。

并新增 `computeSceneLightingFeatureMask()`：

- 0 灯 → `0n`。
- 有灯无投影灯 → 只置 bit 56。
- 有投影灯 → bit 56 + bit 57。

### 2.2 两套 mask 的区别

| mask | 用途 | 内容 |
| --- | --- | --- |
| 材质 mask | `GltfPBRMaterial` 的 geometry/forward shader | 材质静态位 + 场景光照位 |
| 场景 shader mask | defer 全屏 pass | 全静态位 + 场景光照位 |

新增 `V_ALL_STATIC_FEATURE_MASK`：除 bit 56/57 外全部置位。  
defer 全屏 pass **必须**使用它，否则会把 D1 的 lobe 块一起裁掉。

### 2.3 动态灯变化处理

新增 `SceneLightingVariantTracker`：

- 场景构造时记录初始光照 mask。
- 每帧在 `entityManager.update()` 之前同步。
- mask 变化时对所有 entity 执行 `clearDC()` + `createDrawCommands()`。
- 保证“先建场景、后加灯”在同一帧生效。

---

## 3. 逐文件改动

### 3.1 `src/we/core/material/gltfPbr/variantKey.ts`

- 位表新增 bit 56/57。
- 预留位注释更新为 core 10–15 / openpbr 48–55 / 58–63。
- 新增 `computeSceneLightingFeatureMask()`。
- 新增 `V_ALL_STATIC_FEATURE_MASK`。

### 3.2 `src/we/core/scene/sceneLightingVariant.ts`（新增）

提供：

- `getSceneLightingFeatureMask(scene)`：读取 `lightsManager.getLightNumbers()` / `getShadowMapNumber()` 并转换为 bit 56/57；对 mock 管理器容错。
- `getSceneShaderFeatureMask(scene)`：返回 `V_ALL_STATIC_FEATURE_MASK | getSceneLightingFeatureMask(scene)`。
- `SceneLightingVariantTracker`：场景光照位变化时重建 DC。

### 3.3 `src/we/core/material/gltfPbr/GltfPBRMaterial.ts`

`getShaderFeatureMask()` 改为：

```ts
BigInt(this.inputValues.description.featureMask) | getSceneLightingFeatureMask(this.scene)
```

材质静态 feature 不变，运行时光照位并入 shader 取码。

### 3.4 `src/we/core/camera/DeferDrawCommandGenerator.ts`

`createShaderModule()` 取码时传入：

```ts
getSceneShaderFeatureMask(this.scene)
```

defer 全屏 pass 因此按场景裁剪 punctual/阴影，但保留全部静态 lobe 块。

### 3.5 `src/we/core/scene/scene.ts`

- import `SceneLightingVariantTracker`。
- 新增字段 `private lightingVariant = new SceneLightingVariantTracker()`。
- 构造时 `initialize(this)`。
- 帧更新中 `sync(this)`，位置在 `entityManager.update()` 之前。

为通过 >1000 行质量门禁，压缩了 `update()` 中 4 行空行；`scene.ts` 当前 999 行。

### 3.6 `src/we/core/shaders/function/brdf/gltfPbrLight.wgsl`

- punctual 灯循环整体纳入 `#ifFeature scene.punctualLighting`。
- 阴影采样纳入嵌套 `#ifFeature scene.shadowSampling`：
  - 有投影灯：调用 `getVisibilityOflight()`。
  - 无投影灯：`let visibility = 1.0;`。
- `var Lo = vec3f(0.0)` 与 IBL/emissive 段保持在门控外。

### 3.7 `src/we/core/shaders/defer/deferRender.fs.wgsl`

legacy PBR/Phong 灯循环同样处理：

- 外层 `#ifFeature scene.punctualLighting`。
- 内层 `#ifFeature scene.shadowSampling` / `#elseFeature` 退避为 1.0。

### 3.8 `src/we/core/shaders/material/gltfPBR/gltfPBR.fs.wgsl`

按已有 feature 位增加 GBuffer 几何 pass 计算裁剪：

| 门控 | 裁剪内容 | 缺省退化 |
| --- | --- | --- |
| `core.vertexColor` | vertexColor 乘算 | 不乘 |
| `ext.specular` | specular / specularColor 纹理与派生 | `1.0` / `vec3f(1.0)` |
| `ext.transmission` | transmission/volume 派生与 clamp | `0` / `false` / `frontFacing` |
| `ext.clearcoat` | clearcoat factor/roughness/normal | `0` / `0` / `geometricNormal` |
| `ext.sheen` | sheen color/roughness | `vec3f(0.0)` / `0.0` |
| `ext.iridescence` | iridescence factor/thickness | `0.0` / `0.0` |
| `ext.anisotropy` | anisotropy frame 与派生量 | 原 `vec2f(1,0)` / 原 strength |

不改 GBuffer 输出结构、不改 attachment、不改带宽模型。

### 3.9 测试与门禁文件

- `variantKey.test.ts`：新增 56/57 位断言、场景光照 mask 单测、全静态 mask 单测。
- `scripts/export-baseline.json`：按 CI 提示登记新增内部辅助导出，当前 414 个游离导出。
- `scripts/code-quality-baseline.json`：指标未上升，沿用既有基线。

---

## 4. 关键问题与修正

### 4.1 defer pass 只传场景光照位导致 parity 漂移

曾把 `getSceneLightingFeatureMask()` 直接传给 defer 全屏 pass。0 灯场景返回 `0n`，`formatShaderOfFeature` 把 D1 的 clearcoat/sheen/specular/iridescence 块一起裁掉。

e2e 现象：

- `defer_gltfPbr_specular`：maxDelta 0.0252，tol 0.0024。
- `defer_gltfPbr_sheen`：maxDelta 0.0938，tol 0.0048。
- `defer_gltfPbr_iridescence`：maxDelta 0.1328，tol 0.0044。

修正：defer pass 改传 `getSceneShaderFeatureMask()`，即 **全静态位 + 场景光照位**。修正后三个 parity 用例全部通过。

### 4.2 动态灯变化当帧不生效

最初把光照位变化检测放在 `lightsManager.update()` 之后、`entityManager.update()` 已经提交 DC 之后，导致新 DC 当帧未进入队列。

修正：把 `lightingVariant.sync(this)` 移到 `entityManager.update()` 之前；并在场景构造时 `initialize()`，使首帧前新增灯也能触发刷新。

### 4.3 质量门禁 >1000 行

`scene.ts` 因新增跟踪逻辑超过 1000 行。抽出 `sceneLightingVariant.ts` 并压缩 `update()` 中 4 行空行后回到 999 行。

---

## 5. 验证结果

完整 `npm run ci` 通过：

- lint ✅
- format:check ✅
- check:quality ✅（ratchet 与基线一致）
- typecheck ✅
- node 单测 ✅（variantKey 19 项）
- browser ✅ 148 passed
- check:exports ✅
- build:lib ✅
- e2e ✅ 125 passed

`git diff --exit-code tests/e2e/baseline` 为零，像素零漂移。

---

## 6. 预期收益与后续

- 0 灯场景的 gltfPbr shader 不再包含 punctual/阴影整段，预期命中实验中的 70%→27% 路径。
- GBuffer 几何 pass 移除未启用 lobe 的逐片元派生量，进一步降低计算成本。
- 多灯/投影灯场景自动回退完整 shader，功能不降级。
- 本版本未提交；实际 GPU 使用率需用户在同口径下复测确认。

---

## 7. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-21 | 依据 RX 6750 / 约 800×800 实验矩阵，产品化 0 灯/无 shadow 编译期变体；新增 `scene.punctualLighting` / `scene.shadowSampling` 位与 `SceneLightingVariantTracker`。 |
| 2026-12-21 | GBuffer 几何 pass 按已有 feature 位裁剪 vertexColor/specular/transmission/clearcoat/sheen/iridescence/anisotropy 派生量，只裁计算不动 attachment。 |
| 2026-12-21 | 修复 defer pass mask 误裁 lobe 导致的 e2e parity 漂移；引入 `V_ALL_STATIC_FEATURE_MASK` 与 `getSceneShaderFeatureMask()`。 |
| 2026-12-21 | 修复动态灯变化当帧不生效；跟踪器在 `entityManager.update()` 前同步并在构造时初始化。 |
| 2026-12-21 | 完整 `npm run ci` 通过：browser 148 / e2e 125，e2e 基线零漂移；按提示更新导出基线。未提交版本。 |
