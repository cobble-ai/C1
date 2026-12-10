/** The sample shoot's pictures, drawn on a canvas. Loaded into a page by make-sample.mjs. */
const canvas = document.querySelector("canvas");
const c = canvas.getContext("2d");
const W = 720;
const H = 1280;
const fill = (colour) => { c.fillStyle = colour; };
const box = (x, y, w, h, r = 0) => { c.beginPath(); c.roundRect(x, y, w, h, r); c.fill(); };
const oval = (x, y, rx, ry = rx) => { c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); c.fill(); };

const scenes = {
  speaker(t, level) {
    const wall = c.createLinearGradient(0, 0, W, H);
    wall.addColorStop(0, "#d9cbb5"); wall.addColorStop(1, "#b59a78");
    c.fillStyle = wall; c.fillRect(0, 0, W, H);
    fill("#8d6e50"); box(60, 250, 210, 14, 4);
    fill("#3f5a52"); box(80, 160, 34, 90, 4); fill("#a8512f"); box(120, 180, 28, 70, 4); fill("#23415e"); box(154, 150, 40, 100, 4);
    fill("#5d7d4f"); for (const a of [-0.7, -0.25, 0.25, 0.7]) { c.save(); c.translate(610, 360); c.rotate(a); oval(0, -80, 22, 90); c.restore(); }
    fill("#7a4b32"); box(565, 350, 90, 90, 12);
    const sway = Math.sin(t * 0.9) * 6;
    const bob = Math.sin(t * 2.3) * 3 - level * 7;
    c.save(); c.translate(360 + sway, 600 + bob);
    fill("#2b3a4a"); c.beginPath(); c.moveTo(-300, 720); c.bezierCurveTo(-290, 330, -190, 290, -70, 262); c.lineTo(70, 262); c.bezierCurveTo(190, 290, 290, 330, 300, 720); c.fill();
    fill("#c08a66"); box(-58, 150, 116, 140, 40);
    fill("#d6a07a"); oval(0, 0, 158, 196);
    fill("#c98f6b"); oval(-158, 12, 22, 38); oval(158, 12, 22, 38);
    fill("#33231a"); c.beginPath(); c.moveTo(-166, 0); c.bezierCurveTo(-190, -250, 190, -250, 166, 0); c.bezierCurveTo(140, -110, -110, -130, -166, 0); c.fill();
    const blink = t % 3.7 < 0.12 ? 0.1 : 1;
    fill("#fff"); oval(-62, -8, 25, 17 * blink); oval(62, -8, 25, 17 * blink);
    fill("#2a1d16"); oval(-62 + Math.sin(t * 0.6) * 4, -8, 11, 12 * blink); oval(62 + Math.sin(t * 0.6) * 4, -8, 11, 12 * blink);
    fill("#33231a"); box(-96, -52 - level * 6, 68, 10, 5); box(28, -52 - level * 6, 68, 10, 5);
    fill("#bd8360"); oval(0, 45, 20, 13);
    fill("#7d2f2b"); oval(0, 104, 48 - level * 8, 6 + level * 30);
    if (level > 0.3) { fill("#f5efe8"); box(-26, 104 - 4 - level * 22, 52, 9, 4); }
    c.restore();
    fill("#5b3d26"); c.fillRect(0, 1130, W, 150); fill("#6d4b30"); c.fillRect(0, 1130, W, 14);
    fill("#22272c"); box(430, 1040, 190, 110, 16); fill("#0d1013"); oval(525, 1096, 42); fill("#34495c"); oval(525, 1096, 26); fill("#9fc2d8"); oval(514, 1086, 7);
  },
  screen(t) {
    const sky = c.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, "#5aa9e6"); sky.addColorStop(1, "#cfe8f7");
    c.fillStyle = sky; c.fillRect(0, 0, W, H);
    fill("#fff4c2"); oval(580, 190, 90); fill("#ffe27a"); oval(580, 190, 66);
    fill("#6fa860"); c.fillRect(0, 980, W, 300);
    fill("#23282d"); box(90, 470 + Math.sin(t) * 8, 540, 420, 36);
    fill("#f4fbff"); box(130, 510 + Math.sin(t) * 8, 460, 300, 12);
    fill("#1d6b8f"); c.font = "bold 76px sans-serif"; c.textAlign = "center"; c.fillText("f/2.8  ISO 100", 360, 640 + Math.sin(t) * 8); c.font = "bold 54px sans-serif"; c.fillText("4K · 30", 360, 740 + Math.sin(t) * 8);
    c.globalAlpha = 0.16; fill("#fff"); c.beginPath(); const x = 130 + ((t * 120) % 460); c.moveTo(x, 510); c.lineTo(x + 60, 510); c.lineTo(x, 810); c.lineTo(x - 60, 810); c.fill(); c.globalAlpha = 1;
  },
  battery(t) {
    c.fillStyle = "#15202b"; c.fillRect(0, 0, W, H);
    const left = Math.max(0.06, 1 - t / 4.6);
    fill("#e8eef2"); box(210, 370, 300, 560, 40); box(300, 325, 120, 60, 14);
    fill("#15202b"); box(232, 392, 256, 516, 26);
    fill(left > 0.3 ? "#4cc38a" : "#e5a443"); box(248, 408 + 484 * (1 - left), 224, 484 * left, 16);
    fill("#fff"); c.textAlign = "center"; c.font = "bold 96px sans-serif"; c.fillText(`${Math.max(0, Math.round(left * 9))} h`, 360, 1080);
  },
  street(t) {
    c.fillStyle = "#9db4c4"; c.fillRect(0, 0, W, H);
    for (let i = 0; i < 5; i += 1) { fill(["#5d6b78", "#6f5f57", "#53606b", "#7a6a60", "#5a6670"][i]); const h = 420 + ((i * 137) % 200); c.fillRect(i * 150 - 10, 820 - h, 144, h); fill("#e6d79a"); for (let y = 840 - h; y < 780; y += 70) for (let x = 0; x < 3; x += 1) c.fillRect(i * 150 + 12 + x * 40, y, 22, 34); }
    fill("#3c4248"); c.fillRect(0, 820, W, 460);
    fill("#e8e3c8"); for (let x = -120; x < W + 120; x += 140) c.fillRect(x + ((t * 0) % 140), 1040, 80, 12);
    const car = (y, speed, offset, colour) => { const x = speed > 0 ? ((t * speed + offset) % 1100) - 300 : 800 - ((t * -speed + offset) % 1100); fill(colour); box(x, y, 240, 70, 18); box(x + 45, y - 48, 145, 60, 22); fill("#bcd4e3"); box(x + 60, y - 38, 50, 36, 8); box(x + 120, y - 38, 54, 36, 8); fill("#14171a"); oval(x + 55, y + 70, 28); oval(x + 185, y + 70, 28); };
    car(900, -420, 100, "#c0392b"); car(900, -420, 620, "#e2b13c"); car(1120, 520, 0, "#2e6da4"); car(1120, 520, 560, "#e8e8e8");
  },
};

window.drawScene = (name, t, level) => {
  scenes[name](t, level);
  return canvas.toDataURL("image/jpeg", 0.9);
};
