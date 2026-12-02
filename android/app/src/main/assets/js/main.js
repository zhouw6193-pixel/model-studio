/* 模型工坊 —— 3D (MMD/PMX) + Live2D 双引擎查看器
 * 依赖：three.js r130 + MMDLoader + pixi.js + pixi-live2d-display
 */
(function () {
  'use strict';

  // ═══════════════ 模型注册表 ═══════════════
  // 新增模型只要往这里加一条
  const MODELS = [
    {
      id: 'azusa',
      name: '白洲梓 · MMD (PMX)',
      type: '3d',
      url: 'models/azusa/Azusa.pmx',
    },
    {
      id: 'atri',
      name: 'Atri · Live2D',
      type: 'live2d',
      url: 'models/atri/atri_8.model3.json',
      // Atri 自带的表情/动作文件，用于动作面板
      motions: [],
    },
  ];

  // ═══════════════ 默认配置 ═══════════════
  const DEFAULTS = {
    modelId: 'azusa',
    light: {
      ambInt: 0.75,
      ambColor: '#ffffff',
      dirInt: 0.9,
      dirColor: '#ffffff',
      dirAz: 0,
      dirEl: 35,
      bgTop: '#2a3f5f',
      bgBot: '#0d1117',
    },
    camera: { dist: 1.55, height: 0.12, fov: 42 },
    motion: { speed: 1.0, autoRotate: false, procedural: true },
    background: { mode: 'gradient', blur: 0, dim: 0 },
    pose: {},          // { 骨骼名/参数名: {x,y,z} 或 数值 }
    presets: {},       // { 预设名: pose }
    timeline: { duration: 3.0, keys: [] },   // keys: [{ t, pose }]
  };

  const STORAGE_KEY = 'model-studio.config.v1';

  let state = JSON.parse(JSON.stringify(DEFAULTS));

  // ═══════════════ DOM ═══════════════
  const $ = (id) => document.getElementById(id);
  const glCanvas = $('gl');
  const l2dCanvas = $('l2d');
  const hint = $('hint');
  const modelSel = $('modelSel');
  const panel = $('panel');

  // ═══════════════ 3D 引擎 ═══════════════
  let renderer, scene, camera, mmdMesh = null, mmdHelper = null;
  let ambLight, dirLight, dirLight2;
  let autoRotateYaw = 0;
  let dragging = false, lastX = 0, yaw = 0;
  let animHandle = null;
  let mixer = null, mixerAction = null;
  let procTime = 0;

  function init3D() {
    renderer = new THREE.WebGLRenderer({
      canvas: glCanvas,
      antialias: true,
      alpha: true,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputEncoding = THREE.sRGBEncoding;

    scene = new THREE.Scene();

    camera = new THREE.PerspectiveCamera(state.camera.fov, 1, 1, 8000);

    ambLight = new THREE.AmbientLight(0xffffff, state.light.ambInt);
    scene.add(ambLight);

    dirLight = new THREE.DirectionalLight(0xffffff, state.light.dirInt);
    scene.add(dirLight);

    dirLight2 = new THREE.DirectionalLight(0xaaccff, 0.3);
    scene.add(dirLight2);

    resize3D();
    apply3DLight();
  }

  function resize3D() {
    if (!renderer) return;
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h, false);
    if (camera) {
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
  }

  /** 把面板上的光照参数应用到 three.js 灯光 */
  function apply3DLight() {
    const L = state.light;
    if (ambLight) {
      ambLight.intensity = L.ambInt;
      ambLight.color.set(L.ambColor);
    }
    if (dirLight) {
      dirLight.intensity = L.dirInt;
      dirLight.color.set(L.dirColor);
      // 方位角/仰角 → 方向
      const az = (L.dirAz * Math.PI) / 180;
      const el = (L.dirEl * Math.PI) / 180;
      const r = 20;
      dirLight.position.set(
        r * Math.cos(el) * Math.sin(az),
        r * Math.sin(el),
        r * Math.cos(el) * Math.cos(az)
      );
    }
    // 背景渐变（CSS）
    document.body.style.background =
      'radial-gradient(circle at 50% 35%, ' + L.bgTop + ', ' + L.bgBot + ' 78%)';
  }

  function applyCamera() {
    if (!camera || !mmdMesh) return;
    const box = new THREE.Box3().setFromObject(mmdMesh);
    const size = new THREE.Vector3(); box.getSize(size);
    const center = new THREE.Vector3(); box.getCenter(center);
    const h = size.y || 20;
    const d = h * state.camera.dist;
    camera.fov = state.camera.fov;
    camera.position.set(center.x, center.y + h * state.camera.height, d);
    camera.lookAt(center.x, center.y, center.z);
    camera.updateProjectionMatrix();
  }

  function load3D(model) {
    return new Promise((resolve, reject) => {
      let loader;
      if (model._manager) {
        loader = new THREE.MMDLoader(model._manager);
      } else {
        loader = new THREE.MMDLoader();
      }
      hint.textContent = '加载 PMX…';
      hint.style.opacity = 1;
      const onMesh = (mesh) => {
        if (mmdMesh) {
          scene.remove(mmdMesh);
          mmdMesh = null;
        }
        mmdMesh = mesh;
        scene.add(mmdMesh);
        applyCamera();
        hint.style.opacity = 0;
        glCanvas.classList.remove('hide');
        l2dCanvas.classList.add('hide');
        resolve(mesh);
      };

      if (model.imported) {
        // blob URL 没有扩展名，load() 的扩展名检查会拒绝，直接走 loadPMX
        loader.loadPMX(
          model.url,
          (data) => {
            try {
              onMesh(loader.meshBuilder.build(data, '', undefined, reject));
            } catch (e) { reject(e); }
          },
          undefined,
          (err) => { hint.textContent = '加载失败'; reject(err); }
        );
      } else {
        loader.load(model.url, onMesh, undefined, (err) => {
          hint.textContent = '加载失败';
          reject(err);
        });
      }
    });
  }

  function start3DLoop() {
    if (animHandle) cancelAnimationFrame(animHandle);
    const loop = () => {
      animHandle = requestAnimationFrame(loop);
      if (mmdMesh) {
        if (state.motion.autoRotate && !dragging) autoRotateYaw += 0.004;
        mmdMesh.rotation.y = yaw + autoRotateYaw;

        // VMD 动作
        if (mixer) mixer.update(0.016 * state.motion.speed);

        // 程序化摆动（没有 vmd 时也有点活气）
        if (state.motion.procedural && !mixer) {
          procTime += 0.016 * state.motion.speed;
          const bones = mmdMesh.skeleton && mmdMesh.skeleton.bones;
          if (bones) {
            for (const b of bones) {
              if (!b) continue;
              if (b.name === '頭' || b.name === 'head') {
                b.rotation.z = Math.sin(procTime * 0.9) * 0.04;
                b.rotation.x = Math.sin(procTime * 0.6) * 0.03;
              } else if (b.name === '上半身' || b.name === 'upper body') {
                b.rotation.z = Math.sin(procTime * 0.7) * 0.02;
              }
            }
          }
        }
      }
      if (renderer && scene && camera) renderer.render(scene, camera);
    };
    loop();
  }

  // ═══════════════ Live2D 引擎 ═══════════════
  let pixiApp = null, l2dModel = null;

  async function initL2D() {
    if (pixiApp) return;
    pixiApp = new PIXI.Application({
      view: l2dCanvas,
      width: window.innerWidth,
      height: window.innerHeight,
      backgroundAlpha: 0,
      antialias: true,
      resolution: Math.min(window.devicePixelRatio, 2),
      autoDensity: true,
    });
  }

  async function loadL2D(model) {
    await initL2D();
    hint.textContent = '加载 Live2D…';
    hint.style.opacity = 1;

    if (l2dModel) {
      pixiApp.stage.removeChild(l2dModel);
      l2dModel.destroy();
      l2dModel = null;
    }

    const src = model._settings || model.url;
    const m = await PIXI.live2d.Live2DModel.from(src);
    l2dModel = m;
    pixiApp.stage.addChild(m);

    // 按包围盒摆位
    const b = m.getLocalBounds();
    const w = pixiApp.screen.width, h = pixiApp.screen.height;
    const s = (h / b.height) * 0.92;
    m.scale.set(s);
    m.anchor.set(0.5, 0.5);
    m.x = w / 2;
    m.y = h * 0.52;

    // 眨眼 + 呼吸
    const tick = () => {
      if (!l2dModel) return;
      const t = Date.now() / 1000;
      try {
        const core = l2dModel.internalModel.coreModel;
        const blink = Math.sin(t * 1.6) > 0.95 ? 0 : 1;
        core.setParameterValueById('ParamEyeLOpen', blink);
        core.setParameterValueById('ParamEyeROpen', blink);
        core.setParameterValueById('ParamBreath', (Math.sin(t * 1.2) + 1) / 2);
      } catch (e) { /* 模型可能没这些参数 */ }
      requestAnimationFrame(tick);
    };
    tick();

    // 拖动转头
    l2dCanvas.onpointermove = (ev) => {
      if (!l2dModel) return;
      const dx = (ev.clientX / window.innerWidth - 0.5) * 2;
      const dy = (ev.clientY / window.innerHeight - 0.5) * 2;
      try {
        const core = l2dModel.internalModel.coreModel;
        core.setParameterValueById('ParamAngleX', dx * 30);
        core.setParameterValueById('ParamAngleY', -dy * 30);
        core.setParameterValueById('ParamBodyAngleX', dx * 10);
      } catch (e) {}
    };

    hint.style.opacity = 0;
    glCanvas.classList.add('hide');
    l2dCanvas.classList.remove('hide');
    return m;
  }

  function applyL2DLight() {
    // Live2D 没有真实光照，用 CSS filter 模拟
    if (!l2dCanvas) return;
    const L = state.light;
    const bright = 0.55 + L.ambInt * 0.5 + L.dirInt * 0.35;
    l2dCanvas.style.filter = `brightness(${bright.toFixed(2)}) contrast(1.02)`;
  }

  // ═══════════════ 模型切换 ═══════════════
  let currentType = null;

  async function selectModel(id, silent) {
    const model = MODELS.find((m) => m.id === id) || MODELS[0];
    state.modelId = model.id;
    modelSel.value = model.id;

    try {
      if (model.type === '3d') {
        currentType = '3d';
        if (!renderer) init3D();
        await load3D(model);
        start3DLoop();
      } else {
        currentType = 'live2d';
        if (!renderer) init3D();   // 保持 three 初始化，方便切回
        await loadL2D(model);
        applyL2DLight();
      }
      renderMotionList(model);
      buildEditTargets();
      applyPose();
      renderPresets();
      renderTimeline();
      updateStatus();
      if (model.type === 'live2d') {
        model.expressions = await fetchExpressions(model);
        renderExpressionList(model);
      } else {
        renderExpressionList({ expressions: [] });
      }
      if (!silent) hint.style.opacity = 0;
      updateDelButton();
    } catch (e) {
      hint.textContent = '加载失败：' + (e && e.message ? e.message : e);
      hint.style.opacity = 1;
      console.error(e);
    }
  }

  // ═══════════════ 导入 ═══════════════
  function addModelOption(id) {
    const m = MODELS.find((x) => x.id === id);
    if (!m) return;
    const o = document.createElement('option');
    o.value = m.id;
    o.textContent = m.name;
    modelSel.appendChild(o);
  }

  /** 递归释放 three 对象的 geometry / material / texture */
  function disposeObject(root) {
    root.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      const mats = Array.isArray(o.material) ? o.material
        : (o.material ? [o.material] : []);
      mats.forEach((mt) => {
        for (const k in mt) {
          const v = mt[k];
          if (v && v.isTexture) { try { v.dispose(); } catch (e) {} }
        }
        try { mt.dispose(); } catch (e) {}
      });
    });
  }

  /** 删除导入的模型；内置模型返回 false */
  function deleteModel(id) {
    const idx = MODELS.findIndex((m) => m.id === id);
    if (idx < 0) return false;
    const m = MODELS[idx];
    if (!m.imported) { flash('内置模型不能删除'); return false; }

    const wasCurrent = state.modelId === id;

    // 正在用这个模型 → 先把场景里的资源卸掉
    if (wasCurrent) {
      if (m.type === '3d' && mmdMesh) {
        scene.remove(mmdMesh);
        disposeObject(mmdMesh);
        mmdMesh = null;
      }
      if (m.type === 'live2d' && l2dModel && pixiApp) {
        pixiApp.stage.removeChild(l2dModel);
        try { l2dModel.destroy(); } catch (e) {}
        l2dModel = null;
      }
    }

    // 释放 blob URL（PMX 本体 + 所有贴图 / moc3 / json）
    (m._blobUrls || []).forEach((u) => { try { URL.revokeObjectURL(u); } catch (e) {} });

    MODELS.splice(idx, 1);

    const opt = [...modelSel.options].find((o) => o.value === id);
    if (opt) opt.remove();

    // 删的是当前模型 → 退到第一个
    if (wasCurrent) {
      const first = MODELS[0];
      if (first) {
        state.modelId = first.id;
        selectModel(first.id);
      } else {
        state.modelId = null;
        hint.textContent = '没有模型了，点 ＋ 导入';
        hint.style.opacity = 1;
        updateStatus();
      }
    }

    renderImportedList();
    updateDelButton();
    flash('已删除 ' + m.name);
    return true;
  }

  /** 顶栏删除按钮：只有当前是导入模型时才可用 */
  function updateDelButton() {
    const btn = $('btnDelModel');
    if (!btn) return;
    const m = MODELS.find((x) => x.id === state.modelId);
    btn.disabled = !(m && m.imported);
  }

  /** 渲染「已导入的模型」列表 */
  function renderImportedList() {
    const box = $('importedList');
    if (!box) return;
    const list = MODELS.filter((m) => m.imported);
    box.innerHTML = '';
    if (!list.length) {
      box.textContent = '还没有导入模型';
      box.classList.add('empty');
      return;
    }
    box.classList.remove('empty');
    list.forEach((m) => {
      const row = document.createElement('div');
      row.className = 'imp-row';

      const name = document.createElement('span');
      name.className = 'imp-name';
      name.textContent = m.name;
      name.title = m.name;

      const del = document.createElement('button');
      del.className = 'imp-del';
      del.textContent = '删除';
      del.onclick = () => deleteModel(m.id);

      row.appendChild(name);
      row.appendChild(del);
      box.appendChild(row);
    });
  }

  // ═══════════════ 文件夹导入 ═══════════════
  /** 递归收集目录下所有模型相关文件 */
  async function collectDir(handle, out, depth) {
    if (depth > 6) return out;              // 防止异常深的目录
    for await (const [name, h] of handle.entries()) {
      if (h.kind === 'file') {
        if (!KEEP_EXT.test(name)) continue; // 跳过 psd / txt 之类
        try {
          const f = await h.getFile();
          out.push(new File([f], name, { type: f.type }));
        } catch (e) { console.warn('读不了', name, e); }
      } else if (h.kind === 'directory') {
        await collectDir(h, out, depth + 1);
      }
    }
    return out;
  }

  /** 选整个文件夹导入 */
  async function pickFolder() {
    // App 内：走原生 SAF。
    // WebView 里的 showDirectoryPicker 是个摆设——调用后既不弹窗也不报错，直接挂住。
    if (window.AndroidHost && typeof window.AndroidHost.pickDirectory === 'function') {
      hint.textContent = '选择文件夹…';
      hint.style.opacity = 1;
      try {
        window.AndroidHost.pickDirectory();
      } catch (e) {
        hint.style.opacity = 0;
        flash('打不开文件夹：' + (e && e.message ? e.message : e));
      }
      return;
    }

    // 浏览器：用 File System Access API
    if (typeof window.showDirectoryPicker !== 'function') {
      flash('这个环境不支持选文件夹，请把文件夹压成 .zip 再导入');
      return;
    }
    let dir;
    try {
      dir = await window.showDirectoryPicker({ mode: 'read' });
    } catch (e) {
      if (e && e.name === 'AbortError') return;   // 用户取消，不算错
      console.error(e);
      flash('打不开文件夹：' + (e && e.message ? e.message : e));
      return;
    }

    hint.textContent = '读取文件夹：' + dir.name;
    hint.style.opacity = 1;
    try {
      const files = await collectDir(dir, [], 0);
      hint.style.opacity = 0;
      if (!files.length) { flash('文件夹里没有模型文件'); return; }
      await handleImport(files);
    } catch (e) {
      console.error(e);
      hint.style.opacity = 0;
      flash('读取失败：' + (e && e.message ? e.message : e));
    }
  }

  // ── App 原生目录导入的回调（由 MainActivity 调用） ──
  window.__onDirImported = async function (id, paths) {
    hint.textContent = `读取文件夹：${paths.length} 个文件`;
    hint.style.opacity = 1;
    try {
      const files = [];
      for (const p of paths) {
        const r = await fetch('/__imported__/' + id + '/' + encodeURI(p));
        if (!r.ok) { console.warn('取不到', p, r.status); continue; }
        const b = await r.blob();
        files.push(new File([b], p.split('/').pop()));
      }
      hint.style.opacity = 0;
      if (!files.length) { flash('文件夹里没有可用文件'); return; }
      await handleImport(files);
    } catch (e) {
      console.error(e);
      hint.style.opacity = 0;
      flash('读取失败：' + (e && e.message ? e.message : e));
    }
  };

  window.__onDirError = function (msg) {
    hint.style.opacity = 0;
    flash('导入失败：' + msg);
  };

  window.__onDirCancel = function () {
    hint.style.opacity = 0;
  };

  // ═══════════════ zip 解压 ═══════════════
  // 只留模型需要的，跳过 psd / txt / 预览图之类（有的皮肤包里带 100MB+ 的 psd）
  const KEEP_EXT = /\.(json|moc3|pmx|pmd|png|jpe?g|webp|bmp|tga|vmd)$/i;

  async function extractZip(file) {
    if (typeof JSZip === 'undefined') throw new Error('JSZip 未加载');
    hint.textContent = '解压中：' + file.name;
    hint.style.opacity = 1;

    const zip = await JSZip.loadAsync(file);
    const picked = [];
    zip.forEach((path, entry) => {
      if (entry.dir) return;
      if (KEEP_EXT.test(path)) picked.push(entry);
    });
    if (!picked.length) throw new Error('压缩包里没有模型文件');

    const out = [];
    for (let i = 0; i < picked.length; i++) {
      const e = picked[i];
      const base = e.name.split('/').pop();
      hint.textContent = `解压 ${i + 1}/${picked.length}：${base}`;
      const blob = await e.async('blob');
      out.push(new File([blob], base));
    }
    return out;
  }

  /** 从 File[] 判断类型并导入（支持直接选 zip） */
  async function handleImport(fileList) {
    let files = Array.from(fileList);
    if (!files.length) return;

    // 有 zip 先解压，再和其余散装文件合并
    const zips = files.filter((f) => /\.zip$/i.test(f.name));
    if (zips.length) {
      const plain = files.filter((f) => !/\.zip$/i.test(f.name));
      const got = [];
      for (const z of zips) {
        try {
          got.push(...(await extractZip(z)));
        } catch (e) {
          console.error(e);
          flash('解压失败：' + (e && e.message ? e.message : e));
        }
      }
      files = plain.concat(got);
      hint.style.opacity = 0;
      if (!files.length) return;
    }

    const names = files.map((f) => f.name);

    const hasPMX = names.some((n) => /\.(pmx|pmd)$/i.test(n));
    const hasL2D = names.some((n) => /\.model3\.json$/i.test(n));

    try {
      if (hasPMX) await importPMX(files);
      else if (hasL2D) await importLive2D(files);
      else flash('没找到 .pmx / .pmd / .model3.json');
    } catch (e) {
      console.error(e);
      flash('导入失败：' + (e && e.message ? e.message : e));
    }
  }

  /** 导入 MMD/PMX：用 LoadingManager 把贴图名映射到 blob URL */
  async function importPMX(files) {
    const pmxFile = files.find((f) => /\.(pmx|pmd)$/i.test(f.name));
    if (!pmxFile) throw new Error('没有 PMX 文件');

    hint.textContent = '导入中：' + pmxFile.name;
    hint.style.opacity = 1;

    // 其余文件（贴图等）→ blob URL
    const blobMap = {};
    const urls = [];
    for (const f of files) {
      if (f === pmxFile) continue;
      const u = URL.createObjectURL(f);
      blobMap[f.name] = u;
      urls.push(u);
    }

    // 拦截贴图请求
    const manager = new THREE.LoadingManager();
    manager.setURLModifier((url) => {
      let name;
      try { name = decodeURIComponent(url.split('/').pop()); }
      catch (e) { name = url.split('/').pop(); }
      return blobMap[name] || url;
    });

    // PMX 本体也走 blob
    const pmxUrl = URL.createObjectURL(new Blob([await pmxFile.arrayBuffer()]));
    urls.push(pmxUrl);

    const id = 'import_' + Date.now().toString(36);
    const model = {
      id,
      name: pmxFile.name.replace(/\.[^.]+$/, '') + ' · 导入',
      type: '3d',
      url: pmxUrl,
      _manager: manager,
      _blobUrls: urls,
      imported: true,
    };
    MODELS.push(model);
    addModelOption(id);
    renderImportedList();

    await selectModel(id);
    state.modelId = id;
    flash('已导入 ' + model.name);
  }

  /** 导入 Live2D：自己接管 resolveURL，避开 cubism 对 blob URL 的错误解析 */
  async function importLive2D(files) {
    const jsonFile = files.find((f) => /\.model3\.json$/i.test(f.name));
    if (!jsonFile) throw new Error('没有 model3.json');

    hint.textContent = '导入中：' + jsonFile.name;
    hint.style.opacity = 1;

    const blobMap = {};
    const urls = [];
    for (const f of files) {
      if (f === jsonFile) continue;
      const u = URL.createObjectURL(f);
      blobMap[f.name] = u;
      urls.push(u);
    }

    const json = JSON.parse(await jsonFile.text());

    // cubism4 内部用 url.resolve(settings.url, path) 解析资源路径，
    // 而 url 库对 blob: 会解析成 "blob:http//..."（吞掉冒号），贴图全 404。
    // 所以这里给个假的 http base，再把 resolveURL 整个换成按文件名查 blob。
    const Settings = PIXI.live2d.Cubism4ModelSettings;
    const fakeBase = location.origin + '/__imported__/' + encodeURIComponent(jsonFile.name);
    const settings = new Settings(Object.assign({}, json, { url: fakeBase }));
    settings.resolveURL = (path) => {
      const base = String(path).split('/').pop();
      return blobMap[base] || path;
    };

    const id = 'import_' + Date.now().toString(36);
    const model = {
      id,
      name: jsonFile.name.replace(/\.model3\.json$/i, '') + ' · 导入',
      type: 'live2d',
      url: fakeBase,
      _settings: settings,
      _blobUrls: urls,
      imported: true,
    };
    MODELS.push(model);
    addModelOption(id);
    renderImportedList();

    await selectModel(id);
    state.modelId = id;
    flash('已导入 ' + model.name);
  }

  // ═══════════════ 动作 ═══════════════
  function renderMotionList(model) {
    const box = $('motionList');
    box.innerHTML = '';
    const list = model.motions || [];
    if (!list.length) {
      box.textContent = model.type === '3d'
        ? 'MMD 模型需要 .vmd 动作文件（暂无）'
        : '该模型没有内置动作';
      return;
    }
    list.forEach((mt) => {
      const b = document.createElement('button');
      b.textContent = mt.name;
      b.onclick = () => {
        [...box.children].forEach((c) => c.classList.remove('on'));
        b.classList.add('on');
        playMotion(mt);
      };
      box.appendChild(b);
    });
  }

  function playMotion(mt) {
    if (!l2dModel) return;
    try {
      l2dModel.motion(mt.group || mt.name, mt.index || 0);
    } catch (e) { console.warn('动作播放失败', e); }
  }

  // ═══════════════ 表情 ═══════════════
  function renderExpressionList(model) {
    const box = $('exprList');
    box.innerHTML = '';
    const exps = (model && model.expressions) || [];
    if (!exps.length) {
      box.textContent = '该模型没有表情文件';
      return;
    }
    // 「无表情」+ 每个表情
    const mk = (label, onClick) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.onclick = () => {
        [...box.children].forEach((c) => c.classList.remove('on'));
        b.classList.add('on');
        onClick();
      };
      box.appendChild(b);
    };
    mk('默认', () => {
      if (!l2dModel) return;
      try { l2dModel.internalModel.motionManager.expressionManager?.resetExpression(); } catch (e) {}
    });
    exps.forEach((name) => {
      mk(name, () => {
        if (!l2dModel) return;
        try { l2dModel.expression(name); } catch (e) { console.warn('表情失败', e); }
      });
    });
  }

  /** 从 model3.json 读表情列表 */
  async function fetchExpressions(model) {
    try {
      const r = await fetch(model.url);
      const j = await r.json();
      const list = j?.FileReferences?.Expressions;
      if (Array.isArray(list)) {
        return list.map((e) => e.Name || String(e.File || '').replace(/\.exp3\.json$/, ''));
      }
    } catch (e) {}
    return [];
  }

  // ═══════════════ VMD 动作 ═══════════════
  function loadVMD(file) {
    if (!mmdMesh) { flash('先加载一个 3D 模型'); return; }
    const url = URL.createObjectURL(file);
    const loader = new THREE.MMDLoader();
    hint.textContent = '解析 VMD…';
    hint.style.opacity = 1;
    loader.loadVMD(url, (clip) => {
      if (mixer) { mixer.stopAllAction(); mixer.uncacheRoot(mmdMesh); }
      mixer = new THREE.AnimationMixer(mmdMesh);
      mixerAction = mixer.clipAction(clip);
      mixerAction.setLoop(THREE.LoopRepeat);
      mixerAction.play();
      hint.style.opacity = 0;
      flash('已加载动作：' + file.name + '（' + clip.duration.toFixed(1) + 's）');
    }, undefined, (err) => {
      hint.style.opacity = 0;
      flash('VMD 解析失败');
      console.error(err);
    });
  }

  function stopVMD() {
    if (mixer) {
      mixer.stopAllAction();
      mixer = null;
      mixerAction = null;
    }
  }

  // ═══════════════ 背景 ═══════════════
  let bgObjectUrl = null;
  let bgVideoEl = null;

  function setBackgroundFile(file) {
    const bg = $('bg');
    bg.innerHTML = '';
    if (bgVideoEl) { bgVideoEl.pause(); bgVideoEl = null; }
    if (bgObjectUrl) { URL.revokeObjectURL(bgObjectUrl); bgObjectUrl = null; }

    bgObjectUrl = URL.createObjectURL(file);
    if (file.type.startsWith('video/')) {
      const v = document.createElement('video');
      v.src = bgObjectUrl;
      v.autoplay = true;
      v.loop = true;
      v.muted = true;
      v.playsInline = true;
      bg.appendChild(v);
      bgVideoEl = v;
    } else {
      bg.style.backgroundImage = `url(${bgObjectUrl})`;
    }
    bg.classList.add('has-bg');
    state.background.mode = 'file';
    applyBackgroundStyle();
    flash('背景已设置：' + file.name);
  }

  function clearBackground() {
    const bg = $('bg');
    bg.innerHTML = '';
    bg.style.backgroundImage = '';
    bg.classList.remove('has-bg');
    if (bgVideoEl) { bgVideoEl.pause(); bgVideoEl = null; }
    if (bgObjectUrl) { URL.revokeObjectURL(bgObjectUrl); bgObjectUrl = null; }
    state.background.mode = 'gradient';
    applyBackgroundStyle();
  }

  function applyBackgroundStyle() {
    const bg = $('bg');
    const B = state.background;
    bg.style.filter = `blur(${B.blur}px) brightness(${(1 - B.dim).toFixed(2)})`;
    // 有背景图时，canvas 下面的渐变隐藏
    document.body.style.background = B.mode === 'file'
      ? '#000'
      : `radial-gradient(circle at 50% 35%, ${state.light.bgTop}, ${state.light.bgBot} 78%)`;
  }

  // ═══════════════ 调姿编辑器 ═══════════════
  let editMode = null;        // 'bone' | 'param'
  let editTargets = [];       // [{id, label, min?, max?, def?}]

  /** 模型切换后重建可调项列表 */
  function buildEditTargets() {
    editTargets = [];
    const sel = $('editTarget');
    sel.innerHTML = '';

    if (currentType === '3d' && mmdMesh && mmdMesh.skeleton) {
      editMode = 'bone';
      const bones = mmdMesh.skeleton.bones || [];
      // 只留有意义的骨骼（跳过末端/IK）
      for (const b of bones) {
        if (!b || !b.name) continue;
        if (/IK$|^_|dummy/i.test(b.name)) continue;
        editTargets.push({ id: b.name, label: b.name });
      }
      $('editTip').textContent = 'MMD 骨骼：选一根骨骼，拖 X/Y/Z 旋转';
    } else if (currentType === 'live2d' && l2dModel) {
      editMode = 'param';
      try {
        const core = l2dModel.internalModel.coreModel;
        const m = core._model;
        const n = m.parameters.count;
        for (let i = 0; i < n; i++) {
          const id = m.parameters.ids[i];
          // 只显示有范围且不是内部参数的
          const min = m.parameters.minimumValues[i];
          const max = m.parameters.maximumValues[i];
          if (max <= min) continue;
          editTargets.push({
            id,
            label: id.replace(/^Param/, ''),
            min, max,
            def: m.parameters.defaultValues[i],
          });
        }
      } catch (e) { console.warn('读 Live2D 参数失败', e); }
      $('editTip').textContent = 'Live2D 参数：选一个参数拖滑块';
    } else {
      editMode = null;
      $('editTip').textContent = '先加载一个模型';
    }

    // 填充下拉
    editTargets.forEach((t) => {
      const o = document.createElement('option');
      o.value = t.id;
      o.textContent = t.label;
      sel.appendChild(o);
    });

    renderEditSliders();
  }

  /** 根据选中目标生成滑块 */
  function renderEditSliders() {
    const box = $('editSliders');
    box.innerHTML = '';
    const id = $('editTarget').value;
    if (!id) return;
    const t = editTargets.find((x) => x.id === id);
    if (!t) return;

    if (editMode === 'bone') {
      const bone = mmdMesh.skeleton.bones.find((b) => b && b.name === id);
      if (!bone) return;
      const cur = state.pose[id] || {
        x: bone.rotation.x, y: bone.rotation.y, z: bone.rotation.z,
      };
      const mk = (axis, val) => {
        const wrap = document.createElement('label');
        wrap.innerHTML = `${axis.toUpperCase()} <output>${(val * 180 / Math.PI).toFixed(0)}°</output>`;
        const r = document.createElement('input');
        r.type = 'range';
        r.min = -180; r.max = 180; r.step = 1;
        r.value = Math.round(val * 180 / Math.PI);
        r.oninput = () => {
          const rad = r.value * Math.PI / 180;
          wrap.querySelector('output').textContent = r.value + '°';
          bone.rotation[axis] = rad;
          if (!state.pose[id]) state.pose[id] = { x: bone.rotation.x, y: bone.rotation.y, z: bone.rotation.z };
          state.pose[id][axis] = rad;
          // 关掉程序化摆动，免得每帧覆盖
          state.motion.procedural = false;
          $('procedural').checked = false;
          if (mmdMesh.skeleton.update) mmdMesh.skeleton.update();
          updateStatus();
        };
        wrap.appendChild(r);
        box.appendChild(wrap);
      };
      mk('x', cur.x); mk('y', cur.y); mk('z', cur.z);
    } else {
      // Live2D 单参数
      const core = l2dModel.internalModel.coreModel;
      const m = core._model;
      const idx = m.parameters.ids.indexOf(id);
      if (idx < 0) return;
      const val = m.parameters.values[idx];
      const wrap = document.createElement('label');
      wrap.innerHTML = `值 <output>${val.toFixed(2)}</output>`;
      const r = document.createElement('input');
      r.type = 'range';
      r.min = t.min; r.max = t.max; r.step = 0.01;
      r.value = val;
      r.oninput = () => {
        wrap.querySelector('output').textContent = (+r.value).toFixed(2);
        try { core.setParameterValueById(id, parseFloat(r.value)); } catch (e) {}
        state.pose[id] = parseFloat(r.value);
        updateStatus();
      };
      wrap.appendChild(r);
      box.appendChild(wrap);
    }
  }

  /** 把保存的姿势应用到当前模型 */
  function applyPose() {
    if (!state.pose || !Object.keys(state.pose).length) return;
    if (currentType === '3d' && mmdMesh && mmdMesh.skeleton) {
      for (const b of mmdMesh.skeleton.bones) {
        if (!b || !b.name) continue;
        const p = state.pose[b.name];
        if (p && typeof p === 'object') {
          if (typeof p.x === 'number') b.rotation.x = p.x;
          if (typeof p.y === 'number') b.rotation.y = p.y;
          if (typeof p.z === 'number') b.rotation.z = p.z;
        }
      }
      if (mmdMesh.skeleton.update) mmdMesh.skeleton.update();
    } else if (currentType === 'live2d' && l2dModel) {
      try {
        const core = l2dModel.internalModel.coreModel;
        for (const [k, v] of Object.entries(state.pose)) {
          if (typeof v === 'number') core.setParameterValueById(k, v);
        }
      } catch (e) {}
    }
  }

  // ═══════════════ 姿势预设 ═══════════════
  let activePreset = null;

  function renderPresets() {
    const box = $('presetList');
    box.innerHTML = '';
    const names = Object.keys(state.presets || {});
    if (!names.length) {
      const d = document.createElement('div');
      d.className = 'empty';
      d.textContent = '还没有预设，调好姿势后点「存为新预设」';
      box.appendChild(d);
      return;
    }
    names.forEach((n) => {
      const b = document.createElement('button');
      b.textContent = n;
      if (n === activePreset) b.classList.add('on');
      b.onclick = () => {
        activePreset = n;
        state.pose = JSON.parse(JSON.stringify(state.presets[n]));
        applyPose();
        renderEditSliders();
        renderPresets();
        updateStatus();
        flash('已应用预设：' + n);
      };
      box.appendChild(b);
    });
  }

  function savePreset() {
    const name = prompt('预设名称', '姿势' + (Object.keys(state.presets || {}).length + 1));
    if (!name) return;
    state.presets[name] = JSON.parse(JSON.stringify(state.pose || {}));
    activePreset = name;
    renderPresets();
    flash('已保存预设：' + name);
  }

  function deletePreset() {
    if (!activePreset || !state.presets[activePreset]) return flash('先选一个预设');
    delete state.presets[activePreset];
    activePreset = null;
    renderPresets();
    flash('已删除');
  }

  // ═══════════════ 关键帧动画 ═══════════════
  let animPlaying = false;
  let animTime = 0;
  let animRAF = null;
  let animLastTs = 0;

  /** 两个姿势之间线性插值 */
  function lerpPose(a, b, t) {
    const out = {};
    const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
    for (const k of keys) {
      const va = (a && a[k]) || {};
      const vb = (b && b[k]) || {};
      if (typeof va === 'number' || typeof vb === 'number') {
        const na = typeof va === 'number' ? va : (vb || 0);
        const nb = typeof vb === 'number' ? vb : (va || 0);
        out[k] = na + (nb - na) * t;
      } else {
        out[k] = {
          x: (va.x || 0) + ((vb.x || 0) - (va.x || 0)) * t,
          y: (va.y || 0) + ((vb.y || 0) - (va.y || 0)) * t,
          z: (va.z || 0) + ((vb.z || 0) - (va.z || 0)) * t,
        };
      }
    }
    return out;
  }

  /** 按时间取插值后的姿势 */
  function poseAt(time) {
    const keys = (state.timeline.keys || []).slice().sort((x, y) => x.t - y.t);
    if (!keys.length) return state.pose || {};
    if (keys.length === 1) return keys[0].pose;
    if (time <= keys[0].t) return keys[0].pose;
    if (time >= keys[keys.length - 1].t) return keys[keys.length - 1].pose;
    for (let i = 0; i < keys.length - 1; i++) {
      const a = keys[i], b = keys[i + 1];
      if (time >= a.t && time <= b.t) {
        const span = b.t - a.t;
        const t = span > 0 ? (time - a.t) / span : 0;
        // 缓入缓出
        const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        return lerpPose(a.pose, b.pose, e);
      }
    }
    return keys[0].pose;
  }

  function renderTimeline() {
    const track = $('tlTrack');
    if (!track) return;
    track.innerHTML = '';
    const dur = state.timeline.duration || 3;
    (state.timeline.keys || []).forEach((k, i) => {
      const el = document.createElement('div');
      el.className = 'tl-key';
      el.style.left = (k.t / dur * 100) + '%';
      el.innerHTML = '<span>' + k.t.toFixed(1) + '</span>';
      el.onclick = () => {
        state.pose = JSON.parse(JSON.stringify(k.pose));
        applyPose();
        renderEditSliders();
        $('playhead').value = k.t;
        $('playheadOut').textContent = k.t.toFixed(2) + 's';
        updateStatus();
        flash('已跳到关键帧 ' + k.t.toFixed(1) + 's');
      };
      track.appendChild(el);
    });
    const ph = document.createElement('div');
    ph.className = 'tl-playhead';
    ph.style.left = ((animTime || 0) / dur * 100) + '%';
    track.appendChild(ph);
    $('animTip').textContent = (state.timeline.keys || []).length
      ? `关键帧 ${state.timeline.keys.length} 个 · 时长 ${dur}s`
      : '把当前姿势加进时间轴，就能做动画';
  }

  function addKeyframe() {
    const t = parseFloat($('playhead').value) || 0;
    const keys = state.timeline.keys || [];
    const exist = keys.findIndex((k) => Math.abs(k.t - t) < 0.05);
    const item = { t, pose: JSON.parse(JSON.stringify(state.pose || {})) };
    if (exist >= 0) keys[exist] = item;
    else keys.push(item);
    keys.sort((a, b) => a.t - b.t);
    state.timeline.keys = keys;
    renderTimeline();
    updateStatus();
    flash('已存关键帧 @ ' + t.toFixed(2) + 's');
  }

  function playAnimation() {
    if (animPlaying) return;
    if (!(state.timeline.keys || []).length) return flash('先加几个关键帧');
    animPlaying = true;
    animTime = 0;
    animLastTs = performance.now();
    const step = (ts) => {
      if (!animPlaying) return;
      const dt = (ts - animLastTs) / 1000;
      animLastTs = ts;
      animTime += dt;
      const dur = state.timeline.duration || 3;
      if (animTime > dur) animTime = 0;
      state.pose = poseAt(animTime);
      applyPose();
      $('playhead').value = animTime;
      $('playheadOut').textContent = animTime.toFixed(2) + 's';
      renderTimeline();
      animRAF = requestAnimationFrame(step);
    };
    animRAF = requestAnimationFrame(step);
  }

  function stopAnimation() {
    animPlaying = false;
    if (animRAF) cancelAnimationFrame(animRAF);
    animRAF = null;
  }

  // ═══════════════ 截图 ═══════════════
  function takeScreenshot(transparent) {
    try {
      const w = window.innerWidth, h = window.innerHeight;
      const out = document.createElement('canvas');
      out.width = w * 2; out.height = h * 2;
      const ctx = out.getContext('2d');
      if (!transparent) {
        // 画渐变背景
        const g = ctx.createRadialGradient(out.width / 2, out.height * 0.35, 0, out.width / 2, out.height * 0.35, out.width * 0.8);
        g.addColorStop(0, state.light.bgTop);
        g.addColorStop(1, state.light.bgBot);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, out.width, out.height);
      }
      // 叠当前活跃的 canvas
      const src = (currentType === '3d') ? glCanvas : l2dCanvas;
      if (src && src.width > 0) {
        ctx.drawImage(src, 0, 0, out.width, out.height);
      }
      out.toBlob((blob) => {
        if (!blob) return flash('截图失败');
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'shot-' + Date.now() + '.png';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 3000);
        flash('已保存截图');
      }, 'image/png');
    } catch (e) {
      console.error(e);
      flash('截图失败：' + e.message);
    }
  }

  // ═══════════════ 状态条 ═══════════════
  function updateStatus() {
    const m = MODELS.find((x) => x.id === state.modelId);
    $('stModel').textContent = m ? m.name.split(' · ')[0] : '—';
    const pn = Object.keys(state.pose || {}).length;
    $('stPose').textContent = '姿势 ' + pn;
    $('stPose').classList.toggle('on', pn > 0);
    const kn = (state.timeline.keys || []).length;
    $('stKeys').textContent = '关键帧 ' + kn;
    $('stKeys').classList.toggle('on', kn > 0);
  }

  // ═══════════════ UI 绑定 ═══════════════
  function bindUI() {
    // 模型下拉
    MODELS.forEach((m) => {
      const o = document.createElement('option');
      o.value = m.id;
      o.textContent = m.name;
      modelSel.appendChild(o);
    });
    modelSel.onchange = () => selectModel(modelSel.value);

    // 面板开关
    $('btnPanel').onclick = () => panel.classList.toggle('hidden');

    // 导入
    $('btnImport').onclick = () => $('fileInput').click();
    $('fileInput').onchange = (e) => {
      handleImport(e.target.files);
      e.target.value = '';   // 允许重复选同一批文件
    };

    // 选整个文件夹
    $('btnImportDir').onclick = () => pickFolder();

    // 删除当前模型（内置的删不掉）
    $('btnDelModel').onclick = () => {
      const m = MODELS.find((x) => x.id === modelSel.value);
      if (!m) return;
      if (!m.imported) { flash('内置模型不能删除'); return; }
      deleteModel(m.id);
    };
    renderImportedList();

    // 标签切换
    document.querySelectorAll('.tabs button').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('.tabs button').forEach((b) => b.classList.remove('on'));
        btn.classList.add('on');
        document.querySelectorAll('.tab-body').forEach((b) => b.classList.add('hidden'));
        document.querySelector(`[data-body="${btn.dataset.tab}"]`).classList.remove('hidden');
      };
    });

    // ── 光照 ──
    const bindRange = (id, path, outId, fmt) => {
      const el = $(id);
      el.value = getPath(path);
      if (outId) $(outId).textContent = fmt ? fmt(el.value) : el.value;
      el.oninput = () => {
        setPath(path, parseFloat(el.value));
        if (outId) $(outId).textContent = fmt ? fmt(el.value) : el.value;
        apply3DLight();
        applyL2DLight();
      };
    };
    const bindColor = (id, path) => {
      const el = $(id);
      el.value = getPath(path);
      el.oninput = () => { setPath(path, el.value); apply3DLight(); applyL2DLight(); };
    };

    bindRange('ambInt', 'light.ambInt', 'ambIntOut', (v) => (+v).toFixed(2));
    bindColor('ambColor', 'light.ambColor');
    bindRange('dirInt', 'light.dirInt', 'dirIntOut', (v) => (+v).toFixed(2));
    bindColor('dirColor', 'light.dirColor');
    bindRange('dirAz', 'light.dirAz');
    bindRange('dirEl', 'light.dirEl');
    bindColor('bgTop', 'light.bgTop');
    bindColor('bgBot', 'light.bgBot');

    // ── 相机 ──
    bindRange('dist', 'camera.dist', 'distOut', (v) => (+v).toFixed(2));
    bindRange('height', 'camera.height', 'heightOut', (v) => (+v).toFixed(2));
    bindRange('fov', 'camera.fov', 'fovOut');
    // 相机变化后重摆
    ['dist', 'height', 'fov'].forEach((id) => {
      const old = $(id).oninput;
      $(id).oninput = () => { old(); applyCamera(); };
    });
    $('btnResetCam').onclick = () => {
      state.camera = JSON.parse(JSON.stringify(DEFAULTS.camera));
      $('dist').value = state.camera.dist; $('distOut').textContent = state.camera.dist.toFixed(2);
      $('height').value = state.camera.height; $('heightOut').textContent = state.camera.height.toFixed(2);
      $('fov').value = state.camera.fov; $('fovOut').textContent = state.camera.fov;
      applyCamera();
    };

    // ── 动作 ──
    bindRange('speed', 'motion.speed', 'speedOut', (v) => (+v).toFixed(1) + '×');
    $('autoRotate').checked = state.motion.autoRotate;
    $('autoRotate').onchange = (e) => { state.motion.autoRotate = e.target.checked; };

    // ── VMD 导入 ──
    $('btnImportVmd').onclick = () => $('vmdInput').click();
    $('vmdInput').onchange = (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) loadVMD(f);
      e.target.value = '';
    };
    $('procedural').checked = state.motion.procedural;
    $('procedural').onchange = (e) => { state.motion.procedural = e.target.checked; };

    // ── 表情 ──
    $('btnExprReset').onclick = () => {
      if (!l2dModel) return;
      try { l2dModel.internalModel.motionManager.expressionManager?.resetExpression(); } catch (e) {}
      document.querySelectorAll('#exprList button').forEach((b) => b.classList.remove('on'));
    };

    // ── 背景 ──
    $('btnPickBg').onclick = () => $('bgInput').click();
    $('bgInput').onchange = (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) setBackgroundFile(f);
      e.target.value = '';
    };
    $('btnClearBg').onclick = () => clearBackground();
    $('bgBlur').oninput = (e) => {
      state.background.blur = parseInt(e.target.value, 10);
      $('bgBlurOut').textContent = e.target.value;
      applyBackgroundStyle();
    };
    $('bgDim').oninput = (e) => {
      state.background.dim = parseFloat(e.target.value);
      $('bgDimOut').textContent = (+e.target.value).toFixed(2);
      applyBackgroundStyle();
    };

    // ── 调姿 ──
    $('editTarget').onchange = () => renderEditSliders();
    $('btnEditReset').onclick = () => {
      const id = $('editTarget').value;
      if (!id) return;
      delete state.pose[id];
      // 骨骼回到初始（重新加载模型最保险，这里先归零）
      if (editMode === 'bone' && mmdMesh) {
        const b = mmdMesh.skeleton.bones.find((x) => x && x.name === id);
        if (b) { b.rotation.set(0, 0, 0); if (mmdMesh.skeleton.update) mmdMesh.skeleton.update(); }
      } else if (editMode === 'param' && l2dModel) {
        const t = editTargets.find((x) => x.id === id);
        if (t) { try { l2dModel.internalModel.coreModel.setParameterValueById(id, t.def); } catch (e) {} }
      }
      renderEditSliders();
      flash('已重置 ' + id);
    };
    $('btnEditResetAll').onclick = () => {
      state.pose = {};
      if (editMode === 'bone' && mmdMesh) {
        for (const b of mmdMesh.skeleton.bones) {
          if (b) b.rotation.set(0, 0, 0);
        }
        if (mmdMesh.skeleton.update) mmdMesh.skeleton.update();
      } else if (editMode === 'param' && l2dModel) {
        try {
          const core = l2dModel.internalModel.coreModel;
          for (const t of editTargets) core.setParameterValueById(t.id, t.def);
        } catch (e) {}
      }
      renderEditSliders();
      flash('姿势已全部重置');
    };
    $('btnExportPose').onclick = () => {
      const blob = new Blob([JSON.stringify(state.pose, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'pose-' + (state.modelId || 'model') + '.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
      flash('已导出 ' + Object.keys(state.pose).length + ' 项');
    };
    $('btnImportPose').onclick = () => $('poseInput').click();
    $('poseInput').onchange = async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      try {
        state.pose = JSON.parse(await f.text());
        applyPose();
        renderEditSliders();
        flash('已导入姿势：' + Object.keys(state.pose).length + ' 项');
      } catch (err) { flash('姿势文件解析失败'); }
      e.target.value = '';
    };

    // ── 姿势预设 ──
    $('btnSavePreset').onclick = () => savePreset();
    $('btnDelPreset').onclick = () => deletePreset();

    // ── 关键帧动画 ──
    $('btnAddKey').onclick = () => addKeyframe();
    $('btnAnimPlay').onclick = () => playAnimation();
    $('btnAnimStop').onclick = () => {
      stopAnimation();
      stopVMD();
      if (l2dModel) {
        try { l2dModel.internalModel.motionManager.stopAllMotions(); } catch (e) {}
      }
    };
    $('btnClearKeys').onclick = () => {
      stopAnimation();
      state.timeline.keys = [];
      animTime = 0;
      renderTimeline();
      updateStatus();
      flash('关键帧已清空');
    };
    $('dur').oninput = (e) => {
      state.timeline.duration = parseFloat(e.target.value);
      $('durOut').textContent = state.timeline.duration.toFixed(1) + 's';
      $('playhead').max = state.timeline.duration;
      renderTimeline();
    };
    $('playhead').oninput = (e) => {
      const t = parseFloat(e.target.value);
      $('playheadOut').textContent = t.toFixed(2) + 's';
      if ((state.timeline.keys || []).length) {
        state.pose = poseAt(t);
        applyPose();
      }
      renderTimeline();
    };

    // ── 截图 ──
    $('btnShot').onclick = () => takeScreenshot($('shotAlpha').checked);
    $('btnShot2').onclick = () => takeScreenshot($('shotAlpha').checked);

    // ── 保存 ──
    $('btnSave').onclick = () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      flash('已保存');
    };
    $('btnLoad').onclick = () => {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return flash('没有存档');
      state = JSON.parse(raw);
      applyAllFromState();
      flash('已读取');
    };
    $('btnReset').onclick = () => {
      state = JSON.parse(JSON.stringify(DEFAULTS));
      applyAllFromState();
      flash('已恢复默认');
    };
    $('btnExport').onclick = () => {
      const box = $('jsonBox');
      box.textContent = JSON.stringify(state, null, 2);
      box.classList.toggle('hidden');
    };

    // 拖动旋转（3D）
    glCanvas.addEventListener('pointerdown', (e) => { dragging = true; lastX = e.clientX; });
    window.addEventListener('pointerup', () => { dragging = false; });
    glCanvas.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      yaw += (e.clientX - lastX) * 0.01;
      lastX = e.clientX;
    });

    window.addEventListener('resize', () => {
      resize3D();
      if (pixiApp) pixiApp.renderer.resize(window.innerWidth, window.innerHeight);
      if (l2dModel) {
        const b = l2dModel.getLocalBounds();
        const w = window.innerWidth, h = window.innerHeight;
        const s = (h / b.height) * 0.92;
        l2dModel.scale.set(s);
        l2dModel.x = w / 2;
        l2dModel.y = h * 0.52;
      }
    });
  }

  // ═══════════════ 工具 ═══════════════
  function getPath(p) {
    return p.split('.').reduce((o, k) => (o ? o[k] : undefined), state);
  }
  function setPath(p, v) {
    const ks = p.split('.');
    const last = ks.pop();
    const obj = ks.reduce((o, k) => o[k], state);
    obj[last] = v;
  }
  function flash(msg) {
    hint.textContent = msg;
    hint.style.opacity = 1;
    setTimeout(() => { hint.style.opacity = 0; }, 1200);
  }

  /** 把 state 全量刷到 UI 和引擎 */
  function applyAllFromState() {
    // 光照
    $('ambInt').value = state.light.ambInt; $('ambIntOut').textContent = state.light.ambInt.toFixed(2);
    $('ambColor').value = state.light.ambColor;
    $('dirInt').value = state.light.dirInt; $('dirIntOut').textContent = state.light.dirInt.toFixed(2);
    $('dirColor').value = state.light.dirColor;
    $('dirAz').value = state.light.dirAz;
    $('dirEl').value = state.light.dirEl;
    $('bgTop').value = state.light.bgTop;
    $('bgBot').value = state.light.bgBot;
    apply3DLight();
    applyL2DLight();

    // 相机
    $('dist').value = state.camera.dist; $('distOut').textContent = state.camera.dist.toFixed(2);
    $('height').value = state.camera.height; $('heightOut').textContent = state.camera.height.toFixed(2);
    $('fov').value = state.camera.fov; $('fovOut').textContent = state.camera.fov;
    applyCamera();

    // 动作
    $('speed').value = state.motion.speed; $('speedOut').textContent = state.motion.speed.toFixed(1) + '×';
    $('autoRotate').checked = state.motion.autoRotate;

    // 调姿 / 预设 / 时间轴
    if (state.pose) applyPose();
    renderPresets();
    if (state.timeline) {
      $('dur').value = state.timeline.duration;
      $('durOut').textContent = (state.timeline.duration || 3).toFixed(1) + 's';
      $('playhead').max = state.timeline.duration || 3;
      renderTimeline();
    }
    updateStatus();

    // 背景
    $('bgBlur').value = state.background.blur;
    $('bgBlurOut').textContent = state.background.blur;
    $('bgDim').value = state.background.dim;
    $('bgDimOut').textContent = state.background.dim.toFixed(2);
    $('procedural').checked = state.motion.procedural;
    applyBackgroundStyle();

    // 模型
    if (state.modelId && state.modelId !== modelSel.value) {
      modelSel.value = state.modelId;
      selectModel(state.modelId, true);
    }
  }

  // ═══════════════ 调试口 ═══════════════
  window.__dbg = {
    get state() { return state; },
    get amb() { return ambLight; },
    get dir() { return dirLight; },
    get mesh() { return mmdMesh; },
    get l2d() { return l2dModel; },
    get cam() { return camera; },
    get renderer() { return renderer; },
    setLight(path, v) { setPath(path, v); apply3DLight(); applyL2DLight(); },
    importFiles(files) { return handleImport(files); },
    get mixer() { return mixer; },
    setBg(file) { setBackgroundFile(file); },
    playExpr(name) { if (l2dModel) l2dModel.expression(name); },
    buildEdit() { buildEditTargets(); },
    applyPose() { applyPose(); },
    get pose() { return state.pose; },
    get editTargets() { return editTargets; },
    addKey() { addKeyframe(); },
    playAnim() { playAnimation(); },
    stopAnim() { stopAnimation(); },
    savePreset() { savePreset(); },
    get timeline() { return state.timeline; },
    get presets() { return state.presets; },
    shot(t) { takeScreenshot(!!t); },
    delModel(id) { return deleteModel(id); },
    pickFolder() { return pickFolder(); },
    importZip(file) { return handleImport([file]); },
    get models() { return MODELS.map((m) => ({ id: m.id, name: m.name, imported: !!m.imported })); },
  };

  // ═══════════════ 启动 ═══════════════
  function boot() {
    bindUI();

    // 读上次的配置
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      try { state = Object.assign(JSON.parse(JSON.stringify(DEFAULTS)), JSON.parse(raw)); } catch (e) {}
    }

    applyAllFromState();
    selectModel(state.modelId || MODELS[0].id, true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
