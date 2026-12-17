import { describe, expect, it } from 'vitest';
import type { BlockPointerCoordinator } from '../core/bufferBlock/BPC';
import type { I_pointerStruct, Pointers } from '../core/bufferBlock/pointer';
import { GltfStaticBolRegistry, type T_GltfStaticBolFactory } from './gltfStaticBolRegistry';

function makeHarness() {
    const releasedPointers: number[] = [];
    const deletedBols: number[] = [];
    const pointers = {
        releasePointer: (id: number) => {
            releasedPointers.push(id);
            return true;
        },
    } as unknown as Pointers;
    const bpc = {
        deleteBolByID: (id: number) => {
            deletedBols.push(id);
            return true;
        },
    } as unknown as BlockPointerCoordinator;
    return {
        registry: new GltfStaticBolRegistry(bpc, pointers),
        releasedPointers,
        deletedBols,
    };
}

function makePointer(id: number): I_pointerStruct {
    return { pointerID: id } as unknown as I_pointerStruct;
}

function makeFactory(factoryCalls: number[]): T_GltfStaticBolFactory {
    return () => {
        factoryCalls.push(1);
        return {
            bolId: 77,
            entries: new Map([['0:vertex', { offset: 0, byteLength: 16 }]]),
            pointers: new Map([['0:vertex', makePointer(301)]]),
        };
    };
}

describe('S7-4 · GltfStaticBolRegistry', () => {
    it('同 owner 重复 acquire 幂等，不同 owner 共享同一资源', () => {
        const { registry } = makeHarness();
        const factoryCalls: number[] = [];
        const factory = makeFactory(factoryCalls);
        const ownerA = { name: 'a' };
        const ownerB = { name: 'b' };

        const first = registry.acquire('fox.glb|vertex', ownerA, factory);
        const again = registry.acquire('fox.glb|vertex', ownerA, factory);
        const shared = registry.acquire('fox.glb|vertex', ownerB, factory);

        expect(factoryCalls).toHaveLength(1);
        expect(again).toBe(first);
        expect(shared).toBe(first);
        expect(first.owners.has(ownerA)).toBe(true);
        expect(first.owners.has(ownerB)).toBe(true);
        expect(registry.size).toBe(1);
    });

    it('部分 release 不释放资源，最后 release 才释放并幂等', () => {
        const { registry, releasedPointers, deletedBols } = makeHarness();
        const factory = makeFactory([]);
        const ownerA = { name: 'a' };
        const ownerB = { name: 'b' };
        registry.acquire('fox.glb|vertex', ownerA, factory);
        registry.acquire('fox.glb|vertex', ownerB, factory);

        expect(registry.release('fox.glb|vertex', ownerA)).toBe(false);
        expect(releasedPointers).toEqual([]);
        expect(deletedBols).toEqual([]);
        expect(registry.get('fox.glb|vertex')?.owners.has(ownerB)).toBe(true);

        expect(registry.release('fox.glb|vertex', ownerB)).toBe(true);
        expect(releasedPointers).toEqual([301]);
        expect(deletedBols).toEqual([77]);
        expect(registry.get('fox.glb|vertex')).toBeUndefined();
        expect(registry.size).toBe(0);

        expect(registry.release('fox.glb|vertex', ownerB)).toBe(false);
        expect(releasedPointers).toEqual([301]);
        expect(deletedBols).toEqual([77]);
    });
});
