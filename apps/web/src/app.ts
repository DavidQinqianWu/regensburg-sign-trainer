import "./pages/drive/drive.css";
import "./pages/showroom/showroom.css";

const params = new URLSearchParams(location.search);
const showroom = params.has("car");
// Only carry practice settings between the two pages, even on old deep links.
const settings = new URLSearchParams();
for (const key of ["density", "feedback", "view", "street"]) {
  const value = params.get(key);
  if (value !== null) settings.set(key, value);
}

if (showroom) {
  document.querySelector<HTMLElement>("#showroom")!.hidden = false;
  document.querySelector("header")!.hidden = true;
  document.title = "BMW iX3 · 360° 看车";
  if (settings.size)
    document.querySelector<HTMLAnchorElement>("#return-drive")!.href =
      "?" + settings;
  try {
    await import("./pages/showroom/showroom.ts");
  } catch (error) {
    console.error(error);
    document.getElementById("car-status")!.textContent =
      "无法加载模型，请检查浏览器是否支持 WebGL 2。";
  }
} else if (params.has("city")) {
  document.title = "雷根斯堡 · 交通图";
  document.querySelector<HTMLElement>("#city-plan")!.hidden = false;
  const link = document.querySelector<HTMLAnchorElement>("#city-link")!;
  link.textContent = "进入 3D 路面";
  link.title = "回到雷根斯堡模拟练习";
  link.href = settings.size ? "?" + settings : "./";
  document.getElementById("tools")!.replaceChildren(link);
  await import("./pages/city/cityPlan.ts");
} else {
  document.querySelector<HTMLElement>("#drive")!.hidden = false;
  if (settings.size)
    document.querySelector<HTMLAnchorElement>("#city-link")!.href =
      "?city&" + settings;
  if (settings.size)
    document.querySelector<HTMLAnchorElement>("#car-link")!.href =
      "?car&" + settings;
  try {
    await import("./pages/drive/drive.ts");
  } catch (error) {
    console.error(error);
    document.getElementById("instruction")!.textContent = "模拟练习加载失败";
    document.getElementById("notice")!.textContent =
      "请刷新页面重试，并检查浏览器是否支持 WebGL 2。";
  }
}
