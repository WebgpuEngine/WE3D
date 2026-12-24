# WE3D(0.03) 透明与不透明渲染的判断与实现

> **性质**：源码现状记录（2026-12-08），不是方案提案；若与源码冲突，以源码为准。
> **定位**：`./README.md` 的「当前实现快照」；回答「带 alpha 纹理的 mesh 走哪条通道、是否拆两次」。
> **关联**：`./README.md`、`./关于glTF-Sample-Renderer的transmission与BLEND扩展理解.md`、`./WE3D透明渲染极简建议草案.md`、`../../../shaders/wgsl-authoring-guide.md`、`../s1/rfc-04-extensions-and-alpha.md`。

---

## 0. 一句话结论

当前 WE3D 是 **材质级单路径 + shader 互补 discard**：

- 判断单位是**材质 / 实体**，不是逐像素纹理 alpha；
- `OPAQUE` / `MASK` → 不透明路径；`BLEND` 或 `transmissionFactor > 0` → `transparentMode='blend'` → transparent 队列；
- 同一 mesh **不会**因纹理 alpha 被 CPU 自动拆成两个几何对象；
- 唯一的双 pass 内置例外是 `transmission > 0`：transparent 画透射部分，额外追加一个 forward DC 画「不透明部分」；
- 纯 `BLEND` 没有 forward 补偿：shader 在 blend pass 丢弃 `a >= 1`，这些像素在当前实现中**不绘制**；
- `forward` / `Msaa` 的非透射路径丢弃 `a < 1`，因此 `OPAQUE` 与部分 `MASK` 像素在该路径也会消失；`defer` / `MsaaInfo` 不做该互补丢弃。

---

## 1. 判断链：从 glTF 到 DrawCommand

### 1.1 glTF 解析层

`gltfMaterialParser` 只接受三种标准 `alphaMode`；未知值告警后回退 `OPAQUE`（WE3D 决策）：

```275:285:src/we/model/gltf/gltfMaterialParser.ts
const alphaMode = material.alphaMode;
if (alphaMode === 'OPAQUE' || alphaMode === 'MASK' || alphaMode === 'BLEND') {
    description.alphaMode = alphaMode;
} else if (alphaMode !== undefined) {
    report(
        E_GltfDiagnosticCode.W_CUSTOM_ALPHA_MODE,
        E_GltfDiagnosticSeverity.warn,
        `alphaMode "${alphaMode}" 未知，回退 OPAQUE（WE3D 决策）`,
        'use-default OPAQUE',
        'alphaMode',
    );
}
```

feature 位按模式置位：

```665:669:src/we/model/gltf/gltfMaterialParser.ts
if (description.alphaMode === 'MASK') featureIds.add('core.alphaMask');
if (description.alphaMode === 'BLEND') {
    featureIds.add('core.alphaBlend');
    featureIds.add('blend.overOperator');
}
```

### 1.2 材质层：`alphaMode` → `transparentMode`

```204:212:src/we/core/material/gltfPbr/GltfPBRMaterial.ts
const transmissionBlock = input.description.extensions['KHR_materials_transmission'] as
    { transmissionFactor?: number } | undefined;
const hasTransmission = (transmissionBlock?.transmissionFactor ?? 0) > 0;
const transparentMode =
    hasTransmission || input.description.alphaMode === 'BLEND'
        ? 'blend'
        : input.description.alphaMode === 'MASK'
          ? 'alphaTest'
          : 'opaque';
```

| glTF 输入 | `transparentMode` | `getTransparent()` | 入队结果 |
| --- | --- | --- | --- |
| `OPAQUE` | `opaque` | false | 不透明路径 |
| `MASK` | `alphaTest` | false | 不透明路径 + shader alphaTest |
| `BLEND` | `blend` | true | transparent 队列 |
| `transmissionFactor > 0`（任意 alphaMode） | `blend` | true | transparent 队列 + 额外 forward DC |
| `BLEND + transmission` | `blend` | true | 同上；RGB 归透射、alpha 归 coverage 的口径见草案 |

`BaseMaterial.checkTransparent()` 把 `blend` / `testAndBlend` 落到 `alphaOfTransparent=true`，`alphaTest` 落到 false：

```861:874:src/we/core/material/baseMaterial.ts
checkTransparent(input: IV_BaseMaterial) {
    if (input.transparentMode) {
        this._transparentMode.mode = input.transparentMode;
        if (input.transparentMode == 'alphaTest') {
            this._transparentMode.alphaOfTransparent = false;
            this._transparentMode.alphaParams = {
                alphaCutOff: input.alphaTransparent?.alphaCutOff || 0,
            };
        } else if (
            input.transparentMode == 'blend' ||
            input.transparentMode == 'testAndBlend'
        ) {
            this._transparentMode.alphaOfTransparent = true;
```

新 gltfPbr 材质覆盖为直 alpha over（legacy `BaseMaterial` 的 `srcFactor:'one'` 属冻结边界，不在此复用）：

```131:142:src/we/core/material/gltfPbr/GltfPBRMaterial.ts
const V_GLTF_STRAIGHT_ALPHA_BLEND: GPUBlendState = {
    color: {
        operation: 'add',
        srcFactor: 'src-alpha',
        dstFactor: 'one-minus-src-alpha',
    },
    alpha: {
        operation: 'add',
        srcFactor: 'one',
        dstFactor: 'one-minus-src-alpha',
    },
};
```

```541:545:src/we/core/material/gltfPbr/GltfPBRMaterial.ts
/** RFC-04 D5：仅新材质使用直 alpha over，legacy BaseMaterial 保持预乘口径。 */
override getBlend(): GPUBlendState[] {
    if (this._transparentMode.alphaOfTransparent) return [V_GLTF_STRAIGHT_ALPHA_BLEND];
    return [];
}
```

### 1.3 实体层：一次二选一，不是双路径

```493:505:src/we/core/entity/baseEntity.ts
createDrawCommands() {
    //创建透明DC
    if (this.transparent === true) {
        this.createTransparent();
    } else {
        this.createForwardDC();
    }
    //创建透明shadowmapDC
    if (this.transparent === true) {
        // this.createShadowMapTransparentDC();
    } else {
        this.createShadowMapDC();
    }
}
```

注意：这里的 else / if 是**互斥**的。透明实体只 `createTransparent()`，不会再 `createForwardDC()`。

透明实体进入 `renderPassArray[transparent]`：

```777:804:src/we/core/entity/entityBundleMaterial.ts
createTransparent(sht: string = 'entity.mesh'): void {
    if (this.transparent === false) return;
    //材质的shader 模板输出，
    const vsCode = this.scene.shaderRegister.getAliasShaderName(
        sht,
        this.getUserCodeVS(),
        this.getUserCodeFunction(),
    );
    //获取TTTT，然后分别判断并执行
    const uniformsMaterialTT = this._material.getFS_TT();
    const valueDC = this.generateInputValueOfDC(E_renderForDC.camera, {
        vs: { code: vsCode },
        fs: uniformsMaterialTT,
    });

    //设置为透明
    valueDC.transparent = this.getBlend(); //材质的透明混合参数
    valueDC.label = 'TT mesh:' + this.Name || this.ID.toString();
    const dcTT: DrawCommand = generateDrawCommandAndTrack(this, valueDC);
    this.renderPassArray[E_renderPassName.transparent]!.push(dcTT);

    // P-07：transmission 追加 forward DC 画不透明部分（logo），TT DC 画透射部分，互补 discard。
    const dualPass = this._material as unknown as { needDualPassOfTransmission?: boolean };
    if (dualPass.needDualPassOfTransmission === true) {
        const dcOpaque = this.generateOpacityDC(sht) as DrawCommand;
        dcOpaque.label = 'transmission-opaque mesh:' + (this.Name || this.ID.toString());
        this.renderPassArray[E_renderPassName.forward]!.push(dcOpaque);
    }
}
```

`needDualPassOfTransmission` 只由 `hasTransmission` 置位：

```172:173:src/we/core/material/gltfPbr/GltfPBRMaterial.ts
/** P-07：transmission 材质需在 transparent 之外追加一个 forward DC 画不透明部分（logo）。 */
needDualPassOfTransmission = false;
```

```223:231:src/we/core/material/gltfPbr/GltfPBRMaterial.ts
this.needDualPassOfTransmission = hasTransmission;
this.DoubleSided = input.description.doubleSided || input.doubleSided || false;
this.shtOfMaterialType = {
    opacityForward: E_shaderRegisterAlianName['material.gltfPbr.forward'],
    opacityDefer: E_shaderRegisterAlianName['material.gltfPbr.defer'],
    opacityMSAA: E_shaderRegisterAlianName['material.gltfPbr.Msaa'],
    opacityMSAAInfo: E_shaderRegisterAlianName['material.gltfPbr.MsaaInfo'],
    TT: E_shaderRegisterAlianName['material.gltfPbr.blend'],
};
```

### 1.4 队列与渲染顺序

`renderManager` 先画不透明 / MSAA / defer，再画 transparent：

```333:352:src/we/core/scene/renderManager.ts
//不透明enity
this.renderForwaredDC(this.RC[E_renderPassName.forward], E_renderPassName.forward);

//MSAA,未开启MSAA
this.renderForwaredDC(this.RC[E_renderPassName.MSAA], E_renderPassName.MSAA);

//defer render
this.renderComplexQuad(this.RC[E_renderPassName.defer], E_renderPassName.defer);

//afterDeferRender
this.doCommand(
    this.RC[E_renderPassName.afterDeferRender],
    E_renderPassName.afterDeferRender,
);

//透明enity
this.renderTransParentDC(
    this.RC[E_renderPassName.transparent],
    E_renderPassName.transparent,
);
```

transparent 队列按距离远→近排序：

```519:520:src/we/core/scene/renderManager.ts
//3 排序，按距离从远到近
list.sort((a, b) => b.distance - a.distance);
```

透明 depth 状态不写深度：

```244:248:src/we/core/scene/scene.ts
depthStencilTT: {
    depthWriteEnabled: false,
    depthCompare: 'greater',
    format: 'depth32float',
},
```

---

## 2. shader 侧：renderMode 与互补 discard

### 2.1 renderMode 实际是 6 种

```110:110:src/we/core/SHR/include.ts
export type T_SHR_RenderMode = 'forward' | 'defer' | 'Msaa' | 'MsaaInfo' | 'blend' | 'transmission';
```

`../../../shaders/wgsl-authoring-guide.md` §6 的表格只列 5 种（缺 `transmission`），以本节源码为准。`#renderMode` 块由 SHR 展开成各别名：

```139:139:src/we/core/SHR/shaderRegister.ts
formatShaderOfRenderMode(shaderCode: string, renderMode: T_SHR_RenderMode | undefined): string {
```

### 2.2 gltfPBR 的现行 discard 规则

```590:611:src/we/core/shaders/material/gltfPBR/gltfPBR.fs.wgsl
// RFC-04 D5：alpha >= cutoff 保留（legacy 的 <= 属冻结边界，不在新材质复用）。
if (pbr.alphaMode == 1u && materialColor.a < pbr.mrAlpha.w) {
    discard;
}

// P-07 硬切拆分：t = factor × transmissionTexture.r；t < threshold 为不透明部分（logo），否则透明。
let transmissionT = pbr.transmission.x * transmissionTex;
let transmissionOpaquePart =
    gltfPbrHasFeature(V_BIT_TRANSMISSION) && transmissionT < pbr.uvTransmissionExtra.w;

#weStart
    #renderMode blend
        // 非 transmission 保持既有「只画半透像素」；transmission 只画透射部分（discard 不透明部分）。
        if (!gltfPbrHasFeature(V_BIT_TRANSMISSION)) {
            if (materialColor.a >= 1.0) { discard; }
        } else if (transmissionOpaquePart) { discard; }
    #renderMode forward Msaa
        // 非 transmission 保持既有「不画半透像素」；transmission 只画不透明部分（discard 透射部分）。
        if (!gltfPbrHasFeature(V_BIT_TRANSMISSION)) {
            if (materialColor.a < 1.0) { discard; }
        } else if (!transmissionOpaquePart) { discard; }
#weEnd
```

| renderMode | 非 transmission 的 discard | transmission 的 discard | 说明 |
| --- | --- | --- | --- |
| `forward` | 丢 `a < 1` | 丢透射部分，留 `transmissionOpaquePart` | 不透明 / transmission-opaque DC |
| `Msaa` | 同 `forward` | 同 `forward` | MSAA color pass |
| `blend` | 丢 `a >= 1` | 丢 `transmissionOpaquePart`，留透射部分 | transparent / TT DC |
| `defer` | 无 alpha 互补 discard；仅 MASK cutoff | 无 alpha 互补 discard | 写 GBuffer |
| `MsaaInfo` | 无 alpha 互补 discard；仅 MASK cutoff | 无 alpha 互补 discard | 无 color 输出 |
| `transmission` | 作为 `#renderMode blend transmission` 的别名参与，不单独建实体 DC | 同 `blend` 的透射分支 | alias 已注册但材质 `TT` 指向 `material.gltfPbr.blend` |

补充：`gltfPBR.fs.wgsl:647-668` 的折射背景采样同样在 `#renderMode blend transmission` 块内，只有 transparent / TT 路径会跑。

---

## 3. 对「纹理同时有透明与不透明」的当前回答

| 材质 | 当前路径 | 纹理 `a=1` 像素 | 纹理 `0<a<1` 像素 | 纹理 `a=0` 像素 |
| --- | --- | --- | --- | --- |
| `OPAQUE` | forward / defer | 保留（forward 下） | forward/Msaa 被丢弃；defer/MsaaInfo 保留 | 同左 |
| `MASK` | forward / defer | 保留 | ≥cutoff 时 defer/MsaaInfo 保留；forward/Msaa 仍因 `a<1` 被丢 | <cutoff 全模式 discard |
| `BLEND` | transparent only | **被 `blend` discard，不绘制** | over 混合 | over 混合但源为 0，视觉无贡献 |
| `transmission > 0` | transparent + forward 双 DC | 由 `transmissionOpaquePart` 判定进 forward | 由 `transmissionOpaquePart` 判定进 transparent | 同上 |

因此：

1. **当前没有「按纹理 alpha 自动拆两次」的通用机制**。现有互补 discard 是着色器约定，不是网格拆分。
2. 纯 `BLEND` 的 `a=1` 像素在当前实现里没有 forward 补偿，属于现状边界；若要保留这些不透明像素，必须新增 forward DC，就像 `transmission` 那样。
3. `transmission` 是唯一已落地的「逐像素硬切双 pass」：阈值`pbr.uvTransmissionExtra.w` 决定像素进 forward 还是 transparent。
4. 这与草案的建议一致：**入队按材质去重，RGB 透射与 alpha coverage 在同一 draw 内分层；不为了纹理 alpha 额外拆 mesh**。

---

## 4. 已知边界（记录现状，不在此文件内修复）

| # | 边界 | 证据 |
| --- | --- | --- |
| B1 | 纯 `BLEND` 的 `a>=1` 片元无人绘制 | `gltfPBR.fs.wgsl:603-604` discard + `baseEntity.ts:493-499` 无 forward DC |
| B2 | `OPAQUE` / `MASK` 在 `forward`/`Msaa` 下 `a<1` 片元被丢弃，与 glTF 语义有偏差 | `gltfPBR.fs.wgsl:608-610`；OPAQUE 未强制 alpha=1 |
| B3 | `MASK` cutoff 与 `a<1` 互补 discard 叠加，partial alpha 在 forward/Msaa 丢失 | `gltfPBR.fs.wgsl:590-593` + `:608-610` |
| B4 | 文档 §6 称 defer/MsaaInfo 也 discard `a<1`，源码实际只对 forward/Msaa 生效 | `wgsl-authoring-guide.md:227-244` vs `gltfPBR.fs.wgsl:606-611` |
| B5 | `T_SHR_RenderMode` 实际 6 种，文档表格只列 5 种 | `include.ts:110` vs `wgsl-authoring-guide.md:227-233` |
| B6 | `transmission` alias 已注册但材质 `TT` 指向 `blend`；透射逻辑靠 `#renderMode blend transmission` 生效 | `GltfPBRMaterial.ts:225-231` |

---

## 5. 与方案文档的关系

- 主方案：`./README.md` §1 三路径表、§5 帧结构、§10 待确认。
- 行为解释：`./关于glTF-Sample-Renderer的transmission与BLEND扩展理解.md`。
- 建议草案：`./WE3D透明渲染极简建议草案.md`。
- 冻结契约：`../s1/rfc-04-extensions-and-alpha.md` §5.1 / §5.3。
- SHR 约定：`../../../shaders/wgsl-authoring-guide.md` §6；与本节冲突时以源码为准。
