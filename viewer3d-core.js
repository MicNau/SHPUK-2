// ══════════════════════════════════════════════
// VIEWER3D-CORE.JS
// Ядро 3D: сцена, материалы, оркестрация сборки.
//   • Инициализация сцены (renderer, camera, lights, ground)
//   • HDRI-освещение: загрузка assets/environment.hdr
//   • PBR-материалы с загрузкой текстур из assets/, UV-проекции
//   • buildScene3d() — оркестратор: вызывает строители из соседних файлов
// Строители вынесены (общая глобальная область видимости, порядок в index.html):
//   viewer3d-builders.js — дом-fallback, настилы, ступени, крыльцо, дорожки, забор
//   viewer3d-railing.js  — периметр террасы, ограждение (GLB), навесы
//   viewer3d-entourage.js — антураж (растительность), IS_MOBILE
// Зависимости: state.js, Three.js r128, OrbitControls, RGBELoader
// ══════════════════════════════════════════════

// ── Папка с ресурсами ─────────────────────────
const ASSETS = 'assets/';

// ── Глобальное состояние сцены ────────────────
let threeState = null;
// { renderer, scene, camera, controls, houseGroup,
//   skyMesh, sunLight, ambLight, groundMesh,
//   envMap, texCache,
//   wallMeshes, deckMeshes, porchMeshes,
//   stepMeshes, fenceMeshes, railingMeshes,
//   currentSlot, animId }

// ══════════════════════════════════════════════
// S.houseType → typeId дескриптора
// (S.houseType: 'type_NN' | 'no_house' | легаси-имя из HOUSE_TYPE_MAP в state.js.)
// null → дом не рендерится (пустой участок / тип не выбран).
// ══════════════════════════════════════════════
function getHouseTypeId() {
  let name = (typeof S !== 'undefined') ? S.houseType : null;
  if (!name) return null;
  if (name in HOUSE_TYPE_MAP) name = HOUSE_TYPE_MAP[name];  // легаси-имя → typeId
  if (name === 'no_house') return null;                     // пустой участок
  if (/^type_\d+$/.test(name)) return name;
  return null;
}

// Кэш загруженного дескриптора и GLB-модулей. Один за раз — пересоздаётся при смене типа.
// Загрузка async, но buildScene3d синхронный: если desc ещё не загружен, дом не рендерится,
// после завершения промиса rebuildHouseAsync() пересоберёт сцену.
const _houseCache = { typeId: null, desc: null, modules: null, loadingPromise: null };

async function ensureHouseLoaded() {
  const typeId = getHouseTypeId();
  if (!typeId) { _houseCache.typeId = null; _houseCache.desc = null; _houseCache.modules = null; return null; }
  if (_houseCache.typeId === typeId && _houseCache.desc) return _houseCache;
  if (_houseCache.loadingPromise && _houseCache.typeId === typeId) return _houseCache.loadingPromise;
  _houseCache.typeId = typeId;
  _houseCache.desc = null;
  _houseCache.modules = null;
  _houseCache.loadingPromise = (typeof HouseBuilder !== 'undefined' ? HouseBuilder.loadHouseType(typeId) : Promise.reject(new Error('HouseBuilder not loaded')))
    .then(loaded => {
      // Защита от гонки: пока грузился этот тип, пользователь мог выбрать другой —
      // тогда результат устарел и кэш (уже перенацеленный на новый тип) не трогаем.
      if (_houseCache.typeId !== typeId) return _houseCache;
      _houseCache.desc = loaded.desc;
      _houseCache.modules = loaded.modules;
      _houseCache.loadingPromise = null;
      return _houseCache;
    })
    .catch(err => {
      console.error('[3D] ensureHouseLoaded fail:', err);
      if (_houseCache.typeId === typeId) _houseCache.loadingPromise = null;
      throw err;
    });
  return _houseCache.loadingPromise;
}

// Удобный вспомогательный wrapper для смены типа дома: запускает loader, после успеха перестраивает сцену.
function rebuildHouseAsync() {
  ensureHouseLoaded().then(() => { if (threeState) buildScene3d(); }).catch(()=>{});
}

// ══════════════════════════════════════════════
// ЗАГРУЗКА ТЕКСТУР
// Возвращает текстуру сразу (TextureLoader.load отдаёт объект синхронно и
// дозаполняет image по загрузке — стандартный паттерн three.js). Раньше здесь
// был placeholder + Object.assign(placeholder, tex): assign копировал id/uuid
// чужой текстуры и путал внутренние кэши рендерера (ловили на текстуре земли).
// Кэш: повторные вызовы с тем же путём отдают тот же объект.
// При ошибке загрузки текстура остаётся пустой — материал рендерится цветом.
// ══════════════════════════════════════════════
function _loadTexBase(cachePrefix, filename, repeat, encoding, onLoad) {
  if (!threeState) return null;
  const cache = threeState.texCache;
  const key = cachePrefix + filename + '_' + repeat;
  if (cache[key]) { if (onLoad) onLoad(cache[key]); return cache[key]; }

  const tex = new THREE.TextureLoader().load(
    ASSETS + filename,
    (t) => { if (onLoad) onLoad(t); },   // t === tex (тот же объект)
    undefined,
    () => { /* файл не найден — тихо, материал останется однотонным */ }
  );
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.encoding = encoding;
  cache[key] = tex;
  return tex;
}

// Albedo (sRGB)
function _loadTex(filename, repeat = 4, onLoad = null) {
  return _loadTexBase('', filename, repeat, THREE.sRGBEncoding, onLoad);
}

// Normal-map (linear — sRGB не нужен)
function _loadNorm(filename, repeat = 4) {
  return _loadTexBase('norm_', filename, repeat, THREE.LinearEncoding, null);
}

// Roughness/AO (linear)
function _loadData(filename, repeat = 4) {
  return _loadTexBase('data_', filename, repeat, THREE.LinearEncoding, null);
}

// ══════════════════════════════════════════════
// НАСТРОЙКА OrbitControls (единый источник)
// ══════════════════════════════════════════════
function _setupControls(camera, domElement) {
  const c = new THREE.OrbitControls(camera, domElement);
  c.enableDamping  = true;
  c.dampingFactor  = 0.08;
  c.minDistance    = 4;
  // Отъезд должен вмещать весь участок (32 м) под наклоном вида сверху: на
  // прежних 50 м дальний край сетки не помещался в кадр, и вид сверху при
  // открытии раздела упирался в потолок зума.
  c.maxDistance    = 80;
  c.maxPolarAngle  = Math.PI / 2.05;
  // Правая кнопка — pan (перемещение), средняя — dolly
  c.mouseButtons.LEFT   = THREE.MOUSE.ROTATE;
  c.mouseButtons.MIDDLE = THREE.MOUSE.DOLLY;
  c.mouseButtons.RIGHT  = THREE.MOUSE.PAN;
  c.enablePan = true;
  c.screenSpacePanning = true;
  // Камера не опускается ниже земли
  c.addEventListener('change', () => {
    if (camera.position.y < 0.3) camera.position.y = 0.3;
  });
  return c;
}

// ══════════════════════════════════════════════
// ИНИЦИАЛИЗАЦИЯ СЦЕНЫ
// ══════════════════════════════════════════════
// Свет сцены (правка 2026-10-08): см. комментарий у «Освещение» в init3dCanvas.
const HOUSE_AREA_MAX = 250;   // м², как area.max в дескрипторах домов
const SUN_INTENSITY  = 2.6;    // солнце; physicallyCorrectLights — альбедо × I·cos / π
const SCENE_EXPOSURE = 0.95;   // экспозиция ACES при солнце 2.6 и небе из HDRI

// ── Рендерер и его сбои (правка 2026-10-19, см. webgl-guard.js) ──────────
// Рендерер может смениться за сессию: если браузер отнял контекст и не вернул,
// _glRecreate ставит новый на новом канвасе. Поэтому всё, что держит
// рендерер или OrbitControls, берёт их из threeState, а не из замыканий.
const GL_RESTORE_WAIT_MS = 3000;   // столько ждём, что браузер вернёт контекст сам

const _glIsMobile = () => (typeof IS_MOBILE !== 'undefined' ? IS_MOBILE : false);

// Качество, зависящее от режима: тени и плотность пикселей. Вызывается при
// создании и после восстановления контекста — Three r128 при восстановлении
// пересоздаёт renderer.shadowMap с настройками по умолчанию (тени выключены).
function _glApplyQuality(renderer, sun) {
  const mob = _glIsMobile(), low = GL_GUARD.low;
  renderer.setPixelRatio(low ? 1 : Math.min(window.devicePixelRatio, mob ? 1.5 : 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = mob ? THREE.BasicShadowMap : low ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
  renderer.shadowMap.needsUpdate = true;
  if (sun) {
    const sz = (mob || low) ? 1024 : 2048;
    if (sun.shadow.mapSize.x !== sz) {
      sun.shadow.mapSize.set(sz, sz);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    }
    sun.shadow.radius = (mob || low) ? 3 : 5;
  }
}

// Новый рендерер или null, если WebGL не создаётся (причина — в GL_GUARD).
function _glMakeRenderer(W, H) {
  const probe = glProbe();
  if (!probe.ok) { GL_GUARD.lastError = probe.error; return null; }
  if (probe.software) GL_GUARD.low = true;
  const mob = _glIsMobile();
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: !mob && !GL_GUARD.low,
      powerPreference: mob ? 'low-power' : 'high-performance',
    });
  } catch (e) {
    GL_GUARD.lastError = (e && e.message) || String(e);
    return null;
  }
  renderer.setSize(W, H);
  _glApplyQuality(renderer, null);
  renderer.toneMapping         = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = SCENE_EXPOSURE;
  renderer.outputEncoding      = THREE.sRGBEncoding;
  renderer.physicallyCorrectLights = true;
  // Углы прямые. Скругление задавалось ЗДЕСЬ, инлайном на канвасе рендерера, и
  // никакое правило из styles-desktop.css его не перебивало (TODO: «скругления
  // углов у 3D-окна не нужно»).
  renderer.domElement.style.cssText =
    'position:absolute;inset:0;width:100%;height:100%;display:block;border-radius:0;';
  // Three сам вызывает preventDefault на webglcontextlost — без этого браузер
  // не вернул бы контекст никогда.
  renderer.domElement.addEventListener('webglcontextlost', _glOnLost);
  renderer.domElement.addEventListener('webglcontextrestored', _glOnRestored);
  return renderer;
}

function _glSlot() {
  return threeState ? document.getElementById(threeState.currentSlot) : null;
}

function _glOnLost() {
  if (!threeState) return;
  GL_GUARD.losses++;
  console.warn('[3D] WebGL-контекст потерян, сбой №' + GL_GUARD.losses);
  glNoticeShow(_glSlot(), 'restarting');
  clearTimeout(threeState.glTimer);
  threeState.glTimer = setTimeout(_glRecreate, GL_RESTORE_WAIT_MS);
}

function _glOnRestored() {
  if (!threeState) return;
  clearTimeout(threeState.glTimer);
  console.warn('[3D] WebGL-контекст восстановлен');
  // Повторный сбой — переходим в упрощённый режим: меньше видеопамяти и работы.
  if (GL_GUARD.losses >= 2) GL_GUARD.low = true;
  _glAfterRestore();
}

// Окружение (HDRI) живёт в render target'е старого контекста — после сбоя его
// содержимого нет. Возвращаем процедурное небо и грузим HDRI заново.
function _glResetEnv() {
  const st = threeState;
  st.scene.environment = null;
  st.scene.background  = null;
  st.skyMesh.visible   = true;
  st.ambLight.intensity = 0.2;
  if (st.hemiLight) st.hemiLight.intensity = 1.8;
  st.envMap = null;
}

function _glAfterRestore() {
  const st = threeState;
  _glApplyQuality(st.renderer, st.sunLight);
  _glResetEnv();
  resizeThree();
  buildScene3d();
  _autoLoadHdri();
  glNoticeHide();
  if (GL_GUARD.losses >= 2 || GL_GUARD.low) glBannerShow(_glSlot(), GL_GUARD.losses ? 'unstable' : 'software');
}

// Браузер не вернул контекст — ставим новый рендерер на новом канвасе. Сцена,
// камера и проект остаются те же; OrbitControls и обработчики редактора
// переезжают на новый канвас.
function _glRecreate() {
  const st = threeState;
  if (!st) return;
  const slot = _glSlot();
  if (!st.renderer.getContext().isContextLost()) { glNoticeHide(); return; }
  GL_GUARD.low = true;
  const W = (slot && slot.offsetWidth) || 360, H = (slot && slot.offsetHeight) || 360;
  const renderer = _glMakeRenderer(W, H);
  if (!renderer) { glNoticeShow(slot, 'lost', _glRecreate); return; }
  const old = st.renderer, oldEl = old.domElement;
  oldEl.removeEventListener('webglcontextlost', _glOnLost);
  oldEl.removeEventListener('webglcontextrestored', _glOnRestored);
  oldEl.replaceWith(renderer.domElement);
  try { old.dispose(); } catch (_) {}
  // OrbitControls привязаны к канвасу при создании — заводим новые с теми же
  // настройками (editor3d меняет enabled, touches и т. п.) и той же целью.
  const prev = st.controls;
  const controls = _setupControls(st.camera, renderer.domElement);
  for (const k of Object.keys(prev)) {
    const v = prev[k];
    if (typeof v === 'boolean' || typeof v === 'number' || typeof v === 'string') controls[k] = v;
  }
  Object.assign(controls.mouseButtons, prev.mouseButtons);
  Object.assign(controls.touches, prev.touches);
  controls.target.copy(prev.target);
  _watchCamTouch(controls);
  prev.dispose();
  st.renderer = renderer;
  st.controls = controls;
  if (typeof e3dRebindCanvas === 'function') e3dRebindCanvas(oldEl);
  _glAfterRestore();
}

// Как только пользователь сам покрутил/подвинул камеру — перестаём её
// переставлять при пересборке сцены (см. хвост buildScene3d).
function _watchCamTouch(controls) {
  controls.addEventListener('start', () => { if (threeState) threeState.camTouched = true; });
}

function init3dCanvas(targetSlotId) {
  const targetSlot = document.getElementById(targetSlotId || 'three-container');
  if (!targetSlot || typeof THREE === 'undefined') return;

  if (threeState) {
    moveThreeTo(targetSlotId);
    requestAnimationFrame(() => { resizeThree(); buildScene3d(); });
    return;
  }

  const W = targetSlot.offsetWidth  || 360;
  const H = targetSlot.offsetHeight || 360;

  // ── Renderer ─────────────────────────────────
  // WebGL нет — вместо пустого окна объясняем, что делать. threeState не
  // создаётся, и следующий вызов (смена шага) попробует снова.
  const renderer = _glMakeRenderer(W, H);
  if (!renderer) {
    console.warn('[3D] WebGL недоступен:', GL_GUARD.lastError || 'контекст не создан');
    glNoticeShow(targetSlot, 'none');
    return;
  }
  glNoticeHide();
  targetSlot.appendChild(renderer.domElement);

  // ── Scene ─────────────────────────────────────
  const scene = new THREE.Scene();
  // scene.fog отключён — мешает восприятию участка

  // ── Camera ────────────────────────────────────
  const camera = new THREE.PerspectiveCamera(45, W / H, 0.1, 200);
  camera.position.set(18, 12, 18);

  // ── Controls ──────────────────────────────────
  const controls = _setupControls(camera, renderer.domElement);
  controls.target.set(4, 2, 2.5);
  _watchCamTouch(controls);


  // ── Процедурное небо (до загрузки HDRI) ───────
  const skyMesh = _buildProceduralSky();
  scene.add(skyMesh);

  // ── Освещение ─────────────────────────────────
  // Баланс подобран замером (правка 2026-10-08, после перевода цветов в линейные —
  // color-management.js): серый образец #7e7e7e на солнце выходит #8e8f93, тень на
  // земле — 0.57 от освещённого места (0.43 при солнце 5 вышло слишком плотно —
  // ответ продукта: «тени нужно прозрачнее»). Было: солнце 1.5 при physicallyCorrectLights
  // давало едва половину альбедо, освещение от неба (HDRI) засвечивало тени почти
  // до уровня солнца (0.67), а заниженная экспозиция 0.72 темнила всё, что без
  // прямого солнца, — отсюда «тёмные текстуры» на стенах.
  const ambLight = new THREE.AmbientLight(0xfff8e8, 0.2);
  scene.add(ambLight);

  const sunLight = new THREE.DirectionalLight(0xfff4e0, SUN_INTENSITY);
  sunLight.position.set(14, 22, 10);
  sunLight.castShadow = true;
  sunLight.shadow.camera.left   = -26; sunLight.shadow.camera.right  =  26;
  sunLight.shadow.camera.top    =  26; sunLight.shadow.camera.bottom = -26;
  sunLight.shadow.camera.near   = 0.5; sunLight.shadow.camera.far    =  80;
  sunLight.shadow.bias          = -0.0003;
  sunLight.shadow.normalBias    = 0.02;
  _glApplyQuality(renderer, sunLight);   // размер карты теней и мягкость — по режиму
  scene.add(sunLight);
  // Заливка неба/земли — только пока нет HDRI (или если он не загрузился): с ним
  // рассеянный свет даёт само небо, и эта подсветка лишь высветляла тени.
  const hemiLight = new THREE.HemisphereLight(0x87ceeb, 0x5a8a3c, 1.8);
  scene.add(hemiLight);

  // ── Земля ─────────────────────────────────────
  const groundMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(140, 140, 1, 1),
    _makeGroundMat(),
  );
  groundMesh.rotation.x    = -Math.PI / 2;
  groundMesh.receiveShadow = true;
  scene.add(groundMesh);

  // ── Группа дома ───────────────────────────────
  const houseGroup = new THREE.Group();
  scene.add(houseGroup);

  // Группа для растительности (очищается при каждой перестройке)
  const vegGroup = new THREE.Group();
  scene.add(vegGroup);

  threeState = {
    renderer, scene, camera, controls,
    houseGroup, vegGroup, skyMesh, sunLight, ambLight, hemiLight, groundMesh,
    envMap: null, texCache: {},
    wallMeshes: [], deckMeshes: [], porchMeshes: [],
    stepMeshes: [], fenceMeshes: [], railingMeshes: [],
    currentSlot: targetSlotId,
    animId: null,
  };

  // Антураж (растительность) вызывается из buildScene3d
  // после того как размечены конструкции

  // ── Анимационный цикл ─────────────────────────
  const clock = new THREE.Clock();
  function animate() {
    threeState.animId = requestAnimationFrame(animate);
    const t = clock.getElapsedTime();
    threeState.controls.update();
    if (typeof _onAnimFrame === 'function') _onAnimFrame(t);
    // Подписи размеров — HTML поверх канваса, их позиции надо пересчитывать
    // каждый кадр, иначе они отстают от вращения камеры (editor3d.js).
    if (typeof e3dOnFrame === 'function') e3dOnFrame();
    // Контекст потерян — не рисуем. Флаг Three ставит лишь по событию, которое
    // приходит асинхронно, а кадр между потерей и событием компилирует шейдеры
    // на мёртвом контексте и падает (getProgramInfoLog → null.trim()).
    const r = threeState.renderer;
    if (r.getContext().isContextLost()) return;
    r.render(scene, camera);
  }
  animate();

  // Слой редактирования в 3D (выбор объектов, сетка, подписи) — слушатели
  // навешиваются на канвас рендерера один раз, он переезжает между шагами целиком.
  if (typeof e3dAttach === 'function') e3dAttach();

  buildScene3d();

  // Загружаем HDRI автоматически если файл существует
  _autoLoadHdri();

  // Рисуем без видеокарты — говорим, что режим упрощён и как это исправить.
  if (GL_GUARD.low) glBannerShow(targetSlot, 'software');

  setTimeout(() => {
    const h = document.getElementById('three-hint');
    if (h) { h.style.transition = 'opacity 1s'; h.style.opacity = '0'; }
  }, 4000);
}

// ══════════════════════════════════════════════
// HDRI: АВТОЗАГРУЗКА И КНОПКА РУЧНОЙ ЗАГРУЗКИ
// ══════════════════════════════════════════════

// Пытаемся загрузить assets/environment.hdr при старте
function _autoLoadHdri() {
  if (typeof THREE.RGBELoader === 'undefined') return;
  const loader = new THREE.RGBELoader();
  loader.setDataType(THREE.HalfFloatType);
  loader.load(
    ASSETS + 'environment.hdr',
    (texture) => _applyHdri(texture),
    undefined,
    () => { /* файл не найден — остаётся процедурное небо */ },
  );
}

function _applyHdri(texture) {
  if (!threeState) return;
  texture.mapping = THREE.EquirectangularReflectionMapping;
  const { scene, skyMesh, sunLight, ambLight, hemiLight, renderer } = threeState;

  const pmrem  = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envMap = pmrem.fromEquirectangular(texture).texture;
  pmrem.dispose();
  texture.dispose();

  scene.environment = envMap;
  scene.background  = envMap;
  skyMesh.visible   = false;
  sunLight.intensity = SUN_INTENSITY;
  ambLight.intensity = 0.0;
  if (hemiLight) hemiLight.intensity = 0.0;
  renderer.toneMappingExposure = SCENE_EXPOSURE;
  threeState.envMap  = envMap;

  // Перестраиваем дом — материалы получат envMap
  buildScene3d();
}

// Кнопка ручной загрузки HDRI — добавляется на шаге 10
function _injectHdriButton() {
  if (document.getElementById('hdri-btn')) return;
  const sh = document.querySelector('#screen-10 .sh');
  if (!sh) return;

  const row = document.createElement('div');
  row.style.cssText = 'margin-top:10px;display:flex;align-items:center;gap:10px;flex-wrap:wrap;';

  const btn = document.createElement('button');
  btn.id = 'hdri-btn';
  btn.innerHTML = '🌅 Загрузить HDRI';
  btn.style.cssText = 'font-size:12px;font-weight:600;padding:6px 14px;'
    + 'background:#e0e0e0;border:none;border-radius:8px;cursor:pointer;'
    + 'letter-spacing:.03em;transition:background .15s;';
  btn.onmouseenter = () => btn.style.background = '#ccc';
  btn.onmouseleave = () => btn.style.background = '#e0e0e0';

  const hint = document.createElement('span');
  hint.style.cssText = 'font-size:11px;color:#aaa;font-weight:300;';
  hint.textContent   = 'assets/environment.hdr · или выберите файл';

  const input = document.createElement('input');
  input.type    = 'file';
  input.accept  = '.hdr,.exr';
  input.style.display = 'none';
  input.addEventListener('change', (e) => {
    const file = e.target.files[0]; if (!file || !threeState) return;
    btn.innerHTML = '⏳ Загрузка…'; btn.disabled = true;

    const url   = URL.createObjectURL(file);
    const isExr = file.name.toLowerCase().endsWith('.exr');
    const Loader = isExr
      ? (typeof THREE.EXRLoader !== 'undefined' ? THREE.EXRLoader : null)
      : THREE.RGBELoader;
    if (!Loader) { btn.innerHTML = '⚠ Загрузчик не найден'; btn.disabled = false; return; }

    const loader = new Loader();
    if (!isExr) loader.setDataType(THREE.HalfFloatType);
    loader.load(url, (tex) => {
      URL.revokeObjectURL(url);
      _applyHdri(tex);
      btn.innerHTML = '✓ HDRI применён'; btn.disabled = false;
    }, undefined, () => {
      URL.revokeObjectURL(url);
      btn.innerHTML = '⚠ Ошибка'; btn.disabled = false;
    });
  });

  btn.addEventListener('click', () => input.click());
  row.appendChild(btn); row.appendChild(hint);
  sh.appendChild(row);  sh.appendChild(input);
}

// ══════════════════════════════════════════════
// МАТЕРИАЛЫ ДОМА (PBR с текстурами из assets/)
// ══════════════════════════════════════════════
function getHouseMats() {
  const env = threeState?.envMap || null;
  const eI  = env ? 1.0 : 0.0;

  // Стены — карты по выбранному материалу (штукатурка/кирпич/сайдинг). Текстуры через
  // _houseTexSet (новые имена *_01/_02); UV на меш — _applyBoxUV в buildHouseMeshes (fallback).
  const wall = new THREE.MeshStandardMaterial({
    color:           0xefe2c8,
    roughness:       0.85,
    metalness:       0.0,
    envMap:          env,
    envMapIntensity: eI * 0.7,
  });
  wall.normalScale  = new THREE.Vector2(0.5, 0.5);
  _assignHouseMatTex(wall, _houseTexSet('wall', (typeof S !== 'undefined' && S.wallMat) || 'white'));

  // Цоколь — бетон (однотонный) или камень (текстура).
  const base = new THREE.MeshStandardMaterial({
    color:           0x9a9a9a,
    roughness:       0.88,
    metalness:       0.04,
    envMap:          env,
    envMapIntensity: eI * 0.4,
  });
  _assignHouseMatTex(base, _houseTexSet('base', (typeof S !== 'undefined' && S.baseMat) || 'beige'));

  // Крыша — черепица / металл (зелёный/красный).
  const roof = new THREE.MeshStandardMaterial({
    color:           0xffffff,
    roughness:       0.80,
    metalness:       0.04,
    side:            THREE.DoubleSide,
    envMap:          env,
    envMapIntensity: eI * 0.6,
  });
  _assignHouseMatTex(roof, _houseTexSet('roof', (typeof S !== 'undefined' && S.roofMat) || 'tile'));

  // Стекло — тёмное с отражением, сквозь него плохо видно
  // MeshStandardMaterial надёжнее MeshPhysicalMaterial.transmission в r128
  const glass = new THREE.MeshStandardMaterial({
    color:           0x4a6878,  // тёмно-синеватый — имитирует тонированное стекло
    roughness:       0.04,
    metalness:       0.82,      // высокий metalness даёт отражение без transmission
    transparent:     true,
    opacity:         0.5,       // ~50% — менее прозрачное (скрывает отсутствие интерьера)
    side:            THREE.DoubleSide,
    envMap:          env,
    envMapIntensity: eI * 2.5,
    depthWrite:      false,     // избегаем z-fighting при прозрачности
  });

  // Рамы
  const frame = new THREE.MeshStandardMaterial({
    color:           0xf0f0ee,
    roughness:       0.28,
    metalness:       0.28,
    envMap:          env,
    envMapIntensity: eI * 1.0,
    polygonOffset:      true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits:  -1,
  });

  // Дверь
  const door = new THREE.MeshStandardMaterial({
    color:           0x5c3a1e,
    roughness:       0.72,
    metalness:       0.06,
    envMap:          env,
    envMapIntensity: eI * 0.5,
  });

  // Террасная доска ДПК
  const deck = new THREE.MeshStandardMaterial({
    color:           0xC8A96E,
    roughness:       0.72,
    metalness:       0.02,
    envMap:          env,
    envMapIntensity: eI * 0.3,
  });
  deck.map          = _loadTex('deck_diff.jpg', 1);
  deck.normalMap    = _loadNorm('deck_norm.jpg', 1);
  deck.roughnessMap = _loadData('deck_roug.jpg', 1);

  // Лаги, столбы, ступени
  const joist = new THREE.MeshStandardMaterial({ color: 0x666666, roughness: 0.85, metalness: 0.15, envMap: env, envMapIntensity: eI * 0.2 });
  const post  = new THREE.MeshStandardMaterial({ color: 0x555555, roughness: 0.80, metalness: 0.20, envMap: env, envMapIntensity: eI * 0.2 });
  const step  = new THREE.MeshStandardMaterial({ color: 0x999999, roughness: 0.80, metalness: 0.05, envMap: env, envMapIntensity: eI * 0.3 });

  // Земля в грядке (верхний слой почвы). Тёмно-коричневая, матовая.
  const soil  = new THREE.MeshStandardMaterial({ color: 0x3c2a18, roughness: 0.97, metalness: 0.0, envMap: env, envMapIntensity: eI * 0.1 });

  return { wall, base, roof, glass, frame, door, deck, joist, post, step, soil };
}

// ── Земля (процедурная текстура без тайлинга) ──
function _makeGroundMat() {
  return new THREE.MeshStandardMaterial({
    color:     0xffffff,
    roughness: 0.92,
    metalness: 0.0,
    map:         _generateGroundTex(),
    normalMap:   _generateGrassNormal(),
    normalScale: new THREE.Vector2(0.7, 0.7),
  });
}

function _generateGroundTex() {
  const sz = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = sz;
  const ctx = c.getContext('2d');

  // Базовый зелёный (приглушённый)
  ctx.fillStyle = '#2e4a22';
  ctx.fillRect(0, 0, sz, sz);

  // Крупные пятна — эллиптические, органичные формы
  for (let i = 0; i < 60; i++) {
    const x = Math.random() * sz, y = Math.random() * sz;
    const r = 40 + Math.random() * 160;
    const hue = 80 + Math.random() * 40 | 0;
    const sat = 18 + Math.random() * 22 | 0;
    const lt  = 14 + Math.random() * 18 | 0;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.random() * Math.PI);
    ctx.scale(1, 0.4 + Math.random() * 0.8);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, `hsla(${hue},${sat}%,${lt}%,0.40)`);
    g.addColorStop(0.6, `hsla(${hue},${sat}%,${lt}%,0.15)`);
    g.addColorStop(1, 'hsla(100,20%,16%,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  // Средние пятна — тоже эллиптические
  for (let i = 0; i < 150; i++) {
    const x = Math.random() * sz, y = Math.random() * sz;
    const r = 6 + Math.random() * 28;
    const hue = 70 + Math.random() * 50 | 0;
    const lt  = 12 + Math.random() * 22 | 0;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.random() * Math.PI);
    ctx.scale(1, 0.5 + Math.random());
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, `hsla(${hue},24%,${lt}%,0.28)`);
    g.addColorStop(1, 'hsla(90,20%,14%,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  // Мелкая фактура (точки — округлость не заметна)
  for (let i = 0; i < 500; i++) {
    const x = Math.random() * sz, y = Math.random() * sz;
    const r = 1 + Math.random() * 4;
    const hue = 65 + Math.random() * 55 | 0;
    const lt  = 12 + Math.random() * 22 | 0;
    ctx.fillStyle = `hsla(${hue},22%,${lt}%,0.20)`;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.encoding = THREE.sRGBEncoding;
  return tex;
}

function _generateGrassNormal() {
  const sz = 512;
  const c = document.createElement('canvas');
  c.width = c.height = sz;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(sz, sz);
  const d = img.data;

  // Базовая нормаль — вертикаль (128, 128, 255)
  for (let i = 0; i < d.length; i += 4) {
    d[i] = 128; d[i+1] = 128; d[i+2] = 255; d[i+3] = 255;
  }

  // Травинки — короткие направленные штрихи
  for (let i = 0; i < 60000; i++) {
    const bx = Math.random() * sz | 0;
    const by = Math.random() * sz | 0;
    const angle = -Math.PI/2 + (Math.random() - 0.5) * 1.4;
    const strength = 18 + Math.random() * 35;
    const len = 2 + Math.random() * 7 | 0;
    const dx = Math.cos(angle), dy = Math.sin(angle);

    for (let t = 0; t < len; t++) {
      const px = (bx + dx * t) | 0;
      const py = (by + dy * t) | 0;
      if (px < 0 || px >= sz || py < 0 || py >= sz) continue;
      const idx = (py * sz + px) * 4;
      const fade = 1 - t / len;
      d[idx]     = Math.max(0, Math.min(255, 128 + dx * strength * fade));
      d[idx + 1] = Math.max(0, Math.min(255, 128 + dy * strength * fade));
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(14, 14);
  return tex;
}

// ══════════════════════════════════════════════
// КУБИЧЕСКАЯ UV-ПРОЕКЦИЯ (CPU)
// Вычисляет UV-координаты из позиций вершин меша
// и записывает их в geometry.attributes.uv.
// Вызывается ПОСЛЕ создания меша, перед добавлением в сцену.
// tileSize — размер одного тайла в метрах.
// ══════════════════════════════════════════════
function _applyBoxUV(mesh, tileSize, groupOffset) {
  // UV из локальных координат меша + смещение его группы.
  // groupOffset = {x,y,z} — position группы-родителя (и её родителя, если есть).
  // Это даёт непрерывный тайлинг между соседними секциями стен.
  const geo = mesh.geometry;
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  if (!pos) return;

  const go = groupOffset || { x: 0, y: 0, z: 0 };
  // Полный offset: позиция меша в группе + позиция группы
  const ox = mesh.position.x + go.x;
  const oy = mesh.position.y + go.y;
  const oz = mesh.position.z + go.z;

  const uv = new Float32Array(pos.count * 2);
  const vP = new THREE.Vector3(), vN = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    vP.fromBufferAttribute(pos, i);
    const wx = vP.x + ox, wy = vP.y + oy, wz = vP.z + oz;

    if (nor) { vN.fromBufferAttribute(nor, i); }
    else      { vN.set(0, 1, 0); }

    const ax = Math.abs(vN.x), ay = Math.abs(vN.y), az = Math.abs(vN.z);
    let u, v;
    if (ay >= ax && ay >= az) { u = wx / tileSize; v = wz / tileSize; }  // горизонталь XZ
    else if (ax >= az)         { u = wz / tileSize; v = wy / tileSize; }  // нормаль X → ZY
    else                       { u = wx / tileSize; v = wy / tileSize; }  // нормаль Z → XY

    uv[i * 2]     = u;
    uv[i * 2 + 1] = v;
  }

  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.attributes.uv.needsUpdate = true;
  ['map', 'normalMap', 'roughnessMap'].forEach(slot => {
    const tex = mesh.material[slot];
    if (tex) { tex.repeat.set(1, 1); tex.needsUpdate = true; }
  });
}

// Ребро кубической UV-проекции (метров) — ЕДИНОЕ для дома: текстура повторяется
// ровно раз в метр, поэтому масштаб рисунка одинаков у стен, цоколя и крыши.
const UV_TILE = 1.0;

// Тайл deck-текстур считается от ШИРИНЫ ДОСКИ (TODO.md, этап 1 п.9): в текстуре
// ровно DECK_BOARDS_PER_TILE досок на тайл, значит тайл = ширина доски × их число.
// Замер по assets/deck_diff.jpg: 10 грувов на 1024 px, шаг 113 px → 9 досок на тайл.
// Тем же числом досок считаются и текстуры товаров — других данных о шаге у нас нет.
const DECK_BOARDS_PER_TILE = 9;
const DECK_BOARD_W = 0.15;   // доска настила: терраса, крыльцо, проступи, дорожки, грядки
const SIDE_BOARD_W = 0.17;   // доска зашивки: юбка террасы, щёки лестницы, подступенки
const DECK_TILE = DECK_BOARD_W * DECK_BOARDS_PER_TILE;          // 1.35 м
const TERRACE_SIDE_TILE = SIDE_BOARD_W * DECK_BOARDS_PER_TILE;  // 1.53 м

// ── ФАЗА ШВА В ТЕКСТУРЕ ──
// Где в картинке проходят грувы (стыки досок). Нужна полуступени: её ширина — ровно
// одна доска текстуры, и шов должен ложиться на её КРОМКИ, а не поперёк середины
// (требование продукта 2026-09-01). У разных текстур товара шов стоит по-своему,
// поэтому фазу меряем по самой картинке: складываем яркость строк, попадающих в один
// и тот же остаток по шагу доски, и берём самый тёмный остаток — это и есть грув.
// Возвращает сдвиг в долях ТАЙЛА (0 … 1/9) либо null, если картинка ещё не загружена
// или холст «протух» (текстура с чужого домена без CORS).
const _groovePhase = new WeakMap();
function _texGroovePhase(tex) {
  if (!tex || !tex.image || !tex.image.width || !tex.image.height) return null;
  if (_groovePhase.has(tex)) return _groovePhase.get(tex);
  const period = 1 / DECK_BOARDS_PER_TILE;
  let phase = null;
  try {
    const img = tex.image;
    const H = Math.min(img.height, 512), W = Math.min(img.width, 128);
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, W, H);
    const data = ctx.getImageData(0, 0, W, H).data;
    const rows = new Float32Array(H);
    for (let y = 0; y < H; y++) {
      let s = 0;
      for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; s += data[i] + data[i + 1] + data[i + 2]; }
      rows[y] = s / (W * 3);
    }
    const step = H / DECK_BOARDS_PER_TILE;          // шаг доски в пикселях
    let best = Infinity, bestY = 0;
    for (let k = 0; k < Math.round(step); k++) {
      let s = 0, n = 0;
      for (let y = k; y < H; y += step) { s += rows[Math.min(H - 1, Math.round(y))]; n++; }
      if (n && s / n < best) { best = s / n; bestY = k; }
    }
    // Строка bestY — грув. В координатах текстуры v растёт снизу вверх (flipY).
    const vImg = bestY / H;
    const vTex = tex.flipY === false ? vImg : (1 - vImg);
    phase = ((vTex % period) + period) % period;
  } catch (e) {
    phase = 0;                                       // читать картинку нельзя — шов «как есть»
  }
  _groovePhase.set(tex, phase);
  return phase;
}

// СРЕДНИЙ ЦВЕТ ТЕКСТУРЫ. Нужен крышкам столбов ограждения: у них карт нет (правило
// продукта), и цвет раньше брался по НАЗВАНИЮ цвета из карточки товара — он часто не
// совпадал с самой текстурой (жалоба 2026-09-01). Среднее по картинке всегда совпадает.
// Возвращает hex-число либо null, если картинка ещё не загружена или холст «протух»
// (текстура с чужого домена без CORS).
const _texAvgColor = new WeakMap();
function _texAverageColor(tex) {
  if (!tex || !tex.image || !tex.image.width || !tex.image.height) return null;
  if (_texAvgColor.has(tex)) return _texAvgColor.get(tex);
  let hex = null;
  try {
    const img = tex.image;
    const W = Math.min(img.width, 64), H = Math.min(img.height, 64);
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, W, H);
    const d = ctx.getImageData(0, 0, W, H).data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
    if (!n) return null;
    // Картинка в sRGB, и hex отдаём тоже в sRGB: в линейный цвет материала его
    // переводит color-management.js при color.set(hex).
    const ch = v => Math.min(255, Math.round(v / n));
    hex = (ch(r) << 16) | (ch(g) << 8) | ch(b);
  } catch (e) {
    hex = null;                                   // холст с чужого домена — не читается
  }
  _texAvgColor.set(tex, hex);
  return hex;
}

// Кубическая deck-UV проекция с ориентацией досок вдоль нужной оси.
// Текстура: грувы (стыки досок) — горизонтальные линии (const V). После _applyBoxUV
// верхняя грань даёт u=X, v=Z → доски тянутся ВДОЛЬ X (по умолчанию).
//   plankAlongX = true  → доски вдоль X (без поворота);
//   plankAlongX = false → доски вдоль Z (поворот верхней грани на 90°).
// Боковые грани всегда дают горизонтальные грувы (имитация дощатой обшивки юбки).
// uvOffset — необязательное смещение проекции (как groupOffset у _applyBoxUV):
// им можно «переехать» с мировой сетки на локальную привязку. Нужно ступеням:
// см. проступи в buildSteps3d, где шов доски ставится по середине проступи.
function _applyDeckUV(mesh, plankAlongX, uvOffset) {
  _applyBoxUV(mesh, DECK_TILE, uvOffset);
  if (!plankAlongX) _rotateBoxTopUV90(mesh.geometry);
}

// UV-проекция ВДОЛЬ ЗАДАННОЙ ОСИ — для линейных элементов, у которых доска идёт
// вдоль самого элемента: столбы и балясины ограждения (ось вверх), перила и нижняя
// планка (ось вдоль пролёта), перила лестницы (ось по скату). Кубическая проекция
// для них не годится: она всегда кладёт доски горизонтально и по мировым осям, из-за
// чего у столбов рисунок ложился поперёк, а у наклонных перил — под углом к брусу.
//   u = P·dir      — вдоль элемента (в текстуре доска вытянута по U);
//   v = P·(n × dir) — поперёк, по плоскости грани (шаг досок = tile / 9).
// Ось dir не обязана совпадать с мировой: годится любое направление.
function _applyAxisUV(mesh, dir, tile) {
  const geo = mesh.geometry;
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  if (!pos) return;
  const T = tile || DECK_TILE;
  const d = new THREE.Vector3(dir.x, dir.y, dir.z);
  if (d.lengthSq() < 1e-12) return;
  d.normalize();
  // Запасная ось для торцов (нормаль параллельна dir → n × dir вырождается).
  const fb = Math.abs(d.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const uv = new Float32Array(pos.count * 2);
  const vP = new THREE.Vector3(), vN = new THREE.Vector3(), vV = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    vP.fromBufferAttribute(pos, i);
    if (nor) vN.fromBufferAttribute(nor, i); else vN.copy(fb);
    vV.crossVectors(vN, d);
    if (vV.lengthSq() < 1e-8) vV.crossVectors(fb, d);
    vV.normalize();
    uv[i * 2]     = vP.dot(d) / T;
    uv[i * 2 + 1] = vP.dot(vV) / T;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.attributes.uv.needsUpdate = true;
  ['map', 'normalMap', 'roughnessMap'].forEach(slot => {
    const tex = mesh.material && mesh.material[slot];
    if (tex) { tex.repeat.set(1, 1); tex.needsUpdate = true; }
  });
}

// Накладывает реальные PBR-текстуры товара (из каталога API, ProductResource.textures)
// на deck-материал — то есть на террасы, дорожки и борта грядок. Текстуры
// бесшовные → RepeatWrapping; тайлинг задаётся UV-проекцией (_applyBoxUV, мир/DECK_TILE),
// поэтому repeat остаётся (1,1). Вызывается ДО построения deck-мешей (порядок в buildScene3d).
function _applyDeckProductTextures(M, textures) {
  if (!textures || !M || !M.deck) return false;
  let applied = false;
  const set = (tex, slot, srgb) => {
    if (!tex) return;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    if (srgb) tex.encoding = THREE.sRGBEncoding;
    tex.needsUpdate = true;
    M.deck[slot] = tex;
    applied = true;
  };
  set(textures.textures_dpc_diffusion, 'map', true);
  set(textures.textures_dpc_normal, 'normalMap', false);
  set(textures.textures_dpc_roughness, 'roughnessMap', false);
  if (applied) {
    M.deck.color.set(0xffffff); // не подкрашиваем поверх реальной текстуры
    M.deck.needsUpdate = true;
    // Шов в текстуре товара стоит по-своему — переставляем полуступени по нему.
    if (typeof _syncNosingPhase === 'function') _syncNosingPhase();
  }
  return applied; // false → у товара нет PBR-текстур (напр. мебель), деке не трогаем
}

// Деко-элементы, у каждого свой материал настила (S.elementMat[el]): терраса у бассейна
// и причал берут те же карточки каталога, что терраса, но доска у них может быть своя.
const DECK_ELEMENTS = ['terrace', 'steps', 'paths', 'beds', 'pool_terrace'];

// Материал настила для конкретного элемента: дефолтный baseDeck, либо его клон с
// текстурами товара / цветом из S.elementMat[el]. Клон попадёт в меш и будет
// освобождён clearGroup при следующей пересборке.
// Элементы, которые до выбора товара рендерятся УСЛОВНЫМ серым, а не дефолтной
// текстурой доски (TODO.md, этап 1 п.6): терраса, ступени, ограждение и перила
// (перила берут материал ограждения). Цвет — тот же, что у полотна условного
// забора: он читается как «черновик», а не как готовый материал.
// Пока товар не выбран — условный (серый) вид, а не дефолтная доска: терраса,
// ступени, ограждение, терраса у бассейна (TODO пп.3, 4) и дорожки (2026-09-01).
// Грядки в список не входят — там прежний вид.
const SCHEMATIC_UNTIL_PRODUCT = new Set(['terrace', 'steps', 'railing', 'pool_terrace', 'paths']);
function _schematicDeckMat() {
  const c = (typeof FENCE_SCHEMATIC_COLOR !== 'undefined') ? FENCE_SCHEMATIC_COLOR : 0xb0a89c;
  return new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, metalness: 0.05 });
}

// Элементы, которые до выбора СВОЕГО товара берут материал ТЕРРАСЫ (правка
// 2026-08-30): ступени — часть той же конструкции, и по умолчанию они должны быть
// из той же доски. Ограждение сюда НЕ входит: там наследование отменено намеренно
// (TODO п.3) — перила выглядели бы отделанными без выбора товара.
const INHERIT_TERRACE_MAT = new Set(['steps']);

// Материал элемента: свой выбранный товар, иначе материал террасы (для элементов
// из INHERIT_TERRACE_MAT), иначе условный серый вид.
function _resolveDeckMat(baseDeck, el) {
  const em = (typeof S !== 'undefined' && S.elementMat) ? S.elementMat[el] : null;
  if (!em && INHERIT_TERRACE_MAT.has(el)) {
    const t = (typeof S !== 'undefined' && S.elementMat) ? S.elementMat.terrace : null;
    if (t) return _resolveDeckMat(baseDeck, 'terrace');
  }
  if (!em) return SCHEMATIC_UNTIL_PRODUCT.has(el) ? _schematicDeckMat() : baseDeck;
  const m = baseDeck.clone();
  if (em.textures && _applyDeckProductTextures({ deck: m }, em.textures)) return m;
  if (em.color) { m.color.set(em.color); return m; }
  m.dispose();
  // Товар выбран, но ни текстур, ни цвета у него нет — условный вид тоже не годится
  // (пользователь уже сделал выбор), берём дефолтную доску.
  return baseDeck;
}

// ══════════════════════════════════════════════
// МАТЕРИАЛЫ ДОМА (выбор на шаге «Параметры дома»)
// ══════════════════════════════════════════════
// Тайлы материалов дома — тоже 1 м (единое ребро UV_TILE). Крыша использует
// проекцию по скату (_applyRoofUV), шаг тот же.
const HOUSE_ROOF_TILE  = UV_TILE;
const HOUSE_WALL_TILE  = UV_TILE;
const HOUSE_BASE_TILE  = UV_TILE;
const TERRACE_MIN_H = 0.15;   // минимальная высота настила террасы, м (TODO.md, этап 1 п.2)
// Палитра дома (стены/фундамент/рамы) — те же значения, что в HOUSE_COLORS (state.js).
const HOUSE_PALETTE = {
  white:    { c: 0xffffff },
  beige:    { c: 0xc7ba95 },
  gray:     { c: 0x7e7e7e },
  brown:    { c: 0x61564d },
  darkgray: { c: 0x1d2630 },
};

// Текстурный набор для материала дома: {color, map, normalMap, roughnessMap}.
// Для однотонных (штукатурка/бетон) карты = null. repeat=1 — тайлинг задаётся
// мировым UV (_applyWorldBoxUV).
function _houseTexSet(kind, variant) {
  const D = {
    roof: {
      tile:        { c: 0xffffff, d: 'roof_diff_01', n: 'roof_norm_01', r: 'roof_roug_01' },
      metal_green: { c: 0xffffff, d: 'roof_diff_02', n: 'roof_norm_02', r: 'roof_roug_02' },
      metal_red:   { c: 0xffffff, d: 'roof_diff_03', n: 'roof_norm_03', r: 'roof_roug_03' },
    },
    // Стены, фундамент и рамы — ОДНА палитра из пяти цветов (TODO.md, этап 1 п.10).
    // Дублируется в HOUSE_COLORS (state.js), откуда рисуются образцы в UI; менять
    // синхронно. Текстур ни у одной из трёх групп нет — только цвет.
    wall:  HOUSE_PALETTE,
    base:  HOUSE_PALETTE,
    frame: HOUSE_PALETTE,
  };
  const grp = D[kind] || {};
  const e = grp[variant] || grp[Object.keys(grp)[0]] || { c: 0xffffff };
  return {
    color:        e.c,
    map:          e.d ? _loadTex(e.d + '.jpg', 1) : null,
    normalMap:    e.n ? _loadNorm(e.n + '.jpg', 1) : null,
    roughnessMap: e.r ? _loadData(e.r + '.jpg', 1) : null,
  };
}

// Присваивает материалу цвет+карты из texSet (без UV — для getHouseMats/fallback,
// где UV ставит _applyBoxUV на меше).
function _assignHouseMatTex(m, tex) {
  if (!m) return;
  m.color.set(tex.color);
  m.map = tex.map || null;
  m.normalMap = tex.normalMap || null;
  m.roughnessMap = tex.roughnessMap || null;
  m.needsUpdate = true;
}

// Мировой box-UV: проекция по доминантной оси нормали в МИРОВЫХ координатах (через
// matrixWorld) → тайлинг корректен на трансформированных/масштабированных мешах дома.
// Клонирует геометрию (она может быть общей у GLB-инстансов).
function _applyWorldBoxUV(mesh, tileSize) {
  mesh.updateWorldMatrix(true, false);
  const geo = mesh.geometry = mesh.geometry.clone();
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  if (!pos) return;
  const mw = mesh.matrixWorld;
  const nmat = new THREE.Matrix3().getNormalMatrix(mw);
  const uv = new Float32Array(pos.count * 2);
  const vP = new THREE.Vector3(), vN = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    vP.fromBufferAttribute(pos, i).applyMatrix4(mw);
    if (nor) { vN.fromBufferAttribute(nor, i).applyMatrix3(nmat).normalize(); } else vN.set(0, 1, 0);
    const ax = Math.abs(vN.x), ay = Math.abs(vN.y), az = Math.abs(vN.z);
    let u, v;
    if (ay >= ax && ay >= az) { u = vP.x / tileSize; v = vP.z / tileSize; }
    else if (ax >= az)        { u = vP.z / tileSize; v = vP.y / tileSize; }
    else                      { u = vP.x / tileSize; v = vP.y / tileSize; }
    uv[i * 2] = u; uv[i * 2 + 1] = v;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.attributes.uv.needsUpdate = true;
}

// UV крыши: на КАЖДОМ скате текстура ориентируется одинаково — V идёт вдоль линии
// СПУСКА ската (от конька к свесу), U — поперёк (вдоль конька/свеса). Тогда
// вертикальные полосы текстуры (металл — постоянный U) идут сверху вниз по скату на
// всех скатах одинаково; ряды черепицы (постоянный V) идут горизонтально вдоль свеса.
// Геометрию де-индексируем (toNonIndexed), чтобы у каждого треугольника был свой UV,
// нормаль грани берём из позиций (не из сглаженных вершинных нормалей).
function _applyRoofUV(mesh, tileSize) {
  mesh.updateWorldMatrix(true, false);
  let geo = mesh.geometry.clone();
  if (geo.index) geo = geo.toNonIndexed();
  const pos = geo.attributes.position;
  if (!pos) { mesh.geometry = geo; return; }
  const mw = mesh.matrixWorld, t = new THREE.Vector3(), wp = [];
  for (let i = 0; i < pos.count; i++) { t.fromBufferAttribute(pos, i).applyMatrix4(mw); wp.push(t.clone()); }
  const uv = new Float32Array(pos.count * 2);
  const UPNEG = new THREE.Vector3(0, -1, 0);
  const N = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  const down = new THREE.Vector3(), ridge = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    const a = wp[i], b = wp[i + 1], c = wp[i + 2];
    e1.subVectors(b, a); e2.subVectors(c, a);
    N.crossVectors(e1, e2).normalize();
    if (N.y < 0) N.negate();
    down.copy(UPNEG).addScaledVector(N, -UPNEG.dot(N));        // проекция -Y на плоскость ската
    if (down.lengthSq() < 1e-8) down.set(0, 0, 1); else down.normalize();
    ridge.crossVectors(N, down).normalize();                  // поперёк ската (вдоль конька)
    for (let k = 0; k < 3; k++) {
      const p = wp[i + k];
      uv[(i + k) * 2]     = p.dot(ridge) / tileSize;
      uv[(i + k) * 2 + 1] = p.dot(down)  / tileSize;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.attributes.uv.needsUpdate = true;
  mesh.geometry = geo;
}

function _applyHouseTexSet(mesh, tex, tileSize, uvFn) {
  const m = mesh.material; if (!m) return;
  m.color.set(tex.color);
  if (tex.map) {
    m.map = tex.map; m.normalMap = tex.normalMap || null; m.roughnessMap = tex.roughnessMap || null;
    (uvFn || _applyWorldBoxUV)(mesh, tileSize);
  } else {
    m.map = null; m.normalMap = null; m.roughnessMap = null;
  }
  m.needsUpdate = true;
}

// Накладывает выбранные материалы дома на меши по имени материала (mat_roof/mat_wall/
// mat_base) и красит деревянные части (рамы/двери) в коричневый. Вызывать после сборки
// дома, ДО постройки террасы (чтобы не задеть deck-меши — у них нет mat_* имён).
function _applyHouseMaterials(parent) {
  if (!parent) return;
  const roofT = _houseTexSet('roof', (typeof S !== 'undefined' && S.roofMat) || 'tile');
  const wallT = _houseTexSet('wall', (typeof S !== 'undefined' && S.wallMat) || 'white');
  const baseT = _houseTexSet('base', (typeof S !== 'undefined' && S.baseMat) || 'beige');
  const frameC = _houseTexSet('frame', (typeof S !== 'undefined' && S.frameMat) || 'brown').color;
  parent.traverse(o => {
    if (!o.isMesh || !o.material || Array.isArray(o.material)) return;
    const nm = o.material.name || '';
    if      (nm === 'mat_roof') {
      _applyHouseTexSet(o, roofT, HOUSE_ROOF_TILE, _applyRoofUV);
      // Крыша смотрит вверх → ловит максимум неба через scene.environment (IBL).
      // При envMapIntensity=1 текстура разбеливалась; снижаем до 0.25.
      o.material.envMapIntensity = 0.25;
      o.material.needsUpdate = true;
    }
    else if (nm === 'mat_wall') _applyHouseTexSet(o, wallT, HOUSE_WALL_TILE);
    else if (nm === 'mat_base') _applyHouseTexSet(o, baseT, HOUSE_BASE_TILE);
    else if (nm === 'mat_reveal') {
      // Простенки окон (заполнение над/под окном) — белый матовый материал.
      o.material.color.set(0xf2f2f0);
      o.material.map = null; o.material.normalMap = null; o.material.roughnessMap = null;
      o.material.metalness = 0.0; o.material.roughness = 0.9;
      o.material.needsUpdate = true;
    } else if (nm === 'mat_metal') {
      // Водостоки + труба — единый металл.
      o.material.color.set(0x66666b);
      o.material.map = null;
      o.material.metalness = 0.85; o.material.roughness = 0.30;
      o.material.needsUpdate = true;
    } else if (nm === 'mat_glass') {
      // Стекло: меньше прозрачности (~50%).
      o.material.transparent = true;
      o.material.opacity = 0.5;
      o.material.needsUpdate = true;
    } else if (nm === 'mat_curtain') {
      // Шторы — белая матовая ткань с картой нормалей (складки).
      o.material.color.set(0xffffff);
      o.material.map = null;
      o.material.normalMap = _loadNorm('curtain_norm.jpg', 1);
      o.material.metalness = 0.0;
      o.material.roughness = 0.9;
      o.material.needsUpdate = true;
    } else if (nm === 'mat_door' || nm.indexOf('mat_frame') === 0) {
      // Рамы окон и полотна дверей — матовый цвет из «Материала рам» (S.frameMat).
      o.material.color.set(frameC);
      o.material.metalness = 0.0;
      o.material.roughness = 0.65;
      o.material.map = null;
      o.material.needsUpdate = true;
    }
  });
}

// ══════════════════════════════════════════════
// ПРОЦЕДУРНОЕ НЕБО (пока нет HDRI)
// ══════════════════════════════════════════════
function _buildProceduralSky() {
  const geo = new THREE.SphereGeometry(80, 32, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: {
      skyTop:   { value: new THREE.Color(0.14, 0.36, 0.78) },
      skyHoriz: { value: new THREE.Color(0.56, 0.74, 0.92) },
      sunDir:   { value: new THREE.Vector3(0.62, 0.68, 0.39).normalize() },
      sunColor: { value: new THREE.Color(1.0, 0.92, 0.72) },
    },
    vertexShader: `
      varying vec3 vPos;
      void main() { vPos = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }
    `,
    fragmentShader: `
      uniform vec3 skyTop, skyHoriz, sunDir, sunColor;
      varying vec3 vPos;
      void main() {
        float e    = clamp(vPos.y, 0.0, 1.0);
        vec3  sky  = mix(skyHoriz, skyTop, pow(e, 0.5));
        float sd   = max(0.0, dot(vPos, sunDir));
        float halo = pow(sd, 80.0) * 1.2 + pow(sd, 10.0) * 0.14;
        sky += sunColor * halo;
        sky  = mix(sky * 1.18, sky, smoothstep(0.0, 0.08, e));
        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

// ══════════════════════════════════════════════
// MAIN SCENE BUILDER
// ══════════════════════════════════════════════
function buildScene3d() {
  if (!threeState || typeof THREE === 'undefined') return;
  const { houseGroup, vegGroup, controls } = threeState;

  clearGroup(houseGroup, true);   // диспозим материалы, мы их и создаём
  if (vegGroup) clearGroup(vegGroup, false);   // материалы общие с GLB-источником
  threeState.wallMeshes    = [];
  threeState.deckMeshes    = [];
  threeState.nosingMeshes  = [];      // полуступени: им доводится фаза шва текстуры
  threeState.railCapMats   = [];      // крышки столбов: им доводится цвет по текстуре
  threeState.porchMeshes   = [];
  threeState.stepMeshes    = [];
  threeState.fenceMeshes   = [];
  threeState.fenceGateObjs = [];      // калитка (створка и т. п.): рамка и захват в редакторе
  threeState.railingMeshes = [];
  threeState.bedMeshes     = [];
  threeState.furnitureMeshes = [];    // садовая мебель (GLB по точкам S.furniture)
  threeState.facadeSegs    = [];      // элементы фасада (segId) — соберём после сборки дома
  threeState.facadePillars = [];      // угловые столбы (facadePillar) — отделка «под ближайшую вставку»
  threeState._facadePanelMat = null;  // материал панелей уже диспознут clearGroup'ом выше

  const M = getHouseMats();

  // Базовый deck-материал. Деко-элементы (терраса/ступени/дорожки/грядки/бассейн/
  // причал) красятся НЕЗАВИСИМО: перед сборкой каждого M.deck подменяется на его
  // материал из S.elementMat (см. _resolveDeckMat). Базовый используется как дефолт.
  const _baseDeck = M.deck;

  // Цвет активного образца для крыльца. Деко-элементы красятся per-element ниже;
  // фасад — per-segment через _applyFacadeSelection (S.elementMat.facade + S.wallZones).
  if (S.activeSample && S.activeSample.color) {
    const sec   = getActive()[S.curSec];
    const secId = sec ? sec.id : '';
    if (secId === 'porch') M.step.color.set(S.activeSample.color);
  }

  // «Пустой участок»: единая проверка isEmptyLot (state.js). Десктоп хранит
  // 'no_house', легаси — строку; раньше сравнение только со строкой ломало режим
  // (при 'no_house' рисовался процедурный fallback-дом).
  const isNoHouse = isEmptyLot();
  // Параметры собираем через dCollectParams (nav-desktop.js) — поддерживает per-floor массивы.
  // Если она недоступна (например, мобильная версия) — fallback на legacy DOM-id'и.
  const collected = (typeof dCollectParams === 'function')
    ? dCollectParams()
    : {
        area:   parseFloat(document.getElementById('v-area')?.value  || 80),
        floorH: parseFloat(document.getElementById('v-floor')?.value || 300),
        baseH:  parseFloat(document.getElementById('v-found')?.value || 80),
        floorAreas: [],
        floorHs: [],
      };
  const areaRaw  = collected.area;
  const floorRaw = collected.floorH;
  const foundRaw = collected.baseH;
  // Верхняя граница — та же, что у полей площади в дескрипторах (250 м², правка
  // 2026-10-16). Раньше здесь стояло 140: при большей площади 3D строилось на 140, а
  // контур на плане — по значению поля, и они расходились.
  const area   = Math.min(HOUSE_AREA_MAX, Math.max(40, areaRaw));
  const wallH  = Math.min(3.6, Math.max(2.4, floorRaw / 100));
  const foundH = Math.min(1.2, Math.max(0.5, foundRaw / 100));
  const RATIO  = 1.6, wt = 0.2;
  let houseW = Math.sqrt(area / RATIO);
  let houseL = houseW * RATIO;
  const wh     = wallH;
  const bh     = foundH;
  // Уровень настила террасы: настраивается пользователем (S.terraceH, TODO.md → ТЕРРАСА)
  // в пределах 0.10 м … высота фундамента; без дома — прежние 0.35 м. По этому уровню
  // строятся настил, ограждение, навес, ступени и посадка мебели.
  const terraceLevel = isNoHouse ? 0.35
    : Math.min(bh, Math.max(TERRACE_MIN_H, (typeof S.terraceH === 'number') ? S.terraceH : bh));

  // Если дескриптор уже загружен — переопределяем houseL/houseW реальными
  // размерами bbox полигона (для крестообразных, T-, L-, П-форм). Также
  // сохраняем bbox.minX/minZ для корректного маппинга канвас→мир.
  // Полигон считается ОДИН РАЗ на сборку и кэшируется в _housePoly — все
  // билдеры (доски/ступени/перила/навесы) берут его отсюда, а не пересчитывают
  // с чтением v-area из DOM (раньше — до 5 повторных вычислений за сборку,
  // причём с НЕклампованной площадью — мог разойтись с реально построенным домом).
  _houseBboxMinX = 0;
  _houseBboxMinZ = 0;
  _housePoly = null;
  if (!isNoHouse && typeof HouseBuilder !== 'undefined'
      && typeof HouseBuilder.getHouseFloorPolygon === 'function'
      && _houseCache.desc) {
    const poly = HouseBuilder.getHouseFloorPolygon(_houseCache.desc, { area });
    _housePoly = poly || null;
    if (poly && poly.bbox) {
      houseL = poly.bbox.maxX - poly.bbox.minX;
      houseW = poly.bbox.maxZ - poly.bbox.minZ;
      _houseBboxMinX = poly.bbox.minX;
      _houseBboxMinZ = poly.bbox.minZ;
    }
  }
  // Габариты публикуем до построения геометрии: ими же считает план↔мир, и
  // редактору они нужны уже в момент открытия раздела — раньше сцены.
  if (typeof setHouseSize === 'function') setHouseSize(houseL, houseW);

  // usingHouseBuilder вычисляется выше блока if(!isNoHouse), чтобы быть видимым
  // ниже (где порчевая логика решает, рисовать ли процедурное крыльцо).
  const usingHouseBuilder = !isNoHouse && (typeof HouseBuilder !== 'undefined' && _houseCache.desc && _houseCache.modules);
  if (!isNoHouse) {
    // Используем модульную сборку по дескриптору, если он загружен (см. ensureHouseLoaded).
    // Если ещё нет — fallback на старый процедурный билдер (timeout пока async).
    if (usingHouseBuilder) {
      // Pad дома и pad крыльца HouseBuilder строит САМ — по реальному bbox outline.
      // Крыльцо строится ТОЛЬКО когда пользователь явно настроил его в UI (sidebar
      // → Крыльцо → Готово). Toggle'ы «Навес» / «Перила» — из canvas-редактора крыльца.
      // Крыльцо HouseBuilder отключено — порч строит процедурный buildPorch3d ниже,
      // по нарисованному пользователем прямоугольнику (свободное размещение).
      HouseBuilder.buildHouseFromDescriptor(
        houseGroup,
        _houseCache.desc,
        _houseCache.modules,
        {
          area,
          floorH:     floorRaw,
          baseH:      foundRaw,
          floorAreas: collected.floorAreas,
          floorHs:    collected.floorHs,
        },
        // controls передаём ТОЛЬКО пока пользователь не трогал камеру: сборщик дома
        // сам центрирует вид по bbox, и на каждой пересборке это сбивало ракурс.
        { controls: threeState.camTouched ? null : controls, porchEnabled: false }
      );
    } else {
      // Дескриптор ещё не загружен — рисуем процедурный fallback и запускаем загрузку.
      buildHouseMeshes(houseGroup, M, houseL, houseW, wh, bh, wt);
      if (typeof HouseBuilder !== 'undefined') {
        // Async-loader, после успеха сцена будет перестроена через rebuildHouseAsync.
        rebuildHouseAsync();
      }
      // Pad под процедурным домом (старый fallback) — по houseL/houseW.
      const padW = houseL + 0.6, padD = houseW + 0.6, padH = 0.05;
      const padGeo = new THREE.BoxGeometry(padW, padH, padD);
      const padMat = new THREE.MeshStandardMaterial({
        color: (typeof HouseBuilder !== 'undefined' && HouseBuilder.PAD_COLOR) || 0x585858,
        roughness: 0.95, metalness: 0.0 });
      const padMesh = new THREE.Mesh(padGeo, padMat);
      const _padTop = (typeof HouseBuilder !== 'undefined' && HouseBuilder.PAD_TOP_Y !== undefined)
        ? HouseBuilder.PAD_TOP_Y : 0.005;
      padMesh.position.set(houseL/2, _padTop - padH/2, houseW/2);
      padMesh.receiveShadow = true;
      houseGroup.add(padMesh);
    }
    // Выбранные материалы дома (крыша/цоколь/стены) + деревянные части коричневым.
    // ДО постройки террасы — deck-меши не имеют mat_* имён и не затрагиваются.
    _applyHouseMaterials(houseGroup);
    // Отделка фасада: собираем вертикальные сегменты стен (segId) и накладываем
    // выбор/материал панелей (S.wallZones + S.elementMat.facade). ПОСЛЕ
    // _applyHouseMaterials — базовый материал сегмента кэшируется уже текстурированным.
    _collectFacadeSegments(houseGroup);
    _applyFacadeSelection();
  }

  // Настилы прямоугольных секций (RECT_SECTIONS): терраса/крыльцо и отдельно
  // стоящие — терраса у бассейна и причал. Каждый rect → 4-точечный polygon →
  // _buildTerracePoly, углы перпендикулярных крыльев сшиваются миттером.
  //   hEdges — рёбра дома (направление досок вдоль ближайшей стены); null у
  //   отдельно стоящих: там доски идут вдоль длинной стороны блока.
  // Полигон бассейна текущей сборки: ставится перед настилом террасы у бассейна,
  // остальным секциям вырез не нужен.
  let _poolPoly = null;
  const _buildRectDecks = (polys, deckH, _hEdges) => {
    const E = 0.04;   // допуск (м)
    const plankDir = (cx, cz, fallback) => {
      if (!_hEdges) return fallback;
      let best = Infinity, alongX = fallback;
      for (const e of _hEdges) {
        const lenSq = e.dx * e.dx + e.dz * e.dz;
        if (lenSq < 1e-6) continue;
        let t = ((cx - e.ax) * e.dx + (cz - e.az) * e.dz) / lenSq; t = Math.max(0, Math.min(1, t));
        const px = e.ax + t * e.dx, pz = e.az + t * e.dz, d = Math.hypot(cx - px, cz - pz);
        if (d < best) { best = d; alongX = Math.abs(e.dx) >= Math.abs(e.dz); }
      }
      return alongX;
    };
    // Мировые bbox + направление досок. e* — эффективные границы после подрезки углов.
    const tR = polys.map(pp => {
      const wp = canvasToWorld(pp, houseL, houseW);
      const minX = Math.min(...wp.map(p => p.x)), maxX = Math.max(...wp.map(p => p.x));
      const minZ = Math.min(...wp.map(p => p.z)), maxZ = Math.max(...wp.map(p => p.z));
      const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
      return { minX, maxX, minZ, maxZ, cx, cz,
               plankAlongX: plankDir(cx, cz, (maxX - minX) >= (maxZ - minZ)),
               eMinX: minX, eMaxX: maxX, eMinZ: minZ, eMaxZ: maxZ };
    });
    // Миттер на углах перпендикулярных крыльев: подрезаем оба крыла до угловой ячейки
    // и заполняем её двумя треугольниками (доски двух направлений сходятся по диагонали).
    // Работает и для стыка встык, и для перекрытия (L/П/O-формы).
    const cornerTris = [];
    for (let i = 0; i < tR.length; i++) {
      for (let j = i + 1; j < tR.length; j++) {
        const W = tR[i].plankAlongX ? tR[i] : tR[j];   // доски вдоль X (широкое крыло)
        const Tt = tR[i].plankAlongX ? tR[j] : tR[i];  // доски вдоль Z (узкое крыло)
        if (W.plankAlongX === Tt.plankAlongX) continue; // нужны перпендикулярные крылья
        const Sx0 = Tt.minX, Sx1 = Tt.maxX, Sz0 = W.minZ, Sz1 = W.maxZ;   // угловая ячейка (x-полоса T × z-полоса W)
        // Крылья должны соприкасаться по обеим осям (связный угол; работает и для
        // перекрытия, и для встык, и для обёртки вокруг выпуклого угла дома).
        const ovX = Math.min(W.maxX, Tt.maxX) - Math.max(W.minX, Tt.minX);
        const ovZ = Math.min(W.maxZ, Tt.maxZ) - Math.max(W.minZ, Tt.minZ);
        // Угол достраивается у крыльев, которые СТЫКУЮТСЯ ПОЛНОСТЬЮ: либо
        // перекрываются по обеим осям, либо приложены торцом на ВСЮ толщину
        // соседнего крыла. Случайное касание краем (одна терраса на десяток
        // сантиметров длиннее фасада и задевает соседнюю) — это две разные
        // террасы, и достраивать между ними нечего.
        const wThk = W.maxZ - W.minZ;    // толщина крыла W поперёк его досок
        const tThk = Tt.maxX - Tt.minX;  // толщина крыла T
        const touchX = ovX <= E, touchZ = ovZ <= E;
        if (touchX && touchZ) continue;                 // сошлись только углом
        if (touchX && ovZ < wThk - E) continue;         // торец T приложен не на всю толщину W
        if (touchZ && ovX < tThk - E) continue;         // торец W приложен не на всю толщину T
        const exRight = W.maxX > Sx1 + E, exLeft = W.minX < Sx0 - E;
        if (exRight === exLeft) continue;               // W торчит ровно с одной стороны (угол, не T/+)
        const exUp = Tt.maxZ > Sz1 + E, exDown = Tt.minZ < Sz0 - E;
        if (exUp === exDown) continue;                  // T торчит ровно с одной стороны
        const exX = exRight ? 1 : -1, exZ = exUp ? 1 : -1;
        const innerX = exX > 0 ? Sx1 : Sx0, innerZ = exZ > 0 ? Sz1 : Sz0;
        const outerX = exX > 0 ? Sx0 : Sx1, outerZ = exZ > 0 ? Sz0 : Sz1;
        if (exX > 0) W.eMinX = Math.max(W.eMinX, innerX); else W.eMaxX = Math.min(W.eMaxX, innerX);
        if (exZ > 0) Tt.eMinZ = Math.max(Tt.eMinZ, innerZ); else Tt.eMaxZ = Math.min(Tt.eMaxZ, innerZ);
        cornerTris.push({ p: [{ x: outerX, z: outerZ }, { x: innerX, z: innerZ }, { x: innerX, z: outerZ }], pa: true });  // W-tri
        cornerTris.push({ p: [{ x: outerX, z: outerZ }, { x: innerX, z: innerZ }, { x: outerX, z: innerZ }], pa: false }); // T-tri
      }
    }
    // Подкладки (по исходным границам) + настил крыльев (по подрезанным).
    for (const R of tR) {
      if (R.maxX - R.minX < 0.3 || R.maxZ - R.minZ < 0.3) continue;
      buildConstructionPad(houseGroup, R.minX, R.maxX, R.minZ, R.maxZ);
      const foot = [
        { x: R.eMinX, z: R.eMinZ }, { x: R.eMaxX, z: R.eMinZ },
        { x: R.eMaxX, z: R.eMaxZ }, { x: R.eMinX, z: R.eMaxZ },
      ];
      // Вырез под бассейн — только у террасы у бассейна и только та его часть,
      // что попадает в этот блок (TODO.md, этап 2 п.14).
      let holes = null;
      if (_poolPoly) {
        const cut = clipPolyToRect(_poolPoly, R.eMinX, R.eMaxX, R.eMinZ, R.eMaxZ);
        if (cut.length >= 3 && polyAreaM2(cut) > 0.05) holes = [cut];
      }
      try { _buildTerracePoly(houseGroup, M, foot, deckH, R.plankAlongX, 'deckMeshes', holes); }
      catch (e) { console.error('[_buildTerracePoly]', e); }
    }
    for (const ct of cornerTris) {
      try { _buildTerracePoly(houseGroup, M, ct.p, deckH, ct.pa, 'deckMeshes'); }
      catch (e) { console.error('[_buildTerracePoly corner]', e); }
    }
  };

  // Рёбра дома — направление досок пристроенной террасы.
  let _houseEdgesW = null;
  if (!isNoHouse && _housePoly && _housePoly.corners && _housePoly.corners.length >= 2) {
    _houseEdgesW = [];
    for (let k = 0; k < _housePoly.corners.length; k++) {
      const a = _housePoly.corners[k], b = _housePoly.corners[(k + 1) % _housePoly.corners.length];
      _houseEdgesW.push({ ax: a.x, az: a.z, dx: b.x - a.x, dz: b.z - a.z });
    }
  }

  // Мировые bbox блоков секции — нужны настилу и полуступени.
  const _rectsWorld = polys => polys.map(pp => {
    const w = canvasToWorld(pp, houseL, houseW);
    return {
      minX: Math.min(...w.map(p => p.x)), maxX: Math.max(...w.map(p => p.x)),
      minZ: Math.min(...w.map(p => p.z)), maxZ: Math.max(...w.map(p => p.z)),
    };
  });

  const terraceRectPolys = _terraceRectsToPolygons('terrace');
  if (S.sections.includes('terrace')) {
    M.deck = _resolveDeckMat(_baseDeck, 'terrace');
    _buildRectDecks(terraceRectPolys, terraceLevel - 0.01, _houseEdgesW);
    // Полуступень по свободному контуру (всё, кроме участков у стен дома).
    try { buildTerraceNosing(houseGroup, M, _rectsWorld(terraceRectPolys), terraceLevel - 0.01); }
    catch (e) { console.error('[buildTerraceNosing]', e); }
  }

  // Отдельно стоящие террасы: тот же настил, но доски вдоль длинной стороны блока
  // (дом на них не влияет).
  const poolRectPolys = _terraceRectsToPolygons('pool_terrace');
  if (S.sections.includes('pool_terrace') && poolRectPolys.length) {
    M.deck = _resolveDeckMat(_baseDeck, 'pool_terrace');
    _poolPoly = (typeof poolPolygonWorld === 'function') ? poolPolygonWorld(houseL, houseW) : null;
    _buildRectDecks(poolRectPolys, terraceLevel - 0.01, null);
    if (_poolPoly) {
      try { buildPool3d(houseGroup, _poolPoly, terraceLevel - 0.01); }
      catch (e) { console.error('[buildPool3d]', e); }
    }
    // Отдельно стоящая — свободен весь контур, кроме выреза под бассейн:
    // там полуступень обрывается так же, как настил (TODO п.16).
    try {
      buildTerraceNosing(houseGroup, M, _rectsWorld(poolRectPolys), terraceLevel - 0.01,
                         _poolPoly ? [_poolPoly] : null);
    } catch (e) { console.error('[buildTerraceNosing pool]', e); }
    _poolPoly = null;
  }

  if (S.sections.includes('paths') && S.pts.paths.filter(p=>!p.break).length >= 2) {
    M.deck = _resolveDeckMat(_baseDeck, 'paths');
    buildPaths3d(houseGroup, M, S.pts.paths, houseL, houseW);
  }

  // Забор: планки текстурируются товаром (свой deck-материал), рама — сплошной цвет.
  if (S.sections.includes('fence') && S.pts.fence.filter(p=>!p.break).length >= 2) {
    M.deck = _resolveDeckMat(_baseDeck, 'fence');
    buildFence3d(houseGroup, M, S.pts.fence, houseL, houseW);
  }

  // Ступени — отдельная секция. Глубина в плане пересчитывается из bh.
  if (S.sections.includes('steps') && S.steps) {
    M.deck = _resolveDeckMat(_baseDeck, 'steps');
    // Перила лестницы — ТОТ ЖЕ материал, что у ограждения террасы: одна конструкция,
    // и собирать его отдельно от своей базы значит получить другой цвет/блеск
    // (у товара без PBR-текстур база вообще решает всё).
    M.railing = _resolveDeckMat(_baseDeck, 'railing');
    // Зашивка (щёки) и подступенки — материал ТЕРРАСЫ, как её боковины.
    M.terraceSide = _resolveDeckMat(_baseDeck, 'terrace');
    try {
      // Лестниц может быть несколько (правка 2026-08-30) — строим каждую.
      // Подкладку строит сам buildSteps3d по реальному footprint лестницы.
      for (const st of (typeof stepsAll === 'function' ? stepsAll() : [S.steps])) {
        if (st) buildSteps3d(houseGroup, M, st, terraceLevel, houseL, houseW);
      }
    } catch (e) { console.error('[buildSteps3d]', e); }
    // M.railing сам к мешам не привязан (перила лестницы берут его клон) — клон-заготовку
    // освобождаем сразу, иначе на каждой пересборке остаётся висячий материал.
    if (M.railing && M.railing !== _baseDeck) M.railing.dispose();
    M.railing = null;
  }

  // Грядки. Модель planter нужна только когда выбран товар; до этого (и пока GLB
  // грузится) buildBeds3d рисует габаритные прямоугольники и сам дёргает загрузку.
  if (S.sections.includes('beds') && S.beds && S.beds.length) {
    M.deck = _resolveDeckMat(_baseDeck, 'beds');
    try {
      buildBeds3d(houseGroup, M, S.beds, S.bedH || 0.20, houseL, houseW);
    } catch (e) { console.error('[buildBeds3d]', e); }
  }

  // Восстанавливаем базовый deck в M (на случай, если ниже что-то на него опирается).
  M.deck = _baseDeck;

  // Мировые bbox всех террасных rect'ов — для пропуска перил/опор на внутренних
  // (стыкующихся) рёбрах: контур строится только по внешнему периметру union.
  const allRectsWorld = terraceRectPolys.map(pp => {
    const w = canvasToWorld(pp, houseL, houseW);
    return {
      minX: Math.min(...w.map(p=>p.x)), maxX: Math.max(...w.map(p=>p.x)),
      minZ: Math.min(...w.map(p=>p.z)), maxZ: Math.max(...w.map(p=>p.z)),
    };
  });

  // Садовая мебель — модели по точкам плана (S.furniture). Отметка поверхности под
  // точкой: настил террасы, если точка внутри террасного блока (или причала/зоны
  // бассейна), иначе земля — мебель на террасе не проваливается под настил.
  if (S.sections.includes('furniture') && S.furniture && S.furniture.length) {
    const deckY = terraceLevel - 0.01;
    // Отдельно стоящие террасы — тоже прямоугольники; bbox достаточно.
    const rectsWorldOf = secId => (S.sections.includes(secId)
      ? _terraceRectsToPolygons(secId).map(pp => {
          const w = canvasToWorld(pp, houseL, houseW);
          return {
            minX: Math.min(...w.map(p => p.x)), maxX: Math.max(...w.map(p => p.x)),
            minZ: Math.min(...w.map(p => p.z)), maxZ: Math.max(...w.map(p => p.z)),
          };
        })
      : []);
    const poolRectsW = rectsWorldOf('pool_terrace');
    const inRects = (x, z, list) =>
      list.some(r => x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ);
    const surfaceYAt = (x, z) => {
      if (S.sections.includes('terrace') && inRects(x, z, allRectsWorld)) return deckY;
      if (inRects(x, z, poolRectsW)) return deckY;
      return 0;                                    // земля
    };
    try {
      buildFurniture3d(houseGroup, M, S.furniture, houseL, houseW, surfaceYAt);
    } catch (e) { console.error('[buildFurniture3d]', e); }
  }

  // Ограждение идёт по СВОБОДНОМУ периметру террасы и пересчитывается на каждой
  // сборке (TODO.md, этап 2 п.4): точки руками не ставятся, разрыв под лестницу и
  // «вход» вычитаются автоматически. S.pts.railing — производный кэш этой разметки:
  // по нему рисуется план, считается смета и залипают ступени.
  if (S.sections.includes('railing') && typeof railingAutoPoints === 'function') {
    S.pts.railing = railingAutoPoints(houseL, houseW);
  }
  const railingPts = (S.pts.railing || []).filter(p => !p.break);
  if (S.sections.includes('railing') && railingPts.length >= 2) {
    // Модуль выбирается по товару: его GLB, иначе файл под вид крышки столба
    // (mod_railing_dpk/metal/plastic), иначе базовый модуль без крышки.
    const _railUrl = (typeof railingModelUrl === 'function') ? railingModelUrl() : null;
    const _railMod = (typeof railingUseModule === 'function') ? railingUseModule(_railUrl) : null;
    // Нужного модуля ещё нет в кэше — грузим и пересобираем сцену. Раньше загрузка
    // запускалась ТОЛЬКО когда не загружено вообще ничего: при смене товара (другой
    // вид крышки → другой файл) railingUseModule возвращал null, а прежний модуль
    // оставался активным — ограждение так и строилось старым, без крышки.
    // buildScene3d зовём лишь когда модуль реально появился в кэше: если GLB не
    // открылся, повторная сборка не запускается и цикл «грузим-строим» не возникает.
    if (!_railMod && _railUrl && typeof ensureRailingLoaded === 'function') {
      ensureRailingLoaded(_railUrl).then(() => {
        if (threeState && railingUseModule(_railUrl)) buildScene3d();
      });
    }
    if (_railingCache && _railingCache.rails) {
      // Материал ограждения — свой (товар раздела 2331, тег fencing), а пока товар
      // не выбран — условный, тот же, что у террасы.
      // ВНИМАНИЕ: у buildRailingLine3d шесть параметров, материал — ШЕСТОЙ. Здесь
      // стоял лишний null, материал уезжал в седьмой аргумент и терялся: ограждение
      // всегда рисовалось запасным коричневым PORCH_COLUMN_COLOR — и до выбора
      // товара, и после.
      buildRailingLine3d(houseGroup, S.pts.railing, terraceLevel, houseL, houseW,
                         _resolveDeckMat(_baseDeck, 'railing'));
    }
    // Ветки «ещё ничего не загружено» здесь больше нет: загрузку модуля запускает
    // проверка выше, она же покрывает и первую сборку.
  }

  // Собираем зоны, занятые конструкциями (для проверки растительности)
  threeState.occupiedZones = [];
  if (!isNoHouse) {
    threeState.occupiedZones.push({ type:'rect', minX:-0.5, maxX:houseL+0.5, minZ:-0.5, maxZ:houseW+0.5 });
  }
  if (S.sections.includes('terrace')) {
    for (const polyPts of terraceRectPolys) {
      threeState.occupiedZones.push({ type:'poly', points:canvasToWorld(polyPts,houseL,houseW) });
    }
  }
  for (const [secId, polys] of [['pool_terrace', poolRectPolys]]) {
    if (!S.sections.includes(secId)) continue;
    for (const polyPts of polys) {
      threeState.occupiedZones.push({ type:'poly', points:canvasToWorld(polyPts,houseL,houseW) });
    }
  }
  if (S.sections.includes('paths') && S.pts.paths.filter(p=>!p.break).length >= 2) {
    const pw2=(S.pathWidth||120)/100;
    const segs2=(typeof splitAtBreaks==='function')?splitAtBreaks(S.pts.paths):[S.pts.paths.filter(p=>!p.break)];
    for(const seg of segs2){if(seg.length<2)continue; threeState.occupiedZones.push({type:'path',points:canvasToWorld(seg,houseL,houseW),width:pw2});}
  }
  if (S.sections.includes('beds') && S.beds) {
    for (const b of S.beds) {
      threeState.occupiedZones.push({ type:'poly', points: canvasToWorld([
        { x:b.x, y:b.y }, { x:b.x+b.w, y:b.y }, { x:b.x+b.w, y:b.y+b.h }, { x:b.x, y:b.y+b.h },
      ], houseL, houseW) });
    }
  }

  // Антураж (растительность) отключён по требованию — кусты/деревья в сцену не
  // добавляются. vegGroup очищается в начале buildScene3d, поэтому остаётся пустым.
  // (Чтобы вернуть растительность — раскомментировать вызов _buildEntourage.)
  // const hasLayout = terraceRectPolys.length > 0
  //   || S.pts.paths.length >= 2
  //   || S.pts.fence.length >= 2
  //   || (S.beds && S.beds.length > 0);
  // if (hasLayout && typeof _buildEntourage === 'function') {
  //   _buildEntourage(threeState.vegGroup || threeState.scene);
  // }

  // Центрируем вид на доме ТОЛЬКО пока пользователь не трогал камеру: раньше каждая
  // пересборка (в том числе «Применить» товара) возвращала цель в центр дома и сбивала
  // выбранный ракурс. Флаг сбрасывается при смене типа дома (resetCameraFraming).
  if (!threeState.camTouched) {
    const cx = isNoHouse ? 0 : houseL/2;
    const cy = isNoHouse ? 1 : (bh+wh)/2;
    const cz = isNoHouse ? 0 : houseW/2;
    // Смотрим со стороны ГЛАВНОГО входа (правка 2026-10-13): там же по
    // умолчанию встаёт терраса (_defaultRect). Раньше камера всегда стояла с
    // юго-востока, и у домов со входом на западе или севере дверь с террасой
    // оказывались за домом. Ракурс прежний — по диагонали, с той же
    // дистанцией и высотой; для входа на юге он и остаётся юго-восточным.
    const door = (!isNoHouse && typeof _houseMainDoor === 'function') ? _houseMainDoor() : null;
    const N = door && { S: [0, 1], N: [0, -1], E: [1, 0], W: [-1, 0] }[door.side];
    if (N) {
      const cam = threeState.camera;
      const off = cam.position.clone().sub(controls.target);
      const hd = Math.hypot(off.x, off.z) || 25;
      const dx = N[0] + N[1], dz = N[1] - N[0], dl = Math.hypot(dx, dz);
      cam.position.set(cx + dx / dl * hd, cy + off.y, cz + dz / dl * hd);
    }
    controls.target.set(cx, cy, cz);
    controls.update();
  }

  // Слой редактирования (подсветка выбранного, маркеры точек, сетка, подписи)
  // перерисовывается ПОСЛЕ сцены: он кладётся на поверхности, которых до сборки
  // ещё нет (editor3d.js).
  if (typeof e3dSync === 'function') e3dSync();
}

// Разрешить сцене снова выставить камеру (смена типа дома — новая геометрия,
// прежний ракурс может смотреть в пустоту).
function resetCameraFraming() {
  if (threeState) threeState.camTouched = false;
}

// disposeMaterials: true только для групп, чьи материалы создаём мы (houseGroup).
// Для vegGroup ставим false: GLB-клоны шарят материал с источником в загрузчике
// (THREE.Object3D.clone() делает shallow-копию материала), и dispose сломает
// будущие clone() при следующей пересборке сцены.
function clearGroup(group, disposeMaterials) {
  const mats = disposeMaterials ? new Set() : null;
  (function recurse(g) {
    while (g.children.length) {
      const c = g.children[0];
      g.remove(c);
      if (c.geometry) c.geometry.dispose();
      if (mats && c.material) {
        if (Array.isArray(c.material)) c.material.forEach(m => mats.add(m));
        else                            mats.add(c.material);
      }
      if (c.children && c.children.length) recurse(c);
    }
  })(group);
  if (mats) {
    mats.forEach(m => { if (m && typeof m.dispose === 'function') m.dispose(); });
  }
  // Текстуры не диспозим — они в texCache и переиспользуются между сборками.
}


// ══════════════════════════════════════════════
// ОТДЕЛКА ФАСАДА — применение панелей на выбранные элементы
// Сегменты — wall_segment'ы с userData.segId/segW/segH (см. buildEdgeWall в
// shared/house-builder.js). ВЫБОР ведётся на ПЛАНЕ (редактор «Отделка фасада»,
// initFacadeCanvas в canvas.js); здесь только применение: S.wallZones (segId → true)
// + материал S.elementMat.facade. Пустой выбор при заданном материале = «весь фасад».
// Оконные колонки (стена над/под проёмом) — два меша с ОБЩИМ segId (`:o{n}`).
// Угловые столбы (userData.facadePillar) не выбираются сами — отделываются
// АВТОМАТИЧЕСКИ «под ближайшую вставку»: если любой примыкающий (bbox-касание)
// элемент фасада выбран под панели, столб красится вместе с ним. Так же ведёт
// себя пояс по линии карниза мансарды (userData.facadeFollow, buildKneeWall):
// он следует за простенком под ним или за фронтоном над ним, но смежность у него
// считается ТОЛЬКО по вертикали — иначе один простенок красил бы карниз вдоль
// всей стены.
// Фронтон выбирается как элемент фасада: 'gable:{side}', а если во фронтоне есть
// окно — кусками 'gable:{side}:s0|o0b|o0t|s1' (членение по границам окна).
// ══════════════════════════════════════════════

// Стоит ли сегмент прямо НАД поясом карниза или прямо ПОД ним? Раздувать бокс
// пояса нельзя: допуск по горизонтали цепляет соседние простенки той же стены,
// и один выбранный простенок покрасил бы карниз вдоль всего дома. Поэтому оси
// проверяются порознь: по горизонтали нужно РЕАЛЬНОЕ перекрытие (у соседа сбоку
// оно нулевое), кроме оси, по которой сегмент вырожден — фронтон это плоскость
// на наружной грани стены; по вертикали хватает касания.
const FACADE_STACK_GAP = 0.08;

function _facadeStackedOn(kneeBox, segBox) {
  const over = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0);
  const axis = (a0, a1, b0, b1) => {
    const flat = Math.min(a1 - a0, b1 - b0) < 0.02;   // плоскость (фронтон)
    return over(a0, a1, b0, b1) > (flat ? -0.02 : 0.02);
  };
  return axis(kneeBox.min.x, kneeBox.max.x, segBox.min.x, segBox.max.x)
      && axis(kneeBox.min.z, kneeBox.max.z, segBox.min.z, segBox.max.z)
      && over(kneeBox.min.y, kneeBox.max.y, segBox.min.y, segBox.max.y) > -FACADE_STACK_GAP;
}

// Сосед УГЛОВОГО СТОЛБА: правило зеркальное поясу карниза. По горизонтали
// достаточно касания (столб стоит торцом к простенку), а по вертикали нужно
// реальное перекрытие — иначе полоса столба цеплялась бы за пояса стены выше и
// ниже себя, и отделка на углу снова шла бы сплошняком мимо членения стены.
function _facadeSideBy(pillarBox, segBox) {
  const over = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0);
  return over(pillarBox.min.x, pillarBox.max.x, segBox.min.x, segBox.max.x) > -FACADE_STACK_GAP
      && over(pillarBox.min.z, pillarBox.max.z, segBox.min.z, segBox.max.z) > -FACADE_STACK_GAP
      && over(pillarBox.min.y, pillarBox.max.y, segBox.min.y, segBox.max.y) > 0.02;
}

// Пояс карниза мансарды нарезан по проёмам ЭТАЖА (buildKneeWall), а фронтон над
// ним — по своему окну. Границы не совпадают, и кусок пояса, на пару сантиметров
// заходящий под выбранный кусок фронтона, красился целиком: отделка вылезала в
// сторону от выбора (баг 2026-10-26, дом с мансардой: клик под окном фронтона
// красил полосу пояса левее столбца). Режем каждый кусок пояса по границам
// ВСЕХ кусков над и под ним — тогда кусок пояса лежит ровно под одним куском
// фронтона и над одним куском этажа и красится вслед за ними без вылета.
const FACADE_BAND_CUT_MIN = 0.03;   // м — ближе к краю куска пояса границу не режем

function _facadeSplitBands(root, segs, bands) {
  if (!bands.length || !segs.length) return bands;
  root.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const segBoxes = segs.map(s => new THREE.Box3().setFromObject(s));
  const out = [];
  for (const band of bands) {
    const pb = new THREE.Box3().setFromObject(band);
    const ax = (pb.max.x - pb.min.x) >= (pb.max.z - pb.min.z) ? 'x' : 'z';
    const lo = pb.min[ax], hi = pb.max[ax];
    const cuts = [];
    for (const sb of segBoxes) {
      if (!_facadeStackedOn(pb, sb)) continue;
      for (const c of [sb.min[ax], sb.max[ax]]) {
        if (c > lo + FACADE_BAND_CUT_MIN && c < hi - FACADE_BAND_CUT_MIN
            && !cuts.some(q => Math.abs(q - c) < FACADE_BAND_CUT_MIN)) cuts.push(c);
      }
    }
    if (!cuts.length) { out.push(band); continue; }
    cuts.sort((a, b) => a - b);
    const edges = [lo, ...cuts, hi];
    const meshes = [];
    band.traverse(o => { if (o.isMesh && o.geometry && o.geometry.attributes.position) meshes.push(o); });
    for (let i = 0; i < edges.length - 1; i++) {
      const a = edges[i], b = edges[i + 1];
      const piece = new THREE.Group();
      piece.name = band.name;
      Object.assign(piece.userData, band.userData, { segW: b - a });
      for (const m of meshes) {
        const g = m.geometry.clone();
        g.applyMatrix4(m.matrixWorld);
        if (!_facadeClampAxis(g, ax, a, b)) { g.dispose(); continue; }
        g.applyMatrix4(rootInv);
        g.computeVertexNormals();
        const q = new THREE.Mesh(g, m.material);
        q.name = m.name;
        q.castShadow = m.castShadow; q.receiveShadow = m.receiveShadow;
        // Текстура стен лежит мировым UV — у нарезки он пересчитывается тем же
        // способом, шва на стыке кусков нет.
        if (q.material && q.material.map) _applyWorldBoxUV(q, HOUSE_WALL_TILE);
        piece.add(q);
      }
      if (!piece.children.length) continue;
      root.add(piece);
      out.push(piece);
    }
    if (band.parent) band.parent.remove(band);
  }
  return out;
}

// Оставляет от геометрии (в мировых координатах) часть между a и b по оси ax:
// треугольники целиком вне диапазона выбрасываются, вершины прижимаются к
// границам. Пояс — коробка, ей этого достаточно. false — ничего не осталось.
function _facadeClampAxis(geo, ax, a, b) {
  const pos = geo.attributes.position;
  const get = ax === 'x' ? i => pos.getX(i) : i => pos.getZ(i);
  const set = ax === 'x' ? (i, v) => pos.setX(i, v) : (i, v) => pos.setZ(i, v);
  const idx = geo.index;
  const n = idx ? idx.count : pos.count;
  const vAt = i => (idx ? idx.getX(i) : i);
  const keep = [];
  for (let t = 0; t + 2 < n; t += 3) {
    const v = [vAt(t), vAt(t + 1), vAt(t + 2)];
    const xs = v.map(get);
    if (Math.max(...xs) > a + 1e-4 && Math.min(...xs) < b - 1e-4) keep.push(...v);
  }
  if (!keep.length) return false;
  geo.setIndex(keep);
  for (let i = 0; i < pos.count; i++) set(i, Math.min(b, Math.max(a, get(i))));
  pos.needsUpdate = true;
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return true;
}

function _collectFacadeSegments(root) {
  const segs = [];
  let pillars = [];
  root.traverse(o => {
    if (!o.userData) return;
    if (o.userData.segId) segs.push(o);
    else if (o.userData.facadePillar || o.userData.facadeFollow) pillars.push(o);
  });
  const bands = _facadeSplitBands(root, segs, pillars.filter(p => p.userData.facadeFollow));
  pillars = pillars.filter(p => !p.userData.facadeFollow).concat(bands);
  threeState.facadeSegs = segs;
  threeState.facadePillars = pillars;
  // Поверхность стен для рамок отделки считается заново (_facadeSurfaces), панели
  // ложатся в тот же корень, что и дом (_applyFacadeSelection).
  threeState._facadeSurf = null;
  threeState._facadeRoot = root;
  threeState._facadeOverlay = null;
  // Смежность столбов с элементами фасада (bbox-касание с допуском) — один раз
  // на пересборку; по ней столб следует за состоянием соседних вставок.
  if (pillars.length && segs.length) {
    root.updateMatrixWorld(true);
    const segBoxes = segs.map(s => ({ id: s.userData.segId, box: new THREE.Box3().setFromObject(s) }));
    // Стена соседа идёт вдоль той оси, по которой он длиннее: стена вдоль X лежит
    // в плоскости ±Z-граней столба, вдоль Z — в плоскости ±X-граней. Фронтон —
    // плоскость, у него один горизонтальный размер нулевой, правило то же.
    const runsAlongX = box => (box.max.x - box.min.x) >= (box.max.z - box.min.z);
    const followBoxes = pillars.filter(p => p.userData.facadeFollow)
                               .map(p => ({ obj: p, box: new THREE.Box3().setFromObject(p) }));
    const c = new THREE.Vector3(), cs = new THREE.Vector3();
    for (const p of pillars) {
      const follow = !!p.userData.facadeFollow;
      const pb = new THREE.Box3().setFromObject(p);
      pb.getCenter(c);
      const adj = new Set(), alongX = new Set(), alongZ = new Set();
      for (const sb of segBoxes) {
        const hit = follow ? _facadeStackedOn(pb, sb.box) : _facadeSideBy(pb, sb.box);
        if (!hit) continue;
        adj.add(sb.id);
        // Сосед СБОКУ: сторону даёт смещение центров — узкий простенок у угла
        // может оказаться уже толщины стены, и правило «по длине» его перепутало бы.
        sb.box.getCenter(cs);
        (Math.abs(cs.x - c.x) >= Math.abs(cs.z - c.z) ? alongX : alongZ).add(sb.id);
      }
      p.userData._adjIds = [...adj];
      p.userData._adjAlongX = [...alongX];
      p.userData._adjAlongZ = [...alongZ];
      p.userData._followAlongX = [];
      p.userData._followAlongZ = [];
      if (follow) continue;
      // Угловой столб на уровне карниза мансарды (баг 2026-09-26): сбоку у него
      // только пояс карниза — он сам не сегмент, а над и под столбом фронтон и
      // простенок лишь касаются его торцами. Соседей по правилу выше нет, и
      // столб не красился никогда. Поэтому грань в плоскости пояса следует за
      // поясом, а грань в плоскости фронтона — за фронтоном над столбом или за
      // простенком под ним.
      for (const fb of followBoxes) {
        if (!_facadeSideBy(pb, fb.box)) continue;
        (runsAlongX(fb.box) ? p.userData._followAlongX : p.userData._followAlongZ).push(fb.obj);
      }
      if (!adj.size) {
        for (const sb of segBoxes) {
          if (!_facadeStackedOn(pb, sb.box)) continue;
          (runsAlongX(sb.box) ? p.userData._adjAlongX : p.userData._adjAlongZ).push(sb.id);
          p.userData._adjIds.push(sb.id);
        }
      }
    }
  } else {
    for (const p of pillars) {
      p.userData._adjIds = []; p.userData._adjAlongX = []; p.userData._adjAlongZ = [];
      p.userData._followAlongX = []; p.userData._followAlongZ = [];
    }
  }
}

// Угловой столб — один меш на оба фасада угла, и красился он целиком: отделка
// одной стены выходила на грань соседней (баг 2026-09-26). Геометрию столба
// один раз перекладываем по группам граней: 0 — грани, смотрящие вдоль ±X,
// 1 — вдоль ±Z, 2 — прочие (верх и низ). Дальше каждой группе свой материал.
function _facadeFaceGroups(mesh) {
  if (mesh.userData._faceGroups) return;
  mesh.updateMatrixWorld(true);
  const src = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
  const pos = src.attributes.position;
  const nm = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), cc = new THREE.Vector3();
  const buckets = [[], [], []];
  for (let t = 0; t < pos.count; t += 3) {
    a.fromBufferAttribute(pos, t); b.fromBufferAttribute(pos, t + 1); cc.fromBufferAttribute(pos, t + 2);
    const n = new THREE.Vector3().subVectors(cc, b).cross(new THREE.Vector3().subVectors(a, b));
    n.applyMatrix3(nm);
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    buckets[(ax >= az && ax >= ay) ? 0 : (az >= ax && az >= ay) ? 1 : 2].push(t);
  }
  // Пересобираем атрибуты в порядке групп, чтобы каждая группа шла подряд.
  const order = [...buckets[0], ...buckets[1], ...buckets[2]];
  const geo = new THREE.BufferGeometry();
  for (const name of Object.keys(src.attributes)) {
    const attr = src.attributes[name], sz = attr.itemSize;
    const out = new attr.array.constructor(order.length * 3 * sz);
    order.forEach((t, k) => {
      for (let v = 0; v < 3; v++) for (let i = 0; i < sz; i++) {
        out[(k * 3 + v) * sz + i] = attr.array[(t + v) * sz + i];
      }
    });
    geo.setAttribute(name, new THREE.BufferAttribute(out, sz, attr.normalized));
  }
  let start = 0;
  buckets.forEach((bk, gi) => { if (bk.length) geo.addGroup(start * 3, bk.length * 3, gi); start += bk.length; });
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  src.dispose();
  mesh.geometry = geo;
  mesh.userData._faceGroups = true;
}

// Материал панелей отделки из S.elementMat[secId]: PBR-текстуры товара каталога
// (раздел фасадных панелей, walls-тег) или однотонный цвет. null — не выбран.
// Отделок две («Отделка фасада 1» и «2»), у каждой свой материал и свой набор
// выбранных кусков.
function _facadePanelMaterial(secId) {
  const em = (typeof S !== 'undefined' && S.elementMat) ? S.elementMat[secId || 'facade'] : null;
  return _facadePanelMaterialFrom(em);
}

// Товары отделки, загруженные за сессию: productId → { textures | color, name }.
// У рамки хранится только id товара (r.pid) — он и уходит в снимок проекта и в
// расчёт; текстуры берутся отсюда (кладёт nav-desktop.js при выборе товара и
// при открытии проекта по ссылке).
const FACADE_MATS = {};

function facadeRectMat(r) {
  if (!r) return null;
  if (r.pid && FACADE_MATS[r.pid]) return FACADE_MATS[r.pid];
  if (r.color) return { color: r.color };
  return null;
}

function _facadePanelMaterialFrom(em) {
  if (!em) return null;
  const env = threeState.envMap || null;
  const m = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.82, metalness: 0.0,
    envMap: env, envMapIntensity: env ? 0.5 : 0,
  });
  m.name = 'mat_facade';
  // Панели лежат поверх стены (FACADE_PANEL_OUT) — сдвиг глубины снимает мерцание.
  m.polygonOffset = true; m.polygonOffsetFactor = -1; m.polygonOffsetUnits = -2;
  if (em.textures && _applyDeckProductTextures({ deck: m }, em.textures)) return m;
  if (em.color) { m.color.set(em.color); return m; }
  m.dispose();
  return null;
}

// Обшивка по рамкам (правка 2026-12-18; раньше перекрашивались выбранные
// куски стен целиком). Куски стен, угловые столбы и пояса карниза остаются со
// своим материалом, а поверх них кладутся плоские панели — то, что от стены
// попало в рамку (facadeRectParts): проёмы и место над скатом фронтона
// вырезаются сами, потому что куски стены вокруг окна и фронтон по скату уже
// нарезаны так при сборке дома. Пересборки сцены не нужно — вызывается на
// каждую правку рамки и смену товара. Материал не выбран → панелей нет, видна
// только рамка в редакторе (editor3d.js) с заливкой того, что попадёт в смету.
function _applyFacadeSelection() {
  if (!threeState || !threeState.facadeSegs || !threeState.facadeSegs.length) return;
  const secs = (typeof FACADE_SECS !== 'undefined') ? FACADE_SECS : ['facade'];
  _facadeLegacyToRects();
  _facadeFitRects();
  // Первая рамка раздела, если при его открытии сцены ещё не было.
  if (typeof _dFacadeSeedRetry === 'function') _dFacadeSeedRetry();
  // Прежняя покраска кусков (если сцена её помнит) — снимаем.
  const unpaint = o => o.traverse(m => {
    if (m.isMesh && m.userData._baseMat) m.material = m.userData._baseMat;
  });
  threeState.facadeSegs.forEach(unpaint);
  (threeState.facadePillars || []).forEach(unpaint);
  // Старые панели и их материалы.
  const old = threeState._facadeOverlay;
  if (old) {
    if (old.parent) old.parent.remove(old);
    old.traverse(o => { if (o.isMesh && o.geometry) o.geometry.dispose(); });
  }
  threeState._facadeOverlay = null;
  for (const m of (threeState._facadePanelMats || [])) { if (m) m.dispose(); }
  threeState._facadePanelMats = [];
  const root = threeState._facadeRoot;
  if (!root) return;
  const group = new THREE.Group();
  group.name = 'facadeCladding';
  root.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  // Материал у каждой рамки свой (правка 2026-12-18): товар рамки → текстуры
  // из FACADE_MATS; рамки с одним товаром делят один материал.
  const byKey = new Map();
  const matOf = r => {
    const em = facadeRectMat(r);
    if (!em) return null;
    const key = r.pid ? 'p' + r.pid : 'c' + em.color;
    if (!byKey.has(key)) {
      const m = _facadePanelMaterialFrom(em);
      byKey.set(key, m);
      if (m) threeState._facadePanelMats.push(m);
    }
    return byKey.get(key);
  };
  for (const sec of secs) {
    const parts = facadeRectParts(sec);
    if (!parts.length) continue;
    const rects = facadeRects(sec);
    for (const part of parts) {
      const mat = matOf(rects[part.ri]);
      if (!mat) continue;
      const mesh = _facadePolyMesh(part.e, part.poly, FACADE_PANEL_OUT, mat);
      if (!mesh) continue;
      mesh.geometry.applyMatrix4(rootInv);
      group.add(mesh);
      mesh.updateWorldMatrix(true, false);
    }
  }
  if (!group.children.length) return;
  root.add(group);
  group.updateMatrixWorld(true);
  for (const m of group.children) _applyWorldBoxUV(m, HOUSE_WALL_TILE);
  threeState._facadeOverlay = group;
}

// Панели лежат чуть снаружи стены, чтобы не мерцать с её поверхностью.
const FACADE_PANEL_OUT = 0.008;   // м

// Плоский меш по выпуклому многоугольнику в системе стены (мировые координаты).
function _facadePolyMesh(e, poly, out, mat) {
  if (!poly || poly.length < 3) return null;
  const f = facadeWallFrame(e.id);
  if (!f) return null;
  const pos = [];
  const P = q => { const w = _facadeWallToWorld(f, q.x, q.y, out); return [w.x, w.y, w.z]; };
  // Лицевая сторона — наружу: обход против часовой в системе стены даёт
  // нормаль u × y = (−uz, 0, ux); если наружу смотрит обратная — обход разворачиваем.
  let ring = poly.slice();
  let sa = 0;
  for (let i = 0; i < ring.length; i++) { const p = ring[i], q = ring[(i + 1) % ring.length]; sa += p.x * q.y - q.x * p.y; }
  if (sa < 0) ring.reverse();
  if ((-e.uz) * f.n.x + e.ux * f.n.z < 0) ring.reverse();
  for (let i = 1; i + 1 < ring.length; i++) pos.push(...P(ring[0]), ...P(ring[i]), ...P(ring[i + 1]));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.userData.facadePanel = true;
  return mesh;
}

// Столб во ВНУТРЕННЕМ углу (Г-образный дом) стоит за углом контура: его грани
// в плоскостях стен упираются в тело соседней стены и снаружи не видны, а в
// смету шли бы лишней площадью. Признак — проекция грани на ребро контура в её
// плоскости лежит за концом ребра. axis 'x' — грань в плоскости стены вдоль X
// (грани ±Z), 'z' — вдоль Z. Кэш в userData: столбы пересоздаются вместе с домом.
function _facadePillarFaceHidden(p, axis) {
  const key = axis === 'x' ? '_hidX' : '_hidZ';
  if (p.userData[key] !== undefined) return p.userData[key];
  const edges = _facadeWallEdges().filter(e => Math.abs(axis === 'x' ? e.ux : e.uz) >= 0.9);
  if (!edges.length) return false;
  const bb = new THREE.Box3().setFromObject(p);
  const cx = (bb.min.x + bb.max.x) / 2, cz = (bb.min.z + bb.max.z) / 2;
  let best = null, bestD = Infinity;
  for (const e of edges) {
    const d = Math.abs((cx - e.ax) * e.uz - (cz - e.az) * e.ux);
    if (d < bestD) { bestD = d; best = e; }
  }
  const ts = [bb.min.x, bb.max.x].flatMap(x => [bb.min.z, bb.max.z].map(z => (x - best.ax) * best.ux + (z - best.az) * best.uz));
  const hidden = Math.max(...ts) <= 0.01 || Math.min(...ts) >= best.len - 0.01;
  p.userData[key] = hidden;
  return hidden;
}

// Площадь отделки раздела (м²) для сметы: то, что от стен попало в его рамки
// (проёмы и место над фронтоном не считаются) — та же площадь, что в pieces.
function facadeSelectedAreaM2(secId) {
  return facadeRectParts(secId || 'facade').reduce((a, p) => a + _facadePolyArea(p.poly), 0);
}

// ── Участки обшивки для расчёта (calculate_facade, ключ pieces) ──────────
// Бэкенд ждёт плоские многоугольники В СИСТЕМЕ СТЕНЫ: x вдоль стены от её
// начала, y вверх, миллиметры; дырок в участке быть не может, поэтому каждый
// выбранный кусок идёт своим участком (они склеиваются на стороне расчёта).
// Стена — ребро контура дома, нумерация с единицы в порядке обхода. Высота
// считается от НИЗА СТЕН ПЕРВОГО ЭТАЖА: у двухэтажного дома куски второго идут
// выше на высоту этажа плюс перекрытие, и промежуток виден расчёту как есть.
// Угловой столб и пояс карниза идут СВОИМИ участками той же стены (правка
// 2026-10-19): раньше они красились, но в расчёт не попадали, и обшивка на
// углу дома выходила за посчитанную площадь. Грань столба — полоса шириной в
// толщину стены у торца стены, в её плоскости; площадь сходится с
// facadeSelectedAreaM2.

function _facadeWallEdges() {
  const poly = (typeof _housePoly !== 'undefined' && _housePoly) ? _housePoly.corners : null;
  if (!poly || poly.length < 3) return [];
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const dx = b.x - a.x, dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    out.push({ id: out.length + 1, ax: a.x, az: a.z, ux: dx / len, uz: dz / len, len });
  }
  return out;
}

// Стены дома по кругу для расчёта фасада (необязательный ключ walls рядом с
// pieces): id — как wallId участков, длина — по наружному контуру, мм. По ним
// бэкенд видит углы и полную длину стены, даже если обшита только её часть.
function facadeWalls() {
  return _facadeWallEdges().map(e => ({ wallId: e.id, length: Math.round(e.len * 1000) }));
}

// Мировые вершины меша (с учётом трансформаций родителей).
function _facadeMeshPoints(root) {
  const pts = [];
  const v = new THREE.Vector3();
  root.updateMatrixWorld(true);
  root.traverse(o => {
    if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
    const pos = o.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      pts.push({ x: v.x, y: v.y, z: v.z });
    }
  });
  return pts;
}

// Ребро, в плоскости которого лежит кусок: ближайшее по среднему расстоянию.
function _facadeWallOf(pts, edges) {
  let best = null, bestD = Infinity;
  for (const e of edges) {
    let sum = 0;
    for (const p of pts) {
      const t = (p.x - e.ax) * e.ux + (p.z - e.az) * e.uz;
      sum += Math.hypot(p.x - (e.ax + e.ux * t), p.z - (e.az + e.uz * t));
    }
    const d = sum / pts.length;
    if (d < bestD) { bestD = d; best = e; }
  }
  return best;
}

// Выпуклая оболочка (обход Эндрю): куски фронтона — треугольники и трапеции,
// сегменты стен — прямоугольники, всё выпуклое.
function _facadeHull(pts) {
  const p = pts.slice().sort((a, b) => (a.x - b.x) || (a.y - b.y));
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = src => {
    const out = [];
    for (const q of src) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop();
      out.push(q);
    }
    out.pop();
    return out;
  };
  return half(p).concat(half(p.slice().reverse()));
}

// Отсечение многоугольника полосой lo ≤ x ≤ hi (Сазерленд — Ходжмен; выпуклая
// оболочка остаётся выпуклой).
function _facadeClipX(poly, lo, hi) {
  const clip = (src, inside, cut) => {
    const out = [];
    for (let i = 0; i < src.length; i++) {
      const a = src[i], b = src[(i + 1) % src.length];
      const ia = inside(a), ib = inside(b);
      if (ia) out.push(a);
      if (ia !== ib) out.push(cut(a, b));
    }
    return out;
  };
  const at = (a, b, x) => ({ x, y: a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x) });
  let r = clip(poly, q => q.x >= lo - 1e-6, (a, b) => at(a, b, lo));
  if (r.length) r = clip(r, q => q.x <= hi + 1e-6, (a, b) => at(a, b, hi));
  return r;
}

function _facadePolyArea(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) / 2;
}

// Отсечение многоугольника полосой lo ≤ y ≤ hi — то же, что _facadeClipX, по
// вертикали.
function _facadeClipY(poly, lo, hi) {
  const sw = poly.map(q => ({ x: q.y, y: q.x }));
  return _facadeClipX(sw, lo, hi).map(q => ({ x: q.y, y: q.x }));
}

// Низ стен первого этажа (= верх фундамента) — от него считается высота в
// системе стены.
function _facadeBaseY() {
  const segs = (threeState && threeState.facadeSegs) || [];
  let baseY = Infinity;
  for (const s of segs) {
    if (!/^f0:/.test(s.userData.segId || '')) continue;
    baseY = Math.min(baseY, new THREE.Box3().setFromObject(s).min.y);
  }
  return isFinite(baseY) ? baseY : 0;
}

// ── Поверхность стен (правка 2026-12-18) ─────────────────────────────────
// Всё, что можно обшить, в системе своей стены: куски стен (вокруг проёмов
// они уже нарезаны, фронтон — по скату), грани угловых столбов в плоскости
// стены и пояса карниза мансарды. Каждый кусок — выпуклый многоугольник в
// пределах стены (фронтон в сцене шире стены на свес карниза — обрезан).
// Считается один раз на сборку сцены.
function _facadeSurfaces() {
  if (!threeState) return [];
  if (threeState._facadeSurf) return threeState._facadeSurf;
  const out = [];
  const segs = threeState.facadeSegs || [];
  const edges = _facadeWallEdges();
  if (!segs.length || !edges.length) return (threeState._facadeSurf = out);
  const baseY = _facadeBaseY();
  const add = (obj, e, kind) => {
    const pts = _facadeMeshPoints(obj);
    if (!e || pts.length < 3) return;
    const flat = pts.map(p => ({ x: (p.x - e.ax) * e.ux + (p.z - e.az) * e.uz, y: p.y - baseY }));
    const poly = _facadeClipX(_facadeHull(flat), 0, e.len);
    if (poly.length < 3 || _facadePolyArea(poly) < 1e-4) return;
    const xs = poly.map(q => q.x), ys = poly.map(q => q.y);
    out.push({ e, poly, kind, f0: /^f0:/.test(obj.userData.segId || ''),
               box: { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) },
               segId: obj.userData.segId || null });
  };
  for (const sg of segs) add(sg, _facadeWallOf(_facadeMeshPoints(sg), edges), 'seg');
  for (const p of (threeState.facadePillars || [])) {
    if (p.userData.facadeFollow) { add(p, _facadeWallOf(_facadeMeshPoints(p), edges), 'band'); continue; }
    // Грань столба в плоскости стены вдоль X ('x') и вдоль Z ('z'); грань во
    // внутреннем углу Г-образного дома снаружи не видна — её нет.
    for (const axis of ['x', 'z']) {
      if (_facadePillarFaceHidden(p, axis)) continue;
      const cand = edges.filter(q => Math.abs(axis === 'x' ? q.ux : q.uz) >= 0.9);
      add(p, _facadeWallOf(_facadeMeshPoints(p), cand), 'pillar');
    }
  }
  return (threeState._facadeSurf = out);
}

// Наружная нормаль стены (в плане): та сторона, с которой точка у середины
// стены лежит вне контура дома.
function _facadeWallNormal(e) {
  const poly = (typeof _housePoly !== 'undefined' && _housePoly) ? _housePoly.corners : null;
  let nx = e.uz, nz = -e.ux;
  if (poly && poly.length >= 3) {
    const mx = e.ax + e.ux * e.len / 2 + nx * 0.05, mz = e.az + e.uz * e.len / 2 + nz * 0.05;
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if ((a.z > mz) !== (b.z > mz) && mx < (b.x - a.x) * (mz - a.z) / (b.z - a.z) + a.x) inside = !inside;
    }
    if (inside) { nx = -nx; nz = -nz; }
  }
  return { x: nx, z: nz };
}

// Стена для редактора: ребро, наружная нормаль, низ (baseY), верх всей
// обшиваемой поверхности (top, с фронтоном) и верх первого этажа (top0).
function facadeWallFrame(wallId) {
  const e = _facadeWallEdges().find(q => q.id === wallId);
  if (!e) return null;
  const surf = _facadeSurfaces().filter(q => q.e.id === wallId);
  const top = surf.length ? Math.max(...surf.map(q => q.box.y1)) : 0;
  const f0 = surf.filter(q => q.f0);
  const top0 = f0.length ? Math.max(...f0.map(q => q.box.y1)) : top;
  return { e, n: _facadeWallNormal(e), baseY: _facadeBaseY(), top, top0, surf };
}

function _facadeWallToWorld(f, x, y, out) {
  return new THREE.Vector3(f.e.ax + f.e.ux * x + f.n.x * (out || 0), f.baseY + y,
                           f.e.az + f.e.uz * x + f.n.z * (out || 0));
}

// Стены, которые можно обшить (есть поверхность).
function facadeWallFrames() {
  const ids = [...new Set(_facadeSurfaces().map(q => q.e.id))];
  return ids.map(facadeWallFrame).filter(Boolean);
}

// То, что от стен попало в рамки раздела: [{ ri, e, poly }] — куски
// поверхности, обрезанные рамкой. Это и обшивка в сцене, и участки расчёта.
function facadeRectParts(secId) {
  const rects = (typeof facadeRects === 'function') ? facadeRects(secId || 'facade') : [];
  if (!rects.length) return [];
  const surf = _facadeSurfaces();
  const out = [];
  rects.forEach((r, ri) => {
    for (const q of surf) {
      if (q.e.id !== r.wallId) continue;
      if (q.box.x1 <= r.x || q.box.x0 >= r.x + r.w || q.box.y1 <= r.y || q.box.y0 >= r.y + r.h) continue;
      let poly = _facadeClipX(q.poly, r.x, r.x + r.w);
      if (poly.length >= 3) poly = _facadeClipY(poly, r.y, r.y + r.h);
      if (poly.length < 3 || _facadePolyArea(poly) < 1e-4) continue;
      out.push({ ri, e: q.e, poly });
    }
  });
  return out;
}

// Площадь, которую обшивает одна рамка (м²) — для подписи в редакторе.
function facadeRectNetArea(secId, ri) {
  return facadeRectParts(secId).filter(p => p.ri === ri).reduce((a, p) => a + _facadePolyArea(p.poly), 0);
}

// Товар участка — товар его рамки (у рамок он свой); productId — запасной для
// рамок без товара (null — доска по умолчанию на стороне расчёта).
function facadePieces(secId, productId) {
  const mm = v => Math.round(v * 1000);
  const rects = facadeRects(secId);
  return facadeRectParts(secId).map(p => ({
    wallId: p.e.id,
    productId: (rects[p.ri] && rects[p.ri].pid) || productId || null,
    vertices: p.poly.map(q => ({ x: mm(q.x), y: mm(q.y) })),
  }));
}

// ── Рамки: место, наложение, стена «к камере» ────────────────────────────
const FACADE_RECT_MIN = 0.2;    // м — меньше рамку не сжать
const FACADE_SNAP = 0.1;        // м — шаг сетки на стене
const FACADE_EDGE_SNAP = 0.15;  // м — ближе этого край прилипает к углу, проёму, этажу

// Налезает ли рамка на другие рамки той же стены — своего раздела и второй
// отделки (кусок стены обшивается одной из них).
function facadeRectBlocked(r, secId, idx) {
  for (const sec of (typeof FACADE_SECS !== 'undefined' ? FACADE_SECS : ['facade'])) {
    const list = facadeRects(sec);
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if ((sec === secId && i === idx) || o.wallId !== r.wallId) continue;
      if (r.x < o.x + o.w - 1e-3 && r.x + r.w > o.x + 1e-3
          && r.y < o.y + o.h - 1e-3 && r.y + r.h > o.y + 1e-3) return true;
    }
  }
  return false;
}

// Стены по тому, насколько они смотрят на камеру (лучшая первой). Учитываются
// только стены, обращённые к камере лицом.
function facadeWallsByCamera() {
  const cam = threeState && threeState.camera;
  if (!cam) return facadeWallFrames();
  const list = [];
  for (const f of facadeWallFrames()) {
    const c = _facadeWallToWorld(f, f.e.len / 2, f.top0 / 2, 0);
    const v = cam.position.clone().sub(c);
    v.y = 0;
    const d = v.length();
    if (d < 1e-6) continue;
    const dot = (f.n.x * v.x + f.n.z * v.z) / d;
    if (dot <= 0.05) continue;
    list.push({ f, score: dot });
  }
  // Почти одинаково повёрнутые стены (у Г-образного дома их бывает две) —
  // ближе к камере первой.
  list.sort((a, b) => (Math.abs(a.score - b.score) > 0.05) ? b.score - a.score
    : _facadeWallToWorld(a.f, a.f.e.len / 2, 0, 0).distanceTo(cam.position)
      - _facadeWallToWorld(b.f, b.f.e.len / 2, 0, 0).distanceTo(cam.position));
  return list.map(q => q.f);
}

// Новая рамка (правка 2026-12-18, вторая редакция): ВСЕГДА на стене, лучше
// всего обращённой к камере, на свободном месте — не поверх других рамок.
// Кандидаты — прямоугольники между краями стены, верхом этажа и краями уже
// стоящих рамок; берётся тот, что обошьёт больше всего (без проёмов), при
// равенстве — ниже. Пустая стена — весь первый этаж. null — места нет.
function facadeNewRect(secId) {
  const f = facadeWallsByCamera()[0];
  if (!f) return null;
  const others = [];
  for (const sec of (typeof FACADE_SECS !== 'undefined' ? FACADE_SECS : ['facade'])) {
    for (const o of facadeRects(sec)) if (o.wallId === f.e.id && o.w > 0 && o.h > 0) others.push(o);
  }
  if (!others.length) return { wallId: f.e.id, x: 0, y: 0, w: f.e.len, h: f.top0 };
  const xs = new Set([0, f.e.len]), ys = new Set([0, f.top0, f.top]);
  for (const o of others) { xs.add(o.x); xs.add(o.x + o.w); ys.add(o.y); ys.add(o.y + o.h); }
  const X = [...xs].filter(v => v >= 0 && v <= f.e.len).sort((a, b) => a - b);
  const Y = [...ys].filter(v => v >= 0 && v <= f.top).sort((a, b) => a - b);
  const net = r => {
    let a = 0;
    for (const q of f.surf) {
      if (q.box.x1 <= r.x || q.box.x0 >= r.x + r.w || q.box.y1 <= r.y || q.box.y0 >= r.y + r.h) continue;
      let poly = _facadeClipX(q.poly, r.x, r.x + r.w);
      if (poly.length >= 3) poly = _facadeClipY(poly, r.y, r.y + r.h);
      if (poly.length >= 3) a += _facadePolyArea(poly);
    }
    return a;
  };
  let best = null;
  for (let i = 0; i < X.length; i++) for (let k = i + 1; k < X.length; k++) {
    for (let j = 0; j < Y.length; j++) for (let l = j + 1; l < Y.length; l++) {
      const r = { wallId: f.e.id, x: X[i], y: Y[j], w: X[k] - X[i], h: Y[l] - Y[j] };
      if (r.w < FACADE_RECT_MIN || r.h < FACADE_RECT_MIN) continue;
      if (facadeRectBlocked(r, secId, -1)) continue;
      const a = net(r);
      if (a < 0.05) continue;
      if (!best || a > best.a + 1e-6 || (Math.abs(a - best.a) <= 1e-6 && r.y < best.r.y)) best = { r, a };
    }
  }
  return best ? best.r : null;
}

// Подрезка рамки o рамкой c (правка 2026-12-18): рамка, на которую наползли,
// уступает место — от неё остаётся самая большая из четырёх частей вне c
// (слева, справа, снизу, сверху). Не наложились — o как есть; ничего не
// осталось — null.
function facadeTrimRect(o, c) {
  if (o.wallId !== c.wallId) return o;
  if (!(c.x < o.x + o.w - 1e-3 && c.x + c.w > o.x + 1e-3 && c.y < o.y + o.h - 1e-3 && c.y + c.h > o.y + 1e-3)) return o;
  const cands = [
    { ...o, w: c.x - o.x },
    { ...o, x: c.x + c.w, w: o.x + o.w - (c.x + c.w) },
    { ...o, h: c.y - o.y },
    { ...o, y: c.y + c.h, h: o.y + o.h - (c.y + c.h) },
  ].filter(r => r.w >= FACADE_RECT_MIN && r.h >= FACADE_RECT_MIN);
  if (!cands.length) return null;
  cands.sort((a, b) => b.w * b.h - a.w * a.h);
  return cands[0];
}

// Прилипание края: к ближайшей цели в пределах FACADE_EDGE_SNAP, иначе к сетке.
function _facadeSnap(v, targets) {
  let best = null, bd = FACADE_EDGE_SNAP;
  for (const t of targets) { const d = Math.abs(t - v); if (d < bd) { bd = d; best = t; } }
  return best !== null ? best : Math.round(v / FACADE_SNAP) * FACADE_SNAP;
}

// Цели прилипания на стене: её края, верх этажа и всей стены, края кусков
// (стороны проёмов, подоконники, перемычки, низ фронтона).
function _facadeSnapTargets(f) {
  const xs = new Set([0, f.e.len]), ys = new Set([0, f.top, f.top0]);
  for (const q of f.surf) { xs.add(q.box.x0); xs.add(q.box.x1); ys.add(q.box.y0); if (q.kind !== 'seg' || q.box.y1 <= f.top0 + 1e-3) ys.add(q.box.y1); }
  return { xs: [...xs], ys: [...ys] };
}

// Протяжка рамки: handle 'move' — целиком, 'bl'|'br'|'tl'|'tr' — угол (низ/верх,
// лево/право в системе стены). start — рамка в начале протяжки, dx/dy — сдвиг
// курсора по стене, м. Возвращает новую рамку (в пределах стены, с прилипанием).
function facadeDragRect(handle, start, dx, dy) {
  const f = facadeWallFrame(start.wallId);
  if (!f) return { ...start };
  const T = _facadeSnapTargets(f);
  const W = f.e.len, H = f.top;
  if (handle === 'move') {
    let x = start.x + dx, y = start.y + dy;
    // Прилипает тот край, что ближе к цели; иначе левый/нижний — к сетке.
    const pick = (lo, size, targets) => {
      let best = null, bd = FACADE_EDGE_SNAP;
      for (const t of targets) {
        if (Math.abs(t - lo) < bd) { bd = Math.abs(t - lo); best = t; }
        if (Math.abs(t - (lo + size)) < bd) { bd = Math.abs(t - (lo + size)); best = t - size; }
      }
      return best !== null ? best : Math.round(lo / FACADE_SNAP) * FACADE_SNAP;
    };
    x = Math.min(Math.max(0, pick(x, start.w, T.xs)), Math.max(0, W - start.w));
    y = Math.min(Math.max(0, pick(y, start.h, T.ys)), Math.max(0, H - start.h));
    return { ...start, x, y };
  }
  let x0 = start.x, x1 = start.x + start.w, y0 = start.y, y1 = start.y + start.h;
  if (handle === 'bl' || handle === 'tl') x0 = Math.min(x1 - FACADE_RECT_MIN, Math.max(0, _facadeSnap(x0 + dx, T.xs)));
  else                                    x1 = Math.max(x0 + FACADE_RECT_MIN, Math.min(W, _facadeSnap(x1 + dx, T.xs)));
  if (handle === 'bl' || handle === 'br') y0 = Math.min(y1 - FACADE_RECT_MIN, Math.max(0, _facadeSnap(y0 + dy, T.ys)));
  else                                    y1 = Math.max(y0 + FACADE_RECT_MIN, Math.min(H, _facadeSnap(y1 + dy, T.ys)));
  return { ...start, x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

// Рамки после пересборки дома (сменили площадь, высоту этажа): стена могла
// укоротиться — рамка поджимается в её пределы; стены не стало — рамка уходит.
function _facadeFitRects() {
  for (const sec of (typeof FACADE_SECS !== 'undefined' ? FACADE_SECS : ['facade'])) {
    const list = facadeRects(sec);
    for (let i = list.length - 1; i >= 0; i--) {
      const r = list[i], f = facadeWallFrame(r.wallId);
      if (!f || !(f.top > 0)) { list.splice(i, 1); continue; }
      const x0 = Math.max(0, Math.min(r.x, f.e.len - FACADE_RECT_MIN)), y0 = Math.max(0, Math.min(r.y, f.top - FACADE_RECT_MIN));
      const x1 = Math.min(f.e.len, Math.max(r.x + r.w, x0 + FACADE_RECT_MIN)), y1 = Math.min(f.top, Math.max(r.y + r.h, y0 + FACADE_RECT_MIN));
      Object.assign(r, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    }
  }
}

// Старые проекты (до 2026-12-18) хранили выбор кусками стен (wallZones). При
// первой сборке сцены куски переводятся в рамки: если выбранные куски одной
// стены покрывают её габарит без пропусков — одна рамка на габарит (проёмы
// внутри вырежутся сами), иначе рамка на каждый кусок, склеенные по общим
// сторонам. Край у угла дома дотягивается до угла: столб красился вместе с
// соседним куском.
function _facadeLegacyToRects() {
  const secs = (typeof FACADE_SECS !== 'undefined') ? FACADE_SECS : ['facade'];
  const surf = _facadeSurfaces();
  for (const sec of secs) {
    const zones = (typeof facadeZones === 'function') ? facadeZones(sec) : {};
    const ids = Object.keys(zones);
    if (!ids.length) continue;
    const byWall = new Map();
    for (const q of surf) {
      if (q.kind !== 'seg' || !zones[q.segId]) continue;
      if (!byWall.has(q.e.id)) byWall.set(q.e.id, []);
      byWall.get(q.e.id).push(q);
    }
    // Отделка одна (правка 2026-12-18): куски обеих старых отделок становятся
    // рамками одного раздела со своим товаром.
    const rects = facadeRects('facade');
    const est = (S.estimate && S.estimate[sec]) || null, em = (S.elementMat && S.elementMat[sec]) || null;
    const pid = (est && est.id) || (em && em.productId) || null;
    const color = (!pid && em && em.color) || null;
    for (const [wallId, list] of byWall) {
      const e = list[0].e;
      const bb = { x0: Math.min(...list.map(q => q.box.x0)), x1: Math.max(...list.map(q => q.box.x1)),
                   y0: Math.min(...list.map(q => q.box.y0)), y1: Math.max(...list.map(q => q.box.y1)) };
      const inside = q => { const cx = (q.box.x0 + q.box.x1) / 2, cy = (q.box.y0 + q.box.y1) / 2;
        return cx > bb.x0 && cx < bb.x1 && cy > bb.y0 && cy < bb.y1; };
      const full = surf.every(q => q.e.id !== wallId || q.kind !== 'seg' || !inside(q) || zones[q.segId]);
      let out = full ? [{ x: bb.x0, y: bb.y0, w: bb.x1 - bb.x0, h: bb.y1 - bb.y0 }]
                     : list.map(q => ({ x: q.box.x0, y: q.box.y0, w: q.box.x1 - q.box.x0, h: q.box.y1 - q.box.y0 }));
      // Склейка соседних прямоугольников с общей стороной.
      const E = 0.01;
      for (let merged = true; merged;) {
        merged = false;
        for (let a = 0; a < out.length && !merged; a++) for (let b = a + 1; b < out.length && !merged; b++) {
          const A = out[a], B = out[b];
          const rowY = Math.abs(A.y - B.y) < E && Math.abs(A.h - B.h) < E
                    && (Math.abs(A.x + A.w - B.x) < E || Math.abs(B.x + B.w - A.x) < E);
          const colX = Math.abs(A.x - B.x) < E && Math.abs(A.w - B.w) < E
                    && (Math.abs(A.y + A.h - B.y) < E || Math.abs(B.y + B.h - A.y) < E);
          if (!rowY && !colX) continue;
          const x0 = Math.min(A.x, B.x), y0 = Math.min(A.y, B.y);
          out[a] = { x: x0, y: y0, w: Math.max(A.x + A.w, B.x + B.w) - x0, h: Math.max(A.y + A.h, B.y + B.h) - y0 };
          out.splice(b, 1);
          merged = true;
        }
      }
      for (const r of out) {
        if (r.x < 0.3) { r.w += r.x; r.x = 0; }
        if (r.x + r.w > e.len - 0.3) r.w = e.len - r.x;
        rects.push({ wallId, ...r, pid, color });
      }
    }
    if (sec === 'facade2') S.wallZones2 = {}; else S.wallZones = {};
  }
}

// (Пикинг сегментов кликом в 3D удалён — выбор ведётся ТОЛЬКО на плане
// в редакторе «Отделка фасада», см. initFacadeCanvas в canvas.js. В 3D остаётся
// результат: панели на выбранных элементах.)

// ══════════════════════════════════════════════
// MATERIAL APPLICATION (примерка образцов)
// ══════════════════════════════════════════════
function applyMaterialToScene(colorHex) {
  if (!threeState||!colorHex) return;
  const c=new THREE.Color(colorHex);
  const sec=getActive()[S.curSec], secId=sec?sec.id:'terrace';
  let targetMeshes=[], roughness=.72;
  // Поддержка суб-режима (терраса/ограждение)
  const subMode = (typeof S.matSubMode !== 'undefined') ? S.matSubMode : null;
  if(secId==='facade')     { targetMeshes=threeState.wallMeshes||[];  roughness=.85; }
  else if(secId==='porch') { targetMeshes=threeState.stepMeshes||[];  roughness=.80; }
  else if(secId==='fence') { targetMeshes=threeState.fenceMeshes||[]; roughness=.80; }
  else if(secId==='terrace' && subMode==='railing') { targetMeshes=threeState.railingMeshes||[]; roughness=.60; }
  else                     { targetMeshes=[...(threeState.deckMeshes||[]),...(threeState.porchMeshes||[])]; }
  if(!targetMeshes.length) { buildScene3d(); return; }
  const newMat=new THREE.MeshStandardMaterial({color:c,roughness,metalness:.02});
  targetMeshes.forEach(m=>{ if(m.material)m.material.dispose(); m.material=newMat; });
}

function rot(dir) { /* orbit controls handle rotation */ }

// ══════════════════════════════════════════════
// УТИЛИТЫ
// ══════════════════════════════════════════════
function moveThreeTo(slotId) {
  if (!threeState) return;
  const target=document.getElementById(slotId); if(!target) return;
  if(threeState.currentSlot===slotId) return;
  // Просто переносим canvas в новый слот — controls остаются те же
  target.appendChild(threeState.renderer.domElement);
  if (typeof glGuardFollow === 'function') glGuardFollow(target);
  threeState.currentSlot=slotId;
}

function resizeThree() {
  if (!threeState) return;
  const wrap=document.getElementById(threeState.currentSlot); if(!wrap) return;
  const W=wrap.offsetWidth,H=wrap.offsetHeight; if(!W||!H) return;
  threeState.camera.aspect=W/H;
  threeState.camera.updateProjectionMatrix();
  threeState.renderer.setSize(W,H);
}

let paramChangeTimer=null;
function onParamChange() {
  clearTimeout(paramChangeTimer);
  paramChangeTimer=setTimeout(()=>{ if(threeState) buildScene3d(); },150);
}

window.addEventListener('resize', resizeThree);
