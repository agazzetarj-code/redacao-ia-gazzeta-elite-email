require("dotenv").config();

const express = require("express");
const cors = require("cors");
const axios = require("axios");
const nodemailer = require("nodemailer");
const { JSDOM } = require("jsdom");
const { Readability } = require("@mozilla/readability");
const OpenAI = require("openai");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: "5mb" }));
app.use(express.static("public"));

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

function limparTexto(texto) {
  return String(texto || "")
    .replace(/\s+/g, " ")
    .replace(/PUBLICIDADE/gi, "")
    .trim();
}

async function extrairMateria(url) {
  const resposta = await axios.get(url, {
    timeout: 20000,
    headers: {
      "User-Agent": "Mozilla/5.0",
      "Accept-Language": "pt-BR,pt;q=0.9"
    }
  });

  const dom = new JSDOM(resposta.data, { url });
  const reader = new Readability(dom.window.document);
  const artigo = reader.parse();

  if (!artigo || !artigo.textContent) {
    throw new Error("Não consegui puxar o texto principal do link.");
  }

  return {
    titulo: limparTexto(artigo.title),
    texto: limparTexto(artigo.textContent),
    fonte: limparTexto(artigo.siteName || "")
  };
}

function montarPrompt({ tipo, fonte, pedido, categoria, minPalavras, tom, autor }) {
  return `
Você é a IA editorial da A Gazzeta RJ.

Crie uma matéria jornalística ORIGINAL.

Regras:
- Português do Brasil.
- Mínimo obrigatório de ${minPalavras || 800} palavras.
- Autor: ${autor || "Redação A Gazzeta RJ"}.
- Categoria: ${categoria || "Notícias"}.
- Linguagem: ${tom || "Jornalístico humanizado"}.
- Não repetir título no corpo.
- Não colocar SEO dentro da matéria.
- Não inventar fatos.
- Usar subtítulos.
- Evitar acusações sem comprovação.
- Texto com cara humana, profissional e jornalística.
- Sem travessões.

Base:
${tipo === "link" ? `
Título da fonte: ${fonte.titulo}
Fonte: ${fonte.fonte}
Texto extraído:
${fonte.texto.slice(0, 9000)}
` : pedido}

Responda somente JSON válido:
{
  "titulo": "",
  "subtitulo": "",
  "categoria": "",
  "palavra_chave_foco": "",
  "slug": "",
  "meta_descricao": "",
  "tags": [],
  "alt_imagem": "",
  "fonte_credito": "",
  "materia_html": "",
  "facebook": "",
  "instagram": "",
  "whatsapp": "",
  "comentario_fixado": "",
  "checklist": []
}
`;
}

async function gerarIA(prompt) {
  const resposta = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    temperature: 0.6,
    max_tokens: 3500,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: "Você é editor-chefe jornalístico. Responda somente JSON válido." },
      { role: "user", content: prompt }
    ]
  });

  return JSON.parse(resposta.choices[0].message.content);
}

app.post("/api/recriar-link", async (req, res) => {
  try {
    const { url, categoria, minPalavras, tom, autor } = req.body;

    if (!url) return res.status(400).json({ error: "Cole o link da matéria." });

    const fonte = await extrairMateria(url);
    const prompt = montarPrompt({ tipo: "link", fonte, categoria, minPalavras, tom, autor });
    const resultado = await gerarIA(prompt);

    res.json({ ok: true, resultado });

  } catch (e) {
    console.log(e.response?.data || e.message);
    res.status(500).json({ error: e.message || "Erro ao recriar matéria." });
  }
});

app.post("/api/criar-livre", async (req, res) => {
  try {
    const { pedido, categoria, minPalavras, tom, autor } = req.body;

    if (!pedido) return res.status(400).json({ error: "Digite o pedido da matéria." });

    const prompt = montarPrompt({ tipo: "livre", pedido, categoria, minPalavras, tom, autor });
    const resultado = await gerarIA(prompt);

    res.json({ ok: true, resultado });

  } catch (e) {
    console.log(e.response?.data || e.message);
    res.status(500).json({ error: e.message || "Erro ao criar matéria." });
  }
});

app.post("/api/enviar-redacao", async (req, res) => {
  try {
    const { titulo, subtitulo, materia, seo, redes, autor, categoria } = req.body;

    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 465),
      secure: Number(process.env.SMTP_PORT || 465) === 465,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS
      }
    });

    await transporter.sendMail({
      from: process.env.SMTP_FROM,
      to: process.env.REDACAO_EMAIL,
      subject: `[Redação IA] ${titulo}`,
      text: `
NOVA MATÉRIA ENVIADA PELO APP REDAÇÃO IA

Autor: ${autor || "Não informado"}
Categoria: ${categoria || "Não informada"}

TÍTULO:
${titulo}

SUBTÍTULO:
${subtitulo || ""}

MATÉRIA:
${materia || ""}

SEO:
${seo || ""}

REDES:
${redes || ""}
`
    });

    res.json({ ok: true });

  } catch (e) {
    console.log(e.response?.data || e.message);
    res.status(500).json({ erro: "Erro ao enviar e-mail" });
  }
});

app.listen(PORT, () => {
  console.log(`Redação IA Elite rodando em http://localhost:${PORT}`);
});