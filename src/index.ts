import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import express from 'express';
import prisma from './lib/prisma.js';
import { ingestPdfBuffer } from './lib/ingest-pdf.js';
import { createRestRouter } from './rest/router.js';
import { registerTechnicalDocTools } from './tools/technical-docs.js';
import { registerRepairHistoryTools } from './tools/repair-history.js';
import { registerPartsTools } from './tools/parts.js';
import { registerEquipmentTools } from './tools/equipment.js';
import { registerDiagnosticTools } from './tools/diagnostics.js';
import { registerSpecTools } from './tools/specs.js';
import { registerStatsTools } from './tools/stats.js';

const PORT = process.env.PORT || 3000;

function createMcpServer() {
  const server = new McpServer({
    name: 'ironcopilot',
    version: '1.4.1',
  });

  // Register all 18 tools across 7 categories
  registerTechnicalDocTools(server);   // search_technical_docs, get_document
  registerRepairHistoryTools(server);  // search_repair_history, log_repair, get_repair_record
  registerPartsTools(server);          // search_parts, add_part, add_cross_reference
  registerEquipmentTools(server);      // search_equipment, register_equipment, update_equipment
  registerDiagnosticTools(server);     // search_diagnostics, create_diagnostic
  registerSpecTools(server);           // lookup_refrigerant, lookup_equipment_specs, add_equipment_spec
  registerStatsTools(server);          // get_stats

  return server;
}

const app = express();
app.use(express.json());

// ── Service worker (required for PWA install prompt on Android) ──

app.get('/sw.js', (_req, res) => {
  res.type('application/javascript').send(`
self.addEventListener('install', e => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {});
`);
});

// ── PWA manifest & icons ─────────────────────────────────────

app.get('/manifest.json', (_req, res) => {
  res.json({
    name: 'IronCopilot',
    short_name: 'IronCopilot',
    description: 'Field service knowledge base — upload manuals, search specs',
    start_url: '/',
    display: 'standalone',
    background_color: '#0f172a',
    theme_color: '#0f172a',
    icons: [
      { src: '/icon-192.svg', sizes: '192x192', type: 'image/svg+xml' },
      { src: '/icon-512.svg', sizes: '512x512', type: 'image/svg+xml' },
    ],
  });
});

// Inline SVG icon — wrench/gear for field service
const APP_ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<rect width="512" height="512" rx="96" fill="#0f172a"/>
<g transform="translate(256,256)">
<path d="M-60,-120 L60,-120 L80,-60 L80,120 L-80,120 L-80,-60 Z" fill="#2563eb" stroke="#3b82f6" stroke-width="8"/>
<rect x="-50" y="-90" width="100" height="30" rx="6" fill="#1e293b"/>
<rect x="-50" y="-45" width="100" height="30" rx="6" fill="#1e293b"/>
<rect x="-50" y="0" width="100" height="30" rx="6" fill="#1e293b"/>
<rect x="-50" y="50" width="100" height="50" rx="6" fill="#1e3a5a"/>
<path d="M-20,65 L0,85 L20,65" fill="none" stroke="#60a5fa" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
</g>
</svg>`;

app.get('/icon-192.svg', (_req, res) => { res.type('image/svg+xml').send(APP_ICON); });
app.get('/icon-512.svg', (_req, res) => { res.type('image/svg+xml').send(APP_ICON); });

// ── Landing page ─────────────────────────────────────────────

app.get('/', async (_req, res) => {
  // Quick stats for the landing page
  let stats = { docs: 0, chunks: 0, repairs: 0, parts: 0, equipment: 0, refrigerants: 0, specs: 0, diagnostics: 0 };
  try {
    const [docs, chunks, repairs, parts, equipment, refrigerants, specs, diagnostics] = await Promise.all([
      prisma.document.count(),
      prisma.documentChunk.count(),
      prisma.repairRecord.count(),
      prisma.part.count(),
      prisma.equipment.count(),
      prisma.refrigerantData.count(),
      prisma.equipmentSpec.count(),
      prisma.diagnosticProcedure.count(),
    ]);
    stats = { docs, chunks, repairs, parts, equipment, refrigerants, specs, diagnostics };
  } catch {}

  res.type('html').send(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0f172a">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<link rel="manifest" href="/manifest.json">
<link rel="icon" href="/icon-192.svg">
<link rel="apple-touch-icon" href="/icon-192.svg">
<title>IronCopilot</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:-apple-system,system-ui,sans-serif;background:#0f172a;color:#e2e8f0;min-height:100vh;min-height:100dvh;padding:1.25rem}
.wrap{max-width:480px;margin:0 auto}
h1{font-size:1.5rem;font-weight:700;color:#f8fafc;margin-bottom:.125rem}
.sub{color:#64748b;font-size:.85rem;margin-bottom:1.75rem}
.cards{display:flex;flex-direction:column;gap:.75rem;margin-bottom:1.75rem}
a.card{display:flex;align-items:center;gap:1rem;padding:1rem;border-radius:.75rem;background:#1e293b;border:1px solid #334155;text-decoration:none;color:#f1f5f9;min-height:64px;transition:border-color .15s}
a.card:active{border-color:#3b82f6;background:#1e3a5a}
.card-icon{font-size:1.5rem;width:40px;text-align:center;flex-shrink:0}
.card-label{font-size:1rem;font-weight:600}
.card-desc{font-size:.8rem;color:#94a3b8;margin-top:.125rem}
.stats{display:grid;grid-template-columns:1fr 1fr;gap:.5rem}
.stat{background:#1e293b;border-radius:.5rem;padding:.75rem;text-align:center}
.stat-val{font-size:1.25rem;font-weight:700;color:#f8fafc}
.stat-lbl{font-size:.7rem;color:#64748b;text-transform:uppercase;letter-spacing:.05em;margin-top:.125rem}
.footer{margin-top:2rem;text-align:center;font-size:.75rem;color:#475569}
</style>
</head>
<body>
<div class="wrap">
<h1>IronCopilot</h1>
<p class="sub">Field Service Knowledge Base</p>

<div class="cards">
  <a class="card" href="/upload">
    <div class="card-icon">+</div>
    <div>
      <div class="card-label">Upload Manual</div>
      <div class="card-desc">Add a PDF to the knowledge base</div>
    </div>
  </a>
  <a class="card" href="https://claude.ai" target="_blank" rel="noopener">
    <div class="card-icon">C</div>
    <div>
      <div class="card-label">Open Claude</div>
      <div class="card-desc">Chat with your knowledge base</div>
    </div>
  </a>
</div>

<div class="stats">
  <div class="stat"><div class="stat-val">${stats.docs}</div><div class="stat-lbl">Manuals</div></div>
  <div class="stat"><div class="stat-val">${stats.chunks}</div><div class="stat-lbl">Chunks</div></div>
  <div class="stat"><div class="stat-val">${stats.repairs}</div><div class="stat-lbl">Repairs</div></div>
  <div class="stat"><div class="stat-val">${stats.parts}</div><div class="stat-lbl">Parts</div></div>
  <div class="stat"><div class="stat-val">${stats.equipment}</div><div class="stat-lbl">Equipment</div></div>
  <div class="stat"><div class="stat-val">${stats.refrigerants}</div><div class="stat-lbl">Refrigerants</div></div>
  <div class="stat"><div class="stat-val">${stats.specs}</div><div class="stat-lbl">Specs</div></div>
  <div class="stat"><div class="stat-val">${stats.diagnostics}</div><div class="stat-lbl">Diagnostics</div></div>
</div>

<p class="footer">Colorado Commercial Repairs LLC</p>
</div>
<script>if('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js');</script>
</body>
</html>`);
});

// ── Health check ─────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    server: 'ironcopilot-mcp',
    version: '1.4.1',
    uptime: process.uptime(),
  });
});

// ── REST API (for programmatic clients like ServiceHub) ──────
app.use('/api/v1', express.json({ limit: '50mb' }), createRestRouter());

// ── Streamable HTTP transport (used by claude.ai) ────────────

const streamableTransports: Record<string, StreamableHTTPServerTransport> = {};

app.post('/mcp', async (req, res) => {
  const sessionId = req.headers['mcp-session-id'] as string | undefined;

  if (sessionId && streamableTransports[sessionId]) {
    await streamableTransports[sessionId].handleRequest(req, res, req.body);
    return;
  }

  const server = createMcpServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });

  transport.onclose = () => {
    if (transport.sessionId) {
      delete streamableTransports[transport.sessionId];
    }
  };

  await server.connect(transport);
  if (transport.sessionId) {
    streamableTransports[transport.sessionId] = transport;
  }
  await transport.handleRequest(req, res, req.body);
});

app.get('/mcp', async (req, res) => {
  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  if (!sessionId || !streamableTransports[sessionId]) {
    return res.status(400).json({ error: 'No active session' });
  }
  await streamableTransports[sessionId].handleRequest(req, res, req.body);
});

app.delete('/mcp', async (req, res) => {
  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  if (sessionId && streamableTransports[sessionId]) {
    await streamableTransports[sessionId].handleRequest(req, res, req.body);
    delete streamableTransports[sessionId];
  } else {
    res.status(404).json({ error: 'Session not found' });
  }
});

// ── Legacy SSE transport ─────────────────────────────────────

const sseTransports: Record<string, SSEServerTransport> = {};

app.get('/sse', async (_req, res) => {
  const server = createMcpServer();
  const transport = new SSEServerTransport('/messages', res);
  sseTransports[transport.sessionId] = transport;
  res.on('close', () => { delete sseTransports[transport.sessionId]; });
  await server.connect(transport);
});

app.post('/messages', async (req, res) => {
  const sessionId = req.query.sessionId as string;
  const transport = sseTransports[sessionId];
  if (!transport) return res.status(400).json({ error: 'No active SSE session' });
  await transport.handlePostMessage(req, res);
});

// ── PDF Upload & Ingestion ───────────────────────────────────

// Accept up to 50MB JSON payloads for the upload endpoint
app.use('/upload', express.json({ limit: '50mb' }));

app.get('/upload', (_req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.send(UPLOAD_HTML);
});

app.post('/upload', async (req, res) => {
  const { fileData, fileName, title, manufacturer, docType, modelNumbers, tags } = req.body || {};

  if (!fileData || !title) {
    return res.status(400).json({ success: false, error: 'fileData (base64 PDF) and title are required' });
  }

  try {
    const parsedModels = typeof modelNumbers === 'string'
      ? modelNumbers.split(',').map((s: string) => s.trim()).filter(Boolean)
      : (modelNumbers || []);
    const parsedTags = typeof tags === 'string'
      ? tags.split(',').map((s: string) => s.trim()).filter(Boolean)
      : (tags || []);

    const result = await ingestPdfBuffer(Buffer.from(fileData, 'base64'), {
      title,
      manufacturer: manufacturer || null,
      docType: docType || 'manual',
      modelNumbers: parsedModels,
      tags: parsedTags,
      fileName: fileName || 'upload.pdf',
    });

    res.json({
      success: true,
      title: result.title,
      pages: result.pages,
      chunks: result.chunks,
      documentId: result.documentId,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

const UPLOAD_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0f172a">
<meta name="apple-mobile-web-app-capable" content="yes">
<link rel="manifest" href="/manifest.json">
<link rel="icon" href="/icon-192.svg">
<title>IronCopilot — Upload Manual</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, system-ui, sans-serif; background: #0f172a; color: #e2e8f0; min-height: 100vh; padding: 1rem; }
  .wrap { max-width: 480px; margin: 0 auto; }
  h1 { font-size: 1.25rem; font-weight: 600; margin-bottom: .25rem; color: #f8fafc; }
  .sub { font-size: .85rem; color: #94a3b8; margin-bottom: 1.5rem; }
  form { display: flex; flex-direction: column; gap: 1rem; }
  label { font-size: .85rem; font-weight: 500; color: #cbd5e1; }
  input, select { width: 100%; padding: .75rem; border-radius: .5rem; border: 1px solid #334155; background: #1e293b; color: #f1f5f9; font-size: 1rem; }
  input:focus, select:focus { outline: none; border-color: #3b82f6; box-shadow: 0 0 0 2px rgba(59,130,246,.3); }
  input[type="file"] { padding: .5rem; }
  .row { display: flex; gap: .75rem; }
  .row > div { flex: 1; }
  .req { color: #f87171; }
  button { padding: .875rem; border: none; border-radius: .5rem; background: #2563eb; color: #fff; font-size: 1rem; font-weight: 600; cursor: pointer; min-height: 48px; }
  button:active { background: #1d4ed8; }
  button:disabled { background: #475569; cursor: wait; }
  .status { padding: 1rem; border-radius: .5rem; margin-top: 1rem; font-size: .9rem; line-height: 1.5; word-break: break-word; }
  .status.ok { background: #052e16; border: 1px solid #166534; color: #86efac; }
  .status.err { background: #450a0a; border: 1px solid #991b1b; color: #fca5a5; }
  .status.loading { background: #1e293b; border: 1px solid #334155; color: #94a3b8; }
</style>
</head>
<body>
<div class="wrap">
  <h1>IronCopilot</h1>
  <p class="sub">Upload a service manual PDF to the knowledge base</p>
  <form id="f">
    <div>
      <label>PDF File <span class="req">*</span> <span style="color:#64748b">(50MB max)</span></label>
      <input type="file" id="fileInput" accept=".pdf" required>
    </div>
    <div>
      <label>Title <span class="req">*</span></label>
      <input type="text" id="title" placeholder="Pitco SSH55 Service Manual" required>
    </div>
    <div class="row">
      <div>
        <label>Manufacturer</label>
        <input type="text" id="manufacturer" placeholder="Pitco">
      </div>
      <div>
        <label>Doc Type</label>
        <select id="docType">
          <option value="manual" selected>Manual</option>
          <option value="bulletin">Bulletin</option>
          <option value="wiring_diagram">Wiring Diagram</option>
          <option value="spec_sheet">Spec Sheet</option>
          <option value="tech_tip">Tech Tip</option>
        </select>
      </div>
    </div>
    <div>
      <label>Model Numbers <span style="color:#64748b">(comma-separated)</span></label>
      <input type="text" id="modelNumbers" placeholder="SSH55, SSH75">
    </div>
    <div>
      <label>Tags <span style="color:#64748b">(comma-separated)</span></label>
      <input type="text" id="tags" placeholder="fryer, gas, service-manual">
    </div>
    <button type="submit" id="btn">Upload & Ingest</button>
  </form>
  <div id="status" class="status loading" style="display:none"></div>
</div>
<script>
document.getElementById('f').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('btn');
  const st = document.getElementById('status');
  const fileInput = document.getElementById('fileInput');
  const file = fileInput.files[0];
  if (!file) return;
  if (file.size > 50 * 1024 * 1024) {
    st.style.display = 'block';
    st.className = 'status err';
    st.textContent = 'File exceeds 50MB limit.';
    return;
  }
  btn.disabled = true;
  btn.textContent = 'Reading file...';
  st.style.display = 'block';
  st.className = 'status loading';
  st.textContent = 'Reading PDF...';
  try {
    const buf = await file.arrayBuffer();
    const b64 = btoa(String.fromCharCode(...new Uint8Array(buf)));
    btn.textContent = 'Uploading & processing...';
    st.textContent = 'Uploading and generating embeddings... this may take a minute for large manuals.';
    const res = await fetch('/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileData: b64,
        fileName: file.name,
        title: document.getElementById('title').value,
        manufacturer: document.getElementById('manufacturer').value,
        docType: document.getElementById('docType').value,
        modelNumbers: document.getElementById('modelNumbers').value,
        tags: document.getElementById('tags').value,
      }),
    });
    const data = await res.json();
    if (data.success) {
      st.className = 'status ok';
      st.innerHTML = '<strong>Ingested successfully</strong><br>'
        + 'Title: ' + data.title + '<br>'
        + 'Pages: ' + data.pages + '<br>'
        + 'Chunks: ' + data.chunks + ' (with embeddings)<br>'
        + 'Document ID: ' + data.documentId + '<br><br>'
        + 'This manual is now searchable via search_technical_docs.';
    } else {
      st.className = 'status err';
      st.textContent = 'Error: ' + data.error;
    }
  } catch (err) {
    st.className = 'status err';
    st.textContent = 'Upload failed: ' + err.message;
  }
  btn.disabled = false;
  btn.textContent = 'Upload & Ingest';
});
</script>
</body>
</html>`;

// ── Start server ─────────────────────────────────────────────

app.listen(PORT, () => {
  console.log(`[ironcopilot-mcp] v1.1.0 running on port ${PORT}`);
  console.log(`[ironcopilot-mcp] MCP: /mcp | SSE: /sse | Upload: /upload | Health: /health`);
});
