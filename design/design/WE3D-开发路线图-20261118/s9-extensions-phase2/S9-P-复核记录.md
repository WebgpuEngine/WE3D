# S9-P · 只读复核记录（2026-12-22）

> **性质**：S9 准入关，**只读**——不改代码、不跑门禁、不新增 e2e / 基线。承接 `S9-方案分析.md` §6 Q5（用户指令「复核，更新文档，制定方案，逐个+选项拍板」中的复核步骤）。
> **方法**：以 `s1/rfc-04-extensions-and-alpha.md` §2.2/§2.3/§2.4 取舍表为判定真源，逐项交叉核对 `src/we/model/gltf/extensionValidator.ts`、`src/we/model/gltf/gltfMaterialParser.ts`、`src/we/model/gltf/gltfExtensionHandlers.ts`、`src/we/core/material/gltfPbr/variantKey.ts`、`src/we/index.ts`、`e2e-cases/`、`tests/e2e/baseline/`，以及本地官方镜像 `d:/tools/tom/gltf/`。
> **结论**：**准入通过**——发现 4 项判定偏差 + 1 项资料待确认，均已在复核记录中定性并转入方案待拍板项；可以制定 `S9-工作方案.md`，但开工前须先逐项拍板。

---

## 1. 逐项复核结论

| # | 复核项 | 结论 | 证据 |
| --- | --- | --- | --- |
| C1 | 13 项非材质扩展的 RFC 判定与代码事实是否一致 | **偏差（3 条）** | 见 §2.1 |
| C2 | 批 C 三项（variants / instancing / animation_pointer）是否具备消费点 | **偏差（1 条关键）** | 见 §2.2 |
| C3 | 第一期 deferred 六项是否已被 S5 覆盖 | **偏差（归属漂移）** | 见 §2.3 |
| C4 | 校验器分类口径（supported / deferred / unknown / Unsupported）是否自洽 | **偏差** | 见 §2.4 |
| C5 | 支持矩阵所需基础设施是否齐备（校验 / 单一消费点 / 位表 / 公共 API） | **成立** | 见 §2.5 |
| C6 | e2e / GPU 基线与人工复核门槛是否满足「每支持项可验收」 | **成立（但为前置约束）** | 见 §2.6 |
| C7 | 官方参考模型（O5）本地可得性 | **待确认（不影响准入）** | 见 §2.7 |

---

## 2. 偏差与事实明细

### 2.1 C1 · 13 项判定 vs 代码（3 条偏差）

逐项核对结果（判定 → 事实）：

| 扩展 | RFC §2.3 | 代码事实 | 判定 |
| --- | --- | --- | --- |
| `KHR_animation_pointer` | 推迟 → S5 | `extensionValidator.ts:107` deferred；`@gltf-transform/extensions` 未实现；动画侧零消费 | 一致（未实现） |
| `KHR_draco_mesh_compression` | 支持 | `:80` supported；Worker 预解码 + 主线程回退；`public/draco/` 产物 | 一致（已闭环） |
| `KHR_gaussian_splatting` | Unsupported | `:108` 列 **deferred** | **偏差①**：Unsupported 被登记为 deferred |
| `KHR_interactivity` | 推迟 → S5 | `:109` deferred；`graphs` 零消费 | 一致（未实现） |
| `KHR_lights_punctual` | 支持 | `:88` supported；handler + `gltf.ts:212-221` 实例化 | 一致（已闭环） |
| `KHR_mesh_quantization` | 推迟 → S5 | `:82` **supported**，注释「I/O 层已解码，required 可通过」 | **偏差②**：代码已支持、RFC 仍标推迟 |
| `KHR_meshopt_compression` | 支持（Worker 化评估） | `:81` supported；e2e 2 条；无独立 Worker 化评估记录 | 一致（部分遗留） |
| `KHR_node_hoverability` | 推迟 → S5 | `:110` deferred；零消费 | 一致（未实现） |
| `KHR_node_selectability` | 推迟 → S5 | `:111` deferred；零消费 | 一致（未实现） |
| `KHR_node_visibility` | 推迟 → S5 | `:112` deferred；`NodeObject` 有 `visible/enable` 但 glTF `node.visible` 未接 | 一致（未实现，接入口现成） |
| `KHR_texture_basisu` | 支持（运行时预滤波深化） | `:83` supported；`ktx2ImageDecoder.ts:18-64` 只取 level0/layer0/face0 → RGBA8，无预滤波 | 一致（深化未做） |
| `KHR_texture_transform` | 支持 | `:85` supported；`gltfMaterialParser.ts:380-399` | 一致（已闭环） |
| `KHR_xmp_json_ld` | Unsupported | `:113` 列 **deferred** | **偏差③**：同① |

**汇总**：13 项中已闭环 6、部分遗留 2（meshopt Worker 评估 / basisu 预滤波）、判定过时 1（mesh_quantization）、未实现 4（animation_pointer / interactivity / node_* 三项）、分类偏差 2（Unsupported 两项）。

### 2.2 C2 · 批 C 三项消费点

- `KHR_materials_variants`：**未支持**。`extensionValidator.ts:104` deferred；`variantKey.ts:38` 仅 bit31 占位；`gltfExtensionHandlers.ts:9` 注明推迟不注册；`src` 无 `variantsMapping` 消费。**不成立**（无消费点）。
- `EXT_mesh_gpu_instancing`：**未支持且分类缺失**。`ALL_EXTENSIONS` 已注册（第三方 `node_modules/@gltf-transform/extensions/dist/index.js:6642`），但 `extensionValidator.ts:79-114` supported/deferred 均未登记 → `:294`/`:323` 走 `?? 'unknown'`；引擎零消费，`gltfTransformLoaders.ts:287-289` 只返回裸 JSON。**不成立**（关键偏差④：I/O 注册与校验分类矛盾，资产 `required` 声明会被 `E_REQUIRED_UNSUPPORTED` 拒载）。
- `KHR_animation_pointer`：**未支持**，且第三方包未实现（`@gltf-transform/extensions` 导出表无此项）。**不成立**（需自研 JSON Pointer，非注册即用）。

### 2.3 C3 · 第一期 deferred 六项归属漂移

`rfc-04:98-119` 把六项标给 S4+/S5/S5+，但 `s5-deferRender/README.md:3-21` 的收口记录只覆盖 defer parity / IBL / lobe，**未涉及其中任何一项**：

| 扩展 | RFC 时点 | 代码现状 |
| --- | --- | --- |
| `KHR_materials_diffuse_transmission` | S4+ | `:101` deferred，透射 handler 未覆盖 |
| `KHR_materials_dispersion` | S4+ | `:102` deferred；依赖 volume/ior 已就绪但无消费 |
| `KHR_materials_retroreflection` | S5 | `:103` deferred |
| `KHR_materials_variants` | S5 | 同 §2.2 |
| `Archived/KHR_materials_pbrSpecularGlossiness` | S5（评估转换） | `:106` deferred；bit27 占位 |
| `KHR_materials_scatter` | S5+（本地 README 待更新） | `:105` deferred；bit47 占位 |

**判定**：归属漂移成立。S9 若不显式接管，取舍表持续留空项，与 `README.md:11` 退出条件「13 项逐项无空项」冲突。注：本目录 `README.md:11` 的「13 项」指第二期表；第一期六项属同表不同节，是否纳入 S9 范围须拍板（方案决策项 D1）。

### 2.4 C4 · 校验器分类口径

`extensionValidator.ts:138-143` 构造 support 表（supported 17 / deferred 13 / 其余 unknown）；`:292-305` required 命中 deferred/unknown → `reject-load`；`:320-343` used 命中 deferred/unknown → `warn + ignore`。机制本身自洽且已接入 `gltf.ts:114-119`（早于材质消费）。

**偏差**：RFC 的「Unsupported」判定在 validator 中被映射为 `deferred`，两者语义不同——Unsupported 表示「不承诺支持、另立方向」，deferred 表示「已取舍、本阶段不实现」。目前 `gaussian_splatting` / `xmp` 按 deferred 处理，可接受（行为同为拒载 / 告警），但支持矩阵若沿用该分类会掩盖判定差异。建议在矩阵中保留 RFC 原始判定字段，与 validator 状态字段分离。

### 2.5 C5 · 基础设施

- 单一材质消费入口成立：`gltfMaterialParser.ts:1-8` 注释 + `:605-657` `parseExtensions()` 按注册表分发、未注册不静默消费；出口收敛为 `featureIds` → `featureMask`。
- 位表成立：`variantKey.ts:11-57` 64 bit，core 0-9 / ext 16-47 / geo 32-36 / scene 37-47 / 运行时 56-57；注释明确 10-15、48-55、58-63 为预留。位空间有限（ext 实际用到 47），新增结构性扩展需评估是否新增 bit 或复用既有位。
- 公共 API 成立：`index.ts:225-331` 已显式导出校验器、handler 工厂、feature mask、解码器与运行时开关；`variantResolver.ts` 仅 default 导出（该文件 `:7` 注明避免 ratchet 新增游离具名导出）。
- 图片解码层成立：`gltfTransformLoaders.ts:676-699` KTX2 / WebP 分流。

### 2.6 C6 · e2e / 基线门槛

- 现状：`e2e-cases/gltfPbr/` 7 个 `ext_*` 用例 + `deferRender` 7 张材质基线 + `e2e-cases/gltf/` 6 组压缩/纹理用例，合计约 20 张相关 GPU 基线；结构性扩展（variants / instancing / animation_pointer）零用例。
- 命名不统一：gltfPbr 用 `ext_xxx`，gltf 用语义名（`texture_webp` / `box_draco`）。若 S9 新增用例，需先定命名口径并 `npm run e2e-index`。
- 硬门槛：`AGENTS.md` §三.5 要求新增 e2e / 基线前必须有对应 `examples/` 示例的用户逐项人工复核，gltfPbr 类尤其严格；不得用程序截图或软件渲染替代。S9 验收节奏受此约束（方案决策项 D4）。

### 2.7 C7 · 官方参考模型可得性（待确认）

- 本地镜像 `d:/tools/tom/gltf/` 含 `glTF/`、`glTF-Sample-Assets/`、`glTF-Sample-Renderer/`、`glTF-Sample-Viewer/`、`spec-published/`。
- 文件名检索 `scatter` / `variants` 无命中；`glTF-Sample-Assets/Models/model-index.json` 不存在（按需下载策略，`s1/local-reference-library.md:57/82` 明确禁止整库 clone）。
- 影响：RFC §2.2 记载「O5 model-index 有 Scatter 模型」无法在本地独立验证。按 D8 可 web 获取或按需单取，S9 执行到具体扩展时须先确认参考模型与官方相机 JS 可得；不阻塞本次准入。

---

## 3. 偏差清单与处置去向

| # | 偏差 | 处置去向（2026-12-22 拍板后） |
| --- | --- | --- |
| ① | `gaussian_splatting` / `xmp` 的 Unsupported 被登记为 deferred | D2=A：双字段矩阵保留 RFC 原始判定，偏差显式登记 |
| ② | `mesh_quantization` 代码已支持、RFC 标推迟 | D2=A：矩阵按代码事实标 supported 并登记 RFC 偏差 |
| ③ | 同①（xmp） | 同①（D2=A） |
| ④ | `EXT_mesh_gpu_instancing` I/O 已注册但校验器未登记（unknown） | D3=A：三项全做，首项即修分类缺陷；S9-0 落地 |
| ⑤ | 第一期 deferred 六项无阶段承接 | D1=A：全量接管，S9-1/S9-3 逐项落地 |
| ⑥ | O5 参考模型本地不可验证 | 执行期按需单取（C7，不阻塞准入） |

---

## 4. 准入判定

- **准入通过**：S9 可进入工作方案制定；GltfMaterialParser / ExtensionValidator / 动画 / 节点系统由 S9 独占，当前无并行改动。
- **开工前置已完成**：方案决策项 D1–D4 已于 2026-12-22 逐项拍板全 A（`S9-工作方案.md` §2），方案定稿，可按 §4 步骤执行 S9-0；后续实施偏离须重新拍板。
- **纪律**：复核阶段零源码改动、零门禁、零基线变更；本报告与 `S9-方案分析.md` 均为分析产物，不替代已定稿的工作方案。
