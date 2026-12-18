import type { NodeObject } from '../organization/nodeObject';
import { frameStats } from '../profile/frameStats';
import { E_BvhVisibleChannel } from './bvhTypes';

/**
 * S8-2 · 相机可见性查表（纯逻辑，供 BaseCamera 委托）。
 * - default / transparent 通道：保守恒可见，保持旧行为；
 * - opaque 通道：按当前帧 bundle 判定并记 visible/culled 计数。
 */
export function isVisibleInBvh(
    node: NodeObject,
    channel: E_BvhVisibleChannel,
    visibleNodes?: Set<NodeObject>,
): boolean {
    if (channel !== E_BvhVisibleChannel.opaque || !visibleNodes) return true;
    const visible = visibleNodes.has(node);
    if (visible) frameStats.incVisible();
    else frameStats.incCulled();
    return visible;
}
