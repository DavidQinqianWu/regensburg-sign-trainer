import * as L from "leaflet";
import {
  approachMap,
  describeExit,
  pilots,
  shapes,
} from "#core/algorithms/roads/approaches.ts";
import { clamp, distance, move } from "#core/algorithms/roads/geometry.ts";
import type { Network } from "#core/algorithms/roads/network.ts";
import type { Point } from "#core/data/roads.ts";
import type { DirectedEdge } from "#core/algorithms/roads/routing.ts";
import {
  laneConnections,
  lanesFor,
  sidePaths,
  roadWidth,
} from "#core/algorithms/roads/lanes.ts";

export function installPicker(
  map: L.Map,
  net: Network,
  ll: (p: Point) => L.LatLngTuple,
  model: ReturnType<typeof approachMap>,
  evidence?: (edge: DirectedEdge) => string,
) {
  const { junctions, graph, branches, unresolved } = model;
  const panel = document.getElementById("selected-road")!;
  const highlights = L.layerGroup().addTo(map);
  const buttons = document.getElementById("pilots")!;
  map.createPane("approach").style.zIndex = "425";
  const point = (e: DirectedEdge, end: boolean) =>
    e.road.points[e.i + Number(end !== e.reverse)]!;
  function paint(path: Point[], color: string, weight: number) {
    L.polyline(path.map(ll), {
      color,
      weight,
      opacity: 0.94,
      pane: "approach",
      interactive: false,
    }).addTo(highlights);
  }
  function clear() {
    panel.hidden = true;
    highlights.clearLayers();
    buttons
      .querySelectorAll("button")
      .forEach((b) => b.setAttribute("aria-pressed", "false"));
  }

  function choose(
    s: Network["segments"][number],
    at: number,
    reverse = false,
    pilot = -1,
  ) {
    clear();
    map.closePopup();
    buttons.children[pilot]?.setAttribute("aria-pressed", "true");
    panel.hidden = false;
    const { road, i } = s;
    const start = move(s.a, s.yaw, clamp(at, 0, s.length));
    const yaw = s.yaw + (reverse ? Math.PI : 0);
    const heading = ["北", "东北", "东", "东南", "南", "西南", "西", "西北"][
      (Math.round((yaw * 4) / Math.PI) + 8) % 8
    ];
    const edge = junctions.edge(road.id, i, reverse);
    const preview = edge && model.preview(edge);
    const length = preview?.remaining(start) ?? Infinity;
    const ahead = length <= 400 ? preview?.junction : undefined;
    const path = preview && ahead ? [start, ...preview.path] : [start];
    const exits = ahead ? branches(ahead) : [];
    const laneInfo = document.getElementById("lane-info")!;
    const lanes = lanesFor(road, reverse);
    const profile = road.profile;
    const paths = new Set(
      sidePaths(road).map((p) =>
        p.kind === "sidewalk" ? "人行道" : "自行车道",
      ),
    );
    const slope = net.grade(start, yaw) * 100;
    const count =
      profile?.directionSource === "shared"
        ? "双向共用 1 车道"
        : "本向 " + lanes.length + " 车道";
    laneInfo.textContent = [
      count +
        (!profile ||
        profile.countSource === "default" ||
        profile.directionSource === "default"
          ? "（估）"
          : ""),
      "全宽 " +
        Number(roadWidth(road).toFixed(2)) +
        " m" +
        (profile?.widthSource === "width" ? "" : "（估）"),
      road.bridge
        ? "桥面"
        : road.tunnel
          ? "隧道"
          : s.length > 2
            ? "地形坡度约 " + slope.toFixed(1) + "%"
            : "",
      ...paths,
    ]
      .filter(Boolean)
      .join(" · ");
    const arrows: Record<string, string> = {
      left: "←",
      through: "↑",
      right: "→",
      slight_left: "↖",
      slight_right: "↗",
      reverse: "↶",
      merge_to_right: "↗",
      merge_to_left: "↖",
    };
    document.getElementById("lane-chart")!.replaceChildren(
      ...lanes.map((lane) => {
        const box = document.createElement("span");
        box.title = lane.turns.join(" / ") || "无车道箭头记录";
        box.textContent =
          lane.turns.map((t) => arrows[t] ?? "？").join("") || "·";
        return box;
      }),
    );
    document.getElementById("approach-evidence")!.textContent = edge
      ? (evidence?.(edge) ?? "")
      : "";
    const title = document.getElementById("road-title")!;
    title.textContent =
      road.name || (road.kind === "motorway_link" ? "高速匝道" : "未命名道路");
    const reverseBtn = document.getElementById(
      "switch-direction",
    ) as HTMLButtonElement;
    reverseBtn.hidden = !junctions.edge(road.id, i, !reverse);
    reverseBtn.onclick = () => choose(s, at, !reverse, pilot);
    const link = document.getElementById("start-drive") as HTMLAnchorElement;
    link.hidden = !edge || !!road.tunnel;
    link.href =
      "?way=" +
      road.id +
      "&segment=" +
      i +
      "&at=" +
      at.toFixed(2) +
      (reverse ? "&reverse=1" : "");
    document.getElementById("road-id")!.textContent =
      "OSM " + road.id + (edge ? "   ·   朝" + heading : "");
    document.getElementById("road-ahead")!.textContent = !edge
      ? "当前小客车模型未开放此路段"
      : road.tunnel
        ? "隧道内暂不设起点"
        : ahead
          ? "约 " + Math.round(length) + " m  ·  " + shapes[ahead.kind]
          : "前方 400 m 内未确认路口";
    const list = document.getElementById("branches")!;
    list.replaceChildren();
    const extent = [...path];
    for (const { edge: branch, label } of exits) {
      const row = document.createElement("li");
      const action = document.createElement("span");
      action.textContent = label;
      row.append(action, describeExit(branch));
      if (
        ahead &&
        !ahead.ring &&
        ahead.incoming.road.id === road.id &&
        lanes.length > 1
      ) {
        const links = laneConnections(junctions, ahead.incoming, branch);
        const guide = document.createElement("small");
        guide.textContent = links.length
          ? links.map((l) => l.from + 1 + "→" + (l.to + 1)).join(" / ") +
            "（估）"
          : "车道待核实";
        guide.title = "左起车道序号 → 推测接入车道";
        row.append(guide);
      }
      list.append(row);
      const a = point(branch, false),
        b = point(branch, true);
      const dist = distance(a, b);
      const end: Point =
        dist <= 30
          ? b
          : [
              a[0] + (30 * (b[0] - a[0])) / dist,
              a[1] + (30 * (b[1] - a[1])) / dist,
            ];
      paint([a, end], "#008067", 7);
      extent.push(end);
      if (label.startsWith("出口 ")) {
        L.marker(ll(end), {
          interactive: false,
          zIndexOffset: 900,
          icon: L.divIcon({
            className: "exit-pin",
            html: String(list.childElementCount),
            iconSize: [24, 24],
          }),
        }).addTo(highlights);
      }
    }
    document.getElementById("road-note")!.textContent =
      unresolved.has(road.id) ||
      (ahead && unresolved.has(ahead.incoming.road.id)) ||
      exits.some((x) => unresolved.has(x.edge.road.id))
        ? "此处有未解析的通行限制，方向仅供练习。"
        : "车道从左向右编号，点号表示未记录箭头。连接为推测。";
    if (ahead?.ring?.closed)
      for (const id of ahead.ring.ways)
        paint(net.roads.find((r) => r.id === id)!.points, "#008067", 5);
    if (path.length > 1) paint(path, "#135fea", 7);
    else paint([s.a, s.b], edge ? "#135fea" : "#8190a3", 6);
    if (edge)
      L.marker(ll(move(start, yaw, 0, lanes.at(-1)?.offset ?? 0)), {
        interactive: false,
        zIndexOffset: 950,
        icon: L.divIcon({
          className: "start-pin",
          html: '<span style="transform:rotate(' + yaw + 'rad)"></span>',
          iconSize: [32, 32],
        }),
      }).addTo(highlights);
    const size = map.getSize();
    const mobile = size.x <= 760;
    const inset = Math.min(365, Math.floor(size.x * 0.32));
    map.fitBounds(L.latLngBounds(extent.map(ll)), {
      paddingTopLeft: mobile ? [34, 94] : [inset, 56],
      paddingBottomRight: mobile ? [34, panel.offsetHeight + 50] : [inset, 56],
      maxZoom: 19,
      animate: false,
    });
  }

  for (const [index, pilot] of pilots.entries()) {
    const s = net.segments.find(
      (s) => s.road.id === pilot.way && s.i === pilot.segment,
    );
    const b = document.createElement("button");
    b.textContent = pilot.title;
    b.setAttribute("aria-pressed", "false");
    b.disabled = !s || !junctions.edge(pilot.way, pilot.segment, pilot.reverse);
    if (s) b.onclick = () => choose(s, pilot.at, pilot.reverse, index);
    buttons.append(b);
  }
  document.getElementById("close-road")!.onclick = clear;
  return {
    clear,
    select(way: number, i: number, at: number) {
      const s = net.segments.find((s) => s.road.id === way && s.i === i);
      if (s) choose(s, at, !graph.allows(way) && graph.allows(way, true));
    },
  };
}
