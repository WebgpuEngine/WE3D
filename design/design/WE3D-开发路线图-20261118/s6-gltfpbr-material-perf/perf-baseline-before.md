# S6-1 · gltfPbr 前测报告（before，2026-12-16）

> **口径**：同机、同浏览器、600×600 viewport、每场景 warmup 1 个 60 帧窗口后连续采集 3 个 60 帧窗口；完整流程重复 2 轮，共 6 个有效窗口。表中为 6 窗口的中位数与最小/最大区间。
> **浏览器**：`Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/158.0.0.0 Safari/537.36`（headless Chrome + `--enable-unsafe-webgpu`）。
> **GPU**：`timestamp-query` 可用；本轮未记录 adapter 名称，前后对照需在同一机器/同一驱动下复跑。
> **原始数据**：`.playwright-cli/s6-*-3w.json` 与 `.playwright-cli/s6-*-run2.json`，仅保存在本地，不入库。
> **纪律**：本轮只加度量字段与示例级只读调试引用，未新增 e2e、未更新 GPU 基线、未改 lobe 语义或渲染公式。

---

## 1. 场景矩阵

| ID | 入口 | 说明 |
| --- | --- | --- |
| P0 | `examples/performance/perf-harness/perfHarness.html` | 合成场景：9 个动态 box + 1 个 glTF；已有 `PerfHarness` |
| P1 | `examples/gltfPbr/LittlestTokyo_glb.html` | gltfPbr forward，IBL-only；页面加载后挂 `PerfHarness` |
| P2 | `examples/clusteredForward/LittlestTokyo_glb.html?mode=clusteredForward&asset=gltf` | Clustered Forward；复用页面内 `BenchmarkProfiler`，不扫 `lights` 参数 |
| P3 | `examples/deferRender/LittlestTokyo_glb.html?mode=deferRender&asset=gltf` | deferRender；复用页面内 `BenchmarkProfiler`，为 D5=C 留前测 |

P2/P3 的 GPU pass 数据来自 `BenchmarkProfiler` 私有 `GpuProfiler` 的最近一次采样（`samples=1`），不是 60 帧窗口平均；P0/P1 的 GPU pass 来自 `PerfHarness` 的窗口聚合。因此 P2/P3 的 GPU 数值只用于同口径粗对照，不用于微小差异结论。

---

## 2. 前测结果

### P0 · perf-harness

| 指标 | 中位数 | 最小 | 最大 |
| --- | ---: | ---: | ---: |
| CPU frame (ms) | 0.474 | 0.463 | 0.750 |
| GPU total (ms) | 0.101 | 0.099 | 0.102 |
| Drawcalls | 12 | 12 | 12 |
| Cache hit rate | 0 | 0 | 0 |
| 存活变体数 | 5 | 5 | 5 |
| derived size / refs | 30 / 55 | - | - |
| gltfPbr uniform 调用/帧 | 0 | 0 | 0 |
| gltfPbr uniform 累计字节 | 0 | 0 | 0 |
| GPU upload bytes | 14592 | 14592 | 14592 |
| VRAM total bytes | 32506576 | 32506576 | 32506576 |

纹理槽：`materialCount=0`；`textureSlotHistogram={}`；`slotEnabledCounts={}`（本场景无 gltfPbr 材质）。

### P1 · gltfPbr forward / LittlestTokyo

| 指标 | 中位数 | 最小 | 最大 |
| --- | ---: | ---: | ---: |
| CPU frame (ms) | 1.531 | 1.457 | 1.677 |
| GPU total (ms) | 5.852 | 5.570 | 5.911 |
| Drawcalls | 74 | 64.4 | 74 |
| Cache hit rate | 0 | 0 | 0 |
| 存活变体数 | 10 | 10 | 10 |
| derived size / refs | 155 / 351 | - | - |
| gltfPbr uniform 调用/帧 | 0 | 0 | 0 |
| gltfPbr uniform 累计字节 | 12000 | 12000 | 12000 |
| GPU upload bytes | 419328 | 419328 | 419328 |
| VRAM total bytes | 43851728 | 43851728 | 43851728 |

纹理槽：`materialCount=15`；`textureSlotHistogram={"0":15}`；`slotEnabledCounts={}`。15 个 gltfPbr 材质均无额外纹理槽，符合本资产 IBL-only、无扩展纹理的配置。

### P2 · clusteredForward / LittlestTokyo

| 指标 | 中位数 | 最小 | 最大 |
| --- | ---: | ---: | ---: |
| CPU frame (ms) | 1.870 | 1.288 | 1.973 |
| GPU total (ms) | 10.635 | 10.547 | 11.312 |
| Drawcalls | 73 | 73 | 73 |
| Cache hit rate | 0 | 0 | 0 |
| 存活变体数 | 10 | 10 | 10 |
| derived size / refs | 211 / 529 | - | - |
| gltfPbr uniform 调用/帧 | 0 | 0 | 0 |
| gltfPbr uniform 累计字节 | 12000 | 12000 | 12000 |
| GPU upload bytes | 410368 | 410368 | 410368 |
| VRAM total bytes | 43851728 | 43851728 | 43851728 |

纹理槽：`materialCount=15`；`textureSlotHistogram={"0":15}`；`slotEnabledCounts={}`。

### P3 · deferRender / LittlestTokyo

| 指标 | 中位数 | 最小 | 最大 |
| --- | ---: | ---: | ---: |
| CPU frame (ms) | 1.219 | 1.122 | 1.305 |
| GPU total (ms) | 2.136 | 2.097 | 2.444 |
| Drawcalls | 74 | 74 | 74 |
| Cache hit rate | 0 | 0 | 0 |
| 存活变体数 | 8 | 8 | 8 |
| derived size / refs | 150 / 346 | - | - |
| gltfPbr uniform 调用/帧 | 0 | 0 | 0 |
| gltfPbr uniform 累计字节 | 12000 | 12000 | 12000 |
| GPU upload bytes | 410368 | 410368 | 410368 |
| VRAM total bytes | 43851728 | 43851728 | 43851728 |

纹理槽：`materialCount=15`；`textureSlotHistogram={"0":15}`；`slotEnabledCounts={}`。

---

## 3. 结论与后续输入

1. **uniform 不是当前热点**：P1/P2/P3 每帧 `writeUniformBuffer()` 调用数均为 0；累计 15 次 / 12000 B 都发生在初始化阶段。D3=A 的「不做分片上传」有数据支撑。
2. **纹理槽无压力**：所有 LittlestTokyo 场景 15 个 gltfPbr 材质的额外纹理槽均为 0；不存在 16-slot 超限或采样链热点。D4=A 的「只补清单、不改 WGSL」有数据支撑。
3. **变体数量稳定**：P0=5、P1/P2=10、P3=8；两轮 6 窗口内无波动。当前无 LRU 抖动证据，不应仅凭 feature 运行时分支直接跳到 S6-5。
4. **缓存命中率口径提醒**：稳定帧窗口内 `cacheHits/cacheMisses` 均为 0，因此 hitRate=0 表示「窗口内没有 acquire」，不是「缓存命中失败」。不能据此判断缓存差。
5. **GPU 成本排序**：P2 clusteredForward 最重（GPU total 中位 10.635 ms），P1 forward 次之（5.852 ms），P3 defer 较轻（2.136 ms），P0 合成场景 0.101 ms。差异主要来自场景与渲染路径，不作为材质优化收益结论。
6. **S6-5 二次拍板输入**：前测未显示 uniform / 纹理 / 变体抖动热点；若要进入编译期特化，需要另行证明 FS 运行时 feature 分支本身是瓶颈，否则不建议进入。
7. **S6-6 前测基线**：defer 清理前的对照基准为 P3：CPU 1.219 ms、GPU 2.136 ms、drawcall 74、存活变体 8、derived 150/346。S6-6 后须同口径复跑并逐项对比。

---

## 4. 误差区间可用性

- P0/P1/P2/P3 两轮完整流程的 GPU total 区间分别约 0.003 ms、0.341 ms、0.765 ms、0.347 ms。
- 除 P2 外，两轮相对波动均较小；P2 因 GPU 数值取最近一次采样，波动更大，前后对照时应优先看 CPU/drawcall/variant 等窗口字段，GPU 仅作趋势参考。
- 本轮可作为 S6-1「before」基线；S6-5/S6-6 后的「after」必须同机、同浏览器、同 viewport、同采集脚本复跑。
