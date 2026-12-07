
@group(3) @binding(0) var<storage> u_ibl_base_info: st_ibl_one;   
// @group(3) @binding(0) var<storage> u_ibl_base_info: st_ibl_one;   
@group(3) @binding(1) var u_ibl_prefiltered  : texture_cube<f32>;   
@group(3) @binding(2) var u_sampler_ibl_prefiltered : sampler; 
@group(3) @binding(3) var u_ibl_dfg_lut  : texture_2d<f32>;   
@group(3) @binding(4) var u_sampler_ibl_dfg_lut : sampler; 
// P-03：Charlie sheen LUT（R=E(x) 给 albedo scaling；B=IBL brdf 给 getIBLRadianceCharlie）。
@group(3) @binding(5) var u_ibl_sheen_lut : texture_2d<f32>;
@group(3) @binding(6) var u_sampler_ibl_sheen_lut : sampler;

// @group(3) @binding(5) var u_ibl_irradiance  : texture_cube_array<f32>;   //测试使用，最终使用SH数组
// @group(2) @binding(6) var u_sampler_ibl_irradiance : sampler; 
