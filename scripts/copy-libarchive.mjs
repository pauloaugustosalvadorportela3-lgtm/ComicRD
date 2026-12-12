// Copia o worker e o .wasm do libarchive.js (usados para abrir CBR e CB7)
// de node_modules para vendor/libarchive. Rode com:  npm run vendor:libarchive
// Se a pasta já tiver o worker-bundle.js, não mexe em nada.

import { cpSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

const source = "node_modules/libarchive.js/dist";
const target = "vendor/libarchive";

if (existsSync(join(target, "worker-bundle.js"))) {
  console.log(`${target}/worker-bundle.js já existe: nada a fazer.`);
  process.exit(0);
}

if (!existsSync(source)) {
  console.error(`Não encontrei ${source}. Rode "npm install" antes.`);
  process.exit(1);
}

const files = readdirSync(source);

if (!files.includes("worker-bundle.js")) {
  console.error(
    `worker-bundle.js não está em ${source} (achei: ${files.join(", ") || "nada"}).\n` +
    `Copie manualmente a pasta vendor/libarchive do QuadrinhosGST.`
  );
  process.exit(1);
}

mkdirSync(target, { recursive: true });

const wanted = files.filter(name => name === "worker-bundle.js" || name.endsWith(".wasm"));
for (const name of wanted) cpSync(join(source, name), join(target, name));

console.log(`Copiado para ${target}: ${wanted.join(", ")}`);
