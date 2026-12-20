-- Unknown historical import times must stay unknown. Timestamp future inserts and
-- material changes, never infer an observation time from a download or a rebuild.
ALTER TABLE osm_features ADD COLUMN imported_at timestamptz;
ALTER TABLE mapillary_signs ADD COLUMN imported_at timestamptz;
ALTER TABLE mapillary_points ADD COLUMN imported_at timestamptz;

CREATE FUNCTION stamp_source_import() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.imported_at := statement_timestamp();
  RETURN NEW;
END;
$$;
CREATE TRIGGER stamp_import BEFORE INSERT OR UPDATE ON osm_features
  FOR EACH ROW EXECUTE FUNCTION stamp_source_import();
CREATE TRIGGER stamp_import BEFORE INSERT OR UPDATE ON mapillary_signs
  FOR EACH ROW EXECUTE FUNCTION stamp_source_import();
CREATE TRIGGER stamp_import BEFORE INSERT OR UPDATE ON mapillary_points
  FOR EACH ROW EXECUTE FUNCTION stamp_source_import();

CREATE VIEW source_provenance AS
SELECT 'osm_' || kind AS source, id::text AS source_id,
       (feature->>'timestamp')::timestamptz AS observed_at, imported_at
FROM osm_features
UNION ALL SELECT 'mapillary_sign', id, last_seen_at, imported_at FROM mapillary_signs
UNION ALL SELECT 'mapillary_point', id, last_seen_at, imported_at FROM mapillary_points;

-- Marker IDs use "osm-<node id>" for OSM signs and the raw ID for Mapillary.
-- Heading is the driver's approach in degrees clockwise from north.
CREATE TABLE sign_corrections (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sign_id text NOT NULL CHECK (btrim(sign_id) <> ''),
  code text CHECK (btrim(code) <> ''),
  heading double precision CHECK (heading >= 0 AND heading < 360),
  evidence text NOT NULL CHECK (btrim(evidence) <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  CHECK (code IS NOT NULL OR heading IS NOT NULL)
);
CREATE UNIQUE INDEX one_active_correction ON sign_corrections (sign_id)
  WHERE revoked_at IS NULL;

-- Immutable pairs. The current manifest and legacy aliases live in downloads
-- and advance together in the transaction that appends a verified pair.
CREATE TABLE map_snapshots (
  version text PRIMARY KEY,
  city bytea NOT NULL,
  traffic bytea NOT NULL,
  inputs jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (version = encode(sha256(convert_to(
    encode(sha256(city), 'hex') || ':' || encode(sha256(traffic), 'hex'),
    'UTF8')), 'hex'))
);
