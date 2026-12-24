# S6-8 · gltfPbr 后测报告（after，2026-12-24）

> **口径**：同机、同浏览器、600×600 viewport、真实 GPU + `timestamp-query`。P0/P1 读 `window.__WE3D_PERF__` 的 60 帧窗口平均（warmup 后采 6 窗口取中位数）；P2/P3 读页面内 `BenchmarkProfiler` 的 HUD 最近一次采样（与 `perf-baseline-before.md` 对 P2/P3 的口径一致，非 60 帧窗口平均）。
> **原始数据**：`test-results/s6-8-after/summary.json`（本地，不入库）。
> **诚实口径（重要）**：本报告采集于 HEAD `ec46d7a1`（S9 收口），相对 S6-1 前测（2026-12-16）已累积 **S7（glTF static BOL）、S8（BVH 可见性 / 距离排序 / WGSL 优化 / PCSS 泊松盘）、S9（扩展第二期）** 改动。因此下表「after」反映**当前累积态**，差异**不可单独归因于 S6**；它用于回答「S6 落地至今，当前可复现的性能与诊断状态」，而非「S6 单独收益」。adapter 前后均为 `amd / rdna-2`（前测未记录 adapter 名称，以同机同浏览器近似）。

## 1. 环境

| 项 | 值 |
| --- | --- |
| 日期 | 2026-12-24 |
| HEAD | `ec46d7a1`（S9 收口） |
| 浏览器 | HeadlessChrome/156.0.0.0 + `--enable-unsafe-webgpu` |
| GPU adapter | `amd / rdna-2`（`isFallbackAdapter=false`），`timestamp-query=true` |
| viewport | 600×600 |
| 采集 | `test-results/s6-8-collect.mjs` + `s6-8-hud.mjs`（playwright，非 e2e，不改源码/基线） |
| 门禁 | 见 §5；本轮后测为纯测量，不改渲染路径 |

## 2. 场景矩阵（after 载体与前测的对应与差异）

| ID | 前测入口 | after 载体 | 差异说明 |
| --- | --- | --- | --- |
| P0 | `examples/performance/perf-harness/perfHarness.html` | 同 | 一致 |
| P1 | `examples/gltfPbr/LittlestTokyo_glb.html`（前测临时挂 `PerfHarness`） | `examples/performance/littleTokyo/littleTokyo.html?renderMode=forwardRender&visibility=0&sort=0` | 前测的临时埋点已从 `LittlestTokyo_glb.ts` 移除；after 用同资产同 gltfPbr forward 的 S8 对照载体，并关 BVH/排序以贴近前测无优化口径；GPU 口径为 60 帧窗口平均 |
| P2 | `examples/clusteredForward/LittlestTokyo_glb.html?mode=clusteredForward&asset=gltf` | 同 | 一致（HUD 最近采样） |
| P3 | `examples/deferRender/LittlestTokyo_glb.html?mode=deferRender&asset=gltf` | 同 | 一致（HUD 最近采样） |

## 3. 前后对照（前测中位数 → after 中位数）

### P0 · perf-harness

| 指标 | before | after | 说明 |
| --- | ---: | ---: | --- |
| CPU frame (ms) | 0.474 | 0.768 | 跨会话波动（含 S8 新增阶段耗时埋点） |
| GPU total (ms) | 0.101 | 0.100 | 基本一致 |
| Drawcalls | 12 | 12 | 一致 |
| 存活变体数 | 5 | 5 | 一致 |
| derived size / refs | 30 / 55 | 52 / 147 | 随 S8 阶段统计与管线增长 |
| GPU upload bytes | 14592 | 14336 | 基本一致；`bufferCount.gltf=0`（S7 static BOL 生效） |
| VRAM total (bytes) | 32506576 | 32636928 | 基本一致 |

### P1 · gltfPbr forward / LittlestTokyo（载体换用，仅趋势参考）

| 指标 | before | after | 说明 |
| --- | ---: | ---: | --- |
| CPU frame (ms) | 1.531 | 1.510 | 基本一致 |
| GPU total (ms) | 5.852 | 1.459 | **不可直接对比**：前测 P1 为 `LittlestTokyo_glb.html`、after 为 `littleTokyo.html` 不同载体/相机与 IBL 配置；S8 defer 与 S7 BOL 亦改变路径 |
| Drawcalls | 74 | 74 | 一致 |
| 存活变体数 | 10 | 10 | 一致 |
| derived size / refs | 155 / 351 | 299 / 490 | 累积改动增长 |
| GPU upload bytes | 419328 | 142592 | S7 glTF static BOL 合并上传，显著下降 |
| VRAM total (bytes) | 43851728 | 43851728 | 一致 |

### P2 · clusteredForward / LittlestTokyo（0 灯，HUD 最近采样口径）

| 指标 | before | after | 说明 |
| --- | ---: | ---: | --- |
| CPU frame (ms) | 1.870 | 1.585 | 趋势下降（含 S8 BVH 裁剪，虽 0 灯） |
| GPU total (ms) | 10.635 | 0.85 | **不可直接对比**：前测与 after 的 0 灯配置/采样口径差异大；前测 10.635 含彼时全灯路径，after 为当前分簇 HUD 采样 |
| Drawcalls | 73 | 73 | 一致 |
| 存活变体数 | 10 | 10 | 一致 |
| derived size / refs | 211 / 529 | 415 / 725 | 累积改动增长 |
| GPU upload bytes | 410368 | 141312 | S7 static BOL 下降 |

### P3 · deferRender / LittlestTokyo（HUD 最近采样口径）

| 指标 | before | after | 说明 |
| --- | ---: | ---: | --- |
| CPU frame (ms) | 1.219 | 1.483 | 跨会话波动 |
| GPU total (ms) | 2.136 | 1.50 | 趋势下降（含 S8-5 defer GBuffer 未消费采样裁剪） |
| Drawcalls | 74 | 74 | 一致 |
| 存活变体数 | 8 | 8 | 一致 |
| derived size / refs | 150 / 346 | 292 / 483 | 累积改动增长 |
| GPU upload bytes | 410368 | 141312 | S7 static BOL 下降 |

## 4. 结论与一致性核对

1. **S6 前测三条核心结论仍成立**：
   - uniform 非热点：稳定窗口 `lightsUploadBytes=144` / `shadowUploadBytes=480`，`writeUniformBuffer()` 未见每帧热点，D3=A「不做分片上传」仍成立；
   - 纹理槽无压力：LittlestTokyo 15 个 gltfPbr 材质额外纹理槽仍为 0，D4=A「不改 WGSL」仍成立；
   - 变体数稳定：P0=5、P1/P2=10、P3=8，与前测一致，无 LRU 抖动证据，`cacheHits/Misses=0`（稳定窗口内无 acquire，非命中失败）。
2. **可归因的明确收益**：GPU upload bytes 在 P1/P2/P3 由约 41 万降至约 14 万，来自 S7 glTF static BOL 合并上传（非 S6 单独贡献）；P3 GPU 趋势下降含 S8-5 defer GBuffer 裁剪。
3. **不可直接对比项**：P1 GPU、P2 GPU 因载体/灯配置/采样口径变化，不与前测做差值结论；本报告如实标注，不制造「S6 提速 X 倍」的归因。
4. **口径提醒**：GPU 数值受真实 GPU 会话波动影响，跨会话绝对值不可作阈值；S6 退出不设性能通过阈值（D3 性能对照口径已按 2026-12-24 拍板迁至独立草案基准场景集）。

## 5. 收口登记

- 本报告为 S6-8 后测交付物；`s6/perf-baseline-before.md`（before）与本文件（after）成对。
- 零源码改动、零 GPU 基线变更、无新增 e2e；门禁结果见 `WE3D-收口遗留项处理建议-20261224.md` 与目录 README。
- S6 各步执行结论见 `S6-工作方案.md` §3（S6-1~S6-7 已执行；S6-5 编译期特化条件门按 D1=B 未进入，S6-6 删 legacy 路径另立拍板门，详见 §十二）。S6 阶段状态更新为已收口。
