import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const sharp = require('sharp');

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OFFICIAL = 'd:/tools/tom/gltf/glTF-Sample-Renderer/glTF-Sample-Renderer-1.1.0/assets/images';
const OUT_DIR = resolve(ROOT, 'public/IBL/sheen');
const OUT_FILE = resolve(OUT_DIR, 'charlie_lut.hdr');

function toRgbe(r, g, b) {
    const max = Math.max(r, g, b);
    if (max < 1e-32) return [0, 0, 0, 0];
    const exponent = Math.ceil(Math.log2(max));
    const scale = 256 / Math.pow(2, exponent);
    return [
        Math.min(255, Math.floor(r * scale)),
        Math.min(255, Math.floor(g * scale)),
        Math.min(255, Math.floor(b * scale)),
        exponent + 128,
    ];
}

const eImg = await sharp(resolve(OFFICIAL, 'lut_sheen_E.png')).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const cImg = await sharp(resolve(OFFICIAL, 'lut_charlie.png')).removeAlpha().raw().toBuffer({ resolveWithObject: true });
if (eImg.info.width !== cImg.info.width || eImg.info.height !== cImg.info.height) {
    throw new Error('official LUT sizes differ');
}
const width = eImg.info.width;
const height = eImg.info.height;
const channels = eImg.info.channels;

const bytes = Buffer.alloc(4 * width * height);
for (let i = 0; i < width * height; i++) {
    const e = eImg.data[i * channels] / 255;
    const brdf = cImg.data[i * channels + 2] / 255;
    const [r, g, b, exp] = toRgbe(e, 0, brdf);
    bytes[i * 4] = r;
    bytes[i * 4 + 1] = g;
    bytes[i * 4 + 2] = b;
    bytes[i * 4 + 3] = exp;
}

const header = Buffer.from(`#?RADIANCE\n# official glTF-Sample-Renderer LUTs (lut_sheen_E.r -> R, lut_charlie.b -> B)\nFORMAT=32-bit_rgbe\nGAMMA=1\nEXPOSURE=0\n\n-Y ${height} +X ${width}\n`, 'ascii');
mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(OUT_FILE, Buffer.concat([header, bytes]));
console.log(`wrote ${OUT_FILE} (${width}x${height}, ${bytes.length} bytes)`);
