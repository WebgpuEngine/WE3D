# 关于 glTF-Sample-Renderer 的 `transmission × BLEND` 扩展理解

> **定位**：本文件是 `./README.md` §2.1 / §10 第 1 项的理解性展开，不替代主方案三路径表；若两者冲突，以 `./README.md` 为准。
> **目的**：解释官方实现里「transmission 在分桶上优先于 BLEND」与「BLEND 混合仍然生效」为何不矛盾。
> **来源**：KhronosGroup/glTF-Sample-Renderer `main` 分支（2026-12-08 复核）`source/Renderer/renderer.js`、`source/gltf/material.js`、`source/Renderer/shaders/pbr.frag`；`KHR_materials_transmission` README。

---

## 0. 结论摘要

1. **优先级只发生在 draw-list 分桶**：有 `KHR_materials_transmission` 的 primitive 只进 `transmissionDrawables`，不会同时进 `transparentDrawables`；因此不会画两次。
2. **BLEND 混合状态没有被 transmission 屏蔽**：`drawPrimitive` 只看 `material.alphaMode === 'BLEND'`，满足即启用标准 over 混合并关闭 depth write。
3. **两套透明作用在不同量**：transmission 改 `RGB`；`baseColor.a` 仍原样输出，作为 alpha coverage 参与 over。
4. **shader 宏并存**：`ALPHAMODE ALPHAMODE_BLEND` 与 `MATERIAL_TRANSMISSION 1` 可同时存在；`MATERIAL_TRANSMISSION` 只走 RGB 的折射 / 衰减。
5. **规范不定义算法优先级**：`alphaMode` 是 alpha-as-coverage，transmission 是光学透射；二者可共存，但渲染算法由实现自定。

---

## 1. 分桶层：transmission 优先，且互斥

```754:760:source/Renderer/renderer.js
this.opaqueDrawables = drawables.filter(
    (drawable) =>
        materialOf(drawable).alphaMode !== "BLEND" &&
        (materialOf(drawable).extensions === undefined ||
            materialOf(drawable).extensions.KHR_materials_transmission === undefined) &&
        drawable.primitive.extensions?.KHR_gaussian_splatting === undefined
);
```

```800:814:source/Renderer/renderer.js
this.transparentDrawables = drawables.filter(
    (drawable) =>
        (materialOf(drawable).alphaMode === "BLEND" &&
            (materialOf(drawable).extensions === undefined ||
                materialOf(drawable).extensions.KHR_materials_transmission ===
                    undefined)) ||
        drawable.primitive.extensions?.KHR_gaussian_splatting !== undefined
);

this.transmissionDrawables = drawables.filter(
    (drawable) =>
        materialOf(drawable).extensions !== undefined &&
        materialOf(drawable).extensions.KHR_materials_transmission !== undefined &&
        drawable.primitive.extensions?.KHR_gaussian_splatting === undefined
);
```

三个桶互斥：

- `OPAQUE/MASK` 且无 transmission → `opaqueDrawables`；
- `BLEND` 且无 transmission → `transparentDrawables`；
- **只要有 transmission** → `transmissionDrawables`，**不再看 alphaMode**。

所以 `transmission + BLEND` 只进 transmission 桶，按深度排序后采样共享 backdrop；**不是两个桶各画一次**。

---

## 2. 绘制层：BLEND 状态仍由 alphaMode 单独决定

`renderpassConfiguration.transmission` 在 `drawPrimitive` 中只添加 shader define：

```2180:2183:source/Renderer/renderer.js
if (renderpassConfiguration.transmission)
{
    fragDefines.push("TRANSMISSION_PASS 1");
}
```

它**不切换 blend 状态**。真正的混合开关仍然只看材质：

```2293:2304:source/Renderer/renderer.js
if (material.alphaMode === 'BLEND' && !renderpassConfiguration.picking)
{
    this.webGl.context.enable(GL.BLEND);
    this.webGl.context.blendFuncSeparate(GL.SRC_ALPHA, GL.ONE_MINUS_SRC_ALPHA, GL.ONE, GL.ONE_MINUS_SRC_ALPHA);
    this.webGl.context.blendEquation(GL.FUNC_ADD);
    this.webGl.context.depthMask(false);
}
else
{
    this.webGl.context.disable(GL.BLEND);
    this.webGl.context.depthMask(true);
}
```

材质 define 也是并存的：`ALPHAMODE ALPHAMODE_BLEND` 与 `MATERIAL_TRANSMISSION 1` 会同时进入 shader 变体。

---

## 3. Shader 层：RGB 与 alpha 分离

`pbr.frag` 中 transmission 只改 RGB：

- IBL：`f_diffuse = mix(f_diffuse, f_specular_transmission, transmissionFactor)`；
- punctual：`l_diffuse *= (1 - transmissionFactor)` 并累加 transmission BTDF；
- 最终输出仍是 `g_finalColor = vec4(color.rgb, baseColor.a)`。

关键点：

- 没有 `1 - transmissionFactor` 形式的 alpha；
- 没有预乘 alpha；
- `ALPHAMODE_OPAQUE/MASK` 会把 alpha 归 1，`BLEND` 无此分支，alpha 原样进入固定管线。

因此组合材质的最终效果近似：

```text
final = transmissionRGB * baseColor.a + dst * (1 - baseColor.a)
```

即「同一 draw 内，透射 RGB 再经 alpha coverage 衰减」。

---

## 4. 帧层：为什么不是两种透明各画一次

1. 只要 `transmissionDrawables.length > 0`，先把环境 + 不透明 + alpha BLEND 画进 `opaqueFramebufferMSAA`，blit 到 `opaqueRenderTexture` 并 `generateMipmap`。
2. 主 pass 再画环境 + 不透明；transmission 桶按深度排序后逐个绘制，全部采样**同一张** backdrop。
3. 最后才画 `transparentDrawables`。

组合材质只出现在第 2 步的 transmission 桶里。它经历的「两种透明」是同一次绘制内的 **RGB 透射 + alpha over**，不是两次提交、也不是两套 pass。

---

## 5. 规范层：两套语义本就不同

`KHR_materials_transmission` 的表述可归纳为：

- `alphaMode` 表达 **alpha-as-coverage**，即表面是否存在 / 覆盖多少；
- transmission 表达光进入并穿过**已存在的表面**；
- 二者可以同时使用；若不需要 coverage，材质即使 optically transparent 也应设 `alphaMode: "OPAQUE"`；
- 扩展不规定透明排序算法，也不强制某种合成技术。

所以不存在规范层面的「BLEND 覆盖 transmission」或「transmission 覆盖 BLEND」；官方实现选择的是**入队去重 + 语义分层**。

---

## 6. 对 WE3D 的解释映射

- `./README.md` §1 三路径表已把 B/C 放进同一个 `RC[transparent]` 与同一距离序；O3 则是**固定桶序**——主 pass 先画完整 `transmissionDrawables`，再画 `transparentDrawables`，各自桶内才按深度排序。两者都不新增 pass 类别，但 WE3D 的距离序能让前景 B 正确遮住后景组合材质，代价是 backdrop 仍不含 B / 其他 C。
- `GltfPBRMaterial.ts:204-212` 用 `hasTransmission || alphaMode==='BLEND'` 聚成 `transparentMode='blend'`，已在同一队列；缺的是**组合命中时的显式语义判据**。
- 因此 §10 第 1 项的建议不是「谁覆盖谁」，而是：transmission 主导 RGB，`baseColor.a` 只作 coverage 乘子；入队只去一次，depth write 继续 off。

---

## 7. 常见误读

| 误读 | 正解 |
| --- | --- |
| transmission 优先 = BLEND 被忽略 | 否；只表示不进 BLEND 桶，BLEND 混合状态仍按 `alphaMode` 启用 |
| 会产生两套透明混合处理 | 会产生两种**效果**，但只有一次 draw；RGB 透射与 alpha coverage 分层叠加 |
| WE3D 共队列与官方实现冲突 | 否；队列/passes 是工程实现选择，语义边界仍按 D5 与 O2 冻结 |
| 用 `baseColor.a` 调 transmission 强度 | 否；强度来自 `transmissionFactor` / `transmissionTexture`，alpha 只管 coverage |

---

## 8. 相关文件

- 主方案：`./README.md` §1 / §2.1 / §10。
- 极简建议：`./WE3D透明渲染极简建议草案.md`。
- alpha 契约：`../s1/rfc-04-extensions-and-alpha.md` §5.1 / §5.3。
- 长期备选：`./abuffer-oit-plan.md`。
