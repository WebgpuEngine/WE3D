# S9-1-b · KHR_texture_basisu 完整 mip 链执行记录（2026-12-22）

> **方案**：`S9-1-b-basisu-mip链方案.md`（D2=A：完整 mip 链 + 局部基线例外授权）。
> **结论**：**PASS**——完整 mip 链转码与上传已落地，单测覆盖；完整 `npm run ci` 全绿（e2e 125 passed、**GPU 基线零改动**）。D2=A 的基线例外**未触发**（KTX2 用例纹理放大、mipmap 未参与采样，像素无变化），无需更新基线。

## 1. 改动清单

| 文件 | 改动 |
| --- | --- |
| `src/we/model/gltf/ktx2ImageDecoder.ts` | 新增 `transcodeKTX2ToMipLevels()`：逐 level 转码 RGBA8 ImageBitmap；原 `transcodeKTX2ToImageBitmap` 保留 |
| `src/we/model/gltf/textureTranscoders.ts` | 新增 `T_TextureMipTranscoder` / `registerTextureMipTranscoder` / `getTextureMipTranscoder` / `transcodeTextureMips`；KTX2 默认 mip 转码器 |
| `src/we/core/model/ModelDataLoader.ts` | 增可选方法 `getImageLevels?`（非 abstract，兼容唯一子类） |
| `src/we/model/gltf/gltfTransformLoaders.ts` | `GltfDataAtTransform.getImageLevels()`：KTX2 走 mip 转码、非 KTX2 单元素包装，带缓存与 detach 清理；mip 失败回退单 level |
| `src/we/model/gltf/gltfTextures.ts` | `getGPUTexture()` 优先走 mip 链：`createTexture({ mipLevelCount })` + 逐级 `copyExternalImageToTexture({ mipLevel: i })`；无 mip 时回退单 level |
| `src/we/index.ts` | 显式导出 mip 转码 API 与类型 |
| `src/we/model/gltf/ktx2ImageDecoder.test.ts`（新增） | 3 条：多级输出数量/尺寸、单 level 等价、尺寸不符抛错 |
| `src/we/model/gltf/textureTranscoders.test.ts` | 2 条：默认 mip 转码器注册、宿主覆盖优先 |

## 2. 缺陷与修正（预测优先）

- **首次完整 CI 失败**：`KTX2 level 4 RGBA8 转码尺寸不符（期望 64，实际 16）`（etc1s + uastc 两用例）。
  - **原因分析**：预测「`getImageLevelInfo().width/height` 为 RGBA32 输出尺寸」错误。真相：该字段是 **block-padded 尺寸**（UASTC 小 level 2×2 实际像素报 4×4 padded）；`getImageTranscodedSizeInBytes` 按 `origWidth/origHeight` 计算。
  - **修正**：改用 `info.origWidth/origHeight` 作 ImageBitmap 尺寸与 expected 字节数；单测 mock 故意让 padded 尺寸翻倍以固化该契约。修正后 e2e 全绿。

## 3. 门禁与基线

- 完整 `npm run ci`：lint / format / quality（ratchet 与基线一致）/ typecheck / test:run / test:browser / check:exports / build:lib / e2e 125 passed，全部通过。
- **基线判定**：KTX2 两个用例零像素漂移（纹理放大场景 mipmap 未生效），既有 GPU 基线数量与内容零改动；未调用 `test:baseline`；D2=A 的局部更新授权未使用。

## 4. 边界确认

- 非 KTX2 纹理路径：`getImageLevels` 对非 KTX2 返回单元素数组，`getGPUTexture` 的 `mipLevelCount=1` 与原行为等价。
- cubemap / array / 压缩格式直传（BC7/ETC2/ASTC）不在范围（仍只解 layer0/face0）。
- 未改 sampler 映射（已请求 mipmap filter，现纹理提供真实 mip 链）。
