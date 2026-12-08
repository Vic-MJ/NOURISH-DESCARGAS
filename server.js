import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 8080;

const escaparHtml = (texto = '') => {
  return String(texto)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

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

const urlQr = (destino) => {
  return `https://api.qrserver.com/v1/create-qr-code/?size=180x180&margin=6&color=0f172a&bgcolor=ffffff&data=${encodeURIComponent(destino)}`;
};

const renderHtmlPortal = (datos, baseUrl) => {
  const linkApp = `${baseUrl}/descargar/app`;
  const linkJuegoAndroid = `${baseUrl}/descargar/juego-android`;
  const linkJuegoWin = `${baseUrl}/descargar/juego-windows`;

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Nourish • Descargas Oficiales</title>
  <link rel="icon" type="image/png" href="https://nourishapp.com.mx/favicon.png" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
      background: #f8fafc;
      color: #0f172a;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 28px 16px;
    }
    .panel {
      width: 100%;
      max-width: 500px;
      background: #ffffff;
      border: 1px solid #e5e7eb;
      border-radius: 24px;
      padding: 30px 26px;
      box-shadow: 0 14px 36px -12px rgba(15, 23, 42, 0.08);
      display: flex;
      flex-direction: column;
      gap: 22px;
    }
    .cabecera {
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      gap: 8px;
    }
    .logo {
      width: 60px;
      height: 60px;
      border-radius: 999px;
      border: 1px solid #e5e7eb;
      background: #fff;
      padding: 3px;
      object-fit: cover;
      box-shadow: 0 4px 12px rgba(15, 23, 42, 0.06);
    }
    .sello {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-size: 11px;
      font-weight: 700;
      color: #0f766e;
      background: #f0fdfa;
      border: 1px solid #ccfbf1;
      padding: 4px 10px;
      border-radius: 999px;
    }
    h1 {
      font-size: 21px;
      font-weight: 800;
      letter-spacing: -0.3px;
    }
    .subtitulo {
      font-size: 13px;
      color: #64748b;
      line-height: 1.45;
    }
    .seccion {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .titulo-seccion {
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.7px;
      text-transform: uppercase;
      color: #64748b;
    }
    .fila-descarga {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      background: #f8fafc;
      border: 1px solid #e5e7eb;
      border-radius: 16px;
      padding: 13px 14px;
    }
    .fila-descarga.principal {
      background: #ffffff;
      border-color: #cbd5e1;
    }
    .info {
      display: flex;
      align-items: center;
      gap: 11px;
      min-width: 0;
      flex: 1;
    }
    .icono {
      width: 38px;
      height: 38px;
      border-radius: 11px;
      background: #f0fdfa;
      color: #0d9488;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .icono.oscuro {
      background: #f1f5f9;
      color: #0f172a;
    }
    .nombre {
      font-size: 14px;
      font-weight: 800;
      color: #0f172a;
      line-height: 1.25;
    }
    .meta {
      font-size: 12px;
      color: #64748b;
      font-weight: 600;
      margin-top: 2px;
    }
    .acciones {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }
    .btn {
      text-decoration: none;
      background: #0f172a;
      color: #ffffff;
      font-size: 12.5px;
      font-weight: 700;
      padding: 9px 14px;
      border-radius: 11px;
      border: none;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: background 0.15s ease;
    }
    .btn:hover { background: #1e293b; }
    .btn-qr {
      background: #ffffff;
      color: #334155;
      border: 1px solid #cbd5e1;
      width: 36px;
      height: 36px;
      border-radius: 11px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .btn-qr:hover {
      border-color: #0f172a;
      color: #0f172a;
      background: #f1f5f9;
    }
    .qr-panel {
      display: none;
      flex-direction: column;
      align-items: center;
      gap: 8px;
      background: #f8fafc;
      border: 1px solid #e5e7eb;
      border-radius: 16px;
      padding: 16px;
      text-align: center;
    }
    .qr-panel.activo { display: flex; }
    .qr-panel img {
      width: 160px;
      height: 160px;
      border-radius: 10px;
      background: #fff;
      padding: 6px;
      border: 1px solid #e5e7eb;
    }
    .qr-panel span {
      font-size: 12px;
      color: #475569;
      font-weight: 600;
    }
    .pie {
      border-top: 1px solid #f1f5f9;
      padding-top: 16px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 6px;
      text-align: center;
      font-size: 12px;
      color: #64748b;
    }
    .pie-seguro {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: #334155;
      font-weight: 600;
    }
    .pie a {
      color: #0f172a;
      font-weight: 700;
      text-decoration: none;
    }
    .pie a:hover { text-decoration: underline; }
  </style>
</head>
<body>
  <main class="panel">
    <header class="cabecera">
      <img class="logo" src="https://nourishapp.com.mx/imagenes/logo_nourish.png" alt="Nourish" onerror="this.style.display='none'" />
      <span class="sello">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>
        Sitio Oficial • HTTPS
      </span>
      <h1>Descargas Oficiales de Nourish</h1>
      <p class="subtitulo">Descarga directa desde nuestro servidor oficial, sin anuncios ni intermediarios.</p>
    </header>

    <section class="seccion">
      <div class="titulo-seccion">Obtener App</div>
      <div class="fila-descarga principal">
        <div class="info">
          <div class="icono">
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="20" x="5" y="2" rx="2"/><path d="M12 18h.01"/></svg>
          </div>
          <div>
            <div class="nombre">Nourish App (Android)</div>
            <div class="meta">${datos.apkApp ? `APK • ${escaparHtml(datos.apkApp.tamanoMB)}` : 'APK no disponible'}</div>
          </div>
        </div>
        <div class="acciones">
          ${datos.apkApp ? `<button type="button" class="btn-qr" title="Mostrar código QR" onclick="mostrarQr('Nourish App (Android)', '${urlQr(linkApp)}')"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect width="5" height="5" x="3" y="3" rx="1"/><rect width="5" height="5" x="16" y="3" rx="1"/><rect width="5" height="5" x="3" y="16" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3"/><path d="M21 21v.01"/><path d="M12 7v3a2 2 0 0 1-2 2H7"/><path d="M3 12h.01"/><path d="M12 3h.01"/><path d="M12 16v.01"/><path d="M16 12h1"/><path d="M21 12v.01"/><path d="M12 21v-1"/></svg></button>
          <a class="btn" href="${linkApp}" download="${escaparHtml(datos.apkApp.nombre)}">Descargar</a>` : ''}
        </div>
      </div>
    </section>

    <section class="seccion">
      <div class="titulo-seccion">Descubre más productos</div>

      <div class="fila-descarga">
        <div class="info">
          <div class="icono oscuro">
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="6" x2="10" y1="12" y2="12"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="15" x2="15.01" y1="13" y2="13"/><line x1="18" x2="18.01" y1="11" y2="11"/><rect width="20" height="12" x="2" y="6" rx="2"/></svg>
          </div>
          <div>
            <div class="nombre">Juego Nourish (Android)</div>
            <div class="meta">${datos.apkJuego ? `APK • ${escaparHtml(datos.apkJuego.tamanoMB)}` : 'APK no disponible'}</div>
          </div>
        </div>
        <div class="acciones">
          ${datos.apkJuego ? `<button type="button" class="btn-qr" title="Mostrar código QR" onclick="mostrarQr('Juego Nourish (Android)', '${urlQr(linkJuegoAndroid)}')"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect width="5" height="5" x="3" y="3" rx="1"/><rect width="5" height="5" x="16" y="3" rx="1"/><rect width="5" height="5" x="3" y="16" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3"/><path d="M21 21v.01"/><path d="M12 7v3a2 2 0 0 1-2 2H7"/><path d="M3 12h.01"/><path d="M12 3h.01"/><path d="M12 16v.01"/><path d="M16 12h1"/><path d="M21 12v.01"/><path d="M12 21v-1"/></svg></button>
          <a class="btn" href="${linkJuegoAndroid}" download="${escaparHtml(datos.apkJuego.nombre)}">Descargar</a>` : ''}
        </div>
      </div>

      <div class="fila-descarga">
        <div class="info">
          <div class="icono oscuro">
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/></svg>
          </div>
          <div>
            <div class="nombre">Juego Nourish (Windows)</div>
            <div class="meta">${datos.exeJuego ? `EXE • ${escaparHtml(datos.exeJuego.tamanoMB)}` : 'EXE no disponible'}</div>
          </div>
        </div>
        <div class="acciones">
          ${datos.exeJuego ? `<a class="btn" href="${linkJuegoWin}" download="${escaparHtml(datos.exeJuego.nombre)}">Descargar</a>` : ''}
        </div>
      </div>
    </section>

    <div id="qrPanel" class="qr-panel">
      <img id="qrImg" src="" alt="Código QR de descarga" />
      <span id="qrTexto">Escanea con tu celular para descargar</span>
    </div>

    <footer class="pie">
      <div class="pie-seguro">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#0d9488" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
        <span>Archivos oficiales de Nourish • Nutrición y Salud</span>
      </div>
      <div>
        <a href="https://nourishapp.com.mx">Ir a nourishapp.com.mx</a> • <a href="mailto:soporte@nourishapp.com.mx">soporte@nourishapp.com.mx</a>
      </div>
    </footer>
  </main>

  <script>
    var ultimoQr = '';
    function mostrarQr(titulo, src) {
      var panel = document.getElementById('qrPanel');
      var img = document.getElementById('qrImg');
      var texto = document.getElementById('qrTexto');
      if (panel.classList.contains('activo') && ultimoQr === src) {
        panel.classList.remove('activo');
        ultimoQr = '';
        return;
      }
      ultimoQr = src;
      img.src = src;
      texto.textContent = 'Escanea con tu celular: ' + titulo;
      panel.classList.add('activo');
    }
  </script>
</body>
</html>`;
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
    res.end(renderHtmlPortal(datos, baseUrl));
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ error: 'Ruta no encontrada' }));
});

servidor.listen(PORT, '0.0.0.0', () => {
  console.log(`Nourish Descargas escuchando en puerto ${PORT}`);
});
