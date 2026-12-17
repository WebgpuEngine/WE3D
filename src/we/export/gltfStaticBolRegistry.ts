/**
 * S7-4 · glTF static BOL/pointer 共享注册表（非公共 API）。
 *
 * 同一 scene 中相同资源 key 的 glTF 静态数据只建一套 BOL/pointer；
 * owner 通过 Set 登记，最后一个 owner 释放时才真正 releasePointer + deleteBolByID。
 */
import type { BlockPointerCoordinator } from '../core/bufferBlock/BPC';
import type { I_pointerStruct, Pointers } from '../core/bufferBlock/pointer';
import type { I_GltfStaticEntry } from './gltfStaticBol';

export interface I_GltfStaticBolResource {
    key: string;
    bolId: number;
    entries: Map<string, I_GltfStaticEntry>;
    pointers: Map<string, I_pointerStruct>;
    owners: Set<object>;
}

export type T_GltfStaticBolFactory = () => Omit<I_GltfStaticBolResource, 'key' | 'owners'>;

export class GltfStaticBolRegistry {
    private resources = new Map<string, I_GltfStaticBolResource>();

    constructor(
        private readonly bpc: BlockPointerCoordinator,
        private readonly pointers: Pointers,
    ) {}

    acquire(key: string, owner: object, factory: T_GltfStaticBolFactory): I_GltfStaticBolResource {
        const existing = this.resources.get(key);
        if (existing) {
            existing.owners.add(owner);
            return existing;
        }
        const created = factory();
        const resource: I_GltfStaticBolResource = {
            key,
            ...created,
            owners: new Set([owner]),
        };
        this.resources.set(key, resource);
        return resource;
    }

    release(key: string, owner: object): boolean {
        const resource = this.resources.get(key);
        if (!resource || !resource.owners.has(owner)) return false;
        resource.owners.delete(owner);
        if (resource.owners.size > 0) return false;

        for (const pointer of resource.pointers.values()) {
            this.pointers.releasePointer(pointer.pointerID);
        }
        this.bpc.deleteBolByID(resource.bolId);
        this.resources.delete(key);
        return true;
    }

    get(key: string): I_GltfStaticBolResource | undefined {
        return this.resources.get(key);
    }

    get size(): number {
        return this.resources.size;
    }
}
