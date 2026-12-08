# WE3D 透明渲染极简建议草案

> **状态**：草案；供 `./README.md` §10 第 1 项拍板。不改 D5 / 三路径表 / 既有基线。

## 核心：渲染顺序与方法

| 层 | 顺序 | 方法 |
| --- | --- | --- |
| 帧级 | A(opaque/defer) → `CopyCommandT2T(color → transmissionBackdrop)` → `RC[transparent]` → toneMapping | 一次 copy、单一 transparent pass；B 不进 backdrop |
| 通道内 | B/C 共队列，按距离远→近；组合材质归 C，按**同一距离序**与 B 交错，不提前 / 延后、不二次提交 | 保留 WE3D 距离序；不照抄 O3「先 C 桶、后 B 桶」固定桶序 |
| 单次 draw 内 | ① 采样共享 backdrop 做 transmission / volume → `transmittedRGB`；② 叠加 IBL / specular；③ `alpha = baseColor.a` 走 over | 折射用 ior/thickness→UV、roughness→LOD、volume 衰减；`srcAlpha/oneMinusSrcAlpha`；depth write off；不得用 `1 - transmissionFactor` 当 alpha |

## 约束

1. **三路径不变**：A `OPAQUE/MASK` 不透明；B `BLEND` coverage；C `transmission` 光学透射；B/C 共用 `RC[transparent]`，不新增 pass。
2. **参数分离**：transmission 强度只来自 `transmissionFactor` / `transmissionTexture`，不得由 `baseColor.a` 推导；BLEND 不提供物理折射。
3. **背景**：transparent 前一次 copy，所有 C 共用 snapshot；禁止静态贴图冒充，不在 pass 内 copy。
4. **状态与回退**：depth write off、直 alpha over、无 A-Buffer；A-Buffer 仅显式 feature 位切换。
5. **验收**：一个 `transmission + BLEND` 示例：α=1 等价纯 C，α<1 仅 coverage 衰减；按 `AGENTS.md` 人工复核后局部出 GPU 基线。

> 展开依据：`./关于glTF-Sample-Renderer的transmission与BLEND扩展理解.md`。
