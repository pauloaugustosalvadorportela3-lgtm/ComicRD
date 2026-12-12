// ==========================================
// LEITOR DE PDF — via pdf.js
// Cada página vira uma imagem em resolução um pouco acima da tela. Ao ampliar,
// o leitor pede a mesma página em resolução maior (getPage com "boost") e,
// em zoom muito alto, só a parte visível (getRegion), sempre dentro de um
// limite de pixels para não estourar a memória do celular.
// ==========================================

import { PDFJS_URL, PDFJS_WORKER_URL } from "../config.js";

const BASE_BOOST = 2;         // resolução extra padrão (zoom até 200%)
const MAX_SIDE = 8192;        // px
const MAX_PIXELS = (navigator.deviceMemory || 4) <= 2 ? 10_000_000 : 20_000_000;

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

    // Este formato sabe refazer a página em resolução maior e por região.
    supportsHiRes: true,
    supportsRegion: true,

    // target = tamanho da área de leitura em pixels reais da tela;
    // target.boost = quantas vezes essa resolução (padrão: 2).
    async getPage(index, target = {}) {
      const page = await pdf.getPage(index + 1);

      try {
        const base = page.getViewport({ scale: 1 });
        const targetWidth = target.width || 1200;
        const targetHeight = target.height || 1600;

        let scale = Math.min(targetWidth / base.width, targetHeight / base.height) *
          (target.boost || BASE_BOOST);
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

    // Desenha só um retângulo da página (frações de 0 a 1), com
    // pixelWidth × pixelHeight pixels: nitidez total em qualquer zoom.
    async getRegion(index, region) {
      const page = await pdf.getPage(index + 1);

      try {
        const base = page.getViewport({ scale: 1 });

        let pixelWidth = Math.max(1, Math.round(region.pixelWidth));
        let pixelHeight = Math.max(1, Math.round(region.pixelHeight));
        const shrink = Math.min(1, Math.sqrt(MAX_PIXELS / (pixelWidth * pixelHeight)));

        pixelWidth = Math.max(1, Math.round(pixelWidth * shrink));
        pixelHeight = Math.max(1, Math.round(pixelHeight * shrink));

        // Pixels por unidade do PDF para que a região caiba exatamente no canvas.
        const scale = pixelWidth / (region.width * base.width);
        const viewport = page.getViewport({ scale });

        const canvas = document.createElement("canvas");
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;

        const context = canvas.getContext("2d", { alpha: false });
        await page.render({
          canvasContext: context,
          viewport,
          transform: [1, 0, 0, 1, -region.x * viewport.width, -region.y * viewport.height]
        }).promise;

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
