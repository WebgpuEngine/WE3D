# VSCode WGSL 静态预览插件设计（v2 · 复核后）

> 目标：为 WE3D 中带 `#` 自定义指令的 WGSL 提供「静态展开 + 来源着色 + 模式切换」，降低人工复核成本。
> 前置阅读：`design/shaders/shader-register-mechanism.md`、`design/shaders/wgsl-authoring-guide.md`。
> 状态：设计稿，尚未实现。v2 基于复核实测结果，取代 v1 的「抽公共预处理函数」思路。

---

## 1. 复核结论摘要

v1 方案可行，但代价被低估。复核后确定 **改为「导出器驱动」**：让引擎代码在 Node 侧自己跑出展开结果，插件只读产物。

| | v1（抽公共函数） | v2（导出器驱动，推荐） |
| --- | --- | --- |
| 引擎源码改动 | 改 `src/we/core/SHR/shaderRegister.ts`，新增公共模块 | **零** |
| 一致性保障 | 靠 conformance 测试防止两份实现漂移 | **不存在第二份实现**，产物就是引擎输出 |
| include 路径解析 | TS AST 解析 `include.ts` | 内容寻址，无需解析 |
| preset | 手抄 WGSL 示例，会与引擎漂移 | 调 `reflection()` 由引擎生成 |
| source map | 靠新模块返回 segments | 「源标记注入」，不改引擎 |
| 提交门禁 | `npm run ci`（含 e2e），发布包 `dist` 受影响 | `npm run ci:no-e2e` 即可 |
| 新增代价 | — | 需处理产物缓存 / 失效、SSR 进程 |

**核心洞察**：`ShaderRegister` 的 `addInclude()` / `formatShaderOfRenderMode()` / `getAliasShaderName()` / `reflection()` / `_tag` 全都是 public，且只做纯字符串处理。因此不必为了预览去重构引擎——直接喂数据、取结果即可。

---

## 2. 复核实测证据

以下均在本仓库实际跑通（`vite` `createServer({ server: { middlewareMode: true } })` + `ssrLoadModule`）：

1. `ssrLoadModule('/src/we/core/SHR/shaderRegister.ts')` 在纯 Node 下可加载 `?raw` 依赖，`new ShaderRegister()` 成功展开 **63 个别名**，无需浏览器或 GPU。仓库已装 `vite ^7.1.2`，`vite-node` 亦随 vitest 存在，零新增依赖。
2. `getAliasShaderName('material.pbr.forward')` 输出中**活跃 `#` 指令为 0 行**（`includes('#includeFile')` 为 true 仅因一行注释 `// #includeFile "graphic/ibl/struct_ibl.wgsl"`）。即引擎产物本身已是最终可编译形态，插件不需要再做任何预处理。
3. 向 `_include` 注入带 `// @we3d-origin:...` 前缀的内容后，重跑 `formatShaderOfRenderMode()`，标记出现在展开输出中 → **源标记注入**可用于还原 source map。
4. `sr.reflection(vsCode, refName, locations)` 传入构造的示例参数，成功生成 `var positions :array<vec3f,2>=...` 且无残留 `#reflection` → **preset 可由引擎真实生成**。

另外复核发现 v1 未覆盖的事实：

5. `WGSL_Include` / `WGSL_ShaderCode` 的 **key 与真实文件路径不一致**，例如 `entity/mesh/oneColorCube.vs.wgsl` 实际是 `entity/oneColorCube/oneColorCube.vs.wgsl`，`material/phong/phongfunction.wgsl` 实际是 `phongFunction.wgsl`。直接拼路径不可行；AST 解析也不如内容寻址稳健。
6. `material/PBR/PBRfunction.wgsl` 是 6 个文件在注册层拼接的复合值（`include.ts:112-124`），且 include 是**单遍不递归**。
7. 一个 wgsl 文件可对应多个别名：`entity/mesh/main.vs.wgsl` 同时被 `entity.mesh` / `entity.lines` / `entity.points` / `entity.wireframe` 引用。插件必须处理「文件 → 多别名」的映射，不能假设一一对应。

---

## 3. 定位与范围（沿用 v1，不变）

以**静态预览**为主，不做运行时 `createShaderModule` 抓取。运行时才确定的内容用**标准示例（preset）**展示，并明确标注为示例。

| 项 | 做 | 不做 |
| --- | --- | --- |
| `#includeFile` 展开 | 展示引擎真实产物 | 插件自行递归展开 |
| `#weStart/#weEnd/#renderMode` | 点击切换模式 | 只展示单一模式 |
| `#tag gbuffers[_output]` | 随模式变化 | — |
| `#reflection location/attributes` | 标准 preset | 一般 entity 的全量顶点属性组合 |
| `#reflection morphTarget` | 标准 preset（position / normal / tangent delta） | 真实资产属性读取 |
| 骨骼动画 | 标准 preset（joints/weights + joint_matrix） | 真实骨骼数量读取 |
| `#replace ...` | 占位标记 | 读取真实材质用户代码 |
| 源文件编辑 | 只读预览 | 回写展开结果 |

---

## 4. 推荐架构：导出器驱动

### 4.1 数据流

```
scripts/dump-wgsl-preview.mjs          ← Vite SSR 加载器，只读，零新依赖
  ├─ import include.ts / shaderRegister.ts（经 ssrLoadModule）
  ├─ new ShaderRegister()
  ├─ 遍历 WGSL_AliasShaderCode × renderMode
  └─ 输出 preview-data.json（可放扩展 globalStorageUri，不提交 git）
        │
        ▼
tools/vscode-we3d-wgsl/                ← 只读消费 JSON
  ├─ CodeLens：alias 切换 + renderMode 切换 + preset 切换
  ├─ TextDocumentContentProvider：we3d-wgsl: 虚拟文档
  ├─ TextEditorDecorationType：按来源 / 模式上底色
  └─ DefinitionProvider：展开行 → 源文件行
```

产物 JSON 建议结构：

```jsonc
{
  "fileIndex": { "src/we/core/shaders/xxx.wgsl": ["aliasA", "aliasB"] },
  "aliasIndex": { "material.pbr": { "sourceKey": "...", "modes": ["forward", "..."] } },
  "variants": {
    "material.pbr.forward": {
      "code": "...带 // @we3d-origin 标记的完整 WGSL...",
      "segments": [{ "outLine": 12, "len": 40, "origin": "system/system.wgsl", "srcLine": 1, "kind": "include" }]
    }
  },
  "presets": {
    "morph+pn": { "refName": [...], "locations": [...], "code": "..." }
  }
}
```

### 4.2 导出器四个要点

1. **加载**：优先用仓库已有 `vite` 的 `ssrLoadModule`（已实测通过），`vite-node` 为备选。不使用 AST 解析 `include.ts`。
2. **source map（源标记注入）**：重跑 `formatShaderOfRenderMode()` 前，把主 shader 与每个 include 的内容按行包上 `// @we3d-origin:<source>:<line>` 注释，再用 `sr.addInclude(key, markedContent)` 覆盖 `_include`；`_tag` 的 `gbuffers` / `gbuffers.output` 是按 renderMode 索引的 Record，需逐模式包装后 `sr._tag.set()`。展开后解析标记即得每段来源；标记是注释，不改变 WGSL 语义，虚拟文档里可折叠显示。**不改引擎一行代码**。
3. **文件索引（内容寻址）**：导出器用 Node `fs` 递归读取 `src/we/core/shaders/**/*.wgsl`（纯文本，无需 `?raw`）得到 `路径 → 内容`，再按内容 / 行指纹反查每个注册 key 的来源文件。天然覆盖 key≠路径、大小写差异、以及 `V_PBRFunctionWithBrdf` 这类多文件拼接（会得到多个来源段）。只有 `include.ts` / `shaderRegister.ts` 需要 SSR 加载。
4. **preset 由引擎生成**：对每个 preset 构造 `refName` / `locations`，调用 `sr.reflection()` 与 `sr.getAliasShaderName(..., userCode, userFunc)`，把结果存入 JSON。引擎改动时 preset 自动跟着变，无需手抄 WGSL。

### 4.3 缓存与失效（v2 新增代价）

- 产物不提交 git，写入扩展 `globalStorageUri`，避免与源码双份维护。
- 扩展激活时生成一次；监听 `src/we/core/shaders/**` 与 `src/we/core/SHR/include.ts` 的 `onDidSave` / `FileSystemWatcher` 触发重算，用 `onDidChangeEmitter.fire()` 刷新虚拟文档。
- Vite SSR server 常驻在一个 child process，避免每次切换 tab 重启；空闲超时再退出。
- 产物带 `include.ts` 与所有 wgsl 文件的内容哈希，哈希不变直接复用缓存。

### 4.4 唯一的轻量重复逻辑

dump 产物是「最终展开结果」，未命中 `#renderMode` 的行已被丢弃，因此**源文件视图里灰化未命中块**需要一份独立的逐行判定（约 20 行状态机）。明确限定：

- 只用于视觉灰化 / 删除线，**不参与任何展开计算**；
- 用产物反证：把源文件里判定为「保留」的原生行按顺序抽出，应与展开结果中的原生行序列一致，不一致则关闭灰化并报警告。

其余所有展开语义仍以引擎产物为唯一真值。

---

## 5. 交互设计

### 5.1 三种视图

1. **源文件内嵌装饰**：`#includeFile` 行下以 ghost text 显示展开前若干行（默认 5 行），点击跳转来源；hover 显示 `展开自 xxx.wgsl:L10-L20` / `模式 Msaa 命中` / `此段为 preset 示例`；未命中当前模式的行灰化 + 删除线。
2. **切换条（CodeLens / Webview tab）**，三组可点击选项：
   - **alias**：因「文件 → 多别名」，先选别名（如 `entity.mesh` / `entity.lines`），默认取文件最常用的那个。
   - **renderMode**：`forward | defer | Msaa | MsaaInfo | blend | transmission`，从 `WGSL_AliasShaderCode[alias].renderMode` 读取；无 renderMode 的别名显示 `default`。
   - **preset**：`location / attributes / morph+pn / morph+tangent / skin / usercode`，点击即切换动态注入的示例。
3. **虚拟文档**：`we3d-wgsl:<path>?alias=...&mode=...&preset=...`，只读，展示完整展开结果，每段首行标注来源，点击行可跳回源文件。

### 5.2 来源配色

| 底色 | 含义 |
| --- | --- |
| 蓝（半透明） | `#includeFile` 展开内容 |
| 紫 | `#tag` 注入（GBuffer 结构 / 输出赋值） |
| 绿 | `#renderMode` 命中并保留的代码块 |
| 灰 + 删除线 | `#renderMode` 未命中的代码块（仅源文件视图） |
| 橙 | `#reflection` preset 示例 |
| 黄 | `#replace` 占位 |
| 无底色 | 源文件原生代码 |

用 `TextEditorDecorationType` 的 `isWholeLine` + 低透明度背景，不改 TextMate scope，避免与 WGSL 语法高亮冲突。

### 5.3 诊断

- 注册 key 找不到来源文件 / 内容哈希不匹配 → 错误。
- `#weStart` / `#weEnd` 不配对、未知 `#tag` → 警告。
- include 内容内部仍有活跃 `#includeFile` → 提示「引擎单遍展开，该行会原样保留」（当前实测无活跃残留，作为回归护栏）。
- 当前别名未注册所选模式 → 列出实际可用模式。

---

## 6. 运行时注入 preset（按需求收敛）

不做一般 entity 的全量属性组合；只给 morph target 与骨骼动画两类标准示例，全部由引擎生成，首行加 `// [preset]` 标记。

| preset | 生成方式 | 示例参数 |
| --- | --- | --- |
| `location` | `reflection()` → `reflectionLocations()` | `locations = ['@location(0) position : vec3f ,', ...]` 标准组合 |
| `attributes` | `reflection()` → `reflectionAttributes()` | `refName = position/normal/color/uv`（存在分支），`tangent/uv1` 走默认值分支 |
| `morph+pn` | `reflection()` → `reflectionMorphTarget()` | `refName = [position, normal, position_1, position_2, normal_1, normal_2]`，`morpht_target_count = 2` |
| `morph+tangent` | 同上 | 上项追加 `tangent_1/tangent_2`（KHR_materials_anisotropy 场景） |
| `skin` | 直接展示 `skins.vs.wgsl` 内已有分支 | 补 `joints/weights` 属性声明示例，`animation_kind ∈ {4,5,6}` |
| `usercode` | `getAliasShaderName(alias, '', '')` | 占位注释 |

生成结果示例（`morph+pn`，实测可得）：

```wgsl
var positions :array<vec3f,2>=array(attributes.position_1,attributes.position_2);
var normals :array<vec3f,2>=array(attributes.normal_1,attributes.normal_2);
if(u_entity_base.animation_kind == 2||u_entity_base.animation_kind == 3||u_entity_base.animation_kind == 6||u_entity_base.animation_kind == 7) {
  let count = i32(u_entity_base.morpht_target_count);
  var position_morph_target :vec3f = attributes.position;
  for(var i=0 ;i < count;i++) {
    position_morph_target += positions[i] * morph_matrix[attributes.instanceIndex * u_entity_base.morpht_target_count+ u32(i)];
  }
  worldPosition = vec4f(world_matrix[attributes.instanceIndex] * vec4f(position_morph_target, 1.0));
  vsOutput.worldPosition = worldPosition.xyz / worldPosition.w;
  vsOutput.position = VP *  vec4f(worldPosition.xyz, 1.0);
  // normal delta 分支由引擎按 refName 自动追加
}
```

`skins.vs.wgsl` 的动画分支是写在文件内的（不是 `#reflection` 注入），`skin` preset 只负责高亮该分支并补上它依赖的 `joints` / `weights` 属性声明与 `entity/skins/bindgroup_add_skins.wgsl` 的 `joint_matrix` 来源说明。

> 注意：`structEntity.wgsl:7` 注释把 `animation_kind` 记为 `2:morph, 3:skin`，但 shader 实现用 `2/3/6/7` 表示 morph、`4/5/6` 表示 skin。preset 一律以引擎生成结果为准；该注释与实现的出入不在本方案内修正。

---

## 7. 方案比选（含兜底）

| 方案 | 引擎改动 | 一致性 | 复杂度 | 门禁 |
| --- | --- | --- | --- | --- |
| A v1 抽公共函数 + AST manifest | 改 `src/we` | 靠 conformance 兜底 | 高 | 完整 `ci`（含 e2e） |
| **B 导出器驱动（推荐）** | **零** | **天然一致** | 中（缓存/失效） | `ci:no-e2e` |
| C LSP + 通用预处理 server | 零 | 同 B | 高（协议 / 进程 / 多编辑器） | `ci:no-e2e` |
| D 仅 CLI 生成静态展开文件，不用插件 | 零 | 一致 | 低 | 无 |
| E 运行时 dev hook 抓真实 WGSL | 改引擎 | 最真实 | 中 | 完整 `ci` |

- **D 作为 B 的 P0 阶段**：先把导出器跑通、用普通文件核对 JSON 正确，再套插件 UI，风险最低、可逐步验收。D 单独使用满足不了「点击切换 / 不同底色」，故只作阶段而非终点。
- **C** 对单编辑器场景不值得；若未来要支持其他编辑器再升级。
- **E** 按需求不实施，保留为 P2 可选项。

---

## 8. 目录、门禁、分期

| 位置 | 内容 |
| --- | --- |
| `scripts/dump-wgsl-preview.mjs` | Vite SSR 导出器，输出预览 JSON |
| `tools/vscode-we3d-wgsl/` | 扩展源码（providers / decorations / CodeLens / 缓存） |
| `design/shaders/vscode-wgsl-preview.md` | 本文档 |

**零 `src/we/` 改动**，按 `AGENTS.md` §三.1 只需跑 `npm run ci:no-e2e`；发布包 `dist` 与公共 API barrel 均不受影响，e2e 基线无需更新。不主动合并分支。

**P0（先验证数据，不上 UI）**：导出器 + JSON 产物 + `npm run wgsl:preview` 脚本；验收：全部 63 个别名的展开结果中活跃 `#` 指令为 0，且 `variants[alias.mode]` 与 `getAliasShaderName()` 逐字节一致（去掉 origin 标记行）。

**P1（UI）**：虚拟文档 + 三组切换条 + 来源底色 + 跳转；验收：`entity.mesh` / `material.pbr.<mode>` / `material.gltfPbr.<mode>` 逐模式切换正常。

**P2（可选）**：源文件内 ghost text / hover / 诊断 / 未命中块灰化；morph / skin preset 全量。

---

## 9. 风险与对策

| 风险 | 对策 |
| --- | --- |
| 导出产物过期 | save / watcher 触发重算 + 内容哈希缓存 + 虚拟文档主动刷新 |
| SSR 加载器未来失效 | 实测已通过；备选 `vite-node`（随 vitest 安装）；再退路：把导出器写成一个 vitest 用例在测试环境跑 |
| origin 标记污染展开代码 | 标记均为注释，虚拟文档中折叠为行首小标记；不做语义用途 |
| 灰化判定与引擎漂移 | 限定仅装饰、不参与展开；用产物做序列一致性反证，失败即关闭灰化 |
| 文件 ↔ 别名多对一 | 导出器输出双向索引，切换条先选 alias 再选 mode |
| preset 被误认为真实值 | `// [preset]` 标记 + 橙色底色；所有 preset 由引擎生成而非手写 |
| 单遍 include 被误做递归 | 插件完全不展开，只消费引擎产物；诊断仅作回归护栏 |
