// Testes locais do Worker: D1 simulado com SQLite real (node:sqlite)
// rodando a migration de verdade, e R2 falso em memória. Sem rede.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker, { proximaTerca } from "../src/index.js";

const MIGRATION = readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8");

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
  async get(chave, opcoes) {
    const dados = this.objetos.get(chave);
    if (!dados) return null;
    const { offset = 0, length = dados.length } = opcoes?.range ?? {};
    return { body: dados.slice(offset, offset + length) };
  }
}

const SENHA = "senha-de-teste";
function ambiente({ comR2 = true } = {}) {
  const env = { DB: new FakeD1(), ADMIN_PASSWORD: SENHA };
  if (comR2) env.ARQUIVOS = new FakeR2();
  return env;
}
const chamar = (env, caminho, opcoes = {}) =>
  worker.fetch(new Request("https://lideranca.familiapenha.com.br" + caminho, opcoes), env);
const postJson = (env, caminho, dados, headers = {}) =>
  chamar(env, caminho, { method: "POST", headers: { "Content-Type": "application/json", ...headers },
                         body: JSON.stringify(dados) });
const admin = { "x-admin-password": SENHA };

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

async function subirEdicao(env, numero, tamanho = 100) {
  const form = new FormData();
  form.set("numero", String(numero));
  form.set("nome", `${numero} edição - teste`);
  for (const tipo of ["informacoes", "reciclagem", "oracao"]) {
    form.set(tipo, new File([new Uint8Array(tamanho).fill(numero)], `${tipo}.ogg`, { type: "audio/ogg" }));
  }
  return chamar(env, "/api/admin/front/edicoes", { method: "POST", headers: admin, body: form });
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
    assert.equal((await chamar(env, caminho, { headers: { "x-admin-password": "errada" } })).status, 401, caminho);
  }
  const loginRuim = await postJson(env, "/api/admin/login", { senha: "errada" });
  assert.equal(loginRuim.status, 401);
  const login = await postJson(env, "/api/admin/login", { senha: SENHA });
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
