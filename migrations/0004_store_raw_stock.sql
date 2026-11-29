-- Carry forward each register's last synchronized count, including open shifts.
UPDATE records AS shop
SET value = json_set(value, '$.rawStock', (
  SELECT COALESCE(SUM(COALESCE(json_extract(turn.value, '$.stock'), json_extract(till.value, '$.stock'), 0)), 0)
  FROM records AS till
  LEFT JOIN records AS turn ON turn.kind = 'shift' AND turn.group_id = shop.id
    AND turn.id = json_extract(till.value, '$.activeShiftId')
  WHERE till.kind = 'terminal' AND till.group_id = shop.id
)), revision = revision + 1
WHERE shop.kind = 'store' AND json_extract(shop.value, '$.rawStock') IS NULL;
