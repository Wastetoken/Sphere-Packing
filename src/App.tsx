import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

interface SpherePackingHeroProps {
  className?: string;
}

export function SpherePackingHero({ className = "" }: SpherePackingHeroProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const workerRef = useRef<Worker | null>(null);
  const animationRef = useRef<number>(0);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const spheresRef = useRef<{num: number;mesh: THREE.InstancedMesh;}[]>([]);
  const objRef = useRef<THREE.Object3D | null>(null);
  const [stats, setStats] = useState({ spheres: 0, tests: 0 });

  useEffect(() => {
    let mounted = true;

    const initThreeJS = async () => {
      if (!canvasRef.current || !mounted) return;

      try {
        const N = 6000;
        const MIN_R = 0.005;
        const MAX_R = 0.5;

        // Setup scene
        const scene = new THREE.Scene();
        scene.background = new THREE.Color(0.01, 0.01, 0.01);
        sceneRef.current = scene;

        let asp = window.innerWidth / window.innerHeight;
        const camera = new THREE.OrthographicCamera(-asp, asp, 1, -1, -1, 1);

        const renderer = new THREE.WebGLRenderer({ canvas: canvasRef.current });
        renderer.setSize(window.innerWidth, window.innerHeight);
        renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        rendererRef.current = renderer;

        // Lighting
        const ambient = new THREE.HemisphereLight(
          new THREE.Color(1, 0.6, 0.2),
          new THREE.Color(0.2, 0.6, 1),
          2
        );
        scene.add(ambient);

        const light = new THREE.DirectionalLight(
          new THREE.Color(1, 0.9, 0.8),
          3
        );
        light.position.set(-1, 1, 1);
        scene.add(light);

        light.castShadow = true;
        light.shadow.mapSize.width = 1024;
        light.shadow.mapSize.height = 1024;
        light.shadow.camera.near = 0;
        light.shadow.camera.far = Math.sqrt(3) * 2;
        light.shadow.camera.left = -1;
        light.shadow.camera.right = 1;
        light.shadow.camera.top = -1;
        light.shadow.camera.bottom = 1;
        light.shadow.bias = -0.001;
        light.shadow.intensity = 0.62;

        // Instanced spheres
        const mat = new THREE.MeshLambertMaterial();

        const newSpheres = (ws: number, hs: number) => {
          const geom = new THREE.SphereGeometry(1, ws, hs);
          const spheres = new THREE.InstancedMesh(geom, mat, N);
          spheres.castShadow = true;
          spheres.receiveShadow = true;
          spheres.count = 0;
          return spheres;
        };

        const spheres = [
        { num: 0, mesh: newSpheres(9, 6) },
        { num: 0, mesh: newSpheres(21, 14) },
        { num: 0, mesh: newSpheres(72, 48) }];

        spheresRef.current = spheres;

        const obj = new THREE.Object3D();
        obj.scale.multiplyScalar(0.5);
        for (const i of spheres) obj.add(i.mesh);
        scene.add(obj);
        objRef.current = obj;

        const dummy = new THREE.Object3D();

        // Handle worker messages
        const setInstances = (e: MessageEvent) => {
          const { n, tests_n, data } = e.data;

          for (let i = 0; i < data.length; i += 4) {
            const x = data[i + 0];
            const y = data[i + 1];
            const z = data[i + 2];
            const r = data[i + 3];

            dummy.position.set(x, y, z);
            dummy.scale.setScalar(r);
            dummy.updateMatrix();

            const sizeId = r > 0.03 ? r > 0.1 ? 2 : 1 : 0;
            const inst = spheres[sizeId];
            const { mesh } = inst;

            mesh.setMatrixAt(inst.num, dummy.matrix);
            mesh.setColorAt(inst.num, new THREE.Color(
              0.2 + Math.random() * 0.8,
              0.2 + Math.random() * 0.7,
              0.2 + Math.random() * 0.6
            ));

            mesh.instanceMatrix.addUpdateRange(inst.num * 16, 16);
            mesh.instanceColor!.addUpdateRange(inst.num * 3, 3);
            mesh.instanceMatrix.needsUpdate = true;
            mesh.instanceColor!.needsUpdate = true;

            mesh.count = ++inst.num;
          }

          setStats({ spheres: n, tests: tests_n });
        };

        // Animation
        const HPI = Math.PI / 2;
        const DUR = 3000;
        const DELAY = 1000;

        const getNextQt = (() => {
          const newQt = (v: THREE.Vector3, a: number) =>
          new THREE.Quaternion().setFromAxisAngle(v, a);


          const vx = new THREE.Vector3(1, 0, 0);
          const qtxs = [
          newQt(vx, -HPI),
          newQt(vx, 0),
          newQt(vx, HPI)];


          const vy = new THREE.Vector3(0, 1, 0);
          const qtys = [
          newQt(vy, -HPI),
          newQt(vy, 0),
          newQt(vy, HPI)];


          let prevQtId = 5;

          const getRndQt = () => {
            const id = (Math.floor(Math.random() * 3) << 2) + (Math.floor(Math.random() * 3) & 3);
            if (id === prevQtId || id === 5) {
              return getRndQt();
            }
            prevQtId = id;
            return [qtxs[id >> 2], qtys[id & 3]];
          };

          return (prevQt: THREE.Quaternion) => {
            const [xqt, yqt] = getRndQt();
            return prevQt.clone().
            premultiply(xqt).
            premultiply(yqt);
          };
        })();

        const ease = (t: number) =>
        35 * t ** 4 -
        84 * t ** 5 +
        70 * t ** 6 -
        20 * t ** 7;


        const rndRot = () => {
          if (!mounted || !objRef.current) return;

          const prevQt = objRef.current.quaternion.clone();
          const nextQt = getNextQt(prevQt);

          const start = performance.now();

          const tick = () => {
            if (!mounted || !objRef.current) return;

            const now = performance.now();
            const t = ease(Math.min(1, (now - start) / DUR));
            objRef.current.quaternion.slerpQuaternions(prevQt, nextQt, t);
            if (t < 1) requestAnimationFrame(tick);else
            setTimeout(rndRot, DELAY);
          };

          requestAnimationFrame(tick);
        };

        setTimeout(rndRot, DELAY);

        // Render loop
        const render = () => {
          if (!mounted || !rendererRef.current || !sceneRef.current) return;
          rendererRef.current.render(sceneRef.current, camera);
          animationRef.current = requestAnimationFrame(render);
        };
        render();

        // Worker setup
        const workerSrc = `
          const N = ${N}
          const MIN_R = ${MIN_R}
          const MAX_R = ${MAX_R}
          
          let n = 0
          const packed = new Float32Array(N * 4)
          let chunkN = 0
          const N_PER_CHUNK = 20
          let testsN = 0
          const MAX_TESTS = N * 1e6

          onmessage = () => {
            while (n < N) {
              let x = 0, y = 0, z = 0, r = 0

              while (r === 0) {
                x = -1 + Math.random() * 2
                y = -1 + Math.random() * 2
                z = -1 + Math.random() * 2
                r = getRadius(x, y, z, n)

                if (r === -1) {
                  return sendData()
                }
              }

              const i = n++ * 4
              packed[i + 0] = x
              packed[i + 1] = y
              packed[i + 2] = z
              packed[i + 3] = r

              if (++chunkN === N_PER_CHUNK || n === N) {
                chunkN = 0
                sendData()
              }
            }
          }

          const sendData = () => {
            const transfer = {
              n: n,
              tests_n: testsN,
              data: packed.slice((n - N_PER_CHUNK) * 4, n * 4)
            }
            self.postMessage(transfer, [transfer.data.buffer])
          }

          function getRadius(x, y, z, n) {
            let r = Math.min(
              1 - Math.abs(x),
              1 - Math.abs(y),
              1 - Math.abs(z),
              ${MAX_R},
            )

            if (r < ${MIN_R}) {
              return 0
            }

            if (n === 0) {
              return r
            }

            for (let i = 0; i < n * 4; i += 4) {
              if (testsN === MAX_TESTS) {
                return -1
              }

              const xo = packed[i + 0]
              const yo = packed[i + 1]
              const zo = packed[i + 2]
              const ro = packed[i + 3]

              const ryz = Math.hypot(y - yo, z - zo) - ro
              const rxz = Math.hypot(x - xo, z - zo) - ro
              const rxy = Math.hypot(x - xo, y - yo) - ro

              if (ryz < ${MIN_R} || rxz < ${MIN_R} || rxy < ${MIN_R}) {
                r = 0
                break
              }

              r = Math.min(ryz, rxz, rxy, r)
              testsN++
            }

            return r
          }
        `;

        const worker = new Worker(URL.createObjectURL(new Blob(
          [workerSrc],
          { type: "text/javascript" }
        )));

        worker.onmessage = setInstances;
        worker.postMessage(1);
        workerRef.current = worker;

        // Resize handler
        const handleResize = () => {
          if (!mounted || !rendererRef.current) return;

          asp = window.innerWidth / window.innerHeight;
          camera.left = -asp;
          camera.right = asp;
          camera.updateProjectionMatrix();
          rendererRef.current.setSize(window.innerWidth, window.innerHeight);
        };

        window.addEventListener('resize', handleResize);

        return () => {
          window.removeEventListener('resize', handleResize);
        };

      } catch (error) {
        console.error('Failed to initialize Three.js:', error);
      }
    };

    initThreeJS();

    return () => {
      mounted = false;
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current);
      }
      if (workerRef.current) {
        workerRef.current.terminate();
      }
      if (rendererRef.current) {
        rendererRef.current.dispose();
      }
    };
  }, []);

  return (
    <div className={`relative w-full h-screen bg-black overflow-hidden ${className}`} data-oid="6-v.oag">
      <canvas
        ref={canvasRef}
        className="absolute inset-0 w-full h-full" data-oid="myuo0g-" />

      <div
        ref={logRef}
        className="absolute bottom-0 right-0 p-3 text-xs font-mono text-gray-400 text-right whitespace-pre-line z-10" data-oid="bns:h5f">

        {stats.spheres.toLocaleString()} spheres{'\n'}{stats.tests.toLocaleString()} tests
      </div>
      
      {/* Hero content overlay */}
      <div className="absolute inset-0 flex items-center justify-center z-20 pointer-events-none" data-oid="gepmwsl">
        <div className="text-center text-white" data-oid="j0sf:w-">
          <h1 className="text-6xl md:text-8xl font-bold mb-6 bg-gradient-to-r from-purple-400 via-pink-500 to-red-500 bg-clip-text text-transparent" data-oid="a1ijnwx">
            Sphere Packing
          </h1>
          <p className="text-xl md:text-2xl text-gray-300 max-w-2xl mx-auto leading-relaxed" data-oid="49k6o_a">
            Watch thousands of spheres find their perfect place through intelligent algorithms
          </p>
        </div>
      </div>
    </div>);

}

export default function App() {
  return <SpherePackingHero data-oid="3-009x:" />;
}