-- Versão 27 — Aba Ministérios: organograma editável do painel admin.
-- Por enquanto é área do governo (André, Pr. Sidney/Sidão e Valério):
-- a permissão "ministerios" é marcada na Gestão de Usuários (v25) e a
-- trava é no servidor, por rota. Os perfis legados cleide/sidao NÃO
-- ganham essa permissão automaticamente.
-- Hierarquia: Governo (topo) -> Pastores -> Ministérios. Cada caixinha
-- tem nome, detalhe/cargo, cor, ícone, líder, co-líder, ordem e ativo.
-- Seed: os 3 cargos do governo nomeados e os ministérios da lista atual
-- do app (sem Governo/Pastores, que já são os níveis acima), ainda sem
-- líder/co-líder — o governo preenche na tela. Nível Pastores começa
-- vazio (nenhum nome inventado); caixas são adicionadas na tela.
-- Aplicar no D1 de produção ANTES do deploy da v27 (ver README), junto
-- da 0005 se ela ainda não tiver sido aplicada. Idempotente: reaplicar
-- não duplica o seed (chave natural tipo+nome).

CREATE TABLE IF NOT EXISTS organograma_caixas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tipo TEXT NOT NULL CHECK (tipo IN ('governo', 'pastor', 'ministerio')),
  nome TEXT NOT NULL,
  -- Cargo/detalhe livre (ex.: Presidente, Vice-presidente, Tesoureiro).
  detalhe TEXT NOT NULL DEFAULT '',
  -- Cor da caixinha (hex da paleta do painel, validada no servidor).
  cor TEXT NOT NULL DEFAULT '#1d4ed8',
  -- Ícone/emoji da caixinha.
  icone TEXT NOT NULL DEFAULT '⛪',
  lider TEXT NOT NULL DEFAULT '',
  co_lider TEXT NOT NULL DEFAULT '',
  ordem INTEGER NOT NULL DEFAULT 0,
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL,
  UNIQUE (tipo, nome)
);
CREATE INDEX IF NOT EXISTS idx_organograma_tipo_ordem
  ON organograma_caixas(tipo, ordem, nome);

-- Governo: Pr. Sidão presidente, Valério vice-presidente, André tesoureiro.
INSERT OR IGNORE INTO organograma_caixas
  (tipo, nome, detalhe, cor, icone, lider, co_lider, ordem, ativo, criado_em, atualizado_em)
VALUES
  ('governo', 'Pr. Sidão', 'Presidente', '#7e22ce', '👑', '', '', 1, 1, '2026-12-28T00:00:00.000Z', '2026-12-28T00:00:00.000Z'),
  ('governo', 'Valério', 'Vice-presidente', '#1d4ed8', '🤝', '', '', 2, 1, '2026-12-28T00:00:00.000Z', '2026-12-28T00:00:00.000Z'),
  ('governo', 'André Leal', 'Tesoureiro', '#15803d', '🧭', '', '', 3, 1, '2026-12-28T00:00:00.000Z', '2026-12-28T00:00:00.000Z');

-- Ministérios da lista atual do app, sem líder/co-líder ainda.
INSERT OR IGNORE INTO organograma_caixas
  (tipo, nome, detalhe, cor, icone, lider, co_lider, ordem, ativo, criado_em, atualizado_em)
VALUES
  ('ministerio', 'Casais', '', '#db2777', '💞', '', '', 1, 1, '2026-12-28T00:00:00.000Z', '2026-12-28T00:00:00.000Z'),
  ('ministerio', 'Cesta Básica', '', '#ea580c', '🧺', '', '', 2, 1, '2026-12-28T00:00:00.000Z', '2026-12-28T00:00:00.000Z'),
  ('ministerio', 'Diaconia', '', '#0891b2', '🕊️', '', '', 3, 1, '2026-12-28T00:00:00.000Z', '2026-12-28T00:00:00.000Z'),
  ('ministerio', 'Escola biblica', '', '#b45309', '📖', '', '', 4, 1, '2026-12-28T00:00:00.000Z', '2026-12-28T00:00:00.000Z'),
  ('ministerio', 'Homens', '', '#1d4ed8', '🛡️', '', '', 5, 1, '2026-12-28T00:00:00.000Z', '2026-12-28T00:00:00.000Z'),
  ('ministerio', 'Intercessão', '', '#7e22ce', '🙏', '', '', 6, 1, '2026-12-28T00:00:00.000Z', '2026-12-28T00:00:00.000Z'),
  ('ministerio', 'Jovens', '', '#ea580c', '🔥', '', '', 7, 1, '2026-12-28T00:00:00.000Z', '2026-12-28T00:00:00.000Z'),
  ('ministerio', 'Limpeza', '', '#0891b2', '✨', '', '', 8, 1, '2026-12-28T00:00:00.000Z', '2026-12-28T00:00:00.000Z'),
  ('ministerio', 'Louvor', '', '#db2777', '🎵', '', '', 9, 1, '2026-12-28T00:00:00.000Z', '2026-12-28T00:00:00.000Z'),
  ('ministerio', 'Manutenção', '', '#57534e', '🔧', '', '', 10, 1, '2026-12-28T00:00:00.000Z', '2026-12-28T00:00:00.000Z'),
  ('ministerio', 'Mulheres', '', '#db2777', '🌸', '', '', 11, 1, '2026-12-28T00:00:00.000Z', '2026-12-28T00:00:00.000Z'),
  ('ministerio', 'Reforma', '', '#b45309', '🏗️', '', '', 12, 1, '2026-12-28T00:00:00.000Z', '2026-12-28T00:00:00.000Z'),
  ('ministerio', 'Outros', '', '#57534e', '🧩', '', '', 13, 1, '2026-12-28T00:00:00.000Z', '2026-12-28T00:00:00.000Z');
