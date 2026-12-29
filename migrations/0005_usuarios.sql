-- Versão 25 — Gestão de Usuários do painel admin.
-- O André cria acessos na aba Usuários (nome, e-mail, WhatsApp, senha e
-- caixinhas de permissão) e distribui as senhas. O login do usuário do
-- banco é o E-MAIL + senha; a senha nunca fica em claro: só o hash
-- PBKDF2 (WebCrypto) com salt próprio por usuário.
-- O admin master continua sendo o usuário "andre" via secret
-- ADMIN_PASSWORD, fora do banco — nunca fica trancado fora, e ninguém
-- consegue apagar/desativar o master pela tela.
-- Permissões (JSON): reembolsos, inscricoes, listas, no_front, usuarios.
-- Aplicar no D1 de produção ANTES do deploy da v25 (ver README).
-- Não altera nenhuma tabela existente e não cria nenhum usuário (sem
-- senha inventada): os acessos nascem na tela, criados pelo André.

CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  -- Login do usuário. Guardado em minúsculas; único sem diferenciar caixa.
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  -- Só dígitos, com código do país: 55 + DDD + número (pronto p/ wa.me).
  whatsapp TEXT NOT NULL DEFAULT '',
  senha_hash TEXT NOT NULL,
  senha_salt TEXT NOT NULL,
  -- Lista JSON de permissões, ex.: ["reembolsos","inscricoes"].
  permissoes TEXT NOT NULL DEFAULT '[]',
  ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_usuarios_ativo ON usuarios(ativo, nome);
