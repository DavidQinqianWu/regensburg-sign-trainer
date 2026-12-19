import "./style.css";
import "./drive.css";
import "./showroom.css";

const params = new URLSearchParams(location.search);
const showroom = params.has("car");
const atlas = params.has("map");
const quiz = params.has("quiz");
document
  .querySelector(atlas ? "#map-tab" : quiz ? "#quiz-tab" : "#drive-tab")!
  .classList.add("active");
document.querySelector<HTMLElement>(
  showroom ? "#showroom" : atlas ? "#city" : quiz ? ".layout" : "#drive",
)!.hidden = false;
if (showroom) {
  document.querySelector("header")!.hidden = true;
  document.title = "BMW iX3 · 360° 看车";
  params.delete("car");
  if (params.size)
    document.querySelector<HTMLAnchorElement>("#return-drive")!.href =
      "?" + params;
  try {
    await import("./showroom.ts");
  } catch (error) {
    console.error(error);
    document.getElementById("car-status")!.textContent =
      "无法加载车模，请检查浏览器是否支持 WebGL 2。";
  }
} else if (atlas) {
  document.getElementById("tools")!.style.visibility = "hidden";
  await import("./atlas.ts");
} else if (quiz) {
  document.getElementById("tools")!.style.visibility = "hidden";
  await import("./main.ts");
} else {
  document.title = "Regensburg · 3D 驾驶";
  if (params.size)
    document.querySelector<HTMLAnchorElement>("#car-link")!.href =
      "?car&" + params;
  try {
    await import("./drive.ts");
  } catch (error) {
    console.error(error);
    document.getElementById("notice")!.textContent =
      "加载失败，请检查题库和浏览器 WebGL 2 支持，或切换到街景认牌。";
  }
}
