import { describe, it, expect } from 'vitest';
import { generateBox3ByArrayBox3s, type Box3 } from './Box';

describe('generateBox3ByArrayBox3s · S8-1-P 聚合不污染输入', () => {
    it('聚合结果正确，且不修改 Box3s[0]（引用污染回归）', () => {
        const first: Box3 = { min: [-1, -1, -1], max: [1, 1, 1] };
        const second: Box3 = { min: [5, 0, -3], max: [8, 4, 2] };
        const boxes = [first, second];

        const result = generateBox3ByArrayBox3s(boxes);

        expect(result.min).toEqual([-1, -1, -3]);
        expect(result.max).toEqual([8, 4, 2]);
        // 修复前：box = Box3s[0] 引用赋值，first 会被放大到整个场景范围
        expect(first.min).toEqual([-1, -1, -1]);
        expect(first.max).toEqual([1, 1, 1]);
        // 返回值不得与任一输入共享引用
        expect(result).not.toBe(first);
        expect(result).not.toBe(second);
        expect(result.min).not.toBe(first.min);
        expect(result.max).not.toBe(first.max);
    });

    it('空数组返回退化盒', () => {
        expect(generateBox3ByArrayBox3s([])).toEqual({ min: [0, 0, 0], max: [0, 0, 0] });
    });

    it('单盒时返回值是输入盒的拷贝（值相等但引用不同）', () => {
        const only: Box3 = { min: [2, 3, 4], max: [5, 6, 7] };
        const result = generateBox3ByArrayBox3s([only]);

        expect(result).toEqual(only);
        expect(result).not.toBe(only);
    });
});
