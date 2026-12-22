// The sign catalog: the one place that maps Mapillary sign values to StVO codes.
//
// Mapillary names were checked against a real traffic sign tile of the Regensburg old town.
// `npm run questions` prints the values it found but could not map: add new signs from that list.

export interface SignType {
  /** StVO number without "DE:". */
  code: string;
  de: string;
  zh: string;
  /** Mapillary object_value without the "--gN" appearance group. */
  mapillary: readonly string[];
}

export const SIGN_TYPES: readonly SignType[] = [
  { code: "205", de: "Vorfahrt gewähren", zh: "让行", mapillary: ["regulatory--yield"] },
  { code: "206", de: "Halt. Vorfahrt gewähren (Stop)", zh: "停车让行", mapillary: ["regulatory--stop"] },
  { code: "306", de: "Vorfahrtstraße", zh: "优先道路", mapillary: ["regulatory--priority-road"] },
  { code: "301", de: "Vorfahrt an der nächsten Kreuzung", zh: "下一个路口有优先权", mapillary: [] },
  { code: "267", de: "Verbot der Einfahrt", zh: "禁止驶入", mapillary: ["regulatory--no-entry"] },
  { code: "250", de: "Verbot für Fahrzeuge aller Art", zh: "禁止一切车辆通行", mapillary: ["regulatory--road-closed-to-vehicles"] },
  { code: "260", de: "Verbot für Krafträder und Kraftwagen", zh: "禁止摩托车和汽车通行", mapillary: ["regulatory--no-motor-vehicles"] },
  { code: "283", de: "Absolutes Haltverbot", zh: "禁止停车（绝对）", mapillary: ["regulatory--no-stopping"] },
  { code: "286", de: "Eingeschränktes Haltverbot", zh: "限制停车（最多停 3 分钟）", mapillary: ["regulatory--no-parking"] },
  { code: "274-30", de: "Zulässige Höchstgeschwindigkeit 30", zh: "限速 30", mapillary: ["regulatory--maximum-speed-limit-30"] },
  { code: "274-50", de: "Zulässige Höchstgeschwindigkeit 50", zh: "限速 50", mapillary: ["regulatory--maximum-speed-limit-50"] },
  { code: "274-70", de: "Zulässige Höchstgeschwindigkeit 70", zh: "限速 70", mapillary: ["regulatory--maximum-speed-limit-70"] },
  { code: "274-40", de: "Zulässige Höchstgeschwindigkeit 40", zh: "限速 40", mapillary: ["regulatory--maximum-speed-limit-40"] },
  { code: "274-60", de: "Zulässige Höchstgeschwindigkeit 60", zh: "限速 60", mapillary: ["regulatory--maximum-speed-limit-60"] },
  { code: "274-80", de: "Zulässige Höchstgeschwindigkeit 80", zh: "限速 80", mapillary: ["regulatory--maximum-speed-limit-80"] },
  { code: "274-100", de: "Zulässige Höchstgeschwindigkeit 100", zh: "限速 100", mapillary: ["regulatory--maximum-speed-limit-100"] },
  { code: "274-120", de: "Zulässige Höchstgeschwindigkeit 120", zh: "限速 120", mapillary: ["regulatory--maximum-speed-limit-120"] },
  { code: "277", de: "Überholverbot für Kraftfahrzeuge über 3,5 t", zh: "3.5 吨以上货车禁止超车", mapillary: ["regulatory--no-overtaking-by-heavy-goods-vehicles"] },
  { code: "280", de: "Ende des Überholverbots", zh: "禁止超车结束", mapillary: ["regulatory--end-of-no-overtaking"] },
  { code: "215", de: "Kreisverkehr", zh: "环岛", mapillary: ["regulatory--roundabout"] },
  { code: "222-10", de: "Vorgeschriebene Vorbeifahrt links", zh: "必须从左侧绕行", mapillary: ["regulatory--keep-left"] },
  { code: "214-10", de: "Vorgeschriebene Fahrtrichtung geradeaus oder links", zh: "只能直行或左转", mapillary: ["regulatory--go-straight-or-turn-left"] },
  { code: "265", de: "Verbot für Fahrzeuge über angegebene Höhe", zh: "限高", mapillary: ["regulatory--height-limit"] },
  { code: "254", de: "Verbot für Radverkehr", zh: "禁止自行车", mapillary: ["regulatory--no-bicycles"] },
  { code: "101", de: "Gefahrstelle", zh: "注意危险", mapillary: ["warning--other-danger"] },
  { code: "114", de: "Schleudergefahr bei Nässe oder Schmutz", zh: "路面湿滑", mapillary: ["warning--slippery-road-surface"] },
  { code: "124", de: "Stau", zh: "注意拥堵", mapillary: ["warning--traffic-queues-likely"] },
  { code: "131", de: "Lichtzeichenanlage", zh: "前方有红绿灯", mapillary: ["warning--traffic-signals"] },
  { code: "136", de: "Kinder", zh: "注意儿童", mapillary: ["warning--children"] },
  { code: "151", de: "Bahnübergang", zh: "铁路道口", mapillary: ["warning--railroad-crossing"] },
  { code: "201", de: "Andreaskreuz (Vorrang der Schienenfahrzeuge)", zh: "圣安德烈十字：铁路道口，火车优先", mapillary: ["warning--railroad-crossing--g4"] },
  { code: "274.2", de: "Ende Tempo-30-Zone", zh: "30 限速区结束", mapillary: ["regulatory--end-of-speed-limit-zone"] },
  { code: "274.1", de: "Beginn Tempo-30-Zone", zh: "30 限速区开始", mapillary: ["regulatory--speed-limit-zone"] },
  { code: "276", de: "Überholverbot", zh: "禁止超车", mapillary: ["regulatory--no-overtaking"] },
  { code: "209", de: "Vorgeschriebene Fahrtrichtung rechts", zh: "必须右转（前方）", mapillary: ["regulatory--turn-right-ahead"] },
  { code: "209-10", de: "Vorgeschriebene Fahrtrichtung links", zh: "必须左转（前方）", mapillary: ["regulatory--turn-left-ahead"] },
  { code: "209-30", de: "Vorgeschriebene Fahrtrichtung geradeaus", zh: "必须直行", mapillary: ["regulatory--go-straight"] },
  { code: "211", de: "Vorgeschriebene Fahrtrichtung hier rechts", zh: "此处必须右转", mapillary: ["regulatory--turn-right"] },
  { code: "211-10", de: "Vorgeschriebene Fahrtrichtung hier links", zh: "此处必须左转", mapillary: ["regulatory--turn-left"] },
  { code: "214", de: "Vorgeschriebene Fahrtrichtung geradeaus oder rechts", zh: "只能直行或右转", mapillary: ["regulatory--go-straight-or-turn-right"] },
  { code: "220", de: "Einbahnstraße", zh: "单行道", mapillary: ["regulatory--one-way-left", "regulatory--one-way-right"] },
  { code: "102", de: "Kreuzung oder Einmündung mit Vorfahrt von rechts", zh: "注意路口：右侧车辆优先（右先行）", mapillary: ["warning--crossroads", "warning--crossroads-with-priority-to-the-right"] },
  { code: "123", de: "Arbeitsstelle", zh: "前方施工", mapillary: ["warning--roadworks"] },
  { code: "239", de: "Gehweg", zh: "人行道（只许行人）", mapillary: ["regulatory--pedestrians-only"] },
  { code: "241", de: "Getrennter Geh- und Radweg", zh: "行人和自行车分开的道路", mapillary: ["regulatory--dual-path-bicycles-and-pedestrians"] },
  { code: "245", de: "Bussonderfahrstreifen", zh: "公交专用道", mapillary: ["regulatory--buses-only"] },
  { code: "253", de: "Verbot für Kraftfahrzeuge über 3,5 t", zh: "禁止 3.5 吨以上货车", mapillary: ["regulatory--no-heavy-goods-vehicles"] },
  { code: "357", de: "Sackgasse", zh: "死路（尽头路）", mapillary: ["information--dead-end"] },
  { code: "325.2", de: "Ende verkehrsberuhigter Bereich", zh: "交通安宁区结束", mapillary: ["information--end-of-living-street"] },
  { code: "224", de: "Haltestelle", zh: "公交车站", mapillary: ["information--bus-stop"] },
  { code: "222", de: "Vorgeschriebene Vorbeifahrt rechts", zh: "必须从右侧绕行", mapillary: ["regulatory--keep-right"] },
  { code: "237", de: "Radweg", zh: "自行车道", mapillary: ["regulatory--bicycles-only"] },
  { code: "240", de: "Gemeinsamer Geh- und Radweg", zh: "行人和自行车共用道", mapillary: ["regulatory--shared-path-pedestrians-and-bicycles"] },
  { code: "244.1", de: "Beginn Fahrradstraße", zh: "自行车街开始", mapillary: [] },
  { code: "350", de: "Fußgängerüberweg", zh: "人行横道（斑马线）", mapillary: ["information--pedestrians-crossing"] },
  { code: "325.1", de: "Beginn verkehrsberuhigter Bereich", zh: "交通安宁区开始（步行速度）", mapillary: ["information--living-street"] },
  { code: "310", de: "Ortstafel (Ortsanfang)", zh: "城镇入口牌（限速 50 开始）", mapillary: [] },
];

// Display-only labels. Supplementary plates are not standalone quiz answers.
const additionalLabels: Record<string, string> = {
  "108-7": "下坡 7%",
  "121-10": "右侧车道变窄",
  "121-20": "左侧车道变窄",
  "220-10": "单行道向左",
  "251": "禁止汽车通行",
  "259": "禁止行人通行",
  "311": "城镇出口牌（城外限速开始）",
  "314": "停车场",
  "327": "隧道",
  "330.1": "高速公路起点",
  "330.2": "高速公路终点",
  "331.1": "机动车专用路起点",
  "454-10": "向左绕行",
  "1000-31": "附牌 · 双向",
  "1004-30[100]": "附牌 · 前方 100 米",
  "1012-31": "附牌 · 结束",
  "1022-11": "附牌 · 轻便助动车（Mofa）除外",
  "1026-30": "附牌 · 出租车除外",
  "1026-32": "附牌 · 定线客运除外",
  "1026-35": "附牌 · 送货车辆除外",
  "merge-right": "向右合流",
};

// A bare Mapillary 265 identifies the sign class only.
export function heightLimitMetres(code: string): string | undefined {
  return /^265-([1-9](?:\.\d)?)$/.exec(code)?.[1];
}

export function signLabel(code: string): string {
  if (code === "265") return "限高（高度未知）";
  const metres = heightLimitMetres(code);
  if (metres) return "限高 " + metres + " 米";
  const speed = /^274-([1-9]\d{0,2})$/.exec(code);
  if (speed) return "限速 " + speed[1] + " km/h";
  if (Object.hasOwn(additionalLabels, code)) return additionalLabels[code]!;
  return SIGN_TYPES.find((type) => type.code === code)?.zh ?? "未识别标志";
}

const APPEARANCE_GROUP = /--g\d+$/;

// Keep explicit OSM combinations together. The original value (including
// delimiters and conditions) remains available on the marker for review.
export function osmSignStack(value: string, speed?: string): string[] {
  if (value === "maxspeed" && speed && /^[1-9]\d{0,2}$/.test(speed))
    return ["274-" + speed];
  if (!value.startsWith("DE:")) return [];
  const codes = value.split(/[,;]/).map((part) =>
    part.trim().replace(/^DE:/, "").replace(/^274\[(\d+)\]$/, "274-$1"),
  ).filter(Boolean);
  const main = codes.findIndex((code) => /^\d{3}\b/.test(code));
  if (main > 0) codes.unshift(...codes.splice(main, 1));
  return codes;
}

export function displayCode(value: string, code: string|null): string|null {
  const name = value.replace(APPEARANCE_GROUP, "");
  const speed = /^regulatory--maximum-speed-limit-(?:led-)?([1-9]\d{0,2})$/.exec(name);
  if (speed) return "274-" + speed[1];
  const extra: Record<string,string> = {
    "information--parking": "314",
    "information--motorway": "330.1",
    "information--end-of-motorway": "330.2",
    "information--limited-access-road": "331.1",
    "information--tunnel": "327",
    "regulatory--no-pedestrians": "259",
    "regulatory--dual-path-pedestrians-and-bicycles": "241",
    "warning--road-narrows-left": "121-20",
    "warning--road-narrows-right": "121-10",
    "regulatory--one-way-left": "220-10",
  };
  return Object.hasOwn(extra,name) ? extra[name]! : code;
}

export function signByCode(code: string): SignType {
  const sign = SIGN_TYPES.find((type) => type.code === code);
  if (!sign) throw new Error(`Unknown sign code "${code}"`);
  return sign;
}

/**
 * "regulatory--yield--g1" → "205", or null when the catalog has no such sign.
 * Most names mean one StVO sign in every appearance group (--gN). Where a group is a different sign,
 * the catalog lists the full value, e.g. "warning--railroad-crossing--g4" (Andreaskreuz), and it wins.
 */
export function codeForMapillaryValue(objectValue: string): string | null {
  const exact = SIGN_TYPES.find((type) => type.mapillary.includes(objectValue));
  if (exact) return exact.code;
  const name = objectValue.replace(APPEARANCE_GROUP, "");
  return SIGN_TYPES.find((type) => type.mapillary.includes(name))?.code ?? null;
}
