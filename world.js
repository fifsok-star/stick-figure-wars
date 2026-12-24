/* Stick Figure Wars - holes in walls, flying rubble, solid collisions.
 *
 * Readable module, NOT part of the minified bundle in index.html. The game calls it through
 * window.SFWWorld; every hook in the bundle is guarded, so the game still runs without this file.
 * The list of hooks is in WORLD-HOOKS.md.
 *
 * World model: axis-aligned boxes {x0,x1,z0,z1,y0?,h,hp,mhp,role,bid}. "Carving" takes a wall box out
 * of the collision list and puts smaller boxes ("pieces", piece.pr = wall) in its place, while the
 * original triangles of the wall are clipped against the hole, so textures and colours stay.
 * A hole is fully described by [wall id, u, y, ru, ry, side], which is what goes over the network.
 */
(function () {
  "use strict";
  const CELL = 0.2, MAX_HOLES = 14, MAX_CARVED = 170;
  const T = () => window.THREE;
  let A = null, carved = new Set(), touched = new Set(), last = null, dirty = false, nav = false;

  /* ---------- helpers ---------- */
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  function rng(seed) {
    let s = seed >>> 0 || 1;
    return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  }
  const parent = (b) => (b && b.pr) || b;
  const alongX = (b) => b.x1 - b.x0 >= b.z1 - b.z0;

  function carvable(b) {
    if (!b || !b.hp || b.glass || b.dead || b.stump || b.nc || b.wall) return false;
    if (b.role && b.role !== "wall" && b.role !== "part") return false;
    const w = b.x1 - b.x0, d = b.z1 - b.z0;
    if (!b.role && Math.max(w, d) < Math.min(w, d) * 1.5) return false; // posts and trunks break whole
    return Math.min(w, d) <= 1.4 && Math.max(w, d) >= 0.6 && b.h - (b.y0 || 0) >= 0.5;
  }

  /* ---------- holes: shape ---------- */
  // Points on an ellipse at uneven angles: always convex, never round-looking. Two of them overlap.
  function holePolys(h, bid) {
    const r = rng((Math.imul(Math.round(h.u * 100), 73856093) ^ Math.imul(Math.round(h.y * 100), 19349663) ^ Math.round(h.ru * 100)) | 0);
    const out = [];
    const count = h.ru > 0.45 ? 3 : 1;
    for (let k = 0; k < count; k++) {
      const s = k ? 0.72 : 1, a0 = r() * 6.28, d = k ? 0.42 : 0;
      const cu = h.u + Math.cos(a0) * h.ru * d, cy = h.y + Math.sin(a0) * h.ry * d, n = k ? 6 : 8, p = [];
      for (let i = 0; i < n; i++) {
        const a = ((i + (r() - 0.5) * 0.75) / n) * Math.PI * 2;
        p.push([cu + Math.cos(a) * h.ru * s, cy + Math.sin(a) * h.ry * s]);
      }
      out.push(p);
    }
    // walk-through holes reach the ground, otherwise the leftover sill would block the way
    if (h.ru > 0.6 && h.ry > 1) {
      const w = h.ru * (0.62 + r() * 0.12), b = h.y - h.ry;
      out.push([[h.u - w * 0.95, b], [h.u + w, b], [h.u + w * 0.9, h.y], [h.u - w * 0.9, h.y]]);
    }
    return out;
  }
  const rectPoly = (a, b, c, d) => [[a, c], [b, c], [b, d], [a, d]];
  function inside(p, u, y) {
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      if ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (u - a[0]) < 0) return false;
    }
    return true;
  }
  const insideAny = (ps, u, y) => ps.some((p) => inside(p, u, y));

  /* ---------- holes: geometry clipping ---------- */
  // vertex = [x,y,z, nx,ny,nz, r,g,b, tu,tv]; ui = index of the axis along the wall (0 = x, 2 = z)
  function split(poly, a, b, ui, inn, out) {
    const n = poly.length, ex = b[0] - a[0], ey = b[1] - a[1];
    const D = (v) => ex * (v[1] - a[1]) - ey * (v[ui] - a[0]);
    for (let i = 0; i < n; i++) {
      const p = poly[i], q = poly[(i + 1) % n], dp = D(p), dq = D(q);
      (dp >= 0 ? inn : out).push(p);
      if (dp >= 0 !== dq >= 0) {
        const t = dp / (dp - dq), m = p.map((v, k) => v + (q[k] - v) * t);
        inn.push(m); out.push(m);
      }
    }
  }
  function subtract(polys, hole, ui) {
    let u0 = 1e9, u1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const p of hole) { u0 = Math.min(u0, p[0]); u1 = Math.max(u1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
    const res = [];
    for (const poly of polys) {
      let a = 1e9, b = -1e9, c = 1e9, d = -1e9;
      for (const v of poly) { a = Math.min(a, v[ui]); b = Math.max(b, v[ui]); c = Math.min(c, v[1]); d = Math.max(d, v[1]); }
      if (b <= u0 || a >= u1 || d <= y0 || c >= y1) { res.push(poly); continue; }
      let rem = poly;
      for (let i = 0; i < hole.length && rem.length >= 3; i++) {
        const inn = [], out = [];
        split(rem, hole[i], hole[(i + 1) % hole.length], ui, inn, out);
        if (out.length >= 3) res.push(out);
        rem = inn;
      }
    }
    return res;
  }
  // Part of the segment p->q (2D) that lies outside a convex polygon.
  function segOutside(segs, hole) {
    const res = [];
    for (const [p, q] of segs) {
      let t0 = 0, t1 = 1, hit = true;
      for (let i = 0; i < hole.length && hit; i++) {
        const a = hole[i], b = hole[(i + 1) % hole.length];
        const f = (v) => (b[0] - a[0]) * (v[1] - a[1]) - (b[1] - a[1]) * (v[0] - a[0]);
        const dp = f(p), dq = f(q);
        if (dp < 0 && dq < 0) hit = false;
        else if (dp < 0) t0 = Math.max(t0, dp / (dp - dq));
        else if (dq < 0) t1 = Math.min(t1, dp / (dp - dq));
      }
      if (!hit || t0 >= t1 - 1e-6) { res.push([p, q]); continue; }
      const L = (t) => p.map((v, k) => v + (q[k] - v) * t);
      if (t0 > 1e-4) res.push([p, L(t0)]);
      if (t1 < 1 - 1e-4) res.push([L(t1), q]);
    }
    return res;
  }
  function segInRect(p, q, u0, u1, y0, y1) {
    let t0 = 0, t1 = 1;
    for (const [a, d, lo, hi] of [[p[0], q[0] - p[0], u0, u1], [p[1], q[1] - p[1], y0, y1]]) {
      if (Math.abs(d) < 1e-9) { if (a < lo || a > hi) return null; continue; }
      let s = (lo - a) / d, e = (hi - a) / d;
      if (s > e) [s, e] = [e, s];
      t0 = Math.max(t0, s); t1 = Math.min(t1, e);
    }
    if (t0 >= t1) return null;
    const L = (t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    return [L(t0), L(t1)];
  }

  /* ---------- reading the wall's own triangles from the merged map meshes ---------- */
  function readVert(g, i) {
    const p = g.attributes.position, n = g.attributes.normal, c = g.attributes.color, t = g.attributes.uv;
    const cs = c.data ? 1 / 255 : 1, ns = n && n.data ? 1 / 127 : 1;
    return [p.getX(i), p.getY(i), p.getZ(i),
      n ? n.getX(i) * ns : 0, n ? n.getY(i) * ns : 1, n ? n.getZ(i) * ns : 0,
      c.getX(i) * cs, c.getY(i) * cs, c.getZ(i) * cs, t.getX(i), t.getY(i)];
  }
  function readWall(b) {
    const tris = [], segs = [], M = A.meshes();
    const tri = (g, a, c, d, k) => {
      const t = [readVert(g, a), readVert(g, c), readVert(g, d)];
      if (k !== 1) for (const v of t) { v[6] *= k; v[7] *= k; v[8] *= k; }
      tris.push(t);
    };
    const seg = (g, a) => {
      const p = g.attributes.position;
      segs.push([[p.getX(a), p.getY(a), p.getZ(a)], [p.getX(a + 1), p.getY(a + 1), p.getZ(a + 1)]]);
    };
    if (b.vr && M.wall) for (let i = 0; i < b.vr.length; i += 2) for (let v = b.vr[i]; v + 2 < b.vr[i + 1]; v += 3) tri(M.wall.geometry, v, v + 1, v + 2, 1);
    if (b.er && M.wallE) for (let i = 0; i < b.er.length; i += 2) for (let v = b.er[i]; v + 1 < b.er[i + 1]; v += 2) seg(M.wallE.geometry, v);
    if (b.mt && M.model) for (const v of b.mt) tri(M.model.geometry, v, v + 1, v + 2, 1);
    if (b.me && M.modelE) for (const v of b.me) seg(M.modelE.geometry, v);
    for (const h of b.hx || []) {
      if (!h.d.mesh) continue;
      const g = h.d.mesh.geometry, ix = g.index.array, k = h.d.mesh.material.color ? h.d.mesh.material.color.r : 1;
      // triangles were appended in vertex order, so find the first one by bisection
      let lo = 0, hi = ix.length / 3;
      while (lo < hi) { const m = (lo + hi) >> 1; if (ix[m * 3] < h.v0) lo = m + 1; else hi = m; }
      for (let i = lo * 3; i < ix.length && ix[i] < h.v1; i += 3) tri(g, ix[i], ix[i + 1], ix[i + 2], k);
      for (let v = h.e0; v + 1 < h.e1; v += 2) seg(h.d.lines.geometry, v);
    }
    return { tris, segs };
  }

  /* ---------- carving ---------- */
  function begin(b) {
    const cv = (b.cv = readWall(b));
    cv.holes = []; cv.pieces = []; cv.save = [];
    A.each(b, (arr, i) => cv.save.push(arr[i * 3], arr[i * 3 + 1], arr[i * 3 + 2]));
    A.hide(b);
    const list = A.boxes(), i = list.indexOf(b);
    if (i >= 0) list.splice(i, 1);
    carved.add(b); touched.add(b);
  }
  function dropPieces(cv) {
    if (cv.pieces.length) {
      const s = new Set(cv.pieces), list = A.boxes();
      let w = 0;
      for (let i = 0; i < list.length; i++) if (!s.has(list[i])) list[w++] = list[i];
      list.length = w;
      cv.pieces = [];
    }
    for (const o of [cv.mesh, cv.lines]) if (o) { o.parent && o.parent.remove(o); o.geometry.dispose(); }
    cv.mesh = cv.lines = null;
  }
  // Put the wall back exactly as it was (before it is destroyed as a whole, or at round start).
  function uncarve(b) {
    const cv = b.cv;
    if (!cv) return;
    dropPieces(cv);
    let k = 0;
    A.each(b, (arr, i) => { arr[i * 3] = cv.save[k++]; arr[i * 3 + 1] = cv.save[k++]; arr[i * 3 + 2] = cv.save[k++]; });
    b.cv = null;
    carved.delete(b);
    A.boxes().push(b);
    A.dirty();
  }

  function rebuild(b) {
    const cv = b.cv, ax = alongX(b), ui = ax ? 0 : 2, wi = ax ? 2 : 0;
    const u0 = ax ? b.x0 : b.z0, u1 = ax ? b.x1 : b.z1, w0 = ax ? b.z0 : b.x0, w1 = ax ? b.z1 : b.x1;
    const y0 = b.y0 || 0, y1 = b.h;
    const nu = Math.max(2, Math.round((u1 - u0) / CELL)), ny = Math.max(2, Math.round((y1 - y0) / CELL));
    const cu = (u1 - u0) / nu, cy = (y1 - y0) / ny;
    const polys = [];
    for (const h of cv.holes) polys.push(...holePolys(h, b.bid));
    // 1. which cells are still solid
    const g = new Uint8Array(nu * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nu; i++) g[j * nu + i] = insideAny(polys, u0 + (i + 0.5) * cu, y0 + (j + 0.5) * cy) ? 0 : 1;
    // 2. anything no longer connected to the ground or to the neighbouring wall falls out
    const seen = new Uint8Array(nu * ny), st = [];
    const push = (i, j) => { const k = j * nu + i; if (g[k] && !seen[k]) { seen[k] = 1; st.push(k); } };
    for (let i = 0; i < nu; i++) push(i, 0);
    for (let j = 0; j < ny; j++) { push(0, j); push(nu - 1, j); }
    while (st.length) {
      const k = st.pop(), i = k % nu, j = (k / nu) | 0;
      if (i) push(i - 1, j); if (i < nu - 1) push(i + 1, j); if (j) push(i, j - 1); if (j < ny - 1) push(i, j + 1);
    }
    let solid = 0;
    for (let k = 0; k < g.length; k++) {
      if (g[k] && !seen[k]) {
        g[k] = 0;
        const i = k % nu, j = (k / nu) | 0;
        polys.push(rectPoly(u0 + i * cu - 0.02, u0 + (i + 1) * cu + 0.02, y0 + j * cy - 0.02, y0 + (j + 1) * cy + 0.02));
      }
      solid += g[k];
    }
    cv.solid = solid / g.length;
    // 3. collision: merge the remaining cells into as few boxes as possible
    dropPieces(cv);
    const used = new Uint8Array(nu * ny), list = A.boxes();
    for (let j = 0; j < ny; j++) for (let i = 0; i < nu; i++) {
      if (!g[j * nu + i] || used[j * nu + i]) continue;
      let je = j + 1; // tall pieces first: they keep the bots' path map simple
      while (je < ny && g[je * nu + i] && !used[je * nu + i]) je++;
      let ie = i + 1;
      for (; ie < nu; ie++) { let ok = 1; for (let q = j; q < je && ok; q++) if (!g[q * nu + ie] || used[q * nu + ie]) ok = 0; if (!ok) break; }
      for (let q = j; q < je; q++) for (let r = i; r < ie; r++) used[q * nu + r] = 1;
      const a = u0 + i * cu, c = u0 + ie * cu;
      const pc = { x0: ax ? a : w0, x1: ax ? c : w1, z0: ax ? w0 : a, z1: ax ? w1 : c, h: y0 + je * cy, fill: b.fill, wall: false,
        role: b.role, hid: b.hid, bid: b.bid, hp: 1, mhp: b.mhp, pr: b, srch: true };
      const lo = y0 + j * cy;
      if (lo > 0.001) pc.y0 = lo;
      cv.pieces.push(pc); list.push(pc);
    }
    // 4. picture: the wall's own triangles minus the holes, plus the broken edge
    const P = [], N = [], C = [], U = [], E = [];
    const put = (v) => { P.push(v[0], v[1], v[2]); N.push(v[3], v[4], v[5]); C.push(v[6], v[7], v[8]); U.push(v[9], v[10]); };
    for (const t of cv.tris) {
      let ps = [t];
      for (const h of polys) { ps = subtract(ps, h, ui); if (!ps.length) break; }
      for (const p of ps) for (let i = 1; i + 1 < p.length; i++) { put(p[0]); put(p[i]); put(p[i + 1]); }
    }
    for (const s of cv.segs) {
      let ss = [[[s[0][ui], s[0][1], s[0][wi]], [s[1][ui], s[1][1], s[1][wi]]]];
      for (const h of polys) { ss = segOutside(ss, h); if (!ss.length) break; }
      for (const [p, q] of ss) for (const v of [p, q]) ax ? E.push(v[0], v[1], v[2]) : E.push(v[2], v[1], v[0]);
    }
    const col = new (T().Color)(b.fill || "#9a9184").lerp(new (T().Color)("#8d7f70"), 0.55);
    polys.forEach((h, hi) => {
      for (let i = 0; i < h.length; i++) {
        let s = segInRect(h[i], h[(i + 1) % h.length], u0, u1, y0, y1);
        if (!s) continue;
        let ss = [s];
        polys.forEach((o, oi) => { if (oi !== hi) ss = segOutside(ss, o); });
        for (const [p, q] of ss) {
          let nu_ = q[1] - p[1], ny_ = -(q[0] - p[0]);
          const l = Math.hypot(nu_, ny_) || 1; nu_ /= -l; ny_ /= -l;
          const sh = 0.72 + 0.2 * ny_ + 0.06 * nu_;
          const V = (e, w) => { const v = [0, e[1], 0, 0, ny_, 0, col.r * sh, col.g * sh, col.b * sh, w * 0.5, (e[0] + e[1]) * 0.5]; v[ui] = e[0]; v[wi] = w; v[3 + ui] = nu_; return v; };
          const a = V(p, w0), c = V(q, w0), d = V(q, w1), e = V(p, w1);
          for (const v of [a, c, d, a, d, e, a, d, c, a, e, d]) put(v); // both sides: winding depends on the axis
          for (const w of [w0 - 0.004, w1 + 0.004]) for (const v of [p, q]) ax ? E.push(v[0], v[1], w) : E.push(w, v[1], v[0]);
        }
      }
    });
    const G = new (T().BufferGeometry)(), F = T().Float32BufferAttribute;
    G.setAttribute("position", new F(P, 3)); G.setAttribute("normal", new F(N, 3)); G.setAttribute("color", new F(C, 3)); G.setAttribute("uv", new F(U, 2));
    cv.mesh = new (T().Mesh)(G, A.mat());
    cv.mesh.castShadow = cv.mesh.receiveShadow = true;
    const L = new (T().BufferGeometry)();
    L.setAttribute("position", new F(E, 3));
    cv.lines = new (T().LineSegments)(L, A.ink());
    for (const o of [cv.mesh, cv.lines]) { o.matrixAutoUpdate = false; A.group().add(o); }
    A.dirty();
    // window frames, planks and bullet marks that were hanging where the hole is now
    const house = b.hid !== undefined && A.house(b.hid);
    if (house && house.decos) for (const d of house.decos) {
      if (d.gone || d.x0 > b.x1 + 0.2 || d.x1 < b.x0 - 0.2 || d.z0 > b.z1 + 0.2 || d.z1 < b.z0 - 0.2) continue;
      const u = ax ? (d.x0 + d.x1) / 2 : (d.z0 + d.z1) / 2;
      if (insideAny(polys, u, ((d.y0 || 0) + (d.y1 === undefined ? d.y0 || 0 : d.y1)) / 2)) { d.gone = true; A.hide(d); }
    }
    const marks = A.marks();
    if (marks) {
      const m = marks.instanceMatrix.array; let ch = false;
      for (let i = 0; i < marks.count; i++) {
        const o = i * 16;
        if (m[o + 12 + wi] < w0 - 0.1 || m[o + 12 + wi] > w1 + 0.1 || (m[o] === 0 && m[o + 5] === 0 && m[o + 10] === 0)) continue;
        if (insideAny(polys, m[o + 12 + ui], m[o + 13])) { for (let q = 0; q < 12; q++) m[o + q] = 0; ch = true; }
      }
      if (ch) marks.instanceMatrix.needsUpdate = true;
    }
  }

  // The one way a hole appears, locally and from the network. Returns true when the wall changed.
  function carve(b, u, y, ru, ry, side, quiet) {
    b = parent(b);
    if (!carvable(b)) return false;
    const h = { u: Math.round(u * 100) / 100, y: Math.round(y * 100) / 100, ru: Math.round(ru * 100) / 100, ry: Math.round(ry * 100) / 100, side };
    const ax = alongX(b), u0 = ax ? b.x0 : b.z0, u1 = ax ? b.x1 : b.z1, y0 = b.y0 || 0;
    const du = Math.max(u0 - h.u, 0, h.u - u1) / h.ru, dy = Math.max(y0 - h.y, 0, h.y - b.h) / h.ry;
    if (du * du + dy * dy >= 0.95) return false;
    if (b.cv && b.cv.holes.some((o) => o.u === h.u && o.y === h.y && o.ru === h.ru)) return false;
    if (!b.cv) begin(b);
    const cv = b.cv;
    const before = cv.solid === undefined ? 1 : cv.solid;
    cv.holes.push(h);
    if (h.ru > 0.45) nav = true;
    rebuild(b);
    dirty = true;
    if (!quiet) spray(b, h, before - cv.solid);
    if (cv.solid < 0.38 || cv.holes.length > MAX_HOLES) { b.low = true; A.kill(b); } // low = a stump you can step over
    // holes weaken the house as well: it comes down when 40% of its walls are gone in total
    const house = b.role === "wall" && b.hid !== undefined ? A.house(b.hid) : null;
    if (house && !house.col && house.walls) {
      let lost = house.dead;
      for (const w of house.boxes) if (w.cv) lost += 1 - w.cv.solid;
      if (lost >= house.walls * 0.4) A.fall(house);
    }
    return true;
  }

  /* ---------- damage ---------- */
  const SIZE = [[40, 0.4], [160, 1], [200, 1.12], [220, 1.2], [260, 1.3], [300, 1.45], [420, 1.85]];
  function holeSize(dmg) {
    if (dmg < 35) return 0;
    for (let i = 1; i < SIZE.length; i++) if (dmg <= SIZE[i][0]) {
      const [a, ra] = SIZE[i - 1], [b, rb] = SIZE[i];
      return ra + ((rb - ra) * clamp(dmg - a, 0, b - a)) / (b - a);
    }
    return 1.85;
  }
  let batch = [];
  // Called for every box in reach of an explosion. true = handled here.
  function hit(f, x, y, z, reach, dmg, dist, killed) {
    const b = parent(f);
    if (!carvable(b)) return f !== b;
    if (batch.seen.has(b)) return true;
    batch.seen.add(b);
    const R = holeSize(dmg);
    b.hp -= dmg * (1 - dist / reach) * (R ? 0.42 : 1);
    touched.add(b);
    if (b.hp <= 0) { killed.push(b); return true; }
    if (!R) return true;
    const ax = alongX(b), c = ax ? (b.z0 + b.z1) / 2 : (b.x0 + b.x1) / 2, half = (ax ? b.z1 - b.z0 : b.x1 - b.x0) / 2;
    const side = (ax ? z : x) < c ? 1 : -1, d = Math.max(0, Math.abs((ax ? z : x) - c) - half);
    if (d >= R * 1.7) return true;
    const ru = R * Math.sqrt(1 - Math.pow(d / (R * 1.75), 2)), floor = batch.floor;
    let ry = ru * 1.12, cy = y;
    if (y - floor < 1.7 && ru > 0.7) { ry = Math.max(ry, 1.14); cy = Math.max(y, floor + ry * 0.82); } // a hole you can walk through
    batch.push([b, ax ? x : z, cy, ru, ry, side]);
    return true;
  }
  function blastBegin(x, y, z) { batch = []; batch.seen = new Set(); batch.floor = A.floor(x, z, y + 0.3); }
  function blastEnd(send) {
    const msg = [];
    for (const h of batch) if (!h[0].dead && !h[0].stump && carve(...h)) msg.push(pack(h[0], h[1], h[2], h[3], h[4], h[5]));
    batch = [];
    if (send) sendHoles(msg);
  }
  const pack = (b, u, y, ru, ry, s) => [b.bid, Math.round(u * 100), Math.round(y * 100), Math.round(ru * 100), Math.round(ry * 100), s];
  function sendHoles(list) { for (let i = 0; i < list.length; i += 14) A.send(["ho", list.slice(i, i + 14)]); } // events have ~1.7 kB per update
  function net(list) {
    if (!Array.isArray(list) || A.off()) return;
    for (const h of list.slice(0, 60)) {
      if (!Array.isArray(h) || !h.every((v) => typeof v === "number" && isFinite(v))) continue;
      const b = A.byId(h[0] | 0);
      if (b) carve(b, h[1] / 100, h[2] / 100, clamp(h[3] / 100, 0.1, 2.5), clamp(h[4] / 100, 0.1, 3), h[5] < 0 ? -1 : 1);
    }
  }
  // Bullets: a few hits in the same place knock out a loophole.
  function bullet(f, dmg, x, y, z) {
    const b = parent(f);
    if (A.off()) return true;
    if (!carvable(b)) return f !== b;
    if (carved.size >= MAX_CARVED && !b.cv) return false;
    touched.add(b);
    const ax = alongX(b), u = ax ? x : z, s = b.shots || (b.shots = []);
    b.hp -= dmg * 0.14;
    if (b.hp <= 0) { A.kill(b); A.send(["bx", b.bid]); return true; }
    let g = s.find((q) => Math.abs(q[0] - u) < 0.34 && Math.abs(q[1] - y) < 0.34);
    if (!g) { s.push((g = [u, y, 0])); if (s.length > 12) s.shift(); }
    g[2] += dmg;
    if (g[2] < 75) return true;
    s.splice(s.indexOf(g), 1);
    const c = ax ? (b.z0 + b.z1) / 2 : (b.x0 + b.x1) / 2, side = (ax ? z : x) < c ? 1 : -1;
    const r = 0.2 + Math.random() * 0.08;
    if (carve(b, g[0], g[1], r, r * 1.05, side)) sendHoles([pack(b, g[0], g[1], r, r * 1.05, side)]);
    return true;
  }

  /* ---------- rubble with physics ---------- */
  let ch = null, KINDS = 3;
  function makeChunks() {
    const small = (navigator.maxTouchPoints || 0) > 1 && Math.min(screen.width, screen.height) < 900;
    const per = small ? 45 : 95;
    ch = { list: [], at: 0, meshes: [] };
    const Z = new (T().Matrix4)().makeScale(0, 0, 0);
    for (let k = 0; k < KINDS; k++) {
      const r = rng(77 + k * 1301), g = new (T().BoxGeometry)(1, [0.62, 0.8, 0.45][k], [0.8, 0.7, 1.05][k]).toNonIndexed(), p = g.attributes.position, m = new Map(), c = [];
      for (let i = 0; i < p.count; i++) { // move the 8 corners, so that no chunk is a perfect box
        const key = p.getX(i).toFixed(2) + p.getY(i).toFixed(2) + p.getZ(i).toFixed(2);
        if (!m.has(key)) m.set(key, [0.62 + r() * 0.42, 0.62 + r() * 0.42, 0.62 + r() * 0.42]);
        const s = m.get(key);
        p.setXYZ(i, p.getX(i) * s[0], p.getY(i) * s[1], p.getZ(i) * s[2]);
      }
      g.computeVertexNormals();
      for (let i = 0; i < p.count; i++) { const n = g.attributes.normal, s = 0.84 + 0.16 * n.getY(i) + 0.08 * n.getX(i); c.push(s, s, s); }
      g.setAttribute("color", new (T().Float32BufferAttribute)(c, 3));
      const im = new (T().InstancedMesh)(g, new (T().MeshBasicMaterial)({ vertexColors: true }), per);
      im.frustumCulled = false; im.castShadow = true;
      im.instanceMatrix.setUsage(T().DynamicDrawUsage);
      for (let i = 0; i < per; i++) { im.setMatrixAt(i, Z); im.setColorAt(i, new (T().Color)("#999")); ch.list.push({ k, i, on: 0, q: new (T().Quaternion)(), x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, s: 0.1, t: 0 }); }
      A.group().add(im); ch.meshes.push(im);
    }
    ch.list.sort((a, b) => a.i - b.i);
  }
  const tmpC = () => (ch.c || (ch.c = new (T().Color)()));
  function chunk(x, y, z, vx, vy, vz, s, color) {
    if (!ch) return;
    const c = ch.list[(ch.at = (ch.at + 1) % ch.list.length)];
    c.on = 1; c.t = 0; c.x = x; c.y = y; c.z = z; c.vx = vx; c.vy = vy; c.vz = vz; c.s = s;
    c.wx = (Math.random() - 0.5) * 16; c.wy = (Math.random() - 0.5) * 16; c.wz = (Math.random() - 0.5) * 16;
    c.q.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
    const im = ch.meshes[c.k];
    im.setColorAt(c.i, tmpC().set(color).multiplyScalar(0.8 + Math.random() * 0.25));
    im.instanceColor.needsUpdate = true;
  }
  const R = (a) => (Math.random() - 0.5) * 2 * a;
  function near(x, z, d) { const c = A.camera(); return Math.hypot(c.x - x, c.z - z) < d; }
  function spray(b, h, part) {
    const ax = alongX(b), x = ax ? h.u : (b.x0 + b.x1) / 2, z = ax ? (b.z0 + b.z1) / 2 : h.u;
    if (!near(x, z, 90)) return;
    const big = h.ru > 0.45, area = Math.max(0, part) * (ax ? b.x1 - b.x0 : b.z1 - b.z0) * (b.h - (b.y0 || 0));
    const n = big ? clamp(Math.round(area * 7), 2, 16) : 4, u0 = ax ? b.x0 : b.z0, u1 = ax ? b.x1 : b.z1;
    for (let i = 0; i < n; i++) {
      const u = clamp(h.u + R(h.ru), u0, u1), y = clamp(h.y + R(h.ry), b.y0 || 0, b.h), f = (big ? 2 + Math.random() * 6 : 1 + Math.random() * 2) * (Math.random() < 0.8 ? h.side : -h.side * 0.5);
      const v = R(big ? 2.2 : 0.8);
      chunk(ax ? u : x, y, ax ? z : u, ax ? v : f, big ? Math.random() * 4.5 : Math.random() * 1.5, ax ? f : v,
        big ? 0.13 + Math.random() * 0.22 : 0.05 + Math.random() * 0.05, Math.random() < 0.55 ? b.fill || "#9a9184" : "#8d7f70");
    }
    A.dust(x, h.y, z); A.sound(big ? "crash" : "step", x, z);
  }
  // A whole box broke.
  function burst(b) {
    const w = b.x1 - b.x0, d = b.z1 - b.z0, y0 = b.y0 || 0, H = b.h0 || b.h, cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
    if (!near(cx, cz, 110)) return;
    const n = clamp(Math.round(3 + w * d * (H - y0) * 6), 3, 14), l = last && A.now() - last.t < 0.4 ? last : null;
    for (let i = 0; i < n; i++) {
      const x = b.x0 + Math.random() * w, y = y0 + Math.random() * (H - y0), z = b.z0 + Math.random() * d;
      let vx = R(1.6), vy = Math.random() * 2.5, vz = R(1.6);
      if (l) { const q = Math.hypot(x - l.x, y - l.y, z - l.z) || 1, f = clamp(9 / q, 0.8, 7); vx += ((x - l.x) / q) * f; vy += Math.max(0, ((y - l.y) / q) * f) + 1; vz += ((z - l.z) / q) * f; }
      chunk(x, y, z, vx, vy, vz, clamp(0.12 + Math.random() * 0.24, 0.05, Math.max(0.12, Math.min(w, d, H - y0) * 0.9)), b.fill || "#9a9184");
    }
  }
  function collapse(h) {
    if (!near(h.cx, h.cz, 140)) return;
    const n = Math.min(80, ch ? ch.list.length * 0.4 : 0) | 0;
    for (let i = 0; i < n; i++) chunk(h.cx + R(h.w * 0.5), 0.5 + Math.random() * h.h, h.cz + R(h.d * 0.5), R(2.5), Math.random() * 2, R(2.5), 0.16 + Math.random() * 0.34, Math.random() < 0.7 ? h.wc || "#9a9184" : "#8a8378");
  }
  // Any explosion: remembers where it was (for burst) and throws the rubble lying around.
  function boom(x, y, z, r) {
    last = { x, y, z, t: A.now() };
    if (ch) for (const c of ch.list) {
      if (!c.on) continue;
      const dx = c.x - x, dy = c.y - y, dz = c.z - z, d = Math.hypot(dx, dy, dz);
      if (d > r) continue;
      const f = ((1 - d / r) * 9) / (0.6 + c.s * 2);
      c.on = 1; c.t = 0; c.vx += (dx / (d + 0.3)) * f; c.vy += 1.5 + f * 0.6; c.vz += (dz / (d + 0.3)) * f; c.wx = R(12); c.wz = R(12);
    }
  }
  function wakeAll() { if (ch) for (const c of ch.list) if (c.on === 2) c.on = 1, c.t = 0; }

  let dq = null, axis = null, M4 = null, V3 = null, S3 = null;
  function stepChunks(dt) {
    if (!ch) return;
    if (!dq) { dq = new (T().Quaternion)(); axis = new (T().Vector3)(); M4 = new (T().Matrix4)(); V3 = new (T().Vector3)(); S3 = new (T().Vector3)(); }
    const me = A.me(), kick = me && me.alive && !(me.veh >= 0) && Math.hypot(me.vx, me.vz) > 1;
    let ch0 = 0;
    for (const c of ch.list) {
      if (!c.on) continue;
      if (kick && Math.abs(c.x - me.x) < 0.5 && Math.abs(c.z - me.z) < 0.5 && Math.abs(c.y - me.y) < 0.5) { c.on = 1; c.t = 0; c.vx = me.vx * 0.55 + R(0.5); c.vz = me.vz * 0.55 + R(0.5); c.vy = 0.8 + Math.random(); c.wx = R(8); c.wz = R(8); }
      if (c.on !== 1) continue;
      const r = c.s * 0.36, sp = Math.hypot(c.vx, c.vy, c.vz), n = clamp(Math.ceil((sp * dt) / 0.12), 1, 8), h = dt / n;
      let ground = false;
      for (let k = 0; k < n; k++) {
        const px = c.x, py = c.y, pz = c.z;
        c.vy -= 20 * h; c.x += c.vx * h; c.y += c.vy * h; c.z += c.vz * h;
        const g = A.terrain(c.x, c.z) + r;
        if (c.y < g) { c.y = g; ground = true; bounce(c, 0, 1, 0); }
        for (const b of A.near(c.x, c.z)) {
          const lo = b.y0 || 0;
          if (b.glass || c.x < b.x0 - r || c.x > b.x1 + r || c.z < b.z0 - r || c.z > b.z1 + r || c.y < lo - r || c.y > b.h + r) continue;
          // leave through the face it came in by
          if (py >= b.h + r - 0.03) { c.y = b.h + r; ground = true; bounce(c, 0, 1, 0); }
          else if (px <= b.x0 - r + 0.001) { c.x = b.x0 - r; bounce(c, -1, 0, 0); }
          else if (px >= b.x1 + r - 0.001) { c.x = b.x1 + r; bounce(c, 1, 0, 0); }
          else if (pz <= b.z0 - r + 0.001) { c.z = b.z0 - r; bounce(c, 0, 0, -1); }
          else if (pz >= b.z1 + r - 0.001) { c.z = b.z1 + r; bounce(c, 0, 0, 1); }
          else if (py <= lo - r + 0.03) { c.y = lo - r; bounce(c, 0, -1, 0); }
          else { // started inside (it was part of this wall): squeeze out the nearest side
            const o = [c.x - b.x0, b.x1 - c.x, c.z - b.z0, b.z1 - c.z], m = o.indexOf(Math.min(...o));
            if (m === 0) c.x = b.x0 - r; else if (m === 1) c.x = b.x1 + r; else if (m === 2) c.z = b.z0 - r; else c.z = b.z1 + r;
          }
        }
      }
      const w = Math.hypot(c.wx, c.wy, c.wz);
      if (w > 0.01) { dq.setFromAxisAngle(axis.set(c.wx / w, c.wy / w, c.wz / w), w * dt); c.q.premultiply(dq).normalize(); }
      if (ground) {
        // roll the way it moves, then come to rest on its flattest face
        const f = Math.exp(-dt * 5); c.vx *= f; c.vz *= f;
        c.wx = c.vz / Math.max(r, 0.05); c.wz = -c.vx / Math.max(r, 0.05); c.wy *= f;
        if (Math.hypot(c.vx, c.vz) < 0.9) {
          axis.set(0, 1, 0).applyQuaternion(c.q); const sgn = axis.y < 0 ? -1 : 1; axis.multiplyScalar(sgn);
          V3.set(0, 1, 0); dq.setFromUnitVectors(axis, V3);
          const e = Math.min(1, dt * 9); dq.x *= e; dq.y *= e; dq.z *= e; dq.normalize(); c.q.premultiply(dq).normalize(); c.wx = c.wz = 0;
        }
        c.t += dt;
        if (c.t > 0.9 && Math.hypot(c.vx, c.vy, c.vz) < 0.6) { c.on = 2; c.vx = c.vy = c.vz = 0; }
      }
      const sink = c.on === 2 || (ground && Math.hypot(c.vx, c.vz) < 0.9) ? c.s * 0.06 : 0;
      ch.meshes[c.k].setMatrixAt(c.i, M4.compose(V3.set(c.x, c.y - sink, c.z), c.q, S3.set(c.s, c.s, c.s)));
      ch0 |= 1 << c.k;
    }
    for (let k = 0; k < KINDS; k++) if (ch0 & (1 << k)) ch.meshes[k].instanceMatrix.needsUpdate = true;
  }
  function bounce(c, nx, ny, nz) {
    const vn = c.vx * nx + c.vy * ny + c.vz * nz;
    if (vn >= 0) return;
    const e = vn < -2 ? 0.32 : 0, j = -(1 + e) * vn, f = vn < -2 ? 0.75 : 1;
    c.vx = (c.vx + j * nx) * (nx ? 1 : f); c.vy = (c.vy + j * ny) * (ny ? 1 : f); c.vz = (c.vz + j * nz) * (nz ? 1 : f);
    if (vn < -3) { c.wx = R(9); c.wy = R(9); c.wz = R(9); }
  }

  /* ---------- nothing walks through anything ---------- */
  const PR = 0.4, STEP = 0.45;
  function stuck(e) {
    const m = (PR - 0.03) * (PR - 0.03);
    for (const b of A.near(e.x, e.z)) {
      if (b.h <= e.y + STEP || (b.y0 && b.y0 >= e.y + 1.75)) continue;
      const dx = e.x - clamp(e.x, b.x0, b.x1), dz = e.z - clamp(e.z, b.z0, b.z1);
      if (dx * dx + dz * dz < m) return true;
    }
    return false;
  }
  function settle(e, px, pz, wasFree, push) {
    push(e);
    for (let i = 0; i < 3 && stuck(e); i++) push(e);
    if (wasFree && stuck(e)) { e.x = px; e.z = pz; return false; }
    return true;
  }
  // Move in short steps, so that neither a dive nor a slow frame can jump over a wall.
  // Is there a wall between (x,z) and where the player ended up? Only boxes count, not the ground, so it
  // also works in craters. A box he already stands in (sandbags dropped on him) must let him out.
  function crosses(x, z, e) {
    const dx = e.x - x, dz = e.z - z, d = Math.hypot(dx, dz);
    if (d < 0.02 || d > 3) return false;
    const seen = new Set();
    for (const [px, pz] of [[x, z], [e.x, e.z], [x + dx / 2, z + dz / 2]]) for (const b of A.near(px, pz)) {
      if (seen.has(b)) continue;
      seen.add(b);
      if (b.h <= e.y + STEP || (b.y0 && b.y0 >= e.y + 1.75) || (x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1)) continue;
      let t0 = 0, t1 = 1;
      for (const [p, v, lo, hi] of [[x, dx, b.x0, b.x1], [z, dz, b.z0, b.z1]]) {
        if (Math.abs(v) < 1e-9) { if (p <= lo || p >= hi) t1 = -1; continue; }
        const q = (lo - p) / v, r = (hi - p) / v;
        t0 = Math.max(t0, Math.min(q, r)); t1 = Math.min(t1, Math.max(q, r));
      }
      if (t0 < t1) return true;
    }
    return false;
  }
  function slide(e, dt, push) {
    // something else (a vehicle, a crowd) may have moved the player since the last step
    const l = e.lastPos, now = A.now();
    if (l && now - l.t < 0.2 && Math.abs(l.y - e.y) < 0.6 && crosses(l.x, l.z, e)) { e.x = l.x; e.z = l.z; }
    const dx = e.vx * dt, dz = e.vz * dt, n = clamp(Math.ceil(Math.hypot(dx, dz) / 0.15), 1, 14);
    for (let i = 0; i < n; i++) {
      const px = e.x, pz = e.z, free = !stuck(e);
      e.x += dx / n; e.z += dz / n;
      if (!settle(e, px, pz, free, push)) { // corner: try to slide along one axis
        e.x = px + dx / n; if (stuck(e)) e.x = px;
        e.z = pz + dz / n; if (stuck(e)) e.z = pz;
      }
      if (Math.abs(e.x - px) + Math.abs(e.z - pz) > 0.25 && crosses(px, pz, e)) { e.x = px; e.z = pz; }
    }
    if (!l) e.lastPos = { x: e.x, y: e.y, z: e.z, t: now }; else { l.x = e.x; l.y = e.y; l.z = e.z; l.t = now; }
  }
  // Bots get pushed apart from each other; do not let that push them into a wall.
  function apart(list, fn) {
    const o = []; for (const e of list) if (e.bot && e.alive && !(e.veh >= 0)) o.push([e, e.x, e.z]);
    fn();
    for (const [e, x, z] of o) {
      const dx = e.x - x, dz = e.z - z, d = Math.hypot(dx, dz);
      if (d < 1e-6) continue;
      if (d > 0.2) { e.x = x + (dx / d) * 0.2; e.z = z + (dz / d) * 0.2; } // a crowd must not shove anyone across a wall
      if (stuck(e)) { e.x = x; e.z = z; }
    }
  }
  // Vehicles are long: besides the middle circle check the four corners. If a turn still leaves
  // a corner inside a wall, the vehicle stays where it was in the previous step.
  function hull(e, hx, hz, push) {
    const r = hx * 0.55, w = hx - r, l = hz - r, s = Math.sin(e.yaw), c = Math.cos(e.yaw);
    for (let k = 0; k < 2; k++) for (const [u, v] of [[w, l], [-w, l], [w, -l], [-w, -l]]) {
      const ox = u * c + v * s, oz = -u * s + v * c;
      e.x += ox; e.z += oz; push(e, r); e.x -= ox; e.z -= oz;
    }
    const bad = corners(e, hx * 0.96, hz * 0.98, s, c), o = e.okPos;
    if (bad && o && !o.bad && Math.hypot(o.x - e.x, o.z - e.z) < 3) {
      e.x = o.x; e.z = o.z; e.yaw = o.yaw; e.hitW = true;
      if (!e.air) e.spd *= 0.8;
      return;
    }
    e.okPos = { x: e.x, z: e.z, yaw: e.yaw, bad };
  }
  function corners(e, hx, hz, s, c) {
    for (const [u, v] of [[hx, hz], [-hx, hz], [hx, -hz], [-hx, -hz], [0, hz], [0, -hz]]) {
      const x = e.x + u * c + v * s, z = e.z - u * s + v * c;
      for (const b of A.near(x, z)) if (!b.glass && b.h > e.y + 0.6 && !(b.y0 && b.y0 > e.y + 2.2) && x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1) return true;
    }
    return false;
  }
  // Barrel against a wall: raise the weapon instead of poking it through.
  function raise(e, dt) {
    const st = e.st | 0, c = A.camera();
    let want = 0;
    if (st < 2 && !(e.veh >= 0) && Math.hypot(c.x - e.x, c.z - e.z) < 45) {
      const cp = Math.cos(e.pitch), y = e.y + (st === 1 ? 0.75 : 1.38);
      const d = A.ray(e.x, y, e.z, -Math.sin(e.yaw) * cp, Math.sin(e.pitch), -Math.cos(e.yaw) * cp, 1.2);
      if (d < 1.15) want = clamp((1.15 - d) / 0.55, 0, 1) * (1.15 - Math.max(0, e.pitch));
    }
    e.wpR = (e.wpR || 0) + (Math.max(0, want) - (e.wpR || 0)) * Math.min(1, dt * 14);
    return e.wpR;
  }
  // A falling body slides away from the wall instead of lying half inside it.
  function corpse(e, pos) {
    const y = e.y + 0.35, s = e.dFwd ? 1 : -1, dx = -Math.sin(e.yaw) * s, dz = -Math.cos(e.yaw) * s;
    if (e.cpT !== e.dSeed + e.x) { // once per death, and again if it is still being thrown
      e.cpT = e.dSeed + e.x;
      const kl = Math.hypot(e.kx, e.kz) * 0.9, kd = kl > 0.01 ? A.ray(e.x, y, e.z, (e.kx * 0.9) / kl, 0, (e.kz * 0.9) / kl, kl + 0.35) : 9;
      e.cpK = kl > 0.01 ? clamp((kd - 0.35) / kl, 0, 1) : 1;
      const x = e.x + e.kx * 0.9 * e.cpK, z = e.z + e.kz * 0.9 * e.cpK;
      const fr = A.ray(x, y, z, dx, 0, dz, 2), bk = A.ray(x, y, z, -dx, 0, -dz, 2);
      e.cpS = Math.min(Math.max(0, 1.95 - fr), Math.max(0, bk - 0.3));
    }
    const f = Math.min(1, e.deadT * 2.4);
    pos.x = e.x + e.kx * 0.9 * f * e.cpK - dx * e.cpS * f;
    pos.z = e.z + e.kz * 0.9 * f * e.cpK - dz * e.cpS * f;
  }

  /* ---------- round, map, late joiners ---------- */
  function reset() {
    for (const b of [...carved]) uncarve(b);
    for (const b of touched) { b.hp = b.mhp; b.shots = null; b.low = false; }
    touched.clear(); last = null; dirty = false; nav = false; queue = []; due = [];
    if (ch) { const Z = new (T().Matrix4)().makeScale(0, 0, 0); for (const c of ch.list) if (c.on) { c.on = 0; ch.meshes[c.k].setMatrixAt(c.i, Z); } for (const m of ch.meshes) m.instanceMatrix.needsUpdate = true; }
  }
  function newMap() { carved = new Set(); touched = new Set(); last = null; ch = null; makeChunks(); }

  // The host tells new players, bit by bit, which walls are already broken. Runs on real time, not on
  // game time: on a slow computer the game clock lags and the list would come much too late. The list is
  // sent twice, because a player who is still loading the map misses the first one (repeats are ignored).
  let known = new Set(), syncT = 0, due = [], queue = [], qT = 0;
  function lateJoin() {
    if (!A.online() || !A.isHost()) { known = new Set(); queue = []; due = []; return; }
    const now = A.now();
    if (queue.length && now >= qT) { qT = now + 0.3; A.send(queue.shift()); }
    if (now < syncT) return;
    syncT = now + 0.5;
    const ids = A.humans();
    if (known.size && ids.some((i) => !known.has(i))) due = [now + 2, now + 9];
    known = new Set(ids);
    if (due.length && now >= due[0] && !queue.length) {
      due.shift();
      const w = A.broken(), h = [];
      for (let i = 0; i < w.length; i += 60) queue.push(["bx"].concat(w.slice(i, i + 60)));
      for (const b of carved) for (const o of b.cv.holes) h.push(pack(b, o.u, o.y, o.ru, o.ry, o.side));
      for (let i = 0; i < h.length; i += 14) queue.push(["ho", h.slice(i, i + 14)]);
    }
  }
  function tick(dt) {
    if (dirty) { dirty = false; wakeAll(); if (nav) { nav = false; A.navDirty(); } }
    stepChunks(dt);
    lateJoin();
  }

  window.SFWWorld = {
    init: (api) => { A = api; }, newMap, reset, tick,
    parent, uncarve, hit, blastBegin, blastEnd, bullet, net, burst, collapse, boom,
    slide, apart, hull, raise, corpse,
    debug: { carve, stuck, carved: () => carved, chunks: () => ch, carvable },
  };
})();
