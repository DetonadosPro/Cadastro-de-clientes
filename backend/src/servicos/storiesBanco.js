async function criarEstruturaStories(banco) {
  await banco.query(`CREATE TABLE IF NOT EXISTS stories_config (
    id INTEGER PRIMARY KEY CHECK (id = 1), ativo BOOLEAN NOT NULL DEFAULT FALSE,
    inicio TEXT NOT NULL DEFAULT '', fim TEXT NOT NULL DEFAULT '',
    horarios JSONB NOT NULL DEFAULT '["09:00","12:00","16:00","19:00"]',
    redes TEXT[] NOT NULL DEFAULT ARRAY['INSTAGRAM','FACEBOOK'], versao INTEGER NOT NULL DEFAULT 1,
    atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await banco.query('INSERT INTO stories_config(id) VALUES (1) ON CONFLICT DO NOTHING');
  await banco.query(`CREATE TABLE IF NOT EXISTS stories_conexao (
    id INTEGER PRIMARY KEY CHECK (id = 1), credenciais TEXT, opcoes TEXT, nonce TEXT, aplicativo TEXT,
    atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await banco.query('INSERT INTO stories_conexao(id) VALUES (1) ON CONFLICT DO NOTHING');
  await banco.query(`CREATE TABLE IF NOT EXISTS stories_artes (
    id UUID PRIMARY KEY, nome TEXT NOT NULL, conteudo BYTEA,
    hash TEXT NOT NULL, publico UUID NOT NULL UNIQUE, ativo BOOLEAN NOT NULL DEFAULT TRUE,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(), removido_em TIMESTAMPTZ
  )`);
  await banco.query("ALTER TABLE stories_artes ADD COLUMN IF NOT EXISTS categoria TEXT NOT NULL DEFAULT 'FONADA' CHECK (categoria IN ('FONADA','AO_VIVO'))");
  await banco.query(`CREATE TABLE IF NOT EXISTS stories_publicacoes (
    id UUID PRIMARY KEY, chave TEXT NOT NULL, rede TEXT NOT NULL CHECK (rede IN ('INSTAGRAM','FACEBOOK')),
    arte_id UUID NOT NULL REFERENCES stories_artes(id), agendado_em TIMESTAMPTZ NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDENTE' CHECK (status IN
      ('PENDENTE','PREPARANDO','PUBLICANDO','PUBLICADO','FALHOU','INCERTO','CANCELADO','EXPIRADO')),
    preparacao_id TEXT, publicacao_id TEXT, conta_id TEXT, erro TEXT,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(), atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(chave, rede)
  )`);
  await banco.query('CREATE INDEX IF NOT EXISTS idx_stories_fila ON stories_publicacoes(status, agendado_em)');
  await banco.query('CREATE INDEX IF NOT EXISTS idx_stories_arte ON stories_publicacoes(arte_id)');
}

module.exports = { criarEstruturaStories };
