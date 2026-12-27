# Pidefix online

Pidefix servido desde un servidor, para quien se conecte desde una IP autorizada. El servidor entrega la aplicación y nada más: los PDF se abren, se procesan y se guardan en el equipo de cada persona. No hay cuentas, cookies ni estadísticas. El servidor propio tampoco registra las visitas; [en Vercel sí quedan registradas](#en-vercel).

## Qué impide que se suba algo

1. **El navegador lo tiene prohibido.** La página lleva una política de seguridad (`connect-src 'none'`) con la que el navegador bloquea cualquier envío, también hacia este servidor. Solo los motores del OCR y de nombres pueden conectarse, y únicamente a este servidor, para descargar su modelo.
2. **El servidor lo rechaza.** Solo contesta a peticiones de descarga de los archivos de la aplicación. Un envío (POST, PUT, un formulario) o una dirección con datos añadidos recibe un error, sin leer ni guardar el contenido.
3. **La aplicación lo comprueba.** Al abrirse intenta mandar una frase de prueba. Si el navegador no confirma que la ha bloqueado, las herramientas no se abren.
4. **Los tests lo vigilan.** `npm test` falla si alguien añade código que use la red o guarde datos en el navegador.

Cualquiera puede verificarlo desde el botón **«Compruébalo tú»**, desconectando la red con la página abierta o mirando la pestaña *Red* de las herramientas del navegador.

### Lo que no puede garantizar

- **Las extensiones del navegador** con permiso para leer páginas ven también esta, como cualquier otra. Un equipo infectado, igual.
- **Quien controle el servidor** podría cambiar la aplicación por otra. Limita quién puede entrar en él y usa siempre HTTPS, que impide cambiarla por el camino.
- **La IP identifica una red, no a una persona:** entra cualquiera que salga a internet por una dirección autorizada.

## Ponerlo en marcha

Hace falta Node.js 20.19 o superior.

```bash
git clone -b online https://github.com/galatar/pdfmaster.git pidefix-online
cd pidefix-online
npm install
npm run download:ner    # opcional: detector de nombres, 135 MB. Sin él, la opción no aparece
npm run build
cp server/allowed-ips.example.txt server/allowed-ips.txt
```

Escribe en `server/allowed-ips.txt` las IP o los rangos que pueden entrar, uno por línea. Ese archivo no se sube a Git. Si falta, está vacío o tiene una línea mal escrita, el servidor no arranca. Tras cambiarlo hay que reiniciar.

Para servirla en otra máquina basta con copiar `server/` y `dist-online/`: el servidor no usa `node_modules`.

### Opción A: con un proxy delante que ponga el HTTPS (nginx, Apache, Caddy…)

```bash
TRUSTED_PROXIES=127.0.0.1 npm start
```

Escucha en `127.0.0.1:8080`. `TRUSTED_PROXIES` es la IP desde la que se conecta el proxy, que tiene que:

- **mandar la IP del visitante** en `X-Forwarded-For`. En nginx: `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`
- **respetar las cabeceras** de Pidefix, sin quitar ni cambiar `Content-Security-Policy`;
- **no guardar las visitas**, si quieres que no quede registro de las IP. En nginx: `access_log off;`

### Opción B: con el certificado en el propio Pidefix

```bash
TLS_CERT=/ruta/cert.pem TLS_KEY=/ruta/clave.pem PORT=443 npm start
```

### Comprueba la entrada antes de avisar a nadie

1. Desde una red autorizada, la página se abre.
2. Desde una que no lo está (por ejemplo, el móvil con datos) sale «Conexión no autorizada» y la IP con la que has llegado.

Si en el segundo caso se abre, el proxy no está mandando la IP del visitante: revisa la opción A.

| Variable | Para qué | Por defecto |
| --- | --- | --- |
| `PORT` | Puerto | `8080` |
| `HOST` | Interfaz en la que escucha | `127.0.0.1`; con certificado propio, todas |
| `TLS_CERT`, `TLS_KEY` | Certificado y clave | sin HTTPS propio |
| `TRUSTED_PROXIES` | IP de los proxies, separadas por comas | ninguna |
| `ALLOWED_IPS_FILE` | Otra ruta para la lista | `server/allowed-ips.txt` |

## En Vercel

`vercel.json` publica la misma aplicación sin el servidor de `server/`: Vercel entrega los archivos con las mismas cabeceras (lo comprueba `server/vercel.test.ts`) y su firewall decide quién entra. Las IP se escriben en el firewall del proyecto, nunca en el repositorio.

Qué cambia respecto al servidor propio:

- **Vercel registra las visitas:** IP, hora y archivos descargados. Los PDF no le llegan. El build lleva `PIDEFIX_HOST=vercel`, que hace que la app lo cuente en «Compruébalo tú».
- **Una dirección con datos añadidos** (`/?algo`) no da error y queda en ese registro. La aplicación nunca genera direcciones así.
- **El plan gratuito** es solo para uso personal o no comercial.

El proyecto necesita, en este orden:

1. **Regla del firewall** (*Firewall → Configure*), publicada antes del primer despliegue: denegar si *IP Address* no es ninguna de las autorizadas (*Is not any of*; admite rangos).
2. **Rama de producción** `online` y despliegues de vista previa desactivados, para que los cambios de `main` no se publiquen.
3. **Barra de Vercel** (*Vercel Toolbar*) y analítica desactivadas.

Para publicar, desde una copia limpia de la rama y con el proyecto ya enlazado (`vercel link`):

```bash
vercel deploy --prod
```

Si el proyecto está conectado al repositorio de GitHub, no hace falta: cada push a `online` se publica solo. Para cambiar las IP basta con editar esa regla; no hace falta volver a desplegar.

## Probarla en tu equipo

```bash
npm run build
npm run preview
```

Abre <http://localhost:4173>. En este modo solo se entra desde el propio equipo y no usa la lista de IP.

## Mantenerla al día con la versión local

Las mejoras se hacen en `main` y se traen aquí:

```bash
git switch online
git merge main
npm install
npm test
npm run build
```
