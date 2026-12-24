import type { GLTF } from '@gltf-transform/core';
import type { NodeObject } from '../../core/organization/nodeObject';

/**
 * S9-1-a · glTF 节点扩展消费点（RFC-04 §2.3 / S9-1 D1=A）。
 *
 * 读取 node.extensions 中的节点类扩展并写入 NodeObject：
 * - `KHR_node_visibility.visible` → `target.Enable`（递归隐藏，对齐规范）。
 * - `KHR_node_hoverability.hoverable` → `target.hoverable`（仅数据落点，不接交互链）。
 * - `KHR_node_selectability.selectable` → `target.selectable`（同上）。
 *
 * 只接受显式 boolean，字段缺失 / 非 boolean / 无 extensions 时不改动目标，保持保守。
 * 使用 `import type` 避免运行时依赖 NodeObject（其导入链含 WebGPU 全局），便于 node 单测。
 */
export function applyGltfNodeExtensions(node: GLTF.INode, target: NodeObject): void {
    const extensions = node.extensions;
    if (!extensions) return;

    const visibility = extensions['KHR_node_visibility'];
    if (visibility && typeof visibility === 'object') {
        const visible = (visibility as Record<string, unknown>).visible;
        if (typeof visible === 'boolean') {
            target.Enable = visible;
        }
    }

    const hoverability = extensions['KHR_node_hoverability'];
    if (hoverability && typeof hoverability === 'object') {
        const hoverable = (hoverability as Record<string, unknown>).hoverable;
        if (typeof hoverable === 'boolean') {
            target.hoverable = hoverable;
        }
    }

    const selectability = extensions['KHR_node_selectability'];
    if (selectability && typeof selectability === 'object') {
        const selectable = (selectability as Record<string, unknown>).selectable;
        if (typeof selectable === 'boolean') {
            target.selectable = selectable;
        }
    }
}
