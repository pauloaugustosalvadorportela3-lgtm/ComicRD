// ==========================================
// CONFIGURAÇÃO — para renomear o app, troque APP_NAME e STORAGE_PREFIX
// (e veja a seção "Trocar o nome" do README para os demais arquivos).
// ==========================================

export const APP_NAME = "ComicRD";
export const STORAGE_PREFIX = "comicrd";

// Bibliotecas carregadas só quando o formato correspondente é aberto.
export const PDFJS_URL =
  "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs";
export const PDFJS_WORKER_URL =
  "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs";
export const FFLATE_URL =
  "https://cdn.jsdelivr.net/npm/fflate@0.8.2/esm/browser.js";
export const LIBARCHIVE_URL = "https://esm.sh/libarchive.js@2.0.2";
export const LIBARCHIVE_WORKER_URL =
  new URL("../vendor/libarchive/worker-bundle.js", import.meta.url).href;

export const IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;

// ------------------------------------------
// Qualidade do PDF ao ampliar
//   até 200%        página inteira em resolução 2× da tela
//   acima de 200%   página inteira refeita em resolução 3,5×
//   acima de 350%   (leitor horizontal) a parte visível é refeita na
//                   resolução exata da tela, a cada zoom/movimento
// Arquivos de imagem (CBZ, CBR, CB7) já usam a imagem original.
// ------------------------------------------
export const TIER_BOOST = [2, 3.5, 5];

export function tierForZoom(zoom) {
  if (zoom > 3.5 + 0.001) return 2;
  if (zoom > 2 + 0.001) return 1;
  return 0;
}
