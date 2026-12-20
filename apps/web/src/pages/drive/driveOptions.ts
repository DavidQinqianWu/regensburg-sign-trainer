import { places } from "#core/practice/cityStreets.ts";
import { readRun, runParams, type PracticeRun } from "#core/practice/practiceRun.ts";
import { defaultSensitivity } from "#core/algorithms/driving/look.ts";

// Sensitivity belongs to this device, not to the shared driving scenario.
export function installSensitivity() {
  const select = document.querySelector<HTMLSelectElement>("#sensitivity")!;
  const key = "rainbow-city.sensitivity";
  try {
    select.value = localStorage.getItem(key) ?? String(defaultSensitivity);
  } catch {
    // Keep the default when browser storage is disabled.
  }
  if (!select.value) select.value = String(defaultSensitivity);
  const current = select.value;
  select.form!.addEventListener("submit", () => {
    try {
      localStorage.setItem(key, select.value);
    } catch {
      // Other settings still apply without storage.
    }
  });
  select.form!.closest("dialog")!.addEventListener("close", () => {
    select.value = current;
  });
  return Number(current);
}

export function driveOptions(params: URLSearchParams) {
  const density = params.get("density") ?? "";
  return {
    density: /^[0-3]$/.test(density) ? Number(density) : 2,
    feedback: params.get("feedback") !== "0",
    driverView: params.get("view") !== "chase",
  };
}

export function installOptions(
  options: ReturnType<typeof driveOptions>,
  onOpen: () => boolean,
  onClose: () => void,
) {
  const dialog = document.querySelector<HTMLDialogElement>("#settings")!;
  const density = document.querySelector<HTMLSelectElement>("#density")!;
  const feedback = document.querySelector<HTMLInputElement>("#feedback")!;
  let resume = false;
  document.getElementById("options")!.onclick = () => {
    resume = onOpen();
    density.value = String(options.density);
    feedback.checked = options.feedback;
    dialog.showModal();
  };
  dialog.onclose = () => {
    if (resume) onClose();
  };
  document.getElementById("cancel-settings")!.onclick = () => dialog.close();
  document.querySelector<HTMLFormElement>("#preferences")!.onsubmit = (e) => {
    e.preventDefault();
    const camera = document.getElementById("camera")!;
    const next = new URLSearchParams({
      density: density.value,
      feedback: feedback.checked ? "1" : "0",
      view: camera.getAttribute("aria-pressed") === "true" ? "driver" : "chase",
    });
    const current = new URLSearchParams(location.search);
    const street = current.get("street");
    if (street) next.set("street", street);
    const run = current.get("run");
    if (run && current.get("density") === density.value) next.set("run", run);
    location.search = "?" + next;
  };
}

const storageKey = "rainbow-city.practice";
export function showRunControls(
  run: PracticeRun,
  version: string,
  runLink: (query: URLSearchParams) => string,
) {
  const el = (id: string) => document.getElementById(id)!;
  const place = places.find((p) => p.id === run.street)!;
  const status = el("save-status");
  const save = el("save-run") as HTMLButtonElement;
  const load = el("load-run");
  const remove = el("remove-run");
  const current = runParams(run, version).toString();
  el("run-summary").textContent =
    place.label +
    " · " +
    ["无车流", "少量车流", "适中车流", "较多车流"][run.density] +
    (run.density ? " · 场景 " + run.seed.toString(36).toUpperCase() : "");
  load.hidden = remove.hidden = true;
  save.disabled = false;
  status.textContent = "";
  try {
    const raw = localStorage.getItem(storageKey);
    const saved = raw && readRun(new URLSearchParams(raw), version);
    remove.hidden = !raw;
    save.disabled = raw === current;
    save.textContent = save.disabled
      ? "已保存到本机"
      : raw
        ? "替换已存场景"
        : "保存此场景";
    if (saved && !save.disabled) {
      load.hidden = false;
      load.textContent =
        "载入 · " + places.find((p) => p.id === saved.street)!.label;
      load.onclick = () => {
        location.search = runLink(runParams(saved, version));
      };
    } else if (raw && !saved)
      status.textContent = "旧存档与当前路线不兼容，可清除或替换。";
  } catch {
    save.disabled = true;
    status.textContent = "本机存储不可用，仍可收藏当前网址。";
  }
  function store(value: string | null) {
    try {
      if (value) localStorage.setItem(storageKey, value);
      else localStorage.removeItem(storageKey);
      showRunControls(run, version, runLink);
      status.textContent = value
        ? "已保存起点、信号和车流。下次暂停时可载入。"
        : "已清除本机存档。";
    } catch {
      status.textContent = "无法更新本机存档，仍可收藏当前网址。";
    }
  }
  save.onclick = () => store(current);
  remove.onclick = () => store(null);
}
