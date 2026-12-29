-- Versão 24 — Inscrição de Eventos.
-- Eventos são gerenciados no painel (aba Listas, perfil Geral):
-- adicionar, renomear e ativar/desativar. Evento desativado some do
-- combo público, mas as inscrições antigas continuam guardadas (a
-- inscrição guarda também o nome do evento como estava no envio).
-- Comprovante do Pix é opcional: até 3 fotos, arquivos em `arquivos`
-- (R2 ou D1 fatiado), ligados por `inscricao_fotos` na ordem.
-- Aplicar no D1 de produção ANTES do deploy da v24, junto da 0003
-- (ver README). Não altera nenhuma tabela existente.

CREATE TABLE IF NOT EXISTS eventos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL UNIQUE,
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  ordem INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_eventos_ativo ON eventos(ativo, ordem, nome);

CREATE TABLE IF NOT EXISTS inscricoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  enviado_em TEXT NOT NULL,
  nome TEXT NOT NULL,
  -- Só dígitos, com código do país: 55 + DDD + número (pronto p/ wa.me).
  whatsapp TEXT NOT NULL,
  evento_id INTEGER NOT NULL REFERENCES eventos(id),
  evento_nome TEXT NOT NULL,
  observacoes TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_inscricoes_enviado ON inscricoes(enviado_em DESC);
CREATE INDEX IF NOT EXISTS idx_inscricoes_evento ON inscricoes(evento_id, enviado_em DESC);

CREATE TABLE IF NOT EXISTS inscricao_fotos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inscricao_id INTEGER NOT NULL REFERENCES inscricoes(id) ON DELETE CASCADE,
  arquivo_chave TEXT NOT NULL,
  ordem INTEGER NOT NULL CHECK (ordem >= 1),
  criado_em TEXT NOT NULL,
  UNIQUE (inscricao_id, ordem)
);
CREATE INDEX IF NOT EXISTS idx_inscricao_fotos_inscricao
  ON inscricao_fotos(inscricao_id, ordem);

-- Seed inicial EDITÁVEL no painel (aba Listas): os três exemplos que o
-- André citou em 28/12/2026. Renomear/desativar/adicionar por lá.
INSERT OR IGNORE INTO eventos (nome, ativo, ordem, criado_em, atualizado_em) VALUES
  ('Evento de Mulheres', 1, 1, '2026-12-28T00:00:00Z', '2026-12-28T00:00:00Z'),
  ('Quintal Kids', 1, 2, '2026-12-28T00:00:00Z', '2026-12-28T00:00:00Z'),
  ('Casados para Sempre', 1, 3, '2026-12-28T00:00:00Z', '2026-12-28T00:00:00Z');
