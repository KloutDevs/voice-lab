/**
 * Backend del voice-lab para recolección de datos de testers.
 * - Sirve el build de Vite (dist/).
 * - API de logs de reconocimiento (POST /api/log).
 * - Stats y export para el dashboard (GET /api/stats, /api/export) protegidos por ADMIN_KEY.
 *
 * Env vars (Railway): DATABASE_URL (Postgres), ADMIN_KEY (clave del dashboard), PORT.
 */
import express from 'express';
import pg from 'pg';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DIST = join(__dirname, '..', 'dist');
const PORT = process.env.PORT || 3000;
// Fail-closed: sin ADMIN_KEY no arranca (nada de default público en repo abierto).
const ADMIN_KEY = process.env.ADMIN_KEY;
if (!ADMIN_KEY) {
  console.error('Falta la env var ADMIN_KEY (clave del dashboard). Abortando.');
  process.exit(1);
}

// En Railway usá la URL de la RED INTERNA (postgres.railway.internal): no requiere SSL,
// así no deshabilitamos la verificación TLS. Solo si conectás por la URL pública
// (proxy con cert self-signed) poné PGSSL=1 — con el tradeoff conocido de esa red.
const useSsl = process.env.PGSSL === '1' || process.env.PGSSL === 'true';
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: useSsl ? { rejectUnauthorized: false } : false,
});

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS logs (
      id         SERIAL PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      user_name  TEXT NOT NULL,
      mode       TEXT NOT NULL,              -- 'guiado' | 'libre'
      expected   TEXT,                       -- intent(s) esperado(s) en modo guiado
      raw_text   TEXT NOT NULL,              -- lo que transcribió Vosk
      detected   JSONB NOT NULL DEFAULT '[]',-- array de intents detectados
      correct    BOOLEAN,                    -- guiado: esperado ⊆ detectado
      meant      TEXT,                       -- libre: qué quiso decir (feedback)
      device     TEXT
    );
    CREATE INDEX IF NOT EXISTS logs_created_idx ON logs (created_at);
    CREATE INDEX IF NOT EXISTS logs_user_idx ON logs (user_name);
  `);
  console.log('DB lista');
}

const app = express();
app.use(express.json({ limit: '256kb' }));

function requireAdmin(req, res, next) {
  const key = req.query.key || req.get('x-admin-key');
  if (key !== ADMIN_KEY) return res.status(401).json({ error: 'no autorizado' });
  next();
}

// --- Registro de un resultado de reconocimiento ---
app.post('/api/log', async (req, res) => {
  try {
    const { user_name, mode, expected, raw_text, detected, correct, meant, device } = req.body || {};
    if (!user_name || !mode || raw_text == null) {
      return res.status(400).json({ error: 'faltan campos (user_name, mode, raw_text)' });
    }
    const { rows } = await pool.query(
      `INSERT INTO logs (user_name, mode, expected, raw_text, detected, correct, meant, device)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, created_at`,
      [
        String(user_name).slice(0, 80),
        String(mode).slice(0, 20),
        expected ?? null,
        String(raw_text).slice(0, 500),
        JSON.stringify(detected ?? []),
        typeof correct === 'boolean' ? correct : null,
        meant ? String(meant).slice(0, 80) : null,
        device ? String(device).slice(0, 200) : null,
      ],
    );
    res.json({ ok: true, id: rows[0].id, at: rows[0].created_at });
  } catch (err) {
    console.error('POST /api/log', err);
    res.status(500).json({ error: 'error guardando' });
  }
});

// --- Feedback opcional sobre un log (modo libre: 👍/👎 + qué quiso decir) ---
app.patch('/api/log/:id', async (req, res) => {
  try {
    const { correct, meant } = req.body || {};
    const { rowCount } = await pool.query(
      `UPDATE logs SET correct = COALESCE($2, correct), meant = COALESCE($3, meant) WHERE id = $1`,
      [Number(req.params.id), typeof correct === 'boolean' ? correct : null, meant ? String(meant).slice(0, 80) : null],
    );
    if (!rowCount) return res.status(404).json({ error: 'no existe' });
    res.json({ ok: true });
  } catch (err) {
    console.error('PATCH /api/log', err);
    res.status(500).json({ error: 'error feedback' });
  }
});

// --- Stats para el dashboard ---
app.get('/api/stats', requireAdmin, async (_req, res) => {
  try {
    const [totals, byIntent, misses, byUser, recent] = await Promise.all([
      pool.query(`
        SELECT count(*)::int AS total,
               count(DISTINCT user_name)::int AS usuarios,
               count(*) FILTER (WHERE mode='guiado')::int AS guiado,
               count(*) FILTER (WHERE mode='libre')::int AS libre
        FROM logs`),
      pool.query(`
        SELECT expected AS intent,
               count(*)::int AS intentos,
               count(*) FILTER (WHERE correct)::int AS aciertos
        FROM logs WHERE mode='guiado' AND expected IS NOT NULL
        GROUP BY expected ORDER BY intentos DESC`),
      pool.query(`
        SELECT raw_text, count(*)::int AS veces
        FROM logs WHERE detected = '[]'::jsonb AND mode='guiado'
        GROUP BY raw_text ORDER BY veces DESC LIMIT 30`),
      pool.query(`
        SELECT user_name, count(*)::int AS logs, max(created_at) AS ultimo
        FROM logs GROUP BY user_name ORDER BY ultimo DESC`),
      pool.query(`
        SELECT id, created_at, user_name, mode, expected, raw_text, detected, correct, meant
        FROM logs ORDER BY created_at DESC LIMIT 100`),
    ]);
    res.json({
      totals: totals.rows[0],
      byIntent: byIntent.rows,
      misses: misses.rows,
      byUser: byUser.rows,
      recent: recent.rows,
    });
  } catch (err) {
    console.error('GET /api/stats', err);
    res.status(500).json({ error: 'error stats' });
  }
});

// --- Export CSV/JSON ---
app.get('/api/export', requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM logs ORDER BY created_at');
    if (req.query.format === 'csv') {
      const cols = ['id', 'created_at', 'user_name', 'mode', 'expected', 'raw_text', 'detected', 'correct', 'meant', 'device'];
      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const csv = [cols.join(',')]
        .concat(rows.map((r) => cols.map((c) => esc(typeof r[c] === 'object' ? JSON.stringify(r[c]) : r[c])).join(',')))
        .join('\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="trucardo-logs.csv"');
      return res.send(csv);
    }
    res.json(rows);
  } catch (err) {
    console.error('GET /api/export', err);
    res.status(500).json({ error: 'error export' });
  }
});

app.get('/api/health', (_req, res) => res.json({ ok: true }));

// --- Estáticos del build ---
app.use(express.static(DIST));

initDb()
  .then(() => app.listen(PORT, () => console.log(`voice-lab escuchando en :${PORT}`)))
  .catch((err) => {
    console.error('No se pudo iniciar (DB):', err);
    process.exit(1);
  });
