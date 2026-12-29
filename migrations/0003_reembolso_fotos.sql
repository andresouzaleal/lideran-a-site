-- Versão 23 — várias fotos por reembolso (nota grande fotografada em
-- 2-3 partes; limite de 5 no servidor). Tabela de ligação: cada foto é
-- um arquivo em `arquivos` (R2 ou D1 fatiado), como antes.
-- `reembolsos.foto_chave` continua valendo e guarda a PRIMEIRA foto,
-- para os reembolsos antigos e qualquer leitura antiga seguirem iguais.
-- Aplicar no D1 de produção ANTES do deploy da v23 (ver README).
-- Não quebra dados existentes: cria a tabela e copia a foto atual de
-- cada reembolso como ordem 1.

CREATE TABLE IF NOT EXISTS reembolso_fotos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reembolso_id INTEGER NOT NULL REFERENCES reembolsos(id) ON DELETE CASCADE,
  arquivo_chave TEXT NOT NULL,
  ordem INTEGER NOT NULL CHECK (ordem >= 1),
  criado_em TEXT NOT NULL,
  UNIQUE (reembolso_id, ordem)
);
CREATE INDEX IF NOT EXISTS idx_reembolso_fotos_reembolso
  ON reembolso_fotos(reembolso_id, ordem);

-- Backfill: a foto que já existe vira a foto 1 de cada reembolso.
INSERT OR IGNORE INTO reembolso_fotos (reembolso_id, arquivo_chave, ordem, criado_em)
  SELECT id, foto_chave, 1, enviado_em FROM reembolsos;
