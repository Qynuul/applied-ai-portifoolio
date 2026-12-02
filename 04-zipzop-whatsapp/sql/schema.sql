-- ZipZop · esquema Postgres (reconstruído a partir das queries dos workflows; sanitizado)

CREATE TABLE IF NOT EXISTS contatos (
  telefone        text PRIMARY KEY,           -- E.164 sem "+", ex.: 5571999999999
  nome            text,
  origem          text,                       -- organico | anuncio
  anuncio_id      text,
  aceite          boolean,                    -- NULL = nunca perguntado
  respondeu_em    timestamptz,
  opt_out         boolean NOT NULL DEFAULT false,
  opt_out_em      timestamptz,
  ultimo_contato  timestamptz
);

-- Prova de consentimento (LGPD): guarda a pergunta exata e a resposta, por evento
CREATE TABLE IF NOT EXISTS aceites (
  id             bigserial PRIMARY KEY,
  telefone       text NOT NULL REFERENCES contatos(telefone),
  acao           text NOT NULL CHECK (acao IN ('aceite', 'recusa', 'optout')),
  pergunta       text NOT NULL,
  resposta       text,
  wa_message_id  text,
  registrado_em  timestamptz NOT NULL DEFAULT now()
);

-- Idempotência: a Meta reentrega webhooks; wa_message_id único descarta duplicatas
CREATE TABLE IF NOT EXISTS mensagens (
  id             bigserial PRIMARY KEY,
  telefone       text NOT NULL,
  direcao        text NOT NULL CHECK (direcao IN ('entrada', 'saida')),
  tipo           text,
  conteudo       text,
  wa_message_id  text UNIQUE,
  criado_em      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS envios (
  id             bigserial PRIMARY KEY,
  telefone       text NOT NULL,
  template       text NOT NULL,
  wa_message_id  text UNIQUE,
  status         text,                        -- sent | delivered | read | failed
  erro           text,
  enviado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_em  timestamptz
);
CREATE INDEX IF NOT EXISTS envios_enviado_em_idx ON envios (enviado_em);

-- Interruptor global: o Guardião (W5) pausa; só uma pessoa despausa
CREATE TABLE IF NOT EXISTS controle (
  id             int PRIMARY KEY CHECK (id = 1),
  pausado        boolean NOT NULL DEFAULT false,
  motivo         text,
  limite_diario  int NOT NULL,
  atualizado_em  timestamptz
);
INSERT INTO controle (id, limite_diario) VALUES (1, 200) ON CONFLICT (id) DO NOTHING;
