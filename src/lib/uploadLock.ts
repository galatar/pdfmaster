/**
 * Comprueba que el navegador tiene prohibido enviar datos desde esta página. No se fía de la
 * configuración: intenta de verdad enviar un texto de prueba y espera a que el navegador avise
 * de que lo ha bloqueado. Es el único código de la app que intenta conectarse a algo
 * (lo vigila noNetwork.test.ts), y nunca maneja datos del usuario.
 */
export type UploadLock = 'checking' | 'locked' | 'unprotected';

const TEST_BODY = 'Prueba de Pidefix: esto no debería llegar a ningún sitio.';

/** «.invalid» es un dominio reservado que no existe: ni sin bloqueo llegaría la prueba a nadie. */
export const OTHER_SITE = 'https://otra-web.invalid/';

/** true solo si el navegador confirma que ha bloqueado el envío. */
export function isUploadBlocked(url: string, timeoutMs = 3000): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (blocked: boolean) => {
      clearTimeout(timer);
      document.removeEventListener('securitypolicyviolation', onViolation);
      resolve(blocked);
    };
    const onViolation = (event: SecurityPolicyViolationEvent) => {
      if (event.effectiveDirective !== 'connect-src' || event.disposition !== 'enforce') return;
      if (event.blockedURI.startsWith(new URL(url).origin)) finish(true);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    document.addEventListener('securitypolicyviolation', onViolation);
    // Si falla sin aviso del navegador (por ejemplo, sin red) no prueba nada: decide el plazo.
    fetch(url, { method: 'POST', body: TEST_BODY }).then(
      () => finish(false),
      () => undefined,
    );
  });
}

let startupCheck: Promise<boolean> | null = null;

/** Comprobación al abrir la página; se hace una sola vez. */
export function checkUploadLock(): Promise<boolean> {
  if (!startupCheck) {
    console.info(
      'Pidefix va a intentar un envío de prueba. El error de «Content Security Policy» que ' +
        'aparece al lado es lo esperado: es tu navegador bloqueándolo.',
    );
    startupCheck = isUploadBlocked(window.location.href);
  }
  return startupCheck;
}
