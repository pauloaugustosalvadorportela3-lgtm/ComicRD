// ==========================================
// LEITOR DE CBZ (ZIP) — sem bibliotecas
// Lê só o índice do arquivo e descompacta cada página quando ela é pedida,
// então abrir um CBZ grande é rápido e usa pouca memória.
// ==========================================

import { FFLATE_URL, IMAGE_EXTENSIONS } from "../config.js";
import { naturalCompare } from "../utils.js";

const SIG_END = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;

const MIME_BY_EXTENSION = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
  avif: "image/avif"
};

function mimeFromName(name) {
  const extension = name.split(".").pop().toLowerCase();
  return MIME_BY_EXTENSION[extension] || "application/octet-stream";
}

// ------------------------------------------
// Índice (central directory)
// ------------------------------------------

async function readEntries(file) {
  const tailSize = Math.min(file.size, 22 + 65535);
  const tail = new DataView(
    await file.slice(file.size - tailSize).arrayBuffer()
  );

  let endOffset = -1;

  for (let i = tailSize - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === SIG_END) {
      endOffset = i;
      break;
    }
  }

  if (endOffset < 0) {
    throw new Error("Este arquivo não parece ser um CBZ/ZIP válido.");
  }

  const entryCount = tail.getUint16(endOffset + 10, true);
  const centralSize = tail.getUint32(endOffset + 12, true);
  const centralOffset = tail.getUint32(endOffset + 16, true);

  if (
    entryCount === 0xffff ||
    centralSize === 0xffffffff ||
    centralOffset === 0xffffffff
  ) {
    throw new Error("Arquivos ZIP64 (maiores que 4 GB) não são suportados.");
  }

  const central = new DataView(
    await file.slice(centralOffset, centralOffset + centralSize).arrayBuffer()
  );
  const decoder = new TextDecoder("utf-8");
  const entries = [];

  let position = 0;

  while (position + 46 <= central.byteLength) {
    if (central.getUint32(position, true) !== SIG_CENTRAL) break;

    const flags = central.getUint16(position + 8, true);
    const method = central.getUint16(position + 10, true);
    const compressedSize = central.getUint32(position + 20, true);
    const nameLength = central.getUint16(position + 28, true);
    const extraLength = central.getUint16(position + 30, true);
    const commentLength = central.getUint16(position + 32, true);
    const localOffset = central.getUint32(position + 42, true);

    const nameBytes = new Uint8Array(
      central.buffer,
      central.byteOffset + position + 46,
      nameLength
    );

    entries.push({
      name: decoder.decode(nameBytes),
      encrypted: (flags & 1) === 1,
      method,
      compressedSize,
      localOffset
    });

    position += 46 + nameLength + extraLength + commentLength;
  }

  return entries;
}

function isPageEntry(entry) {
  const name = entry.name;
  const fileName = name.split("/").pop();

  return (
    !name.endsWith("/") &&
    !name.startsWith("__MACOSX/") &&
    !fileName.startsWith(".") &&
    IMAGE_EXTENSIONS.test(fileName)
  );
}

// ------------------------------------------
// Descompactação de uma página
// ------------------------------------------

async function inflateRaw(blob) {
  if (typeof DecompressionStream === "function") {
    try {
      const stream = blob.stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return await new Response(stream).blob();
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      // Navegador sem suporte a "deflate-raw": usa a biblioteca de reserva.
    }
  }

  const { inflateSync } = await import(FFLATE_URL);
  const data = new Uint8Array(await blob.arrayBuffer());
  return new Blob([inflateSync(data)]);
}

async function readPage(file, entry) {
  if (entry.encrypted) {
    throw new Error("Este CBZ está protegido por senha.");
  }

  const header = new DataView(
    await file.slice(entry.localOffset, entry.localOffset + 30).arrayBuffer()
  );

  if (header.getUint32(0, true) !== SIG_LOCAL) {
    throw new Error("O arquivo CBZ parece estar corrompido.");
  }

  const nameLength = header.getUint16(26, true);
  const extraLength = header.getUint16(28, true);
  const start = entry.localOffset + 30 + nameLength + extraLength;
  const raw = file.slice(start, start + entry.compressedSize);
  const type = mimeFromName(entry.name);

  if (entry.method === 0) return new Blob([raw], { type });

  if (entry.method === 8) {
    const inflated = await inflateRaw(raw);
    return new Blob([inflated], { type });
  }

  throw new Error("Este CBZ usa um método de compressão não suportado.");
}

// ------------------------------------------
// Abrir
// ------------------------------------------

export async function openZip(file, onStatus = () => {}) {
  onStatus("Lendo a lista de páginas...");

  const pages = (await readEntries(file))
    .filter(isPageEntry)
    .sort((a, b) => naturalCompare(a.name, b.name));

  if (!pages.length) {
    throw new Error("Não encontrei imagens JPG, PNG, WEBP ou GIF dentro deste CBZ.");
  }

  return {
    format: "cbz",
    pageCount: pages.length,
    getPage: index => readPage(file, pages[index]),
    destroy() {}
  };
}
