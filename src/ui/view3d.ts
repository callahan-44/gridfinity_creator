import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { MeshData } from '../core/types';

/**
 * A three.js viewport that renders on demand. The whole app is Z-up in mm
 * (like the geometry module), so the camera's up vector is Z rather than
 * rotating meshes into three's default Y-up.
 */
export class View3D {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(40, 1, 1, 10000);
  readonly renderer: THREE.WebGLRenderer;
  readonly controls: OrbitControls;
  private raf = 0;
  private observer: ResizeObserver;
  private disposed = false;
  /** What the camera was last asked to frame, kept so a resize can frame it again. */
  private framed: { box: THREE.Box3; dir: THREE.Vector3 } | null = null;
  /** True once the user has orbited since the last frame() call; their view is then left alone. */
  private userMoved = false;

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.domElement.className = 'gl';
    host.append(this.renderer.domElement);

    this.camera.up.set(0, 0, 1);
    this.camera.position.set(200, -300, 250);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    // The controls report 'start' for every press, including a plain click
    // that selects or places a bin, so only a camera change between 'start'
    // and 'end' counts as the user taking over the view.
    let interacting = false;
    this.controls.addEventListener('start', () => { interacting = true; });
    this.controls.addEventListener('end', () => { interacting = false; });
    this.controls.addEventListener('change', () => {
      if (interacting) this.userMoved = true;
      this.requestRender();
    });

    this.scene.background = new THREE.Color(0xf3f5f7);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8890a0, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(-150, -250, 400);
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0xffffff, 0.8);
    fill.position.set(300, 200, 100);
    this.scene.add(fill);

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.resize();
  }

  resize(): void {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (w === 0 || h === 0) return; // hidden tab
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // The fit depends on the viewport's shape, so a view framed while hidden
    // or at another size is framed again, unless the user has taken over.
    if (this.framed && !this.userMoved) this.fit();
    this.requestRender();
  }

  requestRender(): void {
    if (this.raf || this.disposed) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      if (this.host.clientWidth === 0) return;
      this.renderer.render(this.scene, this.camera);
    });
  }

  /**
   * Points the camera at a box so it fills the viewport. `dir` is the
   * direction from the box toward the camera; the default looks from the
   * front-right and above.
   */
  frame(box: THREE.Box3, dir: THREE.Vector3 = DEFAULT_VIEW_DIR): void {
    this.framed = { box: box.clone(), dir: dir.clone().normalize() };
    this.userMoved = false;
    this.fit();
  }

  private fit(): void {
    if (!this.framed) return;
    const { box, dir } = this.framed;
    const center = box.getCenter(new THREE.Vector3());
    const right = new THREE.Vector3().crossVectors(this.camera.up, dir).normalize();
    const up = new THREE.Vector3().crossVectors(dir, right);
    const tanV = Math.tan((this.camera.fov * Math.PI) / 360);
    const tanH = tanV * this.camera.aspect;
    // Fit the box's corners rather than its bounding sphere: a drawer is long
    // and flat, and a sphere around it leaves most of the viewport empty.
    let dist = 0;
    for (let i = 0; i < 8; i++) {
      const p = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(center);
      const toward = p.dot(dir);
      dist = Math.max(dist, toward + Math.abs(p.dot(right)) / tanH, toward + Math.abs(p.dot(up)) / tanV);
    }
    dist *= 1.08;
    this.camera.position.copy(center).addScaledVector(dir, dist);
    this.camera.far = Math.max(10000, dist * 4);
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(center);
    this.controls.update();
    this.requestRender();
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.observer.disconnect();
    this.controls.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

const DEFAULT_VIEW_DIR = new THREE.Vector3(0.45, -1, 0.8).normalize();

/** Creates a view, or shows a message in the host when WebGL is unavailable. */
export function createView3D(host: HTMLElement): View3D | null {
  try {
    return new View3D(host);
  } catch (e) {
    console.error('Could not start the 3D view', e);
    host.textContent = `3D view unavailable: ${e instanceof Error ? e.message : String(e)}`;
    host.classList.add('gl-error');
    return null;
  }
}

export function toGeometry(m: MeshData): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
  g.setIndex(new THREE.BufferAttribute(m.indices, 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** Flat shading keeps chamfers and facets readable without needing normals from the mesh. */
export function binMaterial(color: string, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.6, metalness: 0, side: THREE.DoubleSide, ...extra });
}
