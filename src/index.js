// App Família Penha — Worker (Cloudflare, plano gratuito)
// Reembolsos, Controle de Frequência (ata) e NO FRONT, equivalentes à
// versão Google Apps Script (v9), sem login para o público.
// Bindings: DB (D1 lideranca-db), ARQUIVOS (R2 lideranca-arquivos, opcional),
// ASSETS (static assets). Secret: ADMIN_PASSWORD (painel /admin.html).
// Sem o binding ARQUIVOS, fotos e áudios ficam em partes no próprio D1.

const SALAS = ["bercario", "mini1", "mini2", "dois_a_tres", "quatro_a_seis", "sete_a_dez"];
const AUDIOS_FRONT = [
  ["informacoes", "Informações da Semana"],
  ["reciclagem", "Reciclagem de Liderança"],
  ["oracao", "Oração"],
];
const MAX_FOTO_B64 = 8_000_000; // ~6 MB, mesmo limite do Apps Script
const MAX_AUDIO = 15 * 1024 * 1024; // 15 MB, mesmo limite do Apps Script
const PARTE_D1 = 1_000_000; // partes do fallback D1 (limite: 2 MB por BLOB)
const ADMIN_COOKIE = "lideranca_admin";
const ADMIN_MAX_AGE = 12 * 60 * 60; // 12 horas

const enc = new TextEncoder();
const nowIso = () => new Date().toISOString().replace(/\.\d+Z$/, "Z");

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra },
  });
const fail = (status, erro) => json({ erro }, status);

const texto = (v, max) => String(v ?? "").trim().slice(0, max);
const inteiro = (v) => Math.max(0, parseInt(v, 10) || 0);
const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));

// Terça-feira seguinte ao envio (quem envia na terça fica para a outra
// semana), calculada no fuso de São Paulo. Retorna "AAAA-MM-DD".
export function proximaTerca(base = new Date()) {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(base);
  const p = Object.fromEntries(partes.map((x) => [x.type, x.value]));
  const d = new Date(Date.UTC(+p.year, +p.month - 1, +p.day));
  d.setUTCDate(d.getUTCDate() + (((2 - d.getUTCDay() + 7) % 7) || 7));
  return d.toISOString().slice(0, 10);
}

function b64ParaBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

// ---------- armazenamento de arquivos (R2 ou D1 em partes) ----------
async function guardarArquivo(env, chave, bytes, contentType) {
  const armazenamento = env.ARQUIVOS ? "r2" : "d1";
  if (env.ARQUIVOS) {
    await env.ARQUIVOS.put(chave, bytes, { httpMetadata: { contentType } });
  }
  await env.DB.prepare(
    "INSERT OR REPLACE INTO arquivos (chave, content_type, tamanho, armazenamento, criado_em) VALUES (?,?,?,?,?)"
  ).bind(chave, contentType, bytes.length, armazenamento, nowIso()).run();
  if (!env.ARQUIVOS) {
    await env.DB.prepare("DELETE FROM arquivo_partes WHERE chave=?").bind(chave).run();
    for (let i = 0, parte = 0; i < bytes.length; i += PARTE_D1, parte++) {
      await env.DB.prepare("INSERT INTO arquivo_partes (chave, parte, dados) VALUES (?,?,?)")
        .bind(chave, parte, bytes.slice(i, i + PARTE_D1)).run();
    }
  }
}

// Devolve { bytes|stream, contentType, tamanho, inicio, fim } ou null.
// Suporta Range (bytes=inicio-fim) para o áudio tocar no celular.
async function lerArquivo(env, chave, rangeHeader) {
  const meta = await env.DB.prepare("SELECT * FROM arquivos WHERE chave=?").bind(chave).first();
  if (!meta) return null;
  let inicio = 0, fim = meta.tamanho - 1;
  const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader || "");
  if (m && (m[1] || m[2])) {
    if (m[1]) inicio = Math.min(parseInt(m[1], 10), meta.tamanho - 1);
    if (m[2]) fim = Math.min(parseInt(m[2], 10), meta.tamanho - 1);
    if (!m[1] && m[2]) inicio = Math.max(0, meta.tamanho - parseInt(m[2], 10));
    if (fim < inicio) fim = inicio;
  }
  const parcial = inicio > 0 || fim < meta.tamanho - 1;

  if (meta.armazenamento === "r2" && env.ARQUIVOS) {
    const obj = await env.ARQUIVOS.get(chave, parcial ? { range: { offset: inicio, length: fim - inicio + 1 } } : undefined);
    if (!obj) return null;
    return { body: obj.body, contentType: meta.content_type, tamanho: meta.tamanho, inicio, fim, parcial };
  }
  const primeira = Math.floor(inicio / PARTE_D1);
  const ultima = Math.floor(fim / PARTE_D1);
  const { results } = await env.DB.prepare(
    "SELECT parte, dados FROM arquivo_partes WHERE chave=? AND parte BETWEEN ? AND ? ORDER BY parte"
  ).bind(chave, primeira, ultima).all();
  const pedacos = [];
  let total = 0;
  for (const linha of results) {
    const dados = linha.dados instanceof Uint8Array ? linha.dados : new Uint8Array(linha.dados);
    const base = linha.parte * PARTE_D1;
    const de = Math.max(0, inicio - base);
    const ate = Math.min(dados.length, fim - base + 1);
    pedacos.push(dados.slice(de, ate));
    total += ate - de;
  }
  const bytes = new Uint8Array(total);
  let pos = 0;
  for (const p of pedacos) { bytes.set(p, pos); pos += p.length; }
  return { body: bytes, contentType: meta.content_type, tamanho: meta.tamanho, inicio, fim, parcial };
}

function respostaArquivo(arq, nomeDownload) {
  const headers = {
    "Content-Type": arq.contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=3600",
  };
  if (nomeDownload) headers["Content-Disposition"] = `inline; filename="${nomeDownload}"`;
  if (arq.parcial) {
    headers["Content-Range"] = `bytes ${arq.inicio}-${arq.fim}/${arq.tamanho}`;
    headers["Content-Length"] = String(arq.fim - arq.inicio + 1);
    return new Response(arq.body, { status: 206, headers });
  }
  headers["Content-Length"] = String(arq.tamanho);
  return new Response(arq.body, { status: 200, headers });
}

// ---------- listas ----------
async function lerListas(env) {
  const { results } = await env.DB.prepare(
    "SELECT tipo, nome FROM listas WHERE ativo=1 ORDER BY tipo, ordem, nome"
  ).all();
  return {
    ministerios: results.filter((r) => r.tipo === "ministerio").map((r) => r.nome),
    tipos: results.filter((r) => r.tipo === "tipo").map((r) => r.nome),
  };
}

// ---------- reembolsos ----------
async function enviarReembolso(env, p) {
  const listas = await lerListas(env);
  const valor = Number(p?.valor);
  const foto = /^data:image\/jpeg;base64,(.+)$/.exec(p?.foto || "");
  const responsavel = texto(p?.responsavel, 100);
  const pix = texto(p?.pix, 100);
  if (!dataValida(p?.data) || !responsavel || !pix || !foto || !(valor > 0) ||
      !listas.ministerios.includes(p?.ministerio) || !listas.tipos.includes(p?.tipo)) {
    throw new HttpError(422, "Confira os campos e tente novamente.");
  }
  if (foto[1].length > MAX_FOTO_B64) throw new HttpError(422, "A foto é grande demais.");

  const chave = `reembolsos/${crypto.randomUUID()}.jpg`;
  await guardarArquivo(env, chave, b64ParaBytes(foto[1]), "image/jpeg");
  const r = await env.DB.prepare(
    `INSERT INTO reembolsos (enviado_em, data_despesa, ministerio, tipo, valor,
       observacoes, responsavel, foto_chave, chave_pix) VALUES (?,?,?,?,?,?,?,?,?)`
  ).bind(nowIso(), p.data, p.ministerio, p.tipo, valor, texto(p.obs, 1000),
         responsavel, chave, pix).run();
  return { ok: true, id: r.meta?.last_row_id ?? null, pagamento: proximaTerca() };
}

// ---------- frequência (ata) ----------
async function enviarAta(env, p) {
  const culto = p?.culto === "Outro" ? texto(p?.outro, 100) : texto(p?.culto, 100);
  const domingo = culto === "Culto da Família - Domingo";
  if (!dataValida(p?.aData) || !culto ||
      (domingo && (!p?.inicio || !p?.termino)) ||
      (culto === "Pequena Família" && !texto(p?.casa, 150)) ||
      !texto(p?.respAta, 100)) {
    throw new HttpError(422, "Confira os campos e tente novamente.");
  }
  const salas = [];
  let ministros = 0, criancas = 0;
  for (let i = 0; i < SALAS.length; i++) {
    const m = inteiro(p["min" + i]), c = inteiro(p["cri" + i]);
    salas.push(m, c);
    ministros += m;
    criancas += c;
  }
  const adultos = inteiro(p.adultos), visitantes = inteiro(p.visitantes);
  const pastores = inteiro(p.pastores), adolescentes = inteiro(p.adolescentes);
  const total = domingo
    ? adultos + visitantes + pastores + adolescentes + ministros + criancas
    : adultos + visitantes;
  const completo = (v) => (domingo ? v : null);

  const colunas = [
    "enviado_em", "data", "inicio", "termino", "atividade", "lider", "igreja",
    "assunto", "texto", "responsavel", "diaconia_presente", "em_trabalho",
    ...SALAS.flatMap((s) => [`${s}_ministros`, `${s}_criancas`]),
    "total_ministros", "total_criancas", "adultos", "visitantes", "pastores",
    "adolescentes", "total", "ocorrencias", "assinatura", "pequena_familia_casa",
  ];
  const valores = [
    nowIso(), p.aData, completo(texto(p.inicio, 5) || null), completo(texto(p.termino, 5) || null),
    culto, texto(p.pregador, 150), texto(p.igreja, 150), texto(p.assunto, 150),
    texto(p.texto, 150), texto(p.respAta, 100), texto(p.presentes, 1000), texto(p.trabalho, 1000),
    ...salas.map(completo),
    completo(ministros), completo(criancas), adultos, visitantes,
    completo(pastores), completo(adolescentes), total,
    texto(p.ocorrencias, 2000), "", texto(p.casa, 150),
  ];
  const r = await env.DB.prepare(
    `INSERT INTO frequencia (${colunas.join(",")}) VALUES (${colunas.map(() => "?").join(",")})`
  ).bind(...valores).run();
  return { ok: true, id: r.meta?.last_row_id ?? null, total };
}

// ---------- NO FRONT ----------
async function listarEdicoes(env) {
  const { results } = await env.DB.prepare(
    "SELECT id, numero, nome FROM front_edicoes ORDER BY numero DESC, id DESC"
  ).all();
  return results;
}

async function listarAudios(env, edicaoId) {
  const edicao = await env.DB.prepare("SELECT id FROM front_edicoes WHERE id=?").bind(edicaoId).first();
  if (!edicao) throw new HttpError(404, "Edição não encontrada.");
  const { results } = await env.DB.prepare(
    "SELECT id, tipo FROM front_audios WHERE edicao_id=?"
  ).bind(edicaoId).all();
  return AUDIOS_FRONT.map(([tipo, titulo]) => {
    const a = results.find((r) => r.tipo === tipo);
    return { tipo, titulo, url: a ? `/api/front/audios/${a.id}` : null };
  });
}

async function baixarAudio(env, request, audioId) {
  const audio = await env.DB.prepare("SELECT * FROM front_audios WHERE id=?").bind(audioId).first();
  if (!audio) throw new HttpError(404, "Áudio indisponível.");
  const arq = await lerArquivo(env, audio.arquivo_chave, request.headers.get("Range"));
  if (!arq) throw new HttpError(404, "Áudio indisponível.");
  return respostaArquivo(arq);
}

// ---------- painel admin (senha via secret ADMIN_PASSWORD) ----------
const b64url = (buf) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function hmacHex(chave, mensagem) {
  const key = await crypto.subtle.importKey("raw", enc.encode(chave), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(mensagem));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function igualSeguro(a, b) {
  const x = enc.encode(String(a ?? "")), y = enc.encode(String(b ?? ""));
  if (x.length !== y.length || x.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

async function tokenAdmin(env) {
  const expira = Math.floor(Date.now() / 1000) + ADMIN_MAX_AGE;
  return `${expira}.${await hmacHex(env.ADMIN_PASSWORD, `admin:${expira}`)}`;
}

async function adminAutorizado(env, request) {
  if (!env.ADMIN_PASSWORD) return false;
  if (igualSeguro(request.headers.get("x-admin-password"), env.ADMIN_PASSWORD)) return true;
  const cookie = /(?:^|;\s*)lideranca_admin=([^;]+)/.exec(request.headers.get("Cookie") || "")?.[1];
  if (!cookie) return false;
  const [expira, assinatura] = cookie.split(".");
  if (!expira || Number(expira) < Date.now() / 1000) return false;
  return igualSeguro(assinatura, await hmacHex(env.ADMIN_PASSWORD, `admin:${expira}`));
}

async function exigirAdmin(env, request) {
  if (!env.ADMIN_PASSWORD) throw new HttpError(503, "Painel admin não configurado (falta o secret ADMIN_PASSWORD).");
  if (!(await adminAutorizado(env, request))) throw new HttpError(401, "Senha incorreta ou sessão expirada.");
}

// CSV no padrão do Excel brasileiro: ; como separador, BOM, decimal com vírgula
function csv(linhas) {
  const celula = (v) => {
    if (v === null || v === undefined) return "";
    const s = typeof v === "number" ? String(v).replace(".", ",") : String(v);
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "\uFEFF" + linhas.map((l) => l.map(celula).join(";")).join("\r\n") + "\r\n";
}
const respostaCsv = (conteudo, nome) =>
  new Response(conteudo, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${nome}"`,
      "Cache-Control": "no-store",
    },
  });

async function adminReembolsos(env) {
  const { results } = await env.DB.prepare(
    "SELECT * FROM reembolsos ORDER BY enviado_em DESC, id DESC LIMIT 500"
  ).all();
  return results.map((r) => ({ ...r, foto_url: `/api/admin/reembolsos/${r.id}/foto` }));
}

async function adminFoto(env, request, id) {
  const r = await env.DB.prepare("SELECT * FROM reembolsos WHERE id=?").bind(id).first();
  if (!r) throw new HttpError(404, "Reembolso não encontrado.");
  const arq = await lerArquivo(env, r.foto_chave, request.headers.get("Range"));
  if (!arq) throw new HttpError(404, "Foto não encontrada.");
  const nome = `${r.data_despesa} - ${r.ministerio} - ${r.responsavel}.jpg`;
  return respostaArquivo(arq, nome.replace(/[^\wÀ-ÿ .-]/g, ""));
}

async function adminExportReembolsos(env) {
  const { results } = await env.DB.prepare("SELECT * FROM reembolsos ORDER BY enviado_em, id").all();
  return respostaCsv(csv([
    ["Enviado em", "Data da despesa", "Ministério", "Tipo", "Valor (R$)",
     "Observações", "Responsável", "Foto", "Chave PIX"],
    ...results.map((r) => [r.enviado_em, r.data_despesa, r.ministerio, r.tipo, r.valor,
      r.observacoes, r.responsavel, r.foto_chave, r.chave_pix]),
  ]), "reembolsos.csv");
}

async function adminExportFrequencia(env) {
  const { results } = await env.DB.prepare("SELECT * FROM frequencia ORDER BY data, id").all();
  const titulos = ["Enviado em", "Data", "Início", "Término", "Atividade", "Líder",
    "Igreja (convidado)", "Assunto", "Texto", "Responsável pelo preenchimento",
    "Diaconia presente", "Em trabalho",
    "Berçário - Ministros", "Berçário - Crianças", "Mini 1 - Ministros", "Mini 1 - Crianças",
    "Mini 2 - Ministros", "Mini 2 - Crianças", "2 a 3 - Ministros", "2 a 3 - Crianças",
    "4 a 6 - Ministros", "4 a 6 - Crianças", "7 a 10 - Ministros", "7 a 10 - Crianças",
    "Total ministros", "Total crianças", "Adultos", "Visitantes", "Pastores",
    "Adolescentes", "TOTAL", "Ocorrências", "Assinatura", "Pequena Família - Casa"];
  const campos = ["enviado_em", "data", "inicio", "termino", "atividade", "lider",
    "igreja", "assunto", "texto", "responsavel", "diaconia_presente", "em_trabalho",
    ...SALAS.flatMap((s) => [`${s}_ministros`, `${s}_criancas`]),
    "total_ministros", "total_criancas", "adultos", "visitantes", "pastores",
    "adolescentes", "total", "ocorrencias", "assinatura", "pequena_familia_casa"];
  return respostaCsv(csv([titulos, ...results.map((r) => campos.map((c) => r[c]))]), "frequencia.csv");
}

async function adminSalvarListas(env, p) {
  const limpar = (lista) => [...new Set((Array.isArray(lista) ? lista : [])
    .map((n) => texto(n, 80)).filter(Boolean))];
  const ministerios = limpar(p?.ministerios);
  const tipos = limpar(p?.tipos);
  if (!ministerios.length || !tipos.length)
    throw new HttpError(422, "Informe ao menos um ministério e um tipo.");
  await env.DB.prepare("DELETE FROM listas").run();
  for (const [tipo, nomes] of [["ministerio", ministerios], ["tipo", tipos]]) {
    for (let i = 0; i < nomes.length; i++) {
      await env.DB.prepare("INSERT INTO listas (tipo, nome, ordem) VALUES (?,?,?)")
        .bind(tipo, nomes[i], i + 1).run();
    }
  }
  return lerListas(env);
}

// Sobe uma edição do NO FRONT (multipart: numero, nome, informacoes,
// reciclagem, oracao). Reenviar o mesmo número substitui os áudios enviados.
async function adminSubirEdicao(env, request) {
  const form = await request.formData();
  const numero = inteiro(form.get("numero"));
  const nome = texto(form.get("nome"), 120) || `${numero} edição`;
  if (!numero) throw new HttpError(422, "Informe o número da edição.");
  const arquivos = AUDIOS_FRONT.map(([tipo, titulo]) => [tipo, titulo, form.get(tipo)])
    .filter(([, , f]) => f && typeof f.arrayBuffer === "function" && f.size > 0);
  if (!arquivos.length) throw new HttpError(422, "Envie ao menos um áudio.");
  for (const [, titulo, f] of arquivos) {
    if (f.size > MAX_AUDIO) throw new HttpError(422, `O áudio "${titulo}" passa de 15 MB.`);
    if (!/^(audio\/|video\/mp4|application\/ogg)/.test(f.type || ""))
      throw new HttpError(422, `O arquivo de "${titulo}" não é um áudio.`);
  }
  await env.DB.prepare(
    "INSERT INTO front_edicoes (numero, nome, criado_em) VALUES (?,?,?) " +
    "ON CONFLICT(numero) DO UPDATE SET nome=excluded.nome"
  ).bind(numero, nome, nowIso()).run();
  const edicao = await env.DB.prepare("SELECT id FROM front_edicoes WHERE numero=?").bind(numero).first();
  for (const [tipo, titulo, f] of arquivos) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    const ext = (f.name || "").split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || "ogg";
    const chave = `front/${numero}/${tipo}.${ext}`;
    await guardarArquivo(env, chave, bytes, f.type || "audio/ogg");
    await env.DB.prepare(
      "INSERT INTO front_audios (edicao_id, tipo, titulo, arquivo_chave, content_type, tamanho) " +
      "VALUES (?,?,?,?,?,?) ON CONFLICT(edicao_id, tipo) DO UPDATE SET " +
      "arquivo_chave=excluded.arquivo_chave, content_type=excluded.content_type, tamanho=excluded.tamanho"
    ).bind(edicao.id, tipo, titulo, chave, f.type || "audio/ogg", bytes.length).run();
  }
  return { ok: true, id: edicao.id, numero, nome, audios: arquivos.map(([t]) => t) };
}

// ---------- rotas ----------
async function corpoJson(request) {
  try { return await request.json(); }
  catch { throw new HttpError(400, "Confira os campos e tente novamente."); }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const caminho = url.pathname;
    const metodo = request.method;
    try {
      if (caminho === "/health") return json({ ok: true, app: "lideranca-site", versao: 10 });
      if (caminho === "/api/listas" && metodo === "GET") return json(await lerListas(env));
      if (caminho === "/api/reembolsos" && metodo === "POST")
        return json(await enviarReembolso(env, await corpoJson(request)), 201);
      if (caminho === "/api/frequencia" && metodo === "POST")
        return json(await enviarAta(env, await corpoJson(request)), 201);
      if (caminho === "/api/front/edicoes" && metodo === "GET")
        return json(await listarEdicoes(env));
      let m = /^\/api\/front\/edicoes\/(\d+)\/audios$/.exec(caminho);
      if (m && metodo === "GET") return json(await listarAudios(env, Number(m[1])));
      m = /^\/api\/front\/audios\/(\d+)$/.exec(caminho);
      if (m && (metodo === "GET" || metodo === "HEAD"))
        return baixarAudio(env, request, Number(m[1]));

      if (caminho === "/api/admin/login" && metodo === "POST") {
        if (!env.ADMIN_PASSWORD)
          throw new HttpError(503, "Painel admin não configurado (falta o secret ADMIN_PASSWORD).");
        const { senha } = await corpoJson(request);
        if (!igualSeguro(senha, env.ADMIN_PASSWORD)) throw new HttpError(401, "Senha incorreta.");
        return json({ ok: true }, 200, {
          "Set-Cookie": `${ADMIN_COOKIE}=${await tokenAdmin(env)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${ADMIN_MAX_AGE}`,
        });
      }
      if (caminho.startsWith("/api/admin/")) {
        await exigirAdmin(env, request);
        if (caminho === "/api/admin/reembolsos" && metodo === "GET")
          return json(await adminReembolsos(env));
        m = /^\/api\/admin\/reembolsos\/(\d+)\/foto$/.exec(caminho);
        if (m && metodo === "GET") return adminFoto(env, request, Number(m[1]));
        if (caminho === "/api/admin/export/reembolsos.csv" && metodo === "GET")
          return adminExportReembolsos(env);
        if (caminho === "/api/admin/export/frequencia.csv" && metodo === "GET")
          return adminExportFrequencia(env);
        if (caminho === "/api/admin/listas" && metodo === "GET")
          return json(await lerListas(env));
        if (caminho === "/api/admin/listas" && metodo === "PUT")
          return json(await adminSalvarListas(env, await corpoJson(request)));
        if (caminho === "/api/admin/front/edicoes" && metodo === "POST")
          return json(await adminSubirEdicao(env, request), 201);
        throw new HttpError(404, "Não encontrado.");
      }

      if (caminho.startsWith("/api/")) throw new HttpError(404, "Não encontrado.");
      if (env.ASSETS) return env.ASSETS.fetch(request);
      throw new HttpError(404, "Não encontrado.");
    } catch (e) {
      if (e instanceof HttpError) return fail(e.status, e.message);
      console.error(e);
      return fail(500, "Algo deu errado. Tente novamente.");
    }
  },
};
