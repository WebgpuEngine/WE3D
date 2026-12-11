@group(0) @binding(0) var<storage, read> inputWords: array<u32>;
@group(0) @binding(1) var<storage, read_write> table: array<u32>;

var<workgroup> hits: array<u32, 64>;

fn loadInputVector(offset: u32) -> vec4f {
    return bitcast<vec4f>(vec4u(inputWords[offset], inputWords[offset + 1u],
        inputWords[offset + 2u], inputWords[offset + 3u]));
}

@compute @workgroup_size(64)
fn buildLightTable(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) lane: u32) {
    let columns = table[6];
    let rows = table[7];
    let tile = group.x + group.y * columns;
    let cluster = tile + columns * rows * group.z;
    let sideOffset = 4u + 16u * tile;
    let edge = table[12] + group.z;
    let near = bitcast<f32>(table[edge]);
    let far = bitcast<f32>(table[edge + 1u]);
    let record = table[15] + cluster * 2u;
    let destination = table[record];
    let lightCount = inputWords[0];
    let capacity = inputWords[1];
    var count = 0u;

    for (var batch = 0u; batch < lightCount; batch += 64u) {
        let light = batch + lane;
        let offset = inputWords[2] + light * 8u;
        hits[lane] = 0xffffffffu;
        if (light < lightCount) {
            let sphere = loadInputVector(offset);
            var inside = -sphere.z - near >= sphere.w && sphere.z + far >= sphere.w;
            for (var side = 0u; side < 4u && inside; side += 1u) {
                let plane = loadInputVector(sideOffset + side * 4u);
                inside = dot(plane.xyz, sphere.xyz) >= sphere.w;
            }
            if (inside) { hits[lane] = inputWords[offset + 4u]; }
        }
        workgroupBarrier();
        if (lane == 0u && count != 0xffffffffu) {
            for (var candidate = 0u; candidate < 64u; candidate += 1u) {
                let slot = hits[candidate];
                if (slot == 0xffffffffu) { continue; }
                if (count == capacity) {
                    count = 0xffffffffu;
                    break;
                }
                table[destination + count] = slot;
                count += 1u;
            }
        }
        workgroupBarrier();
    }
    if (lane == 0u) { table[record + 1u] = count; }
}
