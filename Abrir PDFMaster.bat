@echo off
rem Lanzador de PDFMaster para Windows: doble clic y se abre en el navegador.
rem La primera vez instala y prepara la app; después solo la arranca.
rem Este archivo tiene que conservar los finales de línea CRLF (ver .gitattributes).
setlocal
chcp 65001 >nul
title PDFMaster
cd /d "%~dp0"

echo.
echo   PDFMaster · anonimiza, une y organiza PDFs sin salir de tu equipo
echo.

rem 1. Node.js instalado y con versión suficiente
where node >nul 2>nul
if errorlevel 1 goto :sin_node
node scripts\launch-check.mjs node
if errorlevel 1 goto :node_viejo

rem 2. Si ya está en marcha, basta con abrir el navegador
curl -s -o nul -m 2 http://localhost:4173/ >nul 2>nul
if errorlevel 1 goto :instalar
echo   PDFMaster ya estaba abierto: te lo muestro en el navegador.
start "" http://localhost:4173/
timeout /t 3 >nul
exit /b 0

rem 3. Dependencias: la primera vez o tras una actualización
:instalar
node scripts\launch-check.mjs install
if errorlevel 1 goto :construir
echo   Instalando lo necesario. Solo pasa la primera vez o tras actualizar;
echo   tarda uno o dos minutos y necesita conexión a internet.
echo.
call npm install
if errorlevel 1 goto :fallo_instalar

rem 4. Construir la app si falta o se ha quedado vieja
:construir
node scripts\launch-check.mjs build
if errorlevel 1 goto :arrancar
echo.
echo   Preparando la aplicación...
echo.
call npm run build
if errorlevel 1 goto :fallo_construir

rem 5. Arrancar y abrir el navegador
:arrancar
echo.
echo   Abriendo PDFMaster en tu navegador: http://localhost:4173
echo.
echo   Deja esta ventana abierta mientras la uses. Para salir, ciérrala.
echo   Tus PDF no salen de este ordenador.
echo.
call npm run preview -- --open
if errorlevel 1 goto :fallo_arrancar
exit /b 0

:sin_node
echo   No encuentro Node.js en este equipo.
echo   Descarga el instalador LTS de https://nodejs.org/es/download,
echo   instálalo con las opciones por defecto y vuelve a abrir este archivo.
echo   Si acabas de instalarlo, reinicia el ordenador.
goto :fin_error

:node_viejo
echo   Tu versión de Node.js es demasiado antigua; PDFMaster necesita la 20.19 o superior.
echo   Instala la versión LTS de https://nodejs.org/es/download y vuelve a abrir este archivo.
goto :fin_error

:fallo_instalar
echo.
echo   La instalación ha fallado. Revisa la conexión a internet y vuelve a intentarlo.
goto :fin_error

:fallo_construir
echo.
echo   No he podido preparar la aplicación. Los detalles están más arriba.
goto :fin_error

:fallo_arrancar
echo.
echo   PDFMaster se ha detenido con un error. Los detalles están más arriba.
goto :fin_error

:fin_error
echo.
pause
exit /b 1
