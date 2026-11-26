import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { TopologyStats } from '../types/protomesh.ts';

export interface ThreeViewportHandle {
  captureSnapshotDataUrl: () => string | null;
  resetCamera: () => void;
  setCameraPreset: (preset: 'iso' | 'front' | 'top' | 'right') => void;
}

interface ThreeViewportProps {
  phase: 'empty' | 'generating' | 'ready';
  pointCloudData: {
    geometry: THREE.BufferGeometry;
    targetPositions: Float32Array;
    scatterPositions: Float32Array;
  } | null;
  generationProgress: number;
  generationStageText: string;
  meshGroup: THREE.Group | null;
  topologyStats: TopologyStats | null;
  shadingMode: 'clay' | 'textured' | 'normal';
  materialPreset: 'original' | 'silver' | 'copper' | 'anodized' | 'mint';
  roughness: number;
  metalness: number;
  wireframeOverlay: boolean;
  printBedVisible: boolean;
  studioLightIntensity: number;
  explodeFactor: number;
  hiddenPartNames: string[];
  onSnapCameraReady?: () => void;
}

// Reusable math helpers outside render loop
const _vec3A = new THREE.Vector3();
const _vec3B = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();

export const ThreeViewport = forwardRef<ThreeViewportHandle, ThreeViewportProps>(
  function ThreeViewport(
    {
      phase,
      pointCloudData,
      generationProgress,
      generationStageText,
      meshGroup,
      topologyStats,
      shadingMode,
      materialPreset,
      roughness,
      metalness,
      wireframeOverlay,
      printBedVisible,
      studioLightIntensity,
      explodeFactor,
      hiddenPartNames,
    },
    ref,
  ) {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const [contextLost, setContextLost] = useState(false);
    const [gizmoAxes, setGizmoAxes] = useState({
      x: { x: 18, y: 8, z: 0 },
      y: { x: 0, y: -22, z: 0 },
      z: { x: -18, y: 8, z: 1 },
    });

    const engineRef = useRef<{
      scene: THREE.Scene;
      camera: THREE.PerspectiveCamera;
      renderer: THREE.WebGLRenderer;
      controls: OrbitControls;
      isSoftwareGl: boolean;
      keyLight: THREE.DirectionalLight;
      fillLight: THREE.DirectionalLight;
      hemiLight: THREE.HemisphereLight;
      rimLight: THREE.DirectionalLight;
      meshAnchor: THREE.Group;
      wireAnchor: THREE.Group;
      pointAnchor: THREE.Group;
      printGrid: THREE.GridHelper;
      contactShadow: THREE.Mesh;
      cameraTargetPos: THREE.Vector3 | null;
      requestRender: () => void;
    } | null>(null);

    const pointAnimRef = useRef<{
      points: THREE.Points | null;
      target: Float32Array | null;
      scatter: Float32Array | null;
      progress: number;
    }>({ points: null, target: null, scatter: null, progress: 0 });

    pointAnimRef.current.progress = generationProgress;

    useImperativeHandle(ref, () => ({
      captureSnapshotDataUrl: () => {
        const eng = engineRef.current;
        if (!eng) return null;
        eng.renderer.render(eng.scene, eng.camera);
        try {
          return eng.renderer.domElement.toDataURL('image/png');
        } catch {
          return null;
        }
      },
      resetCamera: () => {
        const eng = engineRef.current;
        if (!eng) return;
        eng.cameraTargetPos = new THREE.Vector3(1.85, 1.35, 2.55);
        eng.controls.target.set(0, 0, 0);
        eng.requestRender();
      },
      setCameraPreset: (preset) => {
        const eng = engineRef.current;
        if (!eng) return;
        const dist = 3.1;
        if (preset === 'front') eng.cameraTargetPos = new THREE.Vector3(0, 0.1, dist);
        else if (preset === 'top') eng.cameraTargetPos = new THREE.Vector3(0, dist, 0.05);
        else if (preset === 'right') eng.cameraTargetPos = new THREE.Vector3(dist, 0.1, 0);
        else eng.cameraTargetPos = new THREE.Vector3(1.85, 1.35, 2.55);
        eng.controls.target.set(0, 0, 0);
        eng.requestRender();
      },
    }));

    // Initialize Three.js WebGL context once
    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      const isSoftwareGl = (() => {
        const probe = document.createElement('canvas').getContext('webgl2');
        if (!probe) return true;
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
        const gpu = String(probe.getParameter(param));
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      })();

      const width = Math.max(container.clientWidth, 320);
      const height = Math.max(container.clientHeight, 320);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(42, width / height, 0.05, 100);
      camera.position.set(1.85, 1.35, 2.55);

      const renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: false,
      });
      renderer.setSize(width, height);
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      renderer.shadowMap.enabled = !isSoftwareGl;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';

      container.innerHTML = '';
      container.appendChild(renderer.domElement);

      // Studio environment reflections
      const pmremGenerator = new THREE.PMREMGenerator(renderer);
      const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTex;
      pmremGenerator.dispose();

      // 3-Point studio lighting rig
      const hemiLight = new THREE.HemisphereLight(0xdce6f5, 0x262421, 0.72);
      scene.add(hemiLight);

      const keyLight = new THREE.DirectionalLight(0xfff7ea, 1.85);
      keyLight.position.set(3.2, 4.8, 3.6);
      keyLight.castShadow = !isSoftwareGl;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 0.5;
      keyLight.shadow.camera.far = 16;
      keyLight.shadow.camera.left = -2.5;
      keyLight.shadow.camera.right = 2.5;
      keyLight.shadow.camera.top = 2.5;
      keyLight.shadow.camera.bottom = -2.5;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
      scene.add(keyLight);

      const fillLight = new THREE.DirectionalLight(0xc8d9f0, 0.75);
      fillLight.position.set(-3.5, 2.0, 2.2);
      scene.add(fillLight);

      const rimLight = new THREE.DirectionalLight(0xffffff, 0.85);
      rimLight.position.set(0.5, 3.2, -4.0);
      scene.add(rimLight);

      // Soft radial contact shadow plane
      const shadowCanvas = document.createElement('canvas');
      shadowCanvas.width = 256;
      shadowCanvas.height = 256;
      const sCtx = shadowCanvas.getContext('2d')!;
      const grad = sCtx.createRadialGradient(128, 128, 10, 128, 128, 124);
      grad.addColorStop(0, 'rgba(0, 0, 0, 0.55)');
      grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.18)');
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      sCtx.fillStyle = grad;
      sCtx.fillRect(0, 0, 256, 256);
      const shadowTex = new THREE.CanvasTexture(shadowCanvas);
      const contactShadow = new THREE.Mesh(
        new THREE.PlaneGeometry(3.8, 3.8),
        new THREE.MeshBasicMaterial({
          map: shadowTex,
          transparent: true,
          depthWrite: false,
          opacity: 0.7,
        }),
      );
      contactShadow.rotation.x = -Math.PI / 2;
      contactShadow.position.y = -0.95;
      contactShadow.visible = false;
      scene.add(contactShadow);

      // 220x220mm 3D Print bed grid
      const printGrid = new THREE.GridHelper(3.2, 22, 0x5c5ce6, 0x343642);
      printGrid.position.y = -0.93;
      printGrid.visible = false;
      scene.add(printGrid);

      const meshAnchor = new THREE.Group();
      const wireAnchor = new THREE.Group();
      const pointAnchor = new THREE.Group();
      scene.add(meshAnchor);
      scene.add(wireAnchor);
      scene.add(pointAnchor);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = !isSoftwareGl;
      controls.dampingFactor = 0.06;
      controls.minDistance = 1.0;
      controls.maxDistance = 8.0;

      if (!isSoftwareGl) {
        renderer.compile(scene, camera);
      }

      let frameId = 0;
      let renderBusy = false;
      let renderDirty = false;
      let disposed = false;

      const updateGizmoFromCamera = () => {
        _mat4.extractRotation(camera.matrixWorldInverse);
        _vec3A.set(1, 0, 0).applyMatrix4(_mat4);
        const ax = { x: _vec3A.x * 20, y: -_vec3A.y * 20, z: _vec3A.z };
        _vec3A.set(0, 1, 0).applyMatrix4(_mat4);
        const ay = { x: _vec3A.x * 20, y: -_vec3A.y * 20, z: _vec3A.z };
        _vec3A.set(0, 0, 1).applyMatrix4(_mat4);
        const az = { x: _vec3A.x * 20, y: -_vec3A.y * 20, z: _vec3A.z };
        setGizmoAxes({ x: ax, y: ay, z: az });
      };

      const afterDraw = (cb: () => void) => {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        if (!gl.fenceSync) {
          frameId = window.setTimeout(cb, 80);
          return;
        }
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) return;
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      };

      let lastTime = performance.now();

      const requestRender = () => {
        if (disposed) return;
        if (renderBusy) {
          renderDirty = true;
          return;
        }
        renderBusy = true;
        frameId = requestAnimationFrame(() => {
          if (disposed) return;
          renderDirty = false;
          const now = performance.now();
          const delta = Math.min(0.1, (now - lastTime) / 1000);
          lastTime = now;

          const eng = engineRef.current;
          let needsFollowup = false;

          // Smooth camera preset damping
          if (eng && eng.cameraTargetPos) {
            camera.position.x = THREE.MathUtils.damp(
              camera.position.x,
              eng.cameraTargetPos.x,
              7,
              delta,
            );
            camera.position.y = THREE.MathUtils.damp(
              camera.position.y,
              eng.cameraTargetPos.y,
              7,
              delta,
            );
            camera.position.z = THREE.MathUtils.damp(
              camera.position.z,
              eng.cameraTargetPos.z,
              7,
              delta,
            );
            if (camera.position.distanceTo(eng.cameraTargetPos) < 0.02) {
              camera.position.copy(eng.cameraTargetPos);
              eng.cameraTargetPos = null;
            } else {
              needsFollowup = true;
            }
          }

          // Animate generating point cloud convergence
          const pAnim = pointAnimRef.current;
          if (pAnim.points && pAnim.target && pAnim.scatter) {
            const posAttr = pAnim.points.geometry.getAttribute('position') as THREE.BufferAttribute;
            const arr = posAttr.array as Float32Array;
            const prog = Math.min(1, Math.max(0, pAnim.progress / 100));
            const ease = 1 - Math.pow(1 - prog, 2.2);
            const swirlPhase = now * 0.0012;
            for (let i = 0; i < arr.length; i += 3) {
              const sx = pAnim.scatter[i];
              const sy = pAnim.scatter[i + 1];
              const sz = pAnim.scatter[i + 2];
              const tx = pAnim.target[i];
              const ty = pAnim.target[i + 1];
              const tz = pAnim.target[i + 2];
              const jitter = (1 - ease) * 0.04 * Math.sin(swirlPhase + i * 0.01);
              arr[i] = sx + (tx - sx) * ease + jitter;
              arr[i + 1] = sy + (ty - sy) * ease;
              arr[i + 2] = sz + (tz - sz) * ease + jitter;
            }
            posAttr.needsUpdate = true;
            pAnim.points.rotation.y = Math.sin(now * 0.0007) * 0.25;
            needsFollowup = true;
          }

          const didDamp = controls.update();
          if (didDamp && controls.enableDamping) {
            needsFollowup = true;
          }

          renderer.render(scene, camera);
          updateGizmoFromCamera();

          const done = () => {
            renderBusy = false;
            if (renderDirty || needsFollowup) {
              requestRender();
            }
          };
          if (isSoftwareGl) afterDraw(done);
          else done();
        });
      };

      const onControlStart = () => {
        if (engineRef.current) engineRef.current.cameraTargetPos = null;
      };
      const onControlChange = () => {
        requestRender();
      };
      controls.addEventListener('start', onControlStart);
      controls.addEventListener('change', onControlChange);

      const handleContextLost = (e: Event) => {
        e.preventDefault();
        setContextLost(true);
      };
      const handleContextRestored = () => {
        setContextLost(false);
        requestRender();
      };
      renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

      const resizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const w = Math.max(entry.contentRect.width, 200);
          const h = Math.max(entry.contentRect.height, 200);
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h);
          requestRender();
        }
      });
      resizeObserver.observe(container);

      engineRef.current = {
        scene,
        camera,
        renderer,
        controls,
        isSoftwareGl,
        keyLight,
        fillLight,
        hemiLight,
        rimLight,
        meshAnchor,
        wireAnchor,
        pointAnchor,
        printGrid,
        contactShadow,
        cameraTargetPos: null,
        requestRender,
      };

      requestRender();

      return () => {
        disposed = true;
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        resizeObserver.disconnect();
        controls.removeEventListener('start', onControlStart);
        controls.removeEventListener('change', onControlChange);
        controls.dispose();
        renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
        renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
        envTex.dispose();
        shadowTex.dispose();
        renderer.dispose();
        engineRef.current = null;
      };
    }, []);

    // Update Point Cloud during generation phase
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;

      while (eng.pointAnchor.children.length > 0) {
        const old = eng.pointAnchor.children[0];
        eng.pointAnchor.remove(old);
        if (old instanceof THREE.Points) {
          old.geometry.dispose();
          if (Array.isArray(old.material)) old.material.forEach((m) => m.dispose());
          else old.material.dispose();
        }
      }
      pointAnimRef.current.points = null;

      if (phase === 'generating' && pointCloudData) {
        const mat = new THREE.PointsMaterial({
          size: 0.022,
          sizeAttenuation: true,
          vertexColors: true,
          transparent: true,
          opacity: 0.92,
        });
        const points = new THREE.Points(pointCloudData.geometry, mat);
        eng.pointAnchor.add(points);
        pointAnimRef.current = {
          points,
          target: pointCloudData.targetPositions,
          scatter: pointCloudData.scatterPositions,
          progress: generationProgress,
        };
        eng.meshAnchor.visible = false;
        eng.wireAnchor.visible = false;
        eng.contactShadow.visible = false;
        eng.requestRender();
      }
    }, [phase, pointCloudData]);

    // Trigger render when generation progress updates
    useEffect(() => {
      if (phase === 'generating' && engineRef.current) {
        engineRef.current.requestRender();
      }
    }, [phase, generationProgress]);

    // Update active 3D Mesh Group & Wireframe Overlay
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;

      eng.meshAnchor.clear();
      eng.wireAnchor.clear();

      if (phase === 'ready' && meshGroup) {
        eng.meshAnchor.visible = true;
        eng.meshAnchor.add(meshGroup);
        eng.contactShadow.visible = true;

        // Build wireframe topology overlay
        meshGroup.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            const wireGeo = new THREE.WireframeGeometry(child.geometry);
            const wireLine = new THREE.LineSegments(
              wireGeo,
              new THREE.LineBasicMaterial({
                color: 0x7a7cff,
                transparent: true,
                opacity: 0.36,
              }),
            );
            wireLine.name = child.name;
            eng.wireAnchor.add(wireLine);
          }
        });
        eng.wireAnchor.visible = wireframeOverlay;

        // Fit camera nicely to object bounding sphere
        const box = new THREE.Box3().setFromObject(meshGroup);
        const size = _vec3A;
        box.getSize(size);
        const maxDim = Math.max(size.x, size.y, size.z, 1);
        eng.contactShadow.position.y = box.min.y - 0.06;
        eng.printGrid.position.y = box.min.y - 0.05;
        eng.controls.target.set(0, 0, 0);
        eng.camera.position.set(maxDim * 0.92, maxDim * 0.65, maxDim * 1.24);
        eng.cameraTargetPos = null;
        eng.requestRender();
      } else if (phase === 'empty') {
        eng.meshAnchor.visible = false;
        eng.wireAnchor.visible = false;
        eng.contactShadow.visible = false;
        eng.requestRender();
      }
    }, [phase, meshGroup]);

    // Apply Shading Modes, Material Finishes, Roughness/Metalness, Explode, Print Bed, Lighting
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;

      eng.wireAnchor.visible = phase === 'ready' && wireframeOverlay;
      eng.printGrid.visible = phase === 'ready' && printBedVisible;
      eng.keyLight.intensity = 1.85 * studioLightIntensity;
      eng.fillLight.intensity = 0.75 * studioLightIntensity;
      eng.hemiLight.intensity = 0.72 * studioLightIntensity;
      eng.rimLight.intensity = 0.85 * studioLightIntensity;

      if (meshGroup) {
        const totalParts = meshGroup.children.length;
        meshGroup.children.forEach((child, idx) => {
          if (!(child instanceof THREE.Mesh)) return;
          child.visible = !hiddenPartNames.includes(child.name);

          // Exploded offset outward from model center (assembly-aware vertical split for Top Cover / Bottom Base)
          if (totalParts > 1 && explodeFactor > 0.001) {
            const role = child.userData.partRole as string | undefined;
            if (role === 'top_cover') {
              _vec3B.set(0, explodeFactor * 0.42, 0);
            } else if (role === 'bottom_base') {
              _vec3B.set(0, -explodeFactor * 0.28, 0);
            } else {
              if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
              child.geometry.boundingBox!.getCenter(_vec3B);
              const len = _vec3B.length();
              if (len > 0.02) {
                _vec3B.normalize().multiplyScalar(explodeFactor * 0.55);
              } else {
                _vec3B.set(0, (idx - (totalParts - 1) / 2) * explodeFactor * 0.25, 0);
              }
            }
            child.position.copy(_vec3B);
            if (eng.wireAnchor.children[idx]) {
              eng.wireAnchor.children[idx].position.copy(_vec3B);
              eng.wireAnchor.children[idx].visible = child.visible;
            }
          } else {
            child.position.set(0, 0, 0);
            if (eng.wireAnchor.children[idx]) {
              eng.wireAnchor.children[idx].position.set(0, 0, 0);
              eng.wireAnchor.children[idx].visible = child.visible;
            }
          }

          if (!child.userData.originalMaterial) {
            child.userData.originalMaterial = child.material;
          }
          const origMat = child.userData.originalMaterial as THREE.MeshStandardMaterial;

          if (shadingMode === 'normal') {
            child.material = new THREE.MeshNormalMaterial({ flatShading: false });
          } else {
            const mat = origMat.clone();
            const isAccent = Boolean(child.userData.preserveAccentColor);
            if (shadingMode === 'clay') {
              mat.map = null;
              mat.color.setHex(0xe2e0da);
              mat.roughness = 0.72;
              mat.metalness = 0.04;
            } else if (!isAccent) {
              // Apply material finish preset to primary casing shell
              if (materialPreset === 'silver') {
                mat.map = null;
                mat.color.setHex(0xd4d9e2);
                mat.metalness = Math.max(metalness, 0.82);
                mat.roughness = Math.min(roughness, 0.24);
              } else if (materialPreset === 'copper') {
                mat.map = null;
                mat.color.setHex(0xd08351);
                mat.metalness = Math.max(metalness, 0.85);
                mat.roughness = Math.min(roughness, 0.28);
              } else if (materialPreset === 'anodized') {
                mat.map = null;
                mat.color.setHex(0x3a3e48);
                mat.metalness = Math.max(metalness, 0.72);
                mat.roughness = Math.max(roughness, 0.34);
              } else if (materialPreset === 'mint') {
                mat.map = null;
                mat.color.setHex(0x6fd8c6);
                mat.metalness = 0.06;
                mat.roughness = roughness;
              } else {
                // Original textured or sampled casing color
                mat.roughness = roughness;
                mat.metalness = metalness;
              }
            }
            mat.needsUpdate = true;
            child.material = mat;
          }
        });
      }
      eng.requestRender();
    }, [
      phase,
      meshGroup,
      shadingMode,
      materialPreset,
      roughness,
      metalness,
      wireframeOverlay,
      printBedVisible,
      studioLightIntensity,
      explodeFactor,
      hiddenPartNames,
    ]);

    return (
      <div className="relative w-full h-full overflow-hidden rounded-2xl bg-viewport-studio">
        {/* Isolated Three.js Canvas Mount */}
        <div
          ref={mountRef}
          className="absolute inset-0 w-full h-full cursor-grab active:cursor-grabbing"
          aria-label="ProtoMesh 3D Viewport"
        />

        {/* WebGL Context Lost Fallback */}
        {contextLost && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#14151a]/95 text-center p-6">
            <p className="text-sm font-medium text-zinc-200">
              WebGL rendering context interrupted. Restoring viewport...
            </p>
          </div>
        )}

        {/* Empty State Hero (Screenshot 1 & 3) */}
        {phase === 'empty' && (
          <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center px-6 text-center select-none">
            <div className="mb-4 flex items-center justify-center">
              <svg width="42" height="38" viewBox="0 0 42 38" fill="none" aria-hidden="true">
                <path
                  d="M6 7L21 33L36 7H27.5L21 18.8L14.5 7H6Z"
                  fill="#F5C518"
                />
                <path
                  d="M15.5 7L21 16.5L26.5 7H15.5Z"
                  fill="#FFF2B2"
                />
              </svg>
            </div>
            <h2 className="text-2xl sm:text-[28px] font-bold tracking-tight text-zinc-400">
              Ready For A New 3D Model?
            </h2>
            <p className="mt-1.5 text-sm text-zinc-500">
              Upload a 2D engineering technical drawing of an electronic casing
            </p>
          </div>
        )}

        {/* Generating Point Cloud Overlay (Screenshot 2) */}
        {phase === 'generating' && (
          <div className="pointer-events-none absolute inset-x-0 bottom-16 z-20 flex flex-col items-center px-6 text-center select-none">
            <p className="text-lg font-semibold text-white tracking-tight">Generating...</p>
            <div className="mt-2.5 h-1.5 w-64 overflow-hidden rounded-full bg-white/15">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#5c5ce6] via-[#9b8cff] to-white transition-[width] duration-200"
                style={{ width: `${Math.max(8, Math.min(100, generationProgress))}%` }}
              />
            </div>
            <p className="mt-2 text-xs text-zinc-400">{generationStageText}</p>
          </div>
        )}

        {/* Top-Right Topology Telemetry Readout (Screenshot 4) */}
        {phase === 'ready' && topologyStats && (
          <div className="pointer-events-none absolute top-4 right-20 z-20 hidden sm:grid grid-cols-[auto_auto] gap-x-4 gap-y-1 text-right text-xs select-none">
            <span className="text-zinc-500">Topology</span>
            <span className="font-medium text-zinc-100">{topologyStats.topologyType}</span>
            <span className="text-zinc-500">Faces</span>
            <span className="font-mono-tabular text-zinc-100">
              {topologyStats.faces.toLocaleString()} / {topologyStats.faces.toLocaleString()}
            </span>
            <span className="text-zinc-500">Vertices</span>
            <span className="font-mono-tabular text-zinc-100">
              {topologyStats.vertices.toLocaleString()} / {topologyStats.vertices.toLocaleString()}
            </span>
          </div>
        )}

        {/* Top-Right Interactive 3D XYZ Axes Gizmo (All Screenshots) */}
        <div
          className="absolute top-3 right-3 z-20 h-14 w-14 select-none"
          title="Click X / Y / Z to snap camera"
        >
          <svg viewBox="-28 -28 56 56" className="h-full w-full overflow-visible">
            {/* Lines */}
            <line
              x1="0"
              y1="0"
              x2={gizmoAxes.x.x}
              y2={gizmoAxes.x.y}
              stroke="#ef4444"
              strokeWidth="2"
            />
            <line
              x1="0"
              y1="0"
              x2={gizmoAxes.y.x}
              y2={gizmoAxes.y.y}
              stroke="#84cc16"
              strokeWidth="2"
            />
            <line
              x1="0"
              y1="0"
              x2={gizmoAxes.z.x}
              y2={gizmoAxes.z.y}
              stroke="#3b82f6"
              strokeWidth="2"
            />
            {/* Interactive Axis Nodes */}
            <g
              className="cursor-pointer"
              onClick={() => engineRef.current && (engineRef.current.cameraTargetPos = new THREE.Vector3(3.1, 0.1, 0))}
            >
              <circle cx={gizmoAxes.x.x} cy={gizmoAxes.x.y} r="6.5" fill="#ef4444" />
              <text
                x={gizmoAxes.x.x}
                y={gizmoAxes.x.y + 3}
                textAnchor="middle"
                fontSize="8"
                fontWeight="700"
                fill="#ffffff"
              >
                X
              </text>
            </g>
            <g
              className="cursor-pointer"
              onClick={() => engineRef.current && (engineRef.current.cameraTargetPos = new THREE.Vector3(0, 3.1, 0.05))}
            >
              <circle cx={gizmoAxes.y.x} cy={gizmoAxes.y.y} r="6.5" fill="#84cc16" />
              <text
                x={gizmoAxes.y.x}
                y={gizmoAxes.y.y + 3}
                textAnchor="middle"
                fontSize="8"
                fontWeight="700"
                fill="#111216"
              >
                Y
              </text>
            </g>
            <g
              className="cursor-pointer"
              onClick={() => engineRef.current && (engineRef.current.cameraTargetPos = new THREE.Vector3(0, 0.1, 3.1))}
            >
              <circle cx={gizmoAxes.z.x} cy={gizmoAxes.z.y} r="6.5" fill="#3b82f6" />
              <text
                x={gizmoAxes.z.x}
                y={gizmoAxes.z.y + 3}
                textAnchor="middle"
                fontSize="8"
                fontWeight="700"
                fill="#ffffff"
              >
                Z
              </text>
            </g>
            <circle cx="0" cy="0" r="2.5" fill="#d4d4d8" />
          </svg>
        </div>
      </div>
    );
  },
);
