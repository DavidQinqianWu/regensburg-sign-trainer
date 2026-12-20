# Offline driving samples

`driving-roads.json` contains 22 complete exported way records from [public/city.json at bd24c7e](https://github.com/DavidQinqianWu/regensburg-sign-trainer/blob/bd24c7e7946e4acab308c7988d26fe224ec0f8d0/public/city.json) in export order. This subset covers the eight lesson approaches and exits plus the pilots below. [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).

Run `node --test tests/roads/roads.test.ts tests/driving/drivingSession.test.ts` from the repository root with Node 24. Directions follow the exported node order unless marked reverse. Bearings use degrees clockwise from north. The topology tests use a flat placeholder grid. These are regression expectations for a local model. Missing neighboring ways can change node degrees, and a shared node alone cannot establish legal access or priority.

| Pilot | Way and node order | Expected model result | Unverified on site |
| --- | --- | --- | --- |
| Gärtnerstraße | Way 5098134, reverse from 34826283 via 8171471547 toward 3140869116 | One approaching lane, STOP at 8171471547, heading about 40° | Sign face, exact stop line |
| Odessa-Ring | Way 253066923 from 2590470810 via 8220568956 toward 2590470814 | Signal approach at about 40°. Left, left or through, right | Current arrows, lamp assignment and timing |
| Hunsrückstraße | Approach 1084459486 to 317954217, then way 28923694 via 3997635894 | Ten segments return to the same entry node | Signs and accessible exits |
| A 93 entry | Link 16956896 → node 1043345736 → motorway 308799832 | Nearest road switches to the motorway 10 m beyond the join | Merge markings, limits and sign positions |
| A 93 exit | Motorway 365968092 → node 236182 → link 4051450 | Nearest road switches to the link 10 m beyond the join | Exit arrows, limits and sign positions |

The right turn in lesson 8 also needs ways 917025614 and 917025615 at node 2590470814. Keeping only the approach and exit removes the junction from the degree-based model and disables the free-drive indicator check. The replay starts on Odessa-Ring, coasts through the simulated green and turns onto Donaustaufer Straße (240615971). The same inputs should produce a single warning without the right indicator and none with it.

## Rebuild from the pinned export

The fixture doubles as the way ID list. To update the baseline deliberately, replace the revision in the command, inspect the diff and review changed expectations. Normal imports leave this file untouched.

```sh
git show bd24c7e:public/city.json | node -e '
const fs = require("node:fs");
const path = "tests/fixtures/driving-roads.json";
const ids = new Set(JSON.parse(fs.readFileSync(path, "utf8")).map(r => r.id));
const ways = JSON.parse(fs.readFileSync(0, "utf8")).roads.filter(r => ids.has(r.id));
if (ways.length !== 22 || new Set(ways.map(r => r.id)).size !== ids.size)
  throw Error("Review changed way IDs before updating the samples");
fs.writeFileSync(path, "[\n" + ways.map(r => "  " + JSON.stringify(r)).join(",\n") + "\n]\n");
'
```
