CREATE TABLE records (
  kind TEXT NOT NULL,
  group_id TEXT NOT NULL,
  id TEXT NOT NULL,
  value TEXT NOT NULL CHECK (json_valid(value)),
  revision INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (kind, group_id, id)
) STRICT, WITHOUT ROWID;

CREATE INDEX shifts_by_date ON records (
  group_id, json_extract(value, '$.date')
) WHERE kind = 'shift';

CREATE UNIQUE INDEX events_by_sequence ON records (
  group_id, CAST(json_extract(value, '$.seq') AS INTEGER)
) WHERE kind = 'event';

CREATE INDEX administrative_audit_by_time ON records (
  CAST(json_extract(value, '$.at') AS INTEGER) DESC
) WHERE kind = 'audit';

CREATE TABLE mutation_guard (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  valid INTEGER NOT NULL CONSTRAINT current_snapshot CHECK (valid = 1)
) STRICT;

INSERT INTO mutation_guard (id, valid) VALUES (1, 1);

INSERT INTO records (kind, group_id, id, value) VALUES
  ('store', '', 'cachoeira', '{"name":"Cachoeira","active":true,"catalog":[],"catalogRevision":0}'),
  ('store', '', 'ingleses', '{"name":"Ingleses","active":true,"catalog":[],"catalogRevision":0}'),
  ('terminal', 'cachoeira', 'caixa-01', '{"name":"Caixa 01","active":true,"stock":0,"activeShiftId":null,"installationId":null,"operatorUid":null}'),
  ('terminal', 'ingleses', 'caixa-01', '{"name":"Caixa 01","active":true,"stock":0,"activeShiftId":null,"installationId":null,"operatorUid":null}');
