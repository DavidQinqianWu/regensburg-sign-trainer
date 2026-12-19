import "./style.css";
import "./drive.css";

const atlas = new URLSearchParams(location.search).has("map");
const quiz = new URLSearchParams(location.search).has("quiz");
document
  .querySelector(atlas ? "#map-tab" : quiz ? "#quiz-tab" : "#drive-tab")!
  .classList.add("active");
document.querySelector<HTMLElement>(
  atlas ? "#city" : quiz ? ".layout" : "#drive",
)!.hidden = false;
if (atlas) {
  document.getElementById("tools")!.style.visibility = "hidden";
  await import("./atlas.ts");
} else if (quiz) {
  document.getElementById("tools")!.style.visibility = "hidden";
  await import("./main.ts");
} else {
  document.title = "Regensburg · 3D 驾驶";
  try {
    await import("./drive.ts");
  } catch (error) {
    console.error(error);
    document.getElementById("notice")!.textContent =
      "加载失败，请检查题库和浏览器 WebGL 2 支持，或切换到街景认牌。";
  }
}
