-- Preserve the original accounting record for the five verified, closed Pix-only transactions.
CREATE TABLE merma_20261207 AS
SELECT e.group_id AS event_group, e.id AS event_id, s.id AS shift_id, s.group_id AS store_id,
       json_extract(s.value,'$.date') AS day_id, e.value AS original,
       json_extract(e.value,'$.items[0].quantity') AS units, json_extract(e.value,'$.amount') AS cents
FROM records e JOIN records s ON s.kind='shift' AND e.group_id=s.group_id||'/'||s.id
WHERE e.kind='event' AND s.group_id='ingleses' AND json_extract(s.value,'$.status')='closed'
  AND e.id IN ('3b1ca740-9093-4f10-a651-a8b147d45a56','8b080fea-223a-483b-ac27-a4c1a2e07151','0eb90123-b414-4b9a-87cd-efe08da5e903','f571efc6-2326-434e-9bf2-1846f9fc376d','07358c98-0b45-4802-8bd3-332b9470c1b0')
  AND json_extract(e.value,'$.kind')='sale' AND json_array_length(e.value,'$.items')=1
  AND lower(trim(json_extract(e.value,'$.items[0].name')))='merma' AND json_extract(e.value,'$.items[0].unitPrice')=1
  AND json_extract(e.value,'$.amount')=json_extract(e.value,'$.payments.pix')
  AND json_extract(e.value,'$.voidedBy') IS NULL AND coalesce(json_extract(e.value,'$.cashRefunded'),0)=0;

INSERT INTO records(kind,group_id,id,value)
SELECT 'waste-original',event_group,event_id,original FROM merma_20261207;

UPDATE records AS e SET value=json_set(json_remove(e.value,'$.items','$.amount','$.payments'),
  '$.kind','waste','$.quantity',m.units,'$.reason','Registro anterior sin motivo especificado'),revision=revision+1
FROM merma_20261207 AS m WHERE e.kind='event' AND e.group_id=m.event_group AND e.id=m.event_id;

WITH deltas AS (
  SELECT 'shift' AS kind,store_id AS g,shift_id AS id,count(*) AS orders,sum(units) AS units,sum(cents) AS cents
  FROM merma_20261207 GROUP BY store_id,shift_id
  UNION ALL
  SELECT 'day',store_id,day_id,count(*),sum(units),sum(cents) FROM merma_20261207 GROUP BY store_id,day_id
)
UPDATE records AS r SET value=json_set(r.value,
  '$.totals.gross',json_extract(r.value,'$.totals.gross')-d.cents,
  '$.totals.pix',json_extract(r.value,'$.totals.pix')-d.cents,
  '$.totals.sold',json_extract(r.value,'$.totals.sold')-d.orders,
  '$.totals.waste',coalesce(json_extract(r.value,'$.totals.waste'),0)+d.units), revision=revision+1
FROM deltas d WHERE r.kind=d.kind AND r.group_id=d.g AND r.id=d.id;

DROP TABLE merma_20261207;

-- The button is built into the register. Remove redundant priced entries from future catalogs.
UPDATE records AS s SET value=json_set(value,'$.catalog',json((
  SELECT json_group_array(json(p.value)) FROM json_each(s.value,'$.catalog') p
  WHERE lower(trim(json_extract(p.value,'$.name')))<>'merma'
)), '$.catalogRevision',coalesce(json_extract(value,'$.catalogRevision'),0)+1), revision=revision+1
WHERE kind='store' AND EXISTS (SELECT 1 FROM json_each(s.value,'$.catalog') p WHERE lower(trim(json_extract(p.value,'$.name')))='merma');
