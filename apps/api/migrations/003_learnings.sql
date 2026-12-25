CREATE TABLE learnings (
  id integer PRIMARY KEY CHECK (id = 1),
  notes jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
