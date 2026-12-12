# LeitorHQ

Leitor de HQs e mangás para **CBZ, CBR, CB7 e PDF**, feito para rodar como site (PWA) e virar APK com Capacitor.
"LeitorHQ" é um nome provisório (veja *Trocar o nome*).

## Como funciona

Não há servidor nem banco de dados. A pessoa adiciona arquivos do próprio aparelho; eles ficam guardados no navegador (IndexedDB), com capa, favoritos e progresso de leitura.

Os quatro formatos passam pelo **mesmo leitor**. Cada formato só precisa devolver "quantas páginas tem" e "me dê a página N como imagem" (`js/sources/`), então zoom, gestos, modo mangá, retomada e tela cheia funcionam igual em todos.

```
index.html, style.css, manifest.json, sw.js
js/
  app.js          biblioteca (adicionar, buscar, favoritos, abrir)
  reader.js       leitor único
  gestures.js     pinça, arrastar, deslizar, toque nas bordas, toque duplo
  db.js           IndexedDB (livros e arquivos)
  store.js        progresso e modo de leitura (localStorage)
  config.js       nome do app e endereços das bibliotecas
  utils.js
  sources/
    index.js      descobre o formato pelo conteúdo e abre
    zip.js        CBZ (leitor próprio, sem biblioteca)
    archive.js    CBR e CB7 (libarchive.js)
    pdf.js        PDF (pdf.js)
vendor/libarchive/  worker-bundle.js do libarchive.js 2.0.2
icons/              ícones (SVG e PNG)
capacitor.config.json, package.json, .github/workflows/build-android.yml
```

### CBZ
O leitor de CBZ não usa biblioteca: lê o índice do ZIP e descompacta cada página só quando ela é aberta (com `DecompressionStream`; se o navegador não tiver, baixa o fflate como reserva). Abrir um CBZ grande é rápido e usa pouca memória. Não suporta ZIP64 (mais de 4 GB) nem CBZ com senha — nesses casos mostra uma mensagem clara.

### Detecção do formato
O tipo vem dos primeiros bytes do arquivo, não da extensão. Um `.cbr` que na verdade é ZIP abre normalmente.

## Rodar no computador

Precisa de um servidor local (módulos JS não abrem direto pelo arquivo):

```
npx serve .
```

ou `python3 -m http.server 8000` e abra `http://localhost:8000`.

**Antes de abrir CBR/CB7:** copie a pasta `vendor/libarchive` do QuadrinhosGST para cá (ela precisa conter `worker-bundle.js`). Sem ela, CBZ e PDF funcionam, mas CBR/CB7 não.

CBR, CB7 e PDF baixam suas bibliotecas de um CDN (esm.sh e jsDelivr) na primeira vez que são usados; depois o service worker as guarda em cache.

## Gerar o APK

O fluxo é o mesmo do QuadrinhosGST: envie o projeto para o GitHub e rode **Actions → Build LeitorHQ APK**. O APK (debug) sai como artefato `LeitorHQ-APK`. O botão "voltar" do Android fecha o leitor antes de sair do app.

## Controles do leitor

- Deslizar ou tocar nas bordas: virar a página (invertido no Modo Mangá)
- Tocar no centro: esconder/mostrar os controles
- Pinça, toque duplo ou botões + e −: zoom; arrastar para mover quando ampliado
- Teclado: setas, PageUp/PageDown, Espaço, Home/End, + e −, F (tela cheia), Esc
- Ctrl/⌘ + roda do mouse: zoom

## Trocar o nome

1. `js/config.js` → `APP_NAME` e `STORAGE_PREFIX`
2. `index.html` → `<title>`, logo e textos
3. `manifest.json` → `name` e `short_name`
4. `capacitor.config.json` → `appId` e `appName`
5. `package.json` e `.github/workflows/build-android.yml` → nome
6. `sw.js` → `CACHE_NAME`

## Limitações conhecidas

- Páginas de PDF são desenhadas como imagem em resolução 2× a da tela; o zoom é nítido até cerca de 200% e fica mais suave acima disso (diferente do leitor de PDF do QuadrinhosGST, que redesenha ao ampliar).
- Os arquivos ficam no aparelho: se a pessoa limpar os dados do navegador/app, a biblioteca some. O navegador pode recusar arquivos muito grandes por falta de espaço.
- No iPhone, o Safari não tem tela cheia para elementos da página.
