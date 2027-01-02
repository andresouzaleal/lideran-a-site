// Testes locais do Worker: D1 simulado com SQLite real (node:sqlite)
// rodando a migration de verdade, e R2 falso em memória. Sem rede.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker, { proximaTerca, modoDoEndereco, apiPermitidaNoModo } from "../src/index.js";

const MIGRATION = ["0001_init.sql", "0002_prover.sql", "0003_reembolso_fotos.sql", "0004_eventos_inscricoes.sql", "0005_usuarios.sql", "0006_ministerios.sql", "0007_organograma_foto.sql"]
  .map((f) => readFileSync(new URL("../migrations/" + f, import.meta.url), "utf8"))
  .join("\n");

class FakeD1 {
  constructor() {
    this.db = new DatabaseSync(":memory:");
    this.db.exec(MIGRATION);
  }
  prepare(sql) {
    const stmt = this.db.prepare(sql);
    const binds = { valores: [] };
    return {
      bind(...v) { binds.valores = v.map((x) => (x instanceof Uint8Array ? Buffer.from(x) : x)); return this; },
      async first() { return stmt.get(...binds.valores) ?? null; },
      async all() { return { results: stmt.all(...binds.valores) }; },
      async run() {
        const r = stmt.run(...binds.valores);
        return { meta: { last_row_id: Number(r.lastInsertRowid) } };
      },
    };
  }
}

class FakeR2 {
  constructor() { this.objetos = new Map(); }
  async put(chave, bytes) { this.objetos.set(chave, new Uint8Array(bytes)); }
  async delete(chave) { this.objetos.delete(chave); }
  async get(chave, opcoes) {
    const dados = this.objetos.get(chave);
    if (!dados) return null;
    const { offset = 0, length = dados.length } = opcoes?.range ?? {};
    return { body: dados.slice(offset, offset + length) };
  }
}

const SENHA = "senha-de-teste";
const SENHA_SECRETARIA = "senha-secretaria-teste";
const SENHA_MIDIAS = "senha-midias-teste";
function ambiente({ comR2 = true } = {}) {
  const env = { DB: new FakeD1(), ADMIN_PASSWORD: SENHA,
    SECRETARIA_PASSWORD: SENHA_SECRETARIA, MIDIAS_PASSWORD: SENHA_MIDIAS };
  if (comR2) env.ARQUIVOS = new FakeR2();
  return env;
}
const chamar = (env, caminho, opcoes = {}) =>
  worker.fetch(new Request("https://lideranca.familiapenha.com.br" + caminho, opcoes), env);
const postJson = (env, caminho, dados, headers = {}) =>
  chamar(env, caminho, { method: "POST", headers: { "Content-Type": "application/json", ...headers },
                         body: JSON.stringify(dados) });
const admin = { "x-admin-user": "andre", "x-admin-password": SENHA };
// Endereço dos membros (v26): inscrição pública mora aqui.
const chamarApp = (env, caminho, opcoes = {}) =>
  worker.fetch(new Request("https://aplicativo.familiapenha.com.br" + caminho, opcoes), env);
const postJsonApp = (env, caminho, dados, headers = {}) =>
  chamarApp(env, caminho, { method: "POST", headers: { "Content-Type": "application/json", ...headers },
                         body: JSON.stringify(dados) });

const FOTO = "data:image/jpeg;base64," + Buffer.from("foto-jpeg-falsa").toString("base64");
const REEMBOLSO = { data: "2026-12-28", ministerio: "Louvor", tipo: "Alimentação",
  valor: 123.45, obs: "Lanche", responsavel: "Pessoa Teste", pix: "teste@exemplo.com", foto: FOTO };

test("listas vêm da migration com 15 ministérios e 5 tipos", async () => {
  const r = await chamar(ambiente(), "/api/listas");
  assert.equal(r.status, 200);
  const listas = await r.json();
  assert.equal(listas.ministerios.length, 15);
  assert.equal(listas.tipos.length, 5);
  assert.ok(listas.ministerios.includes("Intercessão"));
});

test("reembolso válido grava, guarda a foto no R2 e promete a terça seguinte", async () => {
  const env = ambiente();
  const r = await postJson(env, "/api/reembolsos", REEMBOLSO);
  assert.equal(r.status, 201);
  const corpo = await r.json();
  assert.equal(corpo.pagamento, proximaTerca());
  assert.equal(env.ARQUIVOS.objetos.size, 1);
  const lista = await (await chamar(env, "/api/admin/reembolsos", { headers: admin })).json();
  assert.equal(lista.length, 1);
  assert.equal(lista[0].chave_pix, "teste@exemplo.com");
  const foto = await chamar(env, lista[0].foto_url, { headers: admin });
  assert.equal(foto.status, 200);
  assert.equal(await foto.text(), "foto-jpeg-falsa");
});

test("reembolso inválido é recusado (ministério fora da lista, sem foto, valor zero)", async () => {
  const env = ambiente();
  for (const dados of [
    { ...REEMBOLSO, ministerio: "Inexistente" },
    { ...REEMBOLSO, foto: "" },
    { ...REEMBOLSO, valor: 0 },
    { ...REEMBOLSO, pix: "" },
  ]) {
    const r = await postJson(env, "/api/reembolsos", dados);
    assert.equal(r.status, 422);
  }
});

test("sem R2, a foto fica em partes no D1 e volta inteira", async () => {
  const env = ambiente({ comR2: false });
  const grande = Buffer.alloc(2_500_000, 7); // maior que uma parte e que o limite de 2 MB/linha
  const r = await postJson(env, "/api/reembolsos",
    { ...REEMBOLSO, foto: "data:image/jpeg;base64," + grande.toString("base64") });
  assert.equal(r.status, 201);
  const lista = await (await chamar(env, "/api/admin/reembolsos", { headers: admin })).json();
  const foto = await chamar(env, lista[0].foto_url, { headers: admin });
  const bytes = new Uint8Array(await foto.arrayBuffer());
  assert.equal(bytes.length, grande.length);
  assert.ok(bytes.every((b) => b === 7));
});

test("ata de domingo completa soma infantil e devolve o total", async () => {
  const env = ambiente();
  const r = await postJson(env, "/api/frequencia", {
    aData: "2026-12-27", culto: "Culto da Família - Domingo", inicio: "10:00",
    termino: "12:00", pregador: "Líder Teste", respAta: "Secretaria Teste",
    min0: 2, cri0: 5, min5: 1, cri5: 10, adultos: 100, visitantes: 7,
    pastores: 3, adolescentes: 12, ocorrencias: "",
  });
  assert.equal(r.status, 201);
  assert.equal((await r.json()).total, 100 + 7 + 3 + 12 + 3 + 15);
});

test("ata de outra atividade ignora campos de domingo; Pequena Família exige Casa", async () => {
  const env = ambiente();
  const ok = await postJson(env, "/api/frequencia", {
    aData: "2026-12-30", culto: "Culto da Fé - Quarta", pregador: "Líder Teste",
    respAta: "Secretaria Teste", adultos: 40, visitantes: 2, pastores: 99, cri0: 99,
  });
  assert.equal((await ok.json()).total, 42);
  const semCasa = await postJson(env, "/api/frequencia", {
    aData: "2026-12-29", culto: "Pequena Família", respAta: "Secretaria Teste", adultos: 8,
  });
  assert.equal(semCasa.status, 422);
  const semHorario = await postJson(env, "/api/frequencia", {
    aData: "2026-12-27", culto: "Culto da Família - Domingo", respAta: "Secretaria Teste",
  });
  assert.equal(semHorario.status, 422);
});

async function subirEdicao(env, numero, tamanho = 100, headers = admin) {
  const form = new FormData();
  form.set("numero", String(numero));
  form.set("nome", `${numero} edição - teste`);
  for (const tipo of ["informacoes", "reciclagem", "oracao"]) {
    form.set(tipo, new File([new Uint8Array(tamanho).fill(numero)], `${tipo}.ogg`, { type: "audio/ogg" }));
  }
  return chamar(env, "/api/admin/front/edicoes", { method: "POST", headers, body: form });
}

async function login(env, usuario, senha) {
  const r = await postJson(env, "/api/admin/login", { usuario, senha });
  const corpo = await r.json().catch(() => ({}));
  const cookie = r.headers.get("Set-Cookie")?.split(";")[0];
  return { status: r.status, corpo, headers: cookie ? { Cookie: cookie } : {} };
}

test("NO FRONT: edições da maior para a menor, 3 áudios com streaming por Range", async () => {
  const env = ambiente();
  assert.equal((await subirEdicao(env, 29)).status, 201);
  assert.equal((await subirEdicao(env, 31)).status, 201);
  const edicoes = await (await chamar(env, "/api/front/edicoes")).json();
  assert.deepEqual(edicoes.map((e) => e.numero), [31, 29]);
  const audios = await (await chamar(env, `/api/front/edicoes/${edicoes[0].id}/audios`)).json();
  assert.equal(audios.length, 3);
  assert.ok(audios.every((a) => a.url));
  const parcial = await chamar(env, audios[0].url, { headers: { Range: "bytes=10-19" } });
  assert.equal(parcial.status, 206);
  assert.equal(parcial.headers.get("Content-Range"), "bytes 10-19/100");
  assert.equal((await parcial.arrayBuffer()).byteLength, 10);
});

test("admin sem senha ou com senha errada não acessa nada", async () => {
  const env = ambiente();
  for (const caminho of ["/api/admin/reembolsos", "/api/admin/export/reembolsos.csv",
                         "/api/admin/export/frequencia.csv", "/api/admin/listas"]) {
    assert.equal((await chamar(env, caminho)).status, 401, caminho);
    assert.equal((await chamar(env, caminho, { headers: { "x-admin-user": "andre", "x-admin-password": "errada" } })).status, 401, caminho);
    // Senha sozinha, sem usuário, não identifica perfil nenhum
    assert.equal((await chamar(env, caminho, { headers: { "x-admin-password": SENHA } })).status, 401, caminho);
  }
  const loginRuim = await postJson(env, "/api/admin/login", { usuario: "andre", senha: "errada" });
  assert.equal(loginRuim.status, 401);
  assert.equal((await loginRuim.json()).erro, "Usuário ou senha incorretos.");
  const login = await postJson(env, "/api/admin/login", { usuario: "andre", senha: SENHA });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("Set-Cookie").split(";")[0];
  assert.equal((await chamar(env, "/api/admin/reembolsos", { headers: { Cookie: cookie } })).status, 200);
});

test("admin exporta CSV e edita as listas", async () => {
  const env = ambiente();
  await postJson(env, "/api/reembolsos", REEMBOLSO);
  const csv = await (await chamar(env, "/api/admin/export/reembolsos.csv", { headers: admin })).text();
  assert.ok(csv.includes("Chave PIX"));
  assert.ok(csv.includes("123,45"));
  const listas = await chamar(env, "/api/admin/listas", {
    method: "PUT", headers: { "Content-Type": "application/json", ...admin },
    body: JSON.stringify({ ministerios: ["Louvor", "Novo Ministério"], tipos: ["Alimentação"] }),
  });
  assert.deepEqual((await listas.json()).ministerios, ["Louvor", "Novo Ministério"]);
  const recusado = await postJson(env, "/api/reembolsos", { ...REEMBOLSO, ministerio: "Casais" });
  assert.equal(recusado.status, 422);
});

test("terça-feira seguinte: quem envia na terça fica para a outra semana", () => {
  // 2026-12-29 é terça-feira; 2026-12-28 é segunda (horário de São Paulo)
  assert.equal(proximaTerca(new Date("2026-12-28T15:00:00Z")), "2026-12-29");
  assert.equal(proximaTerca(new Date("2026-12-29T15:00:00Z")), "2027-01-05");
  assert.equal(proximaTerca(new Date("2026-12-27T15:00:00Z")), "2026-12-29");
});

test("login com usuário e senha identifica os 3 perfis e a sessão devolve os acessos", async () => {
  const env = ambiente();
  const casos = [
    ["andre", SENHA, "geral", ["reembolsos", "inscricoes", "frequencia", "listas", "front", "ministerios", "prover", "usuarios"]],
    ["cleide", SENHA_SECRETARIA, "secretaria", ["reembolsos", "inscricoes"]],
    ["sidao", SENHA_MIDIAS, "midias", ["front"]],
  ];
  for (const [usuario, senha, perfil, acessos] of casos) {
    const { status, corpo, headers } = await login(env, usuario, senha);
    assert.equal(status, 200, perfil);
    assert.equal(corpo.perfil, perfil);
    assert.equal(corpo.usuario, usuario);
    assert.deepEqual(corpo.acessos, acessos);
    const sessao = await (await chamar(env, "/api/admin/sessao", { headers })).json();
    assert.equal(sessao.perfil, perfil);
    // Headers x-admin-user + x-admin-password também resolvem o perfil
    const porHeader = await (await chamar(env, "/api/admin/sessao",
      { headers: { "x-admin-user": usuario, "x-admin-password": senha } })).json();
    assert.equal(porHeader.perfil, perfil);
  }
});

test("usuário aceita maiúsculas, espaços e acento; desconhecido é 401 genérico", async () => {
  const env = ambiente();
  assert.equal((await login(env, " André ", SENHA)).corpo.perfil, "geral");
  assert.equal((await login(env, "CLEIDE", SENHA_SECRETARIA)).corpo.perfil, "secretaria");
  assert.equal((await login(env, "sidão", SENHA_MIDIAS)).corpo.perfil, "midias");
  for (const [usuario, senha] of [["ninguem", SENHA], ["", SENHA], [undefined, SENHA],
                                  ["andre", ""], ["andre", undefined]]) {
    const r = await login(env, usuario, senha);
    assert.equal(r.status, 401, String(usuario));
    assert.equal(r.corpo.erro, "Usuário ou senha incorretos.");
  }
});

test("secretária acessa reembolsos e inscrições; resto é 403", async () => {
  const env = ambiente();
  await postJson(env, "/api/reembolsos", REEMBOLSO);
  const { headers } = await login(env, "cleide", SENHA_SECRETARIA);
  const lista = await chamar(env, "/api/admin/reembolsos", { headers });
  assert.equal(lista.status, 200);
  const [reembolso] = await lista.json();
  assert.equal((await chamar(env, reembolso.foto_url, { headers })).status, 200);
  assert.equal((await chamar(env, "/api/admin/export/reembolsos.csv", { headers })).status, 200);
  assert.equal((await chamar(env, "/api/admin/inscricoes", { headers })).status, 200);
  assert.equal((await chamar(env, "/api/admin/export/inscricoes.csv", { headers })).status, 200);
  for (const caminho of ["/api/admin/export/frequencia.csv", "/api/admin/listas",
                         "/api/admin/front/edicoes", "/api/admin/eventos"]) {
    assert.equal((await chamar(env, caminho, { headers })).status, 403, caminho);
  }
  const salvar = await chamar(env, "/api/admin/listas", {
    method: "PUT", headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ ministerios: ["Louvor"], tipos: ["Alimentação"] }),
  });
  assert.equal(salvar.status, 403);
  assert.equal((await subirEdicao(env, 32, 100, headers)).status, 403);
});

test("mídias só sobe NO FRONT; reembolsos/Pix/listas/frequência são 403", async () => {
  const env = ambiente();
  await postJson(env, "/api/reembolsos", REEMBOLSO);
  const { headers } = await login(env, "sidao", SENHA_MIDIAS);
  assert.equal((await subirEdicao(env, 32, 100, headers)).status, 201);
  const edicoes = await chamar(env, "/api/admin/front/edicoes", { headers });
  assert.equal(edicoes.status, 200);
  assert.deepEqual((await edicoes.json()).map((e) => e.numero), [32]);
  const [reembolso] = await (await chamar(env, "/api/admin/reembolsos",
    { headers: admin })).json();
  for (const caminho of ["/api/admin/reembolsos", reembolso.foto_url,
                         "/api/admin/export/reembolsos.csv",
                         "/api/admin/export/frequencia.csv", "/api/admin/listas",
                         "/api/admin/inscricoes", "/api/admin/export/inscricoes.csv",
                         "/api/admin/eventos"]) {
    assert.equal((await chamar(env, caminho, { headers })).status, 403, caminho);
  }
  const salvar = await chamar(env, "/api/admin/listas", {
    method: "PUT", headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ ministerios: ["Louvor"], tipos: ["Alimentação"] }),
  });
  assert.equal(salvar.status, 403);
});

test("geral acessa tudo", async () => {
  const env = ambiente();
  await postJson(env, "/api/reembolsos", REEMBOLSO);
  const { headers } = await login(env, "andre", SENHA);
  for (const caminho of ["/api/admin/reembolsos", "/api/admin/export/reembolsos.csv",
                         "/api/admin/export/frequencia.csv", "/api/admin/listas",
                         "/api/admin/front/edicoes", "/api/admin/inscricoes",
                         "/api/admin/export/inscricoes.csv", "/api/admin/eventos"]) {
    assert.equal((await chamar(env, caminho, { headers })).status, 200, caminho);
  }
  assert.equal((await subirEdicao(env, 33, 100, headers)).status, 201);
});

test("perfil sem secret não entra, sem quebrar os demais", async () => {
  const env = ambiente();
  delete env.MIDIAS_PASSWORD;
  assert.equal((await login(env, "sidao", SENHA_MIDIAS)).status, 401);
  assert.equal((await login(env, "cleide", SENHA_SECRETARIA)).status, 200);
  assert.equal((await login(env, "andre", SENHA)).status, 200);

  const semGeral = ambiente();
  delete semGeral.ADMIN_PASSWORD;
  assert.equal((await login(semGeral, "andre", SENHA)).status, 401);
  assert.equal((await login(semGeral, "cleide", SENHA_SECRETARIA)).status, 200);

  const semNenhum = ambiente();
  delete semNenhum.ADMIN_PASSWORD;
  delete semNenhum.SECRETARIA_PASSWORD;
  delete semNenhum.MIDIAS_PASSWORD;
  assert.equal((await login(semNenhum, "andre", SENHA)).status, 503);
  assert.equal((await chamar(semNenhum, "/api/admin/reembolsos")).status, 503);
});

test("senhas iguais entre perfis: cada usuário só entra no próprio perfil", async () => {
  const env = ambiente();
  env.SECRETARIA_PASSWORD = SENHA;
  env.MIDIAS_PASSWORD = SENHA;
  assert.equal((await login(env, "andre", SENHA)).corpo.perfil, "geral");
  assert.equal((await login(env, "cleide", SENHA)).corpo.perfil, "secretaria");
  assert.equal((await login(env, "sidao", SENHA)).corpo.perfil, "midias");
  // Senha do Geral (diferente da dela) com usuário cleide é recusada
  const env2 = ambiente();
  const recusado = await login(env2, "cleide", SENHA);
  assert.equal(recusado.status, 401);
  assert.equal(recusado.corpo.erro, "Usuário ou senha incorretos.");
  assert.equal((await login(env2, "sidao", SENHA_SECRETARIA)).status, 401);
  assert.equal((await login(env2, "andre", SENHA_MIDIAS)).status, 401);

  const { headers } = await login(ambiente(), "cleide", SENHA_SECRETARIA);
  // Trocar o payload da sessão (secretaria -> geral) invalida a assinatura
  const payloadGeral = Buffer.from(JSON.stringify({ tipo: "perfil", perfil: "geral" }))
    .toString("base64url");
  const adulterado = headers.Cookie.replace(/=v2\.[^.]+\./, `=v2.${payloadGeral}.`);
  assert.notEqual(adulterado, headers.Cookie);
  assert.equal((await chamar(ambiente(), "/api/admin/reembolsos",
    { headers: { Cookie: adulterado } })).status, 401);
});

// ---------- botão "Enviar ao PROVER" (versão 12) ----------
async function criarReembolso(env, dados = REEMBOLSO) {
  const r = await postJson(env, "/api/reembolsos", dados);
  assert.equal(r.status, 201);
  return (await r.json()).id;
}
const enfileirar = (env, id, headers) =>
  chamar(env, `/api/admin/reembolsos/${id}/prover`, { method: "POST", headers });

test("PROVER: reembolso novo nasce pendente, com centro de custos do ministério", async () => {
  const env = ambiente();
  const id = await criarReembolso(env); // Louvor
  const [r] = await (await chamar(env, "/api/admin/reembolsos", { headers: admin })).json();
  assert.equal(r.id, id);
  assert.equal(r.prover.status, "pendente");
  assert.equal(r.prover.centro_custos, "Louvor");
  const id2 = await criarReembolso(env, { ...REEMBOLSO, ministerio: "Diaconia" });
  const lista = await (await chamar(env, "/api/admin/reembolsos", { headers: admin })).json();
  assert.equal(lista.find((x) => x.id === id2).prover.centro_custos, null);
});

test("PROVER: Geral e Secretária enfileiram; segundo clique não duplica", async () => {
  const env = ambiente();
  const id = await criarReembolso(env);
  const secretaria = (await login(env, "cleide", SENHA_SECRETARIA)).headers;
  const primeira = await enfileirar(env, id, secretaria);
  assert.equal(primeira.status, 200);
  const estado1 = (await primeira.json()).prover;
  assert.equal(estado1.status, "fila");
  assert.ok(estado1.solicitado_em);
  const segunda = await enfileirar(env, id, admin);
  const estado2 = (await segunda.json()).prover;
  assert.equal(estado2.status, "fila");
  assert.equal(estado2.solicitado_em, estado1.solicitado_em);
  const fila = await (await chamar(env, "/api/admin/prover/fila", { headers: admin })).json();
  assert.equal(fila.length, 1);
  assert.equal(fila[0].id, id);
  assert.ok(fila[0].foto_url);
});

test("PROVER: Mídias não enfileira nem vê a fila (403); sem senha é 401", async () => {
  const env = ambiente();
  const id = await criarReembolso(env);
  const midias = (await login(env, "sidao", SENHA_MIDIAS)).headers;
  assert.equal((await enfileirar(env, id, midias)).status, 403);
  assert.equal((await chamar(env, "/api/admin/prover/fila", { headers: midias })).status, 403);
  assert.equal((await enfileirar(env, id, {})).status, 401);
  // Secretária enfileira, mas fila e resultado são só do Geral
  const secretaria = (await login(env, "cleide", SENHA_SECRETARIA)).headers;
  assert.equal((await enfileirar(env, id, secretaria)).status, 200);
  assert.equal((await chamar(env, "/api/admin/prover/fila", { headers: secretaria })).status, 403);
  const resultado = await postJson(env, `/api/admin/reembolsos/${id}/prover/resultado`,
    { resultado: "enviado" }, secretaria);
  assert.equal(resultado.status, 403);
});

test("PROVER: Geral marca enviado com referência; listagem reflete e não reenfileira", async () => {
  const env = ambiente();
  const id = await criarReembolso(env);
  await enfileirar(env, id, admin);
  const r = await postJson(env, `/api/admin/reembolsos/${id}/prover/resultado`,
    { resultado: "enviado", referencia: "SOL-123" }, admin);
  assert.equal(r.status, 200);
  const prover = (await r.json()).prover;
  assert.equal(prover.status, "enviado");
  assert.ok(prover.enviado_em);
  assert.equal(prover.referencia, "SOL-123");
  const [listado] = await (await chamar(env, "/api/admin/reembolsos", { headers: admin })).json();
  assert.equal(listado.prover.status, "enviado");
  assert.equal(listado.prover.referencia, "SOL-123");
  const deNovo = await enfileirar(env, id, admin);
  assert.equal((await deNovo.json()).prover.status, "enviado");
  const fila = await (await chamar(env, "/api/admin/prover/fila", { headers: admin })).json();
  assert.equal(fila.length, 0);
});

test("PROVER: erro fica registrado e permite tentar de novo", async () => {
  const env = ambiente();
  const id = await criarReembolso(env);
  // Marcar resultado sem estar na fila é recusado
  const foraDaFila = await postJson(env, `/api/admin/reembolsos/${id}/prover/resultado`,
    { resultado: "enviado" }, admin);
  assert.equal(foraDaFila.status, 422);
  await enfileirar(env, id, admin);
  const r = await postJson(env, `/api/admin/reembolsos/${id}/prover/resultado`,
    { resultado: "erro", erro: "PROVER fora do ar" }, admin);
  const prover = (await r.json()).prover;
  assert.equal(prover.status, "erro");
  assert.equal(prover.erro, "PROVER fora do ar");
  const retry = await (await enfileirar(env, id, admin)).json();
  assert.equal(retry.prover.status, "fila");
  assert.equal(retry.prover.erro, "");
});

// ---------- botão "Sair" (logout do painel) ----------
test("logout limpa o cookie e a sessão antiga não autoriza mais", async () => {
  const env = ambiente();
  for (const [usuario, senha] of [["andre", SENHA], ["cleide", SENHA_SECRETARIA],
                                   ["sidao", SENHA_MIDIAS]]) {
    const { headers } = await login(env, usuario, senha);
    assert.equal((await chamar(env, "/api/admin/sessao", { headers })).status, 200);
    const sair = await chamar(env, "/api/admin/logout", { method: "POST", headers });
    assert.equal(sair.status, 200);
    assert.equal((await sair.json()).ok, true);
    const limpo = sair.headers.get("Set-Cookie");
    assert.match(limpo, /^lideranca_admin=;/);
    assert.match(limpo, /Max-Age=0/);
    assert.match(limpo, /HttpOnly/);
    assert.match(limpo, /Secure/);
    assert.match(limpo, /SameSite=Lax/);
    assert.match(limpo, /Path=\//);
    // Com o cookie limpo (como o navegador passa a mandar), não autoriza
    const cookieLimpo = limpo.split(";")[0];
    assert.equal((await chamar(env, "/api/admin/sessao",
      { headers: { Cookie: cookieLimpo } })).status, 401);
    assert.equal((await chamar(env, "/api/admin/reembolsos",
      { headers: { Cookie: cookieLimpo } })).status, 401);
  }
});

test("logout sem sessão (ou com cookie inválido) não quebra", async () => {
  const env = ambiente();
  for (const headers of [{}, { Cookie: "lideranca_admin=lixo" },
                         { Cookie: "lideranca_admin=geral.1.assinaturaerrada" }]) {
    const sair = await chamar(env, "/api/admin/logout", { method: "POST", headers });
    assert.equal(sair.status, 200);
    assert.match(sair.headers.get("Set-Cookie"), /Max-Age=0/);
  }
  // E continua dando para entrar depois
  assert.equal((await login(env, "andre", SENHA)).status, 200);
});

// ---------- edição de reembolso no painel (versão 17) ----------
const EDITADO = { data: "2026-12-27", ministerio: "Casais", tipo: "Outros",
  valor: 55.9, obs: "Corrigido", responsavel: "Outra Pessoa", pix: "outra@exemplo.com" };
const editar = (env, id, dados, headers, metodo = "PUT") =>
  chamar(env, `/api/admin/reembolsos/${id}`, {
    method: metodo, headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(dados),
  });
const buscar = async (env, id) =>
  (await (await chamar(env, "/api/admin/reembolsos", { headers: admin })).json())
    .find((r) => r.id === id);

test("editar: Secretária e Geral corrigem os dados; foto não muda", async () => {
  const env = ambiente();
  const id = await criarReembolso(env);
  const fotoAntes = (await buscar(env, id)).foto_chave;
  const secretaria = (await login(env, "cleide", SENHA_SECRETARIA)).headers;
  const r = await editar(env, id, EDITADO, secretaria);
  assert.equal(r.status, 200);
  const corpo = await r.json();
  assert.equal(corpo.reembolso.ministerio, "Casais");
  assert.equal(corpo.reembolso.valor, 55.9);
  assert.equal(corpo.reembolso.chave_pix, "outra@exemplo.com");
  assert.equal(corpo.prover.status, "pendente");
  const depois = await buscar(env, id);
  assert.equal(depois.data_despesa, "2026-12-27");
  assert.equal(depois.tipo, "Outros");
  assert.equal(depois.responsavel, "Outra Pessoa");
  assert.equal(depois.observacoes, "Corrigido");
  assert.equal(depois.foto_chave, fotoAntes);
  // Geral também edita (PATCH), aceitando nomes das colunas e valor com vírgula
  const r2 = await editar(env, id, {
    data_despesa: "2026-12-26", ministerio: "Louvor", tipo: "Alimentação",
    valor: "1.234,56", observacoes: "", responsavel: "Pessoa Teste",
    chave_pix: "teste@exemplo.com",
  }, admin, "PATCH");
  assert.equal(r2.status, 200);
  assert.equal((await buscar(env, id)).valor, 1234.56);
});

test("editar: Mídias é 403 e sem sessão é 401", async () => {
  const env = ambiente();
  const id = await criarReembolso(env);
  const midias = (await login(env, "sidao", SENHA_MIDIAS)).headers;
  assert.equal((await editar(env, id, EDITADO, midias)).status, 403);
  assert.equal((await editar(env, id, EDITADO, midias, "PATCH")).status, 403);
  assert.equal((await editar(env, id, EDITADO, {})).status, 401);
  assert.equal((await buscar(env, id)).ministerio, "Louvor");
});

test("editar: validação recusa valor inválido, ministério/tipo fora da lista e Pix vazio", async () => {
  const env = ambiente();
  const id = await criarReembolso(env);
  const secretaria = (await login(env, "cleide", SENHA_SECRETARIA)).headers;
  for (const dados of [
    { ...EDITADO, valor: 0 },
    { ...EDITADO, valor: -10 },
    { ...EDITADO, valor: "abc" },
    { ...EDITADO, ministerio: "Inexistente" },
    { ...EDITADO, tipo: "Inexistente" },
    { ...EDITADO, pix: "" },
    { ...EDITADO, responsavel: "" },
    { ...EDITADO, data: "28/12/2026" },
  ]) {
    const r = await editar(env, id, dados, secretaria);
    assert.equal(r.status, 422, JSON.stringify(dados));
    assert.ok((await r.json()).erro);
  }
  const depois = await buscar(env, id);
  assert.equal(depois.ministerio, "Louvor");
  assert.equal(depois.valor, 123.45);
});

test("editar: salvar e enviar após erro enfileira de novo e limpa o erro", async () => {
  const env = ambiente();
  const id = await criarReembolso(env, { ...REEMBOLSO, ministerio: "Outros" });
  await enfileirar(env, id, admin);
  await postJson(env, `/api/admin/reembolsos/${id}/prover/resultado`,
    { resultado: "erro", erro: "Centro de custos não definido para o ministério Outros" }, admin);
  assert.equal((await buscar(env, id)).prover.status, "erro");
  const secretaria = (await login(env, "cleide", SENHA_SECRETARIA)).headers;
  // Salvar sem enviar: volta a pendente, erro limpo, pronto para reenviar
  const salvo = await editar(env, id, { ...EDITADO, ministerio: "Casais" }, secretaria);
  assert.equal((await salvo.json()).prover.status, "pendente");
  assert.equal((await buscar(env, id)).prover.erro, "");
  // Erra de novo e agora salva já enviando: entra na fila com dados novos
  await enfileirar(env, id, secretaria);
  await postJson(env, `/api/admin/reembolsos/${id}/prover/resultado`,
    { resultado: "erro", erro: "Pix inválida" }, admin);
  const reenviado = await editar(env, id,
    { ...EDITADO, ministerio: "Casais", enviar_prover: true }, secretaria);
  assert.equal(reenviado.status, 200);
  const prover = (await reenviado.json()).prover;
  assert.equal(prover.status, "fila");
  assert.equal(prover.erro, "");
  assert.ok(prover.solicitado_em);
  assert.equal(prover.centro_custos, "Casais");
  const fila = await (await chamar(env, "/api/admin/prover/fila", { headers: admin })).json();
  assert.equal(fila.length, 1);
  assert.equal(fila[0].ministerio, "Casais");
});

test("editar: item já enviado é bloqueado (409); item na fila mantém a fila", async () => {
  const env = ambiente();
  const id = await criarReembolso(env);
  await enfileirar(env, id, admin);
  const naFila = await buscar(env, id);
  const editadoNaFila = await editar(env, id, EDITADO, admin);
  assert.equal(editadoNaFila.status, 200);
  const proverFila = (await editadoNaFila.json()).prover;
  assert.equal(proverFila.status, "fila");
  assert.equal(proverFila.solicitado_em, naFila.prover.solicitado_em);
  await postJson(env, `/api/admin/reembolsos/${id}/prover/resultado`,
    { resultado: "enviado", referencia: "SOL-9" }, admin);
  const secretaria = (await login(env, "cleide", SENHA_SECRETARIA)).headers;
  for (const headers of [admin, secretaria]) {
    const r = await editar(env, id, { ...EDITADO, valor: 999 }, headers);
    assert.equal(r.status, 409);
    assert.match((await r.json()).erro, /já foi enviado ao PROVER/);
  }
  const depois = await buscar(env, id);
  assert.equal(depois.valor, EDITADO.valor);
  assert.equal(depois.prover.status, "enviado");
  assert.equal(depois.prover.referencia, "SOL-9");
});

// ---------- envio em lote ao PROVER (versão 21) ----------
const enfileirarLote = (env, ids, headers) =>
  postJson(env, "/api/admin/reembolsos/prover/lote", { ids }, headers);

test("PROVER lote: Secretária enfileira vários de uma vez; fila/enviado/inexistente são ignorados com motivo", async () => {
  const env = ambiente();
  const pendente = await criarReembolso(env);
  const comErro = await criarReembolso(env, { ...REEMBOLSO, responsavel: "Erro Exemplo" });
  const naFila = await criarReembolso(env, { ...REEMBOLSO, responsavel: "Fila Exemplo" });
  const enviado = await criarReembolso(env, { ...REEMBOLSO, responsavel: "Enviado Exemplo" });
  await enfileirar(env, comErro, admin);
  await postJson(env, `/api/admin/reembolsos/${comErro}/prover/resultado`,
    { resultado: "erro", erro: "PROVER fora do ar" }, admin);
  await enfileirar(env, naFila, admin);
  const solicitadoFila = (await buscar(env, naFila)).prover.solicitado_em;
  await enfileirar(env, enviado, admin);
  await postJson(env, `/api/admin/reembolsos/${enviado}/prover/resultado`,
    { resultado: "enviado", referencia: "SOL-77" }, admin);

  const secretaria = (await login(env, "cleide", SENHA_SECRETARIA)).headers;
  // Id repetido conta uma vez só
  const r = await enfileirarLote(env,
    [pendente, comErro, naFila, enviado, 999999, pendente], secretaria);
  assert.equal(r.status, 200);
  const corpo = await r.json();
  assert.deepEqual(corpo.enfileirados, [pendente, comErro]);
  assert.equal(corpo.total_enfileirados, 2);
  assert.equal(corpo.total_ignorados, 3);
  assert.deepEqual(corpo.ignorados, [
    { id: naFila, motivo: "já está na fila" },
    { id: enviado, motivo: "já enviado ao PROVER" },
    { id: 999999, motivo: "não encontrado" },
  ]);
  assert.equal((await buscar(env, pendente)).prover.status, "fila");
  const erroDepois = (await buscar(env, comErro)).prover;
  assert.equal(erroDepois.status, "fila");
  assert.equal(erroDepois.erro, "");
  // Quem já estava na fila/enviado não muda (idempotente, sem duplicar)
  assert.equal((await buscar(env, naFila)).prover.solicitado_em, solicitadoFila);
  assert.equal((await buscar(env, enviado)).prover.referencia, "SOL-77");
  const fila = await (await chamar(env, "/api/admin/prover/fila", { headers: admin })).json();
  assert.equal(fila.length, 3);
  // Reenviar o mesmo lote: tudo ignorado, nada duplica
  const deNovo = await (await enfileirarLote(env, [pendente, comErro], admin)).json();
  assert.equal(deNovo.total_enfileirados, 0);
  assert.equal(deNovo.total_ignorados, 2);
});

test("PROVER lote: Mídias recebe 403, sem sessão 401 e lista inválida 422", async () => {
  const env = ambiente();
  const id = await criarReembolso(env);
  const midias = (await login(env, "sidao", SENHA_MIDIAS)).headers;
  assert.equal((await enfileirarLote(env, [id], midias)).status, 403);
  assert.equal((await enfileirarLote(env, [id], {})).status, 401);
  for (const ids of [[], "x", [0], [-1], [1.5], ["1"], Array(201).fill(id)])
    assert.equal((await enfileirarLote(env, ids, admin)).status, 422);
  assert.equal((await buscar(env, id)).prover.status, "pendente");
});

// ---------- várias fotos por reembolso (versão 23) ----------
const fotoDe = (texto) =>
  "data:image/jpeg;base64," + Buffer.from(texto).toString("base64");

test("reembolso com 3 fotos grava todas na ordem e o admin lista/baixa cada uma", async () => {
  const env = ambiente();
  const r = await postJson(env, "/api/reembolsos",
    { ...REEMBOLSO, foto: undefined,
      fotos: [fotoDe("parte-1"), fotoDe("parte-2"), fotoDe("parte-3")] });
  assert.equal(r.status, 201);
  assert.equal((await r.json()).fotos, 3);
  assert.equal(env.ARQUIVOS.objetos.size, 3);
  const lista = await (await chamar(env, "/api/admin/reembolsos", { headers: admin })).json();
  assert.equal(lista.length, 1);
  assert.equal(lista[0].fotos.length, 3);
  assert.equal(lista[0].foto_chave, lista[0].fotos_chaves[0]); // 1ª foto = foto_chave
  assert.equal(lista[0].foto_url, lista[0].foto_urls[0]);
  for (let i = 0; i < 3; i++) {
    const foto = await chamar(env, lista[0].foto_urls[i], { headers: admin });
    assert.equal(foto.status, 200);
    assert.equal(await foto.text(), `parte-${i + 1}`);
  }
  // Rota antiga /foto continua sendo a primeira
  const antiga = await chamar(env, `/api/admin/reembolsos/${lista[0].id}/foto`,
    { headers: admin });
  assert.equal(await antiga.text(), "parte-1");
  // Ordem inexistente é 404; Mídias não baixa foto (403)
  assert.equal((await chamar(env,
    `/api/admin/reembolsos/${lista[0].id}/fotos/4`, { headers: admin })).status, 404);
  const midias = (await login(env, "sidao", SENHA_MIDIAS)).headers;
  assert.equal((await chamar(env, lista[0].foto_urls[1],
    { headers: midias })).status, 403);
  // CSV traz as 3 chaves na coluna Foto
  const csvTexto = await (await chamar(env, "/api/admin/export/reembolsos.csv",
    { headers: admin })).text();
  for (const chave of lista[0].fotos_chaves) assert.ok(csvTexto.includes(chave));
});

test("servidor recusa mais de 5 fotos, foto inválida no meio e lista vazia", async () => {
  const env = ambiente();
  const seis = Array.from({ length: 6 }, (_, i) => fotoDe("p" + i));
  const muitas = await postJson(env, "/api/reembolsos",
    { ...REEMBOLSO, foto: undefined, fotos: seis });
  assert.equal(muitas.status, 422);
  assert.match((await muitas.json()).erro, /até 5 fotos da mesma nota/);
  const invalida = await postJson(env, "/api/reembolsos",
    { ...REEMBOLSO, foto: undefined, fotos: [fotoDe("ok"), "não-é-foto"] });
  assert.equal(invalida.status, 422);
  assert.match((await invalida.json()).erro, /foto 2/);
  const vazia = await postJson(env, "/api/reembolsos",
    { ...REEMBOLSO, foto: undefined, fotos: [] });
  assert.equal(vazia.status, 422);
  // Nada gravado nas recusas
  const lista = await (await chamar(env, "/api/admin/reembolsos", { headers: admin })).json();
  assert.equal(lista.length, 0);
});

test("reembolso antigo com 1 foto (campo foto) continua listando e baixando", async () => {
  const env = ambiente();
  // Cliente antigo: só o campo `foto`
  const r = await postJson(env, "/api/reembolsos", REEMBOLSO);
  assert.equal(r.status, 201);
  // Linha antiga/importada direto no banco, sem linha em reembolso_fotos
  env.DB.db.prepare(
    `INSERT INTO reembolsos (enviado_em, data_despesa, ministerio, tipo, valor,
       observacoes, responsavel, foto_chave, chave_pix)
     VALUES ('2026-12-01T10:00:00Z','2026-12-01','Louvor','Outros',10,'',
       'Antigo Teste', ?, 'antigo@exemplo.com')`
  ).run((await (await chamar(env, "/api/admin/reembolsos", { headers: admin })).json())[0].foto_chave);
  const lista = await (await chamar(env, "/api/admin/reembolsos", { headers: admin })).json();
  assert.equal(lista.length, 2);
  for (const item of lista) {
    assert.equal(item.fotos.length, 1);
    const foto = await chamar(env, item.foto_url, { headers: admin });
    assert.equal(foto.status, 200);
    assert.equal(await foto.text(), "foto-jpeg-falsa");
  }
  // Fila do PROVER também traz todas as fotos do item
  const id = lista[0].id;
  await chamar(env, `/api/admin/reembolsos/${id}/prover`,
    { method: "POST", headers: admin });
  const fila = await (await chamar(env, "/api/admin/prover/fila", { headers: admin })).json();
  assert.equal(fila[0].foto_urls.length, 1);
  assert.ok(fila[0].foto_url);
});

// ---------- inscrição de eventos (versão 24) ----------
const INSCRICAO = { nome: "Pessoa Teste da Silva", whatsapp: "(11) 99999-8888",
  obs: "Primeira vez", fotos: [fotoDe("comprovante-pix")] };

async function eventosPublicos(env) {
  const r = await chamarApp(env, "/api/eventos");
  assert.equal(r.status, 200);
  return r.json();
}

test("eventos públicos vêm do seed editável (3 exemplos ativos)", async () => {
  const eventos = await eventosPublicos(ambiente());
  assert.deepEqual(eventos.map((e) => e.nome),
    ["Evento de Mulheres", "Quintal Kids", "Casados para Sempre"]);
});

test("inscrição válida grava, normaliza WhatsApp e guarda o comprovante", async () => {
  const env = ambiente();
  const [evento] = await eventosPublicos(env);
  const r = await postJsonApp(env, "/api/inscricoes", { ...INSCRICAO, evento_id: evento.id });
  assert.equal(r.status, 201);
  assert.equal((await r.json()).evento, "Evento de Mulheres");
  const secretaria = (await login(env, "cleide", SENHA_SECRETARIA)).headers;
  const lista = await (await chamar(env, "/api/admin/inscricoes",
    { headers: secretaria })).json();
  assert.equal(lista.length, 1);
  assert.equal(lista[0].whatsapp, "5511999998888");
  assert.equal(lista[0].whatsapp_url, "https://wa.me/5511999998888");
  assert.equal(lista[0].evento_nome, "Evento de Mulheres");
  assert.equal(lista[0].foto_urls.length, 1);
  const foto = await chamar(env, lista[0].foto_urls[0], { headers: secretaria });
  assert.equal(foto.status, 200);
  assert.equal(await foto.text(), "comprovante-pix");
  const csvTexto = await (await chamar(env, "/api/admin/export/inscricoes.csv",
    { headers: secretaria })).text();
  assert.ok(csvTexto.includes("Pessoa Teste da Silva"));
  assert.ok(csvTexto.includes("5511999998888"));
});

test("inscrição sem comprovante entra; WhatsApp aceita 55 e fixo", async () => {
  const env = ambiente();
  const [, kids] = await eventosPublicos(env);
  for (const whatsapp of ["+55 11 98765-4321", "1133334444"]) {
    const r = await postJsonApp(env, "/api/inscricoes",
      { nome: "Outra Pessoa", whatsapp, evento_id: kids.id });
    assert.equal(r.status, 201, whatsapp);
    assert.equal((await r.json()).fotos, 0);
  }
  const lista = await (await chamar(env, "/api/admin/inscricoes",
    { headers: admin })).json();
  assert.deepEqual(lista.map((i) => i.whatsapp).sort(),
    ["551133334444", "5511987654321"]);
  assert.ok(lista.every((i) => i.foto_urls.length === 0));
});

test("inscrição inválida é recusada (WhatsApp, nome, evento, fotos demais)", async () => {
  const env = ambiente();
  const [evento] = await eventosPublicos(env);
  for (const dados of [
    { ...INSCRICAO, evento_id: evento.id, whatsapp: "999" },
    { ...INSCRICAO, evento_id: evento.id, whatsapp: "(00) 99999-8888" },
    { ...INSCRICAO, evento_id: evento.id, whatsapp: "(11) 89999-8888" },
    { ...INSCRICAO, evento_id: evento.id, nome: "" },
    { ...INSCRICAO, evento_id: 999999 },
    { ...INSCRICAO },
    { ...INSCRICAO, evento_id: evento.id,
      fotos: [fotoDe("a"), fotoDe("b"), fotoDe("c"), fotoDe("d")] },
    { ...INSCRICAO, evento_id: evento.id, fotos: ["não-é-foto"] },
  ]) {
    assert.equal((await postJsonApp(env, "/api/inscricoes", dados)).status, 422,
      JSON.stringify(dados).slice(0, 80));
  }
  const lista = await (await chamar(env, "/api/admin/inscricoes",
    { headers: admin })).json();
  assert.equal(lista.length, 0);
});

test("gerenciar eventos: Geral adiciona, renomeia e desativa; some do combo e recusa inscrição", async () => {
  const env = ambiente();
  const criado = await postJson(env, "/api/admin/eventos",
    { nome: "Retiro de Jovens" }, admin);
  assert.equal(criado.status, 201);
  const novoId = (await criado.json()).id;
  assert.ok((await eventosPublicos(env)).some((e) => e.nome === "Retiro de Jovens"));
  // Nome repetido (mesmo mudando maiúsculas) é recusado
  assert.equal((await postJson(env, "/api/admin/eventos",
    { nome: "retiro de jovens" }, admin)).status, 422);
  // Inscrição antes de desativar fica guardada com o nome da época
  assert.equal((await postJsonApp(env, "/api/inscricoes",
    { nome: "Pessoa Teste", whatsapp: "11999998888", evento_id: novoId })).status, 201);
  const patch = (dados, headers = admin) => chamar(env,
    `/api/admin/eventos/${novoId}`, { method: "PATCH",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(dados) });
  assert.equal((await patch({ nome: "Retiro Jovem 2027" })).status, 200);
  assert.equal((await patch({ ativo: false })).status, 200);
  assert.ok(!(await eventosPublicos(env)).some((e) => e.id === novoId));
  // Evento inativo recusa inscrição nova
  assert.equal((await postJsonApp(env, "/api/inscricoes",
    { nome: "Pessoa Teste", whatsapp: "11999998888", evento_id: novoId })).status, 422);
  // Inscrição antiga continua listada; admin vê o evento desativado
  const lista = await (await chamar(env, "/api/admin/inscricoes",
    { headers: admin })).json();
  assert.equal(lista.length, 1);
  assert.equal(lista[0].evento_nome, "Retiro de Jovens");
  const todos = await (await chamar(env, "/api/admin/eventos",
    { headers: admin })).json();
  const desativado = todos.find((e) => e.id === novoId);
  assert.equal(desativado.ativo, false);
  assert.equal(desativado.nome, "Retiro Jovem 2027");
  assert.equal(desativado.inscricoes, 1);
  // Reativar volta ao combo
  assert.equal((await patch({ ativo: true })).status, 200);
  assert.ok((await eventosPublicos(env)).some((e) => e.id === novoId));
});

test("inscrições: Mídias é 403 (lista, foto, CSV, eventos); sem sessão é 401", async () => {
  const env = ambiente();
  const [evento] = await eventosPublicos(env);
  await postJsonApp(env, "/api/inscricoes", { ...INSCRICAO, evento_id: evento.id });
  const [inscricao] = await (await chamar(env, "/api/admin/inscricoes",
    { headers: admin })).json();
  const midias = (await login(env, "sidao", SENHA_MIDIAS)).headers;
  for (const caminho of ["/api/admin/inscricoes", inscricao.foto_urls[0],
                         "/api/admin/export/inscricoes.csv", "/api/admin/eventos"]) {
    assert.equal((await chamar(env, caminho, { headers: midias })).status, 403, caminho);
    assert.equal((await chamar(env, caminho)).status, 401, caminho);
  }
  // Secretária vê inscrições, mas não gerencia eventos
  const secretaria = (await login(env, "cleide", SENHA_SECRETARIA)).headers;
  assert.equal((await postJson(env, "/api/admin/eventos",
    { nome: "Evento da Cleide" }, secretaria)).status, 403);
});

// ---------- gestão de usuários (versão 25) ----------
const NOVO_USUARIO = { nome: "Maria Teste", email: "Maria@Exemplo.com",
  whatsapp: "(11) 99999-1234", senha: "senha-da-maria",
  permissoes: ["reembolsos", "inscricoes"] };
const criarUsuario = (env, dados = NOVO_USUARIO, headers = admin) =>
  postJson(env, "/api/admin/usuarios", dados, headers);

test("master cria usuário; login por e-mail+senha entra só nas áreas marcadas", async () => {
  const env = ambiente();
  const criado = await criarUsuario(env);
  assert.equal(criado.status, 201);
  const { usuario } = await criado.json();
  assert.equal(usuario.email, "maria@exemplo.com"); // guardado em minúsculas
  assert.equal(usuario.whatsapp, "5511999991234");
  assert.deepEqual(usuario.permissoes, ["reembolsos", "inscricoes"]);
  assert.equal(usuario.ativo, true);
  // Hash/salt nunca vazam na API
  assert.ok(!("senha_hash" in usuario) && !("senha_salt" in usuario) && !("senha" in usuario));
  const lista = await (await chamar(env, "/api/admin/usuarios", { headers: admin })).json();
  assert.equal(lista.length, 1);
  assert.ok(!JSON.stringify(lista).includes("senha_hash"));

  const sessao = await login(env, "MARIA@exemplo.com", "senha-da-maria");
  assert.equal(sessao.status, 200);
  assert.equal(sessao.corpo.nome, "Maria Teste");
  assert.deepEqual(sessao.corpo.acessos, ["reembolsos", "inscricoes"]);
  assert.equal((await chamar(env, "/api/admin/reembolsos", { headers: sessao.headers })).status, 200);
  assert.equal((await chamar(env, "/api/admin/inscricoes", { headers: sessao.headers })).status, 200);
  // Sem permissão: 403 no servidor, não só aba escondida
  for (const caminho of ["/api/admin/listas", "/api/admin/eventos",
                         "/api/admin/front/edicoes", "/api/admin/usuarios",
                         "/api/admin/prover/fila", "/api/admin/export/frequencia.csv"]) {
    assert.equal((await chamar(env, caminho, { headers: sessao.headers })).status, 403, caminho);
  }
  // Senha errada e e-mail inexistente: 401 genérico
  assert.equal((await login(env, "maria@exemplo.com", "errada-errada")).status, 401);
  assert.equal((await login(env, "ninguem@exemplo.com", "senha-da-maria")).status, 401);
});

test("usuários: validações (e-mail duplicado/inválido, senha curta, sem permissão, WhatsApp)", async () => {
  const env = ambiente();
  assert.equal((await criarUsuario(env)).status, 201);
  assert.equal((await criarUsuario(env)).status, 422); // e-mail duplicado
  assert.equal((await criarUsuario(env,
    { ...NOVO_USUARIO, email: "outra@exemplo.com", senha: "curta" })).status, 422);
  assert.equal((await criarUsuario(env,
    { ...NOVO_USUARIO, email: "sem-arroba", senha: "senha-longa" })).status, 422);
  assert.equal((await criarUsuario(env,
    { ...NOVO_USUARIO, email: "outra@exemplo.com", permissoes: [] })).status, 422);
  assert.equal((await criarUsuario(env,
    { ...NOVO_USUARIO, email: "outra@exemplo.com", whatsapp: "123" })).status, 422);
  // Permissão desconhecida é ignorada; sobrando nenhuma, recusa
  assert.equal((await criarUsuario(env,
    { ...NOVO_USUARIO, email: "outra@exemplo.com", permissoes: ["tudo"] })).status, 422);
});

test("master edita permissões, troca senha e desativa (desativado não entra, sessão cai)", async () => {
  const env = ambiente();
  const { usuario } = await (await criarUsuario(env)).json();
  const patch = (dados) => chamar(env, `/api/admin/usuarios/${usuario.id}`, {
    method: "PATCH", headers: { "Content-Type": "application/json", ...admin },
    body: JSON.stringify(dados) });
  // Ganha NO FRONT, perde inscrições — vale na hora, mesmo com sessão aberta
  const antes = await login(env, "maria@exemplo.com", "senha-da-maria");
  assert.equal((await patch({ permissoes: ["reembolsos", "no_front"] })).status, 200);
  assert.equal((await chamar(env, "/api/admin/inscricoes", { headers: antes.headers })).status, 403);
  assert.equal((await chamar(env, "/api/admin/front/edicoes", { headers: antes.headers })).status, 200);
  // Troca de senha: antiga morre, nova entra
  assert.equal((await postJson(env, `/api/admin/usuarios/${usuario.id}/senha`,
    { senha: "nova-senha-123" }, admin)).status, 200);
  assert.equal((await login(env, "maria@exemplo.com", "senha-da-maria")).status, 401);
  const depois = await login(env, "maria@exemplo.com", "nova-senha-123");
  assert.equal(depois.status, 200);
  // Desativar: não entra de novo e a sessão aberta cai
  assert.equal((await patch({ ativo: false })).status, 200);
  assert.equal((await login(env, "maria@exemplo.com", "nova-senha-123")).status, 401);
  assert.equal((await chamar(env, "/api/admin/reembolsos", { headers: depois.headers })).status, 401);
  // Reativar volta a entrar
  assert.equal((await patch({ ativo: true })).status, 200);
  assert.equal((await login(env, "maria@exemplo.com", "nova-senha-123")).status, 200);
});

test("gestão de usuários: só master concede 'usuarios'; legado cleide/sidao segue entrando", async () => {
  const env = ambiente();
  // Legado continua funcionando na virada
  assert.equal((await login(env, "cleide", SENHA_SECRETARIA)).status, 200);
  assert.equal((await login(env, "sidao", SENHA_MIDIAS)).status, 200);
  // Cleide (legado) não gerencia usuários
  const cleide = (await login(env, "cleide", SENHA_SECRETARIA)).headers;
  assert.equal((await criarUsuario(env, NOVO_USUARIO, cleide)).status, 403);
  assert.equal((await chamar(env, "/api/admin/usuarios")).status, 401);
  // Master concede gestão a uma usuária; ela cria outros, mas NÃO concede
  // 'usuarios' nem edita quem tem gestão — isso é só do master.
  const { usuario: gestora } = await (await criarUsuario(env,
    { ...NOVO_USUARIO, permissoes: ["usuarios", "reembolsos"] })).json();
  const sessaoGestora = await login(env, "maria@exemplo.com", "senha-da-maria");
  assert.equal((await criarUsuario(env,
    { ...NOVO_USUARIO, nome: "João Teste", email: "joao@exemplo.com" },
    sessaoGestora.headers)).status, 201);
  assert.equal((await criarUsuario(env,
    { ...NOVO_USUARIO, nome: "Ana Teste", email: "ana@exemplo.com",
      permissoes: ["usuarios"] }, sessaoGestora.headers)).status, 403);
  const editarGestora = await chamar(env, `/api/admin/usuarios/${gestora.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...sessaoGestora.headers },
    body: JSON.stringify({ nome: "Maria Mudada" }) });
  assert.equal(editarGestora.status, 403);
  // Master segue entrando pelo secret, independente do banco
  assert.equal((await login(env, "andre", SENHA)).status, 200);
});

// ---------- dois endereços, um sistema (versão 26) ----------
test("modo pelo hostname: liderança × aplicativo; desconhecido é seguro e aceita ?app=", () => {
  assert.equal(modoDoEndereco("lideranca.familiapenha.com.br"), "lideranca");
  assert.equal(modoDoEndereco("aplicativo.familiapenha.com.br"), "aplicativo");
  // Parâmetro NÃO vira o modo nos domínios de produção
  assert.equal(modoDoEndereco("aplicativo.familiapenha.com.br", "?app=lideranca"), "aplicativo");
  assert.equal(modoDoEndereco("lideranca.familiapenha.com.br", "?app=aplicativo"), "lideranca");
  // Localhost/preview: seguro (membros) por padrão, ?app= para testar
  assert.equal(modoDoEndereco("localhost"), "aplicativo");
  assert.equal(modoDoEndereco("localhost", "?app=lideranca"), "lideranca");
  assert.equal(modoDoEndereco("lideran-a-site.exemplo.workers.dev"), "aplicativo");
  assert.equal(apiPermitidaNoModo("aplicativo", "/api/inscricoes"), true);
  assert.equal(apiPermitidaNoModo("aplicativo", "/api/front/edicoes"), false);
  assert.equal(apiPermitidaNoModo("aplicativo", "/api/admin/reembolsos"), false);
  assert.equal(apiPermitidaNoModo("lideranca", "/api/reembolsos"), true);
  assert.equal(apiPermitidaNoModo("lideranca", "/api/inscricoes"), false);
});

test("admin fora do aplicativo: /admin.html e /api/admin/* são 404 sem revelar o outro link", async () => {
  const env = ambiente();
  const pagina = await chamarApp(env, "/admin.html");
  assert.equal(pagina.status, 404);
  const texto = await pagina.text();
  assert.ok(texto.includes("Página não encontrada"));
  assert.ok(!texto.includes("lideranca.familiapenha.com.br"));
  assert.equal((await chamarApp(env, "/api/admin/reembolsos", { headers: admin })).status, 404);
  assert.equal((await postJsonApp(env, "/api/admin/login",
    { usuario: "andre", senha: SENHA })).status, 404);
  // No endereço da liderança o admin segue normal
  assert.equal((await chamar(env, "/api/admin/reembolsos", { headers: admin })).status, 200);
});

test("APIs públicas segregadas: membros só inscrição; liderança sem inscrição pública", async () => {
  const env = ambiente();
  // Membros: eventos + inscrição gravando no mesmo banco/admin
  const [evento] = await eventosPublicos(env);
  assert.equal((await postJsonApp(env, "/api/inscricoes",
    { ...INSCRICAO, evento_id: evento.id })).status, 201);
  const lista = await (await chamar(env, "/api/admin/inscricoes",
    { headers: admin })).json();
  assert.equal(lista.length, 1);
  // Membros não alcançam reembolso/frequência/NO FRONT/listas
  assert.equal((await postJsonApp(env, "/api/reembolsos", REEMBOLSO)).status, 404);
  assert.equal((await chamarApp(env, "/api/front/edicoes")).status, 404);
  assert.equal((await chamarApp(env, "/api/listas")).status, 404);
  // Liderança não tem inscrição pública (saiu do menu e da API)
  assert.equal((await chamar(env, "/api/eventos")).status, 404);
  assert.equal((await postJson(env, "/api/inscricoes",
    { ...INSCRICAO, evento_id: evento.id })).status, 404);
  // Health diz versão e modo de cada endereço
  const saudeApp = await (await chamarApp(env, "/health")).json();
  assert.deepEqual([saudeApp.versao, saudeApp.modo], [30, "aplicativo"]);
  const saudeLid = await (await chamar(env, "/health")).json();
  assert.deepEqual([saudeLid.versao, saudeLid.modo], [30, "lideranca"]);
});

// ---------- ministérios: organograma do governo (versão 27) ----------
test("organograma: seed com governo nomeado e ministérios da lista, sem líder ainda", async () => {
  const env = ambiente();
  const caixas = await (await chamar(env, "/api/admin/ministerios",
    { headers: admin })).json();
  const governo = caixas.filter((c) => c.tipo === "governo");
  assert.deepEqual(governo.map((c) => [c.nome, c.detalhe]), [
    ["Pr. Sidão", "Presidente"],
    ["Valério", "Vice-presidente"],
    ["André Leal", "Tesoureiro"],
  ]);
  assert.equal(caixas.filter((c) => c.tipo === "pastor").length, 0);
  const ministerios = caixas.filter((c) => c.tipo === "ministerio");
  assert.equal(ministerios.length, 13);
  assert.ok(ministerios.some((c) => c.nome === "Casais" && c.icone && c.cor));
  assert.ok(ministerios.every((c) => c.lider === "" && c.co_lider === ""));
  // Governo vem primeiro na listagem (hierarquia)
  assert.equal(caixas[0].tipo, "governo");
});

test("organograma: permissão 'ministerios' — governo entra, legado cleide/sidao é 403", async () => {
  const env = ambiente();
  // André cria o acesso do Sidney já com a caixinha Ministérios marcada
  const { usuario } = await (await criarUsuario(env,
    { nome: "Sidney Teste", email: "sidney@exemplo.com",
      whatsapp: "(11) 99999-0000", senha: "senha-do-sidney",
      permissoes: ["ministerios", "no_front"] })).json();
  assert.deepEqual(usuario.permissoes, ["ministerios", "no_front"]);
  const sidney = await login(env, "sidney@exemplo.com", "senha-do-sidney");
  assert.equal(sidney.status, 200);
  assert.ok(sidney.corpo.acessos.includes("ministerios"));
  assert.equal((await chamar(env, "/api/admin/ministerios",
    { headers: sidney.headers })).status, 200);
  // Legado NÃO ganha ministerios automaticamente; sem sessão é 401
  for (const [usuarioLegado, senha] of [["cleide", SENHA_SECRETARIA],
                                        ["sidao", SENHA_MIDIAS]]) {
    const legado = (await login(env, usuarioLegado, senha)).headers;
    assert.equal((await chamar(env, "/api/admin/ministerios",
      { headers: legado })).status, 403, usuarioLegado);
  }
  assert.equal((await chamar(env, "/api/admin/ministerios")).status, 401);
  // Usuário comum (sem a caixinha) também é 403
  await criarUsuario(env);
  const maria = (await login(env, "maria@exemplo.com", "senha-da-maria")).headers;
  assert.equal((await chamar(env, "/api/admin/ministerios",
    { headers: maria })).status, 403);
  // Só o master concede 'ministerios': gestora sem ser master não consegue
  const { usuario: gestora } = await (await criarUsuario(env,
    { ...NOVO_USUARIO, nome: "Gestora Teste", email: "gestora@exemplo.com",
      permissoes: ["usuarios"] })).json();
  const sessaoGestora = (await login(env, "gestora@exemplo.com",
    "senha-da-maria")).headers;
  assert.equal((await criarUsuario(env,
    { ...NOVO_USUARIO, nome: "Outro Teste", email: "outro@exemplo.com",
      permissoes: ["ministerios"] }, sessaoGestora)).status, 403);
  assert.ok(gestora.id);
});

test("organograma: CRUD de caixinha, reordenar e governo protegido", async () => {
  const env = ambiente();
  const listar = async () => (await chamar(env, "/api/admin/ministerios",
    { headers: admin })).json();
  // Criar pastor e ministério novo (vai para o fim do nível)
  const pastor = await postJson(env, "/api/admin/ministerios",
    { tipo: "pastor", nome: "Pr. Exemplo", detalhe: "Pastor auxiliar",
      cor: "#7e22ce", icone: "✝️", lider: "Pr. Exemplo" }, admin);
  assert.equal(pastor.status, 201);
  const caixaPastor = (await pastor.json()).caixa;
  assert.equal(caixaPastor.ordem, 1);
  // Pastor é só nome + "Pastor": detalhe forçado e sem líder/co-líder (v29)
  assert.deepEqual([caixaPastor.detalhe, caixaPastor.lider, caixaPastor.co_lider],
    ["Pastor", "", ""]);
  const novo = await postJson(env, "/api/admin/ministerios",
    { tipo: "ministerio", nome: "Infantil", cor: "#db2777", icone: "👶",
      lider: "Líder Teste", co_lider: "Co Teste" }, admin);
  assert.equal(novo.status, 201);
  const infantil = (await novo.json()).caixa;
  assert.equal(infantil.ordem, 14);
  // Validações: governo novo, nome repetido, cor fora da paleta, sem nome
  for (const dados of [
    { tipo: "governo", nome: "Outro Governo" },
    { tipo: "ministerio", nome: "casais" },
    { tipo: "ministerio", nome: "Novo", cor: "#000000" },
    { tipo: "ministerio", nome: "" },
    { tipo: "outro", nome: "Novo" },
  ]) {
    assert.equal((await postJson(env, "/api/admin/ministerios", dados, admin)).status,
      422, JSON.stringify(dados));
  }
  // Editar: preencher líder/co-líder de um ministério do seed
  const casais = (await listar()).find((c) => c.nome === "Casais");
  const editado = await chamar(env, `/api/admin/ministerios/${casais.id}`, {
    method: "PATCH", headers: { "Content-Type": "application/json", ...admin },
    body: JSON.stringify({ lider: "Casal Líder", co_lider: "Casal Co",
      cor: "#0f766e", icone: "💞" }) });
  assert.equal(editado.status, 200);
  const caixaEditada = (await editado.json()).caixa;
  assert.deepEqual([caixaEditada.lider, caixaEditada.co_lider, caixaEditada.cor],
    ["Casal Líder", "Casal Co", "#0f766e"]);
  // Reordenar o nível ministérios: Infantil vai para a frente
  const ids = (await listar()).filter((c) => c.tipo === "ministerio")
    .map((c) => c.id);
  const novaOrdem = [infantil.id, ...ids.filter((id) => id !== infantil.id)];
  const reordenado = await postJson(env, "/api/admin/ministerios/reordenar",
    { ids: novaOrdem }, admin);
  assert.equal(reordenado.status, 200);
  const depois = (await listar()).filter((c) => c.tipo === "ministerio");
  assert.equal(depois[0].nome, "Infantil");
  assert.equal(depois[0].ordem, 1);
  // Misturar níveis na reordenação é recusado
  const governo = (await listar()).find((c) => c.tipo === "governo");
  assert.equal((await postJson(env, "/api/admin/ministerios/reordenar",
    { ids: [governo.id, infantil.id] }, admin)).status, 422);
  // Remover pastor/ministério funciona; governo é protegido
  assert.equal((await chamar(env, `/api/admin/ministerios/${caixaPastor.id}`,
    { method: "DELETE", headers: admin })).status, 200);
  assert.equal((await chamar(env, `/api/admin/ministerios/${governo.id}`,
    { method: "DELETE", headers: admin })).status, 422);
  assert.equal((await chamar(env, "/api/admin/ministerios/9999",
    { method: "DELETE", headers: admin })).status, 404);
  assert.ok(!(await listar()).some((c) => c.id === caixaPastor.id));
});


test("organograma: foto em todas as caixinhas, servida só com permissão (v29)", async () => {
  const env = ambiente();
  const listar = async () => (await chamar(env, "/api/admin/ministerios",
    { headers: admin })).json();
  // Governo nasce sem foto
  const governo = (await listar()).find((c) => c.tipo === "governo");
  assert.equal(governo.foto_url, null);
  assert.equal((await chamar(env,
    `/api/admin/ministerios/${governo.id}/foto`, { headers: admin })).status, 404);
  // Colocar foto no Governo editando a caixinha
  const comFoto = await chamar(env, `/api/admin/ministerios/${governo.id}`, {
    method: "PATCH", headers: { "Content-Type": "application/json", ...admin },
    body: JSON.stringify({ foto: FOTO, lider: "Não entra" }) });
  assert.equal(comFoto.status, 200);
  const caixaFoto = (await comFoto.json()).caixa;
  assert.equal(caixaFoto.foto_url, `/api/admin/ministerios/${governo.id}/foto`);
  assert.equal(caixaFoto.lider, ""); // governo também sem líder
  const baixada = await chamar(env, caixaFoto.foto_url, { headers: admin });
  assert.equal(baixada.status, 200);
  assert.match(baixada.headers.get("content-type"), /image\/jpeg/);
  assert.equal(Buffer.from(await baixada.arrayBuffer()).toString(), "foto-jpeg-falsa");
  // Sem permissão ministerios não baixa a foto; sem sessão é 401
  const legado = (await login(env, "cleide", SENHA_SECRETARIA)).headers;
  assert.equal((await chamar(env, caixaFoto.foto_url,
    { headers: legado })).status, 403);
  assert.equal((await chamar(env, caixaFoto.foto_url)).status, 401);
  // Criar pastor já com foto e ministério já com foto
  const pastor = (await (await postJson(env, "/api/admin/ministerios",
    { tipo: "pastor", nome: "Pr. Foto", foto: FOTO,
      lider: "Não entra", co_lider: "Também não" }, admin)).json()).caixa;
  assert.deepEqual([pastor.detalhe, pastor.lider, pastor.co_lider],
    ["Pastor", "", ""]);
  assert.ok(pastor.foto_url);
  const ministerio = (await (await postJson(env, "/api/admin/ministerios",
    { tipo: "ministerio", nome: "Foto Teste", foto: FOTO,
      lider: "Líder Foto" }, admin)).json()).caixa;
  assert.ok(ministerio.foto_url);
  assert.equal(ministerio.lider, "Líder Foto");
  // Foto inválida é recusada sem gravar
  assert.equal((await postJson(env, "/api/admin/ministerios",
    { tipo: "pastor", nome: "Pr. Sem Foto", foto: "não-é-imagem" },
    admin)).status, 422);
  assert.ok(!(await listar()).some((c) => c.nome === "Pr. Sem Foto"));
  // Remover a foto do Governo apaga o arquivo e volta a 404
  const semFoto = await chamar(env, `/api/admin/ministerios/${governo.id}`, {
    method: "PATCH", headers: { "Content-Type": "application/json", ...admin },
    body: JSON.stringify({ remover_foto: true }) });
  assert.equal((await semFoto.json()).caixa.foto_url, null);
  assert.equal((await chamar(env, caixaFoto.foto_url,
    { headers: admin })).status, 404);
  assert.equal(env.ARQUIVOS.objetos.size, 2); // pastor + ministério
  // Remover caixinha com foto apaga o arquivo dela
  await chamar(env, `/api/admin/ministerios/${pastor.id}`,
    { method: "DELETE", headers: admin });
  assert.equal(env.ARQUIVOS.objetos.size, 1);
});

test("organograma: foto também no fallback D1, sem R2 (v29)", async () => {
  const env = ambiente({ comR2: false });
  const pastor = (await (await postJson(env, "/api/admin/ministerios",
    { tipo: "pastor", nome: "Pr. D1", foto: FOTO }, admin)).json()).caixa;
  const baixada = await chamar(env, pastor.foto_url, { headers: admin });
  assert.equal(baixada.status, 200);
  assert.equal(Buffer.from(await baixada.arrayBuffer()).toString(), "foto-jpeg-falsa");
});

test("robô da fila do PROVER: token próprio, alcance mínimo (v30)", async () => {
  const env = ambiente();
  env.FILA_PROVER_TOKEN = "token-robo-teste";
  const robo = { Authorization: "Bearer token-robo-teste" };
  const id = (await (await postJson(env, "/api/reembolsos", REEMBOLSO)).json()).id;

  // Sem token e com token errado: 401. Sem o secret: 503.
  assert.equal((await chamar(env, "/api/robo/prover/fila")).status, 401);
  assert.equal((await chamar(env, "/api/robo/prover/fila",
    { headers: { Authorization: "Bearer errado" } })).status, 401);
  const semSecret = ambiente();
  assert.equal((await chamar(semSecret, "/api/robo/prover/fila",
    { headers: robo })).status, 503);
  // No endereço dos membros a rota nem existe.
  assert.equal((await chamarApp(env, "/api/robo/prover/fila",
    { headers: robo })).status, 404);

  // Fora da fila: fila vazia e foto inacessível para o robô.
  assert.deepEqual(await (await chamar(env, "/api/robo/prover/fila",
    { headers: robo })).json(), []);
  assert.equal((await chamar(env,
    `/api/robo/prover/reembolsos/${id}/fotos/1`, { headers: robo })).status, 404);

  // Na fila: item enxuto, com centro de custos e foto do robô, sem
  // chave de arquivo nem campo interno.
  await postJson(env, `/api/admin/reembolsos/${id}/prover`, {}, admin);
  const fila = await (await chamar(env, "/api/robo/prover/fila",
    { headers: robo })).json();
  assert.equal(fila.length, 1);
  assert.equal(fila[0].id, id);
  assert.equal(fila[0].centro_custos, "Louvor");
  assert.equal(fila[0].chave_pix, "teste@exemplo.com");
  assert.deepEqual(fila[0].foto_urls,
    [`/api/robo/prover/reembolsos/${id}/fotos/1`]);
  assert.ok(!("foto_chave" in fila[0]) && !("prover_status" in fila[0]));
  const foto = await chamar(env, fila[0].foto_urls[0], { headers: robo });
  assert.equal(foto.status, 200);
  assert.equal(await foto.text(), "foto-jpeg-falsa");

  // Resultado pelo robô fecha o item e ele sai da fila.
  const resultado = await postJson(env,
    `/api/robo/prover/reembolsos/${id}/resultado`,
    { resultado: "enviado", referencia: "SOL-30" }, robo);
  assert.equal((await resultado.json()).prover.status, "enviado");
  assert.deepEqual(await (await chamar(env, "/api/robo/prover/fila",
    { headers: robo })).json(), []);
});
