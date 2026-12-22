# S9-1-b · KHR_texture_basisu 完整 mip 链方案（2026-12-22）

> **依据**：`S9-1-低风险补齐方案.md` §2 D2=A（完整 mip 链：多 level 转码 + mipLevelCount + 上传循环 + sampler；接受 KTX2 基线像素变化，按 AGENTS §三.3 GPU 硬件版局部更新受影响基线、示例先行人工复核、与代码同提交）；§4 S9-1-b。
> **代码事实**：KTX2 资产 `etc1s_dgg_basecolor.ktx2` 512×256 / 10 级、`uastc_Rib_N.ktx2` 32×32 / 6 级（实测文件头 levelCount）；`ktx2ImageDecoder.ts:13-16` 硬编码 LEVEL/LAYER/FACE=0；`gltfTextures.ts:147-165` createTexture 无 mipLevelCount、单次上传；sampler `minFilter=9986`（NEAREST_MIPMAP_LINEAR）已就绪（`:54-80`）；底层 `I_BasisKTX2File` 已声明 `getLevels()` / `getImageLevelInfo()` / 参数化 `transcodeImage()`（`basisTranscoderBrowser.ts:29-56`）。
> **范围**：新增多 level 转码 + mip 链上传；保留原单 level 接口兼容；非 KTX2 纹理路径零改动。

---

## 1. 实施要点

1. **多 level 转码**（`ktx2ImageDecoder.ts`）：新增 `transcodeKTX2ToMipLevels(bytes, M): Promise<ImageBitmap[]>`——`file.getLevels()` 逐级取 `getImageLevelInfo(level,0,0)` 的 width/height，逐级 `getImageTranscodedSizeInBytes` + `transcodeImage` → `ImageBitmap`。原 `transcodeKTX2ToImageBitmap` 保留（内部取 mip[0]），向后兼容。任一级失败 → 抛错，由上层决定是否回退单 level。
2. **转码注册**（`textureTranscoders.ts`）：新增 `T_TextureMipTranscoder = (bytes) => Promise<ImageBitmap[]>` 与默认 KTX2 mip 转码器、`transcodeTextureMips(mime, bytes)`；原单 level 注册表不动。
3. **Loader 入口**（`GltfDataAtTransform` in `gltfTransformLoaders.ts`）：新增 `getImageLevels(index, csc?)`，KTX2 走 `transcodeTextureMips`，非 KTX2 返回 `getImage` 包装的单元素数组；带缓存。`ModelDataLoader` 增**可选**方法 `getImageLevels?`（非 abstract，避免波及唯一子类的兼容性）。
4. **上传链**（`gltfTextures.ts` `getGPUTexture()`）：优先取 `scope.DataLoader.getImageLevels?.()`；若返回 >1 级 → `createTexture({ mipLevelCount: levels.length })` + 逐级 `copyExternalImageToTexture({ source: level }, { texture, premultipliedAlpha, mipLevel: i }, [level.width, level.height])`；否则走原单 level 路径。format / premultipliedAlpha 语义不变。
5. **单测**（预测优先）：
   - `ktx2ImageDecoder.test.ts`（node）：用 mock `I_BasisTranscoderModule` 验证 getLevels=3 时返回 3 张 ImageBitmap、尺寸逐级减半；任一级尺寸不符抛错；getLevels=1 时与单 level 等价。
   - `textureTranscoders.test.ts`：mip 转码器注册/覆盖/缺转码器报错。
   - `gltfTransformContract.browser.test.ts`：KTX2 资产 `getImageLevels()` 返回多张且逐级尺寸递减（真实 GPU 环境验证）。

---

## 2. 门禁与基线

- 代码改动涉及 `src/we/**` → 完整 `npm run ci`（含 e2e）。
- **像素变化**：mip 链生效后 `texture_ktx2_etc1s` / `texture_ktx2_uastc` 的采样结果可能变化（minFilter 请求 mipmap）。按 D2=A：
  - 先跑 `npm run test:e2e` 观察差异；若零漂移则直接收口。
  - 若有差异，先准备复核示例（复用 `e2e-cases/gltf/texture_ktx2_*.html`），由用户逐项人工复核通过后，用 GPU 硬件版 `--update-snapshots` **仅更新受影响用例**基线并与代码同提交；禁止全量更新、禁止把非 KTX2 用例的漂移一起提交。
- 退出条件：多 level 转码与上传单测通过、完整 CI 全绿、受影响基线经复核后局部更新且其余基线零改动。
