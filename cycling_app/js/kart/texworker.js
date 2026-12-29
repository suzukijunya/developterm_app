// 材質の絵を、別の芯(CPU)で作る
let x = null;
onmessage = async (e) => {
  const { i, n, m } = e.data;
  if (!x) {
    const imp = {};
    for (const q of WebAssembly.Module.imports(m)) (imp[q.module] ??= {})[q.name] = () => 0;
    x = (await WebAssembly.instantiate(m, imp)).exports;
    x._initialize();
  }
  x.kt_tex(i, n);
  const g = (k) => x.memory.buffer.slice(x.kt_ptr(k), x.kt_ptr(k) + n * n * 4), a = g(6), b = g(7);
  postMessage({ i, a, b }, [a, b]);
};
