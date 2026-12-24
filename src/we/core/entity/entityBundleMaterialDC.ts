import { E_renderForDC } from '../base/coreDefine';
import type { DrawCommand } from '../command/DrawCommand';
import type { IV_DC } from '../command/DrawCommandGenerator';
import type { I_DeferMaterialParams } from '../gbuffers/deferMaterialTable';
import { E_materialTypeForBindGroup, type I_materialBundleOutput } from '../material/base';
import { GltfPBRMaterial } from '../material/gltfPbr/GltfPBRMaterial';
import { getDeferMaterialTable } from '../scene/sceneDeferDiagnostics';
import { E_entityType } from './base';
import type { EntityBundleMaterial } from './entityBundleMaterial';

/** st_materialParams.textureFlags 高位：标记该槽为 gltfPbr，供 defer 全屏 pass 分派。 */
const V_deferGltfPbrFlag = 0x80000000;

/**
 * S5-5：把 gltfPbr 的 per-material 常量登记进 defer 材质表。
 * 仅 defer 不透明 pass 登记；legacy 材质保持 materialId=0，走原 calcLightAndShadow。
 */
function registerDeferGltfPbrMaterial(
    scope: EntityBundleMaterial,
    renderType: E_renderForDC,
    bundle: I_bundleForInputValueOfDC,
): void {
    if (
        renderType !== E_renderForDC.camera ||
        bundle.fs?.materialType !== E_materialTypeForBindGroup.opacityDefer
    ) {
        return;
    }
    const material = scope._material;
    if (!(material instanceof GltfPBRMaterial)) {
        return;
    }
    if (!material.uniformArrayBufferViews) {
        material.createUniformPointer();
    }
    const views = material.uniformArrayBufferViews;
    const lowFlags = Math.round(views.specularIor[3]) | Math.round(views.clearcoat[3]);
    const textureFlags =
        (V_deferGltfPbrFlag |
            (lowFlags & 0x7fffffff) |
            views.sheenFlags[0] |
            views.iridescenceFlags[0]) >>>
        0;
    const params: I_DeferMaterialParams = {
        featureMaskLow: views.featureMaskLow[0],
        featureMaskHigh: views.featureMaskHigh[0],
        textureFlags,
        gltfPbrIblIntensity: views.transmission[1],
        specularColorFactor: [
            views.specularColor[0],
            views.specularColor[1],
            views.specularColor[2],
        ],
        specularWeight: views.specularIor[0],
        ior: views.specularIor[1],
        iorF0: 0.04,
        compat: views.specularIor[2],
        iridescence: [
            views.iridescence[0],
            views.iridescence[1],
            views.iridescence[2],
            views.iridescence[3],
        ],
        anisotropy: [views.anisotropy[0], views.anisotropy[1]],
        clearcoat: [views.clearcoat[0], views.clearcoat[1]],
        ccTextureFlags: Math.round(views.clearcoat[3]),
        sheenColor: [views.sheen[0], views.sheen[1], views.sheen[2]],
        sheenRoughness: views.sheen[3],
        sheenTextureFlags: views.sheenFlags[0],
        acceptLight: 1,
        shadowAccept: 1,
        shadowKind: 0,
        lobeFlags: (views.featureMaskLow[0] >>> 19) & 0x3f,
        emissiveIntensity: views.emissiveFactor[3],
    };
    const table = getDeferMaterialTable(scope.scene);
    const nodes = scope.outSideInstance;
    if (nodes.length === 0) {
        // 未挂节点的 gltfPbr mesh（直接 scene.add）兜底：沿用自身 ID。
        table.registerMaterial(scope.ID, material.UUID, params);
    } else {
        // GBuffer id 解出的 nodeID 是外部实例（NodeObject）ID，而非 mesh 实体自身 scope.ID；
        // 材质表必须按 nodeID 索引，否则 defer 光照阶段查不到 → 落到哨兵 materialId=0（featureMask=0）。
        for (const node of nodes) {
            table.registerMaterial(node.ID, material.UUID, params);
        }
    }
}

/**
 * mesh 生成DrawCommand的input value
 * 1、透明材质的entity使用
 * 2、shadowmap的entity使用
 * @param type 渲染类型
 * @param UUID camera UUID or light merge UUID
 * @param vsBundle 实体的uniform和shader模板
 * @param vsOnly 是否只渲染顶点
 * @returns IV_DrawCommand
 */
export interface I_bundleForInputValueOfDC {
    vs: {
        code: string;
        entryPoint?: string;
    };
    fs?: I_materialBundleOutput;
    // fs?: {
    //     materialType: E_materialTypeForBindGroup,
    //     code: string,
    //     entryPoint?: string,
    //     aliasName: string,
    // }
}

/**
 * 第 3 期巨型文件拆分（C4）：从 EntityBundleMaterial.generateInputValueOfDC 抽出。
 * 无 this 依赖，全部经 scope 访问；函数体逐字搬移，IV_DC 构造内容不变。
 * scope 用 import type 引入主类，编译后擦除，避免运行时循环依赖。
 */
export function generateInputValueOfDC(
    scope: EntityBundleMaterial,
    renderType: E_renderForDC,
    bundle: I_bundleForInputValueOfDC,
    vsOnly: boolean = false,
): IV_DC {
    // if (scope.boundingBox == undefined)
    //     scope.generateBoxAndSphere();
    let boundingBoxMaxSize = scope.getBoundingBoxMaxSize(); //生成 shader 中的cubeVecUV使用
    if (boundingBoxMaxSize === 0) boundingBoxMaxSize = 1;

    let fragment = undefined;
    if (bundle.fs) {
        fragment = {
            code: bundle.fs.code,
            entryPoint: bundle.fs.entryPoint || 'fs',
            aliasName: bundle.fs.aliasName,
            variantKey: bundle.fs.variantKey,
        };
    }
    const valueDC: IV_DC = {
        label: `${scope.kind} ${scope.Name || scope.ID}`,
        data: {
            vertices: scope.attributes.vertices,
            vertexStepMode: scope.attributes.vertexStepMode,
            indices: scope.attributes.indices,
            // uniforms,
        },
        render: {
            vertex: {
                code: bundle.vs.code,
                entryPoint: bundle.vs.entryPoint || 'vs',
                constants: {
                    boundingBoxMaxSize: boundingBoxMaxSize,
                },
            },
            fragment,
            // drawMode: (UUID: string, kind: E_renderForDC) => { return scope.getDrawModeArrayOfInstances(UUID, kind) },
            primitive: scope._primitive,
        },
        system: {
            // UUID: scope.UUID,
            type: renderType,
            parent: scope,
        },
        IDS: {
            UUID: scope.UUID,
            ID: scope.ID,
            renderID: scope.ID,
        },
    };
    if (bundle.fs) {
        valueDC.system!.material = {
            owner: scope._material,
            type: bundle.fs.materialType,
        };
        registerDeferGltfPbrMaterial(scope, renderType, bundle);
    }
    if (scope._dynamicAttribute) {
        valueDC.dynamic = {
            vs: true,
        };
    }
    // // 如果是动态材质，需要在DrawCommand中添加dynamic属性,并每帧重新生成bind group
    // if (bundle.fsBundle && bundle.fsBundle.shaderTemplateFinal.material?.dynamic === true) {
    //     if (valueDC.dynamic == undefined)
    //         valueDC.dynamic = { fs: true };
    //     else
    //         valueDC.dynamic.fs = true;
    // }
    if (scope.inputValues.primitive) {
        valueDC.render.primitive = scope.inputValues.primitive;
    } else {
        if (scope.kind == E_entityType.lines) {
            valueDC.render.primitive!.topology = 'line-list';
        }
    }

    if (vsOnly) {
        delete valueDC.render.fragment;
        valueDC.label += ' vsOnly';
    }
    return valueDC;
}

/**
 * C5：生成 DrawCommand 并回传 derived 释放凭证到 entity 自身（ticket 生命周期闭环）。
 * DCG 在 acquire shaderModules/pipelines 时把 ticket 收集到 valueDC.releaseTickets，
 * 此处取走后 track 到 scope 自身（RootGPU._tickets），destroy 时统一 requestRelease；
 * 取走后置空，清理临时出参，避免外部后续误读。
 */
export function generateDrawCommandAndTrack(
    scope: EntityBundleMaterial,
    valueDC: IV_DC,
): DrawCommand {
    valueDC.releaseTickets = [];
    const dc = scope.DCG.generateDrawCommand(valueDC) as DrawCommand;
    const tickets = valueDC.releaseTickets;
    if (tickets && tickets.length > 0) {
        for (const ticket of tickets) {
            scope.track(ticket);
        }
    }
    valueDC.releaseTickets = undefined;
    return dc;
}
