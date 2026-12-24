import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readHdr } from 'hdrify';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(ROOT, 'public/IBL/gltfOfficial/Cannon_Exterior');
const HDR_PATH = path.join(SRC_DIR, 'Cannon_Exterior.hdr');
const OUT_DIR = path.join(SRC_DIR, 'ktx1');

const CUBE_SIZE = 512;
const MIP_COUNT = 6;
const PREFILTER_SAMPLES = 32;
const SH_SAMPLES = 16384;

const SH_BASIS_SCALE = [
    0.2820947918,
    -0.4886025119,
    0.4886025119,
    -0.4886025119,
    1.0925484306,
    -1.0925484306,
    0.3153956692,
    -1.0925484306,
    0.5462742153,
];
const SH_COSINE_SCALE = [
    Math.PI,
    (2 * Math.PI) / 3,
    (2 * Math.PI) / 3,
    (2 * Math.PI) / 3,
    Math.PI / 4,
    Math.PI / 4,
    Math.PI / 4,
    Math.PI / 4,
    Math.PI / 4,
];

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);

function normalize(v) {
    const len = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / len, v[1] / len, v[2] / len];
}

function cross(a, b) {
    return [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ];
}

function radicalInverse2(i) {
    let bits = i >>> 0;
    bits = ((bits & 0x55555555) << 1) | ((bits & 0xaaaaaaaa) >>> 1);
    bits = ((bits & 0x33333333) << 2) | ((bits & 0xcccccccc) >>> 2);
    bits = ((bits & 0x0f0f0f0f) << 4) | ((bits & 0xf0f0f0f0) >>> 4);
    bits = ((bits & 0x00ff00ff) << 8) | ((bits & 0xff00ff00) >>> 8);
    return ((bits >>> 0) / 0x100000000);
}

function cubeDirection(face, x, y, size) {
    const s = (2 * (x + 0.5)) / size - 1;
    const t = (2 * (y + 0.5)) / size - 1;
    switch (face) {
        case 0:
            return normalize([1, -t, -s]);
        case 1:
            return normalize([-1, -t, s]);
        case 2:
            return normalize([s, 1, t]);
        case 3:
            return normalize([s, -1, -t]);
        case 4:
            return normalize([s, -t, 1]);
        default:
            return normalize([-s, -t, -1]);
    }
}

function makeEnvSampler(image) {
    const { width, height, data } = image;
    const sample = (dir, out) => {
        const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
        const x = dir[0] / len;
        const y = dir[1] / len;
        const z = dir[2] / len;
        const u = 0.5 + Math.atan2(z, x) / (2 * Math.PI);
        const v = 0.5 + Math.asin(Math.max(-1, Math.min(1, y))) / Math.PI;
        const fx = u * width - 0.5;
        const fy = (1 - v) * height - 0.5;
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const tx = fx - x0;
        const ty = fy - y0;
        const x0w = ((x0 % width) + width) % width;
        const x1w = (x0w + 1) % width;
        const y0c = Math.max(0, Math.min(height - 1, y0));
        const y1c = Math.max(0, Math.min(height - 1, y0 + 1));
        const i00 = (y0c * width + x0w) * 4;
        const i10 = (y0c * width + x1w) * 4;
        const i01 = (y1c * width + x0w) * 4;
        const i11 = (y1c * width + x1w) * 4;
        for (let c = 0; c < 3; c++) {
            const a = data[i00 + c] * (1 - tx) + data[i10 + c] * tx;
            const b = data[i01 + c] * (1 - tx) + data[i11 + c] * tx;
            out[c] = a * (1 - ty) + b * ty;
        }
    };
    return sample;
}

function prefilterEnv(sampleEnv, n, roughness, out) {
    if (roughness <= 0.001) {
        sampleEnv(n, out);
        return;
    }
    const alpha = roughness * roughness;
    const up = Math.abs(n[1]) < 0.999 ? [0, 1, 0] : [1, 0, 0];
    const tangent = normalize(cross(up, n));
    const bitangent = cross(n, tangent);
    const radiance = [0, 0, 0];
    let weightSum = 0;
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    for (let i = 0; i < PREFILTER_SAMPLES; i++) {
        const phi = (2 * Math.PI * (i + 0.5)) / PREFILTER_SAMPLES;
        const xi = radicalInverse2(i);
        const cosTheta = Math.sqrt((1 - xi) / (1 + (alpha * alpha - 1) * xi));
        const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));
        const cosPhi = Math.cos(phi);
        const sinPhi = Math.sin(phi);
        const hx =
            tangent[0] * sinTheta * cosPhi + bitangent[0] * sinTheta * sinPhi + n[0] * cosTheta;
        const hy =
            tangent[1] * sinTheta * cosPhi + bitangent[1] * sinTheta * sinPhi + n[1] * cosTheta;
        const hz =
            tangent[2] * sinTheta * cosPhi + bitangent[2] * sinTheta * sinPhi + n[2] * cosTheta;
        const vdh = hx * n[0] + hy * n[1] + hz * n[2];
        const l = normalize([2 * vdh * hx - n[0], 2 * vdh * hy - n[1], 2 * vdh * hz - n[2]]);
        const weight = Math.max(0, l[0] * n[0] + l[1] * n[1] + l[2] * n[2]);
        if (weight <= 0) continue;
        sampleEnv(l, radiance);
        out[0] += radiance[0] * weight;
        out[1] += radiance[1] * weight;
        out[2] += radiance[2] * weight;
        weightSum += weight;
    }
    if (weightSum > 0) {
        out[0] /= weightSum;
        out[1] /= weightSum;
        out[2] /= weightSum;
    }
}

function computeFilamentSh(sampleEnv) {
    const sh = new Float64Array(27);
    const radiance = [0, 0, 0];
    const solidAngle = (4 * Math.PI) / SH_SAMPLES;
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < SH_SAMPLES; i++) {
        const y = 1 - (2 * (i + 0.5)) / SH_SAMPLES;
        const phi = i * goldenAngle;
        const r = Math.sqrt(Math.max(0, 1 - y * y));
        const x = r * Math.cos(phi);
        const z = r * Math.sin(phi);
        sampleEnv([x, y, z], radiance);
        const basis = [
            SH_BASIS_SCALE[0],
            SH_BASIS_SCALE[1] * y,
            SH_BASIS_SCALE[2] * z,
            SH_BASIS_SCALE[3] * x,
            SH_BASIS_SCALE[4] * x * y,
            SH_BASIS_SCALE[5] * y * z,
            SH_BASIS_SCALE[6] * (3 * z * z - 1),
            SH_BASIS_SCALE[7] * x * z,
            SH_BASIS_SCALE[8] * (x * x - y * y),
        ];
        for (let b = 0; b < 9; b++) {
            const band = b === 0 ? 0 : b < 4 ? 1 : 2;
            const factor = basis[b] * SH_COSINE_SCALE[band] * solidAngle;
            for (let c = 0; c < 3; c++) {
                sh[b * 3 + c] += radiance[c] * factor;
            }
        }
    }
    return Array.from(sh, (v) => Number(v.toFixed(9)));
}

function floatToHalfBits(value) {
    if (!Number.isFinite(value) || value <= 0) return 0;
    if (value >= 65504) return 0x7bff;
    f32[0] = value;
    const bits = u32[0];
    let exponent = ((bits >>> 23) & 0xff) - 127 + 15;
    const mantissa = bits & 0x7fffff;
    if (exponent <= 0) return 0;
    let halfMantissa = (mantissa + 0x1000) >>> 13;
    if (halfMantissa === 0x400) {
        halfMantissa = 0;
        exponent += 1;
    }
    if (exponent >= 31) return 0x7bff;
    return (exponent << 10) | halfMantissa;
}

function packR11G11B10(r, g, b) {
    const rh = floatToHalfBits(r);
    const gh = floatToHalfBits(g);
    const bh = floatToHalfBits(b);
    const r11 = ((rh + 8) >>> 4) & 0x7ff;
    const g11 = ((gh + 8) << 7) & 0x3ff800;
    const b10 = ((bh + 16) << 17) & 0xffc00000;
    return (r11 | g11 | b10) >>> 0;
}

function createKtxHeader(mipCount) {
    const header = Buffer.alloc(64);
    header.set([0xab, 0x4b, 0x54, 0x58, 0x20, 0x31, 0x31, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    header.writeUInt32LE(0x04030201, 12);
    header.writeUInt32LE(0x8c3a, 16);
    header.writeUInt32LE(1, 20);
    header.writeUInt32LE(0x1907, 24);
    header.writeUInt32LE(0x8c3a, 28);
    header.writeUInt32LE(0x8c3a, 32);
    header.writeUInt32LE(CUBE_SIZE, 36);
    header.writeUInt32LE(CUBE_SIZE, 40);
    header.writeUInt32LE(0, 44);
    header.writeUInt32LE(0, 48);
    header.writeUInt32LE(6, 52);
    header.writeUInt32LE(mipCount, 56);
    header.writeUInt32LE(0, 60);
    return header;
}

async function writeKtx(output, mipFaces) {
    const chunks = [createKtxHeader(mipFaces[0].length)];
    for (let mip = 0; mip < mipFaces[0].length; mip++) {
        const faceData = mipFaces.map((levels) => levels[mip]);
        const pixelCount = faceData[0].length / 4;
        const buffer = Buffer.alloc(4 + 6 * pixelCount * 4);
        buffer.writeUInt32LE(pixelCount * 4, 0);
        let offset = 4;
        for (const pixels of faceData) {
            for (let i = 0; i < pixels.length; i += 4) {
                buffer.writeUInt32LE(
                    packR11G11B10(pixels[i], pixels[i + 1], pixels[i + 2]),
                    offset,
                );
                offset += 4;
            }
        }
        chunks.push(buffer);
    }
    await fs.writeFile(output, Buffer.concat(chunks));
}

function buildCubemap(sampleEnv, prefiltered) {
    const faces = [];
    for (let face = 0; face < 6; face++) {
        const levels = [];
        for (let mip = 0; mip < MIP_COUNT; mip++) {
            if (!prefiltered && mip > 0) break;
            const size = CUBE_SIZE >> mip;
            const pixels = new Float32Array(size * size * 4);
            const roughness = mip / (MIP_COUNT - 1);
            const color = [0, 0, 0];
            for (let y = 0; y < size; y++) {
                for (let x = 0; x < size; x++) {
                    const n = cubeDirection(face, x, y, size);
                    if (prefiltered) {
                        prefilterEnv(sampleEnv, n, roughness, color);
                    } else {
                        sampleEnv(n, color);
                    }
                    const i = (y * size + x) * 4;
                    pixels[i] = color[0];
                    pixels[i + 1] = color[1];
                    pixels[i + 2] = color[2];
                    pixels[i + 3] = 1;
                }
            }
            levels.push(pixels);
        }
        faces.push(levels);
    }
    return faces;
}

const hdrBuffer = await fs.readFile(HDR_PATH);
const image = readHdr(new Uint8Array(hdrBuffer));
const sampleEnv = makeEnvSampler(image);
await fs.mkdir(OUT_DIR, { recursive: true });

const skybox = buildCubemap(sampleEnv, false);
await writeKtx(path.join(OUT_DIR, 'output_skybox.ktx'), skybox);

const ibl = buildCubemap(sampleEnv, true);
await writeKtx(path.join(OUT_DIR, 'output_ibl.ktx'), ibl);

const sh = computeFilamentSh(sampleEnv);
await fs.writeFile(path.join(OUT_DIR, 'sh.txt'), `${sh.join(',\n')}\n`);

console.log(`source: ${image.width}x${image.height}`);
console.log(`sh: ${sh.join(', ')}`);
console.log(`output: ${OUT_DIR}`);
