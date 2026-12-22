// 构建 S9-1-c Meshopt 预解码 Worker：把 src/we/model/gltf/meshoptPredecode.worker.ts
// 打包为 classic IIFE 单文件，内联 @gltf-transform/core / extensions 与 meshoptimizer
// （spike 验证 meshoptimizer 可完整内联：184KB 含 decodeGltfBuffer，无 importScripts / module worker）。
//
// 产物输出到 public/meshopt/meshopt-predecode-worker.js，随 runtimeAssets 默认 URL 加载。
// 与 draco worker 一样：必须内联 @gltf-transform/*（不能复用 vite.lib.config.ts 的 external）。
import { build } from 'esbuild';

await build({
    entryPoints: ['src/we/model/gltf/meshoptPredecode.worker.ts'],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2022'],
    outfile: 'public/meshopt/meshopt-predecode-worker.js',
    // NodeIO 内部 node:fs / node:path 动态 import 仅 Node 分支触发，浏览器 Worker 用不到。
    external: ['node:*'],
    minify: true,
    legalComments: 'none',
    sourcemap: false,
    logLevel: 'info',
});

console.log('✅ 已生成 public/meshopt/meshopt-predecode-worker.js');
