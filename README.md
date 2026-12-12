# ComicRD

Leitor de HQs e mangás para **CBZ, CBR, CB7 e PDF**, feito para rodar como site (PWA) e virar APK com Capacitor.
"ComicRD" é um nome provisório (veja *Trocar o nome*).

## Como funciona

Não há servidor nem banco de dados. A pessoa adiciona arquivos do próprio aparelho; eles ficam guardados no navegador (IndexedDB), com capa, favoritos e progresso de leitura.

Os quatro formatos passam pelo **mesmo leitor**. Cada formato só precisa devolver "quantas páginas tem" e "me dê a página N como imagem" (`js/sources/`), então zoom, gestos, modo mangá, retomada e tela cheia funcionam igual em todos.

```
index.html, style.css, manifest.json, sw.js
js/
  app.js          biblioteca (arquivos, coleções, busca, estatísticas, botão +)
  reader.js       leitor único (horizontal e vertical)
  vertical-view.js  leitor vertical com carregamento progressivo
  gestures.js     pinça, arrastar, deslizar, toque nas bordas, toque duplo
  stats.js        registro e leitura das estatísticas
  db.js           IndexedDB (livros, arquivos, coleções, estatísticas)
  store.js        progresso e preferências de leitura (localStorage)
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

**CBR e CB7 precisam de `vendor/libarchive/worker-bundle.js` e `libarchive.wasm`.** Eles não vêm no projeto. Para colocá-los:

```
npm install
npm run vendor:libarchive
```

e envie a pasta `vendor/libarchive` para o GitHub (o site publicado precisa dela; o APK a recebe sozinho, porque o workflow roda o mesmo script). Também serve copiar a pasta que já funciona no QuadrinhosGST. Sem esses arquivos, CBZ e PDF funcionam normalmente.

CBR, CB7 e PDF baixam suas bibliotecas de um CDN (esm.sh e jsDelivr) na primeira vez que são usados; depois o service worker as guarda em cache.

## Gerar o APK

O fluxo é o mesmo do QuadrinhosGST: envie o projeto para o GitHub e rode **Actions → Build ComicRD APK**. O APK (debug) sai como artefato `ComicRD-APK`. O botão "voltar" do Android fecha o leitor antes de sair do app.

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


## Novidades desta versão

- **Leitor vertical ou horizontal** (engrenagem do leitor). A escolha é salva e vale para todos os arquivos e formatos. Trocar de modo mantém a página e o progresso. No vertical, só as páginas próximas ficam na memória; zoom por pinça, toque duplo, Ctrl+roda ou botões.
- **Coleções**: botão **+** → *Criar coleção*. Um arquivo fica em no máximo uma coleção; o arquivo em si não é copiado nem apagado. Arquivos agrupados saem da biblioteca principal e aparecem dentro da coleção, com progresso, capa e favorito próprios. Dentro da coleção: adicionar arquivos, tirar da coleção, renomear, excluir (os arquivos voltam à biblioteca) e **Ordenar por** A–Z, Z–A ou Favoritos, salvo por coleção.
- **Busca** por nome de arquivo e de coleção, junto com os filtros Todos / Lendo / Favoritos. Achou um arquivo que está numa coleção? O cartão traz um atalho "Em: nome da coleção".
- **Estatísticas** (ícone no cabeçalho): hoje, sequência de dias e últimos 7 dias. Conta o tempo só com o app visível e em uso (2 min sem interação pausam a contagem) e cada página uma vez por dia, depois de ficar 0,8 s na tela. Nada é estimado retroativamente.
- **Botão flutuante +** no lugar do botão do cabeçalho: *Adicionar arquivo* e *Criar coleção*.
- **Renomear** em verde-aqua e **Excluir** em vermelho nos cartões.

### Dados existentes
O banco subiu da versão 1 para a 2 apenas **acrescentando** as lojas `collections` e `stats`. Livros, arquivos, capas, favoritos e progresso não são alterados nem apagados. Arquivos antigos não têm coleção e continuam na biblioteca principal.


## Melhorias desta rodada

- **PDF mais nítido ao ampliar.** Até 200%: página inteira em resolução 2× da tela. Acima de 200%: a página é refeita em resolução 3,5×. Acima de 350% (leitor horizontal): a parte visível é refeita na resolução exata da tela e de novo a cada zoom ou movimento relevante, então fica nítida em qualquer ampliação sem gastar memória com a página inteira. No leitor vertical, acima de 350% as páginas visíveis são refeitas em resolução 4×. CBZ, CBR e CB7 já usam a imagem original, então não precisam disso.
- **Toque nas extremidades vira a página mesmo com zoom** (no leitor horizontal; a próxima página abre em 100%). Toque no centro continua escondendo os controles e toque duplo continua alternando o zoom.
- **Ícone de configurações do leitor** refeito (engrenagem completa).
- **O botão + dentro de uma coleção** só coloca arquivos nela: *Importar do dispositivo* (o arquivo novo já entra na coleção; se já existir solto na biblioteca, apenas é movido, sem duplicar; se estiver em outra coleção, não é puxado e o aviso diz onde está) e *Adicionar da biblioteca* (arquivos já importados e sem coleção). O botão "+ Arquivos" do cabeçalho da coleção foi removido. Arrastar arquivos para uma coleção aberta (computador) também importa direto para ela.
