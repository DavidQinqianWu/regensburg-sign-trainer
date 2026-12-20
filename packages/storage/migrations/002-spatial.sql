CREATE EXTENSION IF NOT EXISTS postgis;

-- Source records remain unchanged. Geography distances are in metres.
CREATE INDEX signs_geo ON mapillary_signs USING gist
  ((ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography));
CREATE INDEX points_geo ON mapillary_points USING gist
  ((ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography));
