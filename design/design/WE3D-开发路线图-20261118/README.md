# WE3D 开发路线图工作目录（2026-11-18）

> 本目录收敛「下一步开发方向」决策与 S0–S9 分阶段工作方案。
> **2026-12-10 三次重排**：主路径改为「S2 先收口 forward 全 lobe → S3 Clustered Forward 自然继承 → S4 透明独立补齐 → S5 deferRender 兼容补齐 → S6 gltfPbr material 性能调优 → S7 渲染竖向优化（不透明 BVH + 距离顺序提交）→ S8 扩展第二期」。原 S7（能力补齐）/ S8（上层与生态）与本阶段工作连续性弱，已移出主路线并各自成为独立项目草案（见上级目录 `../WE3D-能力补齐独立项目草案-20261210.md`、`../WE3D-上层与生态独立项目草案-20261210.md`）。旧 `22f984f` 的「S3 deferRender 主线」与 2026-12-07 二次重排编号仅作历史记录，不再作为实施顺序。**2026-12-16 四次重排**：新增 S8「glTF VS buffer BOL 整合」，原 S8（扩展第二期）顺延为 S9，S0–S7 不变。**2026-12-16 五次重排（S7↔S8 对调）**：当前实施顺序中 S7 与 S8 主题互换——S7 现为 glTF VS buffer BOL 整合（P2）、S8 现为渲染竖向优化（不透明，P1），目录同步改为 `s7-gltf-vs-bol/`、`s8-render-order/`；此前历次重排编号按历史解释、不回写。
> 所有阶段的依据与约束以根目录决策文档为准：`WE3D-下一步开发方向分析与建议-20261118.md`。

## 目录结构

| 路径 | 内容 | 状态 |
| --- | --- | --- |
| `WE3D-下一步开发方向分析与建议-20261118.md` | 方向级决策建议 + §十 D1–D9 用户拍板 | ✅ 已定稿（阶段表按五次重排 S7↔S8 对调后维护） |
| `transparent/abuffer-oit-plan.md` | A-Buffer / OIT 演进规划（最小闭环 → 全 WE3D 透明合成底座） | 🆕 规划（透明主题目录内独立立项） |
| `s0/` | 度量与门禁（P0）— 工作方案 + 实施记录 | 🔵 方案定稿，待实施（见 `s0/S0-工作方案.md`） |
| `s1/` | 设计冻结（P0）— PBR v2 + 光照架构 RFC + 官方资料库规划 | 🔵 工作方案已定稿（见 `s1/S1-工作方案.md`、`s1/local-reference-library.md`） |
| `s2/` | 材质主线 A / **forward 完整性**（P1）— GltfPBR + 扩展批 A/B + 全 lobe 公式与基线 | 🔵 方案定稿 + Q1–Q6 已拍板；本阶段是后续所有渲染路径的语义基准 |
| `s3-clustered-forward/` | **S3 Clustered Forward 主线**（P1）— 继承 S2 forward，替换光源访问为 cluster light list | 🔵 方向草案已登记（见 `s3-clustered-forward/README.md`） |
| `s4-transparent/` | **S4 透明独立补齐**（P1）— 三路径 / copy / snapshot / transmission / volume | ✅ 已收口（2026-12-14；能力由 S2 T1/T2+P-06/07/08 与 S3-5 落地，见 `s4-transparent/README.md`） |
| `s5-deferRender/` | **S5 deferRender 兼容补齐**（P1，后移）— 与 forward / forward+ parity | 🔵 草案已登记（见 `s5-deferRender/README.md`） |
| `s6-gltfpbr-material-perf/` | **S6 gltfPbr material 性能调优**（P1）— 变体 / uniform / 采样 / 分支收敛 | 🔵 工作方案已定稿（2026-12-16，见 `s6-gltfpbr-material-perf/S6-工作方案.md`） |
| `s7-gltf-vs-bol/` | **S7 glTF VS buffer BOL 整合**（P2）— accessor 独立 `GPUBuffer` 合并进 BOL `static` 块 | 🔵 已定稿（D1–D9 已拍板，见 `s7-gltf-vs-bol/S7-工作方案.md`） |
| `s8-render-order/` | **S8 渲染竖向优化（不透明）**（P1）— BVH 裁剪 + 距离顺序提交 | 🆕 方向草案已登记（见 `s8-render-order/README.md`） |
| `s9-extensions-phase2/` | **S9 glTF 扩展第二期补齐**（P2，原 S6，四次重排后由 S8 顺延）— O2 第二期 13 项 / 批 C 收口 | ✅ 已收口 PASS（2026-12-23，`S9-3-全量收口记录.md`）：§6 六条全成立，完整 CI 全绿（e2e 127 passed、既有基线零改动）；instancing 视觉缺陷独立另立修复 |
| `../WE3D-能力补齐独立项目草案-20261210.md` | 原 S7 能力补齐（Rapier / CPU 拾取 / 资源异步）— 已移出主路线 | 🆕 独立项目草案，未排期 |
| `../WE3D-上层与生态独立项目草案-20261210.md` | 原 S8 上层与生态（大气 / 体积云 / 基准集 / 编辑器）— 已移出主路线 | 🆕 独立项目草案，未排期 |

> **主题方案唯一入口**：`gbuffer/README.md`、`transparent/README.md`。此前分散的 GBuffer / 契约预留 / 三路径 / 透射链路 / 架构增补 / 缺陷补充文档已合并进这两份文件并删除，后续不要再按旧文件名检索或引用。
> **GBuffer 方案定位**：`gbuffer/README.md` 是 S2 冻结的 lobe 语义 + S5 defer 兼容投影；S3 Clustered Forward 的 GBuffer 关系另见 `gbuffer/关于ClusteredForward的GBuffer扩展理解.md`。

## 阶段依赖

```text
S0 度量与门禁 ──> S1 设计冻结 ──> S2 forward 完整性 ──> S3 Clustered Forward ──> S4 透明独立补齐 ──> S5 defer 兼容 ──> S6 gltfPbr 性能调优 ──> S7 glTF VS buffer BOL 整合 ──> S8 渲染竖向优化 ──> S9 扩展第二期
     │
     └──(产品化三件套，可并行)

独立项目草案（不占 S0–S9 编号）：
  ../WE3D-能力补齐独立项目草案-20261210.md（原 S7：Rapier / CPU 拾取 / 资源异步）
  ../WE3D-上层与生态独立项目草案-20261210.md（原 S8：大气 / 体积云 / 基准集 / 编辑器）
```

> **编号映射（历史文档按此解释，不回写 `_archive/` 与 S1 冻结 RFC 正文；阶段 README 与 S1 RFC §7 登记表按当前顺序维护）**：
> - 2026-12-07 二次重排：旧 S3 defer → S5；旧 S4 性能 / cluster → S3；新增透明 S4；旧 S5 扩展第二期 → S6；旧 S6 能力 → S7；旧 S7 生态 → S8。
> - 2026-12-10 三次重排：新增 S6 gltfPbr 性能调优、S7 渲染竖向优化；旧 S6 扩展第二期 → **现 S8**；旧 S7 能力 → **独立项目草案「能力补齐」**；旧 S8 生态 → **独立项目草案「上层与生态」**。BVH 的渲染提交顺序部分已并入当时新增的 S7（五次重排后为 S8 渲染竖向），CPU 拾取侧归独立项目草案。
> - 2026-12-16 四次重排：新增 glTF VS buffer BOL 整合（当时编号 S8）；旧 S6 扩展第二期（三次重排后的 S8）→ **现 S9**；S0–S7 不变。原 S7 能力 / 原 S8 生态仍为独立项目草案。
> - 2026-12-16 五次重排（S7↔S8 对调）：当前实施顺序中 **S7 = glTF VS buffer BOL 整合**（前一轮 S8，P2）、**S8 = 渲染竖向优化（不透明）**（前一轮 S7，P1）；目录同步由 `s7-render-order/` + `s8-gltf-vs-bol/` 改为 `s7-gltf-vs-bol/` + `s8-render-order/`；以上各轮映射为历史记录，按当时编号解释、不回写。

## 全局约束（来自 §十 用户拍板）

- **D1**：既有 PBR 目前不冻结，S1 再冻结为 legacy。
- **D2**：`GltfPBRMaterial` 默认切换按建议执行。
- **D3**：性能对照口径推迟到 demo 对比阶段确定；S0 只建度量能力。
- **D4**：官方样本资产/截图基线可用（须对齐资产与相机 JS）；GLSL 以原理参考为主。
- **D5**：体积云本轮不生产化，随「上层与生态」独立项目草案单独立项（原 S8，2026-12-10 移出主路线）。
- **D6**：编辑器目前仅规划，不提前投入；随「上层与生态」独立项目草案执行。
- **D7**：不引入云端 e2e，e2e 只在本地。

## 维护约定

- 每阶段的工作方案与实施记录放各自 `sN/` 或带阶段语义的目录；跨阶段决策回填到决策文档 §十。
- 全局 glTF 官方参考与本地资料库约定见决策文档 §十一（D8/D9）：web 获取与 `git clone` 本地库（`.refs/gltf/`，已忽略）均可用，本地库仅为可选加速。
- 涉及渲染改动按 `AGENTS.md` §三.3 同步 GPU 基线；提交前跑本地门禁。
- commit 格式：`AGENTS.md` §六的 Conventional Commits（`<type>(<scope>): <简短描述>`）；不主动合并分支。
