import { cp, mkdir, rm, access } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const from = (...parts) => path.join(root, ...parts);
const exists = async p => access(p, constants.F_OK).then(() => true).catch(() => false);

const dist = from('node_modules', 'libarchive.js', 'dist');
if (!(await exists(path.join(dist, 'worker-bundle.js')))) {
  throw new Error('Não encontrei node_modules/libarchive.js/dist/worker-bundle.js. Rode npm install antes.');
}

// Copia toda a distribuição: worker-bundle.js e arquivos auxiliares/WASM.
await mkdir(from('vendor', 'libarchive'), { recursive: true });
await cp(dist, from('vendor', 'libarchive'), { recursive: true, force: true });

// Recria a pasta web usada pelo Capacitor com os mesmos caminhos relativos.
const www = from('www');
await rm(www, { recursive: true, force: true });
await mkdir(www, { recursive: true });
for (const file of ['index.html', 'style.css', 'manifest.json', 'sw.js']) {
  await cp(from(file), path.join(www, file));
}
for (const dir of ['js', 'icons', 'vendor']) {
  await cp(from(dir), path.join(www, dir), { recursive: true });
}
console.log('Assets preparados em www/ e libarchive.js copiado para vendor/libarchive/.');
