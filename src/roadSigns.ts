const pictures: Record<string, string> = {
  "101": "0280",
  "102": "0290",
  "114": "0350",
  "121-10": "0380",
  "121-20": "0380",
  "123": "0390",
  "124": "0400",
  "131": "0420",
  "136": "0440",
  "151": "0470",
  "201": "0510",
  "205": "0520",
  "206": "0550",
  "209": "0600",
  "209-10": "0600",
  "211": "0610",
  "211-10": "0610",
  "214": "0620",
  "214-10": "0620",
  "215": "0630",
  "220": "0640",
  "220-10": "0640",
  "222": "0660",
  "222-10": "0660",
  "224": "0710",
  "237": "0730",
  "239": "0750",
  "240": "0760",
  "241": "0770",
  "244.1": "0800",
  "245": "0820",
  "250": "0840",
  "251": "0850",
  "253": "0860",
  "254": "0890",
  "259": "0910",
  "260": "0920",
  "267": "0990",
  "274.1": "1100",
  "274.2": "1110",
  "276": "1130",
  "277": "1140",
  "280": "1200",
  "283": "1230",
  "286": "1260",
  "306": "1420",
  "314": "1480",
  "325.1": "1530",
  "325.2": "1540",
  "327": "1550",
  "330.1": "1570",
  "330.2": "1580",
  "331.1": "1590",
  "350": "1650",
  "357": "1680",
};
export const supportedFace = (code: string) =>
  /^274-[1-9]\d{0,2}$/.test(code) ||
  code === "209-30" ||
  Object.hasOwn(pictures, code);
export async function signFace(code: string) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const c = canvas.getContext("2d")!;
  if (code.startsWith("274-") && supportedFace(code)) {
    c.beginPath();
    c.arc(128, 128, 110, 0, 2 * Math.PI);
    c.fillStyle = "white";
    c.fill();
    c.strokeStyle = "#d22";
    c.lineWidth = 30;
    c.stroke();
    c.font = "bold 130px Arial";
    c.textAlign = "center";
    c.fillStyle = "black";
    c.fillText(code.slice(4), 128, 174, 177);
  } else if (code === "209-30") {
    c.beginPath();
    c.arc(128, 128, 125, 0, 2 * Math.PI);
    c.fillStyle = "#067cb8";
    c.fill();
    c.lineWidth = 5;
    c.strokeStyle = "white";
    c.stroke();
    c.fillStyle = "white";
    c.fillRect(110, 74, 36, 140);
    c.beginPath();
    c.moveTo(128, 25);
    c.lineTo(195, 103);
    c.lineTo(61, 103);
    c.fill();
  } else if (!supportedFace(code)) {
    // Data marker, deliberately distinct from a regulatory sign.
    c.fillStyle = "#394b61";
    c.fillRect(20, 70, 216, 116);
    c.fillStyle = "#ffcc72";
    c.textAlign = "center";
    c.font = "bold 74px Arial";
    c.fillText("?", 128, 155);
  } else {
    const img = new Image();
    img.src = "/signs/" + pictures[code] + ".jpg";
    await img.decode();
    if (code === "121-20" || (code.endsWith("-10") && code !== "121-10")) {
      c.translate(256, 0);
      c.scale(-1, 1);
    }
    if (["220", "220-10"].includes(code)) {
      // The official illustration contains a wordmark. Keep text readable.
      if (code === "220-10") {
        c.resetTransform();
        c.translate(256, 0);
        c.scale(-1, 1);
        c.drawImage(img, 0, 78, 256, 100);
        c.resetTransform();
        c.fillStyle = "white";
        c.fillRect(80, 108, 155, 40);
        c.fillStyle = "black";
        c.textAlign = "center";
        c.font = "bold 24px Arial";
        c.fillText("Einbahnstraße", 157, 137, 150);
      } else c.drawImage(img, 0, 78, 256, 100);
      return canvas;
    }
    const size = 256 / Math.max(img.width, img.height);
    const w = img.width * size,
      h = img.height * size;
    if (
      /^(209|211|214|215|222|224|237|239|240|241|245|250|251|253|254|259|260|267|276|277|280|283|286)(-10)?$/.test(
        code,
      )
    ) {
      c.beginPath();
      c.arc(128, 128, 127, 0, 2 * Math.PI);
      c.clip();
    }
    c.drawImage(img, (256 - w) / 2, (256 - h) / 2, w, h);
  }
  return canvas;
}
