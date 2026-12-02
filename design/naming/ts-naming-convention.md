# TypeScript 命名约定 · WE3D core

> 目标：**看到名字就能判断它是什么类型、承担什么职责**。
> 本文从 `src/we/core` 现有 `*.ts` 代码归纳而成，是新代码与局部重构的判定依据。
> 适用范围：`src/we/**/*.ts`；WGSL 文件与 shader 代码片段的命名另见 `design/shaders/wgsl-authoring-guide.md`。
> 历史命名（早期较随意的写法）允许保留，但**不得作为新代码的模板**。

## 一、核心公式

> **前缀 = 类型/语义类别，主体 = PascalCase 或 camelCase 的业务语义，后缀 = 角色。**

| 符号种类 | 命名格式 | 看到名字应读出的含义 | 代码实例 |
| --- | --- | --- | --- |
| class | `Xxx`（PascalCase） | 一个可实例化的类 | `DrawCommandGenerator` — `src/we/core/command/DrawCommandGenerator.ts:63` |
| 抽象基类 | `BaseXxx` | 同族对象的抽象基类 | `BaseEntity` — `src/we/core/entity/baseEntity.ts:31` |
| 管理器类 | `XxxManager` | 负责某类对象生命周期/调度 | `TextureManager` — `src/we/core/texture/textureManager.ts:6` |
| interface（结构契约） | `I_Xxx` | 描述对象/模块的能力与结构 | `I_BaseSampler` — `src/we/core/texture/base.ts:6` |
| interface（初始化输入值） | `IV_Xxx` | 一组构造/工厂方法的输入值（Value / InputValue） | `IV_Scene` — `src/we/core/scene/base.ts:19` |
| type alias | `T_xxx` | 联合类型、元组、映射等类型别名 | `T_textureSourceType` — `src/we/core/texture/base.ts:4` |
| enum | `E_xxx` | 枚举集合 | `E_renderForDC` — `src/we/core/base/coreDefine.ts:28` |
| 常量（配置值） | `V_xxx` | 只读配置值/阈值 | `V_textureAlphaZero` — `src/we/core/base/coreDefine.ts:113` |
| 常量（尺寸） | `ST_xxx_Size` | 结构体/矩阵的字节或元素尺寸 | `ST_shadowMapMatrix_Size` — `src/we/core/light/lightsManagerTypes.ts:16` |
| WGSL 片段文本 | `WGSL_xxx` | shader 源码字符串表/片段 | `WGSL_Include` — `src/we/core/SHR/include.ts:99` |
| 函数 / 方法 | `xxx`（lowerCamel，动词开头） | 执行一次操作 | `computeReflectionSignature` — `src/we/core/resources/gpu/shaderVariantKey.ts:41` |
| 类型守卫 | `isXxx` / `isI_Xxx` | 返回 boolean 的类型判断 | `isI_BaseTexture` — `src/we/core/texture/base.ts:97` |
| 资源加载函数 | `weGetXxx` | 从 URL/文件获取资源 | `weGetImageByUrl` — `src/we/core/base/file/getFile.ts:2` |
| 泛型参数 | `T` / `K` / `V` | 类型 / 键 / 值 | `IV_ReleasePolicy<K, V>` — `src/we/core/resources/gpu/types.ts:55` |

**读名示例**：`IV_Scene` = 接口 / 场景初始化输入值；`E_TextureChannel` = 枚举 / 纹理通道；`T_shaderStage` = 类型别名 / shader 阶段；`BaseMaterial` = 抽象基类 / 材质；`LightsManager` = 管理器 / 光源。

## 二、各类规则细则

### 2.1 class：PascalCase + 角色后缀

- 主类型名用 PascalCase，文件名通常用 lowerCamel 且与主类型对应：`texture/baseTexture.ts` → `BaseTexture`（`src/we/core/texture/baseTexture.ts:8`）、`camera/cameraManager.ts` → `CameraManager`（`src/we/core/camera/cameraManager.ts:18`）。
- 同族基类用 `Base` 前缀：`BaseTexture`、`BaseGeometry`、`BaseEntity`、`BaseMaterial`、`BaseLight`、`BaseCamera`、`BaseCommand`、`BasePostProcess`。
- 管理者用 `Manager` 后缀：`EntityManager`、`CameraManager`、`InputManager`、`MaterialManager`、`AnimationManager`、`PostProcessManager`。
- 代码中**没有** `AbstractXxx`、`XxxSystem`、`XxxComponent` 这类后缀，新增类不要引入新的角色后缀体系。
- `base.ts` 常作为同族类型与枚举的集中入口（如 `src/we/core/texture/base.ts`、`src/we/core/scene/base.ts`、`src/we/core/command/base.ts`）。

### 2.2 interface：`I_xxx` 与 `IV_xxx` 的边界

- `I_xxx`：结构契约、能力接口、数据视图、回调签名。例如 `I_UUID`（`src/we/core/organization/root.ts:9`）、`I_FeatureModule`（`src/we/core/organization/featureManager.ts:11`）、`I_Resize`（`src/we/core/onResize/resizeManager.ts:6`）。
- `IV_xxx`：**一组初始化输入值 / 值对象**（V = Value；设计文档称 InputValue，见 `design/workBuddy/core/01-设计思路.md:13`），典型出现在构造器、工厂方法和 `init` 参数上：
  - `constructor(inputValue: IV_DrawCommandGenerator)` — `src/we/core/command/DrawCommandGenerator.ts:83`
  - `constructor(value: IV_Scene)` — `src/we/core/scene/scene.ts:350`
  - `inputValues: IV_Texture` — `src/we/core/texture/texture.ts:20`
  - `createStaticBolWithData(param: IV_BOL)` — `src/we/core/bufferBlock/BPC.ts:194`
- 二者不是严格的“构造参数 = IV_”对应关系。`IV_` 更准确的语义是**输入值包**；`I_` 也会用于配置参数，例如 `I_BaseTexture`（`src/we/core/texture/base.ts:39`）、`I_AssetStoreOptions`（`src/we/core/resources/gpu/assetCache.ts:28`）。
- 新增时的判定：
  - 一个字段集合被打包传入构造器/工厂/`init`，且表达“用这些值初始化一个对象” → `IV_Xxx`；
  - 表达长期存在的行为契约、对象结构视图或回调 → `I_Xxx`；
  - 同一个接口同时承担两种语义时，优先按**主要用途**命名，不要因参数位置机械改名。

### 2.3 type alias：`T_xxx`

- 新代码使用 `T_` 前缀，主体用 lowerCamel 或业务缩写：`T_textureSourceType`（`src/we/core/texture/base.ts:4`）、`T_SHR_RenderMode`（`src/we/core/SHR/include.ts:94`）、`T_drawMode`（`src/we/core/command/base.ts:98`）、`T_shaderStage`（`src/we/core/resources/gpu/shaderVariantKey.ts:17`）。
- options / params 语义用 interface 表达（`I_AssetStoreOptions`、`IV_RuntimeAssetsConfig`），不要另造 `XxxOptions` 形式的 type alias。
- 早期小写别名如 `weVec2`（`src/we/core/base/coreDefine.ts:38`）、`boundingBox`（`src/we/core/math/Box.ts:10`）、`commmandType`（`src/we/core/command/base.ts:33`）属于遗留写法，保留但不新增。

### 2.4 enum：`E_xxx`

- 新代码统一 `E_` 前缀：`E_TextureChannel`（`src/we/core/texture/base.ts:111`）、`E_InputEvent`（`src/we/core/input/base.ts:6`）、`E_GBufferNames`（`src/we/core/gbuffers/base.ts:19`）、`E_MaterialType`（`src/we/core/material/base.ts:10`）。
- 现有枚举均为普通 `export enum`，没有 `const enum`，新增时保持一致。
- 无前缀的 `T_ModelResKind`（`src/we/core/model/BaseModel.ts:44`）、`eventOfScene`（`src/we/core/scene/base.ts:185`）是遗留命名，不要模仿。

### 2.5 常量与函数

- 配置值用 `V_` 前缀（`V_textureAlphaZero`、`V_BolBufferSize` — `src/we/core/bufferBlock/base.ts:40`）；尺寸用 `ST_xxx_Size`；WGSL 源码表用 `WGSL_xxx`（`WGSL_Include`、`WGSL_AliasShaderCode` — `src/we/core/SHR/include.ts:99/215`）。
- 函数用 lowerCamel + 动词开头：`isWeColor3`（`src/we/core/base/coreFunction.ts:3`）、`copyTextureToTexture`（`src/we/core/base/coreFunction.ts:34`）、`newNode`（`src/we/core/organization/nodeObjectFactory.ts:16`）。
- 资源获取统一 `weGetXxx`：`weGetImageByUrl`、`weGetBinaryByUrl`（`src/we/core/base/file/getFile.ts:2/7`）。
- `WePhongMaterial` / `WePbrMaterial`（`src/we/core/material/phong/phongMaterial.ts:67`、`src/we/core/material/PBR/PBRMaterial.ts:80`）是历史工厂函数的大写例外，新工厂函数沿用 lowerCamel。

### 2.6 字段与泛型参数

- 新代码用显式 `private readonly camelCase`，**不再加下划线前缀**：`private readonly entries` / `policy`（`src/we/core/resources/gpu/assetCache.ts:37-40`）、`private bindGroupToGroupLayout`（`src/we/core/command/DrawCommandGenerator.ts:71`）。
- 早期 `_destroy`、`_buffer`、`_include` 等下划线字段实际是 public（`src/we/core/geometry/baseGeometry.ts:54-59`、`src/we/core/SHR/shaderRegister.ts:13-33`），属于遗留风格。
- 泛型参数用单个大写字母 `T` / `K` / `V`：`ECSManager<T>`（`src/we/core/organization/manager.ts:5`）、`I_AcquireResult<V>`、`IV_ReleasePolicy<K, V>`（`src/we/core/resources/gpu/types.ts:20/55`）。

## 三、历史命名债：保留但不新增

以下写法在代码中真实存在，多为早期随意命名或拼写错误。改动相关文件时可局部收敛，但**不要批量改名公共导出**（会破坏 `src/we/index.ts` 的稳定 API）；新增代码一律按本文规则命名。

| 类别 | 遗留样本 | 位置 |
| --- | --- | --- |
| 无前缀 interface | `optionTorusGeometry`、`optionBoxGemetry`、`xyz` | `src/we/core/geometry/torusGeometry.ts:4`、`boxGeometry.ts:12`、`baseGeometry.ts:4` |
| 无前缀 interface | `light_shadowMapMatrix`、`light_DepthTextureAndMVP` | `src/we/core/light/lightsManagerTypes.ts:24`、`shadowMap.ts:21` |
| 无前缀 interface | `renderCommands`、`commandsOfEntity`、`IJ_Scene`、`initSceneConfig` | `src/we/core/scene/base.ts:104/116/135/177` |
| 无前缀 interface | `digital`、`analog`、`NodeObjectJSON`、`meshConstantsVS` | `src/we/core/control/cameracControl.ts:6/14`、`organization/nodeObjectTypes.ts:41`、`entity/base.ts:17` |
| 无前缀 enum | `T_ModelResKind`、`eventOfScene` | `src/we/core/model/BaseModel.ts:44`、`scene/base.ts:185` |
| 小写 type alias | `weVec2`、`boundingBox`、`structBaselight`、`cameracCntrolType` | `src/we/core/base/coreDefine.ts:38`、`math/Box.ts:10`、`light/baseLight.ts:97`、`control/base.ts:1` |
| 拼写遗留 | `planeGeomertry.ts`、`cubeTexxture.ts`、`compyCommand.ts`、`E_shaderRegisterAlianName` | `src/we/core/geometry/`、`texture/`、`command/`、`SHR/include.ts:427` |
| 前缀不一致 | `I_optionBaseLight`、`I_AssetStoreOptions` 用于配置；`IV_ReleaseTicket`、`IV_ResourceEntry` 用于非初始化结构 | `src/we/core/light/baseLight.ts:21`、`resources/gpu/assetCache.ts:28`、`resources/gpu/types.ts:14/26` |

## 四、新增代码检查清单

- [ ] class 为 PascalCase，`Base` / `Manager` 角色后缀使用正确；
- [ ] interface 已区分 `I_`（契约）与 `IV_`（初始化输入值/值对象）；
- [ ] type alias 用 `T_`，enum 用 `E_`；
- [ ] 常量按 `V_` / `ST_xxx_Size` / `WGSL_` 分类；
- [ ] 函数为 lowerCamel 动词开头，守卫用 `isXxx`，加载用 `weGetXxx`；
- [ ] private 字段不加 `_`，泛型参数为 `T` / `K` / `V`；
- [ ] 文件名 lowerCamel 且与主类型一致；
- [ ] 没有引入新的无前缀 interface/enum 或新的角色后缀。

> 目前 `check:exports` / `check:quality` 门禁只校验导出边界与代码质量指标，**不自动校验类型前缀**；命名由 code review 按本文判定。

## 五、依据

- `src/we/core` 全量 `.ts` 声明扫描（class / interface / type / enum / const / function / 字段）。
- `design/workBuddy/core/01-设计思路.md:13`：构造参数统一 `IV_xxx` InputValue 接口的设计意图。
- `design/scene/scene-configuration.md:23`：`IV_Scene` 作为 `Scene` 构造配置的用法。
- `design/shaders/wgsl-authoring-guide.md`：WGSL 文件与 shader 代码命名约定（与本文 TS 规则互补）。
