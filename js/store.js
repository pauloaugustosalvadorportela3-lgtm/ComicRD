// ==========================================
// PREFERÊNCIAS E PROGRESSO DE LEITURA (localStorage)
// ==========================================

import { STORAGE_PREFIX } from "./config.js";
import { readJSON, writeJSON } from "./utils.js";

const PROGRESS_KEY = `${STORAGE_PREFIX}:progress:v1`;
const MODE_KEY = `${STORAGE_PREFIX}-reading-direction`;

function readAll() {
  const data = readJSON(PROGRESS_KEY, {});
  return data && typeof data === "object" && !Array.isArray(data) ? data : {};
}

export function getProgress(bookId) {
  return readAll()[bookId] || null;
}

export function saveProgress(bookId, page, total) {
  const all = readAll();
  all[bookId] = { page, total, updated: Date.now() };
  writeJSON(PROGRESS_KEY, all);
}

export function removeProgress(bookId) {
  const all = readAll();
  delete all[bookId];
  writeJSON(PROGRESS_KEY, all);
}

// "ltr" = esquerda → direita (padrão) · "rtl" = modo mangá
export function getReadingMode() {
  try {
    return localStorage.getItem(MODE_KEY) === "rtl" ? "rtl" : "ltr";
  } catch (_) {
    return "ltr";
  }
}

export function setReadingMode(mode) {
  try {
    localStorage.setItem(MODE_KEY, mode === "rtl" ? "rtl" : "ltr");
  } catch (_) {
    // sem armazenamento: a escolha vale só até fechar o app
  }
}

// ------------------------------------------
// Modo de leitura: "horizontal" (uma página por vez) ou "vertical" (rolagem)
// ------------------------------------------

const LAYOUT_KEY = `${STORAGE_PREFIX}-layout-mode`;

export function getLayoutMode() {
  try {
    return localStorage.getItem(LAYOUT_KEY) === "vertical" ? "vertical" : "horizontal";
  } catch (_) {
    return "horizontal";
  }
}

export function setLayoutMode(mode) {
  try {
    localStorage.setItem(LAYOUT_KEY, mode === "vertical" ? "vertical" : "horizontal");
  } catch (_) {
    // sem armazenamento: a escolha vale só até fechar o app
  }
}
