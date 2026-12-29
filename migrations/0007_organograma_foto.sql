-- Versão 29 — foto nas caixinhas do organograma (Governo, Pastores e
-- Ministérios) e pastores sem líder/co-líder.
-- A foto fica no R2 (binding ARQUIVOS) ou, sem ele, em partes no D1,
-- como os demais arquivos; aqui guarda-se só a chave. A foto é servida
-- pela rota admin /api/admin/ministerios/:id/foto, exigindo a permissão
-- "ministerios" — não é pública.
-- Aplicar no D1 de produção ANTES do deploy da v29 (ver README).
-- Não reaplicar: o ALTER TABLE abaixo falha se a coluna já existir.

ALTER TABLE organograma_caixas ADD COLUMN foto_chave TEXT;

-- Pastores (e Governo) mostram só nome + cargo, igual ao Governo:
-- limpa qualquer líder/co-líder gravado nesses níveis. Ministérios
-- continuam com líder/co-líder.
UPDATE organograma_caixas
SET lider = '', co_lider = ''
WHERE tipo IN ('governo', 'pastor');
