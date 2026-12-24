import type { Scene } from './scene';
import {
    V_ALL_STATIC_FEATURE_MASK,
    computeSceneLightingFeatureMask,
} from '../material/gltfPbr/variantKey';

/** 场景级 punctual/阴影 feature mask：0 灯时返回 0，IBL 不受影响。 */
export function getSceneLightingFeatureMask(scene: Scene): bigint {
    const lightsManager = scene.lightsManager;
    const lightCount =
        typeof lightsManager?.getLightNumbers === 'function' ? lightsManager.getLightNumbers() : 0;
    const shadowCount =
        typeof lightsManager?.getShadowMapNumber === 'function'
            ? lightsManager.getShadowMapNumber()
            : 0;
    return computeSceneLightingFeatureMask(lightCount > 0, shadowCount > 0);
}

/** defer 全屏 pass：静态 lobe 全部保留，只有运行时光照位按场景裁剪。 */
export function getSceneShaderFeatureMask(scene: Scene): bigint {
    return V_ALL_STATIC_FEATURE_MASK | getSceneLightingFeatureMask(scene);
}

/** 跟踪场景光照位变化，并在变化时重建依赖 shader 变体的绘制命令。 */
export class SceneLightingVariantTracker {
    private lastMask: bigint | undefined = undefined;

    initialize(scene: Scene): void {
        this.lastMask = getSceneLightingFeatureMask(scene);
    }

    sync(scene: Scene): void {
        const mask = getSceneLightingFeatureMask(scene);
        if (this.lastMask !== undefined && mask !== this.lastMask) {
            for (const entity of scene.entityManager.list) {
                entity.clearDC();
                entity.createDrawCommands();
            }
        }
        this.lastMask = mask;
    }
}
