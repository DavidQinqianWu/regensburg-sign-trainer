# Regensburg sign trainer

A 3D driving trainer on the real road network of Regensburg and its surroundings, about 11 × 9 km with 773 km of roads including the A 3, A 93 and country roads. It is for practice only and not for navigation.

- **Roads** follow OpenStreetMap node by node, with lanes, turn arrows, one-way rules and turn restrictions. Heights come from the 1 m laser scan of the Bavarian survey office, read along the centre line of every road. Bridges and tunnels are solved from the crossings, since the scan has no deck heights.
- **Signals** stand where OpenStreetMap maps them. Their timing is simulated.
- **Signs** come from three sources, and every sign records which one: photo detections (Mapillary), OSM nodes, or inference from German traffic law. Inferred signs carry an orange band on the post. They can differ from the street. Posts that would stand on the estimated road surface move to its edge, or are left out if there is no room.
- **Surroundings** give the streets a face. From the main station to Bad Abbach, along the B 16 and along bus 16, they are measured: buildings with their true walls and roofs, the aerial photo on the ground, 70,000 trees and bushes at their real place and height, all from open data of the Bavarian survey office. Elsewhere they are OpenStreetMap outlines, trees and woods with mostly estimated heights. Street name signs, shops, churches and bus stops come from OpenStreetMap. Along bus 16 from Bad Abbach to the main station, wall colours, fences, shop signs and many house fronts come from street photos. Elsewhere wall colours, windows and shopfronts are invented. Buildings that touch the estimated road width are pushed back or trimmed.

See the [project structure guide (中文)](docs/architecture.md) for where to add a model, change an algorithm or extend the API.

## Run locally

Use Node 24, run `npm ci` and `npm run dev`, then open the [map](http://localhost:5173/?city) or the [3D streets](http://localhost:5173/). Both use the bundled `public/regensburg.json` and need no database, map download or API token. Open [看模型](http://localhost:5173/?car) to look at the vehicle models.

- Choose one of 15 starts in the settings or on the map, or zoom in and click any street to start there. Click the same street again to turn around. Click a sign to see its meaning and source.
- Use arrow keys to drive, Space to brake, Q/E for indicators and V for the camera. H shows hints, P pauses, R repeats the same start and traffic, N changes the traffic. See the [driving guide in Chinese](docs/driving.md).
- The badge beside the speed shows the limit in force. A dashed orange ring marks a limit inferred from the kind of road. Only limits tagged in OSM can cost points.
- Right of way at real junctions is not scored, because the signs there are not verified on site.

## Rebuild the map

`npm run data:regensburg` derives `public/regensburg.json` offline from `public/city.json`, `public/traffic.json`, `public/roadside.json`, `public/south.json` and `public/terrain.json` in under a minute. The code is in [core/regensburg](packages/core/regensburg/). Run it after each `npm run data:export`. `npm run data:roadside` refreshes foot and cycle paths, bus lanes and refuge islands from OpenStreetMap without a database, and `npm run data:surroundings` does the same for `public/surroundings.json` (buildings, trees, landmarks). The trainer still runs without that file. `npm run data:ground` loads aerial photos of the ground along the streets in [surveyRoute.ts](scripts/import/surveyRoute.ts) into `public/ground/`, one picture per 160 m tile, and continues where it stopped. Without them the drawn ground stays. `npm run data:aerial` reads roof colours, trees and kinds of ground out of the same photos. `npm run data:terrain -- <folder>` samples the survey's terrain model (DGM1, 850 MB of 1 km squares, downloaded into the folder once) into `public/terrain.json`, and a finer 5 m grid beside the drive to Bad Abbach into `public/relief.json`. Run it after new road data and before `data:regensburg`. The trainer still runs without the finer grid. `npm run data:south` refreshes `public/south.json`, the area along the B 16 down to Bad Abbach, from the OpenStreetMap API and public elevation tiles. It has no photo signs. The renderer builds 160 m tiles around the car and drops those far behind.

The original Three.js model follows the [first-generation BMW iX3 dimensions](https://www.press.bmwgroup.com/united-kingdom/article/attachment/T0311014EN_GB/488907#page=1), uniformly scaled to the trainer's 4.28 m bumper-to-bumper length. The driving camera and viewer share the same body panels, wheel positions and lights. The viewer tessellates curved surfaces more finely. The model, materials and reflections are generated locally without external model or image requests.

The [traffic models](apps/web/src/models/) use metres, face −Z and stand on Y = 0. Each model has its own TypeScript file. The viewer fits each one to the screen individually. Use 换色 to preview 12 hatchback colours, eight coats and six liveries each for the city bus and truck. Practice defaults to medium traffic. Large vehicles are limited to suitable routes with enough room. Use [an empty road](http://localhost:5173/?density=0) for solo practice. The simulation uses oriented body rectangles for collision checks and measures queues from bumper to bumper. Contact stops the drive even with live feedback off. See [trafficFootprint.ts](packages/core/algorithms/traffic/trafficFootprint.ts) for the dimensions.

Practice only simulates nearby traffic, 130–280 m around the car. Each vehicle recycles once it is far behind.

The former fictional map, Rainbow City, is no longer part of the app. `packages/core/practice` keeps its small course as a fixture for the engine tests, and `npm run data:practice` rebuilds its references.

The original import, comparison and validation tools remain available for data work. The [pilot comparisons](docs/pilots/README.md), [traffic inventory](docs/traffic-rules.md) and [previous roadmap](docs/roadmap.md) describe that mapped dataset and earlier prototypes.

## Optional data store

Use Node 24 and Docker Compose. If upgrading an existing installation on port 5438, follow [the migration guide](docs/postgis.md) **before** running the commands below. Keep the existing .env file and its database password. On a new machine copy .env.example to .env and add a Mapillary Client Token for online imports.

```sh
npm install
npm run db:up
npm run data:sync
npm run data:practice
```

Do not expose the development server to the internet.

## Storage and recovery

PostgreSQL 18 with PostGIS listens on 127.0.0.1 port 5439. Database sign_trainer, user trainer, password TRAINER_DB_PASSWORD in the ignored .env file. The Compose volume trainer-postgis persists across restarts. Avoid deleting the volume. The app does not schedule downloads or expire stored data.

| Command | Purpose |
| --- | --- |
| `npm run db:up` | Generate a password if absent and start and migrate the spatial database |
| `npm run db:migrate` | Apply pending migrations and verify migration history |
| `npm run db:check` | Check spatial indexes and projection against a local sample |
| `npm run data:sync` | Load local snapshots and fetch missing OSM, Mapillary and elevation entries, then regenerate source snapshots |
| `npm run data:offline` | Reprocess cached data with external downloads prohibited. Missing source entries fail the run |
| `npm run data:export` | Publish both map layers and their manifest from PostgreSQL |
| `npm run data:regensburg` | Rebuild the drivable map offline from the exported snapshot |
| `npm run data:south-signs` | Read road signs along bus 16 south of the city from Mapillary. Needs `MAPILLARY_TOKEN` in the environment |
| `npm run data:fronts` | Join what was read from street photos (`data/bus16/`) into `public/fronts.json` |
| `npm run data:practice` | Rebuild the references of the engine test course |
| `python3 scripts/import/facades/build.py <photo folder>` | Cut house fronts out of street photos into `public/facades/` and measure wall colours. The head of the script says what it needs |
| `npm run data:verify` | Compare files, road vertices, OSM identities, control links and Mapillary sign points with database records |
| `npm run data:validate` | Replay pilots and write city conflicts to reports/city-validation.json |
| `npm run data:correction` | Export a temporary database correction, revoke it and compare with the original snapshot |
| `npm run data:inference` | Compare withheld priority controls with conservative sign proposals |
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

The bounding box in packages/core/config.ts spans 48.98–49.06 N and 12.03–12.18 E, including parts of neighboring towns. No municipal data has been imported.

- [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [ODbL](https://opendatacommons.org/licenses/odbl/1-0/). The [Overpass API](https://overpass-api.de/) queries OSM. Its records share one key per element type and ID. The source layer stores road polylines, node order, access and lane tags. Projection uses local metres east and south of 49.028 N, 12.13 E. Missing lane counts and road widths can require estimates.
- [Mapillary map features](https://help.mapillary.com/hc/en-us/articles/115002332165-Map-features) are machine detections. All sign tile IDs, including uncatalogued and older signs, are stored independently of the quiz. Point features may include multiple views of a sign or signal. Candidate roads and estimated headings are uncertain. A missing observation cannot prove the absence of a sign. Historical detections can conflict. The original records remain in the database.
- Sign graphics use German [StVO Anlage 1](https://www.gesetze-im-internet.de/stvo_2013/anlage_1.html), [Anlage 2](https://www.gesetze-im-internet.de/stvo_2013/anlage_2.html) and [Anlage 3](https://www.gesetze-im-internet.de/stvo_2013/anlage_3.html). Files under public/signs use the numeric suffix of j0367-1_XXXX.jpg. Selected variants are mirrored or drawn. The simulator draws its sign faces locally.
- LoD2 building models, DOM20 surface model and the orthophotos below, all from the Bayerische Vermessungsverwaltung, www.geodaten.bayern.de, CC BY 4.0, changed: buildings are set on the ground of this map, trees are the difference between surface and ground.
- [Digital orthophotos DOP20](https://geodaten.bayern.de/opengeodata/OpenDataDetail.html?pn=dop20) of the Bayerische Vermessungsverwaltung, www.geodaten.bayern.de, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Shown on the ground beside the road, with softer shadows and added grain. They show the day of the flight, parked cars included. Roofs and tree crowns lean away from the point below the camera, so they can lie a few metres beside their base.
- [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/), [source attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md). Twenty Terrarium z13 tiles provide the terrain grid of `city.json`. Elevation samples are about 12.5 m apart locally. On the drivable map they only fill squares that the survey does not cover. The previous scripts/build/roads.py is only for the legacy local sample.
- [Digitales Geländemodell 1 m (DGM1)](https://geodaten.bayern.de/opengeodata/), Bayerische Vermessungsverwaltung – www.geodaten.bayern.de, CC BY 4.0, resampled. Heights of the ground, the rivers and the roads.
- House fronts along bus 16 (Bad Abbach to Regensburg Hauptbahnhof) come from street photos by [Mapillary](https://www.mapillary.com) contributors, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Colours, fences and signs were read from them (`public/fronts.json`). Some walls carry a cut-out of the photo itself, straightened, cropped and with adjusted colours (`public/facades/`, same licence). Both files list the photo IDs. Where no photo shows a house, its front is simulated.
- The [Mapillary photo quiz](https://help.mapillary.com/hc/en-us/articles/115001770409-CC-BY-SA-license-for-open-data) stores image IDs, boxes, camera poses and streets separately from image bytes. The local server saves available JPEGs, never signed URLs. The original bank has 225 questions with 224 distinct IDs. At initial import Graph returned no usable image URLs. A missing image cannot be reconstructed from a sign tile. The pre-existing quiz requires usable Graph responses or cached JPEGs.

The downloads table stores response bytes and exported snapshots. Query mapillary_signs, mapillary_points, osm_features, quiz_questions and photos directly. The traffic_inventory view labels observations by source and category. The osm_road_controls view links OSM nodes to ways by node ID. Inspect source data before relying on any assignment to a lane.

## Paired snapshots and corrections

`npm run data:offline` checks the complete input list before importing. `npm run data:export` publishes city.json and traffic.json with a shared SHA-256 manifest in snapshot.json. The offline course generator reads a specific pair and rejects mismatches. The database retains prior versions in map_snapshots. After an interrupted static export, run the export again before deploying all three files together. Keep the database private.

Inspect source_provenance for source IDs and known observation and import times. Historical import times can be null. For an independently checked sign, insert its exported marker ID, evidence, and a code and/or approach heading (clockwise degrees from north) in sign_corrections. Set revoked_at to now() on that correction to undo it. Run the export after either action. Corrections persist across imports. They change the public marker and expose a correction ID, while the evidence text stays in PostgreSQL. Never add training variations to raw observations.
