import type { ExamRoute } from "./examRoute.ts";
const topics = [
  "lesson",
  "right-before-left",
  "roundabout",
  "merge",
  "works",
] as const;
export type Mode = "training" | "familiar" | "exam";
export function driveOptions(params: URLSearchParams) {
  const requested = params.get("mode");
  const mode: Mode =
    requested === "exam"
      ? "exam"
      : requested === "familiar" || params.has("way")
        ? "familiar"
        : "training";
  const topic =
    mode === "training"
      ? (topics.find((t) => t === params.get("topic")) ?? "lesson")
      : "lesson";
  const number = (key: string, end: number, fallback = 0) => {
    const value = Number(params.get(key));
    return params.has(key) &&
      Number.isInteger(value) &&
      value >= 0 &&
      value <= end
      ? value
      : fallback;
  };
  return {
    mode,
    topic,
    seed:
      mode === "familiar"
        ? 0
        : number("seed", 999999, mode === "training" ? 1 : 0),
    density: number(
      "density",
      3,
      mode === "familiar" || (mode === "training" && topic === "lesson")
        ? 0
        : 1,
    ),
    hazard:
      mode === "training" && topic !== "merge" && params.get("hazard") === "1",
    scoreSpeed: mode !== "familiar" && params.get("speed") === "1",
    inferred: mode === "familiar" && params.get("inferred") !== "0",
    voice: mode === "exam" && params.get("voice") !== "0",
    feedback: mode !== "familiar" || params.get("feedback") !== "0",
    route: params.get("route"),
    lesson: number("lesson", 7),
  };
}
export function installOptions(
  options: ReturnType<typeof driveOptions>,
  routes: ExamRoute[],
  onOpen: () => boolean,
  resume: () => void,
) {
  const select = (id: string) =>
    document.getElementById(id) as HTMLSelectElement;
  const input = (id: string) => document.getElementById(id) as HTMLInputElement;
  const dialog = document.querySelector<HTMLDialogElement>("#settings")!;
  const mode = select("mode");
  mode.value = options.mode;
  mode.onchange = () => {
    location.search = "?mode=" + mode.value;
  };
  const exam = options.mode === "exam",
    familiar = options.mode === "familiar";
  document.getElementById("feedback-row")!.hidden = !familiar;
  document.getElementById("topic-help")!.hidden = exam || familiar;
  document.getElementById("exam-help")!.hidden = !exam;
  const route = select("route");
  for (const r of routes)
    route.add(new Option(r.title + " · " + Math.round(r.metres) + " m", r.id));
  for (const [id, off] of Object.entries({
    topic: exam || familiar,
    route: !exam,
    voice: !exam,
    seed: familiar,
    inference: !familiar,
    hazard: exam || familiar,
    speed: familiar,
  })) {
    document.getElementById(id + "-row")!.hidden = off;
  }
  let unpause = false;
  document.getElementById("options")!.onclick = () => {
    unpause = onOpen();
    select("topic").value = options.topic;
    select("density").value = String(options.density);
    input("seed").value = String(options.seed);
    input("show-inferred").checked = options.inferred;
    input("feedback").checked = options.feedback;
    input("voice").checked = options.voice;
    input("hazard").checked = options.hazard;
    input("score-speed").checked = options.scoreSpeed;
    route.value =
      routes.find((r) => r.id === options.route)?.id ?? routes[0]?.id ?? "";
    adjustTopic();
    dialog.showModal();
  };
  const adjustTopic = () => {
    const merge = select("topic").value === "merge";
    input("hazard").disabled = merge;
    if (merge) input("hazard").checked = false;
  };
  select("topic").onchange = adjustTopic;
  dialog.onclose = () => {
    if (unpause) resume();
  };
  document.getElementById("cancel-settings")!.onclick = () => dialog.close();
  document.querySelector<HTMLFormElement>("#preferences")!.onsubmit = (e) => {
    e.preventDefault();
    const next = new URLSearchParams(location.search);
    next.set("mode", options.mode);
    next.set("density", select("density").value);
    if (!familiar) {
      next.set("seed", input("seed").value);
      next.set("speed", input("score-speed").checked ? "1" : "0");
    } else {
      next.set("inferred", input("show-inferred").checked ? "1" : "0");
      next.set("feedback", input("feedback").checked ? "1" : "0");
    }
    if (options.mode === "training") {
      next.set("topic", select("topic").value);
      next.set("hazard", input("hazard").checked ? "1" : "0");
    }
    if (exam) {
      next.set("route", route.value);
      next.set("voice", input("voice").checked ? "1" : "0");
    }
    location.search = "?" + next;
  };
}
