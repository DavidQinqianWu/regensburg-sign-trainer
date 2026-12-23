// Physical keys to simulated controls. The driving model and the replay only
// know the controls, so W and the up arrow record the same action.
const controls: Record<string, string> = {
  KeyW: "ArrowUp",
  KeyS: "ArrowDown",
  KeyA: "ArrowLeft",
  KeyD: "ArrowRight",
  ArrowUp: "ArrowUp",
  ArrowDown: "ArrowDown",
  ArrowLeft: "ArrowLeft",
  ArrowRight: "ArrowRight",
  Space: "Space",
  KeyZ: "KeyZ",
  KeyC: "KeyC",
};

// Several keys can hold one control. It ends when the last of them is up.
export function driveKeyboard() {
  const held = new Set<string>();
  return {
    control: (code: string): string | undefined => controls[code],
    press(code: string) {
      held.add(code);
    },
    // The control to end, if no other key still holds it.
    release(code: string) {
      const control = controls[code];
      if (!held.delete(code) || !control) return;
      return [...held].some((k) => controls[k] === control)
        ? undefined
        : control;
    },
    clear: () => held.clear(),
  };
}
