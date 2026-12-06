// tiny-geom 1.2.0: a minimal scene-graph library (ES module).
export const VERSION = "1.2.0";

export class Vec3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  length() { return Math.hypot(this.x, this.y, this.z); }
  toArray() { return [this.x, this.y, this.z]; }
  clone() { return new Vec3(this.x, this.y, this.z); }
}

export class Material {
  constructor(params = {}) {
    this.color = typeof params.color === "number" ? params.color : 0xffffff;
    this.opacity = params.opacity ?? 1;
    this.wireframe = params.wireframe ?? false;
  }
}

export class Mesh {
  constructor(name, material) {
    this.name = name;
    this.material = material;
    this.position = new Vec3();
    this.children = [];
    this.visible = true;
  }
  add(...children) { for (const c of children) this.children.push(c); return this; }
  get childCount() { return this.children.length; }
  traverse(cb) { cb(this); for (const c of this.children) c.traverse(cb); }
}

export function describe(mesh) {
  const p = mesh.position;
  return `${mesh.name}@${p.x},${p.y},${p.z}`;
}

export function loadLabel(url, opts = {}) {
  const retries = opts.retries ?? 0;
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) { reject(new Error("aborted")); return; }
    setTimeout(() => resolve(`loaded:${url}:retries=${retries}`), 1);
  });
}
