# S8 · 渲染竖向优化（不透明：BVH + 距离顺序提交）（P1，待启动）

> 本目录尚无工作方案。启动时按 `../WE3D-下一步开发方向分析与建议-20261118.md` §六 S8 行制定。
> **阶段调整（2026-12-10 三次重排）**：本阶段为新增；原 S7（能力补齐）/ S8（上层与生态）移出主路线并各自成为独立项目草案（见上级目录两份草案），原 S6（glTF 扩展第二期）后移为 S8（2026-12-16 四次重排后顺延为 S9）。
> **阶段调整（2026-12-16 五次重排，S7↔S8 对调）**：本阶段由 S7 对调为 S8，目录由 `s7-render-order/` 改名为 `s8-render-order/`；主题、优先级与交付内容不变。BOL 整合方向相应由 S8 改为 S7（目录 `s7-gltf-vs-bol/`）。

**目标**：不透明物体按 BVH 可见性裁剪 + 由近及远距离排序提交，配合 early-Z 降低 overdraw。
**核心交付**：补齐 `getVisibleInBVH()` / `generateBundleOfCameraAndBVH()` 空实现；BVH 遍历结果接入 `DrawCommandGenerator` 提交顺序；不透明 pass 距离排序（仅 `OPAQUE`，`MASK`/`BLEND` 不变）；perf harness 前后对照。
**退出条件**：不透明场景带宽 / GPU frame time 有可复现前后数据；排序不得改变像素、既有基线零漂移；`npm run ci` 全绿。
**架构约束**：独占 `DrawCommandGenerator` 提交顺序与 BVH 可见性入口，不与 S2/S3/S4/S5/S6/S7 同时改这几处；**CPU 拾取侧归独立项目草案「能力补齐」**，本阶段不重复承接。
**前置**：S0 perf harness；与独立项目「能力补齐」错峰（共用 BVH 可见性数据入口）。
