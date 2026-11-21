// Find editable ground for a check. Exit 12N's editable area is a strip along the parkway since 2026-11-21, and the
// first view's focus, and the spots the older checks named by latitude and longitude, are no longer in it. A check that
// places things asks here for ground it may place on, as near as can be to where it placed before:
//   nearestEditable(page, { lat, lon } | [x, y], roomM)  the nearest ground to a spot with `roomM` of editable ground on every side
//   standOnEditableGround(page, roomM)                  moves the camera's focus onto such ground (same heading and distance)
//   spotsApart(page, n, gapM, roomM)                    n spots at least `gapM` apart, nearest the focus first
// Each answers in local metres and in latitude and longitude ({ x, y, lat, lon }). Where the whole map is editable
// (Riverside) the spot asked for is the answer.

/** In the page: the nearest point to (wx, wy) with `roomM` m of editable ground round it, searched outward in rings. */
const SEARCH = `(wx, wy, roomM, taken, gapM) => {
  const { region } = window.exit12n;
  const rad = Math.PI / 180;
  const roomy = (x, y) => {
    if (!region.contains(x, y)) return false;
    if (roomM > 0) for (let a = 0; a < 360; a += 30) if (!region.contains(x + roomM * Math.sin(a * rad), y + roomM * Math.cos(a * rad))) return false;
    return !taken.some(([tx, ty]) => Math.hypot(tx - x, ty - y) < gapM);
  };
  for (let r = 0; r <= 900; r += 3) for (let a = 0; a < 360; a += r ? Math.max(3, Math.round(540 / r)) : 360) {
    const x = wx + r * Math.sin(a * rad), y = wy + r * Math.cos(a * rad);
    if (roomy(x, y)) return [x, y];
  }
  return null;
}`;

/** The nearest editable ground to a spot ({ lat, lon } or local [x, y]) with `roomM` m of editable ground on every side. */
export async function nearestEditable(page, want, roomM = 0) {
  const got = await page.evaluate(([want, roomM, search]) => {
    const { grid } = window.exit12n;
    const [wx, wy] = Array.isArray(want) ? want : grid.local.toLocal(want.lat, want.lon);
    const at = (0, eval)(search)(wx, wy, roomM, [], 0);
    return at ? { x: at[0], y: at[1], ...grid.local.toLatLon(at[0], at[1]), movedM: Math.hypot(at[0] - wx, at[1] - wy) } : null;
  }, [want, roomM, SEARCH]);
  if (!got) throw new Error(`no editable ground with ${roomM} m of room within 900 m of ${JSON.stringify(want)}`);
  return got;
}

/** Move the camera's focus onto editable ground with `roomM` m of room (the same heading and distance), and say where. */
export async function standOnEditableGround(page, roomM = 14) {
  const focus = await page.evaluate(() => window.exit12n.rig.state().focus);
  const at = await nearestEditable(page, [focus[0], focus[1]], roomM);
  if (at.movedM > 0.01) {
    await page.evaluate(([x, y]) => { const r = window.exit12n.rig; r.goTo({ ...r.pose, x, y }, false); window.exit12n.requestRender?.(); }, [at.x, at.y]);
    await page.waitForTimeout(400);
  }
  return at;
}

/** `n` spots of editable ground at least `gapM` apart, each with `roomM` m of room, the nearest to the focus first. */
export async function spotsApart(page, n, gapM, roomM = 4) {
  const got = await page.evaluate(([n, gapM, roomM, search]) => {
    const { grid, rig } = window.exit12n, [fx, fy] = rig.state().focus, find = (0, eval)(search), out = [];
    for (let i = 0; i < n; i++) { const at = find(fx, fy, roomM, out, gapM); if (!at) break; out.push(at); }
    return out.map(([x, y]) => ({ x, y, ...grid.local.toLatLon(x, y) }));
  }, [n, gapM, roomM, SEARCH]);
  if (got.length < n) throw new Error(`the editable area holds ${got.length} of ${n} spots ${gapM} m apart`);
  return got;
}
