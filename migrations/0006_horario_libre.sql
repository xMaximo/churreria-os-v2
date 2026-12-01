UPDATE records SET value=json_set(value,'$.flexible',json('true')), revision=revision+1
WHERE kind='store' AND json_extract(value,'$.flexible') IS NULL;

UPDATE records SET value=json_set(value,'$.flexible',json('true')), revision=revision+1
WHERE kind='shift' AND json_extract(value,'$.status')='open' AND json_extract(value,'$.flexible') IS NULL;
