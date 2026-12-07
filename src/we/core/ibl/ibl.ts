import { Scene } from '../scene/scene';
import { HDRTexture } from '../texture/HDRTexture';
import { PrefilteredCubemap } from '../texture/prefilteredCubemap';
import { getRuntimeAssetsConfig } from '../config/runtimeAssets';

// interface iblItem {
//     AABB: number[];
//     probe: {
//         sh: number[];
//         position: number[];
//     };
//     prefilteredCubeMap: GPUTexture;
// }
export interface IV_IBL {
    enable: boolean;
    // iblCount: number;
    dfgLutUrl?: string;
    /** P-03：Charlie sheen LUT URL，覆盖 `/IBL/sheen/charlie_lut.hdr`。 */
    sheenLutUrl?: string;
    use_ibl?: number;
    ibl: {
        sh: [
            number,
            number,
            number,
            number,
            number,
            number,
            number,
            number,
            number,

            number,
            number,
            number,
            number,
            number,
            number,
            number,
            number,
            number,

            number,
            number,
            number,
            number,
            number,
            number,
            number,
            number,
            number,
        ];
        prefilteredCubeMap: string;
    };
    shAlreadyPreMultiplyConst: boolean;
}
export class IBL {
    scene: Scene;
    device: GPUDevice;
    input: IV_IBL | undefined;

    // iblArray!: iblItem[];
    /** 默认取全局运行时资产配置（`configureRuntimeAssets({ iblDfgLutUrl })`），可被 `input.dfgLutUrl` 逐实例覆盖 */
    dfgLutUrl: string = getRuntimeAssetsConfig().iblDfgLutUrl;
    /** P-03：Charlie sheen LUT（R=E(x)、B=IBL brdf），来自官方 glTF-Sample-Renderer 资产；可被 `input.sheenLutUrl` 覆盖。 */
    sheenLutUrl: string = '/IBL/sheen/charlie_lut.hdr';

    enable_ibl: boolean = false;
    use_ibl: number = 0;
    iblCount: number = 1;
    mip_level: number = 0;
    /** 是否已经乘以常量 ,filament_sh*/
    shAlreadyPreMultiplyConst: boolean = true;
    buffer!: ArrayBuffer;
    bufferView!: {
        enable_ibl: Int32Array;
        count: Uint32Array;
        use_ibl: Int32Array;
        filament_sh: Int32Array;
        mip_level: Uint32Array;
        array_sh: Float32Array;
    };

    bufferGPU!: GPUBuffer;

    brdfLUT!: HDRTexture;
    /** P-03：Charlie sheen LUT（R=E(x)、B=IBL brdf）。 */
    sheenLUT!: HDRTexture;
    prefilteredCubeMap!: PrefilteredCubemap;
    //临时使用，后期替换为对应Texture
    _brdfLUT!: GPUTexture;
    _brdfLutSampler!: GPUSampler;
    _prefilteredCubeMap!: GPUTexture;
    _prefilteredCubeMapSampler!: GPUSampler;
    /** P-03：sheen LUT 占位纹理/采样器（加载后由 sheenLUT 取代），保证 bindGroup 布局稳定。 */
    _sheenLUT!: GPUTexture;
    _sheenLutSampler!: GPUSampler;

    _bindGroupLayout!: GPUBindGroupLayout;
    _bindGroup!: GPUBindGroup;

    constructor(scene: Scene, input?: IV_IBL) {
        this.input = input;
        this.device = scene.device;
        this.scene = scene;
        this._init();
        if (this.scene.IBL) this.scene.IBL.destroy();
        this.scene.IBL = this;
    }
    destroy() {
        if (this.bufferGPU) this.bufferGPU.destroy();
        //这个两个需要后期替换为对应Texture
        if (this._brdfLUT) this._brdfLUT.destroy();
        if (this.prefilteredCubeMap) this.prefilteredCubeMap.destroy();
        if (this._sheenLUT) this._sheenLUT.destroy();
    }
    _init() {
        this.initStorageBuffer();
        if (this._brdfLUT == undefined) {
            this._brdfLUT = this.device.createTexture({
                label: 'defaultBrdfLUT-1x1',
                // format: "rg11b10ufloat",
                format: 'rgba32float',
                size: [1, 1],
                usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
                dimension: '2d',
            });
            this._brdfLutSampler = this.scene.resourcesGPU.defaults.getSampler('nearest');
        }
        if (this._prefilteredCubeMap == undefined) {
            this._prefilteredCubeMap = this.device.createTexture({
                label: 'defaultPrefilteredCubeMap-1x1x6',
                format: 'rg11b10ufloat',
                size: [1, 1, 6 * this.iblCount],
                usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
                dimension: '2d',
                // mipLevelCount: 5,
            });
            this._prefilteredCubeMapSampler = this.scene.resourcesGPU.defaults.getSampler('cube');
        }
        if (this._sheenLUT == undefined) {
            this._sheenLUT = this.device.createTexture({
                label: 'defaultSheenLUT-1x1',
                format: 'rgba32float',
                size: [1, 1],
                usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
                dimension: '2d',
            });
            this._sheenLutSampler = this.scene.resourcesGPU.defaults.getSampler('nearest');
        }
        this.initBindGroup();
    }
    async init() {
        if (this.input) {
            // if (input.ibl.length == 0) {
            //     throw new Error(" ibl 数量必须大于0");
            // }
            // this.iblCount = input.ibl.length;

            if (this.input.enable == true) {
                this.enable_ibl = true;
            }
            if (this.input.use_ibl !== undefined) {
                this.use_ibl = this.input.use_ibl;
            }
            if (this.input.dfgLutUrl) {
                this.dfgLutUrl = this.input.dfgLutUrl;
            }
            if (this.input.sheenLutUrl) {
                this.sheenLutUrl = this.input.sheenLutUrl;
            }
            if (this.input.shAlreadyPreMultiplyConst !== undefined) {
                this.shAlreadyPreMultiplyConst = this.input.shAlreadyPreMultiplyConst;
            }
        }

        await this.initTexutre(this.input);
        this.initStorageBuffer();

        this.initBindGroup();
    }
    reInit(_input: IV_IBL) {
        if (this.bufferGPU) this.bufferGPU.destroy();
        if (this.prefilteredCubeMap) this.prefilteredCubeMap.destroy();

        this.init();
    }
    initStorageBuffer() {
        if (this.bufferGPU == undefined && this.buffer == undefined) {
            const sizeOfBuffer = 4 * 5 + 4 * 3 * 9 * this.iblCount;
            this.buffer = new ArrayBuffer(sizeOfBuffer);
            this.bufferGPU = this.device.createBuffer({
                size: this.buffer.byteLength,
                usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
            });
        }
        if (!this.input) return;

        this.bufferView = {
            enable_ibl: new Int32Array(this.buffer, 0, 1),
            count: new Uint32Array(this.buffer, 4, 1),
            use_ibl: new Int32Array(this.buffer, 8, 1),
            filament_sh: new Int32Array(this.buffer, 12, 1),
            mip_level: new Uint32Array(this.buffer, 16, 1),
            array_sh: new Float32Array(this.buffer, 20, this.iblCount * 9 * 3),
        };
        this.bufferView.enable_ibl[0] = this.enable_ibl ? 1 : 0;
        this.bufferView.count[0] = this.iblCount;
        this.bufferView.filament_sh[0] = this.shAlreadyPreMultiplyConst ? 1 : 0;
        this.bufferView.use_ibl[0] = this.use_ibl;
        this.bufferView.mip_level[0] = 5; // this.mip_level;
        this.bufferView.array_sh.set(this.input.ibl.sh.flat());
        // this.bufferView.array_sh.set(this.input.ibl.map((item) => item.sh).flat());//ok,多组的情况
        this.device.queue.writeBuffer(this.bufferGPU, 0, this.buffer);
    }
    async initTexutre(input?: IV_IBL) {
        if (this.brdfLUT == undefined) {
            this.brdfLUT = new HDRTexture(
                {
                    source: this.dfgLutUrl,
                    // format: "rgba32float",
                },
                this.device,
                this.scene,
            );
            await this.brdfLUT.init();
        }

        // P-03：Charlie sheen LUT 与 DFG LUT 同为运行时资产，无 input 时也加载（默认 URL）。
        if (this.sheenLUT == undefined) {
            this.sheenLUT = new HDRTexture(
                {
                    source: this.sheenLutUrl,
                },
                this.device,
                this.scene,
            );
            await this.sheenLUT.init();
        }

        if (input && this.prefilteredCubeMap == undefined) {
            this.prefilteredCubeMap = new PrefilteredCubemap(
                {
                    source: input.ibl.prefilteredCubeMap,
                },
                this.device,
                this.scene,
            );
            await this.prefilteredCubeMap.init();
        }
        this.mip_level = this.prefilteredCubeMap.mipmapLevel - 1;
        console.log(this.mip_level);
    }
    initBindGroup() {
        this._bindGroupLayout = this.device.createBindGroupLayout({
            label: 'IBL',
            entries: [
                {
                    binding: 0,
                    visibility: GPUShaderStage.FRAGMENT,
                    buffer: {
                        type: 'read-only-storage',
                        // type: "storage",
                    },
                },
                {
                    binding: 1,
                    visibility: GPUShaderStage.FRAGMENT,
                    texture: {
                        sampleType: 'float',
                        viewDimension: 'cube',
                        multisampled: false,
                    },
                },
                {
                    binding: 2,
                    visibility: GPUShaderStage.FRAGMENT,
                    sampler: {
                        type: 'filtering',
                    },
                },
                {
                    binding: 3,
                    visibility: GPUShaderStage.FRAGMENT,
                    texture: this.brdfLUT
                        ? this.brdfLUT.textureLayout
                        : {
                              sampleType: 'unfilterable-float',
                              viewDimension: '2d',
                              multisampled: false,
                          },
                    // {
                    //     sampleType: "float",
                    //     viewDimension: "2d",
                    //     multisampled: false,
                    // },
                },
                {
                    binding: 4,
                    visibility: GPUShaderStage.FRAGMENT,
                    sampler: {
                        type: this.brdfLUT ? this.brdfLUT.samplerLayout.type : 'non-filtering',
                        // type: "non-filtering",
                        // type: this.brdfLUT.samplerLayout.type,
                    },
                },
                // P-03：Charlie sheen LUT（R=E(x)、B=IBL brdf），格式与 DFG LUT 同为 rgba32float。
                {
                    binding: 5,
                    visibility: GPUShaderStage.FRAGMENT,
                    texture: this.sheenLUT
                        ? this.sheenLUT.textureLayout
                        : {
                              sampleType: 'unfilterable-float',
                              viewDimension: '2d',
                              multisampled: false,
                          },
                },
                {
                    binding: 6,
                    visibility: GPUShaderStage.FRAGMENT,
                    sampler: {
                        type: this.sheenLUT ? this.sheenLUT.samplerLayout.type : 'non-filtering',
                    },
                },
            ],
        });
        this._bindGroup = this.device.createBindGroup({
            label: 'IBL',
            layout: this.bindGroupLayout(),
            entries: [
                {
                    binding: 0,
                    resource: this.bufferGPU,
                },
                {
                    binding: 1,
                    resource: this.getPrefilteredCubeMap().createView({
                        dimension: 'cube',
                    }),
                    // resource: this._prefilteredCubeMap.createView({
                    //     dimension: "cube",
                    // }),
                },
                {
                    binding: 2,
                    resource: this.getPrefilteredCubeMapSampler(),
                    // resource: this._prefilteredCubeMapSampler,
                },
                {
                    binding: 3,
                    resource: this.getBrdfLUT(),
                },
                {
                    binding: 4,
                    resource: this.getBrdfLUTSampler(),
                },
                {
                    binding: 5,
                    resource: this.getSheenLUT(),
                },
                {
                    binding: 6,
                    resource: this.getSheenLUTSampler(),
                },
            ],
        });
    }
    getPrefilteredCubeMap(): GPUTexture {
        if (this.prefilteredCubeMap) {
            // console.log("使用prefilteredCubeMap");
            return this.prefilteredCubeMap.texture;
        } else {
            // console.log("使用内置prefilteredCubeMap");
            return this._prefilteredCubeMap;
        }
    }
    getPrefilteredCubeMapSampler(): GPUSampler {
        if (this.prefilteredCubeMap) {
            // console.log("使用prefilteredCubeMapSampler");
            return this.prefilteredCubeMap.sampler;
        } else {
            // console.log("使用内置prefilteredCubeMapSampler");
            return this._prefilteredCubeMapSampler;
        }
    }
    getBrdfLUT(): GPUTexture {
        if (this.brdfLUT) {
            // console.log("使用brdfLUT");
            return this.brdfLUT.texture;
        } else {
            // console.log("使用内置brdfLUT");
            return this._brdfLUT;
        }
    }
    getBrdfLUTSampler(): GPUSampler {
        if (this.brdfLUT) {
            // console.log("使用brdfLUTSampler");
            return this.brdfLUT.sampler;
        } else {
            // console.log("使用内置brdfLUTSampler");
            return this._brdfLutSampler;
        }
    }

    getSheenLUT(): GPUTexture {
        if (this.sheenLUT) return this.sheenLUT.texture;
        return this._sheenLUT;
    }
    getSheenLUTSampler(): GPUSampler {
        if (this.sheenLUT) return this.sheenLUT.sampler;
        return this._sheenLutSampler;
    }

    bindGroupLayout(): GPUBindGroupLayout {
        return this._bindGroupLayout;
    }
    bindGroup(): GPUBindGroup {
        return this._bindGroup;
    }
}
