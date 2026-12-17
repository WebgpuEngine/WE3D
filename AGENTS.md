# AGENTS.md · WE3D 项目约定

> 本文件是 AI / 协作者进入仓库的第一份指引。目录结构约定、开发流程与发布约定均以此为准。

## 一、目录约定

| 目录 / 文件 | 用途 | 说明 |
| --- | --- | --- |
| `docs/` | typedoc 生成的项目 API 文档（产物） | 由根 `typedoc.json` 生成；云端 `release.yml` 打 tag 时重建回写、本地 `npm run docs:build` 提交，**不要手改** |
| `design/` | **设计 / 约定类文档目录** | AI 产出的方案、分析、约定统一存这里 |
| `examples/` | 示例目录（vite dev 对象） | 本地 `npm run dev` 的功能示例；**不再是 Playwright 测试对象来源**（见 `e2e-cases/`） |
| `e2e-cases/` | Playwright e2e 用例目录 | 取代 `examples/` 成为 Playwright 测试对象来源；用例从 `@we3d` 导入，按子目录组织（如 `baseEntity/`、`geometry/`） |
| `src/we/` | 源代码目录 | 引擎主体（`core/`、`model/`、`export/`、`reExport/`）；`index.ts` 是**唯一公共 API 入口**（curated barrel） |
| `src/libs/` | 库文件目录 | 当前为空 |
| `dist/` | lib 打包产物（`we3d.js` + `.d.ts`） | 由 `npm run build:lib` 生成，`.gitignore` 排除，发布时 CI 构建 |
| `public/` | 资产目录 | 运行时静态资源（gltf / 贴图等） |
| `images/` | `README.md` 使用的图像文件目录 | 仅文档配图 |

## 二、AI 工作约定

1. **设计入口**：本文件 `AGENTS.md` 是 AI / 协作者进入仓库的第一份指引（目录约定、开发流程、发布约定均以此为准）。根目录 `README.md` 是**整个项目的说明文档**（非设计入口）。
2. **设计产出**：所有设计、方案、约定类文件保存到 `design/` 目录。
3. **工程化门禁范围**：`ESLint` / `tsc` 门禁仅覆盖 `src/we`（不含 `examples/`、`docs/`），避免大范围误伤。
4. **公共 API 入口**：`src/we/index.ts` 是唯一公开边界（curated barrel），新增公共 API 时在此显式追加，并用 `npm run check:exports` 兜底防漂移。
5. **别名约定**：`@we3d` → `src/we/index.ts`（`vite.config.ts` 的 `resolve.alias` + `tsconfig*.json` 的 `baseUrl`/`paths`）。examples/e2e 一律从 `@we3d` 导入，不写深层相对路径。
6. **Shader 开发必读资料**：涉及 `src/we/core/shaders/`（WGSL 编写/修改）或 `src/we/core/SHR/`（shader 注册）时，必须先阅读以下两份文档（二者互补，缺一不可）：
   - `design/shaders/shader-register-mechanism.md`：`#` 自定义指令的预处理机制（`#includeFile`/`#replace`/`#reflection`/`#weStart`/`#renderMode`/`#tag`）。
   - `design/shaders/wgsl-authoring-guide.md`：WGSL 编写契约（bindgroup 编号、结构体命名、VS/FS 模板、渲染模式、注册 checklist、后处理/全屏 pass 约定）。
7. **TypeScript 命名规则**：新增 / 修改 `src/we/**/*.ts` 中的 class / interface / type / enum / const / function 时，必须按 `design/naming/ts-naming-convention.md` 执行「前缀即类型，后缀即角色」约定（`I_` / `IV_` / `T_` / `E_` / `V_` / `WGSL_` 等）。历史随意命名保留不盲目重命名，但不得作为新代码模板；改动时按该文档逐步收敛。

## 三、开发流程约定

1. **提交前本地门禁（必须，未通过不得提交 / 推送）**：任何提交前必须先跑本地门禁，全绿后再提交。
   - **修改了源代码（`src/we/` 下任何文件）→ 必须跑完整 CI：`npm run ci`（= `ci:no-e2e` + `test:e2e`），e2e 全绿后方可提交**；涉及渲染结果变更时按 §三.3 更新基线。
   - **gltfPbr 专属收口（必须）**：任何 `src/we/` 下 gltfPbr 相关改动（shader / 材质 / 纹理链 / IBL / 数据契约，无论是否改变像素）必须以 `npm run test:e2e`（或 `npm run ci`）全绿才算完成；**只跑 `npm run ci:no-e2e` 不算收口**。e2e 的真实 GPU 路径会暴露 `ci:no-e2e` + `test:browser` 发现不了的 WebGPU 管线 validation error（P-03 实测教训）。此规则与 §三.5 的「e2e 用例创建门槛」不冲突：先跑既有 e2e 验证零漂移，复核通过后再建新用例 / 基线。流程真源见 `design/design/WE3D-开发路线图-20261118/s2/WGSL编码硬性流程.md` §4。
   - 仅改动非源代码（`examples/`、`design/`、`docs/`、`*.md`、`package*.json` 等不影响引擎渲染的文件）→ 跑 `npm run ci:no-e2e`（= 云端 `ci.yml`：lint + format:check + check:quality + typecheck + test:run + test:browser + check:exports + build:lib，不含 e2e）即可。
   - 分步等价：`npm run lint` → `npm run format:check` → `npm run check:quality` → `npm run typecheck` → `npm run test:run` → `npm run test:browser` → `npm run check:exports` → `npm run build:lib`（→ `npm run test:e2e`）。
2. **错误修复顺序**：先让构建变绿 → 建回归基线 → 加单测 → 再修错误（不盲改）。
3. **Playwright e2e 回归**：测试对象已迁移到 `e2e-cases/`（按子目录组织，用例从 `@we3d` 导入），不再来自 `examples/`。
   - 跑全部（GPU 硬件版）：`npm run test:e2e`（= `playwright test`，默认 GPU 配置），GPU 渲染结果与 GPU 基线逐帧比对做差值检测，不生成基线。
   - 软件版回归：`npm run test:e2e:software`（`playwright.software.config.ts`），软件渲染结果与 GPU 基线比对差值。
   - 生成 / 更新基线：`npm run test:baseline`（= GPU 硬件版 `--update-snapshots`），**基线由 GPU 硬件版产出**，基线 **提交 git**。**基线不需要每次更新**：仅当新增 e2e 用例时，只为新用例生成基线（局部更新）；**全量更新基线需手动执行**，不随常规提交自动进行。
   - **渲染结果变更（背景色 / 几何 / 材质 / 相机 / 着色等）必须用 GPU 硬件版同步更新受影响用例的基线，并与代码同一次提交**，否则 `test:e2e` 截图比对会失败；同样只更新受影响用例，不做全量。
   - **批量适配 e2e 用例（新增 / 删除 / 改名）后必须跑 `npm run e2e-index` 刷新 `e2e-cases/index.html` 索引入口**，否则索引页与目录实际用例不一致（详见 `design/e2e-cases-convention.md` §三·适配收尾）。
   - 双配置：默认 `playwright.config.ts` = GPU 硬件版（真实 GPU、**headless:true**、8 workers，参考 testCI 无头真实 GPU）；`playwright.software.config.ts` = 软件 SwiftShader 版（headless:true、2 workers），二者共用快照目录 `tests/e2e/baseline/`。软件版需 `--enable-unsafe-webgpu` + SwiftShader；GPU 版需 `--enable-unsafe-webgpu` + 真实 GPU（headless 即可，无需显示环境）。
4. **云端工作流（GitHub Actions，云端专有；本地无同名文件，用 npm 脚本镜像）**：
   - `.github/workflows/ci.yml`：push/PR 到 `project`/`main` 时跑 `ci:no-e2e`（不含 e2e）。本地提交前用 `ci:no-e2e`（或 `ci`）自测即等价。
   - `.github/workflows/release.yml`：打 `v*` tag 时跑 `build:lib` + `docs:build:force` 并回写 `docs/`（文档安全网）。
   - 注：workflow 里的 `run: npm ci` 是干净装依赖（clean install），**不是** `npm run ci`，不跑 e2e。
5. **gltfPbr 开发 → e2e 用例创建硬门槛（必须，未通过不得创建）**：`e2e-cases/` 下任何 gltfPbr 相关用例（扩展 / 材质 / 纹理链 / IBL / 对照测试，含 `tests/e2e/gltfPbr.spec.ts` 这类非 examples 来源的 gltfPbr e2e 测试）**只有在 `examples/gltfPbr/` 下对应示例被用户逐项人工复核通过后才可以创建**；未通过不得新建用例、不得生成或提交对应 GPU 基线。对应关系按示例路径一一映射：`examples/gltfPbr/<分组>/<name>.html` ↔ `e2e-cases/gltfPbr/<name>.html`。已存在但未复核通过的 gltfPbr e2e 用例及其基线必须删除，避免 CI 因缺失 / 失配基线报错；增删后必须执行 `npm run e2e-index`。人工复核结论必须由用户明确给出，**不得以程序化截图、软件 SwiftShader 渲染或与官方截图定性一致替代**。
6. **单元测试编写纪律（预测优先，缺陷不迁就）**：写断言前必须按「源码 + API 语义 / 注释」先推导**正确预期**，断言写正确预期而非「代码实际输出」。断言失败时**先分析原因**：① 我的预测错（如数据在别的块、getter 返回结构不符）→ 修正断言到正确预期并注释说明；② 代码缺陷（违反 API 语义）→ **保持正确预期的断言**，改用 vitest `it.fails` 标记并记录缺陷，**严禁把缺陷的实际输出写成期望值**（那等于用测试为 bug 背书）。`it.fails` 的测试体失败即套件通过；缺陷修复后断言全过会 unexpected-pass，须及时移除标记。纯 CPU 逻辑用 node 单测（`*.test.ts`）+ mock GPU；真实绑定/像素正确性用 browser 测试（`*.browser.test.ts`，真 GPU）。详见 `design/BOL/BOL-代码分析与测试.md` §1.3-B / §2.2（BOL 设计总览见 `design/BOL/BOL-设计说明.md`）。

## 四、发布约定（npm 包 `we3d`）

- 包名：`we3d`（`https://www.npmjs.com/package/we3d`）。
- 形态：lib 形式（ESM + `.d.ts`），**不做 web app 打包**。
- 着色器通过 Vite `?raw` 引入，由 Vite `build.lib` 模式在打包时内联，源码零改动。
- 依赖全部 external 化，只打包 `src/we` 源码。
- `prepublishOnly` 自动跑 lint + check:quality + test:run + build:lib + check:exports（发布兜底）。

### 发布流程（本地命令，手动模式）

> ⚠️ **当前为手动发布**：npm 将于 2027-01 起强制 2FA，自动化 token 无法直发 public registry；**2026-10-28 起 npm 2FA 流程仍在变化，待其流程文档齐备后再整合自动化**，现阶段一律手工发布。

完整步骤（详见 `design/engineering/ci-publish/phase7-ci-publish.md` §5.3）：

1. bump `version`（`package.json` + `package-lock.json` via `npm install --package-lock-only`）。
2. `npm run docs:build`（版本变更才生成 `docs/`）→ `git add docs && git commit`（文档已移出 PR CI，由本地提交维护）。
3. `npm run ci`（含 e2e）确认全绿。
4. `git tag vX.Y.Z && git push --tags` → 触发云端 `release.yml` 重建并回写 `docs/`（安全网）。
5. `npm login` + `npm run publish:if-new`（版本未变则跳过，变更则 `npm publish`；发布时自动跑 `prepublishOnly`）。

### 云端流程 ↔ 本地命令对应关系

| 云端 workflow | 触发 | 云端动作 | 本地等价命令 |
| --- | --- | --- | --- |
| `.github/workflows/ci.yml` | push/PR | `ci:no-e2e`（lint+format:check+check:quality+typecheck+test:run+test:browser+check:exports+build:lib，无 e2e） | `npm run ci:no-e2e`（自测）/ `npm run ci`（含 e2e） |
| `.github/workflows/release.yml` | `v*` tag | `build:lib` + `docs:build:force` + 回写 `docs/` | 步骤 2（`docs:build` 本地提交）+ 步骤 4（tag 触发云端重建） |

## 五、脚本速查

| 脚本 | 作用 |
| --- | --- |
| `npm run dev` | 启动 vite 开发服务器（跑 examples） |
| `npm run build` | tsc 类型检查（src）+ Vite examples 打包 |
| `npm run build:lib` | Vite lib 打包到 `dist/`（`we3d.js` + `.d.ts`，读 `vite.lib.config.ts`） |
| `npm run preview` | vite preview（预览 examples 构建产物） |
| `npm run check:exports` | 校验 `src/we/index.ts` barrel + 导出 ratchet 门禁（新增未入 barrel 的导出硬失败，与 `scripts/export-baseline.json` 比较） |
| `npm run exports:baseline` | 显式登记当前存量游离导出基线（治理收紧后随本次改动一同提交） |
| `npm run check:quality` | 代码层质量 ratchet 门禁（`any` / `@ts-ignore` / 巨型文件 / 空占位 / 备份命名 / 注释代码行），与 `scripts/code-quality-baseline.json` 比较，只许下降 |
| `npm run quality:baseline` | 治理见效后显式收紧质量基线（须与治理同一次提交，基线不自动放宽） |
| `npm run lint` / `lint:fix` | ESLint 检查 / 自动修复（仅 src/we） |
| `npm run format` / `format:check` | Prettier 格式化 / 检查 |
| `npm run typecheck` | tsc --noEmit 纯类型检查（不含 examples 打包） |
| `npm run test` / `test:run` | vitest 单元测试（`vitest run`） |
| `npm run coverage` | vitest 单测 + 覆盖率报告 |
| `npm run test:e2e` | Playwright e2e（默认 **GPU 硬件版**，与 GPU 基线比对差值，8 workers） |
| `npm run test:e2e:software` | Playwright e2e（软件 SwiftShader 版，与 GPU 基线比对差值） |
| `npm run test:baseline` | GPU 硬件版**全量**生成 / 更新 Playwright 截图基线（**手动执行**，提交 git） |
| `npm run docs:build` | 重建 `docs/`（typedoc；版本未变则跳过，`scripts/docs-if-new.mjs`） |
| `npm run docs:build:force` | 强制重建 `docs/`（typedoc，云端 `release.yml` 用） |
| `npm run docs:build:watch` | 监听模式重建 `docs/`（typedoc `--watch`） |
| `npm run examples:generate` | 重新生成 `examples/files.json` 索引 |
| `npm run e2e-index` | 重新生成 `e2e-cases/index.html` 索引（扫描 `e2e-cases` 一级目录下 `*.html`） |
| `npm run ci` | 本地完整门禁：lint + format:check + check:quality + typecheck + test:run + test:browser + check:exports + build:lib + **test:e2e** |
| `npm run ci:no-e2e` | 云端 `ci.yml` 等价：同上但**不含 test:e2e**（= lint + format:check + check:quality + typecheck + test:run + test:browser + check:exports + build:lib） |
| `npm run publish:if-new` | 手工发布：版本未变跳过，变更则 `npm publish`（发布前自动 `prepublishOnly`） |

## 六、Git 提交约定

- **commit 信息格式**：遵循 Conventional Commits：`<type>(<scope>): <简短描述>`，如 `feat(gltf): 新增 Draco 解码器浏览器注入`、`fix(gbuffer): 修正法线格式截断导致的分层`。`type` 用 `feat` / `fix` / `docs` / `refactor` / `perf` / `test` / `build` / `ci` / `chore` / `style` / `revert`；`scope` 可选（模块名如 `gltf` / `gbuffer` / `e2e`）；破坏性变更加 `!`（`feat(api)!: ...`）。标题用简短中文、动词开头、不加句号、尽量不超过 72 字符，正文 / 脚注按需补充；日期由 Git 记录，**不再使用 `MMDD` 前缀**。
- **提交前必须先完成 §三.1 本地门禁**，未通过不得提交 / 推送。
- **不主动合并分支**：AI / 工具**不得自动执行分支合并**；分支合并（如 feature → main）一律由人工**手动**进行。
