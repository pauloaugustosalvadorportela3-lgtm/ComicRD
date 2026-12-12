# ComicRD

Leitor local de HQs e mangás para CBZ, CBR, CB7 e PDF. Os arquivos adicionados ficam no armazenamento local do navegador/app.

## Estrutura

- `index.html`, `style.css`, `manifest.json`, `sw.js`: interface e PWA.
- `js/`: biblioteca, leitor, gestos, armazenamento e fontes dos formatos.
- `icons/`: ícones PWA enviados para este projeto.
- `vendor/libarchive/`: preenchida automaticamente com a distribuição oficial do libarchive.js.
- `scripts/prepare-assets.mjs`: prepara a pasta `www/` do Capacitor e copia os arquivos da biblioteca de arquivos compactados.
- `.github/workflows/build-android.yml`: fluxo de compilação do APK.

## Preparar localmente

Requer Node.js 22 ou superior.

```bash
npm install
npm run prepare:assets
npm start
```

Abra o endereço local mostrado pelo `serve`. Para testar CBR/CB7, rode `npm install` e `npm run prepare:assets` antes de iniciar o servidor.

## Gerar APK no GitHub

1. Envie todos os arquivos deste projeto para a branch `main` do repositório.
2. Abra a aba **Actions**.
3. Execute **Build ComicRD Android** (ou faça um push na `main`).
4. Quando terminar, abra a execução e baixe o artefato **ComicRD-APK**.

O workflow instala `libarchive.js` 2.0.2, copia sua pasta `dist` completa para `vendor/libarchive/` (incluindo o worker e arquivos auxiliares) e prepara `www/` antes de executar o Capacitor.

## Observações

- O worker não é um arquivo-fonte que deva ser escrito manualmente. Ele é distribuído pelo pacote oficial `libarchive.js`.
- O fluxo do GitHub Actions cria a plataforma Android em uma execução limpa. Se você decidir versionar a pasta `android/` no repositório, o passo `npx cap add android` deverá ser adaptado para `npx cap sync android`.
- O build é de depuração (`assembleDebug`). A criação do APK não substitui testes em um aparelho Android real.
