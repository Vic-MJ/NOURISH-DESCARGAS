import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 8080;

const cacheSha256 = new Map();

const obtenerSha256 = (rutaAbsoluta, mtimeMs) => {
  const clave = `${rutaAbsoluta}:${mtimeMs}`;
  if (cacheSha256.has(clave)) {
    return cacheSha256.get(clave);
  }
  try {
    const hash = crypto.createHash('sha256');
    const datos = fs.readFileSync(rutaAbsoluta);
    hash.update(datos);
    const hex = hash.digest('hex');
    cacheSha256.set(clave, hex);
    return hex;
  } catch {
    return null;
  }
};

const formatearFecha = (fecha) => {
  try {
    return new Intl.DateTimeFormat('es-MX', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    }).format(fecha);
  } catch {
    return '';
  }
};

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
        tamanoMB: `${(stats.size / (1024 * 1024)).toFixed(1)} MB`,
        actualizado: formatearFecha(stats.mtime),
        sha256: obtenerSha256(rutaAbsoluta, stats.mtimeMs)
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
    tamanoMB: archivo.tamanoMB,
    actualizado: archivo.actualizado,
    sha256: archivo.sha256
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
  const linkDirectoApp = `${baseUrl}/descargar/app`;
  const linkDirectoJuegoAndroid = `${baseUrl}/descargar/juego-android`;
  const linkDirectoJuegoWin = `${baseUrl}/descargar/juego-windows`;

  const bloqueSha = (sha) => {
    if (!sha) return '';
    const corto = `${sha.slice(0, 12)}...${sha.slice(-8)}`;
    return `<button type="button" class="sha-pill" data-sha="${escaparHtml(sha)}" onclick="copiarSha(this)" title="Clic para copiar huella SHA-256 completa">
      <span class="sha-label">SHA-256</span>
      <code>${escaparHtml(corto)}</code>
      <span class="sha-copy">Copiar</span>
    </button>`;
  };

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Nourish • Portal Oficial de Descargas</title>
  <meta name="description" content="Descarga oficial de Nourish para Android y el Juego Interactivo Nourish para Android y Windows." />
  <link rel="icon" type="image/png" href="https://nourishapp.com.mx/favicon.png" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
  <style>
    :root {
      --bg: #fafafa;
      --surface: #ffffff;
      --surface-soft: #f8fafc;
      --ink: #0f172a;
      --muted: #64748b;
      --border: #e5e7eb;
      --teal: #0d9488;
      --teal-soft: #f0fdfa;
      --teal-border: #ccfbf1;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Plus Jakarta Sans', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      background-color: var(--bg);
      color: var(--ink);
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      -webkit-font-smoothing: antialiased;
    }
    .topbar {
      position: sticky;
      top: 0;
      z-index: 30;
      background: rgba(255, 255, 255, 0.94);
      backdrop-filter: blur(12px);
      border-bottom: 1px solid var(--border);
    }
    .topbar-inner {
      max-width: 1020px;
      margin: 0 auto;
      padding: 14px 20px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 11px;
      text-decoration: none;
      color: var(--ink);
    }
    .brand-logo {
      width: 40px;
      height: 40px;
      border-radius: 999px;
      border: 1px solid var(--border);
      background: #fff;
      object-fit: cover;
      padding: 2px;
      box-shadow: 0 2px 6px rgba(15, 23, 42, 0.06);
    }
    .brand-name {
      font-size: 18px;
      font-weight: 800;
      letter-spacing: 0.5px;
      line-height: 1.1;
    }
    .brand-sub {
      font-size: 11px;
      color: var(--muted);
      font-weight: 600;
    }
    .topbar-actions {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .verified-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-weight: 700;
      color: #0f766e;
      background: var(--teal-soft);
      border: 1px solid var(--teal-border);
      padding: 6px 12px;
      border-radius: 999px;
    }
    .btn-web {
      text-decoration: none;
      font-size: 13px;
      font-weight: 700;
      color: var(--ink);
      background: #fff;
      border: 1px solid #cbd5e1;
      padding: 8px 14px;
      border-radius: 12px;
      transition: all 0.18s ease;
    }
    .btn-web:hover {
      background: #f1f5f9;
      border-color: var(--ink);
    }
    main {
      max-width: 1020px;
      width: 100%;
      margin: 0 auto;
      padding: 36px 20px 56px;
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 34px;
    }
    .hero {
      text-align: center;
      max-width: 720px;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 12px;
    }
    .hero-eyebrow {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 11.5px;
      font-weight: 800;
      letter-spacing: 0.7px;
      text-transform: uppercase;
      color: var(--teal);
      background: var(--teal-soft);
      border: 1px solid var(--teal-border);
      padding: 5px 12px;
      border-radius: 999px;
    }
    .hero h1 {
      font-size: clamp(26px, 4vw, 36px);
      font-weight: 800;
      letter-spacing: -0.6px;
      line-height: 1.15;
    }
    .hero p {
      font-size: 15px;
      color: var(--muted);
      line-height: 1.6;
    }
    .trust-row {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 10px;
      margin-top: 6px;
    }
    .trust-chip {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      font-size: 12px;
      font-weight: 700;
      color: #334155;
      background: #fff;
      border: 1px solid var(--border);
      padding: 7px 13px;
      border-radius: 999px;
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
    }
    .section-head {
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      margin-bottom: 14px;
    }
    .eyebrow {
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.8px;
      text-transform: uppercase;
      color: var(--teal);
      margin-bottom: 4px;
    }
    .eyebrow.slate { color: var(--muted); }
    .section-head h2 {
      font-size: 22px;
      font-weight: 800;
      letter-spacing: -0.35px;
    }
    .section-head p {
      font-size: 13.5px;
      color: var(--muted);
      margin-top: 3px;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 24px;
      padding: 28px;
      box-shadow: 0 8px 24px -8px rgba(15, 23, 42, 0.06);
      position: relative;
      overflow: hidden;
    }
    .top-bar {
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      height: 3px;
      background: linear-gradient(90deg, #0d9488 0%, #10b981 100%);
    }
    .top-bar.dark {
      background: linear-gradient(90deg, #0f172a 0%, #475569 100%);
    }
    .app-grid {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 24px;
      align-items: center;
    }
    @media (min-width: 820px) {
      .app-grid {
        grid-template-columns: minmax(0, 1.25fr) minmax(0, 0.95fr) 172px;
      }
    }
    .app-header {
      display: flex;
      align-items: center;
      gap: 14px;
    }
    .icon-box {
      width: 54px;
      height: 54px;
      border-radius: 16px;
      background: var(--teal-soft);
      border: 1px solid var(--teal-border);
      color: var(--teal);
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .icon-box.dark {
      background: #f1f5f9;
      border-color: #e2e8f0;
      color: var(--ink);
    }
    .app-title {
      font-size: 19px;
      font-weight: 800;
      line-height: 1.2;
    }
    .app-desc {
      font-size: 13px;
      color: var(--muted);
      margin-top: 3px;
      line-height: 1.45;
    }
    .checks {
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: 8px;
      margin-top: 16px;
    }
    .checks li {
      display: flex;
      align-items: center;
      gap: 9px;
      font-size: 13px;
      font-weight: 600;
      color: #334155;
    }
    .check-dot {
      width: 20px;
      height: 20px;
      border-radius: 999px;
      background: var(--teal-soft);
      color: var(--teal);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      font-size: 12px;
      font-weight: 800;
    }
    .action-box {
      background: var(--surface-soft);
      border: 1px solid var(--border);
      border-radius: 18px;
      padding: 18px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .file-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding-bottom: 10px;
      border-bottom: 1px solid var(--border);
    }
    .file-name {
      font-size: 13px;
      font-weight: 800;
      color: var(--ink);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .file-size {
      font-size: 12px;
      font-weight: 700;
      color: #334155;
      background: #fff;
      border: 1px solid #e2e8f0;
      padding: 3px 9px;
      border-radius: 999px;
      flex-shrink: 0;
    }
    .btn-primary {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      width: 100%;
      padding: 13px 16px;
      border-radius: 13px;
      background: var(--ink);
      color: #fff;
      text-decoration: none;
      font-size: 13.5px;
      font-weight: 800;
      border: none;
      cursor: pointer;
      box-shadow: 0 6px 16px rgba(15, 23, 42, 0.14);
      transition: all 0.18s ease;
    }
    .btn-primary:hover {
      background: #1e293b;
      transform: translateY(-1px);
    }
    .btn-secondary {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      width: 100%;
      padding: 13px 16px;
      border-radius: 13px;
      background: #fff;
      color: var(--ink);
      text-decoration: none;
      font-size: 13.5px;
      font-weight: 800;
      border: 1px solid #cbd5e1;
      cursor: pointer;
      transition: all 0.18s ease;
    }
    .btn-secondary:hover {
      background: #f1f5f9;
      border-color: var(--ink);
      transform: translateY(-1px);
    }
    .sha-pill {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      width: 100%;
      background: #fff;
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 6px 10px;
      font-family: inherit;
      cursor: pointer;
      font-size: 11px;
      color: var(--muted);
      transition: border-color 0.15s ease;
    }
    .sha-pill:hover { border-color: #94a3b8; }
    .sha-label { font-weight: 800; color: #334155; }
    .sha-pill code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #475569; font-size: 10.5px; }
    .sha-copy { font-weight: 800; color: var(--teal); }
    .qr-box {
      background: #fff;
      border: 1px solid var(--border);
      border-radius: 18px;
      padding: 14px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 8px;
      text-align: center;
    }
    .qr-box img {
      width: 132px;
      height: 132px;
      border-radius: 10px;
      display: block;
    }
    .qr-caption {
      font-size: 11px;
      font-weight: 700;
      color: var(--muted);
      line-height: 1.3;
    }
    .products-grid {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 16px;
      margin-top: 20px;
    }
    @media (min-width: 720px) {
      .products-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }
    .platform-tile {
      background: var(--surface-soft);
      border: 1px solid var(--border);
      border-radius: 18px;
      padding: 20px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      gap: 14px;
    }
    .platform-top {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
    }
    .mini-qr {
      width: 68px;
      height: 68px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: #fff;
      padding: 4px;
      flex-shrink: 0;
    }
    .guide-grid {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 14px;
    }
    @media (min-width: 720px) {
      .guide-grid {
        grid-template-columns: repeat(3, minmax(0, 1fr));
      }
    }
    .guide-step {
      background: #fff;
      border: 1px solid var(--border);
      border-radius: 18px;
      padding: 18px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .step-num {
      width: 28px;
      height: 28px;
      border-radius: 999px;
      background: var(--ink);
      color: #fff;
      font-size: 13px;
      font-weight: 800;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .guide-step h3 { font-size: 14.5px; font-weight: 800; }
    .guide-step p { font-size: 12.5px; color: var(--muted); line-height: 1.5; }
    footer {
      border-top: 1px solid var(--border);
      background: #fff;
      padding: 22px 20px;
      text-align: center;
      font-size: 12.5px;
      color: var(--muted);
    }
    footer a { color: var(--ink); font-weight: 700; text-decoration: none; }
    footer a:hover { text-decoration: underline; }
    .meta-date { font-size: 11px; color: var(--muted); font-weight: 600; text-align: center; }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <a class="brand" href="https://nourishapp.com.mx">
        <img class="brand-logo" src="https://nourishapp.com.mx/imagenes/logo_nourish.png" alt="Logo Nourish" onerror="this.style.display='none'" />
        <div>
          <div class="brand-name">NOURISH</div>
          <div class="brand-sub">Portal Oficial de Descargas</div>
        </div>
      </a>
      <div class="topbar-actions">
        <span class="verified-pill">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>
          Sitio Oficial Verificado
        </span>
        <a class="btn-web" href="https://nourishapp.com.mx">Abrir App Web →</a>
      </div>
    </div>
  </header>

  <main>
    <section class="hero">
      <span class="hero-eyebrow">descargas.nourishapp.com.mx</span>
      <h1>Descarga Nourish de forma segura</h1>
      <p>
        Instaladores oficiales publicados directamente por el equipo de Nourish, sin intermediarios ni publicidad, con verificación de integridad SHA-256.
      </p>
      <div class="trust-row">
        <span class="trust-chip">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#0d9488" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
          Conexión HTTPS cifrada
        </span>
        <span class="trust-chip">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#0d9488" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>
          Integridad SHA-256 real
        </span>
        <span class="trust-chip">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#0f172a" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
          Descarga directa y gratuita
        </span>
      </div>
    </section>

    <section>
      <div class="section-head">
        <div>
          <div class="eyebrow">Aplicación Oficial</div>
          <h2>Obtener App</h2>
          <p>Lleva tu diario nutricional, seguimiento biométrico y chat clínico en tu teléfono Android.</p>
        </div>
      </div>

      <div class="card">
        <div class="top-bar"></div>
        <div class="app-grid">
          <div>
            <div class="app-header">
              <div class="icon-box">
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="20" x="5" y="2" rx="2"/><path d="M12 18h.01"/></svg>
              </div>
              <div>
                <div class="app-title">Nourish para Android</div>
                <div class="app-desc">Aplicación móvil nativa sincronizada con tu cuenta en nourishapp.com.mx</div>
              </div>
            </div>
            <ul class="checks">
              <li><span class="check-dot">✓</span><span>Diario de comidas, calorías e hidratación diaria</span></li>
              <li><span class="check-dot">✓</span><span>Peso, estatura, IMC y medidas sincronizados en la nube</span></li>
              <li><span class="check-dot">✓</span><span>Asesoría y mensajes directos con tu nutriólogo</span></li>
            </ul>
          </div>

          <div class="action-box">
            <div class="file-row">
              <span class="file-name">${datos.apkApp ? escaparHtml(datos.apkApp.nombre) : 'Nourish-App.apk'}</span>
              <span class="file-size">${datos.apkApp ? escaparHtml(datos.apkApp.tamanoMB) : 'APK'}</span>
            </div>
            ${datos.apkApp ? `<a class="btn-primary" href="${datos.apkApp.url}" download="${escaparHtml(datos.apkApp.nombre)}">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>
              Descargar App Android (.apk)
            </a>` : `<button class="btn-primary" disabled style="opacity:.55">APK no disponible</button>`}
            ${datos.apkApp ? bloqueSha(datos.apkApp.sha256) : ''}
            ${datos.apkApp?.actualizado ? `<div class="meta-date">Actualizado: ${escaparHtml(datos.apkApp.actualizado)} • Android 8.0+</div>` : ''}
          </div>

          <div class="qr-box">
            <img src="${urlQr(linkDirectoApp)}" alt="Código QR descarga directa Nourish App" loading="lazy" onerror="this.parentElement.style.display='none'" />
            <div class="qr-caption">Escanea con tu celular para descargar el APK</div>
          </div>
        </div>
      </div>
    </section>

    <section>
      <div class="section-head">
        <div>
          <div class="eyebrow slate">Ecosistema Nourish</div>
          <h2>Descubre más productos</h2>
          <p>Aprende sobre alimentación equilibrada y hábitos saludables con nuestro juego interactivo.</p>
        </div>
      </div>

      <div class="card">
        <div class="top-bar dark"></div>
        <div class="app-header">
          <div class="icon-box dark">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><line x1="6" x2="10" y1="12" y2="12"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="15" x2="15.01" y1="13" y2="13"/><line x1="18" x2="18.01" y1="11" y2="11"/><rect width="20" height="12" x="2" y="6" rx="2"/></svg>
          </div>
          <div>
            <div class="app-title">Juego Interactivo Nourish</div>
            <div class="app-desc">Disponible gratis para dispositivos móviles Android y computadoras Windows.</div>
          </div>
        </div>

        <div class="products-grid">
          <div class="platform-tile">
            <div class="platform-top">
              <div style="min-width:0;flex:1;">
                <div style="font-size:15px;font-weight:800;">Versión Móvil • Android</div>
                <div style="font-size:12px;color:#64748b;font-weight:600;margin-top:3px;word-break:break-word;">
                  ${datos.apkJuego ? `${escaparHtml(datos.apkJuego.nombre)} • ${escaparHtml(datos.apkJuego.tamanoMB)}` : 'Archivo .apk pendiente'}
                </div>
                ${datos.apkJuego?.actualizado ? `<div style="font-size:11px;color:#94a3b8;margin-top:4px;">Actualizado: ${escaparHtml(datos.apkJuego.actualizado)}</div>` : ''}
              </div>
              <img class="mini-qr" src="${urlQr(linkDirectoJuegoAndroid)}" alt="QR Juego Android" title="Escanea para descargar en Android" loading="lazy" onerror="this.style.display='none'" />
            </div>
            <div style="display:flex;flex-direction:column;gap:10px;">
              ${datos.apkJuego ? `<a class="btn-primary" href="${datos.apkJuego.url}" download="${escaparHtml(datos.apkJuego.nombre)}">Descargar Juego Android (.apk)</a>` : `<button class="btn-primary" disabled style="opacity:.55">APK no disponible</button>`}
              ${datos.apkJuego ? bloqueSha(datos.apkJuego.sha256) : ''}
            </div>
          </div>

          <div class="platform-tile">
            <div class="platform-top">
              <div style="min-width:0;flex:1;">
                <div style="font-size:15px;font-weight:800;">Versión Escritorio • Windows</div>
                <div style="font-size:12px;color:#64748b;font-weight:600;margin-top:3px;word-break:break-word;">
                  ${datos.exeJuego ? `${escaparHtml(datos.exeJuego.nombre)} • ${escaparHtml(datos.exeJuego.tamanoMB)}` : 'Archivo .exe pendiente'}
                </div>
                ${datos.exeJuego?.actualizado ? `<div style="font-size:11px;color:#94a3b8;margin-top:4px;">Windows 10 / 11 • ${escaparHtml(datos.exeJuego.actualizado)}</div>` : ''}
              </div>
              <div class="icon-box dark" style="width:44px;height:44px;border-radius:12px;">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/></svg>
              </div>
            </div>
            <div style="display:flex;flex-direction:column;gap:10px;">
              ${datos.exeJuego ? `<a class="btn-secondary" href="${linkDirectoJuegoWin}" download="${escaparHtml(datos.exeJuego.nombre)}">Descargar Juego Windows (.exe)</a>` : `<button class="btn-secondary" disabled style="opacity:.55">EXE no disponible</button>`}
              ${datos.exeJuego ? bloqueSha(datos.exeJuego.sha256) : ''}
            </div>
          </div>
        </div>
      </div>
    </section>

    <section>
      <div class="section-head">
        <div>
          <div class="eyebrow slate">Instalación segura</div>
          <h2>¿Cómo instalar en tu dispositivo?</h2>
        </div>
      </div>
      <div class="guide-grid">
        <div class="guide-step">
          <span class="step-num">1</span>
          <h3>Descarga el instalador</h3>
          <p>Pulsa el botón correspondiente o escanea el código QR desde tu celular Android para iniciar la descarga oficial.</p>
        </div>
        <div class="guide-step">
          <span class="step-num">2</span>
          <h3>Confirma la instalación</h3>
          <p>En Android, al ser descarga directa fuera de Play Store, activa <strong>Permitir de esta fuente</strong>. En Windows, si aparece SmartScreen, elige <strong>Más información → Ejecutar</strong>.</p>
        </div>
        <div class="guide-step">
          <span class="step-num">3</span>
          <h3>Inicia sesión con tu cuenta</h3>
          <p>Usa el mismo correo y contraseña de <strong>nourishapp.com.mx</strong>; tus datos y progreso se sincronizan automáticamente.</p>
        </div>
      </div>
    </section>
  </main>

  <footer>
    <div><strong>Nourish — Nutrición y Salud</strong> • Portal Oficial de Descargas</div>
    <div style="margin-top:6px;">
      ¿Necesitas ayuda? Escríbenos a <a href="mailto:soporte@nourishapp.com.mx">soporte@nourishapp.com.mx</a> • <a href="https://nourishapp.com.mx">nourishapp.com.mx</a>
    </div>
  </footer>

  <script>
    function copiarSha(btn) {
      var sha = btn.getAttribute('data-sha');
      if (!sha) return;
      var etiqueta = btn.querySelector('.sha-copy');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(sha).then(function() {
          if (etiqueta) {
            etiqueta.textContent = '¡Copiado!';
            setTimeout(function() { etiqueta.textContent = 'Copiar'; }, 1800);
          }
        });
      }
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
