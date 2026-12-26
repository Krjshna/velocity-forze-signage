/* ============================================================
   VELOCITY FORZE — hero 3D animation (Three.js r160+)
   Abstract "technology core": plexus network + orbit rings
   ============================================================ */

(function () {
  'use strict';

  const canvas = document.getElementById('hero-canvas');
  if (!canvas) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch (e) {
    return; // no WebGL — grid + gradients still carry the hero
  }

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x02050d, 0.016);

  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 400);
  camera.position.set(0, 2.5, 15);

  /* ---------- Plexus network ---------- */
  const NODES = 150;
  const LINK_DIST = 3.4;
  const nodes = [];
  for (let i = 0; i < NODES; i++) {
    nodes.push(
      new THREE.Vector3(
        (Math.random() - 0.5) * 34,
        (Math.random() - 0.5) * 20,
        (Math.random() - 0.5) * 26
      )
    );
  }

  const nodeGeo = new THREE.BufferGeometry().setFromPoints(nodes);
  const nodeMat = new THREE.PointsMaterial({
    color: 0x6fb1ff, size: 0.11, transparent: true, opacity: 0.75,
    sizeAttenuation: true, depthWrite: false, blending: THREE.AdditiveBlending
  });
  const points = new THREE.Points(nodeGeo, nodeMat);
  scene.add(points);

  // line segments between near nodes
  const linePos = [];
  for (let i = 0; i < NODES; i++) {
    for (let j = i + 1; j < NODES; j++) {
      if (nodes[i].distanceTo(nodes[j]) < LINK_DIST) {
        linePos.push(nodes[i].x, nodes[i].y, nodes[i].z, nodes[j].x, nodes[j].y, nodes[j].z);
      }
    }
  }
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePos, 3));
  const lineMat = new THREE.LineBasicMaterial({
    color: 0x3e7bff, transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending
  });
  const lines = new THREE.LineSegments(lineGeo, lineMat);
  scene.add(lines);

  /* ---------- Wireframe icosahedron core ---------- */
  const coreGroup = new THREE.Group();
  const coreMat = new THREE.MeshBasicMaterial({
    color: 0x2e5bff, wireframe: true, transparent: true, opacity: 0.3
  });
  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(3.4, 1), coreMat);
  coreGroup.add(core);

  const coreInner = new THREE.Mesh(
    new THREE.IcosahedronGeometry(2.1, 2),
    new THREE.MeshBasicMaterial({ color: 0x55d6ff, wireframe: true, transparent: true, opacity: 0.35 })
  );
  coreGroup.add(coreInner);

  const halo = new THREE.Mesh(
    new THREE.SphereGeometry(4.6, 48, 48),
    new THREE.MeshBasicMaterial({ color: 0x0a2a66, transparent: true, opacity: 0.1, side: THREE.BackSide })
  );
  coreGroup.add(halo);
  coreGroup.position.set(6.2, 0.4, -4);
  scene.add(coreGroup);

  /* ---------- Orbit rings ---------- */
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x55d6ff, transparent: true, opacity: 0.35, side: THREE.DoubleSide });
  const ring1 = new THREE.Mesh(new THREE.TorusGeometry(5.6, 0.015, 8, 140), ringMat);
  ring1.rotation.x = Math.PI / 2.4;
  ring1.rotation.y = 0.4;
  coreGroup.add(ring1);

  const ring2 = new THREE.Mesh(new THREE.TorusGeometry(7.2, 0.012, 8, 140), ringMat.clone());
  ring2.material.opacity = 0.2;
  ring2.rotation.x = Math.PI / 1.9;
  ring2.rotation.y = -0.5;
  coreGroup.add(ring2);

  /* ---------- Light streaks ---------- */
  function streak(color, speed, radius, z, opacity) {
    const g = new THREE.BoxGeometry(16, 0.05, 0.05);
    const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity });
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(0, 0, z);
    mesh.userData = { speed, radius, z, phase: Math.random() * Math.PI * 2 };
    scene.add(mesh);
    return mesh;
  }
  const streaks = [
    streak(0x3e7bff, 0.22, 8, 4, 0.5),
    streak(0x55d6ff, 0.3, 11, -3, 0.4),
    streak(0x2e5bff, 0.18, 6, 7, 0.3)
  ];

  /* ---------- Particles ---------- */
  const P_COUNT = 320;
  const pGeo = new THREE.BufferGeometry();
  const pArr = new Float32Array(P_COUNT * 3);
  for (let i = 0; i < P_COUNT; i++) {
    pArr[i * 3] = (Math.random() - 0.5) * 44;
    pArr[i * 3 + 1] = (Math.random() - 0.5) * 26;
    pArr[i * 3 + 2] = (Math.random() - 0.5) * 30;
  }
  pGeo.setAttribute('position', new THREE.BufferAttribute(pArr, 3));
  const pMat = new THREE.PointsMaterial({
    color: 0x9cc2ff, size: 0.05, transparent: true, opacity: 0.5,
    depthWrite: false, blending: THREE.AdditiveBlending
  });
  const particles = new THREE.Points(pGeo, pMat);
  scene.add(particles);

  /* ---------- Resize ---------- */
  function resize() {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  resize();

  /* ---------- Pointer parallax ---------- */
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  window.addEventListener('pointermove', (e) => {
    pointer.tx = (e.clientX / window.innerWidth - 0.5) * 2;
    pointer.ty = (e.clientY / window.innerHeight - 0.5) * 2;
  }, { passive: true });

  /* ---------- Animation loop ---------- */
  const clock = new THREE.Clock();
  let running = true;
  document.addEventListener('visibilitychange', () => {
    running = !document.hidden;
    if (running) clock.getDelta();
  });

  function animate() {
    if (!running) return;
    requestAnimationFrame(animate);
    const t = clock.getElapsedTime();

    // pointer easing
    pointer.x += (pointer.tx - pointer.x) * 0.04;
    pointer.y += (pointer.ty - pointer.y) * 0.04;

    // network drift
    const pos = nodeGeo.attributes.position.array;
    for (let i = 0; i < NODES; i++) {
      const n = nodes[i];
      pos[i * 3] = n.x + Math.sin(t * 0.35 + i * 1.7) * 0.5;
      pos[i * 3 + 1] = n.y + Math.cos(t * 0.28 + i * 0.9) * 0.4;
      pos[i * 3 + 2] = n.z + Math.sin(t * 0.22 + i * 2.3) * 0.5;
    }
    nodeGeo.attributes.position.needsUpdate = true;
    // rebuild links every frame is fine at this node count
    const lp = [];
    for (let i = 0; i < NODES; i++) {
      for (let j = i + 1; j < NODES; j++) {
        if (nodes[i].distanceTo(nodes[j]) < LINK_DIST) {
          // use current animated positions
          lp.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], pos[j * 3], pos[j * 3 + 1], pos[j * 3 + 2]);
        }
      }
    }
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));

    // core motion
    core.rotation.x = t * 0.12;
    core.rotation.y = t * 0.16;
    coreInner.rotation.x = -t * 0.2;
    coreInner.rotation.y = -t * 0.26;
    ring1.rotation.z = t * 0.4;
    ring2.rotation.z = -t * 0.25;
    coreGroup.position.y = 0.4 + Math.sin(t * 0.5) * 0.35;

    // streaks orbit
    streaks.forEach((s) => {
      const d = s.userData;
      const a = t * d.speed + d.phase;
      s.position.set(Math.cos(a) * d.radius, Math.sin(a * 0.7) * 1.2, d.z + Math.sin(a) * 2);
      s.rotation.z = -a;
    });

    // particle drift
    const pp = pGeo.attributes.position.array;
    for (let i = 0; i < P_COUNT; i++) {
      pp[i * 3 + 1] += 0.004;
      if (pp[i * 3 + 1] > 13) pp[i * 3 + 1] = -13;
    }
    pGeo.attributes.position.needsUpdate = true;

    // camera parallax
    camera.position.x = pointer.x * 1.4;
    camera.position.y = 2.5 - pointer.y * 0.8;
    camera.lookAt(0, 0.5, 0);

    renderer.render(scene, camera);
  }
  animate();
})();
