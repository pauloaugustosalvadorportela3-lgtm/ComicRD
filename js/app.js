// ==========================================
// BIBLIOTECA — adicionar arquivos, listar, buscar e abrir no leitor
// ==========================================

import { APP_NAME } from "./config.js";
import {
  escapeHTML,
  formatFileSize,
  normalizeText,
  showToast
} from "./utils.js";
import {
  addBook,
  deleteBook,
  getBookFile,
  listBooks,
  updateBook
} from "./db.js";
import { getProgress, removeProgress, saveProgress } from "./store.js";
import { FORMAT_LABELS, openSource, sniffFormat } from "./sources/index.js";
import { handleBack, openReader } from "./reader.js";

const $ = id => document.getElementById(id);

const grid = $("grid");
const emptyState = $("emptyState");
const noResults = $("noResults");
const searchInput = $("searchInput");
const sortSelect = $("sortSelect");
const fileInput = $("fileInput");
const dropOverlay = $("dropOverlay");
const chips = [...document.querySelectorAll(".chip")];

let books = [];
let filter = "all";
let query = "";
const coverUrls = new Map();

// ------------------------------------------
// Dados auxiliares
// ------------------------------------------

function newId() {
  return globalThis.crypto?.randomUUID?.() ||
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function titleFromFileName(name) {
  return name
    .replace(/\.[^.]+$/, "")
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim() || name;
}

function progressOf(book) {
  const progress = getProgress(book.id);
  const total = progress?.total || book.pages || 0;

  if (!progress || !total) return { page: 0, total, ratio: 0, finished: false };

  return {
    page: progress.page,
    total,
    ratio: Math.min(1, progress.page / total),
    finished: progress.page >= total
  };
}

// ------------------------------------------
// Lista
// ------------------------------------------

function visibleBooks() {
  const text = normalizeText(query);

  const list = books.filter(book => {
    if (text && !normalizeText(book.title).includes(text)) return false;
    if (filter === "favorites") return book.favorite;

    if (filter === "reading") {
      const { page, finished } = progressOf(book);
      return page > 0 && !finished;
    }

    return true;
  });

  const order = sortSelect.value;

  list.sort((a, b) => {
    if (order === "name") {
      return a.title.localeCompare(b.title, "pt-BR", { numeric: true, sensitivity: "base" });
    }

    if (order === "added") return b.addedAt - a.addedAt;

    return (b.lastRead || 0) - (a.lastRead || 0) || b.addedAt - a.addedAt;
  });

  return list;
}

function coverUrl(book) {
  if (!book.cover) return "";

  if (!coverUrls.has(book.id)) {
    coverUrls.set(book.id, URL.createObjectURL(book.cover));
  }

  return coverUrls.get(book.id);
}

function cardHTML(book) {
  const title = escapeHTML(book.title);
  const label = FORMAT_LABELS[book.format] || "";
  const cover = coverUrl(book);
  const { page, total, ratio, finished } = progressOf(book);

  const progressText = finished
    ? "Concluído"
    : page > 0
      ? `Página ${page} de ${total}`
      : "Não iniciado";

  const meta = [formatFileSize(book.size), book.pages ? `${book.pages} páginas` : ""]
    .filter(Boolean)
    .join(" · ");

  return `
    <article class="card" data-id="${escapeHTML(book.id)}">
      <button class="card-open" type="button" data-action="open"
        aria-label="Ler ${title}">
        <span class="cover">
          ${cover
            ? `<img src="${cover}" alt="" loading="lazy" draggable="false">`
            : `<span class="cover-placeholder">${escapeHTML(label)}</span>`}
          <span class="badge">${escapeHTML(label)}</span>
        </span>
      </button>

      <button class="fav-btn" type="button" data-action="favorite"
        aria-pressed="${book.favorite}"
        aria-label="${book.favorite ? "Remover dos favoritos" : "Adicionar aos favoritos"}">
        ${book.favorite ? "★" : "☆"}
      </button>

      <div class="card-body">
        <h3 class="card-title" title="${title}">${title}</h3>
        <p class="card-meta">${escapeHTML(meta)}</p>
        <div class="progress-line" aria-hidden="true">
          <span style="width:${Math.round(ratio * 100)}%"></span>
        </div>
        <p class="card-progress">${progressText}</p>
        <div class="card-actions">
          <button type="button" data-action="rename">Renomear</button>
          <button type="button" data-action="delete">Excluir</button>
        </div>
      </div>
    </article>`;
}

function render() {
  const list = visibleBooks();

  grid.innerHTML = list.map(cardHTML).join("");

  // Libera as capas de livros que saíram da lista.
  for (const [id, url] of coverUrls) {
    if (!books.some(book => book.id === id)) {
      URL.revokeObjectURL(url);
      coverUrls.delete(id);
    }
  }

  emptyState.hidden = books.length > 0;
  noResults.hidden = !books.length || list.length > 0;
  $("toolbar").hidden = !books.length;
}

// ------------------------------------------
// Adicionar arquivos
// ------------------------------------------

async function makeCover(source) {
  try {
    const blob = await source.getPage(0, { width: 480, height: 720 });
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, 360 / bitmap.width);

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();

    return await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.8));
  } catch (error) {
    console.warn("Não foi possível criar a capa:", error);
    return null;
  }
}

let adding = false;

async function addFiles(fileList) {
  const files = [...fileList];
  if (!files.length || adding) return;

  adding = true;
  document.body.classList.add("busy");
  navigator.storage?.persist?.().catch(() => {});

  let added = 0;
  let duplicates = 0;
  const failures = [];

  for (const [position, file] of files.entries()) {
    showToast(`Adicionando ${position + 1} de ${files.length}: ${file.name}`, 60000);

    try {
      const format = await sniffFormat(file);

      if (!format) {
        failures.push(`${file.name} (formato não reconhecido)`);
        continue;
      }

      const signature = `${file.name}|${file.size}|${file.lastModified}`;

      if (books.some(book => book.signature === signature)) {
        duplicates += 1;
        continue;
      }

      const source = await openSource(file);
      const cover = await makeCover(source);
      const pages = source.pageCount;
      source.destroy();

      const book = {
        id: newId(),
        title: titleFromFileName(file.name),
        fileName: file.name,
        size: file.size,
        format,
        pages,
        signature,
        addedAt: Date.now(),
        lastRead: 0,
        favorite: false,
        cover
      };

      await addBook(book, file);
      books.push(book);
      added += 1;
      render();
    } catch (error) {
      console.error("Erro ao adicionar arquivo:", error);

      const reason = error?.name === "QuotaExceededError"
        ? "sem espaço no dispositivo"
        : error.message;

      failures.push(`${file.name} (${reason})`);
    }
  }

  adding = false;
  document.body.classList.remove("busy");

  const parts = [];
  if (added) parts.push(`${added} adicionado${added > 1 ? "s" : ""}`);
  if (duplicates) parts.push(`${duplicates} já existia${duplicates > 1 ? "m" : ""}`);
  if (failures.length) parts.push(`falhou: ${failures.join("; ")}`);

  showToast(parts.join(" · ") || "Nada foi adicionado.", failures.length ? 6000 : 3000);
}

// ------------------------------------------
// Ações dos cartões
// ------------------------------------------

async function openBook(book) {
  let blob;

  try {
    blob = await getBookFile(book.id);
  } catch (error) {
    console.error(error);
  }

  if (!blob) {
    showToast("Não encontrei o arquivo no dispositivo. Adicione-o novamente.");
    return;
  }

  const file = new File([blob], book.fileName, { type: blob.type });
  const saved = getProgress(book.id);

  // Se já terminou, recomeça do início; senão, continua de onde parou.
  const startPage = saved && saved.page < (saved.total || Infinity) ? saved.page : 1;

  openReader({
    file,
    title: book.title,
    startPage,
    onPageChange: (page, total) => saveProgress(book.id, page, total),
    onClose: () => {
      book.lastRead = Date.now();
      updateBook(book.id, { lastRead: book.lastRead }).catch(() => {});
      render();
    }
  });
}

async function toggleFavorite(book) {
  book.favorite = !book.favorite;
  await updateBook(book.id, { favorite: book.favorite }).catch(() => {});
  render();
}

async function renameBook(book) {
  const name = window.prompt("Novo título:", book.title);
  if (name === null) return;

  const title = name.trim();
  if (!title) return;

  book.title = title;
  await updateBook(book.id, { title }).catch(() => {});
  render();
}

async function removeBook(book) {
  if (!window.confirm(`Excluir "${book.title}" da biblioteca?`)) return;

  try {
    await deleteBook(book.id);
  } catch (error) {
    showToast("Não foi possível excluir. Tente novamente.");
    return;
  }

  removeProgress(book.id);
  books = books.filter(item => item.id !== book.id);
  render();
}

grid.addEventListener("click", event => {
  const button = event.target.closest("[data-action]");
  const card = event.target.closest(".card");
  if (!button || !card) return;

  const book = books.find(item => item.id === card.dataset.id);
  if (!book) return;

  const actions = {
    open: openBook,
    favorite: toggleFavorite,
    rename: renameBook,
    delete: removeBook
  };

  actions[button.dataset.action]?.(book);
});

// ------------------------------------------
// Busca, filtros e ordem
// ------------------------------------------

searchInput.addEventListener("input", () => {
  query = searchInput.value;
  render();
});

sortSelect.addEventListener("change", render);

chips.forEach(chip => {
  chip.addEventListener("click", () => {
    filter = chip.dataset.filter;
    chips.forEach(item => {
      item.classList.toggle("is-active", item === chip);
      item.setAttribute("aria-pressed", String(item === chip));
    });
    render();
  });
});

// ------------------------------------------
// Adicionar: botão, seletor de arquivos e arrastar e soltar
// ------------------------------------------

document.querySelectorAll("[data-add]").forEach(button => {
  button.addEventListener("click", () => fileInput.click());
});

fileInput.addEventListener("change", () => {
  addFiles(fileInput.files).finally(() => { fileInput.value = ""; });
});

let dragDepth = 0;
const hasFiles = event => [...(event.dataTransfer?.types || [])].includes("Files");

window.addEventListener("dragenter", event => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragDepth += 1;
  dropOverlay.hidden = false;
});

window.addEventListener("dragover", event => {
  if (hasFiles(event)) event.preventDefault();
});

window.addEventListener("dragleave", event => {
  if (!hasFiles(event)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) dropOverlay.hidden = true;
});

window.addEventListener("drop", event => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragDepth = 0;
  dropOverlay.hidden = true;
  addFiles(event.dataTransfer.files);
});

// ------------------------------------------
// Android: botão "voltar" e service worker
// ------------------------------------------

const capacitorApp = window.Capacitor?.Plugins?.App;

capacitorApp?.addListener?.("backButton", () => {
  if (!handleBack()) capacitorApp.exitApp?.();
});

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  navigator.serviceWorker.register("./sw.js").catch(error => {
    console.warn("Service worker não registrado:", error);
  });
}

// ------------------------------------------
// Início
// ------------------------------------------

async function start() {
  document.title = `${APP_NAME} — Seus quadrinhos e mangás`;

  try {
    books = await listBooks();
  } catch (error) {
    console.error("Erro ao abrir a biblioteca:", error);
    showToast("Não foi possível abrir a biblioteca neste navegador.", 6000);
  }

  render();
}

start();
