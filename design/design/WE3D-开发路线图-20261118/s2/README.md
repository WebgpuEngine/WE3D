# S2 · 材质主线 A / forward 完整性（P1，方案定稿，待实施）

> 工作方案见 `S2-工作方案.md`（2026-12-02 定稿 + 复核修订 + Q1–Q6 待决全部拍板，**可直接实施**）；复核记录与拍板记录见 `S2-方案复核报告.md`（4 项阻断级问题已修正，冻结决策不变）。依据 S1 已冻结 RFC（主 RFC + RFC-01～05 + F2 评审记录）与 `../WE3D-下一步开发方向分析与建议-20261118.md` §六 S2 行制定。
> **阶段口径（2026-12-07 二次重排）**：S2 是后续所有渲染路径的语义基准，先在 forward 路径完成 gltfPbr 全 lobe、官方 Compare 人工复核与 GPU 基线入库；S3 再继承为 Clustered Forward。

**目标**：让标准 glTF 内容正确渲染，并冻结 forward 路径上的全 lobe 语义。
**核心交付**：`extensionsRequired` 校验 + 扩展唯一消费点、批 A 扩展、`GltfPBRMaterial` + 共享 BRDF include + 变体 key（`#ifFeature` 编译期特化归 S3-a，旧 S4-a）、批 B 扩展、Khronos 样本 e2e 与 golden 数据快照。**defer 兼容补齐后移到 S5（见 `plans/P-03-sheen.md` §12.2）**。
**架构增补（2026-12-07）**：已整合为两份唯一入口 —— `../gbuffer/README.md`（GBuffer / defer / lobe 透传 / 契约回填 / 缺陷登记）、`../transparent/README.md`（三路径 / copy 链路 / 透射链路 / 缺陷登记）；旧分散文档已删除，均经 `S2-工作方案.md` §二 S2-F 挂接，不改变 S1 冻结决策与 S2 退出条件。
**退出条件**：新增用例有 GPU 基线、`e2e-index` 已刷新、**既有 90 张基线零改动**（2026-11-30 实测）、新公共 API 全入 barrel、`npm run ci` 全绿。

> ⚠️ **必须遵守**：
> - 通用纪律与过程记录：`备忘录-glTF规则化与调试纪律.md`（门禁口径、glTF 规则化、错误复盘、8 项扩展从头实现约定）
> - **WGSL 编码硬性流程**：`WGSL编码硬性流程.md`（先原理 → GLSL/WGSL 对照 → 用户确认 → 编码）
> - 8 项扩展依赖排序：`S2-工作方案.md` §S2-D；实现模板：`plans/P-01~P-08.md`
>
> **任何 glTF 改动、以及 gltfPbr 材质路径的 shader 改动前，必须阅读并遵守以上文件**（WGSL 硬性流程仅约束 gltfPbr，legacy PBR / Phong 不在范围）。

**用户拍板约束**：D4 —— 样本资产与截图基线可用，但须对齐官方资产/相机等 JS 内容；GLSL 扩展以原理参考为主，不直译、不 vendor。
**前置**：S1 RFC 已冻结（2026-11-30，待决 0 项）。

---

## 官方参考与下载库约定（同步自主设计文档 §十一 / D8–D9）

S2 是 glTF 材质/扩展的实现阶段，**所有 glTF 相关条目必须以官方一手来源为依据**，约定同步如下（完整规则见主设计文档 §十一、`s1/S1-工作方案.md` §一、`s1/local-reference-library.md`）：

- **强制依据 O1–O5**：glTF 2.0.1 规范（O1/O1s）、KHR 扩展 README（O2）、官方 Sample Renderer（O3）、Sample Viewer（O4）、Sample Assets（O5）。每个 glTF 条目须有精确官方出处；项目内文档与官方冲突时以官方为准并记录偏离。
- **批 B 扩展取舍按 S1 两期表**：`KHR_materials_*` 材质类 14 项 + Archived 1 + scatter 标注已在 S1 第一期逐项定「支持/Unsupported/推迟 + 顺序」（D9）；S2 按该结论实施，其余 13 项非材质扩展在 S9（2026-12-07 二次重排后移为 S6，2026-12-10 三次重排后移为 S8，2026-12-16 四次重排后顺延为 S9；旧编号 S4/S5/S6/S8 按 `../README.md` 映射解释）补齐。
- **unlit / texture_transform 等批 A 扩展**：以 O2 各扩展 README 的字段/默认值/依赖为准；unlit 保留 `baseColor*` + vertexColor、alpha coverage、doubleSided，不简单映射为旧 ColorMaterial。
- **验证资料**：Khronos 样本资产/截图（O5）须对齐官方资产与相机等 JS 内容（D4）；官方截图是视觉参考、非严格可复现基线，若作为验收基线须定义相机/环境/曝光来源。
- **获取渠道不限（D8）**：正常 web 获取不受限制；`git clone` 本地库 `../gltf/`（项目根外）只是可选加速、非强制前置，下载产物不提交（不再需要 `.gitignore`）。
- **O5 资产按需下载（2026-12-02）**：`glTF-Sample-Assets` 全量 clone 过慢，**禁止预先整库 clone / 批量入库**；仅在 E1/E3 需要具体模型时按 `s1/local-reference-library.md` §二 的单模型 `curl` 流程下载（< 2 MB），并逐项登记到 `s2/asset-manifest.md`。
- **不 vendor**：官方 GLSL / 资产不得拷入 `src/we`（D4）；只以原理参考，不改既有 PBR 行为（D1）。

---

## 备忘

- 按照 `WGSL编码硬性流程.md` 创建 `P-xxx.md` 的执行方案，并进行对应的 glb 的裸数据解析和分析。进行 gbl 裸数据与 p-xx 的公式需要相互论证，形成闭环。
