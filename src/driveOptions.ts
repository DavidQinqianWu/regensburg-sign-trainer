export function driveOptions(params: URLSearchParams) {
  const density = params.get("density") ?? "";
  return {
    density: /^[0-3]$/.test(density) ? Number(density) : 0,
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
    const street = new URLSearchParams(location.search).get("street");
    if (street) next.set("street", street);
    location.search = "?" + next;
  };
}
