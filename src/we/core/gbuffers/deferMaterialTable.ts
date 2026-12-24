/**
 * S5-3 · defer B+ 的 per-material 参数表与 lobePixel 槽位预算。
 *
 * - material storage buffer：承载 per-material 常量（f32 优先），按 materialId 索引；
 * - entityMaterialId buffer：entityID(GBuffer id) → materialId 的查表数组；
 * - CPU 映射：entityID → materialInstanceId → materialId，支持换代失效与销毁；
 * - slot 预算门禁：常见组合 ≤ 16 槽（lobePixel0），满配标记需 lobePixel1。
 *
 * 命名遵循 design/naming/ts-naming-convention.md：
 * class=DeferMaterialTableManager，interface=I_/IV_，enum=E_，const=V_，size=ST_xxx_Size。
 */

/** st_materialParams 的字节 stride（6 × vec4 = 96B，见 WGSL 契约） */
export const ST_materialParam_Size = 96;
/** 初始容量（materialId 槽数） */
export const V_materialParamCapacity = 256;
/** entityID → materialId 的查表容量；GBuffer id 解出的 nodeID 可能远大于材质槽数。 */
const V_deferEntityCapacity = 1 << 18;
/** lobePixel0 的 8bit 槽位数（1 × rgba32uint = 16 槽） */
export const V_lobePixel0SlotCapacity = 16;
/** 自检探针写入的 featureMaskLow 标记值：非 0，用于证明 GPUBuffer 真的被写过 */
const V_probeFeatureMaskLow = 0x5a3d5a3d;

/** featureMask 位号（S2 冻结，只读）：19–26 */
const V_BIT_ANISOTROPY = 19;
const V_BIT_CLEARCOAT = 20;
const V_BIT_SHEEN = 21;
const V_BIT_IRIDESCENCE = 22;
const V_BIT_SPECULAR = 23;
const V_BIT_IOR = 24;

/** per-material 常量（写入 storage buffer 的字段契约） */
export interface I_DeferMaterialParams {
    featureMaskLow: number;
    featureMaskHigh?: number;
    textureFlags?: number;
    gltfPbrIblIntensity?: number;
    specularColorFactor?: [number, number, number];
    specularWeight?: number;
    ior?: number;
    iorF0?: number;
    compat?: number;
    iridescence?: [number, number, number, number];
    anisotropy?: [number, number];
    clearcoat?: [number, number];
    /** clearcoat 纹理位：bit0=factor, bit1=roughness, bit2=normal。 */
    ccTextureFlags?: number;
    sheenColor?: [number, number, number];
    sheenRoughness?: number;
    /** sheen 纹理位：bit0=color, bit1=roughness。 */
    sheenTextureFlags?: number;
    /** 原 pbr 通道腾出的材质开关，打包进 extraFlags 高 16 位。 */
    acceptLight?: number;
    shadowAccept?: number;
    shadowKind?: number;
    lobeFlags?: number;
    emissiveIntensity?: number;
}

/** 构造输入值 */
export interface IV_DeferMaterialTable {
    device: GPUDevice;
    capacity?: number;
}

/** 单个材质槽的 CPU 记录 */
interface I_MaterialSlot {
    materialInstanceId: string;
    params: I_DeferMaterialParams;
}

/** 映射查表结果 */
export interface I_DeferMaterialLookup {
    materialId: number;
    materialInstanceId: string;
}

/** slot 预算结果 */
export interface I_LobePixelSlotBudget {
    slots: number;
    overBudget: boolean;
    needLobePixel1: boolean;
}

/** S5-3 资源自检诊断（对应 console 自检示例的 11 项检查） */
export interface I_DeferResourceDiagnostics {
    requiredBytesPerSample: number;
    adapterBytesPerSample: number;
    forwardTargets: number;
    forwardBytes: number;
    msaaInfoTargets: number;
    msaaInfoBytes: number;
    lobePixel0: {
        format: GPUTextureFormat;
        width: number;
        height: number;
        usage: number;
    } | null;
    lobePixel0NonZeroWords: number;
    materialTable: {
        capacity: number;
        stride: number;
        bufferBytes: number;
        version: number;
        versionAfterUpdate: number;
        registered: number;
        lookupOk: boolean;
        gpuReadback?: {
            entity0MaterialId: number;
            entity0FeatureMaskLow: number;
            cpuMaterialId: number;
            cpuFeatureMaskLow: number;
            matchesCPU: boolean;
        };
    };
    deferBindings: {
        groupCount: number;
        idBinding: number;
        lobePixelBinding: number;
        materialStorageGroup: number;
        iblGroup: number;
    };
    slotBudget: { combo: string; slots: number; overBudget: boolean }[];
    expectedStride: number;
    lobePixel0SlotCapacity: number;
    lobePixel0Name: string;
    forwardTargetNames: string[];
}

/** 固定的 featureMask 组合名 → 位集合（lobePixel 扩展 §4.2） */
export const V_lobePixelBudgetCombos: Record<string, number[]> = {
    base: [],
    clearcoat: [V_BIT_CLEARCOAT],
    sheen: [V_BIT_SHEEN],
    'specular+ior': [V_BIT_SPECULAR, V_BIT_IOR],
    'cc+sheen': [V_BIT_CLEARCOAT, V_BIT_SHEEN],
    'spec+cc+sheen': [V_BIT_SPECULAR, V_BIT_CLEARCOAT, V_BIT_SHEEN],
    'aniso+cc+sheen': [V_BIT_ANISOTROPY, V_BIT_CLEARCOAT, V_BIT_SHEEN],
    full: [
        V_BIT_SPECULAR,
        V_BIT_IOR,
        V_BIT_IRIDESCENCE,
        V_BIT_ANISOTROPY,
        V_BIT_CLEARCOAT,
        V_BIT_SHEEN,
    ],
};

/** 单个 feature 的槽位需求（lobePixel 扩展 §4.1） */
function slotOfBit(bit: number): number {
    // specular 的 specTex.a + specColorTex.rgb 共 4 槽；ior 是 per-material 常量，不占逐像素槽。
    if (bit === V_BIT_SPECULAR) return 4;
    if (bit === V_BIT_IOR) return 0;
    if (bit === V_BIT_CLEARCOAT || bit === V_BIT_SHEEN) return 4;
    if (bit === V_BIT_ANISOTROPY) return 5; // aniso frame 4~5，按上界保守计
    if (bit === V_BIT_IRIDESCENCE) return 2;
    return 0;
}

function hasFeature(maskLow: number, maskHigh: number, bit: number): boolean {
    if (bit < 32) return (maskLow & (1 << bit)) !== 0;
    return (maskHigh & (1 << (bit - 32))) !== 0;
}

/** 按 featureMask 计算 lobePixel 槽位；>16 标记超预算（需 lobePixel1） */
export function computeDeferLobePixelSlots(maskLow: number, maskHigh = 0): I_LobePixelSlotBudget {
    let slots = 0;
    for (const bit of [
        V_BIT_SPECULAR,
        V_BIT_IOR,
        V_BIT_IRIDESCENCE,
        V_BIT_ANISOTROPY,
        V_BIT_CLEARCOAT,
        V_BIT_SHEEN,
    ]) {
        if (hasFeature(maskLow, maskHigh, bit)) slots += slotOfBit(bit);
    }
    const overBudget = slots > V_lobePixel0SlotCapacity;
    return { slots, overBudget, needLobePixel1: overBudget };
}

/** 把 per-material 常量写入 96B 布局（vec4 对齐） */
function writeMaterialParams(view: DataView, base: number, p: I_DeferMaterialParams): void {
    const maskLow = p.featureMaskLow >>> 0;
    const maskHigh = (p.featureMaskHigh ?? 0) >>> 0;
    const flags = (p.textureFlags ?? 0) >>> 0;
    // slot0: featureMask.xy + textureFlags + iblIntensity
    view.setUint32(base + 0, maskLow, true);
    view.setUint32(base + 4, maskHigh, true);
    view.setUint32(base + 8, flags, true);
    view.setFloat32(base + 12, p.gltfPbrIblIntensity ?? 1, true);
    // slot1: specularColorFactor.rgb + specularWeight
    const scf = p.specularColorFactor ?? [1, 1, 1];
    view.setFloat32(base + 16, scf[0], true);
    view.setFloat32(base + 20, scf[1], true);
    view.setFloat32(base + 24, scf[2], true);
    view.setFloat32(base + 28, p.specularWeight ?? 1, true);
    // slot2: ior / iorF0 / compat / pad
    view.setFloat32(base + 32, p.ior ?? 1.5, true);
    view.setFloat32(base + 36, p.iorF0 ?? 0.04, true);
    view.setFloat32(base + 40, p.compat ?? 0, true);
    // extraFlags：低 16 位 lobe 纹理位；高 16 位为从 pbr 通道迁出的材质开关。
    const lowFlags = ((p.ccTextureFlags ?? 0) & 0xff) | (((p.sheenTextureFlags ?? 0) & 0xff) << 8);
    const emissiveBits = Math.min(
        31,
        Math.max(0, Math.round(((p.emissiveIntensity ?? 1) * 255) / 8)),
    );
    const highFlags =
        ((p.acceptLight ?? 1) & 1) |
        (((p.shadowAccept ?? 1) & 1) << 1) |
        (((p.shadowKind ?? 0) & 7) << 2) |
        (((p.lobeFlags ?? 0) & 0x3f) << 5) |
        ((emissiveBits & 0x1f) << 11);
    const extraFlags = (lowFlags | (highFlags << 16)) >>> 0;
    view.setUint32(base + 44, extraFlags, true);
    // slot3: iridescence factor/ior/thicknessMin/thicknessMax
    const irid = p.iridescence ?? [0, 1.3, 100, 400];
    for (let i = 0; i < 4; i++) view.setFloat32(base + 48 + i * 4, irid[i], true);
    // slot4: anisotropy strength/rotation + clearcoat factor/roughness
    const aniso = p.anisotropy ?? [0, 0];
    const cc = p.clearcoat ?? [0, 0];
    view.setFloat32(base + 64, aniso[0], true);
    view.setFloat32(base + 68, aniso[1], true);
    view.setFloat32(base + 72, cc[0], true);
    view.setFloat32(base + 76, cc[1], true);
    // slot5: sheenColor.rgb + sheenRoughness
    const sheen = p.sheenColor ?? [0, 0, 0];
    view.setFloat32(base + 80, sheen[0], true);
    view.setFloat32(base + 84, sheen[1], true);
    view.setFloat32(base + 88, sheen[2], true);
    view.setFloat32(base + 92, p.sheenRoughness ?? 0, true);
}

/**
 * defer material 参数表管理器。
 * 暴露两个 storage buffer（供 group2 binding0/1 绑定）与 CPU 映射/版本。
 */
export class DeferMaterialTableManager {
    private readonly device: GPUDevice;
    private capacity: number;
    private materialBuffer!: GPUBuffer;
    private entityMaterialIdBuffer!: GPUBuffer;
    private cpuMaterial: ArrayBuffer;
    private cpuEntity: Uint32Array;
    private readonly slots: I_MaterialSlot[] = [];
    private readonly entityToSlot = new Map<number, number>();
    private readonly instanceToSlot = new Map<string, number>();
    /** GPU 读回探针结果（map 复核 entityID → materialId 与 featureMask） */
    gpuReadback?: {
        entity0MaterialId: number;
        entity0FeatureMaskLow: number;
        matchesCPU: boolean;
    };
    /** 任意参数变化自增；DeferDrawCommandGenerator 以它为缓存键 */
    version = 1;

    constructor(input: IV_DeferMaterialTable) {
        this.device = input.device;
        this.capacity = input.capacity ?? V_materialParamCapacity;
        this.cpuMaterial = new ArrayBuffer(this.capacity * ST_materialParam_Size);
        this.cpuEntity = new Uint32Array(V_deferEntityCapacity);
        this.createBuffers();
    }

    private createBuffers(): void {
        this.materialBuffer = this.device.createBuffer({
            label: 'DeferMaterialParams',
            size: this.cpuMaterial.byteLength,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
        });
        this.entityMaterialIdBuffer = this.device.createBuffer({
            label: 'DeferEntityMaterialId',
            size: this.cpuEntity.byteLength,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
        });
        this.device.queue.writeBuffer(this.materialBuffer, 0, this.cpuMaterial);
        this.device.queue.writeBuffer(this.entityMaterialIdBuffer, 0, this.cpuEntity);
    }

    /** 供 group2 绑定的 storage buffer */
    getMaterialBuffer(): GPUBuffer {
        return this.materialBuffer;
    }

    /** entityID → materialId 的查表 buffer */
    getEntityMaterialIdBuffer(): GPUBuffer {
        return this.entityMaterialIdBuffer;
    }

    getCapacity(): number {
        return this.capacity;
    }

    getStride(): number {
        return ST_materialParam_Size;
    }

    getBufferBytes(): number {
        return this.materialBuffer.size;
    }

    getRegisteredCount(): number {
        return this.slots.length;
    }

    /** S6-3：读取已登记材质的 IBL 强度（slot0 byte 12），供同源数值断言。 */
    getMaterialIblIntensity(materialInstanceId: string): number | undefined {
        const materialId = this.instanceToSlot.get(materialInstanceId);
        if (materialId === undefined) return undefined;
        return new DataView(this.cpuMaterial).getFloat32(
            materialId * ST_materialParam_Size + 12,
            true,
        );
    }

    /** 登记实体所用材质并返回 materialId；同 materialInstanceId 复用槽位 */
    registerMaterial(
        entityID: number,
        materialInstanceId: string,
        params: I_DeferMaterialParams,
    ): number {
        const existingInstance = this.instanceToSlot.get(materialInstanceId);
        const materialId =
            existingInstance !== undefined
                ? existingInstance
                : this.allocateSlot(materialInstanceId, params);
        this.entityToSlot.set(entityID, materialId);
        this.cpuEntity[entityID] = materialId;
        this.device.queue.writeBuffer(
            this.entityMaterialIdBuffer,
            entityID * Uint32Array.BYTES_PER_ELEMENT,
            this.cpuEntity,
            entityID,
            1,
        );
        this.version++;
        return materialId;
    }

    private allocateSlot(materialInstanceId: string, params: I_DeferMaterialParams): number {
        if (this.slots.length >= this.capacity) this.grow();
        const materialId = this.slots.length;
        this.slots.push({ materialInstanceId, params });
        this.instanceToSlot.set(materialInstanceId, materialId);
        this.writeSlot(materialId);
        return materialId;
    }

    private writeSlot(materialId: number): void {
        const slot = this.slots[materialId];
        if (!slot) return;
        const view = new DataView(this.cpuMaterial);
        writeMaterialParams(view, materialId * ST_materialParam_Size, slot.params);
        this.device.queue.writeBuffer(
            this.materialBuffer,
            materialId * ST_materialParam_Size,
            this.cpuMaterial,
            materialId * ST_materialParam_Size,
            ST_materialParam_Size,
        );
    }

    /** 更新材质常量并自增 version（触发 bindGroup 缓存失效） */
    updateMaterial(materialId: number, params: I_DeferMaterialParams): void {
        const slot = this.slots[materialId];
        if (!slot) return;
        slot.params = params;
        this.writeSlot(materialId);
        this.version++;
    }

    /** entityID → materialId 查表（只读探测） */
    lookupEntity(entityID: number): I_DeferMaterialLookup | undefined {
        const materialId = this.entityToSlot.get(entityID);
        if (materialId === undefined) return undefined;
        return { materialId, materialInstanceId: this.slots[materialId].materialInstanceId };
    }

    /** 诊断用：读取指定材质槽的 CPU 参数（不做 GPU 回读）。 */
    getParams(materialId: number): I_DeferMaterialParams | undefined {
        return this.slots[materialId]?.params;
    }

    private grow(): void {
        const nextCapacity = Math.max(1, this.capacity * 2);
        const nextCpu = new ArrayBuffer(nextCapacity * ST_materialParam_Size);
        new Uint8Array(nextCpu).set(new Uint8Array(this.cpuMaterial));
        const nextEntity = new Uint32Array(V_deferEntityCapacity);
        nextEntity.set(this.cpuEntity);
        this.materialBuffer.destroy();
        this.entityMaterialIdBuffer.destroy();
        this.capacity = nextCapacity;
        this.cpuMaterial = nextCpu;
        this.cpuEntity = nextEntity;
        this.createBuffers();
        this.version++;
    }

    /**
     * 资源自检探针：登记一个探针材质 → 更新一次 → 查表，返回真实观测值。
     * 幂等登记（不重复占用 materialId）；update 每次自增 version，供诊断判定换代失效。
     */
    probe(): { lookupOk: boolean; versionBefore: number; versionAfter: number } {
        const probeInstanceId = 'S5-3-probe-material';
        let existing = this.lookupEntity(0);
        if (!existing) {
            // 先占 0 号槽作哨兵，使探针 entity0 指向非零 materialId，
            // 避免 map 读回的 0 与「缓冲区从未写过」混淆。
            if (this.getRegisteredCount() === 0) {
                this.allocateSlot('S5-3-sentinel-material', { featureMaskLow: 0 });
            }
            this.registerMaterial(0, probeInstanceId, { featureMaskLow: V_probeFeatureMaskLow });
            existing = this.lookupEntity(0);
        }
        const versionBefore = this.version;
        this.updateMaterial(existing!.materialId, { featureMaskLow: V_probeFeatureMaskLow });
        const after = this.lookupEntity(0);
        return {
            lookupOk: !!after && after.materialId === existing!.materialId,
            versionBefore,
            versionAfter: this.version,
        };
    }

    /**
     * 通过 copyBufferToBuffer + mapAsync 读回 GPUBuffer 中的映射与 featureMask，
     * 与 CPU 侧 probe 期望值逐项比对。供 console 自检示例 / browser test 复核。
     */
    async readbackProbe(): Promise<{
        entity0MaterialId: number;
        entity0FeatureMaskLow: number;
        cpuMaterialId: number;
        cpuFeatureMaskLow: number;
        matchesCPU: boolean;
    }> {
        const cpu = this.lookupEntity(0);
        const staging = this.device.createBuffer({
            label: 'DeferMaterialTableReadback',
            size: Math.max(4, ST_materialParam_Size),
            usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
        });
        try {
            const encoder = this.device.createCommandEncoder();
            encoder.copyBufferToBuffer(this.entityMaterialIdBuffer, 0, staging, 0, 4);
            this.device.queue.submit([encoder.finish()]);
            await staging.mapAsync(GPUMapMode.READ);
            const entity0MaterialId = new Uint32Array(staging.getMappedRange().slice(0, 4))[0];
            staging.unmap();

            const materialSlotOffset = (cpu?.materialId ?? 0) * ST_materialParam_Size;
            const encoder2 = this.device.createCommandEncoder();
            encoder2.copyBufferToBuffer(
                this.materialBuffer,
                materialSlotOffset,
                staging,
                0,
                ST_materialParam_Size,
            );
            this.device.queue.submit([encoder2.finish()]);
            await staging.mapAsync(GPUMapMode.READ);
            const entity0FeatureMaskLow = new Uint32Array(staging.getMappedRange().slice(0, 4))[0];

            const cpuMaterialId = cpu?.materialId ?? -1;
            const cpuFeatureMaskLow = cpu
                ? this.slots[cpu.materialId].params.featureMaskLow >>> 0
                : -1;
            const matchesCPU =
                entity0MaterialId === cpuMaterialId && entity0FeatureMaskLow === cpuFeatureMaskLow;
            this.gpuReadback = {
                entity0MaterialId,
                entity0FeatureMaskLow,
                matchesCPU,
            };
            return {
                entity0MaterialId,
                entity0FeatureMaskLow,
                cpuMaterialId,
                cpuFeatureMaskLow,
                matchesCPU,
            };
        } finally {
            staging.unmap();
            staging.destroy();
        }
    }

    /** 销毁全部 GPU 资源（换代/释放时调用） */
    destroy(): void {
        this.materialBuffer.destroy();
        this.entityMaterialIdBuffer.destroy();
    }
}
