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
  code === "merge-right" ||
  code === "209-30" ||
  Object.hasOwn(pictures, code);
// Draw training signs directly on the transparent texture. Coordinates use
// the same 256 px square as the photographic faces and speed limits.
function syntheticFace(c: CanvasRenderingContext2D, code: string) {
  const red = "#d71920",
    blue = "#006eb5",
    black = "#101317";
  c.lineJoin = "round";
  function shape(path: string, fill: string, line = 0, stroke = black) {
    const outline = new Path2D(path);
    c.fillStyle = fill;
    c.fill(outline);
    if (line) {
      c.lineWidth = line;
      c.strokeStyle = stroke;
      c.stroke(outline);
    }
  }
  switch (code) {
    case "merge-right":
      c.beginPath();
      c.roundRect(11, 5, 234, 246, 7);
      c.fillStyle = "white";
      c.fill();
      c.strokeStyle = black;
      c.lineWidth = 7;
      c.stroke();
      shape(
        "M168 225V65H154L175 27L196 65H182V225Z M62 225V135L105 91L95 81L137 72L127 113L116 102L76 141V225Z",
        black,
      );
      break;
    case "222":
      c.beginPath();
      c.arc(128, 128, 123, 0, Math.PI * 2);
      c.fillStyle = blue;
      c.fill();
      c.lineWidth = 5;
      c.strokeStyle = "white";
      c.stroke();
      shape("M51 74L74 51L174 151V91H204V204H91V174H151Z", "white");
      break;
    case "205":
      shape("M14 30H242L128 228Z", red, 16, red);
      shape("M46 51H210L128 194Z", "white");
      break;
    case "206": {
      const octagon = "M79 9H177L247 79V177L177 247H79L9 177V79Z";
      shape(octagon, red, 15);
      shape(octagon, red, 10, "white");
      c.fillStyle = "white";
      c.textAlign = "center";
      c.font = "bold 116px Arial, sans-serif";
      c.fillText("STOP", 128, 169, 203);
      break;
    }
    case "215":
      c.beginPath();
      c.arc(128, 128, 123, 0, 2 * Math.PI);
      c.fillStyle = blue;
      c.fill();
      c.strokeStyle = "white";
      c.lineWidth = 5;
      c.stroke();
      c.translate(128, 128);
      // The top arrow points left, the bottom arrow right (counterclockwise).
      for (let i = 0; i < 3; i++) {
        shape(
          "M82 21A85 85 0 0 0 50 -69L69 -73L64 -89L12 -78L25 -27L42 -31L37 -51A63 63 0 0 1 61 16Z",
          "white",
        );
        c.rotate((Math.PI * 2) / 3);
      }
      break;
    case "306":
      shape("M128 6L250 128L128 250L6 128Z", "white", 8);
      shape("M128 54L202 128L128 202L54 128Z", "#ffda00", 3);
      break;
    case "350":
      c.beginPath();
      c.roundRect(6, 6, 244, 244, 12);
      c.fillStyle = blue;
      c.fill();
      c.strokeStyle = "white";
      c.lineWidth = 5;
      c.stroke();
      shape("M128 39L224 210H32Z", "white");
      shape(
        "M70 168H86L69 201H50Z M95 168H111L103 201H83Z M120 168H136L138 201H118Z M145 168H161L173 201H153Z M170 168H186L206 201H187Z",
        black,
      );
      c.beginPath();
      c.arc(121, 78, 10, 0, 2 * Math.PI);
      c.fill();
      shape(
        "M116 91H134L151 108V130H141V112L135 107V132L151 157L141 164L125 141L112 164L101 158L117 129V110L108 126L93 134L88 124L100 117Z",
        black,
      );
      break;
    default:
      return false;
  }
  return true;
}

export async function signFace(code: string, synthetic = false) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const c = canvas.getContext("2d")!;
  if (synthetic && syntheticFace(c, code)) return canvas;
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
