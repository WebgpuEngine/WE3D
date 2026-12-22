# S9 · glTF 扩展第二期补齐（P2，S9-1 方案已定稿）

> **当前状态（2026-12-22）**：`S9-方案分析.md` 完成现状分析；`S9-P-复核记录.md` 只读复核**准入通过**；`S9-工作方案.md` 已定稿（D1=A/D2=A/D3=A/D4=A）；`S9-1-低风险补齐方案.md` 已定稿（S9-1 D1=A/D2=A/D3=B/D4=C）并**全步收口 PASS**——S9-1-a 节点三兄弟、S9-1-b basisu 完整 mip 链、S9-1-c meshopt Worker（默认关闭，数据缺陷回退）、S9-1-d 六项遗留（diffuse_transmission/dispersion 两项 forward lobe 编码；retroreflection 标 Unsupported；spec-gloss/scatter 仅标注）。各步完整 `npm run ci` 全绿、GPU 基线零改动。D4=C 的 WGSL 冻结边界例外已同步 `S9-工作方案.md`；下一步 S9-0 矩阵基础设施 → S9-2 批 C。上位依据 `../WE3D-下一步开发方向分析与建议-20261118.md` §六 S9 行。
> **阶段调整（2026-11-30）**：应 D9「扩展取舍逐项做完 + 分两期」，插入 glTF 扩展第二期。
> **阶段调整（2026-12-07 二次重排）**：渲染路径顺序改为「S2 forward → S3 clustered forward → S4 透明 → S5 defer 兼容」；原扩展第二期后移为 S6，目录由 `s5/` 迁移而来。
> **阶段调整（2026-12-10 三次重排）**：原 S6 后移为 S8，本目录由 `s6-extensions-phase2/` 迁移而来；原 S7（能力补齐）/ S8（上层与生态）移出主路线并各自成为独立项目草案（见上级目录两份草案）。
> **阶段调整（2026-12-16 四次重排）**：新增 S8「glTF VS buffer BOL 整合」，本阶段由 S8 顺延为 S9，目录由 `s8-extensions-phase2/` 迁移为 `s9-extensions-phase2/`。

**目标**：把 D2 取舍表第二期从「逐项判定」推进到「可验证支持矩阵」。
**核心交付**：O2 本地快照非材质 13 项逐项（动画 / 节点 / 纹理 / 压缩 / 交互等，见 `../s1/rfc-04-extensions-and-alpha.md` §2.3）；批 C 结构性扩展（`KHR_materials_variants` / `EXT_mesh_gpu_instancing` / `KHR_animation_pointer`）；`scatter` 待本地 README 更新；每项补 feature / 消费点 / 参考模型 / 验收口径。
**退出条件**：13 项逐项无空项；每「支持」项有 e2e 与 GPU 基线、`e2e-index` 已刷新；`scatter` / Unsupported 项有明确标注；与 S2/S3/S4/S5 的批次边界无重叠。
**降级规则**：D1 required 未支持 → 拒载；used 未知 / Unsupported → warn 并忽略。
**前置**：S1 取舍表 + S2/S3/S4/S5 主批完成或错峰（同一时刻最多一条渲染改动主线）。
