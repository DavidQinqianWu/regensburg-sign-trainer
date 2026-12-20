# Regensburg sign trainer

彩虹城 (Rainbow City) is a compact, fictional street network inspired by Regensburg. The 2.65 km network has 11 named roads and 15 junctions, counting the roundabout once. Street layout, sign placement, grades and signal timings are simulated. The city has no real-world location or official test status.

See the [project structure guide (中文)](docs/architecture.md) for where to add a model, change an algorithm or extend the API.

## Run locally

Use Node 24, run `npm ci` and `npm run dev`, then open the [traffic map](http://localhost:5173/?city) or [3D streets](http://localhost:5173/). Both use a bundled course and need no database, map download or API token. Older quiz, atlas and driving mode links open the same practice drive. Open [看模型](http://localhost:5173/?car) to rotate the BMW or choose another road user from the menu at the top.

- Use the traffic map to inspect 12 locations. Click a sign to see its meaning and approach direction. Choose a street in the sidebar and use the header link to enter 3D at the blue arrow. The plan and street view share the road surface and paint geometry.
- Start in the through/right lane. The left arrow has its own signal. The through lane first turns green eight simulation seconds after restart, even if the car is stationary. Stop-line feedback, the dashboard, both lamp heights, background traffic and replay use the same lane clocks.
- Follow the green line on the minimap or take a detour. The optional loop passes a lane drop, a STOP junction, a three-arm roundabout and a zebra crossing. It reconnects to the start without selecting a new task. The car accelerates independently of the speed limit. The speed display turns red when the rounded reading exceeds the posted limit by more than 5 km/h. This tolerance applies only to practice feedback. Each continuous speeding episode produces one replay event.
- Use arrow keys to drive, Space to brake, Q/E for indicators and V for the camera. Click the road and move the mouse to look into a live side mirror, then continue to the same-side blind spot. Each check gets its own tick once held long enough. Adjust mouse sensitivity in 设置. Click again to face forward and press Esc to release the mouse. Hold A/S/D for mirrors. Z/C remain available for keyboard shoulder checks. H shows hints and P pauses. R repeats the same start, signals and traffic. N changes the traffic when enabled. Pause or end a drive to save one starting scene in this browser. You can also bookmark the current URL. The event replay lasts until restart or navigation. See the [driving guide in Chinese](docs/driving.md).

The original Three.js model follows the [first-generation BMW iX3 dimensions](https://www.press.bmwgroup.com/united-kingdom/article/attachment/T0311014EN_GB/488907#page=1), uniformly scaled to the trainer's 4.28 m bumper-to-bumper length. The driving camera and viewer share the same body panels, wheel positions and lights. The viewer tessellates curved surfaces more finely. The model, materials and reflections are generated locally without external model or image requests.

The [traffic models](apps/web/src/models/) use metres, face −Z and stand on Y = 0. Each model has its own TypeScript file. The viewer fits each one to the screen individually. Use 换色 to preview 12 hatchback colours, eight coats and six liveries each for the city bus and truck. Practice defaults to medium traffic. Large vehicles are limited to suitable routes with enough room. Use [an empty road](http://localhost:5173/?density=0) for solo practice. The simulation uses oriented body rectangles for collision checks and measures queues from bumper to bumper. Contact stops the drive even with live feedback off. See [trafficFootprint.ts](packages/core/algorithms/traffic/trafficFootprint.ts) for the dimensions.

Practice only simulates nearby traffic. The course marks roads that can supply background cars. Every half second, the simulation checks for free entry points 65–120 m away, with shorter side and rear ranges. Existing cars can travel farther before recycling. The default targets are 12 motor vehicles on ordinary roads and 20 near the signals or roundabout. At 30 motor vehicles the simulation stops adding more. Riders and pedestrians are counted separately. Hatchbacks share geometry while retaining independent paint, lamps and wheel motion.

Try [Garden Street](http://localhost:5173/?street=garden&density=2) for the right-hand approach at the unsigned T or [the western ring road](http://localhost:5173/?street=west&density=2) for cyclists on the two-way red track. Only the eastbound approach at that T currently assesses crossing gaps in free driving. A long wait alone never counts as an error.

## Course references

`npm run data:practice` verifies the paired local snapshot in `public/` and regenerates `packages/core/practice/course.json` offline. It checks selected OSM connections, traffic controls and pinned sign examples, then groups the local sign records by code. A change to a required reference fails the check for review. The street plan in `packages/core/practice/practiceMap.ts` uses a 116 m block, an enlarged three-entry ring, a one-way street and gradients sampled along two roads. The 86 sign faces draw on 23 locally observed types plus a simulated lane merge. The bridge limit of 3.8 m is a training value, independent of the height-limit detections. See the [local inventory](docs/city-inventory.md) for counts, examples and limitations. User-provided street views informed the lane arrows, light heads, splitter island and merge. The page loads no street photos or city-wide map geometry.

`npm test` checks directed reachability, lane connections, turn clearances, ring entries and exits, marking positions, sign sightlines and the small scenery budget. Keep these checks in place when extending the city.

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
| `npm run data:practice` | Rebuild course references offline from the exported snapshot |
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
- [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/), [source attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md). Twenty Terrarium z13 tiles provide the terrain grid. Elevation samples are about 12.5 m apart locally. The previous scripts/build/roads.py is only for the legacy local sample.
- The [Mapillary photo quiz](https://help.mapillary.com/hc/en-us/articles/115001770409-CC-BY-SA-license-for-open-data) stores image IDs, boxes, camera poses and streets separately from image bytes. The local server saves available JPEGs, never signed URLs. The original bank has 225 questions with 224 distinct IDs. At initial import Graph returned no usable image URLs. A missing image cannot be reconstructed from a sign tile. The pre-existing quiz requires usable Graph responses or cached JPEGs.

The downloads table stores response bytes and exported snapshots. Query mapillary_signs, mapillary_points, osm_features, quiz_questions and photos directly. The traffic_inventory view labels observations by source and category. The osm_road_controls view links OSM nodes to ways by node ID. Inspect source data before relying on any assignment to a lane.

## Paired snapshots and corrections

`npm run data:offline` checks the complete input list before importing. `npm run data:export` publishes city.json and traffic.json with a shared SHA-256 manifest in snapshot.json. The offline course generator reads a specific pair and rejects mismatches. The database retains prior versions in map_snapshots. After an interrupted static export, run the export again before deploying all three files together. Keep the database private.

Inspect source_provenance for source IDs and known observation and import times. Historical import times can be null. For an independently checked sign, insert its exported marker ID, evidence, and a code and/or approach heading (clockwise degrees from north) in sign_corrections. Set revoked_at to now() on that correction to undo it. Run the export after either action. Corrections persist across imports. They change the public marker and expose a correction ID, while the evidence text stays in PostgreSQL. Never add training variations to raw observations.
