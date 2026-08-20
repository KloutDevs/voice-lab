# Voice Lab

Laboratorio + **recolector de datos** para reconocimiento de voz de **cantos de truco**, on-device
y en español (Vosk). Sirve para medir qué tan bien se reconocen los cantos y descubrir cómo los
pronuncia la gente. Paquete autónomo (su propio `package.json`).

## App de testers (producción)

- `/tester/` — app pública para que la gente pruebe los cantos por voz. Pide el nombre y ofrece
  **modo guiado** (mide precisión: te dice qué cantar y compara) y **modo libre** (descubre variantes).
  Cada resultado se registra en el backend con nombre, fecha/hora, texto crudo y detección.
- `/admin/` — dashboard privado (clave `ADMIN_KEY`): precisión por canto, textos que no detectaron nada,
  registros por usuario, últimos 100, y export CSV/JSON.

### Correr en local (con Postgres)

```bash
# 1. Postgres local
createdb voicelab_dev

# 2. Backend (API + sirve el build)
DATABASE_URL=postgres:///voicelab_dev ADMIN_KEY=miclave PORT=3000 npm run dev:server
# 3. Frontend (Vite proxya /api → :3000)
npm run dev     # http://localhost:5001/tester/
```

En producción el backend sirve el build ya compilado (`npm run build && npm start`).

### Deploy en Railway

1. **Proyecto + Postgres:** creá un proyecto en Railway y agregá el plugin **PostgreSQL**.
2. **Servicio:** conectá este repo de GitHub como servicio (el repo ES la raíz, no hace falta Root Directory).
   Nixpacks corre solo: `npm install` → `npm run build` → `npm start` (ver `railway.json`).
3. **Variables** del servicio:
   - `DATABASE_URL = ${{Postgres.DATABASE_URL}}` (referencia interna de Railway; no requiere SSL).
   - `ADMIN_KEY = <una clave secreta>` (para el dashboard).
   - *(Solo si usás la URL pública de Postgres en vez de la interna: `PGSSL = 1`.)*
4. **Deploy.** Railway asigna un dominio. Los testers entran a `https://<tu-dominio>/tester/`,
   vos al dashboard en `https://<tu-dominio>/admin/`.

> El modelo Vosk español (~40MB, `public/models/`) va en el repo y se descarga una vez por tester
> (queda cacheado). Primera carga ~44MB (modelo + wasm) — pesada en datos móviles, aceptable para test.

---

## Experimentos (laboratorio interno)

Prototipos internos del pipeline de voz (VAD, KWS, comparación de motores).

## Stack objetivo

```
Voz continua → Silero VAD → openWakeWord (KWS) → Deepgram STT → Intent Resolver → Action
   (mic abierto)   (gratis)      (gratis)          (paga)          (cliente)
```

## Experimentos

### 1. Calculadora de costos (`src/cost-calculator.mjs`)

Estima el costo de STT (lo único que factura) según tus propios supuestos de partida.
No necesita instalar nada — corre con Node directo.

```bash
# Con los supuestos por defecto
node src/cost-calculator.mjs
# o
npm run cost

# Ajustando supuestos
node src/cost-calculator.mjs --cantos=8 --segCanto=2 --preroll=1.5 --jugadores=4 --partidasDia=1000
```

Flags disponibles: `--cantos`, `--segCanto`, `--preroll`, `--jugadores`, `--partidasDia`,
`--precioMin`, `--creditoUSD`.

El costo total depende de una sola variable real: **cuántos segundos de audio le llegan a Deepgram
por partida** = cantos × (seg/canto + pre-roll) × jugadores que cantan.

### 2. VAD en el navegador (`index.html` + `experiments/01-vad/`)

Prueba el eslabón más barato de la cascada: el VAD (¿hay voz?). Corre 100% on-device
(Silero VAD + ONNX Runtime vía `@ricky0123/vad-web`), sin mandar audio a ningún lado.

```bash
npm install     # primera vez
npm run dev     # levanta Vite (http://localhost:5173)
```

Abrí la URL, dale a **"Empezar a escuchar"**, aceptá el permiso de micrófono y hablá:
- La barra muestra la **probabilidad de voz** en tiempo real.
- El fondo se pone **rojo** mientras detecta voz.
- Cuenta **segmentos** de habla y **falsos disparos** (ruido breve que no era voz).

Requiere `localhost` o HTTPS (getUserMedia). Los assets del modelo se cargan desde CDN en este
lab; en producción se auto-hostean (`baseAssetPath` propio). Cada `onSpeechEnd` es el punto donde,
en el pipeline real, el audio recortado pasaría al **KWS** (Exp 2).

### 3. Keyword Spotting — Exp 2a (`experiments/02-kws/`)

Valida que openWakeWord corre en el navegador y dispara un evento al escuchar una palabra-gatillo.
Usa `openwakeword-wasm-browser` (trae VAD interno + melspectrogram + embeddings + modelos), 100% on-device.

```bash
npm run dev     # http://localhost:5001 → menú → "Exp 2a"
```

**Importante:** NO detecta "truco" todavía. No existe un modelo pre-entrenado de "truco"; se entrena
aparte en Colab (Exp 2b). Este experimento usa modelos ya entrenados (**hey jarvis / alexa / hey mycroft**)
solo para validar la plomería VAD→KWS→evento. Decís "hey jarvis" y se prende el flash "¡DETECTADO!".

Los `.onnx` viven en `public/openwakeword/models/` (copiados del paquete). Cuando tengamos el modelo
de "truco", se copia ahí su `.onnx` y se agrega al `<select>` — el resto del cableado no cambia.

Puerto fijo: **5001** (`vite.config.js`, `strictPort`).
