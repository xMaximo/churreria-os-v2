INSERT INTO records (kind, group_id, id, value) VALUES
  ('store','','foodtruck-3','{"name":"Ponta das Canas","active":true,"catalog":[],"catalogRevision":0,"rawStock":0}'),
  ('terminal','foodtruck-3','caixa-01','{"name":"Caja 01","active":true,"stock":0,"activeShiftId":null,"installationId":null}'),
  ('store','','churros-playa-1','{"name":"Carrito de playa Milli","active":true,"catalog":[],"catalogRevision":0,"rawStock":0}'),
  ('terminal','churros-playa-1','caixa-01','{"name":"Caja 01","active":true,"stock":0,"activeShiftId":null,"installationId":null}'),
  ('store','','churros-playa-2','{"name":"Carrito de playa Maxi","active":true,"catalog":[],"catalogRevision":0,"rawStock":0}'),
  ('terminal','churros-playa-2','caixa-01','{"name":"Caja 01","active":true,"stock":0,"activeShiftId":null,"installationId":null}'),
  ('store','','choripan-playa','{"name":"Carro de choripán","active":true,"catalog":[],"catalogRevision":0,"rawStock":0}'),
  ('terminal','choripan-playa','caixa-01','{"name":"Caja 01","active":true,"stock":0,"activeShiftId":null,"installationId":null}')
ON CONFLICT(kind,group_id,id) DO NOTHING;
