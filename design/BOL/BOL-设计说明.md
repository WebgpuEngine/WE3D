# BOL 设计思路与功能说明

> 定稿：2026-12-17。BOL（Block Offset Length / 块式显存池）是 WE3D 的统一 GPUBuffer 管理底座：把散落的顶点/索引/uniform/storage buffer 收敛到按用途划分的大块中，通过 pointer 做块内寻址，减少 GPUBuffer 数量与显存碎片，并为动态数据提供聚合上传。
> 代码位置：`src/we/core/bufferBlock/`（6 个文件）；唯一公共入口导出见 `src/we/index.ts`。
> 关联文档（本目录）：`./BOL-代码分析与测试.md`（源码机制逐条分析 + 测试覆盖清单 + 测试纪律）。
> 关联文档（S7-P 前置复核）：[S7-P-BOL复核方案.md](../design/WE3D-开发路线图-20261118/s7-gltf-vs-bol/S7-P-BOL复核方案.md)、[S7-P-BOL复核记录.md](../design/WE3D-开发路线图-20261118/s7-gltf-vs-bol/S7-P-BOL复核记录.md)（C1–C6 代码复核 + 5 示例人工复核，结论为 S7 拍板依据）。
> 关联文档（阶段方案）：[S7-工作方案.md](../design/WE3D-开发路线图-20261118/s7-gltf-vs-bol/S7-工作方案.md)（glTF VS buffer 接入 BOL 的定稿方案，D1–D9 已拍板）；技术底稿 `../gltf/gltfTransform/p3-2-gltf-bol-plan.md` §4。

---

## 1. 设计目标与解决的问题

| 痛点（无 BOL） | BOL 的解法 |
| --- | --- |
| 每个 accessor / 每次动态分配都建一个独立 `GPUBuffer`，buffer 数量随模型线性增长 | 按用途建**少量大块**（static / VS / dynamicVS / uniform / storage），块内用 pointer 偏移寻址 |
| 动态数据每帧多次 `queue.writeBuffer`，调用与带宽浪费 | 块内按 `pointerOffsetMap` **聚合连续区间**，一次区间一次写入 |
| 频繁分配/释放造成显存碎片 | `rebuild()` 按 pointer 列表**紧排**，回收碎片 |
| 静态数据 immutable 却仍可能被重复上传 | `static` 块构造时一次性上传，`checkUpdate()` 拒绝后续更新 |

设计原则：
1. **块管理、指针寻址**：GPU 只认「块 buffer + offset + size」，业务只认「pointerID → I_pointerStruct」。
2. **用途分块**：不同 `E_BOLBufferType` 用不同块与 usage flags，避免把 uniform 与顶点混在一块。
3. **静态/动态分流**：static 免更新、dynamic 聚合更新，两条路径互不干扰。
4. **可观测**：`gpuBufferStats` 记录块容量、使用量、上传量、rebuild 次数，供 S0 perf harness 与 spike 报告使用。

---

## 2. 模块架构

```mermaid
graph TB
    subgraph Scene["Scene（场景层）"]
        SC[scene.ts<br/>BPC / MBM 构造]
        MBMM[MBM · MemoryBlockManager<br/>逐帧 bol.update]
    end

    subgraph Core["src/we/core/bufferBlock/（BOL 系统）"]
        BPC[BPC · BlockPointerCoordinator<br/>块集合 / ID / 调度]
        BOL[BlockOffsetLength<br/>单块：分配/释放/重建/聚合更新]
        PTR[Pointers<br/>pointer 生命周期与数据读写]
        BASE[base.ts<br/>枚举 / 容量 / 阈值]
        WBV[WatchableBufferView<br/>带写入监听的 TypedArray 视图]
    end

    subgraph Device["WebGPU"]
        DEV[GPUDevice<br/>createBuffer / queue.writeBuffer]
    end

    subgraph Consumer["消费侧"]
        DC[DrawCommandGenerator<br/>生成 pointer 顶点/索引 entry]
        BDC[BaseDrawCommand<br/>setVertexBuffer / setIndexBuffer]
        GLTF[glTF loader<br/>accessor → GPUBuffer（S7 改为 pointer）]
    end

    SC --> BPC
    SC --> MBMM
    BPC --> BOL
    BPC --> PTR
    BOL --> BASE
    PTR --> WBV
    BOL --> DEV
    PTR --> BPC
    MBMM --> BOL
    GLTF -->|S7: 接入| BPC
    BPC --> DC
    DC --> BDC
    BDC -->|gpuBufferView.buffer/offset/size| DEV
```

职责边界：
- **BPC**：持有 `BOLs`（5 个类型 Map + `all`）、`BOLid` 集合、`lastBOLid`、默认块集合 `[VS, dynamicVS, uniform, storage]`；负责建块、选块（`getBOLsByType`）、删块（`deleteBolByID`）、帧驱动 rebuild 判定。
- **BOL**：单个块。`size{total, used, free, released, lastFree}` + `pointerIdList:Set` + `pointerOffsetMap:Map<offset,id>`；负责块内分配、释放、紧排、聚合区间生成与 `writeBuffer`。
- **Pointers**：全局唯一指针管理器。`pointers:Map<id, I_pointerStruct>` + `pointerID:Set`；负责创建、写入、resize、释放、绑定获取。它**不直接调 GPUDevice**（经 BPC→BOL 间接创建 buffer）。
- **MBM**：`ECSManager<BlockOffsetLength>` 子类，每帧遍历块调 `update(clock)`。

> **`static` 不进 MBM**：`createStaticBolWithData()` 建的块不入 MBM，因此永远不会被 `MBM.update()` 驱动；这与 static 免更新语义一致。

---

## 3. 核心概念与数据结构

### 3.1 块类型与默认常量（`base.ts`）

| 类型 | 默认块容量 | rebuild 阈值 | 默认聚合间距 | 典型用途 |
| --- | --- | --- | --- | --- |
| `static` | 20 MB | 无（不 rebuild） | 无 | glTF 静态顶点/索引（S7 接入）、一次性上传数据 |
| `VS` | 10 MB | 0.3 | 256 KB | 顶点属性动态数据 |
| `dynamicVS` | 10 MB | 0.3 | 64 KB | 频繁更新的顶点数据 |
| `uniform` | 1 MB | 0.2 | 1 KB | uniform 数据（256 对齐） |
| `storage` | 10 MB | 0.1 | 64 KB | storage buffer |

状态机 `E_BOLState`：`open=0 → close=1 → released=2 → rebuilding=3`（`rebuild()` 期间临时置 `rebuilding`，结束复位 `open`）。

### 3.2 pointer 结构（`pointer.ts`）

`I_pointerStruct` 关键字段：

| 字段 | 含义 |
| --- | --- |
| `pointerID` | 全局唯一 ID，从 0 自增 |
| `type / name / viewType` | 块类型 / 名称 / 数据类型（`i8/u8/i16/u16/i32/u32/f32`） |
| `cpuBufferView` | CPU 侧 TypedArray 视图（指向块的 `ArrayBuffer`） |
| `gpuBufferView: { buffer, offset, size }` | **GPU 绑定三元组**，DC 直接消费 |
| `BolID / offset / byteLength` | 所属块 ID / 块内偏移 / 字节长度 |
| `cpuBuffer / gpuBuffer` | 所属块的底层句柄（同一块内所有 pointer 共享） |
| `writeTime / rebuildTime` | 最后写入时间 / 最后重建时间（聚合更新判定用） |
| `owner?` | 归属对象（D7 引用计数 / DC 顶点缓存用） |

`isI_pointerStruct(obj)`：仅判 `'pointerID' in obj`——这是 DC 区分「pointer entry」与「普通 GPUBuffer entry」的运行时依据。

### 3.3 块内布局与寻址

```mermaid
graph LR
    subgraph BOLBlock["BOL 块（如 VS，total=10MB）"]
        direction TB
        H["GPUBuffer（1 个）"]
        P0["pointer#0<br/>offset=0<br/>size=64"]
        P1["pointer#1<br/>offset=64<br/>size=128"]
        P2["pointer#2<br/>offset=192<br/>size=64"]
        FREE["free 区<br/>lastFree=total-256"]
        H --- P0 --- P1 --- P2 --- FREE
    end

    PTRID["pointerID=1"] -->|"pointers.get(1)"| P1
    P1 -->|"gpuBufferView = {buffer, offset:64, size:128}"| BIND["setVertexBuffer(slot, buffer, 64, 128)"]
```

分配：从 `lastOffset` 顺序追加，`allocatePointer(id, byteSize)` 返回 `{pointerID, offset, byteLength, BolID, cpuBuffer, gpuBuffer}`；越界抛 `'BOL size not enough'`。
释放：`releasePointer(id)` 从 `pointerIdList` / `pointerOffsetMap` 移除并更新 `size.released`；**不回收 offset**（靠 rebuild 紧排）。

---

## 4. 关键机制

### 4.1 static：一次性上传、免更新

```mermaid
sequenceDiagram
    participant App as 业务（S7 glTF loader）
    participant BPC
    participant BOL as BlockOffsetLength(static)
    participant DEV as GPUDevice.queue
    participant DC as BaseDrawCommand

    App->>BPC: createStaticBolWithData({type:static, size, data})
    BPC->>BOL: new BlockOffsetLength(params, bpc)
    BOL->>BOL: init(): new ArrayBuffer(size)
    BOL->>DEV: writeBuffer(gpuBuffer, 0, data.buffer)（仅一次）
    BOL->>BPC: 登记 BOLs.all / BOLs.static（不入 MBM）
    App->>BOL: allocatePointer(id, byteSize)（块内分配）
    BOL-->>App: I_pointerInfoInBOL → I_pointerStruct
    Note over BOL,DEV: 后续 checkUpdate() 对 static 恒 false → 永不重写
    DC->>DEV: setVertexBuffer(slot, buffer, offset, size)
```

关键点：
- 初始化数据经 `IV_BOL.data = { buffer: ArrayBuffer, released?: boolean }` 传入，`init()` 一次写全块。
- `data.released` 字段当前**未被使用**（实现与注释有差异，见测试文档 §1.3-A）。
- static 的正确建块路径是 `createBOL(static)` + `allocatePointer`；`pointers.createPointer({type: static})` 会抛错（S7-P 复核 C2 偏差）。

### 4.2 dynamic：聚合更新（写标记 → 区间合并 → 分片上传）

```mermaid
sequenceDiagram
    participant App as 业务写入
    participant P as Pointers
    participant MBM
    participant BOL
    participant DEV as GPUDevice.queue

    App->>P: updatePointerData(pointer, {sourceData}) 或 updatePointerWriteTime(id)
    P->>P: cpuBufferView.set(...)；pointer.writeTime = clock.now
    Note over P: 纯 CPU，不碰 GPU
    MBM->>BOL: update(clock)（每帧）
    alt flagWriteAll = true（如 rebuild 后）
        BOL->>DEV: writeBuffer(gpu, 0, cpuBuffer)（全量一次）
        BOL->>BOL: flagWriteAll = false
    else 常规聚合路径
        BOL->>BOL: generateUpdateOffsetAndLenght(clock)
        Note over BOL: 按 pointerOffsetMap 扫描：writeTime==0 累计 stride；<br/>相邻已写 pointer 合并为 [start,end]；<br/>处理后把 writeTime 清零（幂等）
        loop 每个区间 [start,end]
            BOL->>DEV: writeBuffer(gpu, start, cpu, start, end-start)
            BOL->>BOL: addGpuUpload(end-start)
        end
    end
```

聚合判定的两个阈值：
- `pointer.writeTime == 0`（本帧未写）→ 累计 `strideSize += byteLength`；达 `updateStrideSize` 时切断前面区间，避免上传大片未写数据。
- 已写 pointer 之间偏移跳跃 ≥ `updateStrideSize`（说明中间有被释放的空洞）→ 切断区间。

### 4.3 rebuild：碎片整理

```mermaid
flowchart TD
    A["BPC.update(clock)<br/>遍历 BOLs.all"] --> B{"checkRebuild()?"}
    B -->|"checkUpdate()==false<br/>(static/released/rebuilding/destroy)"| Z[跳过]
    B -->|"released/total >= rebuildPecent"| C["BOL.rebuild()"]
    C --> C1["state = rebuilding；flagWriteAll = true"]
    C1 --> C2["cloneBuffer = cpuBuffer.slice()<br/>（保留原数据）"]
    C2 --> C3["清空 pointerOffsetMap<br/>size.used=0 / free=total / released=0"]
    C3 --> C4["按 pointerIdList 顺序紧排：<br/>copy 数据到新 offset；<br/>updatePointerOffset(id, newOffset)；<br/>重建 offsetMap；更新 lastOffset"]
    C4 --> C5["state = open；incRebuild(size.total)"]
    C5 --> D["下一帧 update：flagWriteAll → 全量 writeBuffer"]
```

触发条件：`released / total >= rebuildPecent`，由 `BPC.update()` 每帧判定；static 块永不触发。rebuild 只紧排**仍存活**的 pointer，已释放的空洞被消除。

### 4.4 pointer 生命周期

```mermaid
stateDiagram-v2
    [*] --> Created: Pointers.createPointer(params, owner?)
    Created --> Writing: allocatePointerBOL → BOL.allocatePointer<br/>建 cpu/gpuBufferView
    Writing --> Writing: updatePointerData（写 CPU 视图 + writeTime）
    Writing --> Resized: resizePointer(id, newSize)<br/>releasePointer(id,true) + createPointer(同ID/owner)
    Resized --> Writing
    Writing --> Released: releasePointer(id)<br/>BOL.releasePointer + 从 pointers 删除
    Released --> [*]
    Writing --> Rebuilt: BOL.rebuild() → updatePointerOffset
    Rebuilt --> Writing
    note right of Released
        释放只更新 BOL.released 计数
        offset 由后续 rebuild 紧排回收
    end note
```

`resizePointer` 是同 ID 重建：`releasePointer(id, true)`（保留 ID 集合）后 `createPointer(params, oldOwner)`，保留 pointerID 与 owner（缺陷 B2/B3 已修）。`id=0` 是合法 ID（缺陷 B2 已修）。

---

## 5. 与渲染链路的集成

```mermaid
flowchart LR
    GEO["几何数据<br/>（glTF accessor / 自定义 Mesh）"] -->|"getOrCreateVertexPointer"| P["Pointers.createPointer"]
    P --> IDX["vertexPointers[lowKey]<br/>按 system.parent 缓存"]
    IDX --> DCG["DrawCommandGenerator<br/>vertexBuffers / indexBuffer = pointer"]
    DCG --> BDC["BaseDrawCommand.doDraw()"]
    BDC -->|"isI_pointerStruct?"| YES["setVertexBuffer(slot,<br/>gpuBufferView.buffer, .offset, .size)"]
    BDC -->|"普通 I_VertexBufferEntry"| NO["setVertexBuffer(slot, buffer, offset, byteSize)"]
    YES --> GPU["GPU 管线"]
    NO --> GPU
```

- 缓存键 `values.system?.parent.vertexPointers[lowKey]`：**每个独立 entity 有独立 parent**，因此大量独立 Mesh 会各自分配 pointer；复用同一 Mesh（如 cloneDemo3D 的 instanceGroups）则不新建 pointer。
- `BaseDrawCommand.ts:181-200`（顶点）与 `:290-304`（索引）直接读 `gpuBufferView.buffer/offset/size`——**绑定层天然支持 pointer**，无需改造。
- S7 待改造的是**上游**：glTF loader 当前走普通 `GPUBuffer` entry，守卫 `isVSGPUBufferBundle` 要求 `buffer instanceof GPUBuffer`（S7-P 复核 C5 偏差）；D3 拍板扩 `buffer` 为 `GPUBuffer | I_pointerStruct` 并放宽守卫。

---

## 6. 统计与可观测性（`gpuBufferStats`）

| 口径 | 方法 | 含义 |
| --- | --- | --- |
| `vram.bolTotal` | `incBol(type, bytes)` / `decBol` | 按块**预分配**总量（S7 D5 显存观察项读此值） |
| `vram.bolByType[]` | 同上 | 按类型的 total/used/free/released（**`used` 当前无赋值点**，见测试文档 §1.3-A） |
| `gpu.uploadBytes / uploadCalls` | `addGpuUpload(bytes)` | 实际上传字节/次数（分片按区间长度累计，缺陷 B6 已修） |
| `gpu.rebuildCount / rebuildBytes` | `incRebuild(bytes)` | rebuild 次数与重写字节 |
| `cpu.writeBytes / writeCalls` | `addCpuWrite(bytes)` | CPU 侧 pointer 写入量 |
| `bufferCount.bol` | `incBol` / `decBol` | BOL 块数量（S7 D5「数量大幅减少」读此值） |

> `scene.ts` 每帧调 `perfHarness?.beginFrame()`（进而清 gpu 计数），故 `rebuildCount` 为**单帧值**；跨帧统计需页面自行累加（BOL e2e 即如此）。

---

## 7. 已知约束与陷阱（源于 S7-P 与测试复核）

1. **static 灌入路径**：`createPointer({type:static})` 抛错；正确路径 `createBOL(static, data)` + `allocatePointer`（C2 偏差）。
2. **glTF 不走 pointer 分支**：需 S7-3 放宽 `isVSGPUBufferBundle` 守卫（C5 偏差）。
3. **已修复的 6 处缺陷 B1–B6**：offset 校验顺序 / `id=0` resize / owner 保留 / dynamicVS 删索引 / writeBuffer size 与 uploadBytes 按区间长度——详见 `./BOL-代码分析与测试.md` §1.3-B（均已修，测试转常规 `it`）。
4. **4 字节对齐**：块 size、pointer byteSize 均按 4 对齐（uniform 按 256）；非对齐值会告警并补齐。
5. **`getBOLsByType` 容量判定**：`sizeOfFourL = byteSize + (4 - byteSize%4)`，对已对齐的 byteSize 多算 4 字节（保守分配，不违反「容量足够」语义）。
6. **`createStaticBolWithData` 的 id**：map key 用新生成 id、BOL 内部 `ID` 仍为传入 `param.id`（留待 S7 按需覆盖）。
7. **`deleteBolByID` 有 pointer 时拒绝**：返回 false 并告警，先释放所有 pointer 才能删块。

---

## 8. 关联文档索引

| 文档 | 作用 |
| --- | --- |
| `./BOL-代码分析与测试.md` | 源码逐条分析、测试编写经验（预测优先纪律）、node/browser/e2e 测试覆盖清单、6 处缺陷修复记录、AGENTS 条款遵守核对 |
| [S7-P-BOL复核方案.md](../design/WE3D-开发路线图-20261118/s7-gltf-vs-bol/S7-P-BOL复核方案.md) | BOL 功能与代码复核前置方案（C1–C6 + 5 示例），拍板前准入关 |
| [S7-P-BOL复核记录.md](../design/WE3D-开发路线图-20261118/s7-gltf-vs-bol/S7-P-BOL复核记录.md) | 复核结论：C2/C5 两处偏差、5 示例客观验证、对 D1/D3 的影响 |
| [S7-工作方案.md](../design/WE3D-开发路线图-20261118/s7-gltf-vs-bol/S7-工作方案.md) | S7「glTF VS buffer BOL 整合」定稿方案（D1–D9 拍板结果、S7-0~S7-5 分步） |
| `../gltf/gltfTransform/p3-2-gltf-bol-plan.md` §4 | BOL 技术底稿（B 阶段 spike → 全量） |
| `../naming/ts-naming-convention.md` | 命名约定（`I_`/`E_`/`V_` 等前缀） |

---

## 9. 进度记录

| 日期 | 事件 |
| --- | --- |
| 2026-12-17 | 基于 S7-P 复核、源码分析与测试实践整理本文档（架构 / 机制 / 生命周期 / 渲染集成 / 统计 / 陷阱），归入新建 `design/BOL/` 目录；`BOL-代码分析与测试.md` 同步迁入 |
