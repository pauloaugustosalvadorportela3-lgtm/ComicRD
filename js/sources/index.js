// ==========================================
// FORMATOS — descobre o tipo pelo conteúdo e abre o arquivo
// Devolve sempre o mesmo formato de objeto:
//   { format, pageCount, getPage(index, target) → Blob, destroy() }
// ==========================================

import { openZip } from "./zip.js";

export const FORMAT_LABELS = { cbz: "CBZ", cbr: "CBR", cb7: "CB7", rar: "RAR", pdf: "PDF" };

// Olha os primeiros bytes, então um CBR que na verdade é ZIP (ou o inverso)
// abre normalmente, não importa a extensão.
export async function sniffFormat(file) {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const text = String.fromCharCode(...head);

  if (text.startsWith("%PDF")) return "pdf";
  if (head[0] === 0x50 && head[1] === 0x4b) return "cbz";
  if (text.startsWith("Rar!")) return /\.rar$/i.test(file.name || "") ? "rar" : "cbr";
  if (head[0] === 0x37 && head[1] === 0x7a && head[2] === 0xbc && head[3] === 0xaf) {
    return "cb7";
  }

  return null;
}

export async function openSource(file, { onStatus = () => {} } = {}) {
  const format = await sniffFormat(file);

  if (!format) {
    throw new Error("Formato não reconhecido. Use CBZ, CBR, CB7, RAR ou PDF.");
  }

  if (format === "cbz") return openZip(file, onStatus);

  if (format === "pdf") {
    const { openPdf } = await import("./pdf.js");
    return openPdf(file, onStatus);
  }

  const { openArchive } = await import("./archive.js");
  return openArchive(file, format, onStatus);
}
