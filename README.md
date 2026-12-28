# App Família Penha na Cloudflare — `lideranca.familiapenha.com.br`

Versão Cloudflare do App Família Penha (reembolsos, Controle de Frequência e
NO FRONT), no mesmo padrão do curso de casais: código no GitHub, deploy
automático pela Cloudflare, tudo no plano gratuito.

**Estado: construído e testado localmente, ainda NÃO publicado.** O app atual
no Google Apps Script (versão 9) continua no ar e é o oficial até o André
aprovar o corte. Nada aqui usa os dados reais: a migration só traz as listas
de ministérios/tipos.

## Arquitetura

| Peça | Onde | Equivale a |
|---|---|---|
| Tela (celular, sem login) | `public/index.html` — mesma tela da v9, rodapé **versão 10** | `Index.html` do Apps Script |
| API | `src/index.js` (Worker) — `fetch` no lugar do `google.script.run` | `Code.gs` |
| Banco | D1 `lideranca-db` (`migrations/0001_init.sql`) | Planilha "Reembolsos Família Penha" |
| Fotos e áudios | R2 `lideranca-arquivos` (binding `ARQUIVOS`) | Pastas do Drive |
| Painel da secretaria/tesouraria | `public/admin.html`, senha no secret `ADMIN_PASSWORD` | Acesso à planilha |
| Configuração | `cloudflare.config.ts` (cf), `vite.config.ts`, `package.json` | — |

Regras preservadas da v9: campos obrigatórios e validação contra as listas,
foto JPEG com limite de ~6 MB (reduzida no celular), confirmação com a
**terça-feira seguinte ao envio** (quem envia na terça fica para a outra
semana, fuso America/Sao_Paulo), ata de domingo completa × demais atividades,
Pequena Família exige a Casa, totais da ata, NO FRONT com edições da maior
para a menor e 3 áudios por edição (limite de 15 MB cada). Melhoria: o áudio
agora toca por streaming (HTTP Range), sem baixar o arquivo inteiro em base64.

### Painel admin (`/admin.html`)

Substitui o acesso que a Cleide/tesouraria têm hoje pela planilha:

- lista os reembolsos com foto do comprovante e chave PIX;
- exporta CSV de reembolsos e de frequência (padrão Excel brasileiro);
- edita as listas de ministérios e tipos (vale na hora, sem publicar);
- sobe uma nova edição do NO FRONT (número, nome e os 3 áudios; reenviar o
  mesmo número substitui os áudios).

A senha fica **só** no secret `ADMIN_PASSWORD` da Cloudflare — não existe
valor no código nem no repositório. Sem o secret, o painel responde que não
está configurado.

## Decisão de storage: R2, com fallback no D1

Conferido na documentação da Cloudflare em 28/12/2026:

- **R2**: tier gratuito permanente de **10 GB-mês** de armazenamento,
  1 milhão de escritas e 10 milhões de leituras por mês, **egress grátis**.
  Serve o áudio com Range direto do bucket. **Porém, ativar o R2 exige um
  meio de pagamento (cartão/PayPal) na conta**, mesmo para usar só o tier
  gratuito — a ativação passa por um checkout de assinatura.
- **D1 como blob**: o banco gratuito tem **500 MB por banco** e limite de
  **2 MB por linha/BLOB**, então foto (~6 MB) e áudio (até 15 MB) não cabem
  numa linha só. Dá para fatiar em partes de 1 MB (foi o que o código faz no
  fallback), mas 500 MB enchem com o tempo: a ~58 reembolsos/mês com foto
  reduzida mais ~2 MB de áudio por semana, são alguns anos — viável, mas é
  teto, não folga.

**Escolha:** R2 como principal (grátis no volume da igreja, com folga de
10 GB) e **fallback automático no D1** já implementado e testado: se o André
não quiser cadastrar cartão, basta remover a linha do binding `ARQUIVOS` em
`cloudflare.config.ts` e o app guarda fotos e áudios em partes no D1, sem
mudar mais nada. A tabela `arquivos` registra onde cada arquivo está, então
migrar de um para o outro depois é só copiar os objetos e atualizar a coluna
`armazenamento`.

Fontes: [R2 pricing](https://developers.cloudflare.com/r2/pricing/) ·
[D1 limits](https://developers.cloudflare.com/d1/platform/limits/)

## Testes locais

```bash
npm test   # node --test, D1 simulado com SQLite real + R2 falso, sem rede
```

Cobrem: listas do seed, reembolso válido/inválido, foto no R2 e no fallback
D1 (arquivo de 2,5 MB fatiado), ata de domingo e das demais atividades,
Pequena Família sem Casa, NO FRONT ordenado com Range, admin sem senha/com
senha errada/com login, exportação CSV, edição de listas e o cálculo da
terça-feira. Resultado na entrega: **10/10 passando**.

Para rodar local com a Cloudflare simulada: `npm install && npm run dev`
(requer o `cf` logado; o secret local vai em `.dev.vars`, que está no
`.gitignore`).

## Como publicar (quando o André aprovar)

Mesmo caminho do `casais-site`:

1. **GitHub** — André cria o repositório **`lideranca-site`** na conta
   `andresouzaleal`, **público e sem README inicial** (sem nenhum arquivo,
   para o primeiro push não dar conflito), e autoriza o app da Muse nesse
   repositório novo (a autorização é por repositório; sem isso ele fica
   invisível para a Lele). A Lele sobe esta pasta inteira.
   - Atenção: repositório público é só do **código**. Senha, Pix e fotos
     nunca entram no Git — a senha é secret da Cloudflare e os dados ficam
     no D1/R2.
2. **Cloudflare (Workers Builds)** — conectar o repositório `lideranca-site`
   como um Worker novo chamado `lideranca-site`, com build/deploy automáticos
   a cada push na `main` (comandos `npm run build` / `npm run deploy`, igual
   ao casais).
3. **Banco D1** — criar o banco `lideranca-db` e aplicar a migration:
   `cf d1 migrations apply lideranca-db` (ou pelo painel, colando
   `migrations/0001_init.sql`). Conferir o seed: 15 ministérios, 5 tipos.
4. **Storage** — ativar o R2 na conta (pede meio de pagamento; dentro de
   10 GB não cobra) e criar o bucket `lideranca-arquivos`.
   *Sem cartão:* remover o binding `ARQUIVOS` do `cloudflare.config.ts`
   antes do primeiro deploy e seguir só com o D1.
5. **Secret** — definir `ADMIN_PASSWORD` no Worker (painel da Cloudflare ou
   `cf workers secrets update`), com a senha que André/Cleide combinarem.
   Nunca escrever a senha no código, no Git ou no chat.
6. **Domínio** — ligar `lideranca.familiapenha.com.br` (sem acento) como
   custom domain do Worker. A zona `familiapenha.com.br` já está na
   Cloudflare, então é só adicionar o subdomínio; o HTTPS sai automático.
7. **Conferência** — abrir o endereço no celular: rodapé **versão 10**,
   enviar um reembolso de teste, uma ata de teste, ouvir um áudio do
   NO FRONT e entrar no `/admin.html` para ver o teste e exportar o CSV.
   Apagar os testes depois.

## Plano de migração dos dados (Apps Script segue no ar até o corte)

1. **Preparar sem pressa**: publicar a versão Cloudflare num endereço de
   teste (workers.dev ou o próprio subdomínio) e validar com a Cleide,
   mantendo o link atual do Apps Script como oficial.
2. **Importar o histórico** (só com o André aprovando o uso dos dados reais):
   - planilha → tabelas `reembolsos` e `frequencia` (a ata ainda não tinha
     linhas em 28/12/2026; reembolsos tinham envios de teste para limpar);
   - fotos da pasta "Reembolsos - Fotos" → R2 (ou D1) em
     `reembolsos/<arquivo>.jpg`, registrando em `arquivos` e ligando
     `foto_chave`;
   - edições 29 e 30 do NO FRONT → `front_edicoes`/`front_audios` + arquivos
     em `front/<numero>/<tipo>.ogg` (conferir antes se "Nov 27" nos nomes é
     2026).
   A importação pode ser feita pelo painel admin (NO FRONT) e por script
   pontual com `cf d1 execute` para os reembolsos — sem subir dado pessoal
   para o GitHub em nenhum momento.
3. **Corte**: com tudo conferido, divulgar `lideranca.familiapenha.com.br`
   para a liderança e atualizar a política de reembolso (hoje ela manda
   enviar as notas à Cleide pelo WhatsApp e não cita o app — decisão do
   André). O Apps Script fica no ar como reserva por algumas semanas e só
   é desligado depois, também com aprovação dele.
4. **Decisões que continuam abertas** (do LEIA-ME do projeto): prazo da
   terça × "semana subsequente" da política 2027, aprovação prévia do
   tesoureiro no formulário, acesso aberto por link (quem tem o link envia
   e ouve os áudios), campos da Requisição de Material e banner do NO FRONT
   em melhor resolução.
