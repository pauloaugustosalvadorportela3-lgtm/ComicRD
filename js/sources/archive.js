// ==========================================
// LEITOR DE CBR (RAR) e CB7 (7-Zip) — via libarchive.js
// A biblioteca só é baixada quando alguém abre um desses formatos.
// ==========================================

import {
  IMAGE_EXTENSIONS,
  LIBARCHIVE_URL,
  LIBARCHIVE_WORKER_URL
} from "../config.js";
import { naturalCompare } from "../utils.js";

let archivePromise = null;

function loadArchive() {
  if (!archivePromise) {
    archivePromise = import(LIBARCHIVE_URL)
      .then(({ Archive }) => {
        Archive.init({ workerUrl: LIBARCHIVE_WORKER_URL });
        return Archive;
      })
      .catch(error => {
        archivePromise = null;
        throw error;
      });
  }

  return archivePromise;
}

function collectImages(tree, parentPath = "", result = []) {
  if (!tree || typeof tree !== "object") return result;

  for (const [name, value] of Object.entries(tree)) {
    const path = parentPath ? `${parentPath}/${name}` : name;

    if (value && typeof value.extract === "function") {
      const fileName = path.split("/").pop();

      if (
        IMAGE_EXTENSIONS.test(fileName) &&
        !fileName.startsWith(".") &&
        !path.startsWith("__MACOSX/")
      ) {
        result.push({ path, compressedFile: value });
      }

      continue;
    }

    if (value && typeof value === "object") {
      collectImages(value, path, result);
    }
  }

  return result;
}

export async function openArchive(file, format, onStatus = () => {}) {
  onStatus("Carregando o descompactador...");
  const Archive = await loadArchive();

  onStatus("Abrindo o arquivo...");
  const archiveFile = file instanceof File
    ? file
    : new File([file], "arquivo", { type: file.type });

  const archive = await Archive.open(archiveFile);

  onStatus("Lendo a lista de páginas...");
  const tree = await archive.getFilesObject();

  const pages = collectImages(tree)
    .sort((a, b) => naturalCompare(a.path, b.path));

  if (!pages.length) {
    throw new Error(
      `Não encontrei imagens JPG, PNG, WEBP ou GIF dentro deste ${format.toUpperCase()}.`
    );
  }

  return {
    format,
    pageCount: pages.length,
    getPage: index => pages[index].compressedFile.extract(),
    destroy() {
      try {
        archive.close?.();
      } catch (_) {
        // nada a liberar
      }
    }
  };
}
