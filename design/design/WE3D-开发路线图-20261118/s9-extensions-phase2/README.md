# S9 · glTF 扩展第二期补齐（P2，已收口 PASS 2026-12-23）

> **当前状态**：**S9-3 全量收口 PASS，S9 阶段关闭**（`S9-3-全量收口记录.md`）。用户拍板 D1=A/D2=A/D3=A/D4=A；实施 S9-0 支持矩阵（31 条四要素 + 双字段）、S9-1 低风险补齐全步、S9-2 批 C 三项（instancing / variants / animation_pointer）。D4=A 补验收经拍板 D4D=A、REVIEW2=variants+pointer 通过、INST2=instancing 独立另立修复后闭环：按需单取三项 O5 官方模型、建 3 个 examples 示例，`ext_variants` 与 `ext_animation_pointer` 建 e2e 用例 + GPU 局部基线，`e2e-index` 刷新至 126 用例，instancing 仅保留数据契约单测并标注「无视觉复核」（既有 inside instance 渲染缺陷独立另立修复）。§6 六条全成立；最终完整 `npm run ci` 全绿（node 53 文件 / 460 例、browser 24 文件 / 148 例、e2e **127 passed**、既有基线零改动）。上位依据 `../WE3D-下一步开发方向分析与建议-20261118.md` §六 S9 行。
> **阶段调整（2026-11-30）**：应 D9「扩展取舍逐项做完 + 分两期」，插入 glTF 扩展第二期。
> **阶段调整（2026-12-07 二次重排）**：渲染路径顺序改为「S2 forward → S3 clustered forward → S4 透明 → S5 defer 兼容」；原扩展第二期后移为 S6，目录由 `s5/` 迁移而来。
> **阶段调整（2026-12-10 三次重排）**：原 S6 后移为 S8，本目录由 `s6-extensions-phase2/` 迁移而来；原 S7（能力补齐）/ S8（上层与生态）移出主路线并各自成为独立项目草案（见上级目录两份草案）。
> **阶段调整（2026-12-16 四次重排）**：新增 S8「glTF VS buffer BOL 整合」，本阶段由 S8 顺延为 S9，目录由 `s8-extensions-phase2/` 迁移为 `s9-extensions-phase2/`。

**目标**：把 D2 取舍表第二期从「逐项判定」推进到「可验证支持矩阵」。
**核心交付**：O2 本地快照非材质 13 项逐项（动画 / 节点 / 纹理 / 压缩 / 交互等，见 `../s1/rfc-04-extensions-and-alpha.md` §2.3）；批 C 结构性扩展（`KHR_materials_variants` / `EXT_mesh_gpu_instancing` / `KHR_animation_pointer`）；`scatter` 待本地 README 更新；每项补 feature / 消费点 / 参考模型 / 验收口径。
**退出条件**：13 项逐项无空项；每「支持」项有 e2e 与 GPU 基线、`e2e-index` 已刷新；`scatter` / Unsupported 项有明确标注；与 S2/S3/S4/S5 的批次边界无重叠。
**降级规则**：D1 required 未支持 → 拒载；used 未知 / Unsupported → warn 并忽略。
**前置**：S1 取舍表 + S2/S3/S4/S5 主批完成或错峰（同一时刻最多一条渲染改动主线）。
