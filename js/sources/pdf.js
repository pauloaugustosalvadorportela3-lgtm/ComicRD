// ==========================================
// LEITOR DE PDF — via pdf.js
// Cada página vira uma imagem em resolução um pouco acima da tela,
// o que deixa o zoom nítido sem estourar a memória.
// ==========================================

import { PDFJS_URL, PDFJS_WORKER_URL } from "../config.js";

const ZOOM_HEADROOM = 2;      // resolução extra para ampliar
const MAX_SIDE = 4096;        // px
const MAX_PIXELS = 16_000_000;

let pdfjsPromise = null;

function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import(PDFJS_URL)
      .then(library => {
        library.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
        return library;
      })
      .catch(error => {
        pdfjsPromise = null;
        throw error;
      });
  }

  return pdfjsPromise;
}

function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      blob => blob ? resolve(blob) : reject(new Error("Falha ao gerar a imagem da página.")),
      "image/jpeg",
      0.92
    );
  });
}

export async function openPdf(file, onStatus = () => {}) {
  onStatus("Carregando o leitor de PDF...");
  const library = await loadPdfJs();

  onStatus("Abrindo o PDF...");
  const url = URL.createObjectURL(file);
  const task = library.getDocument({ url, withCredentials: false });

  let pdf;

  try {
    pdf = await task.promise;
  } catch (error) {
    URL.revokeObjectURL(url);

    if (error?.name === "PasswordException") {
      throw new Error("Este PDF está protegido por senha.");
    }

    throw new Error("Não foi possível abrir este PDF. O arquivo pode estar corrompido.");
  }

  return {
    format: "pdf",
    pageCount: pdf.numPages,

    // target = tamanho da área de leitura em pixels reais da tela.
    async getPage(index, target = {}) {
      const page = await pdf.getPage(index + 1);

      try {
        const base = page.getViewport({ scale: 1 });
        const targetWidth = target.width || 1200;
        const targetHeight = target.height || 1600;
        const zoomQuality = Math.max(1, Number(target.zoom) || 1);

        let scale = Math.min(targetWidth / base.width, targetHeight / base.height) * ZOOM_HEADROOM * zoomQuality;
        scale = Math.min(
          scale,
          MAX_SIDE / Math.max(base.width, base.height),
          Math.sqrt(MAX_PIXELS / (base.width * base.height))
        );
        scale = Math.max(0.5, scale);

        const viewport = page.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);

        const context = canvas.getContext("2d", { alpha: false });
        await page.render({ canvasContext: context, viewport }).promise;

        const blob = await canvasToBlob(canvas);
        canvas.width = 0;
        canvas.height = 0;

        return blob;
      } finally {
        page.cleanup();
      }
    },

    destroy() {
      pdf.destroy();
      URL.revokeObjectURL(url);
    }
  };
}
