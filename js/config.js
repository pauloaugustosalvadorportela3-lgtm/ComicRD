// ==========================================
// CONFIGURAÇÃO — para renomear o app, troque APP_NAME e STORAGE_PREFIX
// (e veja a seção "Trocar o nome" do README para os demais arquivos).
// ==========================================

export const APP_NAME = "LeitorHQ";
export const STORAGE_PREFIX = "leitorhq";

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
