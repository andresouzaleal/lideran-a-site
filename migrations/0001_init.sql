-- App Família Penha (lideranca.familiapenha.com.br) — schema D1
-- Equivalente à planilha "Reembolsos Família Penha" + pastas do Drive.
PRAGMA foreign_keys = ON;

-- Listas editáveis pelo painel admin (equivalente à aba Listas)
CREATE TABLE IF NOT EXISTS listas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tipo TEXT NOT NULL CHECK (tipo IN ('ministerio', 'tipo')),
  nome TEXT NOT NULL,
  ordem INTEGER NOT NULL DEFAULT 0,
  ativo INTEGER NOT NULL DEFAULT 1,
  UNIQUE (tipo, nome)
);

-- Reembolsos (aba Reembolsos, colunas A a I)
CREATE TABLE IF NOT EXISTS reembolsos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  enviado_em TEXT NOT NULL,
  data_despesa TEXT NOT NULL,
  ministerio TEXT NOT NULL,
  tipo TEXT NOT NULL,
  valor REAL NOT NULL CHECK (valor > 0),
  observacoes TEXT NOT NULL DEFAULT '',
  responsavel TEXT NOT NULL,
  foto_chave TEXT NOT NULL,
  chave_pix TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reembolsos_enviado ON reembolsos(enviado_em DESC);

-- Frequência / ata de culto (aba Frequência, 34 colunas A a AH)
CREATE TABLE IF NOT EXISTS frequencia (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  enviado_em TEXT NOT NULL,
  data TEXT NOT NULL,
  inicio TEXT,
  termino TEXT,
  atividade TEXT NOT NULL,
  lider TEXT NOT NULL DEFAULT '',
  igreja TEXT NOT NULL DEFAULT '',
  assunto TEXT NOT NULL DEFAULT '',
  texto TEXT NOT NULL DEFAULT '',
  responsavel TEXT NOT NULL,
  diaconia_presente TEXT NOT NULL DEFAULT '',
  em_trabalho TEXT NOT NULL DEFAULT '',
  bercario_ministros INTEGER,
  bercario_criancas INTEGER,
  mini1_ministros INTEGER,
  mini1_criancas INTEGER,
  mini2_ministros INTEGER,
  mini2_criancas INTEGER,
  dois_a_tres_ministros INTEGER,
  dois_a_tres_criancas INTEGER,
  quatro_a_seis_ministros INTEGER,
  quatro_a_seis_criancas INTEGER,
  sete_a_dez_ministros INTEGER,
  sete_a_dez_criancas INTEGER,
  total_ministros INTEGER,
  total_criancas INTEGER,
  adultos INTEGER NOT NULL DEFAULT 0,
  visitantes INTEGER NOT NULL DEFAULT 0,
  pastores INTEGER,
  adolescentes INTEGER,
  total INTEGER NOT NULL DEFAULT 0,
  ocorrencias TEXT NOT NULL DEFAULT '',
  assinatura TEXT NOT NULL DEFAULT '',
  pequena_familia_casa TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_frequencia_data ON frequencia(data DESC);

-- NO FRONT: edições e áudios (equivalente às subpastas da pasta NO FRONT)
CREATE TABLE IF NOT EXISTS front_edicoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  numero INTEGER NOT NULL UNIQUE,
  nome TEXT NOT NULL,
  criado_em TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS front_audios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  edicao_id INTEGER NOT NULL REFERENCES front_edicoes(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL CHECK (tipo IN ('informacoes', 'reciclagem', 'oracao')),
  titulo TEXT NOT NULL,
  arquivo_chave TEXT NOT NULL,
  content_type TEXT NOT NULL,
  tamanho INTEGER NOT NULL,
  UNIQUE (edicao_id, tipo)
);

-- Metadados de arquivos (fotos e áudios), estejam no R2 ou no D1
CREATE TABLE IF NOT EXISTS arquivos (
  chave TEXT PRIMARY KEY,
  content_type TEXT NOT NULL,
  tamanho INTEGER NOT NULL,
  armazenamento TEXT NOT NULL CHECK (armazenamento IN ('r2', 'd1')),
  criado_em TEXT NOT NULL
);

-- Fallback sem R2: arquivo dividido em partes de até 1 MB
-- (limite do D1 é 2 MB por linha/BLOB; banco gratuito até 500 MB)
CREATE TABLE IF NOT EXISTS arquivo_partes (
  chave TEXT NOT NULL REFERENCES arquivos(chave) ON DELETE CASCADE,
  parte INTEGER NOT NULL,
  dados BLOB NOT NULL,
  PRIMARY KEY (chave, parte)
);

-- Seed das listas atuais (15 ministérios e 5 tipos)
INSERT OR IGNORE INTO listas (tipo, nome, ordem) VALUES
  ('ministerio', 'Casais', 1),
  ('ministerio', 'Cesta Básica', 2),
  ('ministerio', 'Diaconia', 3),
  ('ministerio', 'Escola biblica', 4),
  ('ministerio', 'Governo', 5),
  ('ministerio', 'Homens', 6),
  ('ministerio', 'Intercessão', 7),
  ('ministerio', 'Jovens', 8),
  ('ministerio', 'Limpeza', 9),
  ('ministerio', 'Louvor', 10),
  ('ministerio', 'Manutenção', 11),
  ('ministerio', 'Mulheres', 12),
  ('ministerio', 'Pastores', 13),
  ('ministerio', 'Reforma', 14),
  ('ministerio', 'Outros', 15),
  ('tipo', 'Alimentação', 1),
  ('tipo', 'Equipamento', 2),
  ('tipo', 'Material de Construção', 3),
  ('tipo', 'Limpeza', 4),
  ('tipo', 'Outros', 5);
