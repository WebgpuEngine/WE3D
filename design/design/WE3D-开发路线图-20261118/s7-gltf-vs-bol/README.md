# S7 · glTF VS buffer BOL 整合（P2，已定稿）

> **工作方案**：`S7-工作方案.md`（2026-12-16 定稿，D1–D9 已拍板）；前置复核 `S7-P-BOL复核方案.md` / `S7-P-BOL复核记录.md`；决策门 `S7-0-spike方案.md`（2026-12-17 制定）与执行记录 `S7-0-spike记录.md`（同日执行完成，**PASS**，进入 S7-1）；S7-1 详细方案 `S7-1-BPC注入方案.md`（2026-12-17 制定）与执行记录 `S7-1-BPC注入记录.md`（同日执行完成，**PASS**，进入 S7-2）；S7-2 详细方案 `S7-2-staticPointer方案.md`（2026-12-17 制定）与执行记录 `S7-2-staticPointer记录.md`（同日执行完成，**PASS**，S7-3 最小守卫已原子落地）；S7-3 收口方案 `S7-3-bundle守卫收口方案.md` 与收口记录 `S7-3-bundle守卫收口记录.md`（同日执行完成，**PASS**，生产代码零改动）；S7-4 方案 `S7-4-生命周期与引用计数方案.md` 与执行记录 `S7-4-生命周期与引用计数记录.md`（同日执行完成，**PASS**，owner Set 共享 + 多实例安全 + detachData 闭环）；S7-5 方案 `S7-5-全量收口方案.md` 与收口记录 `S7-5-全量收口记录.md`（同日执行完成，**PASS**，9 类资产全量接入、D5 与 §5 六条退出条件全过，**S7 阶段收口完成**）；性能 A/B 分析 `S7-性能收益分析.md`（真实 GPU 5 轮交替采样，加载期写调用 -60%、buffer 数 -80%、首帧不劣化、显存总量持平）；BOL 设计总览 `design/BOL/BOL-设计说明.md`（架构/机制/生命周期图）与 `design/BOL/BOL-代码分析与测试.md`（源码分析、测试经验、56 例覆盖清单）；技术底稿见 `../../gltf/gltfTransform/p3-2-gltf-bol-plan.md` §4；决策依据见 `../WE3D-下一步开发方向分析与建议-20261118.md` §六 S7 行。
> **阶段调整（2026-12-16 四次重排）**：新增「glTF VS buffer BOL 整合」（当时编号 S8）；原 S8（glTF 扩展第二期）顺延为 S9，目录由 `s8-extensions-phase2/` 迁移为 `s9-extensions-phase2/`。原 S7（能力补齐）/ 原 S8（上层与生态）仍为独立项目草案。
> **阶段调整（2026-12-16 五次重排，S7↔S8 对调）**：本阶段由 S8 对调为 S7，目录由 `s8-gltf-vs-bol/` 改名为 `s7-gltf-vs-bol/`；主题、优先级与交付内容不变。渲染竖向优化方向相应由 S7 改为 S8（目录 `s8-render-order/`）。

**目标**：把 glTF 顶点/索引 accessor 的独立 `GPUBuffer` 合并进 BOL `static` 块，减少 buffer 数与显存占用，并验证首帧收益。

**核心交付**：先 spike（单静态 glTF 灌入 `static` BOL，断言逐字节等价并度量 buffer 数 / 显存 / 首帧）；收益成立后全量改造 `GltfDataAtTransform` / `gltfTransformLoaders` 接入 BPC/Pointers、`createGPUBuffer` → `static` pointer、`getGPUBuffer` 返回 `I_pointerStruct`、`DrawCommandGenerator` 增顶点 pointer 分支、销毁改 `releasePointer`；`gpuBufferStats` 口径由 `incGltf` 调整为 `incBol(static)` + owner 标记。

**退出条件**：既有 glTF / gltfPbr 渲染逐像素等价、相关 e2e 零漂移；buffer 数 / 显存 / 首帧有可复现前后报告；`npm run ci` 全绿。

**边界**：不改 VS WGSL / lobe 语义；不改 gltfPbr 材质 uniform 的既有 BOL 机制；独占 glTF accessor → GPUBuffer 创建/销毁与 `DrawCommandGenerator` 顶点 pointer 分支。
