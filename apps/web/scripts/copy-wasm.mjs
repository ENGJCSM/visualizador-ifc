// Copia os binários WebAssembly do web-ifc para public/wasm, servidos junto com o app.
// Assim o visualizador funciona offline e no desktop, sem depender de CDN.
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const src = dirname(require.resolve("web-ifc"));
const dest = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "wasm");
mkdirSync(dest, { recursive: true });
for (const f of ["web-ifc.wasm", "web-ifc-mt.wasm"]) copyFileSync(join(src, f), join(dest, f));
console.log(`wasm do web-ifc copiado para ${dest}`);
