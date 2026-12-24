import { describe, it, expect, beforeEach } from 'vitest';
import { ShaderRegister } from './shaderRegister';
import { WGSL_Include } from './include';

describe('ShaderRegister shader 合成', () => {
    let sr: ShaderRegister;

    beforeEach(() => {
        sr = new ShaderRegister();
    });

    describe('构造与别名注册', () => {
        it('注册 entity 与 material 别名', () => {
            expect(sr._aliasShaderCode.has('entity.mesh')).toBe(true);
            expect(sr._aliasShaderCode.has('entity.morphTarget')).toBe(true);
            expect(sr._aliasShaderCode.has('material.pbr.forward')).toBe(true);
            expect(sr._aliasShaderCode.has('material.pbr.defer')).toBe(true);
            expect(sr._aliasShaderCode.has('material.pbr.Msaa')).toBe(true);
            expect(sr._aliasShaderCode.has('material.pbr.blend')).toBe(true);
        });
    });

    describe('#includeFile', () => {
        it('合成后不再残留 #includeFile 指令', () => {
            const code = sr.getAliasShaderName('entity.mesh');
            expect(code).not.toContain('#includeFile');
        });
        it('include 内容被展开（struct st_entity）', () => {
            const code = sr.getAliasShaderName('entity.mesh');
            expect(code).toContain('struct st_entity');
        });
    });

    describe('#replace', () => {
        it('传入用户代码时替换 user_shader_code', () => {
            const code = sr.getAliasShaderName('entity.mesh', '// MY_CUSTOM_CODE');
            expect(code).toContain('// MY_CUSTOM_CODE');
            expect(code).not.toContain('#replace');
        });
        it('未传入时占位符被清空', () => {
            const code = sr.getAliasShaderName('entity.mesh');
            expect(code).not.toContain('#replace');
        });
    });

    describe('#weStart / #weEnd / #renderMode', () => {
        it('Msaa 模式包含 MSAA 采样逻辑', () => {
            const code = sr.getAliasShaderName('material.pbr.Msaa');
            expect(code).toContain('u_texture_normal_msaainfo');
        });
        it('forward 模式不包含 MSAA 采样逻辑', () => {
            const code = sr.getAliasShaderName('material.pbr.forward');
            expect(code).not.toContain('u_texture_normal_msaainfo');
        });
        it('不同渲染模式合成结果不同', () => {
            const forward = sr.getAliasShaderName('material.pbr.forward');
            const defer = sr.getAliasShaderName('material.pbr.defer');
            expect(forward).not.toEqual(defer);
        });
        it('合成后不再残留 #renderMode / #weStart / #weEnd', () => {
            const code = sr.getAliasShaderName('material.pbr.forward');
            expect(code).not.toContain('#renderMode');
            expect(code).not.toContain('#weStart');
            expect(code).not.toContain('#weEnd');
        });
    });

    describe('#tag gbuffers', () => {
        it('forward 模式注入 GBuffer 结构体', () => {
            const code = sr.getAliasShaderName('material.pbr.forward');
            expect(code).toContain('struct ST_GBuffer');
        });
    });

    describe('#reflection', () => {
        // 真实 WGSL 模板同时含三类占位符；占位符缺失按 §5.4 显式抛错
        const fullTemplate = [
            '#reflection location',
            '#reflection attributes',
            '#reflection morphTarget',
        ].join('\n');

        it('location 反射注入', () => {
            const result = sr.reflection(
                fullTemplate,
                ['position'],
                ['@location(0) position : vec3f ,'],
            );
            expect(result).toContain('@location(0) position : vec3f');
            expect(result).not.toContain('#reflection location');
        });
        it('attributes 反射：有属性用 attributes.x，无属性用默认值', () => {
            const result = sr.reflection(fullTemplate, ['position'], []);
            expect(result).toContain('attributes.position');
            expect(result).toContain('let normal= vec3f(0.0,0.0,0.0)');
            expect(result).not.toContain('attributes.normal');
        });
        it('morphTarget 反射动态生成 position_* 数组', () => {
            const result = sr.reflection(
                fullTemplate,
                ['position', 'position_1', 'position_2'],
                [],
            );
            expect(result).toContain('array<vec3f,2>');
            expect(result).toContain('attributes.position_1');
            expect(result).toContain('attributes.position_2');
        });
        it('占位符缺失时显式抛错，避免静默返回未反射代码', () => {
            expect(() => sr.reflection('#reflection location', ['position'], [])).toThrow(
                '#reflection attributes',
            );
            expect(() => sr.reflection('#reflection attributes', ['position'], [])).toThrow(
                '#reflection location',
            );
        });
    });

    describe('getShaderName 别名一致性', () => {
        it('非材质名返回字符串', () => {
            expect(sr.getShaderName('entity.mesh')).toBe('entity.mesh');
        });
        it('材质名返回 renderMode 映射', () => {
            const name = sr.getShaderName('material.color') as Record<string, string | undefined>;
            expect(name.forward).toBe('material.color.forward');
            expect(name.Msaa).toBe('material.color.Msaa');
            expect(name.MsaaInfo).toBe('material.color.MsaaInfo');
            expect(name.blend).toBe('material.color.blend');
        });
        it('不存在的名字抛错', () => {
            expect(() => sr.getShaderName('not.exist')).toThrow();
        });
    });

    describe('S2-B1/B2 · 共享 BRDF 与新 glTF PBR 别名', () => {
        it('material.gltfPbr 既有 renderMode 别名全部生成', () => {
            for (const mode of ['forward', 'defer', 'Msaa', 'MsaaInfo', 'blend']) {
                expect(sr._aliasShaderCode.has(`material.gltfPbr.${mode}`)).toBe(true);
            }
            const name = sr.getShaderName('material.gltfPbr') as Record<string, string | undefined>;
            expect(name.forward).toBe('material.gltfPbr.forward');
            expect(name.blend).toBe('material.gltfPbr.blend');
        });

        it.each(['clusteredForward', 'clusteredForwardPicking'] as const)(
            '%s 展开公共 include、附件输出与用户代码',
            (mode) => {
                const alias = `material.gltfPbr.${mode}`;
                const names = sr.getShaderName('material.gltfPbr') as Record<string, string>;
                const code = sr.getAliasShaderName(
                    alias,
                    'materialColor.a = 1.0;',
                    'fn userProbe() {}',
                );
                expect(names[mode]).toBe(alias);
                expect(code).toContain('fsInput.position.z');
                expect(code).toContain('materialColor = gltfPbrLight(');
                expect(code).toContain('output.color = materialColor;');
                expect(code).toContain('output.depth = depth;');
                expect(code.includes('@location(1) id: u32')).toBe(
                    mode === 'clusteredForwardPicking',
                );
                expect(code.includes('output.id = entityID;')).toBe(
                    mode === 'clusteredForwardPicking',
                );
                expect(code).toContain('fn userProbe() {}');
                expect(code).toContain('materialColor.a = 1.0;');
                expect(code).not.toMatch(/#(?:includeFile|replace|tag|renderMode)\b/);
                expect(code).not.toContain('output.normal');
                expect(code).not.toContain('output.pbr');
                expect(sr.getAliasShaderName(alias)).not.toMatch(/#replace|userProbe/);
            },
        );

        it('S3：clusteredForward 变体声明簇表并按模式选择光源槽位', () => {
            for (const mode of ['clusteredForward', 'clusteredForwardPicking'] as const) {
                const code = sr.getAliasShaderName(`material.gltfPbr.${mode}`);
                expect(code).toContain('@group(0) @binding(5) var<storage, read> u_clusterTable');
                expect(code).toContain(
                    'fn gltfPbrPrepareLights(position : vec4f, worldPosition : vec3f)',
                );
                expect(code).toContain('fn gltfPbrLightSlot(range : st_gltfPbrLightRange');
            }
            const forward = sr.getAliasShaderName('material.gltfPbr.forward');
            expect(forward).not.toContain(
                '@group(0) @binding(5) var<storage, read> u_clusterTable',
            );
            expect(forward).toContain(
                'fn gltfPbrPrepareLights(_position : vec4f, _worldPosition : vec3f)',
            );
        });

        it('legacy PBR 注册值含两份 G：legacy GeometrySmith + Appendix B.2 高度相关版', () => {
            const code = WGSL_Include['material/PBR/PBRfunction.wgsl'];
            expect(code).toContain('fn GeometrySmith');
            expect(code).toContain('fn geometrySmithHeightCorrelated');
            expect(code).toContain('fn fresnelSchlick');
            expect(code).toContain('fn DistributionGGX');
            expect(code).not.toContain('#includeFile');
        });

        it('新 FS 展开后无残留指令、无 group(2) 声明、无 #ifFeature', () => {
            const code = sr.getAliasShaderName('material.gltfPbr.forward');
            expect(code).not.toContain('#includeFile');
            expect(code).not.toContain('#weStart');
            expect(code).not.toContain('@group(2) @binding(0) var<uniform> u_common_base');
            expect(code).not.toContain('#ifFeature');
            expect(code).toContain('struct st_gltfPbr_Uniform');
            expect(code).toContain('geometrySmithHeightCorrelated');
        });

        it('S2-D1/D2/D3：7 个 lobe 纯函数已注册并在展开后可见', () => {
            const lobes = [
                'lobe_specular',
                'lobe_clearcoat',
                'lobe_sheen',
                'lobe_iridescence',
                'lobe_anisotropy',
                'lobe_transmission',
                'lobe_volume',
            ];
            for (const lobe of lobes) {
                expect(WGSL_Include[`function/brdf/${lobe}.wgsl`]).toBeDefined();
            }
            const code = sr.getAliasShaderName('material.gltfPbr.forward');
            expect(code).toContain('fn gltfPbrSpecularF0Base');
            expect(code).toContain('fn gltfPbrSpecularFresnelSchlick');
            expect(code).toContain('fn gltfPbrIorToF0');
            expect(code).toContain('fn gltfPbrIblGgxFresnel');
            expect(code).toContain('fn gltfPbrClearcoatFresnel');
            expect(code).toContain('fn gltfPbrClearcoatPunctualBRDF');
            expect(code).toContain('fn gltfPbrSheenBRDF');
            expect(code).toContain('fn gltfPbrEvalIridescence');
            expect(code).toContain('fn gltfPbrIridescenceSensitivity');
            expect(code).toContain('fn gltfPbrAnisoD');
            expect(code).toContain('fn gltfPbrTransmissionFactor');
            expect(code).toContain('fn gltfPbrVolumeAttenuation');
            expect(code).toContain('fn gltfPbrHasFeature');
            expect(code).toContain('volumeColor');
            expect(code).toContain('specularIor');
        });

        it('anisotropy 切线基：O3 主体 + 无绝对阈值退化保护', () => {
            const code = WGSL_Include['function/brdf/lobe_anisotropy.wgsl'];
            expect(code).toContain('dpdx(normalUv)');
            expect(code).not.toContain('length(st1) <= 1e-2');
            expect(code).not.toContain('length(st2) <= 1e-2');
            expect(code).toContain('select(rawT, -rawT, det < 0.0)');
            expect(code).toContain('normalize(vertexTangent.xyz)');
            expect(code).toContain('frontFacing');
            expect(code).toContain('mat3x3f(t, b, n) * normalize(vec3f(dir, 0.0))');
            expect(code).toContain('let ba = cross(ng, ta)');
            expect(code).toContain('fn gltfPbrAnisoV');
        });

        it('两个 G 在 roughness=0.5 / NdotV=NdotL=0.5 时数值不同（有意偏离，不以 legacy 为验收）', () => {
            const ndotv = 0.5;
            const ndowl = 0.5;
            const roughness = 0.5;
            const r = roughness + 1;
            const k = (r * r) / 8;
            const schlick = (n: number): number => n / (n * (1 - k) + k);
            const legacy = schlick(ndotv) * schlick(ndowl);
            const a = roughness * roughness;
            const a2 = a * a;
            const gv = ndowl * Math.sqrt(ndotv * ndotv * (1 - a2) + a2);
            const gl = ndotv * Math.sqrt(ndowl * ndowl * (1 - a2) + a2);
            const correlated = 0.5 / (gv + gl);
            expect(legacy).not.toBeCloseTo(correlated, 3);
            expect(correlated).toBeGreaterThan(0);
        });
    });

    describe('#ifFeature / #elseFeature / #endFeature', () => {
        const src = [
            'let a = 1.0;',
            '#ifFeature core.baseColorTexture',
            'let b = 2.0;',
            '#elseFeature',
            'let c = 3.0;',
            '#endFeature',
            '#ifFeature ext.anisotropy',
            'let d = 4.0;',
            '#endFeature',
            'let e = 5.0;',
        ].join('\n');

        it('置位保留 / 未置位删除 / elseFeature 取反', () => {
            const on = sr.formatShaderOfFeature(src, 1n << 0n);
            expect(on).toContain('let b');
            expect(on).not.toContain('let c');
            expect(on).not.toContain('let d');
            const off = sr.formatShaderOfFeature(src, 0n);
            expect(off).toContain('let c');
            expect(off).not.toContain('let b');
            expect(off).not.toContain('let d');
        });

        it('undefined mask 等价于全部 feature 位置位：保留 #ifFeature 块并裁掉 else 块', () => {
            const all = sr.formatShaderOfFeature(src, undefined);
            expect(all).toContain('let b');
            expect(all).not.toContain('let c');
            expect(all).toContain('let d');
            expect(all).not.toContain('#ifFeature');
            expect(all).not.toContain('#elseFeature');
            expect(all).not.toContain('#endFeature');
        });

        it('未知 featureId 与孤立 else 抛错，重复 else 抛错', () => {
            expect(() =>
                sr.formatShaderOfFeature('#ifFeature core.unknown\nlet x = 1.0;\n#endFeature', 0n),
            ).toThrow();
            expect(() => sr.formatShaderOfFeature('#elseFeature', 0n)).toThrow();
            expect(() =>
                sr.formatShaderOfFeature(
                    '#ifFeature core.baseColorTexture\n#elseFeature\n#elseFeature\n#endFeature',
                    0n,
                ),
            ).toThrow();
        });

        it('getAliasShaderName 默认路径零漂移（无残留指令）', () => {
            const code = sr.getAliasShaderName('material.gltfPbr.forward');
            expect(code).not.toContain('#ifFeature');
            expect(code).not.toContain('#elseFeature');
            expect(code).not.toContain('#endFeature');
        });
    });
});
