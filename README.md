# Regensburg sign trainer

Local 3D driving, an interactive road atlas and a street photo quiz for Regensburg. The road and sign layers come from local snapshots. They are incomplete, can be out of date and are unsuitable for navigation or determining legal right of way. No official driving test routes are included.

See the [driving guide (中文)](docs/driving.md), [map comparisons](docs/pilots/README.md), [traffic rules and limitations](docs/traffic-rules.md), [development roadmap](docs/roadmap.md) and [GitHub task tracker](https://github.com/DavidQinqianWu/regensburg-sign-trainer/issues/1).

## Run locally

For a quick drive using the bundled map, run `npm ci` with Node 24 and then `npm run dev`. No online map import is needed. The following steps also set up a local data store for further imports.

Use Node 24 and Docker Compose. If upgrading an existing installation on port 5438, follow [the migration guide](docs/postgis.md) **before** running the commands below. Keep the existing .env file and its database password. On a new machine copy .env.example to .env and add a Mapillary Client Token for online imports.

```sh
npm install
npm run db:up
npm run data:sync
npm run dev
```

Open [the road atlas](http://localhost:5173/?map), [3D](http://localhost:5173/) or [the quiz](http://localhost:5173/?quiz). Vite dev and preview serve the local PostgreSQL snapshots first and fall back to static files for the road network, signs and quiz metadata. The quiz's local street layer and photo cache need the Vite server and database. Do not expose the development server to the internet.

- Search street names, cycle through roundabouts or STOP nodes and click a road to enter free drive nearby. Zoom in to inspect mapped signs. The optional raw observation layer distinguishes detected light heads and sign surfaces from mapped nodes.
- Inspect the training car in the [360° viewer](http://localhost:5173/?car). Drag or use arrow keys to orbit, scroll or pinch to zoom and Shift-drag to pan. A preset resets the view. Try steering and rolling the wheels in either direction, then check the indicators, brake lights and reversing lights. During replay, select **侧视** to see wheel motion and the car's position relative to the stop line.
- Drive with arrow keys. Release Down and press again to reverse. Space brakes, Q/E toggle indicators, H gives hints, R restarts and P pauses. Hold A/S/D to look in the left, centre and right mirrors and Z/C for shoulder views. Simulated inputs cannot establish actual attention.
- Select familiarization, training or a mock exam. Try [right-before-left](http://localhost:5173/?mode=training&topic=right-before-left&seed=1), a [simulated construction zone](http://localhost:5173/?mode=training&topic=works) or a [German-language mock route](http://localhost:5173/?mode=exam). Settings control traffic, optional hazards and the scene seed. Speed grading defaults to off and applies only to the explicit temporary training limit. Unknown geometry or control assignments skip the affected check.
- Lights use independent simulated controllers. Guided signal lessons give the entry its first green at eight seconds. If the route also has a forward signal before its finish gate on the same controller, that exit gets the next slot. One other approach or crossing takes a turn before the route repeats. The lesson caption counts down the current simulated phase. Unmatched lamp heads stay dark. Free driving and mock exams retain their seeded schedules. STOP exercises use a three-metre stopping window. Local traffic actors follow a limited set of modeled paths. End a drive for a timeline, event locations, feedback and session replay. The most recent exam summary and up to 50 practice outcomes are stored in the browser. Frame-by-frame playback lasts until restart or navigation.

## Road preview

Open [the Odessa-Ring roundabout](http://localhost:5173/?map&pilot=2) or choose a residential crossing, arterial, A 93 merge or A 93 exit. Click a road to inspect an approach, switch direction on a two-way road and start driving. The blue arrow is the start, green branches are modeled choices. Numbered ring exits start after the selected entrance. The map and driving HUD estimate distance along the road to the next matched junction.

The routing graph uses exported OSM node order, access tags, directions and static turn restrictions through a single node. It models an ordinary passenger car without special access. It excludes conditional access and uncertain directions. Check `city.routing.unsupported` for lane-specific access, multi-way and conditional turn restrictions and unresolved references. These rules are not fully modeled. Split junction detection uses names, geometry and direction. Road geometry remains visible even where the car cannot start. Steering is free and the simulator does not enforce every restriction.

In free drive the indicator check uses matched incoming and outgoing segments. It skips uncertain transitions and ordinary bends. Following a roundabout does not require a left indicator in the model. The exit check looks for the right indicator. Sparse, ambiguous or stale map data can still cause missed or incorrect feedback. Missing signs and simulated signals are unsuitable for navigation.

The original Three.js model follows the [first-generation BMW iX3 dimensions](https://www.press.bmwgroup.com/united-kingdom/article/attachment/T0311014EN_GB/488907#page=1), uniformly scaled to the trainer's 4.28 m bumper-to-bumper length. The driving camera and viewer share the same body panels, wheel positions and lights. The viewer tessellates curved surfaces more finely. The model, materials and reflections are generated locally without external model or image requests.

## Storage and recovery

PostgreSQL 18 with PostGIS listens on 127.0.0.1 port 5439. Database sign_trainer, user trainer, password TRAINER_DB_PASSWORD in the ignored .env file. The Compose volume trainer-postgis persists across restarts. Avoid deleting the volume. The app does not schedule downloads or expire stored data.

| Command | Purpose |
| --- | --- |
| `npm run db:up` | Generate a password if absent and start and migrate the spatial database |
| `npm run db:migrate` | Apply pending migrations and verify migration history |
| `npm run db:check` | Check spatial indexes and projection against a local sample |
| `npm run data:sync` | Load local snapshots and fetch missing OSM, Mapillary and elevation entries, then regenerate the atlas |
| `npm run data:offline` | Reprocess cached data with external downloads prohibited. Missing source entries fail the run |
| `npm run data:export` | Publish both map layers and their manifest from PostgreSQL |
| `npm run data:verify` | Compare files, road vertices, OSM identities, control links and Mapillary sign points with database records |
| `npm run data:validate` | Replay pilots and write city conflicts to reports/city-validation.json |
| `npm run data:correction` | Export a temporary database correction, revoke it and compare with the original snapshot |
| `node scripts/check-inference.ts` | Compare withheld priority controls with conservative sign proposals |
| `npm run data:stats` | Local row counts, image coverage and database size |
| `npm run data:photos` | Retry missing quiz JPEGs only. Requires Graph access |
| `npm run questions` | Rebuild the random photo quiz, using cached tiles and successful Graph and Nominatim responses. New candidates can require API calls |
| `npm run db:backup` | Write a private custom pg_dump archive to ~/Library/Application Support/Regensburg Sign Trainer/Backups |
| `npm test` | Check driving logic, projections and network topology |

A cache hit remains unchanged. Sync fills missing entries without automatically refreshing old records. Query text is part of each Overpass cache key. The offline workflow reads the bundled legacy roads.json and questions.json files and uses the database for remote content. The scripts do not automatically remove features that disappear upstream. Keep a separate backup before a future refresh.

To verify a backup without replacing the active database, choose a **new** database name and use the actual archive path.

```sh
docker compose exec -T postgres createdb -U trainer trainer_restore
docker compose exec -T postgres pg_restore --exit-on-error --no-owner -U trainer -d trainer_restore < "/absolute/path/to/backup.dump"
```

## Source data and accuracy

The bounding box in src/config.ts spans 48.98–49.06 N and 12.03–12.18 E, including parts of neighboring towns. No municipal data has been imported.

- [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [ODbL](https://opendatacommons.org/licenses/odbl/1-0/). The [Overpass API](https://overpass-api.de/) queries OSM. Its records share one key per element type and ID. The original smaller OSM XML extract remains archived. The generated city layer uses OSM road polylines, ordered node IDs, names, junction, bridge, tunnel and lane tags. Only cached pedestrian and bicycle paths are drawn separately. Tracks and area features are omitted. Service roads and pedestrian streets shown on the map do not imply driving permission. A connected roundabout may span several ways. Mini roundabouts use separate point records. Geometry is locally projected in metres east and south of 49.028 N, 12.13 E. The model uses total road width tags when available, otherwise a 3.35 m lane width, and can infer lane counts. Road paint, signal poles and stop lines are approximate. Crossings at different levels use a simplified cutaway in 3D. No surveyed bridge heights or tunnel interiors are available.
- [Mapillary map features](https://help.mapillary.com/hc/en-us/articles/115002332165-Map-features) are machine detections. All sign tile IDs, including uncatalogued and older signs, are stored independently of the quiz. Point features may include multiple views of a sign or signal. The atlas preserves source coordinates. Nearby street matches are candidates only. Heading is a recorded feature direction when available, otherwise a photo view or a nearest-road estimate. Unmatched signs with no heading face the camera as informational markers. Orange ticks indicate unverified orientation. Unknown content is marked with a question mark in 3D. Historical signs can conflict. The display approximates height and stacking. Duplicate street lamps are filtered by proximity and poles inside lanes are hidden. The original records remain in the database.
- Sign graphics use German [StVO Anlage 1](https://www.gesetze-im-internet.de/stvo_2013/anlage_1.html), [Anlage 2](https://www.gesetze-im-internet.de/stvo_2013/anlage_2.html) and [Anlage 3](https://www.gesetze-im-internet.de/stvo_2013/anlage_3.html). Files under public/signs use the numeric suffix of j0367-1_XXXX.jpg. Selected variants are mirrored or drawn. The renderer does not invent destinations, height restrictions or unobserved text.
- [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/), [source attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md). Twenty Terrarium z13 tiles provide the terrain grid. Elevation samples are about 12.5 m apart locally. The previous scripts/build-roads.py is only for the legacy local sample.
- The [Mapillary photo quiz](https://help.mapillary.com/hc/en-us/articles/115001770409-CC-BY-SA-license-for-open-data) stores image IDs, boxes, camera poses and streets separately from image bytes. The local server saves available JPEGs, never signed URLs. The original bank has 225 questions with 224 distinct IDs. At initial import Graph returned no usable image URLs. A missing image cannot be reconstructed from a sign tile. The pre-existing quiz requires usable Graph responses or cached JPEGs.

The downloads table stores response bytes and exported snapshots. Query mapillary_signs, mapillary_points, osm_features, quiz_questions and photos directly. The traffic_inventory view labels observations by source and category. The osm_road_controls view links OSM nodes to ways by node ID. Inspect source data before relying on any assignment to a lane.

## Paired snapshots and corrections

`npm run data:offline` checks the complete input list before importing. `npm run data:export` publishes city.json and traffic.json with a shared SHA-256 manifest in snapshot.json. The application fetches one specific version of both files and rejects mismatches. Static hosting requires HTTPS or localhost for Web Crypto. The database retains prior versions in map_snapshots. After an interrupted static export, run the export again before deploying all three files together. Keep the database private.

Inspect source_provenance for source IDs and known observation and import times. Historical import times can be null. For an independently checked sign, insert its exported marker ID, evidence, and a code and/or approach heading (clockwise degrees from north) in sign_corrections. Set revoked_at to now() on that correction to undo it. Run the export after either action. Corrections persist across imports. They change the public marker and expose a correction ID, while the evidence text stays in PostgreSQL. Never add training variations to raw observations.
