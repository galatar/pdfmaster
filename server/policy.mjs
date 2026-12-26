/**
 * Política de seguridad de contenido (CSP) de Pidefix online: lo que el navegador deja hacer
 * a la página. Es la pieza que impide enviar nada, y la usan el servidor (cabeceras) y el
 * build de Vite (etiqueta <meta> de index.html).
 */

/** @param {"'none'" | "'self'"} connect Destinos a los que se puede conectar el código. */
function csp(connect) {
  return [
    "default-src 'none'",
    // La directiva clave: fetch, XHR, WebSocket, EventSource y sendBeacon.
    `connect-src ${connect}`,
    `script-src 'self'${connect === "'self'" ? " 'wasm-unsafe-eval'" : ''}`,
    "worker-src 'self'",
    "style-src 'self'",
    "img-src 'self' blob: data:",
    "font-src 'self' blob: data:",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ');
}

/** La página y el worker de PDF.js, por donde pasan los PDF: no pueden conectarse a nada. */
export const PAGE_CSP = csp("'none'");

/**
 * Los workers del OCR y del NER descargan su modelo de este servidor la primera vez, así que
 * pueden conectarse a él y a nadie más. El servidor rechaza todo lo que no sea descargar un
 * archivo de la aplicación (ver app.mjs), de modo que tampoco sirven para subir nada.
 */
export const MODEL_WORKER_CSP = csp("'self'");

const MODEL_WORKERS = [/^\/ocr\/worker\.min\.js$/, /^\/assets\/ner\.worker-[\w-]+\.js$/];

/**
 * Un worker no hereda la CSP de la página: obedece a la que llega con su propio archivo.
 * @param {string} path Ruta del archivo, empezando por «/».
 */
export function cspFor(path) {
  const policy = MODEL_WORKERS.some((re) => re.test(path)) ? MODEL_WORKER_CSP : PAGE_CSP;
  // `frame-ancestors` solo vale como cabecera; en una etiqueta <meta> se ignora con un aviso.
  return `${policy}; frame-ancestors 'none'`;
}
