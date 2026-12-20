"""Extract surface roads and Terrarium elevations. See README for inputs."""
import json
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

def tags(node):
    return {t.get("k"): t.get("v") for t in node.findall("tag")}

doc = ET.parse(sys.argv[1])
nodes = {}
for n in doc.findall("node"):
    x = (float(n.get("lon")) - 12.13) * 72945
    z = (49.028 - float(n.get("lat"))) * 111195
    nodes[n.get("id")] = (round(x, 2), round(z, 2), tags(n))

roads = []
for way in doc.findall("way"):
    t = tags(way)
    kind = t.get("highway", "").split("_")[0]
    if kind not in ("primary", "secondary", "tertiary", "unclassified", "residential", "living", "trunk"):
        continue
    if t.get("tunnel") == "yes" or t.get("layer", "0") != "0" or t.get("area") == "yes":
        continue
    points = [nodes[n.get("ref")] for n in way.findall("nd")]
    one = t.get("oneway") == "yes"
    lanes = int(t.get("lanes", 1 if one else 2))
    forward = int(t.get("lanes:forward", lanes if one else lanes - int(t.get("lanes:backward", 1))))
    if "turn:lanes:backward" in t and "lanes:forward" not in t:
        forward = max(1, lanes - len(t["turn:lanes:backward"].split("|")))
    road = dict(id=int(way.get("id")), name=t.get("name", ""), lanes=lanes, forward=forward,
                marked=t.get("lane_markings") != "no", points=[[x,z] for x,z,_ in points])
    for key, field in [("turn:lanes" if one else "turn:lanes:forward","turn"),("turn:lanes:backward","back")]:
        if key in t:
            road[field] = t[key].split("|")
    for i, (_, _, tag) in enumerate(points):
        if tag.get("highway") == "traffic_signals" or tag.get("traffic_sign") == "DE:206":
            direction = tag.get("traffic_signals:direction", tag.get("direction"))
            road.setdefault("controls", []).append(dict(index=i, reverse=direction=="backward",
                stop=tag.get("traffic_sign")=="DE:206"))
    roads.append(road)

# Keep the raw encoded heights (16-bit integer part and 8-bit fraction).
tiles = []
for path in sys.argv[2:4]:
    rgb = subprocess.check_output(["magick", path, "-depth", "8", "rgb:-"])
    assert len(rgb) == 256 * 256 * 3
    tiles.append(rgb)
heights = []
for y in range(12, 166):
    row = b"".join(tile[y*768:(y+1)*768] for tile in tiles)
    heights.append([round(int.from_bytes(row[i:i+3], "big")/256-32768, 2) for i in range(150*3, 380*3, 3)])
Path("public/roads.json").write_text(json.dumps(dict(roads=roads, heights=heights), separators=(",",":")))
