UPDATE records
SET value = json_set(value, '$.name', 'Caja 01'), revision = revision + 1
WHERE kind = 'terminal' AND id = 'caixa-01'
  AND json_extract(value, '$.name') = 'Caixa 01';

UPDATE records
SET value = json_set(value, '$.name', 'Administración'), revision = revision + 1
WHERE kind = 'user' AND json_extract(value, '$.role') = 'admin'
  AND json_extract(value, '$.name') IN ('Administração', 'AdministraÃ§Ã£o');
