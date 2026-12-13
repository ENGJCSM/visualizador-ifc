/**
 * Cena dedicada às armaduras (Three.js): barras com geometria de alta resolução lida do IFC,
 * material de aço físico (PBR) com iluminação de ambiente, oclusão de ambiente (GTAO),
 * sombras, elementos hospedeiros em "vidro" de concreto, corte por plano, seleção precisa
 * por triângulo e medição de distâncias.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { SMAAPass } from "three/examples/jsm/postprocessing/SMAAPass.js";
import type { ExtractedMesh } from "@vifc/viewer-core";

export interface BarItem {
  key: string; // guid (ou expressID)
  /** Faixa no índice do buffer mesclado (em índices, não triângulos). */
  start: number;
  count: number;
  vStart: number;
  vCount: number;
}

export type CutAxis = "none" | "x" | "y" | "z";

export class RebarScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  private composer: EffectComposer;
  private gtao: GTAOPass;
  private barMesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial> | null = null;
  private barIndexAll: Uint32Array | null = null;
  private hostMesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | null = null;
  private hostEdges: THREE.LineSegments | null = null;
  private hostItems: BarItem[] = [];
  private hostIndexAll: Uint32Array | null = null;
  private highlight: THREE.Mesh | null = null;
  private ground: THREE.Mesh | null = null;
  private sun: THREE.DirectionalLight;
  private readonly clip = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
  private readonly measureGroup = new THREE.Group();
  private raf = 0;
  private dirty = true;
  private ro: ResizeObserver;
  bars: BarItem[] = [];
  /** Triângulo inicial de cada barra (para achar a barra pelo triângulo do raio). */
  private triStarts: Int32Array = new Int32Array(0);
  box = new THREE.Box3();
  aoEnabled = true;

  constructor(private readonly host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap; // o three 0.187 removeu o PCFSoft
    this.renderer.localClippingEnabled = true;
    host.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color("#161a1f");
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(40, 1, 0.01, 5000);
    this.camera.position.set(10, 10, 10);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.addEventListener("change", () => (this.dirty = true));

    this.scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x2a2622, 0.35));
    this.sun = new THREE.DirectionalLight(0xffffff, 2.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0002;
    this.sun.shadow.normalBias = 0.01;
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(this.measureGroup);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.gtao = new GTAOPass(this.scene, this.camera, 1, 1);
    this.gtao.output = GTAOPass.OUTPUT.Default;
    this.composer.addPass(this.gtao);
    this.composer.addPass(new OutputPass());
    this.composer.addPass(new SMAAPass());

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      const moved = this.controls.update();
      if (moved || this.dirty) {
        this.dirty = false;
        this.render();
      }
    };
    loop();
  }

  render(): void {
    if (this.aoEnabled) this.composer.render();
    else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  invalidate(): void {
    this.dirty = true;
  }

  private resize(): void {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.composer.setSize(w, h);
    this.gtao.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  /** Mescla malhas num único buffer (uma chamada de desenho) e guarda a faixa de cada item. */
  private static merge(meshes: readonly ExtractedMesh[], keyOf: (m: ExtractedMesh) => string): { geom: THREE.BufferGeometry; items: BarItem[]; index: Uint32Array } {
    let nv = 0;
    let ni = 0;
    for (const m of meshes) {
      nv += m.positions.length / 3;
      ni += m.indices.length;
    }
    const pos = new Float32Array(nv * 3);
    const nor = new Float32Array(nv * 3);
    const col = new Float32Array(nv * 3);
    const idx = new Uint32Array(ni);
    const items = new Map<string, BarItem>();
    const ordered: BarItem[] = [];
    let vo = 0;
    let io = 0;
    // Agrupa as geometrias do mesmo item em faixas contíguas.
    const sorted = [...meshes].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
    for (const m of sorted) {
      const key = keyOf(m);
      let it = items.get(key);
      if (!it) {
        it = { key, start: io, count: 0, vStart: vo, vCount: 0 };
        items.set(key, it);
        ordered.push(it);
      }
      pos.set(m.positions, vo * 3);
      nor.set(m.normals, vo * 3);
      for (let i = 0; i < m.indices.length; i++) idx[io + i] = m.indices[i]! + vo;
      const n = m.positions.length / 3;
      vo += n;
      io += m.indices.length;
      it.count += m.indices.length;
      it.vCount += n;
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geom.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    geom.setAttribute("color", new THREE.BufferAttribute(col, 3));
    geom.setIndex(new THREE.BufferAttribute(idx.slice(), 1));
    geom.computeBoundingBox();
    geom.computeBoundingSphere();
    return { geom, items: ordered, index: idx };
  }

  setBars(meshes: readonly ExtractedMesh[]): void {
    if (this.barMesh) {
      this.scene.remove(this.barMesh);
      this.barMesh.geometry.dispose();
    }
    const { geom, items, index } = RebarScene.merge(meshes, (m) => m.guid ?? String(m.expressID));
    const mat = new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      metalness: 0.82,
      roughness: 0.34,
      clearcoat: 0.25,
      clearcoatRoughness: 0.4,
      envMapIntensity: 1.15,
      clippingPlanes: [],
      side: THREE.DoubleSide,
    });
    this.barMesh = new THREE.Mesh(geom, mat);
    this.barMesh.castShadow = true;
    this.barMesh.receiveShadow = true;
    this.bars = items;
    this.barIndexAll = index;
    this.triStarts = Int32Array.from(items.map((b) => b.start / 3));
    this.scene.add(this.barMesh);
    this.box = geom.boundingBox!.clone();
    this.placeGroundAndSun();
    this.dirty = true;
  }

  setHosts(meshes: readonly ExtractedMesh[]): void {
    if (this.hostMesh) {
      this.scene.remove(this.hostMesh);
      this.hostMesh.geometry.dispose();
    }
    if (this.hostEdges) {
      this.scene.remove(this.hostEdges);
      this.hostEdges.geometry.dispose();
    }
    if (!meshes.length) return;
    const { geom, items, index } = RebarScene.merge(meshes, (m) => m.guid ?? String(m.expressID));
    const c = geom.getAttribute("color") as THREE.BufferAttribute;
    for (let i = 0; i < c.count; i++) c.setXYZ(i, 0.74, 0.72, 0.68);
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.9,
      metalness: 0,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      side: THREE.DoubleSide,
      clippingPlanes: [],
    });
    this.hostMesh = new THREE.Mesh(geom, mat);
    this.hostMesh.renderOrder = 2;
    this.hostItems = items;
    this.hostIndexAll = index;
    this.scene.add(this.hostMesh);
    const edges = new THREE.EdgesGeometry(geom, 35);
    this.hostEdges = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0x8e99a6, transparent: true, opacity: 0.35, clippingPlanes: [] }));
    this.hostEdges.renderOrder = 3;
    this.scene.add(this.hostEdges);
    this.dirty = true;
  }

  private placeGroundAndSun(): void {
    const b = this.box;
    if (b.isEmpty()) return;
    const size = b.getSize(new THREE.Vector3());
    const c = b.getCenter(new THREE.Vector3());
    const r = Math.max(size.x, size.y, size.z);
    if (!this.ground) {
      this.ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.28 }));
      this.ground.rotation.x = -Math.PI / 2;
      this.ground.receiveShadow = true;
      this.scene.add(this.ground);
    }
    this.ground.scale.set(r * 4, r * 4, 1);
    this.ground.position.set(c.x, b.min.y - 0.002 * r, c.z);
    this.sun.position.set(c.x + r * 0.8, c.y + r * 1.6, c.z + r * 0.6);
    this.sun.target.position.copy(c);
    const sc = this.sun.shadow.camera as THREE.OrthographicCamera;
    sc.left = -r;
    sc.right = r;
    sc.top = r;
    sc.bottom = -r;
    sc.near = 0.01;
    sc.far = r * 5;
    sc.updateProjectionMatrix();
    this.camera.near = Math.max(0.001, r / 5000);
    this.camera.far = r * 50;
    this.camera.updateProjectionMatrix();
  }

  fit(box?: THREE.Box3): void {
    const b = box && !box.isEmpty() ? box : this.box;
    if (b.isEmpty()) return;
    const sphere = b.getBoundingSphere(new THREE.Sphere());
    const r = Math.max(sphere.radius, 0.05);
    const dist = r / Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2)) * 1.1;
    const dir = new THREE.Vector3(1, 0.8, 1.2).normalize();
    this.camera.position.copy(sphere.center).addScaledVector(dir, dist);
    this.controls.target.copy(sphere.center);
    this.controls.update();
    this.dirty = true;
  }

  /** Box de um conjunto de barras (pelos vértices). */
  boxOf(keys: ReadonlySet<string>): THREE.Box3 {
    const out = new THREE.Box3();
    if (!this.barMesh) return out;
    const pos = this.barMesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    const v = new THREE.Vector3();
    for (const b of this.bars) {
      if (!keys.has(b.key)) continue;
      for (let i = b.vStart; i < b.vStart + b.vCount; i++) out.expandByPoint(v.fromBufferAttribute(pos, i));
    }
    return out;
  }

  /** Pinta cada barra com a cor devolvida (RGB 0–1). */
  colorBars(colorOf: (key: string) => [number, number, number]): void {
    if (!this.barMesh) return;
    const c = this.barMesh.geometry.getAttribute("color") as THREE.BufferAttribute;
    for (const b of this.bars) {
      const [r, g, bl] = colorOf(b.key);
      for (let i = b.vStart; i < b.vStart + b.vCount; i++) c.setXYZ(i, r, g, bl);
    }
    c.needsUpdate = true;
    this.dirty = true;
  }

  /** Mostra só as barras aceitas pelo filtro (reconstrói o índice). */
  filterBars(visible: (key: string) => boolean): number {
    if (!this.barMesh || !this.barIndexAll) return 0;
    let total = 0;
    for (const b of this.bars) if (visible(b.key)) total += b.count;
    const out = new Uint32Array(total);
    let o = 0;
    const starts: number[] = [];
    const keep: BarItem[] = [];
    for (const b of this.bars) {
      if (!visible(b.key)) continue;
      out.set(this.barIndexAll.subarray(b.start, b.start + b.count), o);
      starts.push(o / 3);
      keep.push(b);
      o += b.count;
    }
    this.visibleBars = keep;
    this.triStarts = Int32Array.from(starts);
    this.barMesh.geometry.setIndex(new THREE.BufferAttribute(out, 1));
    this.dirty = true;
    return keep.length;
  }
  private visibleBars: BarItem[] | null = null;

  filterHosts(visible: (key: string) => boolean): void {
    if (!this.hostMesh || !this.hostIndexAll) return;
    const parts: Uint32Array[] = [];
    let total = 0;
    for (const h of this.hostItems) {
      if (!visible(h.key)) continue;
      const s = this.hostIndexAll.subarray(h.start, h.start + h.count);
      parts.push(s);
      total += s.length;
    }
    const out = new Uint32Array(total);
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    this.hostMesh.geometry.setIndex(new THREE.BufferAttribute(out, 1));
    if (this.hostEdges) this.hostEdges.visible = total === this.hostIndexAll.length;
    this.dirty = true;
  }

  setHostOpacity(op: number): void {
    if (!this.hostMesh) return;
    this.hostMesh.visible = op > 0.001;
    this.hostMesh.material.opacity = op;
    this.hostMesh.material.depthWrite = op > 0.9;
    this.hostMesh.material.transparent = op < 0.999;
    this.hostMesh.material.needsUpdate = true;
    if (this.hostEdges) (this.hostEdges.material as THREE.LineBasicMaterial).opacity = Math.min(0.6, 0.15 + op);
    this.dirty = true;
  }

  setHostEdges(on: boolean): void {
    if (this.hostEdges) this.hostEdges.visible = on;
    this.dirty = true;
  }

  setSteelLook(metalness: number, roughness: number): void {
    if (!this.barMesh) return;
    this.barMesh.material.metalness = metalness;
    this.barMesh.material.roughness = roughness;
    this.dirty = true;
  }

  /** Corte por plano: eixo, posição (0–1 da caixa) e sentido. */
  setCut(axis: CutAxis, t: number, flip: boolean): void {
    const planes = axis === "none" ? [] : [this.clip];
    if (axis !== "none") {
      const n = new THREE.Vector3(axis === "x" ? 1 : 0, axis === "y" ? 1 : 0, axis === "z" ? 1 : 0).multiplyScalar(flip ? 1 : -1);
      const b = this.box;
      const k = axis === "x" ? "x" : axis === "y" ? "y" : "z";
      const pos = b.min[k] + (b.max[k] - b.min[k]) * t;
      this.clip.normal.copy(n);
      this.clip.constant = flip ? -pos : pos;
    }
    for (const m of [this.barMesh?.material, this.hostMesh?.material, this.hostEdges?.material as THREE.Material | undefined]) {
      if (m) {
        m.clippingPlanes = planes;
        m.needsUpdate = true;
      }
    }
    this.dirty = true;
  }

  setAO(on: boolean): void {
    this.aoEnabled = on;
    this.dirty = true;
  }

  setBackground(color: string): void {
    this.scene.background = new THREE.Color(color);
    this.dirty = true;
  }

  /** Barra sob o cursor (chave) e o ponto exato atingido. */
  pick(clientX: number, clientY: number): { key: string | null; point: THREE.Vector3 | null; onHost: boolean } {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const targets = [this.barMesh, this.hostMesh?.visible ? this.hostMesh : null].filter((x): x is NonNullable<typeof x> => !!x);
    const hits = ray.intersectObjects(targets, false).filter((h) => !this.clipped(h.point));
    const h = hits[0];
    if (!h) return { key: null, point: null, onHost: false };
    if (h.object !== this.barMesh) return { key: null, point: h.point.clone(), onHost: true };
    const tri = h.faceIndex ?? 0;
    // busca binária do triângulo na lista de inícios
    let lo = 0;
    let hi = this.triStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.triStarts[mid]! <= tri) lo = mid;
      else hi = mid - 1;
    }
    const list = this.visibleBars ?? this.bars;
    return { key: list[lo]?.key ?? null, point: h.point.clone(), onHost: false };
  }

  private clipped(p: THREE.Vector3): boolean {
    const m = this.barMesh?.material;
    return !!m && m.clippingPlanes !== null && m.clippingPlanes.length > 0 && this.clip.distanceToPoint(p) < 0;
  }

  /** Destaca uma barra (contorno laranja por cima). */
  highlightBar(key: string | null): void {
    if (this.highlight) {
      this.scene.remove(this.highlight);
      this.highlight.geometry.dispose();
      this.highlight = null;
    }
    if (!key || !this.barMesh || !this.barIndexAll) {
      this.dirty = true;
      return;
    }
    const b = this.bars.find((x) => x.key === key);
    if (!b) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", this.barMesh.geometry.getAttribute("position"));
    g.setAttribute("normal", this.barMesh.geometry.getAttribute("normal"));
    g.setIndex(new THREE.BufferAttribute(this.barIndexAll.slice(b.start, b.start + b.count), 1));
    this.highlight = new THREE.Mesh(
      g,
      new THREE.MeshStandardMaterial({ color: 0xff8a00, emissive: 0xff6a00, emissiveIntensity: 0.6, metalness: 0.3, roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -2 }),
    );
    this.highlight.renderOrder = 5;
    this.scene.add(this.highlight);
    this.dirty = true;
  }

  /** Linha de medição entre dois pontos. */
  addMeasure(a: THREE.Vector3, b: THREE.Vector3): void {
    const geo = new THREE.BufferGeometry().setFromPoints([a, b]);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xffd166, depthTest: false }));
    line.renderOrder = 10;
    const dotGeo = new THREE.SphereGeometry(this.box.getSize(new THREE.Vector3()).length() / 600, 12, 12);
    const dotMat = new THREE.MeshBasicMaterial({ color: 0xffd166, depthTest: false });
    for (const p of [a, b]) {
      const d = new THREE.Mesh(dotGeo, dotMat);
      d.position.copy(p);
      d.renderOrder = 10;
      this.measureGroup.add(d);
    }
    this.measureGroup.add(line);
    this.dirty = true;
  }

  addMeasurePoint(p: THREE.Vector3): void {
    const d = new THREE.Mesh(new THREE.SphereGeometry(this.box.getSize(new THREE.Vector3()).length() / 600, 12, 12), new THREE.MeshBasicMaterial({ color: 0xffd166, depthTest: false }));
    d.position.copy(p);
    d.renderOrder = 10;
    this.measureGroup.add(d);
    this.dirty = true;
  }

  clearMeasures(): void {
    this.measureGroup.clear();
    this.dirty = true;
  }

  /** Projeção de um ponto 3D na tela (para rótulos). */
  toScreen(p: THREE.Vector3): { x: number; y: number } {
    const v = p.clone().project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: ((v.x + 1) / 2) * r.width, y: ((1 - v.y) / 2) * r.height };
  }

  screenshot(): string {
    this.render();
    return this.renderer.domElement.toDataURL("image/png");
  }

  get triangleCount(): number {
    return (this.barMesh?.geometry.index?.count ?? 0) / 3;
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.controls.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
    });
    this.composer.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
