import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 8080;

const listarArchivosPorExtension = (extension) => {
  const carpetas = [
    __dirname,
    path.join(__dirname, 'descargas'),
    path.join(__dirname, 'public'),
    path.join(__dirname, 'public', 'descargas')
  ];
  const extLower = extension.toLowerCase();
  const vistos = new Set();
  const encontrados = [];

  for (const carpeta of carpetas) {
    if (!fs.existsSync(carpeta)) continue;
    let entradas = [];
    try {
      entradas = fs.readdirSync(carpeta, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entrada of entradas) {
      if (!entrada.isFile()) continue;
      if (!entrada.name.toLowerCase().endsWith(extLower)) continue;
      const clave = entrada.name.toLowerCase();
      if (vistos.has(clave)) continue;
      vistos.add(clave);

      const rutaAbsoluta = path.join(carpeta, entrada.name);
      const stats = fs.statSync(rutaAbsoluta);
      encontrados.push({
        nombre: entrada.name,
        rutaAbsoluta,
        tamanoBytes: stats.size,
        tamanoMB: `${(stats.size / (1024 * 1024)).toFixed(1)} MB`
      });
    }
  }

  return encontrados;
};

const esNombreDeJuego = (nombre = '') => {
  return /(juego|game|play|arcade|runner|quest|unity|godot|nutri.?play|nutri.?game|mini)/i.test(
    nombre
  );
};

const obtenerCatalogo = () => {
  const apks = listarArchivosPorExtension('.apk');
  const exes = listarArchivosPorExtension('.exe');

  let apkJuego = apks.find((a) => esNombreDeJuego(a.nombre)) || null;
  let apkApp =
    apks.find((a) => a !== apkJuego && /(nourish|app|mobile|movil|pwa)/i.test(a.nombre)) || null;

  if (!apkApp) {
    apkApp = apks.find((a) => a !== apkJuego) || null;
  }
  if (!apkJuego && apks.length > 1) {
    apkJuego = apks.find((a) => a !== apkApp) || null;
  }

  const exeJuego = exes.find((e) => esNombreDeJuego(e.nombre)) || exes[0] || null;

  return {
    apkApp,
    apkJuego,
    exeJuego,
    todos: [apkApp, apkJuego, exeJuego].filter(Boolean)
  };
};

const obtenerBaseUrl = (req) => {
  const proto = req.headers['x-forwarded-proto'] || 'https';
  const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
  return `${proto}://${host}`;
};

const serializar = (archivo, baseUrl) => {
  if (!archivo) return null;
  return {
    nombre: archivo.nombre,
    url: `${baseUrl}/descargas/${encodeURIComponent(archivo.nombre)}`,
    tamanoBytes: archivo.tamanoBytes,
    tamanoMB: archivo.tamanoMB
  };
};

const enviarArchivo = (req, res, archivo) => {
  if (!archivo || !fs.existsSync(archivo.rutaAbsoluta)) {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Archivo no encontrado' }));
    return;
  }

  const esApk = archivo.nombre.toLowerCase().endsWith('.apk');
  const contentType = esApk
    ? 'application/vnd.android.package-archive'
    : 'application/octet-stream';
  const nombreLimpio = archivo.nombre.replace(/"/g, '');
  const total = archivo.tamanoBytes;
  const range = req.headers.range;

  const cabecerasBase = {
    'Content-Type': contentType,
    'Content-Disposition': `attachment; filename="${nombreLimpio}"`,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=300'
  };

  if (req.method === 'HEAD') {
    res.writeHead(200, { ...cabecerasBase, 'Content-Length': String(total) });
    res.end();
    return;
  }

  if (range) {
    const partes = range.replace(/bytes=/, '').split('-');
    const inicio = parseInt(partes[0], 10);
    const fin = partes[1] ? parseInt(partes[1], 10) : total - 1;
    if (Number.isNaN(inicio) || inicio < 0 || inicio >= total || fin >= total) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }
    const tamanoChunk = fin - inicio + 1;
    res.writeHead(206, {
      ...cabecerasBase,
      'Content-Range': `bytes ${inicio}-${fin}/${total}`,
      'Content-Length': String(tamanoChunk)
    });
    fs.createReadStream(archivo.rutaAbsoluta, { start: inicio, end: fin }).pipe(res);
    return;
  }

  res.writeHead(200, { ...cabecerasBase, 'Content-Length': String(total) });
  fs.createReadStream(archivo.rutaAbsoluta).pipe(res);
};

const servidor = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Método no permitido' }));
    return;
  }

  const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const ruta = urlObj.pathname;
  const catalogo = obtenerCatalogo();
  const baseUrl = obtenerBaseUrl(req);

  if (ruta === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(
      JSON.stringify({
        status: 'ok',
        totalArchivos: catalogo.todos.length
      })
    );
    return;
  }

  if (ruta === '/api/descargas') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(
      JSON.stringify({
        apkApp: serializar(catalogo.apkApp, baseUrl),
        apkJuego: serializar(catalogo.apkJuego, baseUrl),
        exeJuego: serializar(catalogo.exeJuego, baseUrl)
      })
    );
    return;
  }

  if (ruta === '/descargar/app') {
    enviarArchivo(req, res, catalogo.apkApp);
    return;
  }

  if (ruta === '/descargar/juego-android') {
    enviarArchivo(req, res, catalogo.apkJuego);
    return;
  }

  if (ruta === '/descargar/juego-windows') {
    enviarArchivo(req, res, catalogo.exeJuego);
    return;
  }

  if (ruta.startsWith('/descargas/')) {
    const nombreSolicitado = decodeURIComponent(ruta.slice('/descargas/'.length));
    const archivo = catalogo.todos.find((item) => item.nombre === nombreSolicitado);
    enviarArchivo(req, res, archivo);
    return;
  }

  if (ruta === '/' || ruta === '/index.html') {
    const datos = {
      apkApp: serializar(catalogo.apkApp, baseUrl),
      apkJuego: serializar(catalogo.apkJuego, baseUrl),
      exeJuego: serializar(catalogo.exeJuego, baseUrl)
    };
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Nourish • Servidor de Descargas</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #fafafa; color: #0f172a; margin: 0; padding: 32px 16px; }
    .box { max-width: 560px; margin: 0 auto; background: #fff; border: 1px solid #e5e7eb; border-radius: 20px; padding: 28px; box-shadow: 0 8px 24px rgba(15,23,42,.06); }
    h1 { margin: 0 0 8px; font-size: 22px; }
    p { margin: 0 0 20px; color: #64748b; font-size: 14px; }
    a.btn { display: flex; justify-content: space-between; align-items: center; text-decoration: none; background: #0f172a; color: #fff; padding: 13px 16px; border-radius: 12px; margin-bottom: 10px; font-weight: 700; font-size: 14px; }
    a.btn.alt { background: #f8fafc; color: #0f172a; border: 1px solid #cbd5e1; }
    .meta { font-size: 12px; opacity: .8; font-weight: 600; }
  </style>
</head>
<body>
  <div class="box">
    <h1>Nourish • Centro de Descargas</h1>
    <p>Descargas oficiales de la aplicación móvil y el juego interactivo.</p>
    ${datos.apkApp ? `<a class="btn" href="${datos.apkApp.url}"><span>Descargar App (Android APK)</span><span class="meta">${datos.apkApp.tamanoMB}</span></a>` : ''}
    ${datos.apkJuego ? `<a class="btn alt" href="${datos.apkJuego.url}"><span>Descargar Juego (Android APK)</span><span class="meta">${datos.apkJuego.tamanoMB}</span></a>` : ''}
    ${datos.exeJuego ? `<a class="btn alt" href="${datos.exeJuego.url}"><span>Descargar Juego (Windows EXE)</span><span class="meta">${datos.exeJuego.tamanoMB}</span></a>` : ''}
  </div>
</body>
</html>`);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ error: 'Ruta no encontrada' }));
});

servidor.listen(PORT, '0.0.0.0', () => {
  console.log(`Nourish Descargas escuchando en puerto ${PORT}`);
});
