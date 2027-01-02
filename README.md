# App Família Penha na Cloudflare — `lideranca.familiapenha.com.br` + `aplicativo.familiapenha.com.br`

Versão Cloudflare do App Família Penha (reembolsos, Controle de Frequência,
NO FRONT e Inscrição de Eventos), no mesmo padrão do curso de casais:
código no GitHub, deploy automático pela Cloudflare, tudo no plano gratuito.

**Estado: versão 29 no ar** em `lideranca.familiapenha.com.br` (só
líderes, link não divulgado) e `aplicativo.familiapenha.com.br` (todos
os membros), mesmo Worker `lideran-a-site`, D1 `lideranca-db`, R2
`lideranca-arquivos` (André decidiu virar tudo para a Cloudflare, o
antigo nunca esteve em produção). A **versão 30** (robô da fila do
PROVER com token próprio, sem depender de aprovação na API da
Cloudflare) está construída e testada localmente, **aguardando a
aprovação do André para publicar** — sem migration, com um secret novo
(`FILA_PROVER_TOKEN`).

## Arquitetura

| Peça | Onde | Equivale a |
|---|---|---|
| Tela (celular, sem login) | `public/index.html` — menu pelo hostname (liderança × membros, v26), rodapé **versão 30** | `Index.html` do Apps Script |
| API | `src/index.js` (Worker) — `fetch` no lugar do `google.script.run` | `Code.gs` |
| Banco | D1 `lideranca-db` (migrations `0001`–`0007`) | Planilha "Reembolsos Família Penha" |
| Fotos e áudios | R2 `lideranca-arquivos` (binding `ARQUIVOS`) | Pastas do Drive |
| Painel admin (3 perfis) | `public/admin.html`, um secret por perfil | Acesso à planilha |
| Configuração | `cloudflare.config.ts` (cf), `vite.config.ts`, `package.json` | — |

Regras preservadas da v9: campos obrigatórios e validação contra as listas,
foto JPEG com limite de ~6 MB cada (reduzida no celular; desde a v23,
até 5 fotos da mesma nota), confirmação com a
**terça-feira seguinte ao envio** (quem envia na terça fica para a outra
semana, fuso America/Sao_Paulo), ata de domingo completa × demais atividades,
Pequena Família exige a Casa, totais da ata, NO FRONT com edições da maior
para a menor e 3 áudios por edição (limite de 15 MB cada). Melhoria: o áudio
agora toca por streaming (HTTP Range), sem baixar o arquivo inteiro em base64.

### Painel admin (`/admin.html`) — 3 perfis, usuário + senha (versão 13)

Login com **usuário e senha**: o usuário identifica o perfil e a senha é
validada contra o secret daquele perfil. Usuários fixos, sem acento
(maiúsculas, espaços nas pontas e acento são aceitos e normalizados):
`andre` (Geral), `cleide` (Secretária) e `sidao` (Mídias). Senha certa com
usuário errado — ou usuário desconhecido — recebe o mesmo 401 genérico
"Usuário ou senha incorretos", sem revelar qual parte errou. A trava é no
servidor, por rota (403 para perfil sem acesso) — a tela só mostra as
seções do perfil e indica qual perfil entrou. Matriz aprovada pelo André
em 28/12/2026:

| Recurso | Geral (André) | Secretária (Cleide) | Mídias (Pr. Sidao) |
|---|---|---|---|
| Reembolsos: ver, foto e Pix | ✅ | ✅ | ❌ |
| Reembolsos: editar e reenviar ao PROVER | ✅ | ✅ | ❌ |
| Exportar reembolsos (CSV) | ✅ | ✅ | ❌ |
| Inscrições de eventos: ver, comprovante e CSV | ✅ | ✅ | ❌ |
| Gerenciar eventos (adicionar/renomear/ativar) | ✅ | ❌ | ❌ |
| Frequência/atas: exportar CSV | ✅ | ❌ | ❌ |
| Listas de ministérios/tipos | ✅ | ❌ | ❌ |
| NO FRONT: ver edições e subir a semanal | ✅ | ❌ | ✅ |

- Um secret por perfil, **só** na Cloudflare — nenhum valor no código nem
  no repositório: `ADMIN_PASSWORD` (andre/Geral),
  `SECRETARIA_PASSWORD` (cleide) e `MIDIAS_PASSWORD` (sidao).
- Perfil sem secret configurado simplesmente não entra, sem quebrar os
  demais. Sem nenhum secret, o painel responde que não está configurado.
- **As senhas podem ser iguais entre perfis** (foi o caso no cadastro em
  28/12/2026): como o perfil vem do usuário, cada um só entra no próprio
  perfil mesmo com a mesma senha. Senhas diferentes continuam recomendadas.
- Acesso programático (operação da fila do PROVER) usa os headers
  `x-admin-user` + `x-admin-password` juntos — senha sozinha, sem usuário,
  não identifica perfil nenhum.
- A sessão (cookie de 12h) carrega o perfil assinado com o secret do
  próprio perfil; adulterar o perfil no cookie invalida a assinatura.
  Cookie antigo da versão 10 vale como Geral até expirar.
- Botão **Sair** ao lado de "Perfil: …" (todos os perfis): chama
  `POST /api/admin/logout`, que limpa o cookie da sessão e volta para a
  tela de login apagando os dados exibidos. O logout é idempotente —
  funciona mesmo com a sessão já expirada.
- Exportações em CSV no padrão Excel brasileiro; listas editadas valem na
  hora; reenviar o mesmo número de edição substitui os áudios enviados.

### Botão "Enviar ao PROVER" — fila de envio (versão 12)

Cada reembolso no painel mostra o estado do envio ao PROVER e, para os
perfis **Geral e Secretária**, o botão **Enviar ao PROVER** (Mídias não vê
reembolsos). O botão **só enfileira** — quem envia de verdade é a Lele,
depois, pelo navegador no PROVER (login salvo do André):

| Estado | Significado |
|---|---|
| `pendente` | Ainda não enviado; botão visível |
| `fila` | Na fila, aguardando envio (com data/hora do pedido) |
| `enviado` | Solicitação criada no PROVER (data/hora + referência) |
| `erro` | Envio falhou, com a mensagem resumida; botão volta para tentar de novo |

- Enfileirar é **idempotente**: clicar de novo com o item já na fila ou já
  enviado devolve o estado atual, sem duplicar.
- API: `POST /api/admin/reembolsos/:id/prover` (Geral/Secretária, 403 para
  Mídias); `GET /api/admin/prover/fila` e
  `POST /api/admin/reembolsos/:id/prover/resultado` **só perfil Geral** —
  é por aí que a Lele opera. A listagem de reembolsos e o CSV já trazem
  o estado do PROVER.
- **Robô da fila (v30)**: as rodadas das 7h/19h consultavam o D1 pela
  API da Cloudflare, que pede aprovação do André a cada chamada — em
  01/01/2027 a rodada ficou esperando o cartão e não conferiu a fila.
  Agora o robô fala direto com o app usando o secret
  `FILA_PROVER_TOKEN` (header `Authorization: Bearer <token>`), só no
  endereço da liderança e com alcance mínimo:
  `GET /api/robo/prover/fila` (item enxuto: dados do envio,
  `centro_custos` mapeado e `foto_urls` do robô, sem chave de arquivo),
  `GET /api/robo/prover/reembolsos/:id/fotos/:ordem` (só de item que
  está na fila; fora da fila é 404) e
  `POST /api/robo/prover/reembolsos/:id/resultado` (mesma regra do
  admin). Sem o secret: 503; token errado: 401 genérico. O script das
  rodadas é `../hidden_files/fila-prover.sh` e o token fica em
  `../hidden_files/fila-prover-token` (600, fora do Git).
- Controle no banco: colunas `prover_status`, `prover_solicitado_em`,
  `prover_enviado_em`, `prover_erro` e `prover_referencia` em `reembolsos`
  (migration `0002_prover.sql`, aplicar no deploy — ver abaixo).

**Como a Lele opera a fila:**

1. Listar a fila pelo robô: `../hidden_files/fila-prover.sh fila`
   (v30; antes era consulta ao D1 pela API da Cloudflare, com cartão de
   aprovação) — vem da mais antiga para a mais nova, com valor,
   ministério, responsável, Pix, `foto_urls` com **todas** as fotos na
   ordem e `centro_custos` já mapeado. Fotos:
   `fila-prover.sh foto <id> <ordem> <destino>`.
2. No PROVER (Aplicativo → Reembolso), criar a solicitação: item **Valor**,
   centro de custos do ministério, descrição com o responsável (só o André
   é solicitante cadastrado, então entra em nome dele), **todas as fotos
   do comprovante anexadas** (nota grande pode vir em 2-3 partes — anexar
   cada uma, na ordem) e dados financeiros com a chave Pix do responsável.
3. Registrar o resultado: `fila-prover.sh resultado <id> enviado
   <nº da solicitação>` ou `fila-prover.sh resultado <id> erro
   <motivo resumido>`.
4. Nunca marcar enviado sem a solicitação existir de verdade no PROVER.

**Ministério → centro de custos do PROVER** (constante
`CENTROS_CUSTO_PROVER` em `src/index.js`, pelos nomes dos 20 centros ativos
reorganizados em 23/12/2026, sem IDs chutados): Casais, Cesta Básica,
Escola biblica → Escola Bíblica, Homens, Intercessão, Jovens → Jovens e
Adolescentes, Louvor, Mulheres e Reforma → Reforma Igreja têm centro
próprio. Diaconia, Governo, Limpeza, Manutenção, Pastores e Outros estão
`null` (sem centro próprio entre os ativos) — **confirmar com o André**
antes de enviar esses (candidato natural é Administrativo, mas a regra de
23/12/2026 é que despesa com ministério dono não vai para o
Administrativo).

### Edição de reembolso no painel — corrigir e sincronizar de novo (versão 17)

Pedido do André em 28/12/2026: a Cleide precisa poder editar para
sincronizar de novo, com o erro aparecendo na tela.

- Botão **Editar** em cada reembolso (Geral e Secretária; Mídias não vê
  reembolsos): formulário inline com data da despesa, ministério e tipo
  (selects das listas), valor, observações, responsável e chave Pix.
  A **foto não troca** nesta versão.
- API: `PUT`/`PATCH /api/admin/reembolsos/:id` (trava no servidor: 403
  Mídias, 401 sem sessão), com a mesma validação do envio público
  (data válida, ministério/tipo das listas, valor > 0, responsável e Pix
  obrigatórios) e mensagens específicas do que corrigir. Erro de
  validação aparece dentro do formulário e não some até corrigir/cancelar.
- Dois botões ao salvar: **Salvar** e **Salvar e enviar ao PROVER**
  (`enviar_prover: true` no corpo) — o segundo corrige, limpa o erro e já
  enfileira (`prover_status='fila'`) para a próxima rodada (7h/19h).
- Item **na fila** editado mantém a fila e o horário original do pedido,
  já com os dados novos. Item **com erro** salvo sem reenviar volta a
  `pendente` com o erro limpo, pronto para o botão Enviar ao PROVER.
- Item **já enviado** é **bloqueado** (409 no servidor, botão desabilitado
  na tela): o que está no PROVER não pode divergir do painel; corrigir
  depois do envio é manual, direto no PROVER.
- **Erro em tela**: com `prover_status='erro'`, o cartão mostra caixa
  destacada "Erro ao enviar ao PROVER: \<motivo\>" com orientação do que
  corrigir conforme o motivo (centro de custos → conferir o ministério na
  edição; Pix → conferir a chave; valor, foto etc.).

### Redesign desktop do painel admin (versão 18)

Pedido do André em 28/12/2026, olhando o print da v17: "ainda estou muito
insatisfeito com essa tela… seja criativo no layout… aproveitar melhor o
espaço da tela… header… logo da igreja… sair no canto direito" — e o foco
do admin é **apenas computador** (a tela pública continua celular).
Redesign só visual do `public/admin.html`, sem mudar API nem comportamento:

- **Header fixo** branco com a faixa colorida da identidade (verde/azul/
  laranja/roxo, a mesma do app público): logo oficial Família Penha
  (mesmo asset embutido no `index.html`), "Painel da Liderança", navegação
  por âncoras conforme o perfil e, no **canto direito**, badge do perfil
  logado + botão **Sair**.
- **Largura ampla** (até 1440px): reembolsos em **grade de cartões**
  (3 colunas no desktop, 2 em tela média, 1 se abrir pequeno — sem quebrar).
- Cartão redesenhado: valor grande, responsável, **badge de estado do
  PROVER** (Pendente cinza, Na fila âmbar, Enviado verde, Com erro
  vermelho) + faixa lateral na cor do estado, chips de data/ministério/
  tipo, Pix em caixa com botão **Copiar**, detalhe da fila/enviado, caixa
  de erro destacada com orientação (como na v17), ações Enviar ao PROVER/
  Tentar de novo + Editar e Ver comprovante recolhido com ampliação.
  Ao editar, o cartão **alarga para 2 colunas** da grade.
- **Resumo clicável** no topo (Todos/Pendentes/Na fila/Enviados/Com erro/
  Valor total) que filtra a grade, mais **busca** por responsável,
  ministério, tipo ou Pix — tudo na tela, sem API nova. Aviso das rodadas
  7h/19h vira faixa destacada na seção.
- Listas e NO FRONT em **duas colunas** (painéis lado a lado); login em
  cartão central com logo e faixa da identidade; avisos viram toast no
  canto inferior direito. Acessibilidade: foco visível, alvos ≥44px,
  `aria-expanded`/`aria-pressed`/`role=alert` mantidos.
- Previews locais com dados fictícios para aprovação do visual em
  `../preview-v18/` (`painel-desktop.html`, `login-desktop.html`,
  `editar-desktop.html`) — abrir no navegador do computador. Screenshot
  automático não saiu: o Chromium da VM é bloqueado por política.

### Ajustes do André no painel (versão 19)

André aprovou header, estatísticas e busca da v18, mas pediu matar os
cartões grandes ("imagina que eu tenha sessenta reembolsos pra fazer… uma
média de cinquenta, sessenta reembolsos por mês… nesse método de card
fica muito grande, muito ruim de ler") e adicionar filtros. Foco continua
**apenas computador**. Só visual/tela, sem mudar API:

- **Linhas fininhas**, uma por reembolso, com cabeçalho de colunas:
  **valor** (à direita), **responsável**, **data da solicitação**,
  **ministério · tipo** e **badge do estado PROVER**, com faixa lateral
  na cor do estado. **Pix não aparece na linha.**
- **Clicar na linha expande** a parte interna: datas (solicitação e
  despesa), observações, Pix com botão **Copiar**, detalhe/erro do PROVER
  (erro em destaque com orientação, como antes), **Enviar ao PROVER/
  Tentar de novo**, **Editar** (formulário inline como na v17) e **Ver
  comprovante** recolhido com ampliação. Linha aberta fica aberta ao
  recarregar a lista; `aria-expanded`/`aria-controls` na linha.
- **Filtros ao lado da busca**, todos combinando entre si e com as
  estatísticas clicáveis (estado): **ministério**, **tipo** (opções a
  partir dos dados carregados) e **período da solicitação** com
  caixinhas de calendário (**de/até**, inclusivos). Contador mostra
  "X de Y · R$ total do filtro" e há botão **Limpar filtros**.
- **Exportar CSV respeita os filtros atuais**: o botão gera o CSV na tela
  (mesmas colunas/formato do export do servidor, que continua na API)
  só com os reembolsos visíveis no filtro.
- Mantidos: header com logo/perfil/Sair à direita, estatísticas, aviso
  7h/19h, login, listas/NO FRONT em duas colunas, perfis e funções.
- Preview local com 15 reembolsos fictícios (estados misturados, uma
  linha com erro já aberta) em `../preview-v19/painel-desktop.html`,
  gerado a partir do próprio `admin.html` com `fetch` simulado — os
  filtros funcionam no preview. Abrir no navegador do computador.

### Ajustes do André no painel (versão 20)

André aprovou a direção da v19 e pediu dois ajustes (28/12/2026). Só
visual/tela, sem mudar API:

- **Abas de verdade no header**: Reembolsos / Listas / NO FRONT não
  aparecem mais todos numa página só com âncora — clicar numa aba mostra
  **só** aquela seção, com a aba ativa destacada (`role=tablist`/
  `aria-selected`). Perfis respeitados: Secretária só tem a aba
  Reembolsos, Mídias só NO FRONT, Geral as três; ao logar, abre na
  primeira seção do perfil. A frequência continua sendo só o botão de
  exportar CSV dentro de Reembolsos (Geral). Sair limpa abas e seções.
- **Estatísticas numa linha só**: os 6 boxes (Todos, Pendentes, Na fila,
  Enviados, Com erro, Valor total) diminuíram pela metade e ficam lado
  a lado numa única linha em qualquer largura de computador (sem o
  quebra-quebra 3+3 de telas mais estreitas), continuando clicáveis
  como filtro por estado.
- Mantido todo o resto da v19: header, linhas fininhas expansíveis,
  filtros, contador, CSV do filtro, aviso 7h/19h, login e funções.
- Preview local com os mesmos 15 reembolsos fictícios em
  `../preview-v20/painel-desktop.html` (abas e estatísticas funcionando
  no preview).

### Seleção em lote para o PROVER (versão 21)

André aprovou a direção da v20 e pediu (28/12/2026) enviar vários
reembolsos de uma vez, sem entrar um por um:

- **Caixinha de marcação** no início de cada linha + **selecionar
  todos** no cabeçalho da lista (marca só os visíveis/filtrados; estado
  indeterminado quando a seleção é parcial). Clicar na caixinha não
  abre a linha; clicar no resto da linha continua expandindo.
- **Valor justificado à esquerda** na coluna dele (antes era à direita).
- Ao marcar 1 ou mais, aparece em cima (entre as estatísticas e os
  filtros) a **barra azul de seleção**: "N selecionado(s) · R$ total",
  botão destacado **Enviar ao PROVER (N selecionados)** e **Limpar
  seleção**. Filtrar tira da seleção quem saiu da tela — o lote nunca
  inclui item escondido.
- Endpoint novo `POST /api/admin/reembolsos/prover/lote` (`{ids: [...]}`,
  1 a 200), mesma trava do botão individual (Geral e Secretária;
  Mídias 403, sem sessão 401) e mesma idempotência: pendente e com
  erro entram na fila para a próxima rodada (7h/19h); já na fila, já
  enviado e id inexistente são **ignorados com motivo**, sem duplicar.
  A tela mostra quantos foram enfileirados e quantos ignorados (e por
  quê) e limpa a seleção.
- Mantido todo o resto da v20: abas, estatísticas numa linha, linhas
  fininhas, filtros, CSV do filtro, login e funções.
- Preview local com os mesmos 15 reembolsos fictícios em
  `../preview-v21/painel-desktop.html` — abre com 4 marcados (um já na
  fila, para ver o aviso de ignorado) e a seleção em lote funciona no
  preview, inclusive o envio simulado.

### Ajustes finos da lista (versão 22)

Feedback do André sobre a v21 (28/12/2026), só tela — nenhuma API muda:

- **Caixinha de seleção branquinha e delicada**: 18px, fundo branco e
  só a moldurinha cinza clara (a nativa era preta/pesada); marcada,
  fica azul com o ✓ branco; parcial (selecionar todos) mostra o
  traço. Vale também para o selecionar-todos do cabeçalho.
- **Valor menor**: negrito mantido, fonte de 17,5px para 15px e peso
  800 → 700, adequando à linha fininha.
- **Cabeçalhos clicáveis para ordenar**: Valor (numérico),
  Responsável (A→Z), Solicitação (data velha→nova), Ministério ·
  Tipo (alfabético) e PROVER (pendente → com erro → na fila →
  enviado). Primeiro clique crescente, segundo clique inverte
  (Z→A, nova→velha…); setinha ▲/▼ marca a coluna ativa (↕ nas
  demais). Ordenar combina com filtros, busca e seleção sem perder
  os marcados; empate cai para o mais recente primeiro.
- **Checkbox inativa nos já enviados** (verdinho): não dá para
  selecionar de novo quem já foi ao PROVER — sem risco de reenvio
  nem de erro. Decisão desta versão: quem já está **na fila** também
  fica inativo (já vai na próxima rodada; selecionar não faria
  nada). O selecionar-todos marca só os selecionáveis visíveis e
  fica desabilitado quando não há nenhum; a barra de lote e o
  endpoint continuam ignorando fila/enviado como segunda trava.
- Preview local com os mesmos 15 reembolsos fictícios em
  `../preview-v22/painel-desktop.html` — abre com 3 marcados
  (selecionáveis) e a linha com erro expandida; ordenação e
  checkboxes inativas funcionam no preview.

### Várias fotos por reembolso (versão 23)

Pedido do André (28/12/2026): nota fiscal muito grande precisa de 2-3
fotos da **mesma nota**, e foto errada precisa ter como apagar e subir
de novo.

- **Formulário público (celular)**: botões **Tirar foto**/**Galeria**
  adicionam fotos uma a uma (galeria aceita várias de uma vez), até
  **5 fotos**. Cada foto aparece em miniatura numerada com **X** para
  remover antes de enviar; removendo, dá para adicionar outra. Abaixo,
  a orientação: *"Você pode enviar mais de uma foto da mesma nota (nota
  grande, fotografada em partes — até 5 fotos). Não junte notas ou
  despesas diferentes no mesmo reembolso."* Cada foto continua reduzida
  no celular (1600px, JPEG) com o mesmo limite de ~6 MB.
- **Servidor**: aceita `fotos` (lista) e o campo antigo `foto` (uma só).
  Recusa com 422: nenhuma foto, mais de 5, foto inválida ou grande
  demais (a mensagem diz qual foto). Desenho de dados mínimo: tabela de
  ligação **`reembolso_fotos`** (`reembolso_id`, `arquivo_chave`,
  `ordem`) na migration `0003_reembolso_fotos.sql`, com backfill da foto
  atual de cada reembolso como ordem 1. **`reembolsos.foto_chave`
  continua valendo** e guarda a primeira foto — reembolso antigo ou
  importado direto, sem linha na tabela nova, lista e baixa a foto como
  sempre (fallback no código).
- **Painel admin**: botão **Ver comprovantes (N fotos)** quando há mais
  de uma; galeria simples com legenda "Foto i de N", cada foto amplia
  em tela cheia ao clicar (lightbox de sempre). Com 1 foto, igual a
  antes. API: `fotos`/`foto_urls`/`fotos_chaves` na listagem, na fila do
  PROVER e na resposta da edição; download em
  `GET /api/admin/reembolsos/:id/fotos/:ordem` (a rota antiga `/foto`
  continua sendo a foto 1). CSV (servidor e tela) traz todas as chaves
  na coluna Foto, separadas por ` | `. Edição continua sem trocar foto.
- **Fila PROVER**: anexar **todas** as fotos como comprovantes, na ordem
  (ver "Como a Lele opera a fila" acima).
- Preview local do formulário no celular, com 3 fotos fictícias, X e a
  mensagem: `../preview-v23/reembolso-celular.html`.

### Inscrição de Eventos + fotos em modo linha (versão 24)

Pedido do André (28/12/2026): novo item de menu para inscrição em
eventos, Requisição de Material por último e bem clarinha, e — depois
de testar a v23 no celular — fotos em **modo linha** em vez de boxes.

- **Menu público ("O que você precisa?")**, nova ordem: Reembolsos,
  Controle de Frequência, NO FRONT, **Inscrição de Eventos** e, por
  último, **Requisição de Material** com botão bem clarinho/desativado
  (em construção, sem clique).
- **Formulário de inscrição (celular, sem login)**, simples e no padrão
  visual do reembolso: nome completo, **WhatsApp** (máscara
  `(11) 99999-9999` ao digitar; servidor aceita com/sem máscara e
  com/sem 55, valida DDD e celular de 9 dígitos começando com 9 ou
  fixo de 8, e guarda só dígitos com código do país, prontos para o
  `wa.me`), **evento** em combo com os eventos ativos cadastrados no
  admin, **comprovante do Pix opcional** (tirar foto/galeria, até 3
  fotos, com orientação de que dá para enviar sem comprovante) e
  observações opcionais. Confirmação clara com o nome e o evento.
  API: `GET /api/eventos` (só ativos) e `POST /api/inscricoes`
  (422 para nome curto, WhatsApp inválido, evento inexistente/inativo
  ou foto inválida/demais, sem gravar nada).
- **Admin — aba Inscrições** (Geral e Secretária; Mídias 403): linhas
  fininhas como as de reembolsos — nome, **WhatsApp clicável**
  (`wa.me`), evento, data da inscrição e badge de comprovante
  (com/sem, quantas fotos). Clicar expande observações e o
  comprovante recolhido/ampliável como o do reembolso. **Busca**
  (nome, WhatsApp, evento, observações) + **filtro por evento**,
  contador "X de Y" e **CSV do filtro atual** (endpoint
  `GET /api/admin/export/inscricoes.csv` também existe).
- **Admin — gerenciar eventos** na aba **Listas** (só Geral): adicionar,
  renomear e **ativar/desativar**. Desativado some do combo público e
  recusa inscrição nova, **sem apagar as inscrições antigas** (a
  inscrição guarda o nome do evento como estava no envio). Sem excluir
  evento, de propósito. API: `GET/POST /api/admin/eventos` e
  `PATCH /api/admin/eventos/:id` (nome repetido é 422).
- **Desenho de dados** (migration `0004_eventos_inscricoes.sql`, não
  aplicada em produção): `eventos` (nome único, ativo, ordem),
  `inscricoes` (nome, whatsapp, evento_id + nome do evento na época,
  observações) e `inscricao_fotos` (ligação com `arquivos`, R2 ou D1
  fatiado como o reembolso). **Seed inicial editável** com os três
  exemplos que o André citou: Evento de Mulheres, Quintal Kids e
  Casados para Sempre — renomear/desativar/adicionar pelo painel.
- **Fotos em modo linha** (reembolso e inscrição): cada foto numa
  linhazinha condensada com **miniatura pequena, nome do arquivo**
  (e "Foto i de N · KB") + **X** para apagar — os boxes lado a lado
  da v23 ocupavam muito no celular. Componente de fotos
  compartilhado entre os dois formulários.
- Previews locais com dados fictícios: `../preview-v24/`
  (`inscricao-celular.html`, `reembolso-celular.html` com as fotos em
  linha e `inscricoes-desktop.html` com a aba do admin funcionando).

### Gestão de usuários do painel (versão 25)

O sistema cresceu e o acesso deixou de ser só 3 perfis fixos. Agora são
três formas de entrar, todas com a trava **no servidor, por rota**
(403 sem permissão — esconder a aba é só conveniência):

1. **Admin master**: usuário `andre` + secret `ADMIN_PASSWORD`. Não
   depende do banco, nunca fica trancado fora e ninguém apaga/desativa
   o master pela tela (ele nem está no banco). Tem tudo, inclusive a
   aba **Usuários**.
2. **Usuários do banco** (migration `0005_usuarios.sql`): o André cria
   na aba **Usuários** — nome, e-mail, WhatsApp, senha inicial e as
   caixinhas do que a pessoa pode acessar — e distribui a senha. O
   login é o **e-mail + senha**. A senha nunca fica em claro: só hash
   PBKDF2 (WebCrypto, 100 mil iterações) com salt próprio, e hash/salt
   nunca saem da API nem voltam para a tela.
3. **Perfis legados por secret** (compatibilidade): `cleide`
   (`SECRETARIA_PASSWORD` = Reembolsos + Inscrições) e `sidao`
   (`MIDIAS_PASSWORD` = NO FRONT) continuam entrando, para ninguém
   ficar trancado na virada.

Permissões das caixinhas: **Reembolsos, Inscrições, Listas, NO FRONT,
Ministérios (governo, v27) e Usuários (gestão)**. As abas do painel aparecem conforme as permissões
de quem entrou; o header mostra o nome da pessoa (+ "master" para o
André) e o botão Sair. Exportar frequência (ata) e operar a
fila/resultado do PROVER seguem só do master/legado Geral — enfileirar
reembolso ao PROVER é de quem tem Reembolsos, como antes.

Operação na aba Usuários (só quem tem a permissão Usuários; na prática
o master): lista em linhas com nome, e-mail (login), WhatsApp clicável,
badges das permissões e estado; **+ Novo usuário** abre o formulário
com as caixinhas; clicar na linha expande a edição (dados, caixinhas,
trocar senha em campo novo vazio, desativar/reativar). Validações:
e-mail válido e único, WhatsApp brasileiro válido, senha com pelo
menos 8 caracteres e pelo menos uma permissão marcada. **Desativar
vale na hora**: a pessoa não entra de novo e a sessão aberta cai;
trocar permissão também vale na hora (a sessão relê o banco a cada
requisição), sem apagar o cadastro.

Proteções da gestão: só o **master** concede ou retira a permissão
Usuários, e quem a tem sem ser master não edita/desativa/troca a senha
de outro usuário que também a tenha, nem desativa a si mesmo — ninguém
toma o painel nem tranca o André fora. A migration não cria nenhum
usuário (nenhuma senha inventada): os acessos nascem na tela.

**Migrar cleide/sidao e aposentar os secrets legados** (quando o André
quiser): criar os usuários deles na aba Usuários (Cleide com
Reembolsos + Inscrições; Pr. Sidao com NO FRONT), passar e-mail+senha,
confirmar que cada um entrou pelo novo login e só então remover
`SECRETARIA_PASSWORD` e `MIDIAS_PASSWORD` na Cloudflare. O
`ADMIN_PASSWORD` fica para sempre: é o master e assina a sessão dos
usuários do banco.

### Dois endereços, um sistema (versão 26)

Decisão do André em 28/12/2026: o sistema cresceu e precisa segregar.
**Mesmo Worker, mesmo D1/R2 e mesmo painel admin** alimentando dois
endereços — o hostname decide o menu e as APIs públicas:

| Endereço | Para quem | Menu público |
|---|---|---|
| `lideranca.familiapenha.com.br` | Só líderes — **link não divulgado** | Reembolsos, Controle de Frequência, NO FRONT, Requisição de Material (último, clarinha/desativada) |
| `aplicativo.familiapenha.com.br` | Todos os membros da igreja | Inscrição de Eventos (primeiro e único por enquanto; estrutura pronta para novas opções de membros) |

- A Inscrição de Eventos **saiu** do endereço da liderança (menu e API
  pública) e mora só no aplicativo dos membros, com título/boas-vindas
  "Aplicativo Família Penha" e a mesma identidade visual/logo.
- O **admin continua só na liderança**: `/admin.html` e `/api/admin/*` no
  endereço dos membros respondem 404 elegante, **sem redirecionar** —
  nada de revelar o link da liderança para quem chutar o caminho. As
  travas de perfil/permissão do painel não mudaram.
- APIs públicas segregadas no Worker (404 fora do modo): membros só
  `/api/eventos` + `/api/inscricoes`; liderança `/api/listas`,
  `/api/reembolsos`, `/api/frequencia` e `/api/front/*`. A inscrição
  enviada pelo aplicativo grava no mesmo banco e aparece na aba
  Inscrições do mesmo admin.
- Host desconhecido (localhost, workers.dev, preview de arquivo) cai no
  modo seguro **aplicativo** (nada de liderança por acidente) e aceita
  `?app=lideranca|aplicativo` para testar os dois menus localmente. Nos
  dois domínios de produção o parâmetro é ignorado: vale só o hostname.
- `/health` responde `versao: 26` e o `modo` do endereço.
- Previews locais com dados fictícios: `../preview-v26/`
  (`aplicativo-celular.html` e `lideranca-celular.html`).


### Ministérios — organograma do governo (versão 27)

Nova aba **Ministérios** no painel, por enquanto só para o **governo**
(André, Pr. Sidney/Sidão e Valério). É uma permissão nova nas caixinhas
da Gestão de Usuários — `ministerios` — com trava **no servidor, por
rota** (403 sem permissão); o master sempre tem. Os perfis legados
`cleide`/`sidao` **não ganham** essa permissão automaticamente: o André
marca a caixinha **Ministérios (governo)** ao criar os acessos do Sidney
e do Valério na aba Usuários. Como a gestão de usuários, só o master
concede/retira `ministerios` e só ele edita/desativa quem a tem.

Organograma visual em três níveis, com linha de ligação entre eles:

| Nível | Caixinhas |
|---|---|
| **Governo** (topo) | Pr. Sidão (Presidente), Valério (Vice-presidente) e André Leal (Tesoureiro) — seed nomeado, editável, sem remover nem adicionar |
| **Pastores** | Começa vazio (nenhum nome inventado); **+ Pastor** adiciona caixinhas |
| **Ministérios** | Seed com os ministérios da lista atual do app (Casais, Cesta Básica, Diaconia, Escola biblica, Homens, Intercessão, Jovens, Limpeza, Louvor, Manutenção, Mulheres, Reforma, Outros — Governo/Pastores já são os níveis acima), ainda sem líder/co-líder |

Cada caixinha é colorida (tons de verde/cinza da identidade), com
ícone ou **foto** (v29), nome e cargo. **Governo e Pastores mostram só
nome + cargo** (pastor é sempre "Pastor", sem líder/co-líder — pedido
do André em 2026-12-29); **Ministérios** mostram **líder e co-líder**
(ou "a definir" discreto). Clicar na caixinha abre o editor (nome,
cargo/detalhe fora dos pastores, líder/co-líder só em ministério,
foto com remover, ícone, cor, ativa/inativa e remover — Governo não
remove); **+ Pastor**/**+ Ministério** criam caixinhas novas e as
setinhas ← → reordenam dentro do nível. O cabeçalho conta quantos
ministérios já têm líder definido. Caixinhas menores desde a v29
(mais por linha, leitura rápida no desktop).

Dados nas migrations `0006_ministerios.sql` (tabela
`organograma_caixas`: tipo governo/pastor/ministerio, nome, detalhe,
cor, ícone, líder, co-líder, ordem, ativo; seed idempotente por
tipo+nome) e `0007_organograma_foto.sql` (coluna `foto_chave`; limpa
líder/co-líder de Governo/Pastores). A foto fica no R2 ou, sem o
binding, em partes no D1, e é servida só com a permissão
`ministerios`. API: `GET/POST /api/admin/ministerios`, `PATCH/DELETE
/api/admin/ministerios/:id`, `GET /api/admin/ministerios/:id/foto` e
`POST /api/admin/ministerios/reordenar`, tudo exigindo a permissão
`ministerios`. Preview local com dados fictícios:
`../preview-v29/ministerios.html`.

### Barra de menu abaixo do header (versão 28)

Com 6 abas (Reembolsos, Inscrições, Listas, NO FRONT, Ministérios,
Usuários), o header do painel ficou bagunçado. Na v28 o header fica
enxuto — **os dois logos totalmente pretos lado a lado** do arquivo
oficial `LOGO_FAMILIA_PENHA_PRETO.jpeg` (selo circular **FAMÍLIA
PENHA** = localidade + árvore = logo geral; cópia em
`~/workspace/icf-penha/identidade/logo-familia-penha-preto-oficial.jpeg`,
usado como está, só redimensionado — logo nunca se recolore nem se
redesenha), **sem o nome digitado**, subtítulo discreto
"Painel da Liderança · Administração da igreja", perfil logado +
**Sair** à direita. No **login** vai **só o selo preto oficial**
Família Penha; no header da tela pública (liderança e aplicativo), os
dois logos pretos oficiais —
e as abas descem para uma **barra de menu logo abaixo**, fixa junto do
header: botões bonitos e organizados, um por seção, com ícone + rótulo,
espaçamento uniforme ocupando a largura e a aba ativa destacada em
verde claro. Paleta conforme a skill `familia-penha-design`
(`~/workspace/custom-skills/familia-penha-design/SKILL.md`, definida
por André em 2026-12-29): **cinza** de base, **preto só como tinta**
(nunca bloco/botão pesado) e **verde da árvore** (`#2e7443`/`#5ba34d`)
como acento — ícones e faixas em verdes/cinzas, sem laranja/roxo/azul;
âmbar/vermelho só como semântica de estado (fila/erro). A mesma paleta
vale para a tela pública. Só aparece a aba que o usuário tem permissão
de ver, como antes; na tela de login a barra some. Nada mudou de
função, API ou permissão — só layout de `public/admin.html` e
paleta/logo de `public/index.html` (foco
desktop; em tela estreita a barra rola na horizontal). Preview local
com dados fictícios (visão master, 6 abas):
`../preview-v28/painel-desktop.html`.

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
senha errada/com login, exportação CSV, edição de listas, o cálculo da
terça-feira, os 3 perfis de admin (login usuário+senha de cada um,
senhas iguais entre perfis sem misturar acessos, senha certa com usuário
errado, usuário desconhecido, maiúsculas/espaços/acento, 403 cruzados,
secret ausente de um perfil e cookie adulterado), a fila do PROVER
(enfileirar por Geral/Secretária, 403 para Mídias, idempotência, marcar
enviado/erro, estado na listagem), o botão Sair e a edição de reembolso
(Secretária/Geral editam, 403 Mídias, validação, salvar+enfileirar após
erro, item enviado bloqueado, item na fila mantém a fila) e o envio em
lote ao PROVER (vários de uma vez por Secretária/Geral, ignorados com
motivo — já na fila, já enviado, inexistente —, id repetido contando
uma vez, 403 Mídias, 401 sem sessão, lista inválida 422), as várias
fotos por reembolso da v23 (3 fotos gravadas na ordem e baixadas uma a
uma no admin, rota antiga `/foto` = foto 1, ordem inexistente 404,
403 Mídias, CSV com as 3 chaves, recusa de mais de 5 fotos/foto
inválida/lista vazia sem gravar nada, reembolso antigo de 1 foto —
campo `foto` e linha sem `reembolso_fotos` — listando e baixando) e a
inscrição de eventos da v24 (seed com os 3 eventos, inscrição válida
normalizando o WhatsApp e guardando o comprovante, sem comprovante,
WhatsApp com 55/fixo, recusas de WhatsApp inválido/nome/evento/
fotos demais sem gravar, Geral adicionando/renomeando/desativando
evento — some do combo, recusa inscrição nova e mantém a antiga —,
Mídias 403 e sem sessão 401 nas inscrições, Secretária sem gerenciar
eventos) e a gestão de usuários da v25 (master cria usuário e o login
por e-mail+senha entra só nas áreas marcadas, 403 nas demais, senha
errada/e-mail inexistente 401 genérico, e-mail duplicado/inválido,
senha curta, sem permissão e WhatsApp inválido recusados, editar
permissões e desativar valendo na hora mesmo com sessão aberta, troca
de senha, hash/salt sem vazar na API, só o master concedendo a
permissão Usuários e legado cleide/sidao seguindo entrando).
a separação por endereço da v26 (modo pelo hostname, `?app=` só fora de
produção, admin 404 no aplicativo sem revelar o link da liderança, APIs
públicas segregadas e inscrição pelo aplicativo gravando no mesmo
banco) e o organograma da v27 (seed do governo nomeado e dos ministérios
da lista sem líder, permissão `ministerios` entrando para usuário do
banco e 403 para legado cleide/sidao e usuário comum, só o master
concedendo a permissão, CRUD de caixinha de pastor/ministério,
validações, reordenar dentro do nível e Governo protegido contra
remoção). A v28 é só layout do painel (barra de menu), sem API nova;
o teste de `/health` passou a esperar a versão 28. Resultado na
entrega da v28: **50/50 passando**. A v29 cobre a foto do organograma
(colocar/trocar/remover em Governo, Pastor e Ministério, baixar só
com a permissão `ministerios` — 403 legado, 401 sem sessão —, foto
inválida recusada sem gravar, remover caixinha apaga o arquivo,
fallback D1 sem R2) e pastor/governo sem líder/co-líder mesmo se o
cliente mandar. Resultado na entrega da v29: **52/52 passando**.

Para rodar local com a Cloudflare simulada: `npm install && npm run dev`
(requer o `cf` logado; o secret local vai em `.dev.vars`, que está no
`.gitignore`).

## Como publicar a versão 30 (robô da fila do PROVER sem aprovação)

**Sem migration. Um secret novo**: `FILA_PROVER_TOKEN` no Worker
`lideran-a-site`, com o valor de `../hidden_files/fila-prover-token`
(gerado localmente, fora do Git; nunca colar o valor no chat/README).

1. André aprova publicar (sem mudança visual; rodapé sobe para 30).
2. Definir o secret `FILA_PROVER_TOKEN` no Worker (API da Cloudflare,
   uma chamada só) — pode ser antes ou depois do deploy; sem ele as
   rotas do robô respondem 503 e o resto do app não muda.
3. Push desta pasta para `andresouzaleal/lideran-a-site` na `main` — o
   Workers Builds compila e implanta sozinho.
4. Conferência: `/health` versão 30; `fila-prover.sh fila` responde a
   fila (vazia = `[]`) sem cartão de aprovação; sem token, 401.
5. Atualizar os corpos dos crons `prover-fila-07h`/`prover-fila-19h`
   para usar `fila-prover.sh` em vez da consulta ao D1 pela API da
   Cloudflare, mantendo horários, anti-duplicidade e silêncio com fila
   vazia.

## Como publicar a versão 29 (organograma: foto e caixinhas menores)

**Tem uma migration** (`0007_organograma_foto.sql`), nenhum secret novo.

1. André aprova o preview em `../preview-v29/ministerios.html`
   (caixinhas menores, foto-placeholder em parte delas, pastores só
   com nome + "Pastor").
2. **Aplicar a migration `0007_organograma_foto.sql` no D1 de
   produção ANTES do deploy** (coluna `foto_chave`; não reaplicar).
3. Push desta pasta para `andresouzaleal/lideran-a-site` na `main` — o
   Workers Builds compila e implanta sozinho.
4. Conferência: rodapé **versão 29** nos dois endereços e no painel;
   na aba Ministérios, colocar uma foto numa caixinha de cada nível,
   conferir que aparece redonda, remover e conferir que volta o ícone.

## Como publicar a versão 28 (barra de menu do painel)

Só layout: **sem migration, sem secret novo, sem domínio novo**.

1. André aprova o preview em `../preview-v28/` (painel desktop, visão
   master com as 6 abas na barra abaixo do header).
2. Push desta pasta para `andresouzaleal/lideran-a-site` na `main` — o
   Workers Builds compila e implanta sozinho.
3. Conferência: rodapé **versão 28** nos dois endereços e no painel;
   header enxuto (logo/título à esquerda, perfil + Sair à direita) e
   barra de menu abaixo com botões por seção, ativa destacada; entrar
   como Cleide/Sidao e conferir que só aparecem as abas de cada um.

## Como publicar a versão 27 (ministérios/organograma; acumula v25+v26)

**Tem duas migrations** (`0005_usuarios.sql` e `0006_ministerios.sql`,
aplicar ANTES do deploy), nenhum secret novo e **um domínio novo para
ligar**: `aplicativo.familiapenha.com.br` como **custom domain do mesmo
Worker** (`lideran-a-site`) — a zona `familiapenha.com.br` já está na
Cloudflare, o HTTPS sai automático. O `lideranca.familiapenha.com.br`
continua como está.

1. André aprova os previews em `../preview-v27/` (organograma),
   `../preview-v26/` (menus dos dois endereços) e `../preview-v25/`
   (aba Usuários).
2. **Aplicar as migrations `0005_usuarios.sql` e
   `0006_ministerios.sql` no D1 de produção ANTES do deploy** (a 0005
   cria a tabela `usuarios` vazia; a 0006 cria o organograma já com o
   seed do governo e dos ministérios).
3. Push desta pasta para `andresouzaleal/lideran-a-site` na `main` — o
   Workers Builds compila e implanta sozinho (deploy command já
   ajustado para `npx cf deploy --prebuilt --force`).
4. **Ligar `aplicativo.familiapenha.com.br`** como custom domain do
   Worker `lideran-a-site` (painel da Cloudflare ou API; registrar
   também em `cloudflare.config.ts` — `APLICATIVO_BASE_URL`).
5. Conferência: rodapé **versão 27** nos dois endereços e no painel;
   entrar como `andre` e ver as abas **Usuários** e **Ministérios**
   (organograma com Governo no topo); criar os acessos do Sidney e do
   Valério marcando **Ministérios (governo)** e conferir que eles veem
   a aba — Cleide e Sidao pelos logins antigos não veem;
   `lideranca...` sem Inscrição de Eventos e `aplicativo...` só com
   Inscrição de Eventos, inscrição de teste caindo na aba Inscrições e
   `aplicativo.../admin.html` respondendo "Página não encontrada". Só
   depois divulgar o `aplicativo...` para os membros — o da liderança
   segue sem divulgação.

## Como publicar a versão 26 (dois endereços; acumulada na v27)

**Tem a migration da v25** (`0005_usuarios.sql`, aplicar ANTES do
deploy), nenhum secret novo e **um domínio novo para ligar**:
`aplicativo.familiapenha.com.br` como **custom domain do mesmo Worker**
(`lideran-a-site`) — a zona `familiapenha.com.br` já está na Cloudflare,
o HTTPS sai automático. O `lideranca.familiapenha.com.br` continua como
está.

1. André aprova os previews em `../preview-v26/` (menu dos membros e
   menu da liderança no celular) e o da v25 em `../preview-v25/`.
2. **Aplicar a migration `0005_usuarios.sql` no D1 de produção ANTES do
   deploy** (cria a tabela `usuarios` vazia; não cria nenhum acesso).
3. Push desta pasta para `andresouzaleal/lideran-a-site` na `main` — o
   Workers Builds compila e implanta sozinho (deploy command já
   ajustado para `npx cf deploy --prebuilt --force`).
4. **Ligar `aplicativo.familiapenha.com.br`** como custom domain do
   Worker `lideran-a-site` (painel da Cloudflare ou API; registrar
   também em `cloudflare.config.ts` — `APLICATIVO_BASE_URL`).
5. Conferência: rodapé **versão 26** nos dois endereços e no painel;
   `lideranca...` sem Inscrição de Eventos no menu e com
   Reembolsos/Frequência/NO FRONT/Requisição clarinha por último;
   `aplicativo...` abrindo em "Aplicativo Família Penha" só com
   Inscrição de Eventos; enviar uma inscrição de teste pelo aplicativo
   e vê-la na aba Inscrições do admin (na liderança);
   `aplicativo.../admin.html` respondendo "Página não encontrada";
   entrar como `andre` e ver a aba **Usuários** (conferência da v25).
   Só depois divulgar o `aplicativo...` para os membros — o da
   liderança segue sem divulgação.

## Como publicar a versão 25 (gestão de usuários — acumulada na v26)

**Tem uma migration nova** (`0005_usuarios.sql`) e nenhum secret novo
(o `ADMIN_PASSWORD` continua sendo o master e assina a sessão dos
usuários do banco; `SECRETARIA_PASSWORD`/`MIDIAS_PASSWORD` seguem
valendo para cleide/sidao até a migração deles, ver a seção da v25).

1. André aprova o preview em `../preview-v25/` (aba Usuários no
   desktop, com dados fictícios).
2. **Aplicar a migration `0005_usuarios.sql` no D1 de produção ANTES
   do deploy** (cria a tabela `usuarios` vazia; não cria nenhum acesso
   e não altera dado existente).
3. Push desta pasta para `andresouzaleal/lideran-a-site` na `main` — o
   Workers Builds compila e implanta sozinho (deploy command já
   ajustado para `npx cf deploy --prebuilt --force`).
4. Conferência: rodapé **versão 25** no app e no painel; entrar como
   `andre` e ver a aba **Usuários**; criar um usuário de teste com uma
   permissão só (ex.: NO FRONT), sair, entrar com o e-mail+senha dele
   e conferir que só aquela aba aparece; desativar o teste e conferir
   que ele não entra mais. Cleide e Sidao seguem entrando pelos
   usuários antigos.

## Como publicar a versão 24 (histórico — já publicada) (inscrição de eventos + várias fotos)

**Tem duas migrations novas** (`0003_reembolso_fotos.sql`, da v23, e
`0004_eventos_inscricoes.sql`, da v24) e nenhum secret novo (os 3
secrets já existem em produção desde a v12; as senhas podem continuar
iguais entre perfis). A v24 acumula a v23 — publica tudo de uma vez.

1. André aprova os previews em `../preview-v24/` (inscrição no
   celular, reembolso com fotos em linha e aba Inscrições no desktop).
2. **Aplicar as migrations `0003_reembolso_fotos.sql` e
   `0004_eventos_inscricoes.sql` no D1 de produção ANTES do deploy**,
   nessa ordem (a 0003 cria `reembolso_fotos` e copia a foto atual de
   cada reembolso como ordem 1; a 0004 cria `eventos`, `inscricoes` e
   `inscricao_fotos` com o seed dos 3 eventos de exemplo; nenhuma
   apaga nem altera dado existente).
3. Push desta pasta para `andresouzaleal/lideran-a-site` na `main` — o
   Workers Builds compila e implanta sozinho (deploy command já ajustado
   para `npx cf deploy --prebuilt --force`).
4. Conferência: rodapé **versão 24** no app e no painel; menu público
   na ordem nova com Requisição de Material clarinha por último;
   enviar um reembolso de teste com 2-3 fotos em linha (remover uma no
   X e adicionar de novo) e uma inscrição de teste com comprovante;
   no painel, aba **Inscrições** com a inscrição, WhatsApp clicável,
   comprovante ampliável, filtro por evento e CSV; na aba Listas,
   conferir os 3 eventos do seed, desativar um e ver que ele some do
   combo público (reativar depois). Apagar os testes se quiser.

### Como foi publicada a versão 22 (histórico, 28/12/2026)

Sem migration nova e sem secret novo. André aprovou o visual no
preview de `../preview-v22/` e a v22 foi publicada e conferida no ar.

### Como foi publicada a versão 12 (histórico, 28/12/2026)

Secrets `SECRETARIA_PASSWORD`/`MIDIAS_PASSWORD` criados pelo André,
migration `0002_prover.sql` aplicada no D1 e deploy conferido no ar com
rodapé versão 12.

## Como foi publicado (versão 10, histórico)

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
