# Sustitutos de dependencias nativas

`@huggingface/transformers` declara `onnxruntime-node` (unos 208 MB) y `sharp` como
dependencias obligatorias, aunque solo se usan cuando la librería corre en Node. PDFMaster
la ejecuta únicamente en el navegador (worker del NER), con `onnxruntime-web`.

`package.json` los sustituye por estas carpetas vacías mediante `overrides`. Así `npm install`
no descarga binarios nativos ni ejecuta sus scripts de instalación. Si algo intentara
cargarlos en Node, fallaría con un mensaje claro en lugar de usar un módulo a medias.
