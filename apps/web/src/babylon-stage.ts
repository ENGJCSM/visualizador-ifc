/**
 * Palco Babylon.js no estilo do Babylon.js Sandbox: câmera orbital com enquadramento,
 * materiais PBR, ambiente com reflexos (céu procedural capturado por sonda de reflexão,
 * sem depender de internet), sombras, SSAO2, pipeline padrão (FXAA, ACES, nitidez) e Inspector.
 */
import {
  ArcRotateCamera,
  Color3,
  Color4,
  DefaultRenderingPipeline,
  DirectionalLight,
  Engine,
  HemisphericLight,
  ImageProcessingConfiguration,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  PointerEventTypes,
  ReflectionProbe,
  RenderTargetTexture,
  SSAO2RenderingPipeline,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  Tools,
  Vector3,
  VertexData,
} from "@babylonjs/core";
import { ShadowOnlyMaterial, SkyMaterial } from "@babylonjs/materials";
import type { ExtractedMesh } from "@vifc/viewer-core";

interface Group {
  mesh: Mesh;
  /** Triângulo inicial de cada elemento dentro do buffer mesclado. */
  triStarts: Int32Array;
  ids: number[];
}

const REINF = /^IFC(REINFORCINGBAR|REINFORCINGMESH|TENDON|TENDONANCHOR)$/;

export class BabylonStage {
  readonly engine: Engine;
  readonly scene: Scene;
  readonly camera: ArcRotateCamera;
  private sun: DirectionalLight;
  private hemi: HemisphericLight;
  private shadowGen: ShadowGenerator;
  private pipeline: DefaultRenderingPipeline;
  private ssao: SSAO2RenderingPipeline | null = null;
  private sky: Mesh;
  private skyMat: SkyMaterial;
  private probe: ReflectionProbe;
  private ground: Mesh | null = null;
  private groups: Group[] = [];
  private byId = new Map<number, ExtractedMesh[]>();
  private overlay: Mesh | null = null;
  private size = 10;
  private center = Vector3.Zero();
  private ro: ResizeObserver;
  private inspector = false;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly onPick: (p: { name: string; cls: string } | null) => void) {
    this.engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true, antialias: true }, true);
    this.scene = new Scene(this.engine);
    this.scene.useRightHandedSystem = true; // o web-ifc entrega Y para cima, mão direita
    this.scene.clearColor = new Color4(0.2, 0.22, 0.25, 1);

    this.camera = new ArcRotateCamera("camera", -Math.PI / 3, Math.PI / 3, 30, Vector3.Zero(), this.scene);
    this.camera.attachControl(canvas, true);
    this.camera.wheelDeltaPercentage = 0.02;
    this.camera.pinchDeltaPercentage = 0.02;
    this.camera.useNaturalPinchZoom = true;
    this.camera.panningSensibility = 60;
    this.camera.minZ = 0.01;
    this.camera.useFramingBehavior = true;

    this.hemi = new HemisphericLight("hemi", new Vector3(0, 1, 0), this.scene);
    this.hemi.intensity = 0.7;
    this.hemi.groundColor = new Color3(0.35, 0.33, 0.3);
    this.sun = new DirectionalLight("sol", new Vector3(-0.5, -1, -0.35), this.scene);
    this.sun.intensity = 2.6;
    this.shadowGen = new ShadowGenerator(2048, this.sun);
    this.shadowGen.usePercentageCloserFiltering = true;
    this.shadowGen.filteringQuality = ShadowGenerator.QUALITY_HIGH;
    this.shadowGen.bias = 0.0008;
    this.shadowGen.normalBias = 0.01;
    // Cena estática: o mapa de sombras é desenhado uma vez (e refeito ao trocar o sol).
    this.shadowGen.getShadowMap()!.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;

    // Céu procedural + sonda de reflexão = iluminação de ambiente (IBL) offline.
    this.skyMat = new SkyMaterial("ceu", this.scene);
    this.skyMat.backFaceCulling = false;
    this.sky = MeshBuilder.CreateBox("skybox", { size: 10000 }, this.scene);
    this.sky.material = this.skyMat;
    this.sky.infiniteDistance = true;
    this.sky.isPickable = false;
    this.probe = new ReflectionProbe("ambiente", 256, this.scene);
    this.probe.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
    this.probe.renderList?.push(this.sky);
    this.scene.environmentTexture = this.probe.cubeTexture;
    this.scene.environmentIntensity = 1;

    this.pipeline = new DefaultRenderingPipeline("padrao", true, this.scene, [this.camera]);
    this.pipeline.samples = 4;
    this.pipeline.fxaaEnabled = true;
    this.pipeline.sharpenEnabled = true;
    this.pipeline.sharpen.edgeAmount = 0.25;
    this.pipeline.imageProcessingEnabled = true;
    this.pipeline.imageProcessing.toneMappingEnabled = true;
    this.pipeline.imageProcessing.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    this.pipeline.imageProcessing.exposure = 1.0;
    this.pipeline.imageProcessing.contrast = 1.15;
    this.pipeline.imageProcessing.vignetteEnabled = true;
    this.pipeline.imageProcessing.vignetteWeight = 0.6;

    this.setEnvironment("ceu");

    this.scene.onPointerObservable.add((info) => {
      if (info.type !== PointerEventTypes.POINTERTAP) return;
      const pick = info.pickInfo;
      if (!pick?.hit || !pick.pickedMesh) return this.clearPick(true);
      const g = this.groups.find((x) => x.mesh === pick.pickedMesh);
      if (!g) return this.clearPick(true);
      const tri = pick.faceId;
      let lo = 0;
      let hi = g.triStarts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (g.triStarts[mid]! <= tri) lo = mid;
        else hi = mid - 1;
      }
      const id = g.ids[lo];
      if (id === undefined) return;
      this.showOverlay(id);
      const m = this.byId.get(id)?.[0];
      this.onPick(m ? { name: m.name ?? `#${id}`, cls: m.ifcClass } : null);
    });

    this.engine.runRenderLoop(() => this.scene.render());
    this.ro = new ResizeObserver(() => this.engine.resize());
    this.ro.observe(canvas);
  }

  private running = true;

  /** Pausa o laço de desenho quando a aba não está visível. */
  setActive(on: boolean): void {
    if (on === this.running) return;
    this.running = on;
    if (on) {
      this.engine.resize();
      this.engine.runRenderLoop(() => this.scene.render());
    } else this.engine.stopRenderLoop();
  }

  get fps(): number {
    return Math.round(this.engine.getFps());
  }

  load(meshes: readonly ExtractedMesh[]): void {
    for (const g of this.groups) g.mesh.dispose(false, true);
    this.groups = [];
    this.byId.clear();
    this.clearPick(false);
    // Agrupa por cor (e aço à parte): poucas chamadas de desenho, mesmo em modelos grandes.
    const buckets = new Map<string, ExtractedMesh[]>();
    for (const m of meshes) {
      const list = this.byId.get(m.expressID) ?? [];
      list.push(m);
      this.byId.set(m.expressID, list);
      const steel = REINF.test(m.ifcClass);
      const key = steel ? "aco" : m.color.map((c) => Math.round(c * 50)).join(",");
      const b = buckets.get(key) ?? [];
      b.push(m);
      buckets.set(key, b);
    }
    const min = new Vector3(Infinity, Infinity, Infinity);
    const max = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const [key, list] of buckets) {
      list.sort((a, b) => a.expressID - b.expressID);
      let nv = 0;
      let ni = 0;
      for (const m of list) {
        nv += m.positions.length / 3;
        ni += m.indices.length;
      }
      const pos = new Float32Array(nv * 3);
      const nor = new Float32Array(nv * 3);
      const idx = new Uint32Array(ni);
      const starts: number[] = [];
      const ids: number[] = [];
      let vo = 0;
      let io = 0;
      let last = -1;
      for (const m of list) {
        if (m.expressID !== last) {
          starts.push(io / 3);
          ids.push(m.expressID);
          last = m.expressID;
        }
        pos.set(m.positions, vo * 3);
        nor.set(m.normals, vo * 3);
        for (let i = 0; i < m.indices.length; i++) idx[io + i] = m.indices[i]! + vo;
        vo += m.positions.length / 3;
        io += m.indices.length;
      }
      for (let i = 0; i < pos.length; i += 3) {
        min.minimizeInPlaceFromFloats(pos[i]!, pos[i + 1]!, pos[i + 2]!);
        max.maximizeInPlaceFromFloats(pos[i]!, pos[i + 1]!, pos[i + 2]!);
      }
      const mesh = new Mesh(`ifc-${key}`, this.scene);
      const vd = new VertexData();
      vd.positions = pos;
      vd.normals = nor;
      vd.indices = idx;
      vd.applyToMesh(mesh, false);
      const mat = new PBRMaterial(`mat-${key}`, this.scene);
      if (key === "aco") {
        mat.albedoColor = new Color3(0.62, 0.63, 0.65).toLinearSpace();
        mat.metallic = 0.92;
        mat.roughness = 0.3;
      } else {
        const c = list[0]!.color;
        mat.albedoColor = new Color3(c[0], c[1], c[2]).toLinearSpace();
        mat.metallic = 0;
        mat.roughness = 0.78;
        if (c[3] < 0.99) {
          mat.alpha = Math.max(0.15, c[3]);
          mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
        }
      }
      // Sem twoSidedLighting: com mão direita o Babylon inverte a orientação das faces e a
      // iluminação de dois lados escureceria as faces externas. As normais do web-ifc já bastam.
      mat.backFaceCulling = false;
      mesh.material = mat;
      mesh.receiveShadows = true;
      this.shadowGen.addShadowCaster(mesh);
      this.groups.push({ mesh, triStarts: Int32Array.from(starts), ids });
    }
    this.center = min.add(max).scale(0.5);
    this.size = Math.max(max.subtract(min).length(), 1);
    this.makeGround(min, max);
    this.setupSSAO();
    this.frame();
  }

  private makeGround(min: Vector3, max: Vector3): void {
    this.ground?.dispose();
    const g = MeshBuilder.CreateGround("chao", { width: this.size * 6, height: this.size * 6 }, this.scene);
    g.position = new Vector3(this.center.x, min.y - this.size * 0.002, this.center.z);
    const mat = new ShadowOnlyMaterial("sombra", this.scene);
    mat.activeLight = this.sun;
    mat.alpha = 0.45;
    g.material = mat;
    g.receiveShadows = true;
    g.isPickable = false;
    this.ground = g;
    this.sun.position = this.center.add(new Vector3(this.size, this.size * 2, this.size * 0.7));
    this.sun.direction = this.center.subtract(this.sun.position).normalize();
    this.sun.shadowMinZ = 0.1;
    this.sun.shadowMaxZ = this.size * 6;
    this.sun.autoUpdateExtends = true;
    this.shadowGen.getShadowMap()?.resetRefreshCounter();
    void max;
  }

  private setupSSAO(): void {
    this.ssao?.dispose();
    this.ssao = new SSAO2RenderingPipeline("ssao", this.scene, { ssaoRatio: 0.5, blurRatio: 1 }, [this.camera], false);
    this.ssao.radius = Math.max(0.3, this.size / 60);
    this.ssao.totalStrength = 1.1;
    this.ssao.samples = 12;
    this.ssao.maxZ = this.size * 4;
    this.ssao.expensiveBlur = false;
    this.ssaoOn = true;
  }

  private ssaoOn = false;

  setSSAO(on: boolean): void {
    if (!this.ssao || on === this.ssaoOn) return;
    this.ssaoOn = on;
    const mgr = this.scene.postProcessRenderPipelineManager;
    if (on) mgr.attachCamerasToRenderPipeline("ssao", this.camera);
    else mgr.detachCamerasFromRenderPipeline("ssao", this.camera);
  }

  setShadows(on: boolean): void {
    this.sun.shadowEnabled = on;
    this.shadowGen.getShadowMap()?.resetRefreshCounter();
    if (this.ground) this.ground.isVisible = on;
  }

  setWireframe(on: boolean): void {
    this.scene.forceWireframe = on;
  }

  setEnvironment(kind: "ceu" | "estudio" | "noite"): void {
    const s = this.skyMat;
    if (kind === "ceu") {
      s.inclination = 0.12;
      s.azimuth = 0.25;
      s.luminance = 1;
      s.turbidity = 6;
      s.rayleigh = 2;
      this.sky.isVisible = true;
      this.sun.intensity = 2.6;
      this.hemi.intensity = 0.7;
      this.pipeline.imageProcessing.exposure = 1;
    } else if (kind === "estudio") {
      s.inclination = 0.3;
      s.luminance = 0.6;
      s.turbidity = 20;
      s.rayleigh = 0.4;
      this.sky.isVisible = false;
      this.scene.clearColor = new Color4(0.86, 0.87, 0.89, 1);
      this.sun.intensity = 2.2;
      this.hemi.intensity = 0.6;
      this.pipeline.imageProcessing.exposure = 1.1;
    } else {
      s.inclination = -0.05;
      s.luminance = 0.2;
      s.turbidity = 2;
      s.rayleigh = 3;
      this.sky.isVisible = true;
      this.sun.intensity = 0.8;
      this.hemi.intensity = 0.15;
      this.pipeline.imageProcessing.exposure = 1.3;
    }
    if (kind !== "estudio") this.scene.clearColor = new Color4(0.2, 0.22, 0.25, 1);
    const sky = this.sky.isVisible;
    this.sky.isVisible = true;
    this.probe.cubeTexture.resetRefreshCounter();
    this.scene.onAfterRenderObservable.addOnce(() => (this.sky.isVisible = sky));
  }

  frame(): void {
    this.camera.setTarget(this.center.clone());
    this.camera.radius = this.size * 1.1;
    this.camera.alpha = -Math.PI / 3;
    this.camera.beta = Math.PI / 3;
    this.camera.lowerRadiusLimit = this.size / 500;
    this.camera.upperRadiusLimit = this.size * 10;
    this.camera.maxZ = this.size * 20;
    this.camera.minZ = this.size / 5000;
  }

  private showOverlay(id: number): void {
    this.overlay?.dispose();
    const parts = this.byId.get(id) ?? [];
    if (!parts.length) return;
    const meshes = parts.map((p, i) => {
      const m = new Mesh(`sel-${i}`, this.scene);
      const vd = new VertexData();
      vd.positions = p.positions;
      vd.normals = p.normals;
      vd.indices = p.indices;
      vd.applyToMesh(m);
      return m;
    });
    const merged = meshes.length > 1 ? Mesh.MergeMeshes(meshes, true, true) : meshes[0]!;
    if (!merged) return;
    const mat = new StandardMaterial("selecao", this.scene);
    mat.emissiveColor = new Color3(1, 0.45, 0);
    mat.diffuseColor = new Color3(1, 0.55, 0.1);
    mat.alpha = 0.85;
    mat.zOffset = -2;
    merged.material = mat;
    merged.isPickable = false;
    this.overlay = merged;
  }

  clearPick(notify = true): void {
    this.overlay?.dispose();
    this.overlay = null;
    if (notify) this.onPick(null);
  }

  screenshot(filename: string): void {
    Tools.CreateScreenshot(this.engine, this.camera, { precision: 1 }, (data) => {
      const a = Object.assign(document.createElement("a"), { href: data, download: filename });
      a.click();
    });
  }

  async exportGlb(name: string): Promise<void> {
    const { GLTF2Export } = await import("@babylonjs/serializers/glTF/2.0");
    const ours = new Set(this.groups.map((g) => g.mesh));
    const glb = await GLTF2Export.GLBAsync(this.scene, name, { shouldExportNode: (n) => ours.has(n as Mesh) });
    glb.downloadFiles();
  }

  async toggleInspector(): Promise<void> {
    const { Inspector } = await import("@babylonjs/inspector");
    if (this.inspector) Inspector.Hide();
    else Inspector.Show(this.scene, { embedMode: true, overlay: true });
    this.inspector = !this.inspector;
  }

  dispose(): void {
    this.ro.disconnect();
    this.engine.stopRenderLoop();
    this.scene.dispose();
    this.engine.dispose();
    void this.canvas;
  }
}
