/**
 * Dashboard de admin: consume /api/stats y /api/export (protegidos por ADMIN_KEY).
 * TODO el contenido de usuarios/transcripciones se renderiza con textContent
 * (es contenido cross-user → evitar XSS almacenado).
 */
const $ = (id) => document.getElementById(id);
let key = localStorage.getItem('trucardo_admin_key') || '';

const fmtDate = (s) => new Date(s).toLocaleString('es-AR');
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

/** Crea una fila <tr> con celdas de texto plano (seguro). cells: array de string|Node. */
function row(cells) {
  const tr = document.createElement('tr');
  for (const c of cells) {
    const td = document.createElement('td');
    if (c instanceof Node) td.appendChild(c);
    else td.textContent = c == null ? '' : String(c);
    tr.appendChild(td);
  }
  return tr;
}

function fillBody(tableId, rows) {
  const tb = $(tableId).querySelector('tbody');
  tb.replaceChildren(...rows);
}

function card(n, label) {
  const d = document.createElement('div');
  d.className = 'card';
  const nn = document.createElement('div');
  nn.className = 'n';
  nn.textContent = n;
  const ll = document.createElement('div');
  ll.className = 'l';
  ll.textContent = label;
  d.append(nn, ll);
  return d;
}

function precisionCell(aciertos, intentos) {
  const wrap = document.createElement('div');
  const p = pct(aciertos, intentos);
  const label = document.createElement('span');
  label.textContent = `${p}%`;
  label.className = p >= 80 ? 'ok' : p >= 50 ? '' : 'bad';
  const bar = document.createElement('div');
  bar.className = 'bar';
  const fill = document.createElement('div');
  fill.style.width = `${p}%`;
  bar.appendChild(fill);
  wrap.append(label, bar);
  return wrap;
}

// La clave viaja SIEMPRE en el header x-admin-key (nunca en la URL: evita logs/historial/referrer).
const authHeaders = () => ({ 'x-admin-key': key });

async function downloadExport(format) {
  try {
    const r = await fetch(`/api/export?format=${format}`, { headers: authHeaders() });
    if (!r.ok) return alert('Error al exportar (' + r.status + ')');
    const blob = await r.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = format === 'csv' ? 'trucardo-logs.csv' : 'trucardo-logs.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch (e) {
    alert('Error al exportar: ' + e.message);
  }
}

async function load() {
  const r = await fetch('/api/stats', { headers: authHeaders() });
  if (r.status === 401) {
    $('err').textContent = 'Clave incorrecta.';
    $('gate').style.display = '';
    $('dash').style.display = 'none';
    return;
  }
  const s = await r.json();
  localStorage.setItem('trucardo_admin_key', key);
  $('gate').style.display = 'none';
  $('dash').style.display = '';
  $('updated').textContent = 'actualizado ' + new Date().toLocaleTimeString('es-AR');

  const t = s.totals || {};
  $('totals').replaceChildren(
    card(t.total ?? 0, 'registros'),
    card(t.usuarios ?? 0, 'usuarios'),
    card(t.guiado ?? 0, 'guiado'),
    card(t.libre ?? 0, 'libre'),
  );

  fillBody('byIntent', (s.byIntent || []).map((x) =>
    row([x.intent, x.intentos, x.aciertos, precisionCell(x.aciertos, x.intentos)]),
  ));

  fillBody('misses', (s.misses || []).map((x) => {
    const mono = document.createElement('span');
    mono.className = 'mono';
    mono.textContent = x.raw_text;
    return row([mono, x.veces]);
  }));

  fillBody('byUser', (s.byUser || []).map((x) => row([x.user_name, x.logs, fmtDate(x.ultimo)])));

  fillBody('recent', (s.recent || []).map((x) => {
    const mono = document.createElement('span');
    mono.className = 'mono';
    mono.textContent = x.raw_text;
    const det = (x.detected || []).join(' + ');
    const ok = document.createElement('span');
    ok.textContent = x.correct === true ? '✓' : x.correct === false ? '✗' : '·';
    ok.className = x.correct === true ? 'ok' : x.correct === false ? 'bad' : 'muted';
    return row([fmtDate(x.created_at), x.user_name, x.mode, x.expected || '', mono, det, ok]);
  }));
}

$('enter').addEventListener('click', () => {
  key = $('key').value.trim();
  load();
});
$('key').addEventListener('keydown', (e) => e.key === 'Enter' && $('enter').click());
$('refresh').addEventListener('click', load);
$('csv').addEventListener('click', (e) => {
  e.preventDefault();
  downloadExport('csv');
});
$('json').addEventListener('click', (e) => {
  e.preventDefault();
  downloadExport('json');
});

if (key) load();
