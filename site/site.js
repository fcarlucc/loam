// The blind comparison: the draw, the vote, the names. Nothing is kept or sent.
const round = document.getElementById("round");
const vote = document.getElementById("vote");
const box = round.querySelector(".answers");
if (Math.random() < 0.5) box.append(box.firstElementChild);
const answers = [...box.children];
answers.forEach((a, i) => (a.querySelector(".side").textContent = "AB"[i]));
vote.hidden = false;

vote.addEventListener("click", (e) => {
  const choice = e.target.closest("button")?.dataset.vote;
  if (!choice) return;
  for (const a of answers) {
    a.querySelector(".name").textContent = a.dataset.model;
    a.querySelector(".stats").textContent = a.dataset.stats;
  }
  const chosen = answers[choice];
  chosen?.classList.add("chosen");
  const other = answers[1 - choice];
  const verdict = document.getElementById("verdict");
  verdict.textContent = chosen
    ? `You preferred ${chosen.dataset.model} to ${other.dataset.model}.`
    : choice === "tie" ? "A tie. Now you know who wrote them." : "Neither. Now you know who wrote them.";
  vote.hidden = true;
  verdict.tabIndex = -1;
  verdict.focus({ preventScroll: true });
});

// A copy button on every command.
for (const pre of document.querySelectorAll("pre")) {
  const holder = document.createElement("div");
  holder.className = "command";
  pre.replaceWith(holder);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "copy";
  button.textContent = "Copy";
  button.setAttribute("aria-label", `Copy: ${pre.textContent.replace(/\n/g, "; ")}`);
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(pre.textContent);
      button.textContent = "Copied";
    } catch {
      getSelection().selectAllChildren(pre);
      button.textContent = "Selected";
    }
    setTimeout(() => (button.textContent = "Copy"), 1600);
  });
  holder.append(pre, button);
}

// Let visitors pick a real screen. Only load the recording on explicit request.
const zoom = document.getElementById("zoom");
const previews = document.querySelectorAll(".screen nav a");
for (const link of previews) {
  link.addEventListener("click", (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    for (const item of previews) item.removeAttribute("aria-current");
    link.setAttribute("aria-current", "true");
    zoom.href = link.href;
    zoom.firstElementChild.src = link.href;
    zoom.firstElementChild.alt = link.dataset.alt;
  });
}

// The ground of the icon, in layers: red where the light falls, graphite below, and the seed above it.
const terrain = document.getElementById("terrain");
function drawTerrain() {
  const scale = Math.min(devicePixelRatio, 2);
  const w = terrain.clientWidth;
  const h = terrain.clientHeight;
  terrain.width = w * scale;
  terrain.height = h * scale;
  const ctx = terrain.getContext("2d");
  ctx.scale(scale, scale);
  ctx.lineWidth = 0.85;
  for (let i = 0; i < 86; i++) {
    const depth = i / 86;
    const mix = (red, gray) => Math.round(red + (gray - red) * depth);
    ctx.strokeStyle = `rgba(${mix(255, 116)},${mix(77, 117)},${mix(66, 126)},${0.6 - 0.36 * depth})`;
    ctx.beginPath();
    for (let x = 0; x <= w + 2; x += 2) {
      const t = x / w;
      const ridge = (center, spread) => Math.exp(-(((t - center) / spread) ** 2));
      const y = 0.54 + i * 0.007 - 0.29 * ridge(0.055 - i * 0.002, 0.16)
        - 0.36 * ridge(0.92 + i * 0.002, 0.15) + 0.035 * Math.sin(t * 25 + i * 0.057);
      ctx.lineTo(x, h * y);
    }
    ctx.stroke();
  }
  if (w < 800) return; // no room for the seed beside the title
  const [x, y, size] = [w * 0.79, h * 0.275, 30];
  const seed = ctx.createLinearGradient(0, y - size, 0, y + size);
  seed.addColorStop(0, "#a3a4ad");
  seed.addColorStop(1, "#74757e");
  ctx.fillStyle = seed;
  ctx.beginPath();
  ctx.arc(x, y, size, 0, 2 * Math.PI);
  ctx.fill();
}
new ResizeObserver(drawTerrain).observe(terrain);
