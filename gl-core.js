/* GridLess shared engine: Three.js r128 + WebXR, tuned for Meta Quest browser. */
const GL = (() => {
  const T = THREE;
  const mat = (color, o = {}) => new T.MeshStandardMaterial(Object.assign({ color, flatShading: true, roughness: .55, metalness: .15 }, o));
  const glow = (color, o = {}) => new T.MeshBasicMaterial(Object.assign({ color }, o));

  const _ab = new T.Vector3(), _ap = new T.Vector3(), _c = new T.Vector3();
  function segDist(p, a, b) {
    _ab.subVectors(b, a); _ap.subVectors(p, a);
    const t = Math.max(0, Math.min(1, _ap.dot(_ab) / (_ab.lengthSq() || 1)));
    return _c.copy(a).addScaledVector(_ab, t).distanceTo(p);
  }

  const audio = {
    ctx: null, out: null, nbuf: null,
    unlock() {
      if (this.ctx) { this.ctx.resume(); return; }
      const c = this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      const comp = c.createDynamicsCompressor(), g = c.createGain();
      g.gain.value = .8; g.connect(comp); comp.connect(c.destination); this.out = g;
      this.nbuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
      const d = this.nbuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    },
    tone(type, f, t, d, v = .2, o = {}) {
      const c = this.ctx, osc = c.createOscillator(), g = c.createGain();
      osc.type = type; osc.frequency.setValueAtTime(f, t);
      if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + d);
      let n = osc;
      if (o.lp) { const fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = o.lp; osc.connect(fl); n = fl; }
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + .005);
      g.gain.exponentialRampToValueAtTime(.0001, t + d);
      n.connect(g); g.connect(this.out); osc.start(t); osc.stop(t + d + .02);
    },
    noise(t, d, v, hp) {
      const c = this.ctx, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
      s.buffer = this.nbuf; f.type = 'highpass'; f.frequency.value = hp;
      g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.0001, t + d);
      s.connect(f); f.connect(g); g.connect(this.out); s.start(t, Math.random() * .5); s.stop(t + d + .02);
    },
    kick(t) { this.tone('sine', 150, t, .2, .9, { to: 40 }); },
    hat(t) { this.noise(t, .04, .1, 7000); },
    clap(t) { this.noise(t, .14, .3, 1800); },
  };

  function panel(w, h, px = 256) {
    const c = document.createElement('canvas'); c.width = w * px; c.height = h * px;
    const g = c.getContext('2d'), tex = new T.CanvasTexture(c);
    const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map: tex, transparent: true, fog: false, depthWrite: false }));
    return { g, c, tex, m };
  }

  function init(o = {}) {
    const bg = o.bg === undefined ? 0x05060f : o.bg;
    const renderer = new T.WebGLRenderer({ antialias: true, alpha: o.alpha !== false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(innerWidth, innerHeight);
    renderer.xr.enabled = true;
    renderer.xr.setReferenceSpaceType('local-floor');
    if (renderer.xr.setFoveation) renderer.xr.setFoveation(1);
    document.body.appendChild(renderer.domElement);

    const scene = new T.Scene();
    scene.background = new T.Color(bg);
    scene.fog = new T.Fog(bg, o.fogNear || 20, o.fogFar || 70);
    const camera = new T.PerspectiveCamera(70, innerWidth / innerHeight, .05, 300);
    camera.position.set(0, 1.6, 0);
    const rig = new T.Group(); rig.add(camera); scene.add(rig);
    scene.add(new T.HemisphereLight(0x9fbcff, 0x1a1030, .9));
    const sun = new T.DirectionalLight(0xffffff, .6); sun.position.set(2, 6, 3); scene.add(sun);

    const controllers = [0, 1].map(i => {
      const c = renderer.xr.getController(i);
      c.userData = {};
      c.addEventListener('connected', e => {
        Object.assign(c.userData, { src: e.data, hand: e.data.handedness === 'none' ? (i ? 'right' : 'left') : e.data.handedness, gp: e.data.gamepad, on: true });
        c.dispatchEvent({ type: 'ready' });
      });
      c.addEventListener('disconnected', () => { c.userData.on = false; c.dispatchEvent({ type: 'gone' }); });
      rig.add(c); return c;
    });

    function buzz(c, s = .6, ms = 40) {
      const g = c.userData.gp; if (!g) return;
      try {
        const a = g.hapticActuators && g.hapticActuators[0];
        if (a && a.pulse) a.pulse(s, ms);
        else if (g.vibrationActuator) g.vibrationActuator.playEffect('dual-rumble', { duration: ms, strongMagnitude: s, weakMagnitude: s });
      } catch (e) { }
    }

    let mr = false, saved = null;
    function setMR(on) {
      if (on === mr) return; mr = on;
      if (on) { saved = { bg: scene.background, fog: scene.fog }; scene.background = null; scene.fog = null; }
      else if (saved) { scene.background = saved.bg; scene.fog = saved.fog; }
    }
    function ui(title, sub, onEnter, onExit, opts = {}) {
      const d = document.createElement('div');
      d.style.cssText = 'position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:24px;box-sizing:border-box;font-family:system-ui,sans-serif;color:#eaf2ff;text-align:center;background:radial-gradient(circle at 50% 30%,#14204a,#05060f 70%)';
      const bs = 'font:600 20px system-ui;padding:16px 36px;border:0;border-radius:14px;color:#04101c;cursor:pointer;min-width:260px;';
      d.innerHTML = '<h1 style="margin:0;font-size:clamp(32px,7vw,64px);letter-spacing:-.02em"></h1><p style="margin:0;max-width:40ch;color:#9fb0d6;line-height:1.5"></p><button class="v" style="' + bs + 'background:#5ad1ff">Enter VR</button>' + (opts.mr ? '<button class="m" style="' + bs + 'background:#7affc9">Enter MR with passthrough</button>' : '') + '<small style="color:#7d8db3"></small>';
      const h = d.querySelector('h1'), p = d.querySelector('p'), bv = d.querySelector('.v'), bm = d.querySelector('.m'), m = d.querySelector('small');
      h.textContent = title; p.textContent = sub; document.body.appendChild(d);
      const off = (b, t) => { if (b) { b.disabled = true; b.style.opacity = .4; if (t) m.textContent = t; } };
      if (!navigator.xr) { off(bv, 'WebXR is not available here. Open this page in the Meta Quest Browser.'); off(bm); return; }
      navigator.xr.isSessionSupported('immersive-vr').then(ok => { if (!ok) off(bv, 'VR is not supported on this device or browser.'); });
      if (bm) navigator.xr.isSessionSupported('immersive-ar').then(ok => { if (!ok) { off(bm); bm.textContent = 'MR not supported on this device'; } });
      async function go(mode) {
        audio.unlock();
        try {
          setMR(mode === 'immersive-ar');
          const s = await navigator.xr.requestSession(mode, { optionalFeatures: ['local-floor', 'bounded-floor'] });
          await renderer.xr.setSession(s); d.style.display = 'none'; onEnter && onEnter(mr);
          s.addEventListener('end', () => { d.style.display = 'flex'; setMR(false); onExit && onExit(); });
        } catch (e) { setMR(false); m.textContent = 'Could not start: ' + e.message; }
      }
      bv.onclick = () => go('immersive-vr'); if (bm) bm.onclick = () => go('immersive-ar');
    }

    /* input polling: c.userData.in = {trig,grip,a,b,sx,sy, trigP,trigR,gripP,gripR,aP,bP}; c.userData.vel = hand velocity (m/s) */
    const _p = new T.Vector3(), _q = new T.Vector3(), _v = new T.Vector3(), _f = new T.Vector3(), _r = new T.Vector3(), _h = new T.Vector3();
    const grabbables = [];
    function grabbable(o, opts = {}) { Object.assign(o.userData, { r: .1, home: scene }, opts); grabbables.push(o); return o; }
    function poll(dt) {
      for (const c of controllers) {
        const u = c.userData; c.getWorldPosition(_p);
        if (!u.pos) { u.pos = _p.clone(); u.vel = new T.Vector3(); }
        _v.subVectors(_p, u.pos).divideScalar(dt || .016); u.vel.lerp(_v, .4); u.pos.copy(_p);
        const g = u.gp, i = u.in || (u.in = { trig: 0, grip: 0, a: false, b: false, sx: 0, sy: 0 });
        const pt = i.trig > .5, pg = i.grip > .5, pa = i.a, pb = i.b;
        if (g) { i.trig = g.buttons[0] ? g.buttons[0].value : 0; i.grip = g.buttons[1] ? g.buttons[1].value : 0; i.a = !!(g.buttons[4] && g.buttons[4].pressed); i.b = !!(g.buttons[5] && g.buttons[5].pressed); i.sx = g.axes[2] || 0; i.sy = g.axes[3] || 0; }
        i.trigP = i.trig > .5 && !pt; i.trigR = i.trig <= .5 && pt; i.gripP = i.grip > .5 && !pg; i.gripR = i.grip <= .5 && pg; i.aP = i.a && !pa; i.bP = i.b && !pb;
        if (i.gripP && !u.held) {
          let best = null, bd = .22;
          for (const o of grabbables) { if (o.userData.holder || o.userData.locked) continue; o.getWorldPosition(_q); const d = _q.distanceTo(_p) - (o.userData.r || 0); if (d < bd) { bd = d; best = o; } }
          if (best) { best.userData.holder = c; u.held = best; c.attach(best); if (best.userData.onGrab) best.userData.onGrab(best, c); buzz(c, .4, 30); }
        }
        if (i.gripR && u.held) { const o = u.held; u.held = null; o.userData.holder = null; (o.userData.home || scene).attach(o); if (o.userData.onRelease) o.userData.onRelease(o, u.vel.clone(), c); }
      }
    }
    /* locomotion: left stick moves, right stick snap-turns. Call move(dt) each frame if a game wants it. */
    let snapped = false;
    function move(dt, speed = 2.2, snap = Math.PI / 6) {
      const L = controllers.find(c => c.userData.hand === 'left' && c.userData.in), R = controllers.find(c => c.userData.hand === 'right' && c.userData.in);
      if (L && Math.hypot(L.userData.in.sx, L.userData.in.sy) > .15) {
        camera.getWorldDirection(_f); _f.y = 0; _f.normalize(); _r.set(-_f.z, 0, _f.x);
        rig.position.addScaledVector(_f, -L.userData.in.sy * speed * dt).addScaledVector(_r, L.userData.in.sx * speed * dt);
      }
      if (R) {
        const x = R.userData.in.sx;
        if (Math.abs(x) > .7 && !snapped) {
          snapped = true; camera.getWorldPosition(_h); rig.rotation.y -= Math.sign(x) * snap; rig.updateMatrixWorld(true);
          camera.getWorldPosition(_q); rig.position.add(_h.sub(_q));
        } else if (Math.abs(x) < .3) snapped = false;
      }
    }
    /* particles: burst(pos, hexColor, count, speed) */
    const parts = [], pg = new T.TetrahedronGeometry(.04); let pi = 0;
    for (let k = 0; k < 140; k++) { const m = new T.Mesh(pg, new T.MeshBasicMaterial({ color: 0xffffff })); m.visible = false; scene.add(m); parts.push({ m, v: new T.Vector3(), l: 0 }); }
    function burst(pos, color, n = 12, speed = 3) {
      for (let k = 0; k < n; k++) { const s = parts[pi = (pi + 1) % parts.length]; s.m.material.color.set(color); s.m.position.copy(pos); s.m.visible = true; s.l = .7; s.v.set((Math.random() - .5) * speed, Math.random() * speed * .8, (Math.random() - .5) * speed); }
    }
    function run(update) {
      let last = 0;
      renderer.setAnimationLoop(ms => {
        const dt = Math.min(.05, (ms - last) / 1000); last = ms;
        poll(dt);
        for (const s of parts) if (s.l > 0) { s.l -= dt; s.v.y -= 5 * dt; s.m.position.addScaledVector(s.v, dt); s.m.scale.setScalar(Math.max(.01, s.l / .7)); s.m.visible = s.l > 0; }
        update(dt, ms / 1000);
        renderer.render(scene, camera);
      });
    }
    addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });
    return { renderer, scene, camera, rig, controllers, buzz, ui, run, move, burst, grabbable, grabbables, isMR: () => mr };
  }

  /* Stylized outdoor world: gradient sky, rolling faceted hills, instanced trees (faceted canopy + smooth trunk). */
  function scenery(scene, o = {}) {
    const top = new T.Color(o.top || 0x3f8fe8), hor = new T.Color(o.hor || 0xcfe6ff);
    const sg = new T.SphereGeometry(220, 16, 10), cols = [], p = sg.attributes.position;
    for (let i = 0; i < p.count; i++) { const c = hor.clone().lerp(top, Math.max(0, Math.min(1, p.getY(i) / 150))); cols.push(c.r, c.g, c.b); }
    sg.setAttribute('color', new T.Float32BufferAttribute(cols, 3));
    scene.add(new T.Mesh(sg, new T.MeshBasicMaterial({ vertexColors: true, side: T.BackSide, fog: false })));
    scene.background = hor; scene.fog.color.copy(hor);
    const hgt = (x, z) => { const d = Math.hypot(x, z + 20); return d < 30 ? 0 : Math.min(9, (d - 30) * .13) * (Math.sin(x * .07) * Math.cos(z * .06) * .5 + .6); };
    const gg = new T.PlaneGeometry(320, 320, 52, 52).rotateX(-Math.PI / 2), q = gg.attributes.position;
    for (let i = 0; i < q.count; i++) q.setY(i, hgt(q.getX(i), q.getZ(i)));
    gg.computeVertexNormals(); scene.add(new T.Mesh(gg, mat(o.ground || 0x58a851)));
    const n = o.trees || 90, tr = new T.InstancedMesh(new T.CylinderGeometry(.14, .22, 1.8, 10).translate(0, .9, 0), mat(0x6b4a2f, { flatShading: false }), n);
    const fo = new T.InstancedMesh(new T.IcosahedronGeometry(1.25, 1).translate(0, 2.7, 0), mat(o.leaf || 0x3e9a4b), n), m = new T.Matrix4();
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, r = 36 + Math.random() * 90, x = Math.cos(a) * r, z = Math.sin(a) * r - 20, k = .8 + Math.random() * 1.3;
      m.compose(new T.Vector3(x, hgt(x, z) - .1, z), new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), Math.random() * 6), new T.Vector3(k, k, k));
      tr.setMatrixAt(i, m); fo.setMatrixAt(i, m);
    }
    scene.add(tr, fo);
  }

  function sky(scene, topHex, horHex) {
    const top = new T.Color(topHex), hor = new T.Color(horHex), sg = new T.SphereGeometry(220, 16, 10), cols = [], p = sg.attributes.position;
    for (let i = 0; i < p.count; i++) { const c = hor.clone().lerp(top, Math.max(0, Math.min(1, p.getY(i) / 150))); cols.push(c.r, c.g, c.b); }
    sg.setAttribute('color', new T.Float32BufferAttribute(cols, 3));
    scene.add(new T.Mesh(sg, new T.MeshBasicMaterial({ vertexColors: true, side: T.BackSide, fog: false })));
    scene.background = hor.clone(); if (scene.fog) scene.fog.color.copy(hor);
  }
  const _a = audio;
  audio.pluck = function (f, t, d = .6, v = .15) { this.tone('triangle', f, t, d, v, { lp: 3000 }); this.tone('sine', f * 2, t, d * .6, v * .4); };
  audio.thud = function (t, v = .5) { this.tone('sine', 120, t, .15, v, { to: 45 }); this.noise(t, .05, v * .3, 300); };
  audio.clack = function (t, v = .4) { this.tone('square', 900 + Math.random() * 300, t, .04, v * .3, { lp: 3500 }); this.noise(t, .05, v * .5, 1500); };
  return { init, mat, glow, audio, panel, segDist, scenery, sky };
})();
