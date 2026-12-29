# App Família Penha na Cloudflare — `lideranca.familiapenha.com.br`

Versão Cloudflare do App Família Penha (reembolsos, Controle de Frequência,
NO FRONT e Inscrição de Eventos), no mesmo padrão do curso de casais:
código no GitHub, deploy automático pela Cloudflare, tudo no plano gratuito.

**Estado: versão 22 no ar em `lideranca.familiapenha.com.br`** (Worker
`lideran-a-site`, D1 `lideranca-db`, R2 `lideranca-arquivos`; André decidiu
virar tudo para a Cloudflare, o antigo nunca esteve em produção). A
**versão 24** (v23: várias fotos por reembolso; v24: Inscrição de Eventos
+ fotos em modo linha) está construída e testada localmente,
**aguardando a aprovação do André e o deploy** — tem duas migrations
novas (`0003_reembolso_fotos.sql` e `0004_eventos_inscricoes.sql`,
aplicar ANTES do deploy), sem secret novo.

## Arquitetura

| Peça | Onde | Equivale a |
|---|---|---|
| Tela (celular, sem login) | `public/index.html` — mesma tela da v9 + Inscrição de Eventos, rodapé **versão 24** | `Index.html` do Apps Script |
| API | `src/index.js` (Worker) — `fetch` no lugar do `google.script.run` | `Code.gs` |
| Banco | D1 `lideranca-db` (`migrations/0001_init.sql` + `0002_prover.sql` + `0003_reembolso_fotos.sql` + `0004_eventos_inscricoes.sql`) | Planilha "Reembolsos Família Penha" |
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
  é por aí que a Lele opera (no futuro pode ganhar um secret próprio do
  robô). A listagem de reembolsos e o CSV já trazem o estado do PROVER.
- Controle no banco: colunas `prover_status`, `prover_solicitado_em`,
  `prover_enviado_em`, `prover_erro` e `prover_referencia` em `reembolsos`
  (migration `0002_prover.sql`, aplicar no deploy — ver abaixo).

**Como a Lele opera a fila:**

1. Listar `GET /api/admin/prover/fila` (usuário `andre` + senha do Geral) — vem da mais
   antiga para a mais nova, com valor, ministério, responsável, Pix,
   `foto_url` (primeira foto), `foto_urls`/`fotos` com **todas** as fotos
   na ordem e `prover.centro_custos` já mapeado.
2. No PROVER (Aplicativo → Reembolso), criar a solicitação: item **Valor**,
   centro de custos do ministério, descrição com o responsável (só o André
   é solicitante cadastrado, então entra em nome dele), **todas as fotos
   do comprovante anexadas** (nota grande pode vir em 2-3 partes — anexar
   cada uma, na ordem) e dados financeiros com a chave Pix do responsável.
3. Registrar o resultado: `POST .../prover/resultado` com
   `{"resultado":"enviado","referencia":"<nº da solicitação>"}` ou
   `{"resultado":"erro","erro":"<motivo resumido>"}`.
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
eventos). Resultado na entrega da v24: **40/40 passando**.

Para rodar local com a Cloudflare simulada: `npm install && npm run dev`
(requer o `cf` logado; o secret local vai em `.dev.vars`, que está no
`.gitignore`).

## Como publicar a versão 24 (inscrição de eventos + várias fotos)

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
