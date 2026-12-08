# WE3D 开发路线图工作目录（2026-11-18）

> 本目录收敛「下一步开发方向」决策与 S0–S8 分阶段工作方案。
> **2026-12-07 二次重排**：按用户决策把主路径改为「S2 先收口 forward 全 lobe → S3 Clustered Forward 自然继承 → S4 透明独立补齐 → S5 deferRender 兼容补齐 → S6 扩展第二期 → S7 能力补齐 → S8 上层生态」。旧 `22f984f` 的「S3 deferRender 主线」与后续顺延编号仅作历史记录，不再作为实施顺序。
> 所有阶段的依据与约束以根目录决策文档为准：`WE3D-下一步开发方向分析与建议-20261118.md`。

## 目录结构

| 路径 | 内容 | 状态 |
| --- | --- | --- |
| `WE3D-下一步开发方向分析与建议-20261118.md` | 方向级决策建议 + §十 D1–D7 用户拍板 | ✅ 已定稿（阶段表按二次重排维护） |
| `transparent/abuffer-oit-plan.md` | A-Buffer / OIT 演进规划（最小闭环 → 全 WE3D 透明合成底座） | 🆕 规划（透明主题目录内独立立项） |
| `s0/` | 度量与门禁（P0）— 工作方案 + 实施记录 | 🔵 方案定稿，待实施（见 `s0/S0-工作方案.md`） |
| `s1/` | 设计冻结（P0）— PBR v2 + 光照架构 RFC + 官方资料库规划 | 🔵 工作方案已定稿（见 `s1/S1-工作方案.md`、`s1/local-reference-library.md`） |
| `s2/` | 材质主线 A / **forward 完整性**（P1）— GltfPBR + 扩展批 A/B + 全 lobe 公式与基线 | 🔵 方案定稿 + Q1–Q6 已拍板；本阶段是后续所有渲染路径的语义基准 |
| `s3-clustered-forward/` | **S3 Clustered Forward 主线**（P1）— 继承 S2 forward，替换光源访问为 cluster light list | 🔵 方向草案已登记（见 `s3-clustered-forward/README.md`） |
| `s4-transparent/` | **S4 透明独立补齐**（P1）— 三路径 / copy / snapshot / transmission / volume | 🔵 方向草案已登记（见 `s4-transparent/README.md`） |
| `s5-deferRender/` | **S5 deferRender 兼容补齐**（P1，后移）— 与 forward / forward+ parity | 🔵 草案已登记（见 `s5-deferRender/README.md`） |
| `s6-extensions-phase2/` | glTF 扩展第二期补齐（P2）— O2 第二期 13 项 / 批 C 收口 | ⬜ 占位，待制定方案 |
| `s7-capability/` | 能力补齐（P2）— Rapier / BVH | ⬜ 占位，待制定方案 |
| `s8-ecosystem/` | 上层与生态（P2/P3）— 云 / 基准集 / 编辑器契约 | ⬜ 占位，待制定方案 |

> **主题方案唯一入口**：`gbuffer/README.md`、`transparent/README.md`。此前分散的 GBuffer / 契约预留 / 三路径 / 透射链路 / 架构增补 / 缺陷补充文档已合并进这两份文件并删除，后续不要再按旧文件名检索或引用。
> **GBuffer 方案定位**：`gbuffer/README.md` 是 S2 冻结的 lobe 语义 + S5 defer 兼容投影；S3 Clustered Forward 的 GBuffer 关系另见 `gbuffer/关于ClusteredForward的GBuffer扩展理解.md`。

## 阶段依赖

```text
S0 度量与门禁 ──> S1 设计冻结 ──> S2 forward 完整性 ──> S3 Clustered Forward ──> S4 透明独立补齐 ──> S5 defer 兼容 ──> S6 扩展第二期 ──> S7 能力补齐 ──> S8 上层生态
     │
     └──(产品化三件套，可并行)
```

> **编号映射（历史文档按此解释，不回写 `_archive/` 与 S1 冻结 RFC 正文；阶段 README 与 S1 RFC §7 登记表已按新顺序更新）**：旧 S3 defer → 现 S5；旧 S4 性能 / cluster → 现 S3；新增透明 S4；旧 S5 扩展第二期 → 现 S6；旧 S6 能力 → 现 S7；旧 S7 生态 → 现 S8。

## 全局约束（来自 §十 用户拍板）

- **D1**：既有 PBR 目前不冻结，S1 再冻结为 legacy。
- **D2**：`GltfPBRMaterial` 默认切换按建议执行。
- **D3**：性能对照口径推迟到 demo 对比阶段确定；S0 只建度量能力。
- **D4**：官方样本资产/截图基线可用（须对齐资产与相机 JS）；GLSL 以原理参考为主。
- **D5**：体积云本轮不生产化，S8 单独立项。
- **D6**：编辑器目前仅规划，不提前投入。
- **D7**：不引入云端 e2e，e2e 只在本地。

## 维护约定

- 每阶段的工作方案与实施记录放各自 `sN/` 或带阶段语义的目录；跨阶段决策回填到决策文档 §十。
- 全局 glTF 官方参考与本地资料库约定见决策文档 §十一（D8/D9）：web 获取与 `git clone` 本地库（`.refs/gltf/`，已忽略）均可用，本地库仅为可选加速。
- 涉及渲染改动按 `AGENTS.md` §三.3 同步 GPU 基线；提交前跑本地门禁。
- commit 格式：`AGENTS.md` §六的 Conventional Commits（`<type>(<scope>): <简短描述>`）；不主动合并分支。
