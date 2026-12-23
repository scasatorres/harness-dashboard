CREATE TABLE sessions (
  id text PRIMARY KEY,
  summary jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE quota_readings (
  at bigint NOT NULL,
  reading jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (at, reading)
);

CREATE TABLE catalog (
  id integer PRIMARY KEY CHECK (id = 1),
  catalog jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
