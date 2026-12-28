-- Versão 12 — fila de envio ao PROVER (módulo Reembolso)
-- O botão "Enviar ao PROVER" no admin só enfileira; o envio em si é feito
-- depois pela Lele via navegador no PROVER, que registra o resultado aqui.
-- Aplicar no D1 de produção ANTES/JUNTO do deploy da v12 (ver README).
-- Não quebra dados existentes: colunas novas com default 'pendente'.

ALTER TABLE reembolsos ADD COLUMN prover_status TEXT NOT NULL DEFAULT 'pendente'
  CHECK (prover_status IN ('pendente', 'fila', 'enviado', 'erro'));
ALTER TABLE reembolsos ADD COLUMN prover_solicitado_em TEXT;
ALTER TABLE reembolsos ADD COLUMN prover_enviado_em TEXT;
ALTER TABLE reembolsos ADD COLUMN prover_erro TEXT NOT NULL DEFAULT '';
ALTER TABLE reembolsos ADD COLUMN prover_referencia TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_reembolsos_prover
  ON reembolsos(prover_status, prover_solicitado_em);
