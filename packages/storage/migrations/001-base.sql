CREATE TABLE IF NOT EXISTS downloads (
  key text PRIMARY KEY,
  content bytea NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS osm_features (
  kind text NOT NULL,
  id bigint NOT NULL,
  tags jsonb NOT NULL,
  feature jsonb NOT NULL,
  PRIMARY KEY(kind,id)
);
CREATE INDEX IF NOT EXISTS osm_highway ON osm_features ((tags->>'highway'));
CREATE TABLE IF NOT EXISTS mapillary_signs (
  id text PRIMARY KEY,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  value text NOT NULL,
  code text,
  last_seen_at timestamptz,
  properties jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS sign_location ON mapillary_signs(lat,lng);
CREATE INDEX IF NOT EXISTS sign_code ON mapillary_signs(code);
CREATE TABLE IF NOT EXISTS quiz_questions (
  id text PRIMARY KEY,
  image_id text NOT NULL,
  question jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS photos (
  image_id text PRIMARY KEY,
  jpeg bytea NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS mapillary_points (LIKE mapillary_signs INCLUDING ALL);

-- Observations are kept separate across sources. A light head is not a junction.
CREATE OR REPLACE VIEW traffic_inventory AS
SELECT 'mapillary_sign' AS source,id, lat,lng,'sign' AS category,value,code,last_seen_at, properties AS details
FROM mapillary_signs
UNION ALL
SELECT 'mapillary_point',id,lat,lng,
 CASE WHEN value LIKE 'object--traffic-light--%' THEN 'signal_head'
      WHEN value='object--street-light' THEN 'street_lamp'
      WHEN value LIKE 'marking--discrete--arrow--%' THEN 'lane_arrow'
      WHEN value LIKE 'object--traffic-sign--%' THEN 'sign_observation'
      ELSE 'marking' END,value,code,last_seen_at,properties
FROM mapillary_points WHERE value LIKE 'object--traffic-light--%' OR value='object--street-light'
 OR value LIKE 'marking--%' OR value LIKE 'object--traffic-sign--%'
UNION ALL
SELECT 'osm_node',id::text,(feature->>'lat')::float8,(feature->>'lon')::float8,
 CASE WHEN tags->>'highway'='traffic_signals' THEN 'signal_node'
      WHEN tags->>'highway'='street_lamp' THEN 'street_lamp'
      WHEN tags ? 'traffic_sign' THEN 'sign'
      ELSE coalesce(tags->>'highway','other') END,
 coalesce(tags->>'traffic_sign',tags->>'highway'),null,null,tags FROM osm_features WHERE kind='node';

CREATE OR REPLACE VIEW osm_road_controls AS
SELECT n.id AS node_id, w.id AS way_id,w.tags->>'name' AS street, n.tags AS control,
  pos.ordinality AS position_on_way,coalesce(n.tags->>'traffic_signals:direction',n.tags->>'direction') AS direction
FROM osm_features w CROSS JOIN LATERAL jsonb_array_elements_text(w.feature->'nodes') WITH ORDINALITY AS pos(node_id,ordinality)
JOIN osm_features n ON n.kind='node' AND n.id=pos.node_id::bigint
WHERE w.kind='way';
