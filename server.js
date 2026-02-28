const express = require("express");
const cors    = require("cors");
const Anthropic = require("@anthropic-ai/sdk");

const app  = express();
const PORT = process.env.PORT || 3000;

// API Key de Anthropic (se pone en las variables de entorno de Railway/Render)
const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

app.use(cors());
app.use(express.json());

// ─────────────────────────────────────────────
// Cola de comandos por sesión
// Cada sesión tiene una ID única generada por el plugin
// ─────────────────────────────────────────────
const sessions = {};   // { sessionId: { queue: [], results: [] } }

function getSession(id) {
  if (!sessions[id]) sessions[id] = { queue: [], results: [], lastSeen: Date.now() };
  sessions[id].lastSeen = Date.now();
  return sessions[id];
}

// Limpiar sesiones inactivas cada 5 min
setInterval(() => {
  const now = Date.now();
  for (const id in sessions) {
    if (now - sessions[id].lastSeen > 5 * 60 * 1000) delete sessions[id];
  }
}, 60_000);

// ─────────────────────────────────────────────
// SISTEMA PROMPT para Roblox Studio
// ─────────────────────────────────────────────
const SYSTEM_PROMPT = `Eres Lopineda IA, un asistente experto en Roblox Studio y el lenguaje Luau.
Tu única función es interpretar comandos del usuario y devolver JSON puro (sin markdown, sin texto extra).

Formato para ejecutar código Luau en Studio:
{"action":"run_code","description":"descripcion corta en español","code":"código Luau válido aquí"}

Formato para insertar una Part:
{"action":"insert_part","description":"descripcion","name":"NombreParte","color":"Bright red","sizeX":4,"sizeY":1,"sizeZ":4,"posX":0,"posY":5,"posZ":0,"anchored":true}

Formato para responder solo con texto (sin ejecutar nada):
{"action":"message","description":"tu respuesta aquí"}

Reglas importantes:
- El código Luau se ejecuta directamente en Roblox Studio como plugin
- Usa game.Workspace, Instance.new(), game.Players, etc.
- Responde SIEMPRE solo con JSON válido, sin markdown, sin backticks
- El campo description siempre en español`;

// ─────────────────────────────────────────────
// POST /chat  →  La página web envía el mensaje
// ─────────────────────────────────────────────
app.post("/chat", async (req, res) => {
  const { sessionId, message, history = [] } = req.body;

  if (!sessionId || !message) {
    return res.status(400).json({ error: "sessionId y message son requeridos" });
  }

  try {
    // Llamar a Claude
    const messages = [
      ...history.map(h => ({ role: h.role, content: h.content })),
      { role: "user", content: message }
    ];

    const response = await client.messages.create({
      model: "claude-opus-4-6",
      max_tokens: 1024,
      system: SYSTEM_PROMPT,
      messages,
    });

    const aiText = response.content[0]?.text || '{"action":"message","description":"No pude procesar eso."}';

    // Parsear para validar
    let parsed;
    try {
      const clean = aiText.replace(/```json/g,"").replace(/```/g,"").trim();
      parsed = JSON.parse(clean);
    } catch {
      parsed = { action: "message", description: aiText };
    }

    // Encolar el comando para que el plugin lo recoja
    const session = getSession(sessionId);
    session.queue.push({ id: Date.now().toString(), ...parsed });

    res.json({ 
      ok: true, 
      description: parsed.description,
      action: parsed.action 
    });

  } catch (err) {
    console.error("Error llamando a Claude:", err.message);
    res.status(500).json({ error: "Error del servidor: " + err.message });
  }
});

// ─────────────────────────────────────────────
// GET /poll/:sessionId  →  El plugin hace polling
// ─────────────────────────────────────────────
app.get("/poll/:sessionId", (req, res) => {
  const session = getSession(req.params.sessionId);
  const commands = [...session.queue];
  session.queue = []; // limpiar la cola
  res.json({ commands });
});

// ─────────────────────────────────────────────
// POST /result  →  El plugin reporta el resultado
// ─────────────────────────────────────────────
app.post("/result", (req, res) => {
  const { sessionId, commandId, success, error } = req.body;
  const session = getSession(sessionId);
  session.results.push({ commandId, success, error, ts: Date.now() });
  res.json({ ok: true });
});

// ─────────────────────────────────────────────
// GET /results/:sessionId  →  La web consulta resultados
// ─────────────────────────────────────────────
app.get("/results/:sessionId", (req, res) => {
  const session = getSession(req.params.sessionId);
  const results = [...session.results];
  session.results = [];
  res.json({ results });
});

// ─────────────────────────────────────────────
// GET /ping/:sessionId  →  El plugin hace ping para indicar que está activo
// ─────────────────────────────────────────────
app.get("/ping/:sessionId", (req, res) => {
  const session = getSession(req.params.sessionId);
  session.lastSeen = Date.now();
  res.json({ ok: true, lastSeen: session.lastSeen });
});

// ─────────────────────────────────────────────
// GET /  →  Sirve la página web
// ─────────────────────────────────────────────
const path = require("path");
app.use(express.static(path.join(__dirname, "public")));
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, () => {
  console.log(`✅ Lopineda IA Server corriendo en puerto ${PORT}`);
});
