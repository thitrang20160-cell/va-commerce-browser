/* Offline STL viewer. Shared by the desktop, isolated PNG renderer and Node tests. */
(() => {
  const MAX_BYTES = 12 * 1024 * 1024, MAX_TRIANGLES = 100000;
  const projectionCache = new WeakMap();
  const views = { iso: { yaw: -0.65, pitch: 0.58 }, front: { yaw: 0, pitch: 0 }, top: { yaw: 0, pitch: Math.PI / 2 } };
  function parseStl(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (!bytes.length || bytes.length > MAX_BYTES) throw new Error('STL_SIZE_LIMIT');
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const n = bytes.length >= 84 ? dv.getUint32(80, true) : 0;
    let vertices;
    if (n > 0 && 84 + n * 50 === bytes.length) {
      if (n > MAX_TRIANGLES) throw new Error('STL_TRIANGLE_LIMIT');
      vertices = new Float32Array(n * 9);
      for (let t = 0; t < n; t++) for (let p = 0; p < 9; p++) vertices[t * 9 + p] = dv.getFloat32(84 + t * 50 + 12 + p * 4, true);
    } else {
      const text = new TextDecoder().decode(bytes);
      if (!/^\s*solid\b/.test(text) || !/endsolid\b/.test(text)) throw new Error('STL_INVALID_OR_TRUNCATED');
      const values = [];
      for (const m of text.matchAll(/\bvertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) {
        values.push(Number(m[1]), Number(m[2]), Number(m[3]));
        if (values.length > MAX_TRIANGLES * 9) throw new Error('STL_TRIANGLE_LIMIT');
      }
      if (!values.length || values.length % 9 || (text.match(/\bendfacet\b/g) || []).length !== values.length / 9) throw new Error('STL_INVALID_FACETS');
      vertices = new Float32Array(values);
    }
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < vertices.length; i++) {
      const v = vertices[i];
      if (!Number.isFinite(v) || Math.abs(v) > 1e7) throw new Error('STL_INVALID_COORDINATE');
      min[i % 3] = Math.min(min[i % 3], v); max[i % 3] = Math.max(max[i % 3], v);
    }
    const radius = Math.hypot(...max.map((v, i) => v - min[i])) / 2;
    if (radius < 1e-8) throw new Error('STL_EMPTY_GEOMETRY');
    return { vertices, count: vertices.length / 9, center: min.map((v, i) => (v + max[i]) / 2), radius, min, max };
  }
  function projectMesh(mesh, { width = 800, height = 600, yaw = views.iso.yaw, pitch = views.iso.pitch, zoom = 1 } = {}) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const scale = Math.min(width, height) * 0.39 * zoom;
    let triangles = projectionCache.get(mesh);
    if (!triangles) {
      triangles = Array.from({ length: mesh.count }, (_, index) => ({ index, points: [[0, 0], [0, 0], [0, 0]], depth: 0, light: 0 }));
      projectionCache.set(mesh, triangles);
    }
    // Reuse face/projected-point storage between drag frames instead of allocating
    // thousands of temporary vectors on every pointer event.
    const world = new Float64Array(9), v = mesh.vertices, c = mesh.center, inv = 1 / mesh.radius;
    for (const tri of triangles) {
      let depthSum = 0;
      for (let j = 0; j < 3; j++) {
        const i = tri.index * 9 + j * 3;
        const x = (v[i] - c[0]) * inv, y = (v[i + 1] - c[1]) * inv, z = (v[i + 2] - c[2]) * inv;
        const rx = x * cy - y * sy, ry = x * sy + y * cy;
        const rz = z * cp - ry * sp, depth = ry * cp + z * sp;
        const p = 4 / (4 - depth);
        tri.points[j][0] = width / 2 + rx * scale * p; tri.points[j][1] = height / 2 - rz * scale * p;
        world[j * 3] = rx; world[j * 3 + 1] = rz; world[j * 3 + 2] = depth; depthSum += depth;
      }
      const ax = world[3] - world[0], ay = world[4] - world[1], az = world[5] - world[2];
      const bx = world[6] - world[0], by = world[7] - world[1], bz = world[8] - world[2];
      const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      tri.light = 0.48 + 0.45 * Math.abs((nx * -0.3 + ny * 0.55 + nz * 0.78) / (Math.hypot(nx, ny, nz) || 1));
      tri.depth = depthSum / 3;
    }
    return triangles.sort((a, b) => a.depth - b.depth);
  }
  function drawMesh(canvas, mesh, camera = {}) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('CANVAS_UNAVAILABLE');
    const { width, height } = canvas;
    ctx.fillStyle = '#f4f5f7'; ctx.fillRect(0, 0, width, height);
    for (const t of projectMesh(mesh, { width, height, ...camera })) {
      const [a, b, c] = t.points;
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(c[0], c[1]); ctx.closePath();
      ctx.fillStyle = `rgb(${Math.round(125 * t.light)},${Math.round(155 * t.light)},${Math.round(182 * t.light)})`;
      ctx.fill();
      // Hairline in the same face color closes rasterization seams, not wireframe triangles.
      if (Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) > 4) {
        ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = 0.45; ctx.stroke();
      }
    }
  }
  const fromBase64 = base64 => Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  function renderToPng(base64) {
    const canvas = document.createElement('canvas'); canvas.width = 1024; canvas.height = 768;
    drawMesh(canvas, parseStl(fromBase64(base64)));
    return canvas.toDataURL('image/png');
  }
  class Viewer {
    constructor(canvas) {
      this.canvas = canvas; this.camera = { ...views.iso, zoom: 1 }; this.frame = 0;
      this.abort = new AbortController(); const opt = { signal: this.abort.signal };
      canvas.addEventListener('pointerdown', e => {
        if (e.button !== 0) return; this.drag = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId);
      }, opt);
      canvas.addEventListener('pointermove', e => {
        if (!this.drag) return;
        this.camera.yaw += (e.clientX - this.drag[0]) * 0.01;
        this.camera.pitch = Math.max(-1.55, Math.min(1.55, this.camera.pitch + (e.clientY - this.drag[1]) * 0.01));
        this.drag = [e.clientX, e.clientY]; this.schedule();
      }, opt);
      for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(event, () => { this.drag = null; }, opt);
      canvas.addEventListener('wheel', e => { e.preventDefault(); this.camera.zoom = Math.max(0.35, Math.min(3, this.camera.zoom * Math.exp(-e.deltaY * 0.001))); this.schedule(); }, { ...opt, passive: false });
      canvas.addEventListener('keydown', e => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '+', '-', '0'].includes(e.key)) return;
        e.preventDefault();
        if (e.key === '0') this.reset('iso');
        else if (e.key === '+' || e.key === '-') this.camera.zoom = Math.max(0.35, Math.min(3, this.camera.zoom * (e.key === '+' ? 1.1 : 0.9)));
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') this.camera.yaw += e.key === 'ArrowLeft' ? -0.15 : 0.15;
        else this.camera.pitch += e.key === 'ArrowUp' ? 0.15 : -0.15;
        this.schedule();
      }, opt);
      this.observer = new ResizeObserver(() => this.schedule()); this.observer.observe(canvas);
    }
    load(base64) { this.mesh = parseStl(fromBase64(base64)); this.reset('iso'); }
    reset(view) { this.camera = { ...(views[view] || views.iso), zoom: 1 }; this.schedule(); }
    schedule() {
      if (this.frame) return;
      this.frame = requestAnimationFrame(() => {
        this.frame = 0; if (!this.mesh || !this.canvas.clientWidth) return;
        const dpr = Math.min(devicePixelRatio || 1, 2);
        this.canvas.width = Math.round(this.canvas.clientWidth * dpr); this.canvas.height = Math.round(this.canvas.clientHeight * dpr);
        drawMesh(this.canvas, this.mesh, this.camera);
      });
    }
    destroy() { cancelAnimationFrame(this.frame); this.abort.abort(); this.observer.disconnect(); this.mesh = null; }
  }
  globalThis.VaStl = { parseStl, projectMesh, drawMesh, renderToPng, Viewer, views, MAX_BYTES };
})();
