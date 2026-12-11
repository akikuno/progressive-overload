// 単一系列の推移グラフ。値はすべて履歴からも読める。
const H = 220;
const PAD = { t: 28, r: 12, b: 28, l: 48 };
const day = (date) => Date.parse(date) / 864e5;

function ticks(min, max) {
  const raw = (max - min) / 3;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw * 0.999);
  const first = Math.floor(min / step);
  const last = Math.ceil(max / step);
  return Array.from({ length: last - first + 1 }, (_, i) => Math.round((first + i) * step * 100) / 100);
}

/** points: [{ date, value }](日付昇順、2点以上) */
export function drawChart(el, points, { unit, label, fmt, fmtDate }) {
  const W = el.clientWidth;
  if (!W) return;
  const values = points.map((p) => p.value);
  let [min, max] = [Math.min(...values), Math.max(...values)];
  if (min === max) {
    const d = Math.max(1, max * 0.05);
    min = Math.max(0, min - d);
    max += d;
  }
  const ys = ticks(min, max);
  const [y0, y1] = [ys[0], ys.at(-1)];
  const [d0, d1] = [day(points[0].date), day(points.at(-1).date)];
  const x = (p) => PAD.l + 8 + ((day(p.date) - d0) / (d1 - d0)) * (W - PAD.l - PAD.r - 8);
  const y = (v) => H - PAD.b - ((v - y0) / (y1 - y0)) * (H - PAD.t - PAD.b);
  const last = points.at(-1);

  el.innerHTML = `
    <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}の推移。最新 ${fmt(last.value)} ${unit}">
      ${ys.map((v) => `<line class="grid" x1="${PAD.l}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text class="tick" x="0" y="${y(v) + 4}">${fmt(v)}</text>`).join('')}
      <polyline class="line" points="${points.map((p) => `${x(p)},${y(p.value)}`).join(' ')}"/>
      <text class="tick" x="${PAD.l}" y="${H - 6}">${fmtDate(points[0].date)}</text>
      <text class="tick" x="${W - PAD.r}" y="${H - 6}" text-anchor="end">${fmtDate(last.date)}</text>
      <circle class="last" cx="${x(last)}" cy="${y(last.value)}" r="6"/>
      <g class="hover" visibility="hidden"><line y1="${PAD.t}" y2="${H - PAD.b}"/><circle r="5"/></g>
    </svg>
    <output class="chart-tip" hidden></output>`;

  const hover = el.querySelector('.hover');
  const [line, dot] = hover.children;
  const tip = el.querySelector('.chart-tip');
  el.onpointermove = el.onpointerdown = (e) => {
    const px = e.clientX - el.getBoundingClientRect().left;
    const p = points.reduce((a, b) => (Math.abs(x(b) - px) < Math.abs(x(a) - px) ? b : a));
    hover.setAttribute('visibility', 'visible');
    line.setAttribute('x1', x(p));
    line.setAttribute('x2', x(p));
    dot.setAttribute('cx', x(p));
    dot.setAttribute('cy', y(p.value));
    tip.hidden = false;
    tip.textContent = `${fmtDate(p.date)}  ${fmt(p.value)} ${unit}`;
    tip.style.left = `${Math.max(0, Math.min(x(p) - tip.offsetWidth / 2, W - tip.offsetWidth))}px`;
  };
  el.onpointerleave = () => {
    hover.setAttribute('visibility', 'hidden');
    tip.hidden = true;
  };
}
