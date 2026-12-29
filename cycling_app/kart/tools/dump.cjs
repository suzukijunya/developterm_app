// ブラウザで使う core.wasm が作る街の形を、そのまま書き出す: node dump.cjs <scene.bin>
const fs = require("fs"), path = require("path");
const m = new WebAssembly.Module(fs.readFileSync(path.join(__dirname, "../../js/kart/core.wasm"))), imp = {};
for (const i of WebAssembly.Module.imports(m)) (imp[i.module] ??= {})[i.name] = () => 0;
const x = new WebAssembly.Instance(m, imp).exports;
x._initialize();
x.kt_world(0);
const n = [0, 1, 3, 4, 5].map((k) => x.kt_num(k)), lm = x.kt_num(101), B = [28, 4, 1, 48, 16];
const h = Buffer.from(new Int32Array([...n, lm]).buffer), out = [h];
[0, 1, 3, 4, 5].forEach((k, i) => out.push(Buffer.from(x.memory.buffer, x.kt_ptr(k), n[i] * B[i])));
fs.writeFileSync(process.argv[2], Buffer.concat(out));
console.log("verts", n[0], "tris", n[1] / 3, "lights", n[3], "crowd", n[4], "lm", lm);
