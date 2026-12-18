// NAV-DESKTOP.JS — desktop navigation, sidebar, panel, canvas editors
// Dependencies: state.js, canvas.js (init*), viewer3d-core.js

// ══════════════════════════════════════════════
// DESKTOP STATE
// ══════════════════════════════════════════════
let dStep = 1;
let dActiveItem = null;     // currently selected sidebar item id
const dConfigured = new Set(); // items that completed configuration

// All sidebar items.
// hidden: true — раздел есть в коде, но в меню не показывается. Так временно убрана
// «Отделка фасада» (TODO.md, этап 1 п.14): её редактор и расчёт ещё понадобятся,
// поэтому код остаётся на месте.
const D_SIDEBAR_ITEMS = [
  { id: 'terrace',       lbl: 'Терраса/Крыльцо',     hasEditor: true  },
  { id: 'railing',       lbl: 'Ограждения террасы',  hasEditor: true  },
  { id: 'steps',         lbl: 'Ступени',             hasEditor: true  },
  { id: 'paths',         lbl: 'Дорожки',             hasEditor: true  },
  { id: 'fence',         lbl: 'Забор',               hasEditor: true  },
  { id: 'facade',        lbl: 'Отделка фасада',      hasEditor: true },
  // Вторая отделка убрана из меню (правка 2026-12-18): у каждой рамки свой
  // товар, и «Ещё одна» заменяет её. Старые проекты с ней сливаются в одну.
  { id: 'facade2',       lbl: 'Отделка фасада 2',    hasEditor: true, hidden: true },
  { id: 'beds',          lbl: 'Грядки',              hasEditor: true  },
  { id: 'furniture',     lbl: 'Садовая мебель',      hasEditor: true  },
  // Убран из интерфейса (правка 2026-09-26). Код раздела оставлен: снимки
  // проектов с бассейном по-прежнему открываются и считаются.
  { id: 'pool_terrace',  lbl: 'Терраса у бассейна',  hasEditor: true, hidden: true },
];
// Пункты, реально попадающие в меню (и в замер ширины левой панели).
const D_MENU_ITEMS = D_SIDEBAR_ITEMS.filter(i => !i.hidden);

// ══════════════════════════════════════════════
// SCREEN NAVIGATION
// ══════════════════════════════════════════════
function dGoTo(s) {
  if (typeof _dHideLinkNote === 'function') _dHideLinkNote();
  const prev = document.getElementById('d-screen-' + dStep);
  if (prev) prev.classList.remove('active');

  dStep = s;
  const el = document.getElementById('d-screen-' + s);
  if (el) el.classList.add('active');

  // Режим фасада живёт только на шаге 3 — при уходе гасим (иначе клики по 3D
  // на шаге 2 продолжали бы тоглить сегменты).

  // Хедер убран; «СМЕТА» — плавающая кнопка (см. _dSyncSummaryBtn).
  _dSyncSummaryBtn();
  _dSyncSectionHint();          // подсказка раздела живёт только на шаге 3

  if (s === 1) { _dInitHouseGrid(); _dSyncSelectNext(); }
  else if (s === 2) _dInitParamsView();
  else if (s === 3) _dInitWorkspace();

  // Мобильная раскладка (nav-mobile.js) досогласует свои зоны и покажет
  // инструкцию экрана. В десктопном режиме хука нет — ничего не происходит.
  if (typeof mAfterGoTo === 'function') mAfterGoTo(s);
}

// Ширина панелей и кегль заголовков. Считаем по РЕАЛЬНЫМ метрикам шрифта, а не
// константами: у Segoe UI и запасных шрифтов ширина одной и той же строки отличается
// на 10-15%, и в константу пришлось бы закладывать запас — панель осталась бы шире.
// Ширину задаёт САМАЯ ДЛИННАЯ СТРОКА МЕНЮ (подпись + кнопка «Изменить»): уже неё
// панель обрезала бы название элемента. Заголовки под эту ширину подбираются кеглем
// (правка 2026-09-03: раньше ширину диктовал заголовок 36-м кеглем, и панели были
// шире нужного, а интерфейс не влезал в 860 px по высоте).
const SIDEBAR_PAD = 20;          // отступ заголовка слева и справа (см. .d-sidebar-title)
const SIDEBAR_TITLES = ['Благоустройство', 'Параметры дома'];   // заголовки обеих левых панелей
const SB_ITEM_FZ = 15;           // кегль подписи пункта меню  (.d-sb-btn)
const SB_EDIT_FZ = 14;           // кегль кнопки «Изменить»    (.d-sb-edit)
const TITLE_FZ_MIN = 18, TITLE_FZ_MAX = 28;   // рамки кегля заголовков панелей
const PANEL_TITLE_RESERVE = 92;  // в правой панели: паддинги 2×16 + кнопка 32 + зазор 8 + запас
function _dSyncSidebarWidth() {
  const probe = document.createElement('span');
  probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;'
                      + 'font-size:36px;font-weight:400;';
  document.body.appendChild(probe);
  const widest = (list, size, weight) => {
    probe.style.fontSize = size + 'px'; probe.style.fontWeight = weight;
    let w = 0;
    for (const t of list) { probe.textContent = t; w = Math.max(w, probe.getBoundingClientRect().width); }
    return w;
  };
  // Строка меню: подпись SB_ITEM_FZ/700 (активный пункт жирнее) + паддинги кнопки 2×12
  // + рамки 2×2 + зазор 2px + кнопка «Изменить» + паддинг списка 2×8.
  const labelW = widest(D_MENU_ITEMS.map(i => i.lbl), SB_ITEM_FZ, 700);
  const editW = widest(['Изменить'], SB_EDIT_FZ, 600) + 24;
  const rowW = labelW + 24 + 4 + 2 + editW + 16;
  // Заголовки (левые панели и названия разделов в правой) при кегле 100 — по ним
  // подбирается их кегль под получившуюся ширину; зависимость линейная.
  // У забора в заголовке каталога стоит ещё и высота — строка длиннее названия
  // раздела, и кегль подбирается по ней, иначе заголовок обрезался бы.
  const fenceTitle = `Забор (высота ${(+S.fenceH).toFixed(2)} м)`;
  const titleW100 = widest([...SIDEBAR_TITLES, ...D_MENU_ITEMS.map(i => i.lbl), fenceTitle,
                            _dSectionTitle('beds')], 100, 400);
  probe.remove();
  // Ширина не должна быть меньше той, в которой заголовок читается минимальным кеглем.
  const needLeft  = titleW100 * TITLE_FZ_MIN / 100 + 2 * SIDEBAR_PAD;
  const needRight = titleW100 * TITLE_FZ_MIN / 100 + PANEL_TITLE_RESERVE;
  const w = Math.ceil(Math.max(rowW, needLeft, needRight));
  document.documentElement.style.setProperty('--sidebar-w', w + 'px');
  // Правая панель — ТОЙ ЖЕ ширины, что левая (требование продукта 2026-08-31).
  document.documentElement.style.setProperty('--panel-w', w + 'px');
  // ОДИН кегль на все заголовки — и левых панелей, и разделов в правой (требование
  // продукта 2026-09-03): самое длинное название должно вставать в строку в обеих.
  const avail = Math.min(w - 2 * SIDEBAR_PAD, w - PANEL_TITLE_RESERVE);
  const fz = Math.max(TITLE_FZ_MIN, Math.min(TITLE_FZ_MAX, Math.floor(100 * avail / titleW100)));
  document.documentElement.style.setProperty('--panel-title-fz', fz + 'px');
}

// Сразу рендерим сетку при загрузке (step 1 активен по умолчанию)
if (typeof document !== 'undefined') {
  const _initOnReady = () => {
    _dCacheToggleDefaults(); _dInitHouseGrid(); _dSyncSidebarWidth();
    // Шрифт мог ещё не загрузиться — пересчитываем, когда метрики окончательные.
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(_dSyncSidebarWidth);
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', _initOnReady);
  } else {
    _initOnReady();
  }
}

// ══════════════════════════════════════════════
// STEP 1 — House selection
// ══════════════════════════════════════════════
let _dHousesIndex = null; // кэш списка домов

// Загружает индекс домов и рендерит сетку (5 в ряд, вертикальный скролл).
async function _dInitHouseGrid() {
  const grid = document.getElementById('d-house-grid');
  if (!grid) return;
  if (grid.dataset.rendered === '1') return; // уже отрисовано
  try {
    // ?ts=Date.now() — жёсткий cache-bust против застрявшего в кэше старого index.json
    // (некоторые preview-режимы / file:// игнорируют cache:'no-store').
    const idx = await fetch('assets/houses/index.json?ts=' + Date.now(), { cache: 'no-store' }).then(r => r.json());
    _dHousesIndex = idx;
    grid.innerHTML = idx.houses.map(h => `
      <div class="d-house-card" data-typeid="${h.id}" onclick="dSelectHouseAndGo('${h.id}')">
        <div class="hcp">
          <div class="hc-ph">3D-превью</div>
        </div>
        <div class="hcl">${h.name}${h.subtitle ? `<span class="hcl-sub">${h.subtitle}</span>` : ''}</div>
      </div>
    `).join('');
    grid.dataset.rendered = '1';
    // Стартовое сообщение прогресс-каунтера
    const prog = document.getElementById('d-house-progress');
    if (prog) {
      prog.classList.remove('done');
      prog.textContent = `Готовим превью домов (0 / ${idx.houses.length})…`;
    }
    // Запускаем фоновый рендер 3D-превью (после небольшой задержки, чтобы UI успел отрисоваться)
    setTimeout(() => _dRenderHousePreviews().catch(e => console.warn('[house-preview]', e)), 100);
  } catch (e) {
    console.error('[house-grid] не удалось загрузить index.json:', e);
    grid.innerHTML = '<div style="grid-column:1/-1; text-align:center; color:#999;">Ошибка загрузки списка домов</div>';
  }
}

// Кэш отрендеренных превью (typeId → dataURL). Между переходами туда-сюда не пересчитываем.
const _dPreviewCache = {};

// Рендерит 3D-превью для всех домов из индекса. Использует ОДИН shared WebGL-рендерер,
// чтобы не упираться в лимит контекстов браузера. Снимок → JPEG dataURL → <img>.
async function _dRenderHousePreviews() {
  if (!_dHousesIndex || typeof THREE === 'undefined' || typeof HouseBuilder === 'undefined') return;
  const W = 240, H = 180;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
  renderer.setSize(W, H);
  renderer.setPixelRatio(1);
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.shadowMap.enabled = false; // для скорости

  const prog = document.getElementById('d-house-progress');
  const total = _dHousesIndex.houses.length;
  let done = 0;
  const updateProg = () => {
    if (!prog) return;
    if (done >= total) {
      prog.textContent = '';
      prog.classList.add('done');
    } else {
      prog.textContent = `Готовим превью домов (${done} / ${total})…`;
    }
  };

  for (const h of _dHousesIndex.houses) {
    if (_dPreviewCache[h.id]) {
      _dApplyPreviewToCard(h.id, _dPreviewCache[h.id]);
      done++; updateProg();
      continue;
    }
    try {
      // Загрузка дескриптора + GLB-модулей. HTTP-кэш дедуплицирует общие модули между домами.
      const { desc, modules } = await HouseBuilder.loadHouseType(h.id);

      // Минимальная сцена для рендера
      const scene = new THREE.Scene();
      // Белый фон без земли: подписи карточки лежат поверх превью, и попадать они
      // должны на чистый белый, а не на газон.
      scene.background = new THREE.Color(0xffffff);
      scene.add(new THREE.AmbientLight(0xffffff, 0.55));
      const sun = new THREE.DirectionalLight(0xffffff, 0.95);
      sun.position.set(10, 14, 8);
      scene.add(sun);

      const houseGroup = new THREE.Group();
      scene.add(houseGroup);

      // Параметры — берём дефолты из дескриптора
      const firstFloor = desc.floors[0];
      const areaDef   = firstFloor?.constraints?.area?.default   || 80;
      const floorHDef = firstFloor?.constraints?.floor_h?.default || 300;
      const baseHDef  = desc.constraints?.base_h?.default || 80;

      HouseBuilder.buildHouseFromDescriptor(houseGroup, desc, modules,
        { area: areaDef, floorH: floorHDef, baseH: baseHDef }, {}
      );

      // Iso-ракурс по bbox дома
      const bbox = new THREE.Box3().setFromObject(houseGroup);
      const size = bbox.getSize(new THREE.Vector3());
      const center = bbox.getCenter(new THREE.Vector3());
      const maxDim = Math.max(size.x, size.y, size.z);
      const FOV = 32;
      const cam = new THREE.PerspectiveCamera(FOV, W / H, 0.1, 200);

      // Дом должен целиком уместиться в верхней части превью: снизу PREVIEW_LABEL_PX
      // занимает подпись карточки, туда попадать он не должен. Кадрируем по реальной
      // проекции bbox, а не по maxDim: у двухэтажных домов и Г-образных силуэтов
      // габарит по одной оси плохо предсказывает, сколько места дом займёт в кадре.
      const corners = [];
      for (let i = 0; i < 8; i++) corners.push(new THREE.Vector3(
        (i & 1) ? bbox.max.x : bbox.min.x,
        (i & 2) ? bbox.max.y : bbox.min.y,
        (i & 4) ? bbox.max.z : bbox.min.z));
      const PREVIEW_LABEL_PX = 60, PREVIEW_PAD_PX = 10;
      const bandW = W - 2 * PREVIEW_PAD_PX;
      const bandH = H - PREVIEW_LABEL_PX - PREVIEW_PAD_PX;
      const bandCx = W / 2;
      const bandCy = PREVIEW_PAD_PX + bandH / 2;

      // Три прохода: замерили проекцию → поправили дистанцию и точку прицела → повторили.
      const aim = center.clone();
      let dist = maxDim * 2;
      for (let pass = 0; pass < 3; pass++) {
        cam.position.set(aim.x + dist * 0.75, aim.y + dist * 0.55, aim.z + dist * 0.85);
        cam.lookAt(aim);
        cam.updateMatrixWorld(true);

        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (const c of corners) {
          const p = c.clone().project(cam);
          const px = (p.x + 1) / 2 * W, py = (1 - p.y) / 2 * H;
          x0 = Math.min(x0, px); x1 = Math.max(x1, px);
          y0 = Math.min(y0, py); y1 = Math.max(y1, py);
        }

        dist *= Math.max((y1 - y0) / bandH, (x1 - x0) / bandW);
        // Прицел сдвигаем в сторону, ПРОТИВОПОЛОЖНУЮ нужному сдвигу картинки:
        // камера смотрит выше — дом уезжает вниз, и наоборот.
        const visH = 2 * dist * Math.tan(FOV * Math.PI / 360);
        const visW = visH * (W / H);
        const up    = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
        aim.addScaledVector(up,    -((y0 + y1) / 2 - bandCy) / H * visH);
        aim.addScaledVector(right,  ((x0 + x1) / 2 - bandCx) / W * visW);
      }
      cam.position.set(aim.x + dist * 0.75, aim.y + dist * 0.55, aim.z + dist * 0.85);
      cam.lookAt(aim);

      renderer.render(scene, cam);
      const dataURL = renderer.domElement.toDataURL('image/jpeg', 0.82);
      _dPreviewCache[h.id] = dataURL;
      _dApplyPreviewToCard(h.id, dataURL);

      // Dispose геометрии и материалов сцены, чтобы освободить GPU-память
      scene.traverse(o => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          mats.forEach(m => m && m.dispose());
        }
      });

      done++; updateProg();

      // Даём браузеру вдохнуть, чтобы UI не подвисал
      await new Promise(r => setTimeout(r, 0));
    } catch (e) {
      console.warn(`[preview] ${h.id}:`, e);
      done++; updateProg();
    }
  }
  renderer.dispose();
  done = total; updateProg();
}

function _dApplyPreviewToCard(typeId, dataURL) {
  const hcp = document.querySelector(`.d-house-card[data-typeid="${typeId}"] .hcp`);
  if (!hcp) return;
  hcp.innerHTML = `<img class="preview-img" src="${dataURL}" alt="">`;
}

// Полный сброс ВСЕХ настроек проекта: конструкции (терраса/крыльцо/дорожки/забор/
// грядки/…), материалы по элементам, смета, накопленные образцы, каталожные фильтры
// и UI-состояние. Вызывается при смене типа дома И при возврате в workspace с
// ИЗМЕНЁННЫМ контуром дома (площади — см. _dInitWorkspace): размещённое становится
// невалидным. Просто заглянуть на шаг 2 и вернуться — сброса НЕ вызывает.
// 3D-объекты удаляются при следующей пересборке сцены (buildScene3d чистит houseGroup).
function _dResetAllConfigurations() {
  S.sections = [];
  // Ключи те же, что в state.js: пропущенный ключ (например railing) обнулял бы
  // весь редактор — S.pts[name].push падал бы на undefined.
  S.pts = { paths: [], fence: [], railing: [] };
  for (const secId of Object.keys(RECT_SECTIONS)) {   // terrace, pool_terrace
    secRects(secId).length = 0;
    setSecActiveIdx(secId, null);
  }
  S.stepsList = [{ ...DEFAULT_STEPS_RECT }]; S.activeSteps = 0;
  S.beds = [];
  S.activeBed = null;
  S.bedH = 0.20;
  S.fenceH = FENCE_H;
  S.furniture = [];
  S.activeFurniture = null;
  S.wallZones = {};   // выбор сегментов фасада привязан к контуру дома
  S.wallZones2 = {};
  S.facadeRects = { facade: [], facade2: [] };   // рамки отделки — тоже (стены другие)
  S.facadeActive = { facade: null, facade2: null };
  S.mats = {};
  S.elementMat = {};
  S.estimate = {};
  _dShots = []; _dRenderShots();   // снимки — вид прежнего проекта
  S.catFilters = {};        // фильтры каталога у каждого раздела свои
  S.catSection = null;
  S.curSec = 0;
  dConfigured.clear();
  dActiveItem = null;
  // Тумблеры разделов возвращаем к значениям по умолчанию. Разметка панели
  // раздела рисуется динамически, поэтому DOM может быть пуст — источником
  // служит S.toggles (см. state.js).
  document.querySelectorAll('.tg').forEach(tg => {
    const isInitiallyOn = tg.dataset.initialOn === '1';
    tg.classList.toggle('on', isInitiallyOn);
    if (tg.dataset.id) S.toggles[tg.dataset.id] = isInitiallyOn;
  });
  // Ширина дорожки — к дефолту (S + инпут).
  S.pathWidth = 120;
  const pwInp = document.getElementById('v-paths-width');
  if (pwInp) pwInp.value = 120;
}

// Запоминаем стартовое состояние toggle'ов один раз при инициализации UI
// (чтобы _dResetAllConfigurations мог их вернуть к этим значениям).
function _dCacheToggleDefaults() {
  document.querySelectorAll('.tg').forEach(tg => {
    if (tg.dataset.initialOn === undefined) {
      tg.dataset.initialOn = tg.classList.contains('on') ? '1' : '0';
    }
    // Зеркалим стартовое состояние в S.toggles — 3D-слой читает тумблеры
    // только оттуда (tgOn в state.js), DOM из viewer3d-* не трогается.
    if (tg.dataset.id) S.toggles[tg.dataset.id] = tg.classList.contains('on');
  });
}

// «Дальше» на первом экране показываем, только если дом уже выбран: при первом
// заходе идти некуда, а на возврате повторный клик по карточке сбросил бы все
// настройки конструкций (см. _dResetAllConfigurations ниже).
function _dSyncSelectNext() {
  const box = document.getElementById('d-select-actions');
  if (box) box.classList.toggle('active', !!S.houseType);
}

function dSelectHouseAndGo(typeId) {
  // Новый дом — новая геометрия: разрешаем сцене снова выставить камеру.
  if (typeof resetCameraFraming === 'function') resetCameraFraming();
  document.querySelectorAll('.d-house-card, .d-house-card-empty').forEach(c => c.classList.remove('selected'));
  const card = document.querySelector(`.d-house-card[data-typeid="${typeId}"]`) ||
               document.querySelector(`.d-house-card-empty[data-typeid="${typeId}"]`);
  if (card) card.classList.add('selected');

  // S.houseType хранит typeId напрямую (например, "type_10") или 'no_house' («Пустой
  // участок»). Раньше для no_house писали null — он неотличим от «ещё не выбрано»,
  // а все проверки «без дома» (isEmptyLot в state.js) сравнивали с легаси-строкой.
  const newType = typeId;

  // Если тип дома МЕНЯЕТСЯ — сбрасываем все настройки конструкций (терраса/крыльцо/…),
  // потому что они привязаны к геометрии конкретного дома. При повторном выборе того же
  // типа — настройки сохраняются.
  if (S.houseType !== newType) {
    _dResetAllConfigurations();
  }
  S.houseType = newType;

  // Async preload дескриптора + GLB модулей
  if (typeof ensureHouseLoaded === 'function' && S.houseType) {
    ensureHouseLoaded().then(() => {
      if (typeof threeState !== 'undefined' && threeState) buildScene3d();
      if (dStep === 2) _dRenderFloorParams();
    }).catch(()=>{});
  }
  dGoTo(2);
}


// ══════════════════════════════════════════════
// STEP 2 — Parameters + 3D
// ══════════════════════════════════════════════
function _dInitParamsView() {
  // Мягкий сброс: раньше вход на шаг 2 обнулял проект БЕЗУСЛОВНО (даже «зашёл
  // посмотреть и вернулся»). Теперь сброс происходит при возврате в workspace и
  // только если контур дома реально изменился — см. _dParamsSig в _dInitWorkspace.
  // Перерендерим параметры по дескриптору (если уже загружен) или по дефолтам;
  // введённые значения при том же типе дома сохраняются (keepValues).
  _dRenderFloorParams();
  _dRenderHouseMaterials();
  _dSyncRanges();
  _dInit3dSlot('d-slot-params', 2, dShow3dHint);   // + подсказка про управление видом
}

// Материалы дома (крыша/фундамент/стены/рамы) — квадратные образцы без подписей.
// Группы и их порядок берутся из HOUSE_MATERIALS; выбранное значение лежит в
// S['<kind>Mat'] (см. соглашение в state.js), поэтому новая группа материалов
// подхватывается здесь без правок.
function _dRenderHouseMaterials() {
  const host = document.getElementById('d-house-mats');
  if (!host || typeof HOUSE_MATERIALS === 'undefined') return;
  host.innerHTML = Object.keys(HOUSE_MATERIALS).map(kind => {
    const grp = HOUSE_MATERIALS[kind];
    const cur = S[kind + 'Mat'];
    const sw = grp.items.map(it => {
      const bg = it.img ? `background-image:url('${it.img}');background-size:cover;background-position:center;`
                        : `background:${it.color};`;
      const active = (cur === it.id) ? ' active' : '';
      return `<button class="d-hm-sw${active}" style="${bg}" onclick="dSetHouseMat('${kind}','${it.id}')" title="${it.id}"></button>`;
    }).join('');
    return `<div class="d-hm-group">
      <div class="d-hm-label">${grp.label}</div>
      <div class="d-hm-row">${sw}</div>
    </div>`;
  }).join('');
}

function dSetHouseMat(kind, id) {
  if (typeof HOUSE_MATERIALS === 'undefined' || !HOUSE_MATERIALS[kind]) return;
  S[kind + 'Mat'] = id;
  _dRenderHouseMaterials();
  if (typeof onParamChange === 'function') onParamChange(); // пересборка 3D (debounced)
}

// Рендерит per-floor контролы (высота этажа + площадь этажа) на основе дескриптора.
// Глобальный area-слайдер служит для синхронной установки площадей всех этажей.
// При повторном входе на шаг 2 с ТЕМ ЖЕ типом дома введённые значения сохраняются
// (keepValues); дефолты ставятся только после смены типа.
let _dFloorParamsType = null;   // тип дома, для которого параметры отрисованы

function _dRenderFloorParams() {
  const cont = document.getElementById('d-floors-params');
  if (!cont) return;
  const keepValues = (_dFloorParamsType === S.houseType);
  const prev = {};
  cont.querySelectorAll('input[id]').forEach(inp => { prev[inp.id] = inp.value; });
  const prevArea = document.getElementById('v-area')?.value;
  cont.innerHTML = '';
  // Возьмём дескриптор из кэша HouseBuilder (если уже загружен), иначе пропустим.
  const desc = (typeof _houseCache !== 'undefined' && _houseCache.desc) ? _houseCache.desc : null;
  if (!desc) {
    // Дом без дескриптора (или ещё не загружен) — оставляем только глобальный area.
    return;
  }
  // Обновим диапазон глобального area по первому этажу (как опорному)
  const firstFloor = desc.floors && desc.floors[0];
  if (firstFloor && firstFloor.constraints && firstFloor.constraints.area) {
    const a = firstFloor.constraints.area;
    const aInp = document.getElementById('v-area'), aRng = document.getElementById('r-area');
    const hint = document.getElementById('d-area-range-hint');
    const aVal = (keepValues && prevArea) ? prevArea : a.default;
    if (aInp) { aInp.min = a.min; aInp.max = a.max; aInp.value = aVal; }
    if (aRng) { aRng.min = a.min; aRng.max = a.max; aRng.step = a.step || 5; aRng.value = aVal; }
    if (hint) hint.innerHTML = `<span>${a.min} кв.м</span><span>${a.max} кв.м</span>`;
  }
  // Per-floor: для каждого этажа — высота этажа + площадь этажа.
  desc.floors.forEach((floor, fi) => {
    const label = floor.label || `Этаж ${fi + 1}`;
    const aConstr = floor.constraints && floor.constraints.area;
    const hConstr = floor.constraints && floor.constraints.floor_h;
    // Если у этажа есть area_factor, дефолт площади = глобал × factor; иначе global default
    const factor = (floor.area_factor !== undefined) ? floor.area_factor : 1.0;
    const aDefault = aConstr ? aConstr.default : Math.round((firstFloor?.constraints?.area?.default || 80) * factor);
    const hDefault = hConstr ? hConstr.default : 300;
    const aVal = (keepValues && prev[`v-area-${fi}`] !== undefined) ? prev[`v-area-${fi}`] : aDefault;
    const hVal = (keepValues && prev[`v-floor-${fi}`] !== undefined) ? prev[`v-floor-${fi}`] : hDefault;

    const wrap = document.createElement('div');
    wrap.className = 'd-param-group';
    wrap.style.borderTop = '1px solid #e0e0e0';
    wrap.style.paddingTop = '8px';
    const hMin = hConstr?.min ?? 270, hMax = hConstr?.max ?? 360;
    const aMin = aConstr?.min ?? 40,  aMax = aConstr?.max ?? 250;
    wrap.innerHTML = `
      <div class="d-floor-title">${label}</div>
      <div class="d-param-head">
        <span class="d-param-label">Высота этажа (см)</span>
        <input class="d-param-input" type="number" id="v-floor-${fi}" value="${hVal}" min="${hMin}" max="${hMax}"
               oninput="dOnFloorParam(${fi})">
      </div>
      <input class="d-param-range" type="range" id="r-floor-${fi}" value="${hVal}" min="${hMin}" max="${hMax}" step="${hConstr?.step ?? 10}"
             oninput="document.getElementById('v-floor-${fi}').value=this.value; dOnFloorParam(${fi})">
      <div class="d-param-unit"><span>${hMin} см</span><span>${hMax} см</span></div>
      <div class="d-param-head" style="margin-top:18px">
        <span class="d-param-label">Площадь этажа (кв.м)</span>
        <input class="d-param-input" type="number" id="v-area-${fi}" value="${aVal}" min="${aMin}" max="${aMax}"
               oninput="dOnFloorParam(${fi})">
      </div>
      <input class="d-param-range" type="range" id="r-area-${fi}" value="${aVal}" min="${aMin}" max="${aMax}" step="${aConstr?.step ?? 5}"
             oninput="document.getElementById('v-area-${fi}').value=this.value; dOnFloorParam(${fi})">
      <div class="d-param-unit"><span>${aMin} кв.м</span><span>${aMax} кв.м</span></div>
    `;
    cont.appendChild(wrap);
  });
  _dFloorParamsType = S.houseType;
  _dSyncAllRangeFills();
}

// ── Заливка слайдеров ──
// У нативного input[type=range] нет «пройденной» части дорожки, поэтому долю
// считаем сами и кладём в CSS-переменную --fill (см. .d-param-range в стилях).
// Значения меняются и программно (dOnAreaTotal, загрузка дескриптора), поэтому
// одного обработчика input мало — после таких правок зовём _dSyncAllRangeFills.
function _dSyncRangeFill(el) {
  const min = parseFloat(el.min) || 0;
  const max = parseFloat(el.max);
  const val = parseFloat(el.value);
  if (!isFinite(max) || !isFinite(val) || max <= min) { el.style.setProperty('--fill', '0%'); return; }
  const pct = Math.min(100, Math.max(0, ((val - min) / (max - min)) * 100));
  el.style.setProperty('--fill', pct + '%');
}

function _dSyncAllRangeFills() {
  document.querySelectorAll('.d-param-range').forEach(_dSyncRangeFill);
}

document.addEventListener('input', e => {
  const el = e.target;
  if (el && el.classList && el.classList.contains('d-param-range')) _dSyncRangeFill(el);
  // Значение можно править и в поле рядом — тогда двигается связанный слайдер.
  if (el && el.classList && el.classList.contains('d-param-input')) _dSyncAllRangeFills();
});
document.addEventListener('DOMContentLoaded', _dSyncAllRangeFills);

// Изменение глобального area: распространяется на все этажи по их area_factor.
function dOnAreaTotal() {
  const aEl = document.getElementById('v-area'), rEl = document.getElementById('r-area');
  if (aEl && rEl) rEl.value = aEl.value;
  const total = parseFloat(aEl.value);
  const desc = (typeof _houseCache !== 'undefined' && _houseCache.desc) ? _houseCache.desc : null;
  if (desc) {
    desc.floors.forEach((floor, fi) => {
      const factor = (floor.area_factor !== undefined) ? floor.area_factor : 1.0;
      const target = Math.round(total * factor);
      const aInp = document.getElementById(`v-area-${fi}`);
      const aRng = document.getElementById(`r-area-${fi}`);
      if (aInp) aInp.value = target;
      if (aRng) aRng.value = target;
    });
  }
  if (typeof onParamChange === 'function') onParamChange();
}

// Изменение per-floor параметра. Синхронизируем глобальную «Общая площадь дома» с
// площадью 1-го этажа (контур дома считается от неё) — иначе размеры меняются, а поле нет.
function dOnFloorParam(fi) {
  ['v-floor', 'v-area'].forEach(prefix => {
    const inp = document.getElementById(`${prefix}-${fi}`);
    const rng = document.getElementById(`r${prefix.slice(1)}-${fi}`);
    if (inp && rng) rng.value = inp.value;
  });
  _dSyncGlobalAreaFromFloors();
  if (typeof onParamChange === 'function') onParamChange();
}

// «Общая площадь дома» = площадь 1-го этажа / area_factor[0] (база, по которой
// getHouseFloorPolygon строит контур). Держим поле в синхроне при ручной правке этажа.
function _dSyncGlobalAreaFromFloors() {
  const desc = (typeof _houseCache !== 'undefined' && _houseCache.desc) ? _houseCache.desc : null;
  if (!desc || !desc.floors || !desc.floors[0]) return;
  const factor0 = (desc.floors[0].area_factor !== undefined) ? desc.floors[0].area_factor : 1.0;
  const a0 = parseFloat(document.getElementById('v-area-0')?.value);
  const aEl = document.getElementById('v-area'), rEl = document.getElementById('r-area');
  if (isNaN(a0) || !factor0 || !aEl) return;
  let base = Math.round(a0 / factor0);
  const mn = parseFloat(aEl.min), mx = parseFloat(aEl.max);
  if (!isNaN(mn)) base = Math.max(base, mn);
  if (!isNaN(mx)) base = Math.min(base, mx);
  aEl.value = base;
  if (rEl) rEl.value = base;
}

function dOnParam() {
  _dSyncRanges();
  if (typeof onParamChange === 'function') onParamChange();
}

// Ширина дорожки: инпут зеркалится в S.pathWidth (см), затем обновляем превью
// в canvas-редакторе и пересобираем 3D. Canvas и 3D читают только S.pathWidth.
function dOnPathWidth() {
  const v = parseFloat(document.getElementById('v-paths-width')?.value);
  if (!isNaN(v) && v > 0) S.pathWidth = v;
  // Поле и слайдер — два вида одного значения, держим их синхронными.
  const rng = document.getElementById('r-paths-width');
  if (rng && !isNaN(v) && String(v) !== rng.value) { rng.value = v; _dSyncRangeFill(rng); }
  if (typeof drawSnapCanvas === 'function') drawSnapCanvas('paths');
  if (typeof onParamChange === 'function') onParamChange();
}

// Высота настила террасы, см. Диапазон — 15 см … высота фундамента (TODO.md, этап 1
// п.2): выше фундамента настил лезет на цоколь, ниже 15 см его не собрать.
const TERRACE_MIN_CM = 15;
function dTerraceHeightRange() {
  const foundCm = parseFloat(document.getElementById('v-found')?.value || 80);
  return { min: TERRACE_MIN_CM, max: Math.max(TERRACE_MIN_CM, Math.round(foundCm)) };
}

function dSetTerraceHeight(cm) {
  const { min, max } = dTerraceHeightRange();
  const v = Math.min(max, Math.max(min, parseFloat(cm) || min));
  S.terraceH = v / 100;
  // Поле и слайдер — два вида одного значения, держим их синхронными.
  const inp = document.getElementById('v-terrace-h');
  if (inp && String(v) !== inp.value) inp.value = v;
  const rng = document.getElementById('r-terrace-h');
  if (rng && String(v) !== rng.value) rng.value = v;
  if (rng) _dSyncRangeFill(rng);
  if (typeof onParamChange === 'function') onParamChange();
}

// Подтянуть поле к состоянию (открытие редактора, смена высоты фундамента).
function _dSyncTerraceHeight() {
  const inp = document.getElementById('v-terrace-h');
  const rng = document.getElementById('r-terrace-h');
  const hint = document.getElementById('d-terrace-h-hint');
  if (!inp) return;
  // Потолок зависит от высоты фундамента, поэтому диапазон и границы под
  // слайдером пересчитываются при каждом открытии редактора.
  const { min, max } = dTerraceHeightRange();
  inp.min = min; inp.max = max;
  const cur = (typeof S.terraceH === 'number') ? Math.round(S.terraceH * 100) : max;
  const v = Math.min(max, Math.max(min, cur));
  inp.value = v;
  if (rng) { rng.min = min; rng.max = max; rng.value = v; _dSyncRangeFill(rng); }
  S.terraceH = v / 100;
  if (hint) hint.innerHTML = `<span>${min} см</span><span>${max} см</span>`;
}

// Высота забора одна (FENCE_H = 1920 мм, правка 2026-08-30): выбор высоты убран,
// кнопок больше нет. Функции оставлены пустыми заглушками — их зовут старые
// обработчики и сброс редактора.
function dSetFenceHeight() { S.fenceH = FENCE_H; }
function _dSyncFenceHeight() {}

function _dSyncRanges() {
  // Глобальные слайдеры
  [['v-area','r-area'],['v-found','r-found']].forEach(([inp,rng]) => {
    const iEl = document.getElementById(inp), rEl = document.getElementById(rng);
    if (iEl && rEl) rEl.value = iEl.value;
  });
}

// Собирает все параметры для HouseBuilder (используется из viewer3d-core.js).
function dCollectParams() {
  const desc = (typeof _houseCache !== 'undefined' && _houseCache.desc) ? _houseCache.desc : null;
  const baseH = parseFloat(document.getElementById('v-found')?.value || 80);
  const areaTotal = parseFloat(document.getElementById('v-area')?.value || 80);
  const floorAreas = [], floorHs = [];
  if (desc) {
    desc.floors.forEach((floor, fi) => {
      const a = parseFloat(document.getElementById(`v-area-${fi}`)?.value);
      const h = parseFloat(document.getElementById(`v-floor-${fi}`)?.value);
      if (!isNaN(a)) floorAreas.push(a); else floorAreas.push(areaTotal * (floor.area_factor || 1.0));
      if (!isNaN(h)) floorHs.push(h); else floorHs.push(300);
    });
  }
  return {
    area:    areaTotal,
    floorH:  floorHs[0] || 300, // для совместимости со старым API
    baseH:   baseH,
    floorAreas,
    floorHs,
  };
}

// ══════════════════════════════════════════════
// STEP 3 — Workspace
// ══════════════════════════════════════════════
// Сигнатура параметров, определяющих КОНТУР дома (площади), на момент последнего
// входа в workspace, и габарит дома на плане тогда же. Высота этажа/фундамента
// контур не меняют — их правка проект не трогает (3D пересобирается сам).
let _dParamsSig = null;
let _dParamsType = null;
let _dHouseBox = null;

function _dParamsSignature() {
  const c = (typeof dCollectParams === 'function') ? dCollectParams() : null;
  return c ? JSON.stringify({ houseType: S.houseType, area: c.area, floorAreas: c.floorAreas }) : null;
}

function _dHouseBoxNow() {
  if (typeof isEmptyLot === 'function' && isEmptyLot()) return null;
  const hp = (typeof getHousePolygonNorm === 'function') ? getHousePolygonNorm() : null;
  return hp && hp.bboxNorm ? { ...hp.bboxNorm } : null;
}

function _dInitWorkspace() {
  // Сменился ТИП дома — проект обнуляется: разметка под другой дом не годится.
  // Сменилась только ПЛОЩАДЬ — разметка остаётся (правка 2026-10-16), а то, что
  // пристроено к стенам, едет вместе с ними (adaptLayoutToHouseResize). Раньше
  // сбрасывалось и то и другое. «Сходил на шаг 2 посмотреть и вернулся» —
  // ничего не трогает.
  const sig = _dParamsSignature();
  if (_dParamsSig !== null && sig !== _dParamsSig) {
    if (_dParamsType === S.houseType && typeof adaptLayoutToHouseResize === 'function') {
      adaptLayoutToHouseResize(_dHouseBox, _dHouseBoxNow());
    } else {
      _dResetAllConfigurations();
    }
  }
  _dParamsSig = sig;
  _dParamsType = S.houseType;
  _dHouseBox = _dHouseBoxNow();

  dActiveItem = null;
  if (typeof e3dSetSection === 'function') e3dSetSection(null);
  _dSyncSectionHint();
  _dRenderSidebar();
  _dSetPanelLocked(true); // Panel locked until an item is selected

  _dInit3dSlot('d-slot-workspace', 3);
}

// Вид живёт ОДНИМ канвасом и переезжает между экранами, поэтому отложенная
// инициализация обязана проверить, что её экран всё ещё открыт. При открытии
// проекта по ссылке шаги 2 и 3 идут подряд: запоздавший таймер шага 2 утаскивал
// вид в скрытую колонку параметров, и на рабочем экране было пусто, пока
// пользователь не выбирал раздел (баг 2026-09-19).
function _dInit3dSlot(slotId, step, after) {
  const go = () => {
    if (dStep !== step) return;
    const slot = document.getElementById(slotId);
    if (slot && slot.offsetWidth > 0) { init3dCanvas(slotId); return true; }
    return false;
  };
  setTimeout(() => {
    if (dStep !== step) return;
    if (!go()) setTimeout(go, 100);        // колонка ещё не разложилась — ждём кадр
    if (typeof after === 'function') after();
  }, 80);
}

// ── ПАНЕЛЬ АКТИВНОГО РАЗДЕЛА (версия 3D-UI) ──
//
// 2D-редактор убран: разметка идёт прямо в сцене (editor3d.js), а под кнопкой
// активного раздела раскрываются его параметры и действия. Кнопок «Изменить» и
// «Дальше» больше нет — раздел активен, значит его можно одновременно
// редактировать в сцене и назначать ему товар в правой панели.
//
// Раньше DOM-узлы переносились из футера канвас-редактора и возвращались
// обратно; теперь разметка описана здесь одной таблицей.
//   params  — HTML параметров (слайдеры, тумблеры). Идентификаторы полей
//             сохранены: на них завязаны _dSyncTerraceHeight, dOnPathWidth, tgOn.
//   actions — кнопки под параметрами; sel:true — кнопка работает только когда
//             в сцене что-то выбрано (её включает _dSyncSectionActions).

const D_TERRACE_H_PARAM = `
  <div class="d-param-group">
    <div class="d-param-head">
      <span class="d-param-label">Высота террасы, см.</span>
      <input class="d-param-input" type="number" id="v-terrace-h" min="15" step="5"
             oninput="dSetTerraceHeight(this.value)">
    </div>
    <input class="d-param-range" type="range" id="r-terrace-h" min="15" step="5"
           oninput="dSetTerraceHeight(this.value)">
    <div class="d-param-unit" id="d-terrace-h-hint"><span>15 см</span><span>80 см</span></div>
  </div>`;

// Длина и ширина выбранного блока террасы (правка 2026-11-23, вместо окна
// «Задать размеры»): шаг 0,25 м, как у протяжки маркеров. Поля меняют размер
// по окончании ввода (onchange), ползунки — на ходу.
// id — terrace-len / terrace-wid: v-terrace-h уже занят высотой террасы.
const D_TERRACE_SIZE_PARAM = [['w', 'len', 'Длина'], ['h', 'wid', 'Ширина']].map(([k, id, lbl]) => `
  <div class="d-param-group">
    <div class="d-param-head">
      <span class="d-param-label">${lbl}, м</span>
      <input class="d-param-input" type="number" id="v-terrace-${id}" step="0.25"
             onchange="dSetTerraceSize('${k}', this.value)">
    </div>
    <input class="d-param-range" type="range" id="r-terrace-${id}" step="0.25"
           oninput="dSetTerraceSize('${k}', this.value)">
    <div class="d-param-unit"><span>1 м</span><span>20 м</span></div>
  </div>`).join('');

// Ширина прохода в ограждении (правка 2026-11-23, вместо окна «Проход в
// ограждении»): показывается, пока проход обозначен (_dSyncRailingEntryUI).
const D_RAIL_ENTRY_PARAM = `
  <div class="d-param-group" id="d-rail-entry-param" style="display:none">
    <div class="d-param-head">
      <span class="d-param-label">Ширина прохода, м</span>
      <input class="d-param-input" type="number" id="v-rail-entry" min="0.6" max="4" step="0.1"
             onchange="dSetRailingEntryWidth(this.value); dRailingEntryWidthDone()">
    </div>
    <input class="d-param-range" type="range" id="r-rail-entry" min="0.6" max="4" step="0.1"
           oninput="dSetRailingEntryWidth(this.value)" onchange="dRailingEntryWidthDone()">
    <div class="d-param-unit"><span>0,6 м</span><span>4 м</span></div>
  </div>`;

// Сечение доски — специфический фильтр каталога (ТЗ п. 5). Живёт в правой
// панели, в блоке «Фильтры» (D_SECTION_FILTERS). Разметку наполняет
// _dRenderPropFilters, отбор идёт на бэкенде по характеристике core_type.
const D_CORE_FILTER = `
  <div class="d-color-section">
    <div class="d-color-title">Доска:</div>
    <div class="d-price-grid" id="d-core-grid"></div>
  </div>`;

// Направление доски фасадных панелей — специфический фильтр отделки фасада
// (правка 2026-09-26, п. 11): как «Доска» у террасы, отбор на бэкенде по
// характеристике board_direction. Наполняет _dRenderPropFilters.
const D_DIR_FILTER = `
  <div class="d-color-section">
    <div class="d-color-title">Направление доски:</div>
    <div class="d-price-grid" id="d-dir-grid"></div>
  </div>`;

// Заполнение забора (правка 2026-09-26, п. 10): плетёные или из доски ДПК,
// характеристика fence_type.
const D_FENCE_FILTER = `
  <div class="d-color-section">
    <div class="d-color-title">Заполнение:</div>
    <div class="d-price-grid" id="d-fence-grid"></div>
  </div>`;

// Специфические фильтры раздела. С правки 2026-10-04 ВСЕ фильтры каталога — в
// правой панели, в блоке «Фильтры» над цветом и ценой (_dRenderFilters); раньше
// специфические жили в левой панели, рядом с настройками раздела (ТЗ п. 8).
const D_SECTION_FILTERS = {
  terrace:      D_CORE_FILTER,
  pool_terrace: D_CORE_FILTER,
  paths:        D_CORE_FILTER,
  fence:        D_FENCE_FILTER,
  facade:       D_DIR_FILTER,
  facade2:      D_DIR_FILTER,
  beds: `
    <div class="d-color-section">
      <div class="d-color-title">Высота борта:</div>
      <div class="d-price-grid" id="d-bed-h-grid"></div>
    </div>
    <div class="d-color-section">
      <div class="d-color-title">Крепёж:</div>
      <div class="d-price-grid" id="d-bed-mount-grid"></div>
    </div>`,
  railing: `
    <div class="d-color-section">
      <div class="d-color-title">Крышка столба:</div>
      <div class="d-price-grid" id="d-rail-cap-grid"></div>
    </div>
    <div class="d-color-section">
      <div class="d-color-title">Сечение столба:</div>
      <div class="d-price-grid" id="d-rail-post-grid"></div>
    </div>`,
};

const D_SECTION_UI = {
  terrace: {
    params: D_TERRACE_H_PARAM + D_TERRACE_SIZE_PARAM,
    actions: [
      { lbl: 'Ещё одна',          fn: "addRect('terrace')" },
      { lbl: 'Удалить выбранную', fn: 'dDeleteSelected()', sel: true },
      { lbl: 'Удалить всё',       fn: "dResetSection('terrace')" },
    ],
  },
  pool_terrace: {
    actions: [
      { lbl: 'Ещё одна',          fn: "addRect('pool_terrace')" },
      { lbl: 'Бассейн ▭',         fn: "dSetPool('rect')" },
      { lbl: 'Бассейн ○',         fn: "dSetPool('round')" },
      { lbl: 'Удалить выбранную', fn: 'dDeleteSelected()', sel: true },
      { lbl: 'Удалить всё',       fn: "dResetSection('pool_terrace')" },
    ],
  },
  steps: {
    params: `<div class="tg" onclick="ttg(this)" data-id="steps-railing"><span class="tg-txt">Перила лестницы</span><div class="tg-ind"></div></div>`,
    actions: [
      { lbl: 'Ещё одна',          fn: 'addSteps()' },
      { lbl: 'Удалить выбранную', fn: 'dDeleteSelected()', sel: true },
      { lbl: 'Удалить всё',       fn: "dResetSection('steps')" },
    ],
  },
  beds: {
    actions: [
      { lbl: 'Ещё одна',          fn: 'addBed()' },
      { lbl: 'Удалить выбранную', fn: 'dDeleteSelected()', sel: true },
      { lbl: 'Удалить всё',       fn: "dResetSection('beds')" },
    ],
  },
  paths: {
    params: `
      <div class="d-param-group">
        <div class="d-param-head">
          <span class="d-param-label">Ширина дорожки, см.</span>
          <input class="d-param-input" type="number" id="v-paths-width" value="120" min="60" max="300"
                 oninput="dOnPathWidth()">
        </div>
        <input class="d-param-range" type="range" id="r-paths-width" value="120" min="60" max="300" step="10"
               oninput="document.getElementById('v-paths-width').value=this.value; dOnPathWidth()">
        <div class="d-param-unit"><span>60 см</span><span>300 см</span></div>
      </div>`,
    actions: [
      { lbl: 'Удалить точку', fn: 'dDeleteSelected()', sel: true },
      { lbl: 'Удалить всё',   fn: "dResetSection('paths')" },
    ],
  },
  fence: {
    // Высота полотна одна — 1920 мм (правка 2026-08-30), подпись справочная.
    params: `<div class="d-param-note">Высота забора: 1920 мм</div>`,
    actions: [
      { lbl: 'Калитка',       fn: 'dFenceGate()' },
      { lbl: 'Удалить точку', fn: 'dDeleteSelected()', sel: true },
      { lbl: 'Удалить всё',   fn: "dResetSection('fence')" },
    ],
  },
  railing: {
    params: D_RAIL_ENTRY_PARAM,
    actions: [
      { lbl: 'Обозначить вход', fn: 'dRailingEntry()' },
      { lbl: 'Удалить всё',     fn: "dResetSection('railing')" },
    ],
  },
  furniture: {
    actions: [
      { lbl: 'Удалить выбранную', fn: 'dDeleteSelected()', sel: true },
      { lbl: 'Удалить всё',       fn: "dResetSection('furniture')" },
    ],
  },
  // Отделка фасада рамками (правка 2026-12-18): «Ещё одна» ставит рамку на
  // стену, лучше всего обращённую к камере.
  facade2: {
    actions: [
      { lbl: 'Ещё одна',          fn: "dFacadeAddRect('facade2')" },
      { lbl: 'Удалить выбранную', fn: 'dDeleteSelected()', sel: true },
      { lbl: 'Удалить всё',       fn: "dResetSection('facade2')" },
    ],
  },
  facade: {
    actions: [
      { lbl: 'Ещё одна',          fn: "dFacadeAddRect('facade')" },
      { lbl: 'Удалить выбранную', fn: 'dDeleteSelected()', sel: true },
      { lbl: 'Удалить всё',       fn: "dResetSection('facade')" },
    ],
  },
};

function _dSectionUiHtml(secId) {
  const cfg = D_SECTION_UI[secId];
  if (!cfg) return '';
  const params = cfg.params || '';
  const actions = (cfg.actions || []).map(a =>
    `<button class="d-canvas-btn${a.sel ? ' needs-sel' : ''}" onclick="${a.fn}">${a.lbl}</button>`).join('');
  return `<div class="d-sb-accordion" id="d-sb-accordion">${params}
            <div class="d-canvas-actions">${actions}</div>
          </div>`;
}

// Кнопки «Удалить выбранную / Удалить точку» имеют смысл только при выборе в
// сцене. Дёргается из editor3d при каждом выборе — перерисовывать всю панель
// ради одного состояния кнопки незачем.
function _dSyncSectionActions() {
  const has = (typeof e3dSelectedIdx === 'function') && e3dSelectedIdx() !== null;
  document.querySelectorAll('#d-sb-accordion .needs-sel').forEach(b => { b.disabled = !has; });
  if (dActiveItem === 'facade' || dActiveItem === 'facade2') _dSyncApplyButtons();
  // Ползунки размеров — у выбранного блока террасы.
  if (dActiveItem === 'terrace') _dSyncTerraceSize();
}

// Удалить выбранный в сцене объект активного раздела. Одна кнопка на все
// разделы: что именно удалять, знает сам раздел.
function dDeleteSelected() {
  const sec = dActiveItem;
  if (!sec) return;
  if (sec === 'terrace' || sec === 'pool_terrace') delActiveRect(sec);
  else if (sec === 'steps')     delActiveSteps();
  else if (sec === 'beds')      delActiveBed();
  else if (sec === 'furniture') delActiveFurniture();
  else if (sec === 'facade' || sec === 'facade2') {
    const i = facadeActiveIdx(sec);
    if (i !== null) {
      facadeRects(sec).splice(i, 1);
      setFacadeActiveIdx(sec, null);
      if (typeof _applyFacadeSelection === 'function') _applyFacadeSelection();
      _dSyncSummaryBtn();
    }
  }
  else if (S.pts && S.pts[sec]) delLinePoint(sec);
  if (typeof e3dSync === 'function') e3dSync();
  _dSyncSectionActions();
}

// Раздел, который нельзя открыть, пока не сделано что-то другое. Возвращает
// причину (она же подсказка на кнопке) или '' — ограничений нет.
// Ограждение строится по периметру террасы (railingAutoPoints): без террасы строить
// нечего, раздел был бы пустым (TODO п.4).
function _dSectionBlockedBy(secId) {
  if (secId !== 'railing') return '';
  const hasTerrace = (typeof secRects === 'function')
    && secRects('terrace').some(r => r && r.w > 0 && r.h > 0)
    && S.sections.includes('terrace');
  return hasTerrace ? '' : 'Сначала разметьте террасу — ограждение идёт по её периметру';
}

function _dRenderSidebar() {
  const list = document.getElementById('d-sidebar-list');
  list.innerHTML = D_MENU_ITEMS.map(item => {
    const isActive = dActiveItem === item.id;
    const isCfg = dConfigured.has(item.id);
    // Раздел без выполненного условия (ограждение без террасы) не открывается.
    const needs = _dSectionBlockedBy(item.id);
    // Пока какой-то раздел открыт, остальные приглушаем — так открытый заметнее.
    // Кликабельными они остаются: переключаться между разделами можно свободно,
    // подтверждать («Дальше») больше нечего.
    const isDimmed = !!dActiveItem && !isActive && !needs;
    return `
      <div class="d-sb-row">
        <div class="d-sb-main">
          <button class="d-sb-btn ${isActive ? 'active' : ''} ${isCfg ? 'configured' : ''} ${needs ? 'locked' : ''} ${isDimmed ? 'dimmed' : ''}"
                  data-id="${item.id}"
                  onclick="dClickItem('${item.id}')"
                  ${needs ? `title="${needs}"` : ''}
                  ${needs ? 'disabled' : ''}>
            ${item.lbl}
          </button>
          ${isActive ? _dSectionUiHtml(item.id) : ''}
        </div>
      </div>`;
  }).join('');

  _dSyncSectionActions();
  _dSyncAllRangeFills();
  // Поля параметров рисуются заново — вернуть в них значения из состояния.
  if (dActiveItem === 'terrace') { _dSyncTerraceHeight(); _dSyncTerraceSize(); }
  if (dActiveItem === 'railing') _dSyncRailingEntryUI();
  if (dActiveItem === 'paths') {
    const v = document.getElementById('v-paths-width'), r = document.getElementById('r-paths-width');
    if (v) v.value = S.pathWidth;
    if (r) { r.value = S.pathWidth; _dSyncRangeFill(r); }
  }
  // Тумблеры рисуются из S.toggles: DOM здесь вторичен (см. tgOn).
  document.querySelectorAll('#d-sb-accordion .tg').forEach(tg => {
    if (tg.dataset.id) tg.classList.toggle('on', !!S.toggles[tg.dataset.id]);
  });

  // «Назад» — выход к параметрам дома. Подтверждать разделы больше не нужно,
  // поэтому кнопка видна всегда.
  const backBtn = document.querySelector('.d-sidebar-actions .d-btn-back');
  if (backBtn) {
    backBtn.classList.remove('hidden');
    backBtn.textContent = '← К параметрам дома';
  }

  // Правую панель материалов показываем только когда выбран элемент проекта.
  const panel = document.getElementById('d-panel');
  if (panel) panel.classList.toggle('hidden', !dActiveItem);

  // Открытый раздел «всплывает»: вместе с параметрами ряд становится высоким и
  // у нижних пунктов уезжает за край панели. Прокручиваем список так, чтобы ряд
  // был виден целиком.
  if (dActiveItem) {
    const row = list.querySelector('.d-sb-btn[data-id="' + dActiveItem + '"]');
    const box = row && row.closest('.d-sb-row');
    if (box) requestAnimationFrame(() => box.scrollIntoView({ block: 'nearest' }));
  }

  // На телефоне открытый раздел занимает нижнюю половину экрана, а сверху
  // показывается вид — переключает зоны nav-mobile.js.
  if (typeof mAfterSidebar === 'function') mAfterSidebar();
}

// ══════════════════════════════════════════════
// ОТДЕЛКА ФАСАДА — рамками на стенах в 3D (editor3d.js, kind 'facade'; правка
// 2026-12-18, заказчик). Рамка ведёт себя как прямоугольник террасы: тянется за
// тело и углы, края прилипают к углам дома, проёмам и этажам. Обшивается то,
// что от стены попало в рамку, — проёмы и место над скатом фронтона
// вырезаются сами (facadeRectParts в viewer3d-core.js). Раньше выбирались
// куски стен кликом, ещё раньше — на плане.
// ══════════════════════════════════════════════

// «Ещё одна» — новая рамка отделки на стене, лучше всего обращённой к камере
// (весь первый этаж этой стены; занят — верх, дальше — следующие стены).
function _dFacadeAdd(secId) {
  const r = (typeof facadeNewRect === 'function') ? facadeNewRect(secId) : null;
  if (!r) return false;
  const list = facadeRects(secId);
  // Товар — как у выбранной рамки: обшивают обычно одной доской, а сменить
  // товар у новой рамки — одно нажатие в каталоге.
  const i = facadeActiveIdx(secId);
  const prev = i !== null ? list[i] : (list.length ? list[list.length - 1] : null);
  r.pid = prev ? (prev.pid || null) : ((S.estimate && S.estimate[secId] && S.estimate[secId].id) || null);
  r.color = prev ? (prev.color || null) : null;
  list.push(r);
  setFacadeActiveIdx(secId, list.length - 1);
  return true;
}

// Первая рамка раздела, отложенная до сборки сцены (_dSeedSection). Зовёт
// _applyFacadeSelection (viewer3d-core.js) — она же затем кладёт обшивку.
let _dFacadeSeedPending = null;
function _dFacadeSeedRetry() {
  const sec = _dFacadeSeedPending;
  if (!sec) return;
  _dFacadeSeedPending = null;
  if (dActiveItem !== sec || facadeRects(sec).length) return;
  if (_dFacadeAdd(sec)) {
    setTimeout(() => {
      if (typeof e3dSync === 'function') e3dSync();
      _dSyncSectionActions();
      _dSyncSummaryBtn();
    }, 0);
  }
}

function dFacadeAddRect(secId) {
  const sec = secId || dActiveItem || 'facade';
  if (!_dFacadeAdd(sec)) {
    dToast('На стене, которая смотрит на вас, свободного места нет — поверните вид к другой стене');
    return;
  }
  if (typeof _applyFacadeSelection === 'function') _applyFacadeSelection();
  if (typeof e3dSync === 'function') e3dSync();
  _dSyncSectionActions();
  _dSyncSummaryBtn();
}

// ── Delete (×) button — сбросить настройки конкретной позиции ──
function dDeleteItem(secId) {
  const item = D_SIDEBAR_ITEMS.find(i => i.id === secId);
  const label = item ? item.lbl : secId;
  if (!window.confirm(`Удалить настройки «${label}»?`)) return;

  // Чистим данные позиции
  if (S.pts && S.pts[secId]) S.pts[secId] = [];
  if (RECT_SECTIONS[secId]) { secRects(secId).length = 0; setSecActiveIdx(secId, null); }
  if (secId === 'steps')   { S.stepsList = [{ ...DEFAULT_STEPS_RECT }]; S.activeSteps = 0; }
  if (secId === 'beds')    { S.beds = []; S.activeBed = null; }
  if (secId === 'facade')   { S.wallZones = {}; facadeRects('facade').length = 0; setFacadeActiveIdx('facade', null); }
  if (secId === 'facade2')  { S.wallZones2 = {}; facadeRects('facade2').length = 0; setFacadeActiveIdx('facade2', null); }
  if (secId === 'furniture') { S.furniture = []; S.activeFurniture = null; }
  S.sections = S.sections.filter(s => s !== secId);
  if (S.mats && S.mats[secId]) delete S.mats[secId];
  if (S.elementMat && S.elementMat[secId]) delete S.elementMat[secId];
  if (S.estimate && S.estimate[secId]) delete S.estimate[secId];
  dConfigured.delete(secId);

  // Если удаляемая позиция активна — сбрасываем активность
  if (dActiveItem === secId) {
    dActiveItem = null;
  }

  _dRenderSidebar();
  _dSetPanelLocked(false);
  _dRenderPanelContent();

  // Перестроить 3D
  if (typeof buildScene3d === 'function') {
    setTimeout(() => init3dCanvas('d-slot-workspace'), 50);
  }
}

// ── Фильтры грядок: высота борта и крепёж (TODO.md, этап 2 п.11) ──
// Высота борта применяется сразу к 3D (S.bedH); тип крепежа своего поля у товара
// не имеет — отбор по названию, как у крышки столба ограждения.
// Оба фильтра — МУЛЬТИВЫБОР (TODO п.15): в S.bedFilters лежат массивы значений,
// пустой массив = фильтр не задан. Это фильтры КАТАЛОГА: на 3D они не влияют —
// до выбора товара грядка обозначается местом, после рисуется по товару.
function _bedFilterList(kind) {
  const v = S.bedFilters ? S.bedFilters[kind] : null;
  return Array.isArray(v) ? v : (v == null ? [] : [v]);
}

function _dRenderBedFilters() {
  const hg = document.getElementById('d-bed-h-grid');
  if (hg) {
    const on = _bedFilterList('h');
    hg.innerHTML = BED_HEIGHTS.map(h =>
      `<button class="d-price-btn ${on.includes(h) ? 'selected' : ''}"
               onclick="dSetBedFilter('h', ${h})">
         <span class="d-radio"></span><span class="d-price-txt">${h} мм</span>
       </button>`).join('');
  }
  const mg = document.getElementById('d-bed-mount-grid');
  if (mg) {
    const on = _bedFilterList('mount');
    mg.innerHTML = BED_MOUNTS.map(m =>
      `<button class="d-price-btn ${on.includes(m.id) ? 'selected' : ''}"
               onclick="dSetBedFilter('mount', '${m.id}')">
         <span class="d-radio"></span><span class="d-price-txt">${m.lbl}</span>
       </button>`).join('');
  }
}

// Повторный клик снимает своё значение, остальные выбранные остаются.
// Фильтр только ОТБИРАЕТ КАТАЛОГ и на 3D напрямую не влияет: до выбора товара
// грядка обозначается местом, после — рисуется по товару (высота борта берётся
// из него, см. _bedHeightFromProduct).
function dSetBedFilter(kind, value) {
  const list = _bedFilterList(kind);
  S.bedFilters[kind] = list.includes(value)
    ? list.filter(v => v !== value)
    : list.concat([value]);
  _dRenderBedFilters();
  dShowResults();
}

// ── Фильтр сечения доски (полнотелая / пустотелая) ──
// Мультивыбор, как у ценовых категорий; отбор делает бэкенд предикатом по
// характеристике core_type, поэтому выбор входит в ключ кэша каталога.
// Фильтры каталога по характеристикам товара — сечение доски, направление
// фасадной доски, заполнение забора. Механика у всех одна: набор выбранных
// значений в catFilter(раздел)[key], кнопки в своей сетке в блоке «Фильтры»
// правой панели (D_SECTION_FILTERS),
// отбор на бэкенде предикатом по пути характеристики (одно значение — eq,
// несколько — in). Разделу, где сетки нет, фильтр просто не показывается.
const D_PROP_FILTERS = {
  core:  { grid: 'd-core-grid',  opts: () => CORE_TYPES,       path: () => PropertyPath.CORE_TYPE },
  dir:   { grid: 'd-dir-grid',   opts: () => BOARD_DIRECTIONS, path: () => PropertyPath.BOARD_DIRECTION },
  fence: { grid: 'd-fence-grid', opts: () => FENCE_TYPES,      path: () => PropertyPath.FENCE_TYPE },
};

function _dRenderPropFilters() {
  for (const key of Object.keys(D_PROP_FILTERS)) {
    const cfg = D_PROP_FILTERS[key];
    const grid = document.getElementById(cfg.grid);
    if (!grid) continue;
    const on = catFilter(dActiveItem)[key];
    grid.innerHTML = cfg.opts().map(c =>
      `<button class="d-price-btn ${on.has(c.id) ? 'selected' : ''}"
               onclick="dSelectProp('${key}', '${c.id}')">
         <span class="d-radio"></span><span class="d-price-txt">${c.lbl}</span>
       </button>`).join('');
  }
}

function dSelectProp(key, id) {
  const on = catFilter(dActiveItem)[key];
  if (on.has(id)) on.delete(id); else on.add(id);
  _dRenderPropFilters();
  dShowResults();
}

// Выбранные значения фильтра key у активного раздела — в порядке вариантов.
function _selectedProp(key) {
  const sel = (typeof catFilter === 'function') ? catFilter(dActiveItem)[key] : null;
  if (!sel || !sel.size) return [];
  return D_PROP_FILTERS[key].opts().filter(c => sel.has(c.id)).map(c => c.id);
}

// Крепёж грядки по характеристике каталога components.corner_bracket.type
// ('metal' | 'plastic_joint' | 'plastic_angle' — три значения с 2026-08-27, шарнир
// и угол различимы). Нет характеристики — отбор по названию, как раньше.
function _bedMountMatches(product, mount) {
  const prop = (typeof productProp === 'function') ? productProp(product, PROP_BED_BRACKET) : undefined;
  if (typeof prop === 'string' && prop) return String(prop).toLowerCase() === mount.prop;
  return mount.re.test((product.name || '') + ' ' + (product.previewText || ''));
}

// Тип крепежа выбранного товара → id из BED_MOUNTS ('plastic_hinge',
// 'plastic_angle', 'metal_angle') или null, если определить нечем.
function _bedMountFromProduct(product) {
  for (const m of BED_MOUNTS) if (_bedMountMatches(product, m)) return m.id;
  return null;
}

// Отбор товаров грядок по фильтрам: высота борта и тип крепежа. При мультивыборе
// товар подходит, если совпало ЛЮБОЕ из выбранных значений.
function _bedFilterProducts(products) {
  if (dActiveItem !== 'beds') return products;
  let out = products;
  const hs = _bedFilterList('h');
  if (hs.length) {
    const hit = out.filter(p => {
      const h = _bedHeightFromProduct(p);
      return h !== null && hs.includes(Math.round(h * 1000));
    });
    if (hit.length) out = hit;
    else console.info('[beds] по высоте борта ' + hs.join('/') + ' мм товаров не нашлось —',
                      'показываем все: высота распознаётся по названию товара');
  }
  const on = _bedFilterList('mount');
  if (!on.length) return out;
  const mounts = BED_MOUNTS.filter(x => on.includes(x.id));
  if (!mounts.length) return out;
  const hit = out.filter(p => mounts.some(m => _bedMountMatches(p, m)));
  if (hit.length) return hit;
  console.info('[beds] по фильтру «' + mounts.map(m => m.lbl).join(', ') +
               '» товаров не нашлось — показываем все:',
               'у товаров нет поля с типом крепежа, отбор идёт по названию');
  return out;
}

// ── Фильтры ограждения: крышка столба и его сечение (TODO.md, этап 2 п.5) ──
// Оба — ФИЛЬТРЫ КАТАЛОГА с мультивыбором (TODO п.1), на 3D напрямую не влияют:
// до выбора товара ограждение серое, после — рисуется по товару (сечение столба
// берётся из его названия, см. _railPostWFromProduct). Своих полей под крышку и
// сечение у товара нет, поэтому ищем слова в названии/описании; если под фильтр
// не подходит НИ ОДИН товар раздела, фильтр не применяется — иначе каталог просто
// опустел бы на данных, где этих слов нет.
function _railFilterList(kind) {
  const v = S.railFilters ? S.railFilters[kind] : null;
  return Array.isArray(v) ? v : (v == null ? [] : [v]);
}

function _dRenderRailFilters() {
  const cap = document.getElementById('d-rail-cap-grid');
  if (cap) {
    const on = _railFilterList('cap');
    cap.innerHTML = RAIL_CAP_TYPES.map(t =>
      `<button class="d-price-btn ${on.includes(t.id) ? 'selected' : ''}"
               onclick="dSetRailFilter('cap', '${t.id}')">
         <span class="d-radio"></span><span class="d-price-txt">${t.lbl}</span>
       </button>`).join('');
  }
  const post = document.getElementById('d-rail-post-grid');
  if (post) {
    const on = _railFilterList('postW');
    post.innerHTML = RAIL_POST_WIDTHS.map(w =>
      `<button class="d-price-btn ${on.includes(w) ? 'selected' : ''}"
               onclick="dSetRailFilter('postW', ${w})">
         <span class="d-radio"></span><span class="d-price-txt">${w} мм</span>
       </button>`).join('');
  }
}

// Повторный клик снимает своё значение, остальные выбранные остаются.
function dSetRailFilter(kind, value) {
  const list = _railFilterList(kind);
  S.railFilters[kind] = list.includes(value)
    ? list.filter(v => v !== value)
    : list.concat([value]);
  _dRenderRailFilters();
  dShowResults();
}

// Сечение столба товара (100/125 мм): сначала характеристика каталога
// (components.post.dimensions.width), потом название; не распознали — null.
function _railPostWFromProduct(sample) {
  if (sample && typeof sample.postWidthMm === 'number') return sample.postWidthMm;
  const prop = (typeof productProp === 'function') ? productProp(sample, PROP_RAIL_POST_W) : undefined;
  const pv = parseFloat(prop);
  if (!isNaN(pv) && RAIL_POST_WIDTHS.includes(Math.round(pv))) return Math.round(pv);
  const text = [sample && sample.name, sample && sample.previewText].filter(Boolean).join(' ');
  // Как и у высоты борта грядки: `\b` после «мм» не работает — кириллица в
  // ASCII-семантике не словесный символ, конец слова проверяем явно.
  const re = new RegExp(
    `(?:^|[^\\d])(${RAIL_POST_WIDTHS.join('|')})\\s*(?:мм|mm)(?![а-яёa-z0-9])`, 'i');
  const m = re.exec(text);
  return m ? parseInt(m[1], 10) : null;
}

// Отбор товаров ограждения по виду крышки и сечению столба. При мультивыборе
// товар подходит, если совпало ЛЮБОЕ из выбранных значений. Пустой результат
// означает, что в данных нет таких слов — тогда фильтр игнорируем и пишем в консоль.
function _railingFilterProducts(products) {
  if (dActiveItem !== 'railing') return products;
  let out = products;
  const ws = _railFilterList('postW');
  if (ws.length) {
    const hit = out.filter(p => ws.includes(_railPostWFromProduct(p)));
    if (hit.length) out = hit;
    else console.info('[railing] по сечению столба ' + ws.join('/') + ' мм товаров не нашлось —',
                      'показываем все: сечение распознаётся по названию товара');
  }
  const on = _railFilterList('cap');
  if (!on.length) return out;
  const caps = RAIL_CAP_TYPES.filter(x => on.includes(x.id));
  if (!caps.length) return out;
  const hit = out.filter(p => caps.some(t => _railCapMatches(p, t)));
  if (hit.length) return hit;
  console.info('[railing] по фильтру «' + caps.map(t => t.lbl).join(', ') +
               '» товаров не нашлось — показываем все:',
               'вид крышки не распознан ни по характеристике, ни по названию');
  return out;
}

// Вид крышки столба у товара: характеристика каталога (components.post_cap.type),
// иначе имя назначенного товару GLB (mod_railing_dpk/metal/plastic), иначе слово
// в названии.
// Название учитывается, только если в нём вообще говорится о крышке: слово «ДПК»
// в «Ограждение из ДПК …» относится к материалу ограждения, а не к крышке.
function _railCapMatches(product, capType) {
  const prop = (typeof productProp === 'function') ? productProp(product, PROP_RAIL_CAP) : undefined;
  if (typeof prop === 'string' && prop) return String(prop).toLowerCase() === capType.id;
  const m = /mod_railing_(dpk|metal|plastic)\b/i.exec(product.modelUrl || '');
  if (m) return m[1].toLowerCase() === capType.id;
  const txt = (product.name || '') + ' ' + (product.previewText || '');
  return /крышк|колпач|колпак|cap/i.test(txt) && capType.re.test(txt);
}

// ── Короткое сообщение поверх рабочей области ──
// Редакторы объясняют им отказ: «точка ближе 3 м», «сначала выберите точку» и т.п.
// Функция вызывалась из canvas.js и отсюда, но НИГДЕ не была определена: часть
// вызовов молча гасилась проверкой `typeof dToast === 'function'`, а три вызова
// (бассейн, калитка, вход в ограждении) падали с ReferenceError.
let _dToastTimer = null;
function dToast(msg) {
  let el = document.getElementById('d-toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'd-toast';
    el.className = 'd-toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(_dToastTimer);
  _dToastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

// ── Бассейн на террасе у бассейна (TODO.md, этап 2 п.14) ──
// Кнопка ставит бассейн выбранной формы; повторное нажатие той же формы убирает,
// другой — меняет форму, сохраняя место и размер. Модели нет: это геометрия с
// задаваемыми на плане размерами.
function dSetPool(kind) {
  if (S.pool && S.pool.kind === kind) {
    S.pool = null;
  } else if (S.pool) {
    S.pool = { ...S.pool, kind };
    if (kind === 'round') { const s = Math.max(S.pool.w, S.pool.h); S.pool.w = s; S.pool.h = s; }
  } else {
    if (!secRects('pool_terrace').length) { dToast('Сначала разметьте террасу у бассейна'); return; }
    S.pool = poolDefault(kind);
  }
  if (typeof drawRectCanvas === 'function') drawRectCanvas('pool_terrace');
  if (typeof onParamChange === 'function') onParamChange();
}

// ── «Калитка» в заборе (TODO.md, этап 2 п.8) ──
// Логика как у входа в ограждении: место фиксированной ширины 1 м. Повторное
// нажатие калитку убирает. Отдельной модели калитки пока нет: в 3D створка строится
// секцией забора той же ширины (просвета нет, см. _fenceGateLeaf), а в смету уходит
// gateCount = 1 — длина забора при этом считается по всей разметке, без вычета.
function dFenceGate() {
  if (S.fenceGate) {
    S.fenceGate = null;
  } else {
    const g = (typeof fenceGateDefault === 'function') ? fenceGateDefault() : null;
    if (!g) { dToast('Нужен участок забора длиннее 1.4 м — калитке нужно место'); return; }
    S.fenceGate = g;
  }
  if (typeof drawSnapCanvas === 'function') drawSnapCanvas('fence');
  if (typeof onParamChange === 'function') onParamChange();
}

// ── «Обозначить вход» в ограждении (TODO.md, этап 2 п.4) ──
// Ставит разрыв на самом длинном свободном участке периметра — ПО ОДНОМУ НА КАЖДУЮ
// независимую террасу (правка 2026-08-30): у отдельно стоящих террас свои контуры,
// и одного общего входа им мало. Точки входа двигаются в сцене, ступени в
// проходе следуют за ним.
// Правка 2026-11-23: окно «Проход в ограждении» убрано. «Обозначить вход» ставит
// вход шириной RAIL_ENTRY_W, и в настройках появляется ползунок «Ширина
// прохода» (центры проходов остаются на месте). Пока вход стоит, кнопка
// называется «Убрать вход» и убирает его.
const D_ENTRY_W_MIN = 0.6, D_ENTRY_W_MAX = 4, D_ENTRY_W_STEP = 0.1;    // м

function _dHasRailingEntry() {
  return Array.isArray(S.railingEntries) && S.railingEntries.some(e => e);
}

// Ширина первого стоящего прохода (у отдельно стоящих террас их несколько,
// ползунок меняет все сразу).
function _dRailingEntryW() {
  const list = Array.isArray(S.railingEntries) ? S.railingEntries : [];
  const li = list.findIndex(e => e);
  const w = (li >= 0 && typeof railingEntryWidth === 'function') ? railingEntryWidth(li) : null;
  return w || ((typeof RAIL_ENTRY_W !== 'undefined') ? RAIL_ENTRY_W : 1);
}

function dRailingEntry() {
  const prev = (typeof _railingEntryStepRects === 'function') ? _railingEntryStepRects() : null;
  if (_dHasRailingEntry()) {
    S.railingEntries = [];
    _dRailingEntryChanged(null);
  } else {
    const list = (typeof railingDefaultEntries === 'function') ? railingDefaultEntries() : [];
    if (!list.some(e => e)) { dToast('Сначала разметьте террасу — проход ставится на её периметре'); return; }
    S.railingEntries = list;
    _dRailingEntryChanged(prev);
  }
  _dSyncRailingEntryUI();
}

// Ползунок и поле «Ширина прохода».
function dSetRailingEntryWidth(v) {
  if (!_dHasRailingEntry()) return;
  const n = parseFloat(String(v).replace(',', '.'));
  if (!isFinite(n)) return;
  const width = Math.round(Math.min(D_ENTRY_W_MAX, Math.max(D_ENTRY_W_MIN, n)) * 100) / 100;
  // Места ступеней в проходах ДО изменения: по ним ступени найдут свой проход.
  const prev = (typeof _railingEntryStepRects === 'function') ? _railingEntryStepRects() : null;
  if (typeof railingSetEntryWidth === 'function') railingSetEntryWidth(width);
  _dRailingEntryChanged(prev);
  _dSyncRailingEntryUI(width);
}

// Участок ограждения короче заданного — проход встал уже: говорим об этом
// (по окончании протяжки ползунка, а не на каждый его шаг).
function dRailingEntryWidthDone() {
  const want = parseFloat(String((document.getElementById('r-rail-entry') || {}).value || ''));
  const got = _dRailingEntryW();
  if (want && got < want - 0.01) {
    dToast(`Проход ${String(Math.round(got * 100) / 100).replace('.', ',')} м — шире на этом участке не помещается`);
  }
  _dSyncRailingEntryUI();
}

// Кнопка, ползунок и поле — по состоянию. want — значение, которое тянут на
// ползунке: пока его не меняем на фактическое, иначе ползунок дёргался бы.
function _dSyncRailingEntryUI(want) {
  const box = document.getElementById('d-rail-entry-param');
  if (!box) return;
  const has = _dHasRailingEntry();
  box.style.display = has ? '' : 'none';
  const btn = [...document.querySelectorAll('#d-sb-accordion .d-canvas-btn')]
    .find(b => (b.getAttribute('onclick') || '').startsWith('dRailingEntry('));
  if (btn) btn.textContent = has ? 'Убрать вход' : 'Обозначить вход';
  if (!has) return;
  const v = Math.round((want != null ? want : _dRailingEntryW()) * 100) / 100;
  const inp = document.getElementById('v-rail-entry'), rng = document.getElementById('r-rail-entry');
  if (inp && document.activeElement !== inp) inp.value = v;
  if (rng) { rng.value = v; _dSyncRangeFill(rng); }
}

function _dRailingEntryChanged(prev) {
  if (typeof _railingSync === 'function') _railingSync();
  if (typeof stepsFitToRailingEntries === 'function' && prev && prev.length) stepsFitToRailingEntries(prev);
  if (typeof drawSnapCanvas === 'function') drawSnapCanvas('railing');
  if (typeof onParamChange === 'function') onParamChange();
  if (typeof e3dSync === 'function') e3dSync();
}

// ── «Удалить всё» — раздел возвращается в нулевое состояние ──
// (этап 2 п.2). Данные чистятся, редактор закрывается, раздел перестаёт быть
// настроенным: кнопки «Изменить» у него больше нет, следующий клик по разделу
// открывает редактор заново, как при первом заходе (TODO п.3). Раньше редактор
// оставался открытым и сразу подставлял стартовую разметку — «удалить всё» на
// экране выглядело как «переставить заново».
// «Удалить всё» работает сразу, без окна «Подтвердите действие…» (правка
// 2026-09-26): цена ошибки невысока — раздел размечается заново за минуту, — а
// системное окно браузера пугало.
function dResetSection(secId) {
  if (S.pts && S.pts[secId]) S.pts[secId] = [];
  if (RECT_SECTIONS[secId]) { secRects(secId).length = 0; setSecActiveIdx(secId, null); }
  if (secId === 'steps')     { S.stepsList = [{ ...DEFAULT_STEPS_RECT }]; S.activeSteps = 0; }
  if (secId === 'beds')      { S.beds = []; S.activeBed = null; }
  if (secId === 'furniture') { S.furniture = []; S.activeFurniture = null; }
  if (secId === 'facade' || secId === 'facade2') {
    if (secId === 'facade2') S.wallZones2 = {}; else S.wallZones = {};
    facadeRects(secId).length = 0;
    setFacadeActiveIdx(secId, null);
  }
  if (secId === 'fence')     S.fenceGate = null;
  if (secId === 'beds')      S.bedFilters = { h: [], mount: [] };
  if (secId === 'pool_terrace') S.pool = null;
  if (secId === 'railing') { S.railingEntries = []; S.railFilters = { cap: [], postW: [] }; S.railPostW = null; }
  if (S.mats && S.mats[secId]) delete S.mats[secId];
  if (S.elementMat && S.elementMat[secId]) delete S.elementMat[secId];
  if (S.estimate && S.estimate[secId]) delete S.estimate[secId];

  // Раздел больше не настроен: закрываем редактор, убираем его из проекта.
  S.sections = S.sections.filter(s => s !== secId);
  dConfigured.delete(secId);
  if (dActiveItem === secId) {
    dActiveItem = null;
    if (typeof e3dSetSection === 'function') e3dSetSection(null);
    _dSyncSectionHint();
  }

  _dRenderSidebar();
  _dSetPanelLocked(!dActiveItem);
  if (dActiveItem) _dRenderPanelContent();
  if (typeof buildScene3d === 'function') setTimeout(() => init3dCanvas('d-slot-workspace'), 50);
}

// ── Клик по кнопке раздела ──
// Кнопок «Изменить» и «Дальше» больше нет: клик делает раздел активным, и он
// сразу и редактируется в сцене, и получает товары из каталога справа.
function dClickItem(secId) {
  const item = D_SIDEBAR_ITEMS.find(i => i.id === secId);
  if (!item) return;
  // Раздел с невыполненным условием (ограждение без террасы) не открываем.
  const blocked = _dSectionBlockedBy(secId);
  if (blocked) { dToast(blocked); return; }
  if (dActiveItem === secId) return;
  _dSelectItem(secId);
}

// ── Сделать раздел активным ──
function _dSelectItem(secId) {
  dActiveItem = secId;

  const fresh = !S.sections.includes(secId);
  if (fresh) S.sections.push(secId);
  _dSeedSection(secId, fresh);
  // Ступени при создании сразу получают материал под доску террасы — той же фирмы
  // и цвета. Если пользователь уже выбрал свой, подбор его не тронет.
  if (secId === 'steps') _syncDefaultStepsProduct();
  // Раздел считается настроенным, как только в нём есть объекты: подтверждать
  // («Дальше») больше нечего.
  if (_dSectionHasContent(secId)) dConfigured.add(secId);

  // Map active item to curSec for material application
  const secIdx = SECS.findIndex(s => s.id === secId);
  if (secIdx >= 0) S.curSec = 0; // getActive returns single item

  _dRenderSidebar();
  _dSetPanelLocked(false);
  _dRenderPanelContent();
  _dLinkOnEnter(secId);
  if (typeof e3dSetSection === 'function') e3dSetSection(secId);
  _dSyncSectionHint();
  _dShowEditorHint(secId);

  // Rebuild 3D
  if (typeof buildScene3d === 'function') {
    setTimeout(() => {
      init3dCanvas('d-slot-workspace');
    }, 50);
  }
}

// В разделе есть хоть один объект? От этого зависит отметка «настроен» —
// раньше её ставила кнопка «Дальше».
function _dSectionHasContent(secId) {
  if (RECT_SECTIONS[secId]) return secRects(secId).length > 0;
  if (secId === 'steps')     return (S.stepsList || []).length > 0;
  if (secId === 'beds')      return (S.beds || []).length > 0;
  if (secId === 'furniture') return (S.furniture || []).length > 0;
  if (secId === 'facade' || secId === 'facade2') {
    return facadeRects(secId).length > 0 || Object.keys(facadeZones(secId)).length > 0;
  }
  if (S.pts && S.pts[secId]) return S.pts[secId].length > 0;
  return true;
}

// Стартовая разметка раздела при первом открытии. Раньше её создавали
// init*Canvas редакторов (initRectCanvas, initBedsCanvas, initSnapCanvas);
// редакторы убраны, а заготовка нужна — иначе в сцене нечего выбирать.
function _dSeedSection(secId, fresh) {
  if (RECT_SECTIONS[secId]) {
    const rects = secRects(secId);
    if (rects.length === 0) { rects.push(_defaultRect(secId)); setSecActiveIdx(secId, 0); }
    else if (secActiveIdx(secId) === null) setSecActiveIdx(secId, 0);
    return;
  }
  if (secId === 'beds') {
    if (!S.beds || S.beds.length === 0) { S.beds = [_defaultBed()]; S.activeBed = 0; }
    return;
  }
  // Первая лестница — в проход ограждения террасы, если он есть
  // (stepsPlaceAtRailingEntry), иначе у длинной свободной стороны террасы
  // (stepsPlaceAtTerrace); при повторном открытии раздела её положение не трогаем.
  if (secId === 'steps') {
    if (fresh && stepsAll().length === 1 && typeof stepsPlaceAtTerrace === 'function'
        && !stepsPlaceAtRailingEntry()) stepsPlaceAtTerrace();
    _stepsNormalize();
    return;
  }
  if (secId === 'railing') { _railingSync(); return; }
  // Отделка фасада: первая рамка — на стене, лучше всего обращённой к камере.
  if ((secId === 'facade' || secId === 'facade2') && !facadeRects(secId).length
      && !Object.keys(facadeZones(secId)).length) {
    // Сцены ещё нет (на телефоне вид собирается, когда раздел уже открыт) —
    // рамка встанет сразу после сборки (_dFacadeSeedRetry).
    if (!_dFacadeAdd(secId)) _dFacadeSeedPending = secId;
    return;
  }
  // Дорожки и забор заготовки НЕ получают: линия рисуется кликами по земле
  // (клик — начало отрезка, второй клик — конец), см. editor3d.js.
}

// ── Подсказка активного раздела ──
// Тексты — в hints.js (D_SECTION_HINTS, D_HINT_REV). Висит постоянной плашкой в
// углу вида, пока раздел открыт (как раньше над планом): всплывающее окно «один
// раз за сессию» пользователь не мог вернуть, а работа в сцене без напоминания
// о жестах неочевидна.

// Всплывающее окно при ПЕРВОМ заходе в раздел — в дополнение к плашке в углу:
// смену текста в углу легко не заметить, а первый заход требует прочитать жесты.
// Помним показанные разделы в рамках сессии.
const _dHintShown = new Set();

// Заголовок раздела в подсказке и правой панели. У грядки — с размером
// (правка 2026-11-23): все грядки каталога одного габарита, 3×1 м.
function _dSectionTitle(secId) {
  const item = D_SIDEBAR_ITEMS.find(i => i.id === secId);
  if (!item) return '';
  if (secId === 'beds' && typeof BED_LEN !== 'undefined') return `${item.lbl} (${BED_LEN}х${BED_WID} метр)`;
  return item.lbl;
}

// Текст подсказки раздела. На телефоне жесты другие («касание» вместо «клик»),
// поэтому мобильная раскладка подменяет формулировки через mHintText.
function _dHintText(secId) {
  const m = (typeof mHintText === 'function') ? mHintText(secId) : '';
  return m || D_SECTION_HINTS[secId] || '';
}

function _dShowEditorHint(secId) {
  if (_dHintShown.has(secId)) return;
  const text = _dHintText(secId);
  if (!text) return;
  _dHintShown.add(secId);
  // На телефоне окна показываются очередью (mHintTake): при первом заходе их
  // может совпасть несколько, и они перекрывали бы друг друга.
  // Номер редакции подсказки входит в ключ памяти: изменилась логика раздела —
  // подсказку надо показать заново тем, кто видел старую.
  const rev = D_HINT_REV[secId] ? '@' + D_HINT_REV[secId] : '';
  if (typeof mHintTake === 'function'
      && mHintTake('sec:' + secId + rev, _dSectionTitle(secId), text)) return;
  const ov = document.getElementById('d-hint-overlay');
  const body = document.getElementById('d-hint-text');
  const title = document.getElementById('d-hint-title');
  if (!ov || !body) return;
  if (title) title.textContent = _dSectionTitle(secId);
  body.textContent = text;
  ov.classList.add('active');
}

// Плашка сворачивается влево кнопкой «<» / «>» (правка 2026-11-20): свёрнутой
// остаётся одна кнопка у края вида. Состояние общее для всех разделов.
let _dHintCollapsed = false;

function _dSyncSectionHint() {
  const el = document.getElementById('d-3d-hint');
  if (!el) return;
  const txt = document.getElementById('d-3d-hint-text');
  const text = (dStep === 3 && dActiveItem) ? _dHintText(dActiveItem) : '';
  if (txt) txt.textContent = text;
  el.classList.toggle('empty', !text);
  el.classList.toggle('collapsed', _dHintCollapsed);
  const tg = document.getElementById('d-3d-hint-tg');
  if (tg) {
    tg.textContent = _dHintCollapsed ? '>' : '<';
    tg.title = _dHintCollapsed ? 'Показать подсказку' : 'Свернуть подсказку';
  }
}

function dToggleSectionHint() {
  _dHintCollapsed = !_dHintCollapsed;
  _dSyncSectionHint();
}

// Стартовый экран (правка 2026-11-13; с 2026-11-20 и на телефоне — вместо
// окна-приветствия): «НАЧАТЬ» открывает выбор дома. Пока он открыт, мобильная
// очередь подсказок ждёт (dWelcomeOpen), закрыли — показывает накопленное.
function dStart() {
  const el = document.getElementById('d-start');
  if (el) el.classList.remove('active');
  if (typeof mHintClosed === 'function') mHintClosed();
}

function dWelcomeOpen() {
  const el = document.getElementById('d-start');
  return !!(el && el.classList.contains('active'));
}

function dHideEditorHint() {
  const ov = document.getElementById('d-hint-overlay');
  if (ov) ov.classList.remove('active');
  // Закрыли одно окно — мобильная очередь показывает следующее.
  if (typeof mHintClosed === 'function') mHintClosed();
}

// ── Подсказка по управлению 3D — всплывающим окном при ПЕРВОМ запуске ──
// Текст — HINT_3D_TEXT в hints.js.
let _d3dHintShown = false;

function dShow3dHint() {
  // WebGL недоступен — вместо вида окно с рекомендациями (webgl-guard.js), и
  // подсказка по управлению видом закрывала бы его.
  if (typeof glProbe === 'function' && !(GL_GUARD.probe || glProbe()).ok) return;
  // На телефоне вид появляется только в открытом разделе, и жесты там другие —
  // подсказку показывает мобильная очередь (mHintTake).
  if (typeof mHintTake === 'function'
      && mHintTake('view3d', 'Управление видом', HINT_3D_TEXT)) return;
  if (_d3dHintShown) return;
  const ov = document.getElementById('d-hint-overlay');
  const body = document.getElementById('d-hint-text');
  const title = document.getElementById('d-hint-title');
  if (!ov || !body) return;
  _d3dHintShown = true;
  if (title) title.textContent = 'Управление видом';
  body.textContent = HINT_3D_TEXT;
  ov.classList.add('active');
}

// ── Назад (кнопка внизу сайдбара) ──
function dBack() {
  dGoTo(2);
}

// ── Panel lock/unlock ──
// Правая панель во время canvas-настройки не блокируется, а ПРЯЧЕТСЯ: полупрозрачный
// каталог с подписью «(заблокировано)» сбивал — непонятно, можно ли с ним работать.
function _dSetPanelLocked(locked) {
  const panel = document.getElementById('d-panel');
  if (panel) panel.classList.toggle('hidden', locked);
}

// Кнопка сметы: на шаге 3 показывается ВСЕГДА и активной. Раньше она ждала первого
// применённого товара и до тех пор просто отсутствовала — пользователь не понимал,
// куда она делась. Пустую смету объясняет сам экран («Товары ещё не выбраны»).
function _dSyncSummaryBtn() {
  const btn = document.getElementById('d-btn-summary');
  if (!btn) return;
  const show = (dStep === 3);
  btn.style.display = show ? '' : 'none';
  const shot = document.getElementById('d-btn-shot');
  if (shot) shot.style.display = show ? '' : 'none';
  // Кнопка живёт внизу правой панели: прячем и контейнер, иначе остаются
  // его отступы пустой полосой под списком товаров.
  const footer = btn.closest('.d-panel-footer');
  if (footer) footer.classList.toggle('hidden', !show);
}

// ── Снимки рендера (правка 2026-11-01) ──
// «Снимок» в правой панели сохраняет текущий вид сцены — до D_SHOTS_MAX кадров.
// Снимки показываются миниатюрами над кнопкой и крупно в смете, а с заявкой
// уходят изображениями на первый лист сметы в письме (saveProjectToServer,
// project-io.js; правка 2026-11-13). Хранятся только в памяти страницы — в
// описание проекта не входят. Слой редактора (контуры, маркеры) на время кадра прячется:
// снимок — это рендер, а не экран редактирования; подписи размеров — HTML
// поверх канваса, в кадр они не попадают.
const D_SHOTS_MAX = 3;
const D_SHOT_MAX_W = 1600;    // px — длинная сторона кадра; больше смете не нужно
let _dShots = [];             // dataURL (JPEG)

function dTakeShot() {
  if (_dShots.length >= D_SHOTS_MAX) {
    dToast(`Снимков уже ${D_SHOTS_MAX} — удалите лишний, чтобы сделать новый`);
    return;
  }
  if (typeof threeState === 'undefined' || !threeState || !threeState.renderer) {
    dToast('3D-вид недоступен — снимок не сделать');
    return;
  }
  const { renderer, scene, camera } = threeState;
  const layer = (typeof E3D !== 'undefined' && E3D.group) ? E3D.group : null;
  const was = layer ? layer.visible : true;
  let url = null;
  try {
    if (layer) layer.visible = false;
    // Канвас без preserveDrawingBuffer: читать его можно только сразу после
    // отрисовки, в той же задаче, — поэтому рисуем кадр здесь же.
    renderer.render(scene, camera);
    const src = renderer.domElement;
    const k = Math.min(1, D_SHOT_MAX_W / Math.max(src.width, src.height));
    const c = document.createElement('canvas');
    c.width = Math.round(src.width * k);
    c.height = Math.round(src.height * k);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    url = c.toDataURL('image/jpeg', 0.88);
  } catch (e) {
    console.warn('[shot]', e);
  } finally {
    if (layer) layer.visible = was;
  }
  if (!url) { dToast('Не удалось сделать снимок'); return; }
  _dShots.push(url);
  _dRenderShots();
  dToast(`Снимок ${_dShots.length} из ${D_SHOTS_MAX} — он будет в смете`);
}

function dRemoveShot(i) {
  _dShots.splice(i, 1);
  _dRenderShots();
}

function _dRenderShots() {
  const host = document.getElementById('d-shots');
  if (host) {
    host.innerHTML = _dShots.map((u, i) => `
      <div class="d-shot">
        <img src="${u}" alt="Снимок ${i + 1}" onclick="dShowPhoto(event, _dShots[${i}])">
        <button class="d-shot-del" title="Удалить снимок" onclick="dRemoveShot(${i})">×</button>
      </div>`).join('');
  }
  const btn = document.getElementById('d-btn-shot');
  if (btn) {
    btn.textContent = _dShots.length ? `Снимок (${_dShots.length}/${D_SHOTS_MAX})` : 'Снимок';
    btn.classList.toggle('full', _dShots.length >= D_SHOTS_MAX);
  }
}

// Блок снимков в смете; пусто — ничего.
function _dShotsSummaryHtml() {
  if (!_dShots.length) return '';
  return `<div class="est-shots">
      <div class="est-title">Снимки</div>
      ${_dShots.map((u, i) => `<img class="est-shot" src="${u}" alt="Снимок ${i + 1}"
            onclick="dShowPhoto(event, _dShots[${i}])">`).join('')}
    </div>`;
}

// ══════════════════════════════════════════════
// RIGHT PANEL — Materials / Catalog
// ══════════════════════════════════════════════
function _dRenderPanelContent() {
  const secId = dActiveItem;
  if (!secId) return;

  const item = D_SIDEBAR_ITEMS.find(i => i.id === secId);
  const panelTitle = document.getElementById('d-panel-title');
  // У забора высота задана жёстко (FENCE_H) и в настройках её нет — показываем
  // прямо в заголовке каталога, чтобы не искать её в другом месте.
  if (panelTitle) {
    panelTitle.textContent = !item ? 'Материалы'
      : (secId === 'fence' ? `${item.lbl} (высота ${(+S.fenceH).toFixed(2)} м)` : _dSectionTitle(secId));
  }

  // Дефолтный раздел каталога для текущего элемента (сбрасываем явный выбор при
  // смене элемента/подрежима). Для ограждения террасы — раздел «Ограждения террасы».
  const defSec = (typeof CONSTRUCTION_TO_SECTION !== 'undefined') ? CONSTRUCTION_TO_SECTION[secId] : null;
  S.catSection = defSec || null;

  // Палитра цветов у каждого элемента своя: выбранные для прошлого элемента цвета,
  // которых нет в текущей палитре, вычищаем — иначе невидимый выбор фильтрует выдачу.
  const _palette = new Set(_elementColors(secId).map(c => c.id));
  const _f = catFilter(secId);
  _f.colors = new Set([..._f.colors].filter(n => _palette.has(n)));

  _dRenderFilters();

  // Auto-show catalog results (селектор раздела и блок образцов убраны из UI)
  dShowResults();
}

// ── ФИЛЬТРЫ КАТАЛОГА (правая панель) ──
// Цвет и цена — у всех разделов; специфические (доска, направление доски,
// заполнение забора, высота борта и крепёж грядки, крышка и сечение столба)
// добавляются своему разделу сверху — D_SECTION_FILTERS. Блок свёрнут по
// умолчанию: развёрнутый он занимает половину панели и оттесняет карточки.
let _dFiltersOpen = false;

function _dRenderFilters() {
  // Фильтры с сервера есть — рисуем их, локальные блоки прячем.
  const dyn = _dDynReady(_activeSectionId());
  _dRenderDynFilters(dyn);
  for (const id of ['d-spec-filters', 'd-color-section', 'd-price-section']) {
    const el = document.getElementById(id);
    if (el) el.style.display = dyn ? 'none' : '';
  }
  if (dyn) { _dSyncFiltersBox(); return; }
  const spec = document.getElementById('d-spec-filters');
  if (spec) spec.innerHTML = D_SECTION_FILTERS[dActiveItem] || '';
  _dRenderRailFilters();
  _dRenderBedFilters();
  _dRenderPropFilters();
  _dRenderColorGrid();
  _dRenderPriceGrid();
  _dSyncFiltersBox();
}

// ── Фильтры каталога с сервера (правка 2026-11-13) ──
// GET /api/v1/products/filters/?tags=… отдаёт фильтры категории и их значения
// (catalog_api.md, «Какие фильтры есть у категории»): цвет, цена, ценовая
// категория, бренд, размеры, сечение доски, крышка и столб ограждения… Новое
// поле товара появляется в панели само, без правки фронта. Выбор хранится в
// catFilter(раздел).dyn ({key: Set(JSON значения)}) и dynRange ({key: {min, max}});
// в фильтры запроса его переводит ResourceManager.filtersFromSelection. Сервер
// фильтров не отдал (ошибка, старый бэкенд) — работает прежняя локальная панель.
const _dDyn = {};   // теги через запятую → { state: 'loading'|'ok'|'err', filters }

// Подписи значений, о которых договорились в интерфейсе раньше серверных.
const DYN_VALUE_LABELS = {
  price_category: { budget: 'Эконом', balance: 'Средний', premium: 'Премиум' },
};
// Выбор, с которым раздел открывается впервые (как CAT_FILTER_DEFAULTS).
const DYN_FILTER_DEFAULTS = {
  terrace: { core_type: ['hollow'] },
};

// Теги, по которым запрашивается раздел каталога (они же — категория фильтров).
function _dSectionTags(sectionId) {
  const tag = (typeof SECTION_TAGS !== 'undefined') ? SECTION_TAGS[sectionId] : null;
  const merge = ((typeof SECTION_MERGE !== 'undefined') && SECTION_MERGE[sectionId]) || [];
  return tag ? [tag, ...merge.map(id => SECTION_TAGS[id]).filter(Boolean)] : [];
}

// Набор фильтров раздела, если он загружен и не пуст; иначе null.
function _dDynReady(sectionId) {
  const tags = _dSectionTags(sectionId);
  const d = tags.length ? _dDyn[tags.join(',')] : null;
  return (d && d.state === 'ok' && d.filters.length) ? d : null;
}

// Запускает загрузку набора фильтров раздела; возвращает её состояние.
function _dDynEnsure(sectionId) {
  const tags = _dSectionTags(sectionId);
  if (!tags.length || _catalogDown) return 'err';
  const key = tags.join(',');
  if (_dDyn[key]) return _dDyn[key].state;
  const rm = _getRM();
  if (!rm || typeof rm.getFilters !== 'function') { _dDyn[key] = { state: 'err', filters: [] }; return 'err'; }
  const d = _dDyn[key] = { state: 'loading', filters: [] };
  rm.getFilters(tags)
    .then(res => {
      d.filters = (res && Array.isArray(res.filters)) ? res.filters : [];
      d.state = res ? 'ok' : 'err';
      if (!res) console.warn('[catalog] фильтры категории не пришли — локальная панель:', key);
    })
    .catch(e => { console.warn('[catalog] фильтры категории', key, e); d.state = 'err'; })
    .then(() => {
      if (_dSectionTags(_activeSectionId()).join(',') !== key) return;
      _dRenderFilters();
      dShowResults();
    });
  return 'loading';
}

// Выбор пользователя в виде, который понимает filtersFromSelection: значения —
// в исходном типе (20 и "20" для сервера разные). Ключи, которых нет в наборе
// раздела, пропускаются.
function _dDynSelection(dyn) {
  const f = catFilter(dActiveItem);
  if (!f.dyn) f.dyn = {};
  if (!f.dynRange) f.dynRange = {};
  if (!f.dynSeeded) {
    f.dynSeeded = true;
    const def = DYN_FILTER_DEFAULTS[dActiveItem] || {};
    for (const k of Object.keys(def)) f.dyn[k] = new Set(def[k].map(v => JSON.stringify(v)));
  }
  const out = {};
  for (const flt of dyn.filters) {
    if (flt.type === 'range') {
      const r = f.dynRange[flt.key];
      if (r && (typeof r.min === 'number' || typeof r.max === 'number')) out[flt.key] = { ...r };
      continue;
    }
    const sel = f.dyn[flt.key];
    if (!sel || !sel.size) continue;
    const vals = (flt.values || []).filter(v => sel.has(JSON.stringify(v.value))).map(v => v.value);
    if (vals.length) out[flt.key] = vals;
  }
  return out;
}

const _dEsc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function _dDynColorHex(name) {
  const hex = (typeof CATALOG_COLOR_HEX !== 'undefined') ? CATALOG_COLOR_HEX : {};
  if (hex[name]) return hex[name];
  const norm = _colorNorm(name);
  const k = Object.keys(hex).find(n => _colorNorm(n) === norm);
  return k ? hex[k] : '#999999';
}

function _dRenderDynFilters(dyn) {
  const host = document.getElementById('d-dyn-filters');
  if (!host) return;
  if (!dyn) { host.innerHTML = ''; host.style.display = 'none'; return; }
  host.style.display = '';
  const f = catFilter(dActiveItem);
  _dDynSelection(dyn);                      // засевает выбор по умолчанию
  host.innerHTML = dyn.filters.map((flt, fi) => {
    const title = `<div class="d-color-title">${_dEsc(flt.label || flt.key)}${flt.unit && flt.type === 'range' ? ', ' + _dEsc(flt.unit) : ''}:</div>`;
    if (flt.type === 'range') {
      const r = f.dynRange[flt.key] || {};
      const box = (b, ph) => `<input class="d-dyn-range" type="text" inputmode="numeric"
          placeholder="${b === 'min' ? 'от' : 'до'} ${Math.round(ph)}" value="${typeof r[b] === 'number' ? r[b] : ''}"
          onchange="dSetDynRange(${fi}, '${b}', this.value)">`;
      return `<div class="d-color-section">${title}
          <div class="d-dyn-range-row">${box('min', flt.min)}<span>—</span>${box('max', flt.max)}</div></div>`;
    }
    const sel = f.dyn[flt.key] || new Set();
    const vals = flt.values || [];
    if (flt.param === 'colors') {
      return `<div class="d-color-section">${title}<div class="d-color-grid">${vals.map((v, vi) =>
        `<div class="d-color-dot ${sel.has(JSON.stringify(v.value)) ? 'selected' : ''}"
              data-label="${_dEsc(v.label)}" style="background:${_dDynColorHex(String(v.value))};"
              onclick="dToggleDyn(${fi}, ${vi})"></div>`).join('')}</div></div>`;
    }
    const labels = DYN_VALUE_LABELS[flt.key] || {};
    return `<div class="d-color-section">${title}<div class="d-price-grid">${vals.map((v, vi) => {
      const lbl = labels[v.value] || (v.label + (flt.unit ? ' ' + flt.unit : ''));
      return `<button class="d-price-btn ${sel.has(JSON.stringify(v.value)) ? 'selected' : ''}"
                      title="${_dEsc(v.count != null ? v.count + ' шт.' : '')}"
                      onclick="dToggleDyn(${fi}, ${vi})">
                <span class="d-radio"></span><span class="d-price-txt">${_dEsc(lbl)}</span>
              </button>`;
    }).join('')}</div></div>`;
  }).join('');
}

// Повторный клик снимает значение; значения одного фильтра складываются по ИЛИ.
function dToggleDyn(fi, vi) {
  const dyn = _dDynReady(_activeSectionId());
  if (!dyn) return;
  const flt = dyn.filters[fi], v = flt && (flt.values || [])[vi];
  if (!v) return;
  const f = catFilter(dActiveItem);
  const sel = f.dyn[flt.key] || (f.dyn[flt.key] = new Set());
  const id = JSON.stringify(v.value);
  if (sel.has(id)) sel.delete(id); else sel.add(id);
  _dRenderDynFilters(dyn);
  dShowResults();
}

function dSetDynRange(fi, bound, text) {
  const dyn = _dDynReady(_activeSectionId());
  if (!dyn) return;
  const flt = dyn.filters[fi];
  if (!flt) return;
  const f = catFilter(dActiveItem);
  const r = f.dynRange[flt.key] || (f.dynRange[flt.key] = {});
  const n = parseFloat(String(text).replace(',', '.').replace(/\s/g, ''));
  if (isFinite(n) && n >= 0) r[bound] = n; else delete r[bound];
  dShowResults();
}

function _dSyncFiltersBox() {
  const box = document.getElementById('d-filters-box');
  const btn = document.getElementById('d-filters-toggle');
  if (box) box.classList.toggle('open', _dFiltersOpen);
  if (btn) btn.classList.toggle('open', _dFiltersOpen);
}

function dToggleFilters() {
  _dFiltersOpen = !_dFiltersOpen;
  _dSyncFiltersBox();
}

// «Применить» в фильтрах (правка 2026-11-20): выбор уже применён — кнопка
// закрывает блок и возвращает к началу выдачи.
function dApplyFilters() {
  _dFiltersOpen = false;
  _dSyncFiltersBox();
  const list = document.getElementById('d-mat-list');
  if (list) list.scrollTop = 0;
}


// Элементы с настилом — материал у каждого свой (S.elementMat[el]).
// Забор здесь же: его планки текстурируются товаром как настил (остальные части
// модуля красятся сплошным цветом в buildFence3d) — TODO.md → ЗАБОРЫ.
const DECK_MAT_ELEMENTS = ['terrace', 'steps', 'paths', 'beds', 'pool_terrace', 'fence',
                           'railing'];
// Текущий активный элемент красится как настил? (Ограждение террасы — нет.)
function _activeIsDeck() {
  return DECK_MAT_ELEMENTS.includes(dActiveItem);
}

// Образец из товара каталога — ровно тот набор полей, который дальше разбирает
// _applySampleTo. Собирается в двух местах: при «Применить» в каталоге и при
// открытии проекта по ссылке (в снимке лежит только productId).
function _sampleFromProduct(product) {
  return { id: product.id, name: product.name, color: null,
           textures: product.textures, modelUrl: product.modelUrl || '',
           colorName: product.color || '',
           properties: product.properties || null,
           previewText: product.previewText || '',
           price: _productPrice(product) };
}

// Товар по id с загруженными текстурами: сперва из кэша каталога, иначе с бэкенда.
async function _loadProduct(pid) {
  if (!pid) return null;
  let product = null;
  for (const k in _catalogCache) {
    const arr = _catalogCache[k];
    if (Array.isArray(arr)) { const f = arr.find(p => p.id === pid); if (f) { product = f; break; } }
  }
  const rm = _getRM();
  if (!product && rm) { try { product = await rm.getProductById(pid); } catch (_) {} }
  if (!product) return null;
  try { await product.loadTextures(); } catch (_) {}
  return product;
}

// Применяет образец (текстуры/цвет) к АКТИВНОМУ элементу. Деко-элементы — через
// S.elementMat[el] + пересборку (каждый независимо); прочие (фасад/забор/ограждение)
// — прежним способом (цвет live / глобально).
// Высота борта грядки (м) из товара. Каталог различает грядки по высоте доски —
// AIWood 150/200/270/300 мм, NauticPrime 150/225/300 мм (GARDEN_BEDS.md), и выбор
// должен быть виден в 3D. Явного поля у товара нет, поэтому читаем из названия:
// ищем ТОЛЬКО типовые значения рядом с «мм», чтобы не поймать длину («3000 мм»)
// или сечение доски. Не нашли — null, высота остаётся прежней.
const BED_BOARD_HEIGHTS_MM = [150, 200, 225, 270, 300];

function _bedHeightFromProduct(sample) {
  if (sample && typeof sample.bedHeightMm === 'number') return sample.bedHeightMm / 1000;
  // Характеристика каталога (dimensions.height) главнее разбора названия.
  const prop = (typeof productProp === 'function') ? productProp(sample, PROP_BED_H) : undefined;
  const pv = parseFloat(prop);
  if (!isNaN(pv) && BED_BOARD_HEIGHTS_MM.includes(Math.round(pv))) return Math.round(pv) / 1000;
  const text = [sample && sample.name, sample && sample.previewText].filter(Boolean).join(' ');
  // \b после «мм» не работает: в ASCII-семантике кириллица — не словесный символ,
  // поэтому конец слова проверяем явным «дальше не буква и не цифра».
  const re = new RegExp(
    `(?:^|[^\\d])(${BED_BOARD_HEIGHTS_MM.join('|')})\\s*(?:мм|mm)(?![а-яёa-z0-9])`, 'i');
  const m = re.exec(text);
  return m ? parseInt(m[1], 10) / 1000 : null;
}

// Ступени по умолчанию — ТОЙ ЖЕ ФИРМЫ И ЦВЕТА, что доска террасы (правка
// 2026-09-26). Порядок выбора:
//   1) товар из default_steps_id террасы, если он той же фирмы и цвета —
//      связка, которую ведёт бэкенд;
//   2) иначе — ступени той же фирмы и цвета из каталога раздела ступеней;
//   3) иначе — default_steps_id как есть (хоть та же линейка).
// Фирма — первое слово названия товара («TalverWood Стандарт 150×25»): отдельного
// поля производителя в API нет. Выбор пользователя не отключается: ручной
// выбор помечен без auto, и автоматический его не перетирает.
let _defStepsBusy = null;

// Фирма товара: характеристика brand (появилась у ДПК, ступеней и ограждений
// 2026-10-16); у товаров без неё — первое слово названия, как раньше.
function _productBrand(p) {
  const b = (typeof productProp === 'function') ? productProp(p, PROP_BRAND) : undefined;
  if (typeof b === 'string' && b.trim()) return b.trim().toLowerCase();
  const m = /^\s*(\S+)/.exec((p && p.name) || '');
  return m ? m[1].toLowerCase() : '';
}
function _productColor(p) {
  return String((p && (p.colorName || p.color)) || '').trim().toLowerCase();
}

async function _syncDefaultStepsProduct() {
  const t = S.elementMat && S.elementMat.terrace;
  const cur = S.elementMat && S.elementMat.steps;
  if (cur && !cur.auto) return;                       // ступени выбраны вручную
  if (!t || !t.productId) {
    if (cur && cur.auto) { delete S.elementMat.steps; delete S.estimate.steps; _rebuild3d(); }
    return;
  }
  if (cur && cur.auto && cur.forTerrace === t.productId) return;   // уже подобраны под эту доску
  if (_defStepsBusy === t.productId) return;
  _defStepsBusy = t.productId;
  try {
    const brand = _productBrand(t), color = _productColor(t);
    const same = p => !!p && _productBrand(p) === brand && (!color || _productColor(p) === color);
    // Связка бэкенда (related_product_ids.steps) — главнее всего: её ведут в
    // каталоге вручную (2026-10-16).
    const relId = _relatedId(t, 'steps');
    const rel = relId ? await _loadProduct(relId) : null;
    const defId = _defaultStepsProductId();
    const def = rel || (defId ? await _loadProduct(defId) : null);
    let product = (rel || same(def)) ? def : null;
    if (!product) {
      const list = await _loadCatalogRaw(CONSTRUCTION_TO_SECTION.steps);
      const hit = (list || []).find(same);
      if (hit) product = await _loadProduct(hit.id);
    }
    if (!product) product = def;
    if (!product) { console.info('[steps] ступеней той же фирмы и цвета не нашлось'); return; }
    const now = S.elementMat && S.elementMat.steps;
    if (now && !now.auto) return;                     // пока грузили, выбрали вручную
    const tNow = S.elementMat && S.elementMat.terrace;
    if (!tNow || tNow.productId !== t.productId) return;   // доску уже сменили
    _applySampleTo('steps', _sampleFromProduct(product));
    S.elementMat.steps.auto = true;
    S.elementMat.steps.forTerrace = t.productId;
    console.info('[steps] ступени по умолчанию под доску террасы:', product.name || product.id,
                 product === rel ? '(related_product_ids)'
                   : same(product) ? '(та же фирма и цвет)' : '(по связке default_steps_id)');
  } finally {
    _defStepsBusy = null;
  }
}

// ── Связка терраса ↔ ступени ↔ ограждение (правка 2026-10-16) ─────────────
// При переходе в один из трёх разделов в каталоге раскрывается и встаёт по
// центру карточка товара под материал соседнего раздела, а слева от неё —
// окно «Вы выбрали этот материал для террасы». Источник — терраса, если у неё
// выбран товар; без неё — последний выбранный товар из этой тройки.
// Связанный товар: related_product_ids[ключ раздела] (ведёт бэкенд; связь не
// взаимно однозначная — несколько ограждений с разной шириной столба ссылаются
// на одну доску), иначе тот же бренд и цвет, иначе тот же бренд.
const PROP_BRAND = (typeof PropertyPath !== 'undefined' && PropertyPath.BRAND) || 'brand';
const PROP_RELATED = 'related_product_ids';
const LINKED_KEYS = { terrace: 'dpk', steps: 'steps', railing: 'fencing' };
const LINKED_LABELS = { terrace: 'террасы', steps: 'ступеней', railing: 'ограждения' };
let _dLinkLast = null;      // последний раздел тройки, где товар выбран вручную
let _dLinkFocus = null;     // { sec, product, srcSec, src } — что раскрыть в каталоге
let _dLinkSeq = 0;

function _relatedId(mat, secId) {
  const rel = (mat && typeof productProp === 'function') ? productProp(mat, PROP_RELATED) : null;
  const v = rel && typeof rel === 'object' ? rel[LINKED_KEYS[secId]] : null;
  const n = (typeof v === 'number') ? v : parseInt(v, 10);
  return (isFinite(n) && n > 0) ? n : null;
}

// Раздел-источник для targetSec или null.
function _linkedSource(targetSec) {
  if (!LINKED_KEYS[targetSec]) return null;
  const mat = sec => (S.elementMat && S.elementMat[sec] && S.elementMat[sec].productId) ? S.elementMat[sec] : null;
  const hasTerrace = (S.sections || []).includes('terrace') && secRects('terrace').some(r => r && r.w > 0);
  if (targetSec !== 'terrace' && hasTerrace && mat('terrace')) return 'terrace';
  if (_dLinkLast && _dLinkLast !== targetSec && mat(_dLinkLast)) return _dLinkLast;
  return null;
}

async function _relatedProduct(srcMat, targetSec) {
  const id = _relatedId(srcMat, targetSec);
  if (id) {
    const p = await _loadProduct(id);
    if (p) return p;
  }
  const list = await _loadCatalogRaw(CONSTRUCTION_TO_SECTION[targetSec]);
  if (!list || !list.length) return null;
  const brand = _productBrand(srcMat), color = _productColor(srcMat);
  if (!brand) return null;
  return list.find(p => _productBrand(p) === brand && color && _productColor(p) === color)
      || list.find(p => _productBrand(p) === brand) || null;
}

// Вход в раздел: подобрать связанный товар и раскрыть его карточку.
async function _dLinkOnEnter(secId) {
  _dHideLinkNote();
  _dLinkFocus = null;
  const src = _linkedSource(secId);
  if (!src) return;
  const seq = ++_dLinkSeq;
  const srcMat = S.elementMat[src];
  // У раздела уже есть товар, выбранный вручную, — раскрываем его, а не связанный.
  const own = S.elementMat[secId];
  let product = null;
  try {
    product = (own && own.productId && !own.auto) ? await _loadProduct(own.productId)
                                                    : await _relatedProduct(srcMat, secId);
  } catch (e) { console.warn('[link]', e); }
  if (seq !== _dLinkSeq || dActiveItem !== secId || !product) return;
  _dLinkFocus = { sec: secId, product, srcSec: src, src: srcMat };
  console.info('[link]', LINKED_LABELS[src], '→', secId, ':', product.name || product.id);
  dShowResults();
}

// После отрисовки списка: раскрыть, отцентровать и подсветить карточку.
function _dApplyLinkFocus() {
  const f = _dLinkFocus;
  if (!f || f.sec !== dActiveItem) return;
  const card = document.getElementById('dmc-' + f.product.id);
  if (!card) return;
  document.querySelectorAll('.d-mat-card.open').forEach(c => c.classList.remove('open'));
  document.querySelectorAll('.d-mat-card.linked').forEach(c => c.classList.remove('linked'));
  card.classList.add('open', 'linked');
  const list = document.getElementById('d-mat-list');
  // Список невидим (на телефоне каталог — отдельный экран) — повторим, когда покажут.
  if (!list || !list.offsetParent) return;
  const center = () => {
    const lr = list.getBoundingClientRect(), cr = card.getBoundingClientRect();
    list.scrollTop += (cr.top + cr.height / 2) - (lr.top + lr.height / 2);
    _dShowLinkNote(card, f);
  };
  // Раскрытие карточки анимировано — центруем после него (с запасом по времени).
  setTimeout(center, 420);
}

function _dShowLinkNote(card, f) {
  let note = document.getElementById('d-link-note');
  if (!note) {
    note = document.createElement('div');
    note.id = 'd-link-note';
    note.className = 'd-link-note';
    document.body.appendChild(note);
  }
  const thumb = _productThumbStyle(_dLinkThumbSrc(f.src));
  note.innerHTML = `
    <button class="d-link-close" onclick="_dHideLinkNote()" aria-label="Закрыть">×</button>
    <div class="d-link-title">Вы выбрали этот материал для ${LINKED_LABELS[f.srcSec]}</div>
    <div class="d-link-body">
      <div class="d-link-thumb" style="${thumb}"></div>
      <div class="d-link-name">${f.src.name || ''}</div>
    </div>`;
  const mobile = document.body.classList.contains('m-mode');
  note.classList.toggle('inline', mobile);
  if (mobile) {
    // На телефоне сбоку места нет — окно встаёт в список над карточкой.
    card.parentNode.insertBefore(note, card);
  } else {
    if (note.parentNode !== document.body) document.body.appendChild(note);
    const cr = card.getBoundingClientRect();
    const panel = document.getElementById('d-panel');
    const pr = panel ? panel.getBoundingClientRect() : cr;
    note.style.right = (window.innerWidth - pr.left + 12) + 'px';
    note.style.top = Math.max(60, cr.top + 8) + 'px';
  }
  note.classList.add('show');
}

// Превью исходного товара — его текстура, как у миниатюры карточки в каталоге.
function _dLinkThumbSrc(mat) {
  const tex = mat && mat.textures && mat.textures.textures_dpc_diffusion;
  const img = tex && tex.image;
  const url = (img && (img.currentSrc || img.src)) || '';
  return url ? { textureUrls: { textures_dpc_diffusion: url } } : {};
}

function _dHideLinkNote() {
  const note = document.getElementById('d-link-note');
  if (note) note.remove();
}

// Окно держится напротив карточки, пока список прокручивают; карточка ушла из
// вида — окно прячем до следующего входа в раздел.
document.addEventListener('scroll', e => {
  if (!e.target || e.target.id !== 'd-mat-list') return;
  const note = document.getElementById('d-link-note');
  const f = _dLinkFocus;
  if (!note || note.classList.contains('inline') || !f) return;
  const card = document.getElementById('dmc-' + f.product.id);
  const lr = e.target.getBoundingClientRect();
  const cr = card && card.getBoundingClientRect();
  if (!cr || cr.bottom < lr.top || cr.top > lr.bottom) { _dHideLinkNote(); return; }
  note.style.top = Math.max(60, cr.top + 8) + 'px';
}, true);

// Каталог раздела БЕЗ пользовательских фильтров: для подбора ступеней под террасу
// фильтры активного раздела (например «Пустотелая» у террасы) неприменимы — они
// отсекли бы полнотелые ступени целиком. Пока раздел грузится, ждём.
async function _loadCatalogRaw(sectionId) {
  for (let i = 0; i < 20; i++) {
    const list = await _ensureCatalogSection(sectionId, { raw: true });
    if (list !== undefined) return list;
    await new Promise(r => setTimeout(r, 300));
  }
  return null;
}

function _rebuild3d() { if (typeof buildScene3d === 'function') buildScene3d(); }

function _applySampleToActive(sample) { _applySampleTo(dActiveItem, sample); }

// Тот же разбор образца, но для ЛЮБОГО раздела, а не только активного: при
// открытии проекта по ссылке интерфейс ни на чём не стоит, а материалы разделам
// назначить надо (иначе всё строится в запасной цвет — баг 2026-09-20).
function _applySampleTo(secId, sample) {
  _setEstimateFor(secId, sample);          // смета обновляется вместе с материалом
  if (DECK_MAT_ELEMENTS.includes(secId)) {
    // productId/name сохраняем рядом с текстурами: по ним расчёт террасы на бэкенде
    // узнаёт выбранную доску (_deckingBoardProductId), 3D-слой их игнорирует.
    // colorName — имя цвета товара из каталога (пригождается 3D-слою).
    const meta = { productId: sample.id || null, name: sample.name || '',
                   colorName: sample.colorName || '',
                   // properties/previewText — характеристики товара: вид крышки столба,
                   // сечение столба, высота борта грядки, default_steps_id.
                   properties: sample.properties || null,
                   previewText: sample.previewText || '',
                   // modelUrl: у забора по нему берётся GLB товара (TODO.md → ЗАБОР 2).
                   modelUrl: sample.modelUrl || '' };
    S.elementMat[secId] = sample.textures ? { textures: sample.textures, ...meta }
                              : (sample.color ? { color: sample.color, ...meta } : null);
    // Грядки: высота борта — свойство ТОВАРА (150/200/225/270/300 мм, см. TODO.md),
    // забираем её из названия и отдаём в 3D. Фильтр высоты сюда не вмешивается: он
    // отбирает каталог, а рисуется то, что выбрано (TODO п.15).
    if (secId === 'beds') {
      const h = _bedHeightFromProduct(sample);
      if (h) S.bedH = h;
      // Крепёж грядки тоже свойство ТОВАРА: у грядок с УГЛОМ (металлическим или
      // пластиковым) своя модель — в ней есть уголок, у шарнирной его нет.
      S.bedMount = _bedMountFromProduct(sample);
    }
    // Ограждение: сечение столба (100/125 мм) — тоже свойство товара, фильтр
    // раздела только отбирает каталог (TODO п.1).
    if (secId === 'railing') S.railPostW = _railPostWFromProduct(sample);
    // Доска террасы задаёт ступень по умолчанию (default_steps_id).
    if (secId === 'terrace') _syncDefaultStepsProduct();
    if (typeof buildScene3d === 'function') buildScene3d();
  } else if (secId === 'furniture') {
    // Мебель СТАВИТСЯ выбором товара (ТЗ п. 10): предмет появляется перед
    // камерой на ближайшем свободном месте, повторный клик по карточке ставит
    // ещё один. Точек размещения больше нет.
    _assignFurnitureProduct(sample);
  } else if (secId === 'facade' || secId === 'facade2') {
    // Фасад: товар у каждой рамки свой (правка 2026-12-18) — ложится на
    // ВЫБРАННУЮ рамку (r.pid), текстуры — в общий кэш FACADE_MATS. При открытии
    // проекта по ссылке (_dRestoring) рамки уже знают свой товар — только кэш.
    // S.elementMat[secId] — последний выбранный товар: по нему смета понимает,
    // что товары выбраны.
    S.elementMat[secId] = sample.textures ? { textures: sample.textures, productId: sample.id || null }
                              : (sample.color ? { color: sample.color } : null);
    if (sample.id && typeof FACADE_MATS !== 'undefined') {
      FACADE_MATS[sample.id] = sample.textures ? { textures: sample.textures, name: sample.name || '' }
                                               : (sample.color ? { color: sample.color, name: sample.name || '' } : null);
    }
    if (!_dRestoring) {
      const i = facadeActiveIdx(secId);
      const r = i !== null ? facadeRects(secId)[i] : null;
      if (r) { r.pid = sample.id || null; r.color = sample.id ? null : (sample.color || null); }
      else if (facadeRects(secId).length) dToast('Выберите рамку, к которой применить товар');
    }
    if (typeof _applyFacadeSelection === 'function' && typeof threeState !== 'undefined' && threeState) {
      _applyFacadeSelection();
    }
  } else if (sample.color && typeof applyMaterialToScene === 'function') {
    applyMaterialToScene(sample.color);    // забор/ограждение — цвет
  }
}

// Восстановление товаров проекта, открытого по ссылке: в снимке лежат только
// идентификаторы, а материалу нужны текстуры, модель и характеристики товара.
// Раньше восстанавливалась одна строка сметы, и вся геометрия строилась в
// запасной серый цвет (баг 2026-09-20). Разделы грузятся параллельно; сцена
// пересобирается ОДИН раз в конце, а не на каждый товар.
// Идёт восстановление проекта: товары фасада тогда только кладутся в кэш —
// у рамок товар уже записан (см. _applySampleTo).
let _dRestoring = false;

async function dRestoreProducts(byId, furnitureIds, facadeIds) {
  const jobs = [];
  _dRestoring = true;
  for (const secId of Object.keys(byId || {})) {
    const pid = byId[secId];
    if (!pid) continue;
    jobs.push(_loadProduct(pid).then(product => {
      if (!product) { console.warn('[project] товар не найден:', secId, pid); return; }
      // Мебель ставится не так: у неё товар лежит в самом предмете (ниже).
      if (secId === 'furniture') return;
      _applySampleTo(secId, _sampleFromProduct(product));
    }));
  }
  // Отделка фасада: у каждой рамки свой товар — грузим все и кладём в кэш
  // текстур (FACADE_MATS), рамки найдут их по своему pid.
  for (const pid of [...new Set((facadeIds || []).filter(Boolean))]) {
    if (Object.values(byId || {}).includes(pid)) continue;   // уже грузится выше
    jobs.push(_loadProduct(pid).then(product => {
      if (!product || typeof FACADE_MATS === 'undefined') return;
      const sm = _sampleFromProduct(product);
      FACADE_MATS[pid] = sm.textures ? { textures: sm.textures, name: sm.name || '' }
                                     : (sm.color ? { color: sm.color, name: sm.name || '' } : null);
    }));
  }
  // Мебель: у каждого предмета свой товар, и ему нужен modelUrl, иначе вместо
  // модели остаётся условная коробка.
  const uniq = [...new Set((furnitureIds || []).filter(Boolean))];
  const models = {};
  for (const pid of uniq) {
    jobs.push(_loadProduct(pid).then(product => {
      if (product) models[pid] = { id: product.id, name: product.name || '', modelUrl: product.modelUrl || '' };
    }));
  }
  try { await Promise.all(jobs); } finally { _dRestoring = false; }
  for (const f of (S.furniture || [])) {
    const m = f.product && models[f.product.id];
    if (m) f.product = { ...m };
  }
  if (typeof buildScene3d === 'function') buildScene3d();
  if (typeof _applyFacadeSelection === 'function' && typeof threeState !== 'undefined' && threeState) {
    _applyFacadeSelection();
  }
  if (typeof _dSyncSummaryBtn === 'function') _dSyncSummaryBtn();
}

// Назначает товар точке мебели: активной, иначе первой без товара (по номерам),
// иначе — последней (перезаписываем, чтобы «Применить» всегда давал результат).
// После назначения выбор ПЕРЕВОДИТСЯ на следующую свободную точку — иначе повторное
// «Применить» било бы в ту же точку (она осталась активной) и вся мебель садилась
// бы на одно место. Явный выбор точки кликом на плане при этом сохраняет смысл
// «заменить товар в этой точке».
// Возвращает индекс точки или -1, если точек нет.
// Точка перед камерой в координатах плана: цель орбиты — это то, на что
// пользователь сейчас смотрит.
function _furnitureCameraSpot() {
  if (typeof threeState === 'undefined' || !threeState || typeof worldToCanvas !== 'function') {
    return { x: 0.5, y: 0.5 };
  }
  const t = threeState.controls.target;
  const sz = lastHouseSize();
  const p = worldToCanvas([{ x: t.x, z: t.z }], sz.L, sz.W)[0];
  return { x: Math.max(0, Math.min(1, p.x)), y: Math.max(0, Math.min(1, p.y)) };
}

const FURN_SPOT_M = 1.5;      // место под предмет мебели, м

// Что мебели мешает: дом, грядки, лестницы, бассейн и уже стоящая мебель.
// Террасы и дорожки в список НЕ идут — на настил мебель ставить как раз можно.
function _furnitureBlockers() {
  const out = [];
  const add = (x, y, w, h) => { if (w > 0 && h > 0) out.push({ x, y, w, h }); };
  if (typeof isEmptyLot !== 'function' || !isEmptyLot()) {
    const hp = getHousePolygonNorm();
    if (hp && hp.bboxNorm) add(hp.bboxNorm.nx, hp.bboxNorm.ny, hp.bboxNorm.nw, hp.bboxNorm.nh);
  }
  for (const b of (S.beds || [])) add(b.x, b.y, b.w, b.h);
  if (S.sections.includes('steps')) {
    for (const st of (typeof stepsAll === 'function' ? stepsAll() : [S.steps])) {
      if (st) add(st.x, st.y, st.w, st.h);
    }
  }
  if (S.pool) add(S.pool.x, S.pool.y, S.pool.w, S.pool.h);
  const s = FURN_SPOT_M / GRID;
  for (const f of (S.furniture || [])) add(f.x - s / 2, f.y - s / 2, s, s);
  return out;
}

// Видно ли место с текущей камеры (ТЗ 2026-09-19: мебель появлялась за домом, вне
// кадра). Две проверки: точка попадает в кадр и её не закрывает дом.
function _furnitureVisible(x, y) {
  if (typeof threeState === 'undefined' || !threeState || !threeState.camera) return true;
  const sz = lastHouseSize();
  const w = canvasToWorld([{ x, y }], sz.L, sz.W)[0];
  const q = new THREE.Vector3(w.x, 0.5, w.z).project(threeState.camera);
  // Поля по краям: предмет у самой рамки кадра пользователь тоже не заметит.
  if (!(q.z < 1) || Math.abs(q.x) > 0.85 || Math.abs(q.y) > 0.85) return false;
  const c = worldToCanvas([{ x: threeState.camera.position.x, z: threeState.camera.position.z }],
                          sz.L, sz.W)[0];
  return !_segCrossesHouse(c, { x, y });
}

// Пересекает ли отрезок плана контур дома: точка за домом в кадр попадает, но
// закрыта стеной — ставить туда мебель бессмысленно.
function _segCrossesHouse(a, b) {
  if (typeof isEmptyLot === 'function' && isEmptyLot()) return false;
  const hp = (typeof getHousePolygonNorm === 'function') ? getHousePolygonNorm() : null;
  const poly = hp && hp.corners;
  if (!poly || poly.length < 3) return false;
  const cross = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const p = poly[j], q = poly[i];
    const d1 = cross(a, b, p), d2 = cross(a, b, q);
    const d3 = cross(p, q, a), d4 = cross(p, q, b);
    if (((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0))) return true;
  }
  return false;
}

// Ближайшее свободное место к желаемой точке: если там занято, расходимся
// кольцами по сетке снапа. Предпочитаем место, ВИДНОЕ с камеры; если такого
// вокруг нет — берём первое свободное (лучше поставить вне кадра, чем не
// поставить вовсе).
function _furnitureFreeSpot(near) {
  const half = FURN_SPOT_M / 2 / GRID;
  const blockers = _furnitureBlockers();
  const gap = 0.2 / GRID;
  const free = (x, y) => {
    if (x - half < 0 || y - half < 0 || x + half > 1 || y + half > 1) return false;
    const r = { x: x - half, y: y - half, w: half * 2, h: half * 2 };
    return !blockers.some(o => _rectsOverlap(r, o, gap));
  };
  const x0 = snapNorm(near.x), y0 = snapNorm(near.y);
  let fallback = null;
  if (free(x0, y0)) {
    if (_furnitureVisible(x0, y0)) return { x: x0, y: y0 };
    fallback = { x: x0, y: y0 };
  }
  const step = SNAP / GRID;
  for (let k = 1; k <= 40; k++) {
    for (let a = 0; a < 12; a++) {                 // кольцо: 12 направлений
      const ang = a * Math.PI / 6;
      const x = snapNorm(x0 + Math.cos(ang) * k * step);
      const y = snapNorm(y0 + Math.sin(ang) * k * step);
      if (!free(x, y)) continue;
      if (_furnitureVisible(x, y)) return { x, y };
      if (!fallback) fallback = { x, y };
    }
  }
  return fallback || { x: x0, y: y0 };
}

// Разворот «лицом к камере», округлённый до 90°: ручка поворота крутит теми же
// шагами, и свободный угол из неё было бы не вернуть.
function _furnitureFacingRot(spot) {
  if (typeof threeState === 'undefined' || !threeState) return 0;
  const sz = lastHouseSize();
  const c = worldToCanvas([{ x: threeState.camera.position.x, z: threeState.camera.position.z }],
                          sz.L, sz.W)[0];
  const a = Math.atan2(c.y - spot.y, c.x - spot.x);
  const q = Math.round(a / (Math.PI / 2)) * (Math.PI / 2);
  return ((q % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
}

// Место на террасе (правка 2026-11-23): мебель ставится на настил, если
// терраса есть. Ищем от центра блока кольцами, центр предмета — не ближе
// 0,5 м к кромке (иначе стул свисал бы за ограждение), место свободно от
// других предметов, ступеней, бассейна и дома (по контуру, а не по габариту:
// у Г-образного дома габарит накрыл бы террасу во внутреннем углу). Видное с
// камеры место предпочтительнее. Нет террасы или места на ней — null.
function _furnitureTerraceSpot() {
  const rects = [];
  for (const sec of ['terrace', 'pool_terrace']) {
    if (!S.sections.includes(sec) || typeof secRects !== 'function') continue;
    const list = secRects(sec) || [];
    const act = (typeof secActiveIdx === 'function') ? secActiveIdx(sec) : null;
    list.forEach((r, i) => { if (r && r.w > 0 && r.h > 0) rects.push({ r, pri: (sec === 'terrace' ? 0 : 2) + (i === act ? 0 : 1) }); });
  }
  if (!rects.length) return null;
  // Сначала основная терраса, в ней — активный блок, затем крупные.
  rects.sort((a, b) => a.pri - b.pri || b.r.w * b.r.h - a.r.w * a.r.h);
  const half = FURN_SPOT_M / 2 / GRID;
  const edge = 0.5 / GRID, gap = 0.2 / GRID;
  const blockers = _furnitureBlockers();
  const hb = (typeof getHousePolygonNorm === 'function' && !(typeof isEmptyLot === 'function' && isEmptyLot()))
    ? (getHousePolygonNorm() || {}).bboxNorm : null;
  // Габарит дома из _furnitureBlockers здесь не нужен — дом проверяем контуром.
  const others = hb ? blockers.filter(o => !(o.x === hb.nx && o.y === hb.ny && o.w === hb.nw && o.h === hb.nh))
                    : blockers;
  const step = SNAP / GRID;
  let fallback = null;
  for (const { r } of rects) {
    const mx = Math.min(edge, r.w / 2), my = Math.min(edge, r.h / 2);
    const onDeck = (x, y) => x >= r.x + mx - 1e-9 && x <= r.x + r.w - mx + 1e-9
                          && y >= r.y + my - 1e-9 && y <= r.y + r.h - my + 1e-9;
    const free = (x, y) => {
      if (!onDeck(x, y)) return false;
      const f = { x: x - half, y: y - half, w: half * 2, h: half * 2 };
      if (others.some(o => _rectsOverlap(f, o, gap))) return false;
      return !(typeof _houseCovers === 'function' && _houseCovers(f));
    };
    const x0 = snapNorm(r.x + r.w / 2), y0 = snapNorm(r.y + r.h / 2);
    const kMax = Math.ceil(Math.max(r.w, r.h) / step);
    for (let k = 0; k <= kMax; k++) {
      for (let a = 0; a < (k ? 12 : 1); a++) {
        const ang = a * Math.PI / 6;
        const x = snapNorm(x0 + Math.cos(ang) * k * step), y = snapNorm(y0 + Math.sin(ang) * k * step);
        if (!free(x, y)) continue;
        if (_furnitureVisible(x, y)) return { x, y };
        if (!fallback) fallback = { x, y };
      }
    }
  }
  return fallback;
}

// Выбор товара в каталоге СТАВИТ предмет мебели (ТЗ п. 10): точек размещения
// больше нет, «Ещё одна» не нужна — повторный клик по карточке ставит второй
// экземпляр. Место — на террасе, если она есть и на ней свободно (правка
// 2026-11-23), иначе перед камерой, ближайшее свободное.
function _assignFurnitureProduct(sample) {
  if (!Array.isArray(S.furniture)) S.furniture = [];
  const spot = _furnitureTerraceSpot() || _furnitureFreeSpot(_furnitureCameraSpot());
  S.furniture.push({
    x: spot.x, y: spot.y, rot: _furnitureFacingRot(spot),
    product: { id: sample.id, name: sample.name, modelUrl: sample.modelUrl || '' },
  });
  const idx = S.furniture.length - 1;
  S.activeFurniture = idx;
  if (!S.sections.includes('furniture')) S.sections.push('furniture');
  dConfigured.add('furniture');
  if (typeof buildScene3d === 'function') buildScene3d();
  if (typeof e3dSync === 'function') e3dSync();
  _dSyncSectionActions();
  return idx;
}

// ── Индикатор загрузки 3D-моделей ──────────────────────────────────────────
// Модели мебели из каталога весят 4–12 МБ и грузятся 3–10 с; без индикатора
// сцена просто «молчит». Ключ — обычно URL модели; label — что показать
// пользователю; pct — 0..100 или null, если размер файла неизвестен.
const _d3dLoads = new Map();          // key → { label, pct }

function d3dLoadingSet(key, label, pct) {
  _d3dLoads.set(key, { label: label || 'модель', pct: (typeof pct === 'number') ? pct : null });
  _d3dLoadingRender();
}
function d3dLoadingClear(key) {
  if (_d3dLoads.delete(key)) _d3dLoadingRender();
}
function _d3dLoadingRender() {
  const box = document.getElementById('d-3d-loading');
  const bar = document.getElementById('d-3d-loading-bar');
  const fill = document.getElementById('d-3d-loading-fill');
  const txt = document.getElementById('d-3d-loading-txt');
  if (!box || !bar || !fill || !txt) return;
  const items = [..._d3dLoads.values()];
  if (!items.length) { box.classList.remove('on'); return; }
  const known = items.filter(i => i.pct !== null);
  const pct = known.length ? Math.round(known.reduce((s, i) => s + i.pct, 0) / known.length) : null;
  const head = (items.length === 1) ? `Загрузка модели «${items[0].label}»` : `Загрузка моделей (${items.length})`;
  txt.textContent = head + (pct !== null ? ` — ${pct}%` : '…');
  bar.classList.toggle('indet', pct === null);
  fill.style.width = (pct !== null ? pct : 40) + '%';
  box.classList.add('on');
}


// ── Catalog filters ──
// Набор цветов для текущего элемента проекта (свой на тип, имена/цвета из COLORS.md).
// id = название цвета (стабилен между типами; tooltip = название из каталога).
function _elementColors(elId) {
  let key = elId;
  if (elId === 'paths' || elId === 'pool_terrace') key = 'terrace';
  const map = (typeof ELEMENT_COLOR_NAMES !== 'undefined') ? ELEMENT_COLOR_NAMES : {};
  const names = map[key] || map.terrace || [];
  const hexMap = (typeof CATALOG_COLOR_HEX !== 'undefined') ? CATALOG_COLOR_HEX : {};
  return names.map(n => ({ id: n, hex: hexMap[n] || '#999999', label: n }));
}

// Цвета палитры элемента, у которых есть товары в текущем разделе каталога.
// Совпадение считается тем же способом, что и фильтрация (_itemColors), иначе
// чип мог бы остаться при пустой выдаче.
function _availableColors(elId) {
  const all = _elementColors(elId);
  const products = _catalogCache[_catKey(_activeSectionId())];
  if (!Array.isArray(products) || !products.length) return all;
  const present = new Set();
  for (const p of products) {
    const cs = _itemColors(x => [x.color || '', x.name || '', x.previewText || ''], p);
    for (const c of cs) present.add(c);
  }
  const found = all.filter(c => present.has(c.id));
  // Если не распознан ни один цвет (например, у товаров пустые поля) — оставляем
  // палитру как есть: пустой фильтр хуже лишних чипов.
  return found.length ? found : all;
}

function _dRenderColorGrid() {
  const grid = document.getElementById('d-color-grid');
  if (!grid) return;
  if (_dDynReady(_activeSectionId())) return;   // цвет — среди фильтров сервера
  // Мебель: у товаров каталога поле color пустое (проверено 2026-08-02) — любой
  // выбранный чип обнулил бы выдачу. Прячем блок, пока бэкенд не заполнит цвета.
  const sect = document.getElementById('d-color-section');
  const isFurniture = (dActiveItem === 'furniture');
  if (sect) sect.style.display = isFurniture ? 'none' : '';
  if (isFurniture) { catFilter(dActiveItem).colors = new Set(); grid.innerHTML = ''; return; }
  // Показываем только те цвета палитры, под которые в разделе есть товары:
  // раньше в фильтре висели цвета из COLORS.md, обнулявшие выдачу. Пока каталог
  // не загружен, палитра показывается целиком — иначе фильтр мигал бы пустым.
  const colors = _availableColors(dActiveItem);
  // Название цвета — СВОЯ подпись (data-label + ::after), а не браузерный title:
  // системная подсказка появляется через секунду с лишним, и цвет приходилось
  // «выжидать». Своя всплывает сразу по наведению.
  grid.innerHTML = colors.map(c =>
    `<div class="d-color-dot ${catFilter(dActiveItem).colors.has(c.id) ? 'selected' : ''}"
          data-label="${c.label}" style="background:${c.hex};"
          onclick="dToggleColor('${c.id.replace(/'/g, "\\'")}')"></div>`
  ).join('');
}

function _dRenderPriceGrid() {
  const grid = document.getElementById('d-price-grid');
  if (!grid) return;
  if (_dDynReady(_activeSectionId())) return;   // ценовая категория — среди фильтров сервера
  // Разделы без ценовых категорий: у мебели цена за изделие (тиры заданы для
  // доски), у забора и грядок категорий в каталоге нет — фильтр давал бы пустую
  // выдачу. Блок прячем целиком и выбор сбрасываем.
  const sect = document.getElementById('d-price-section');
  const noTiers = PRICE_TIER_HIDDEN.has(dActiveItem);
  if (sect) sect.style.display = noTiers ? 'none' : '';
  if (noTiers) { catFilter(dActiveItem).prices = new Set(); grid.innerHTML = ''; return; }
  grid.innerHTML = PRICE_TIERS.map(t =>
    `<button class="d-price-btn ${catFilter(dActiveItem).prices.has(t.id) ? 'selected' : ''}"
             onclick="dSelectPrice('${t.id}')">
       <span class="d-radio"></span>
       <span class="d-price-lbl">${t.lbl}</span>
     </button>`
  ).join('');
}

function dToggleColor(cid) {
  const colors = catFilter(dActiveItem).colors;
  if (colors.has(cid)) colors.delete(cid);
  else colors.add(cid);
  _dRenderColorGrid();
  dShowResults();
}

// ── Фильтр по цвету ──
// У товаров API нет отдельного поля цвета — цвет входит в НАЗВАНИЕ товара
// («Террасная доска … венге, м.пог»), см. COLORS.md. Поэтому цвета товара
// определяем по тексту: ищем имена палитры (CATALOG_COLOR_HEX) как отдельные
// слова. Длинные имена в приоритете: «тёмно-серый» в названии занимает диапазон
// целиком и НЕ засчитывается как «Серый».
function _colorNorm(s) { return String(s || '').toLowerCase().replace(/ё/g, 'е'); }

const _COLOR_NAMES_BY_LEN = (typeof CATALOG_COLOR_HEX !== 'undefined')
  ? Object.keys(CATALOG_COLOR_HEX).sort((a, b) => b.length - a.length)
  : [];

function _detectColorNames(text) {
  const norm = _colorNorm(text);
  const found = new Set();
  const taken = [];                       // занятые диапазоны [start, end)
  const isLetter = ch => !!ch && /[0-9a-zа-я]/.test(ch);
  for (const name of _COLOR_NAMES_BY_LEN) {
    const cn = _colorNorm(name);
    let idx = norm.indexOf(cn);
    while (idx !== -1) {
      const end = idx + cn.length;
      // Только целое слово («тик» ≠ «пластик») и вне уже занятых диапазонов.
      const wholeWord = !isLetter(norm[idx - 1]) && !isLetter(norm[end]);
      const overlaps = taken.some(([s, e]) => idx < e && end > s);
      if (wholeWord && !overlaps) { found.add(name); taken.push([idx, end]); }
      idx = norm.indexOf(cn, end);
    }
  }
  return found;
}

// Цвета позиции: тексты перебираются ПО ПРИОРИТЕТУ, берём первый, где что-то
// распозналось. Название точнее описания: у товара конкретного цвета («…дуб»)
// preview_text перечисляет цвета всей линейки («венге, серый, шоколад…») и давал
// ложные совпадения. Описание остаётся fallback'ом для позиций без цвета в
// названии (многоцветные MIX-панели, заглушки).
function _itemColors(textsOf, it) {
  for (const t of textsOf(it)) {
    const c = _detectColorNames(t);
    if (c.size) return c;
  }
  return new Set();
}

// Оставляет позиции, чей цвет входит в выбранные (OR по выбранным цветам).
// Позиции без распознанного цвета при активном фильтре скрываются.
// textsOf(item) — массив текстов по убыванию приоритета (см. _itemColors).
function _filterByColors(items, textsOf) {
  const _sel = catFilter(dActiveItem).colors;
  if (!_sel.size) return items;
  return items.filter(it => {
    const colors = _itemColors(textsOf, it);
    for (const c of _sel) if (colors.has(c)) return true;
    return false;
  });
}

// Тиры можно включать вместе: выдача — объединение, как у фильтра цвета.
function dSelectPrice(tid) {
  const prices = catFilter(dActiveItem).prices;
  if (prices.has(tid)) prices.delete(tid);
  else                 prices.add(tid);
  _dRenderPriceGrid();
  dShowResults();
}

// ══════════════════════════════════════════════
// КАТАЛОГ ИЗ API (ResourceManager)
// ══════════════════════════════════════════════
let _rm = null;                 // singleton ResourceManager
const _catalogCache = {};       // bitrix_id -> ProductResource[] | null
const _catalogLoading = {};     // bitrix_id -> bool
const _catalogFails = {};       // bitrix_id -> сколько раз запрос раздела не удался
const CATALOG_MAX_TRIES = 2;    // после стольких неудач раздел считаем недоступным
// Сервер может не отвечать вовсе. Тогда лимита «две попытки на раздел» мало: пользователь
// ходит по разделам, и каждый начинает свои попытки. Считаем неудачи по ВСЕМУ каталогу и
// после CATALOG_MAX_FAILS перестаём запрашивать что-либо, один раз показав окно
// «Каталог временно недоступен…» (правка 2026-08-30).
const CATALOG_MAX_FAILS = 3;
let _catalogFailTotal = 0;
let _catalogDown = false;       // каталог признан недоступным — запросов больше не шлём
let _catalogDownShown = false;  // окно показано (одного раза достаточно)
const CATALOG_DOWN_TEXT = 'Каталог временно недоступен, попробуйте позже. '
                        + 'Приносим наши извинения.';

// Отмечает неудачу запроса каталога и, когда их накопилось слишком много, гасит
// дальнейшие запросы и показывает окно.
function _catalogNoteFail(sectionId) {
  _catalogFails[sectionId] = (_catalogFails[sectionId] || 0) + 1;
  _catalogFailTotal++;
  if (_catalogFailTotal >= CATALOG_MAX_FAILS && !_catalogDown) {
    _catalogDown = true;
    console.warn('[catalog] сервер не отвечает —', _catalogFailTotal,
                 'неудачных запроса подряд, запросы остановлены');
    _dShowCatalogDown();
  }
}

// Окно «Каталог временно недоступен» — то же, что подсказки редакторов.
function _dShowCatalogDown() {
  if (_catalogDownShown) return;
  _catalogDownShown = true;
  const ov = document.getElementById('d-hint-overlay');
  const body = document.getElementById('d-hint-text');
  const title = document.getElementById('d-hint-title');
  if (!ov || !body) { if (typeof dToast === 'function') dToast(CATALOG_DOWN_TEXT); return; }
  if (title) title.textContent = 'Каталог недоступен';
  body.textContent = CATALOG_DOWN_TEXT;
  ov.classList.add('active');
}

function _getRM() {
  if (!_rm && typeof ResourceManager !== 'undefined') {
    try { _rm = new ResourceManager(); } catch (e) { console.warn('[catalog] RM init:', e); _rm = null; }
  }
  return _rm;
}

// Активный раздел каталога: явный выбор пользователя (S.catSection) или дефолт по
// текущему элементу проекта (CONSTRUCTION_TO_SECTION), иначе террасная доска.
function _activeSectionId() {
  if (S.catSection) return S.catSection;
  const def = (typeof CONSTRUCTION_TO_SECTION !== 'undefined') ? CONSTRUCTION_TO_SECTION[dActiveItem] : null;
  return def || 2314;
}

// Загружает товары раздела (section_id) один раз и кэширует.
//   [] — раздел реально пуст (сообщение, не перезапрашиваем);
//   null — ошибка/недоступно (перезапросим, но не больше CATALOG_MAX_TRIES раз);
//   undefined — ещё не грузили.
async function _ensureCatalogSection(sectionId, opts) {
  // Ключ кэша учитывает выбранные ценовые категории: их отбирает сервер, и для
  // разных наборов выдачи разные. Счётчик ошибок остаётся на разделе — не
  // отвечает именно он, а не отдельный фильтр.
  // opts.raw — выдача без пользовательских фильтров (фильтры берутся у АКТИВНОГО
  // раздела, а зовут нас и для чужого: подбор ступеней под террасу).
  const raw = !!(opts && opts.raw);
  const key = raw ? String(sectionId) : _catKey(sectionId);
  if (Array.isArray(_catalogCache[key])) return _catalogCache[key];
  if (_catalogLoading[key]) return undefined;
  // Сервер не отвечает вовсе — запросы прекращены совсем (см. _catalogNoteFail).
  if (_catalogDown) return null;
  // Раздел уже отвечал ошибкой (например, 400 на section_id) — больше не долбим сервер.
  if ((_catalogFails[sectionId] || 0) >= CATALOG_MAX_TRIES) return null;
  const rm = _getRM();
  if (!rm || typeof Filter === 'undefined') return null;
  _catalogLoading[key] = true;
  try {
    // Текстурированные товары (с texture_urls для превью/3D) бэкенд отдаёт только под тегом
    // раздела (SECTION_TAGS). Без тега вернулись бы товары без текстур → превью не приходят.
    const tag = (typeof SECTION_TAGS !== 'undefined') ? SECTION_TAGS[sectionId] : null;
    // Наборы из SECTION_TAG_ONLY (мебель) тянем ТОЛЬКО по тегу: их товары лежат в
    // разных разделах, section_id отрезал бы часть выдачи.
    // Наборы из SECTION_MERGE показываются одним списком (доска ДПК + МПК): берём их
    // МУЛЬТИТЕГОМ и без section_id — он отрезал бы вторую половину выдачи.
    const tags = _dSectionTags(sectionId);
    const tagOnly = tags.length > 1
      || ((typeof SECTION_TAG_ONLY !== 'undefined') && SECTION_TAG_ONLY.has(sectionId) && tag);
    const filters = tagOnly ? [] : [new Filter(FilterType.SECTION_ID, sectionId)];
    if (tags.length) filters.push(new Filter(FilterType.TAGS, tags));
    // Объединённому набору лимит вдвое: 50 позиций делились бы между двумя тегами.
    filters.push(new Filter(FilterType.LIMIT, tags.length > 1 ? 100 : 50));
    // Фильтры с сервера (правка 2026-11-13): выбор пользователя переводит в
    // фильтры запроса сам ResourceManager. Прежние предикаты ниже — запасной
    // путь, когда сервер своих фильтров не отдал.
    const dyn = raw ? null : _dDynReady(sectionId);
    const dynFilters = dyn ? ResourceManager.filtersFromSelection(dyn.filters, _dDynSelection(dyn)) : [];
    // Ценовая категория — предикат по характеристике товара (ТЗ п. 4): вилки цен
    // на клиенте больше не считаются. Несколько выбранных категорий идут одним
    // предикатом IN.
    const cats = (raw || dyn) ? [] : _selectedPriceCats();
    const props = {};
    for (const k of Object.keys(D_PROP_FILTERS)) props[k] = (raw || dyn) ? [] : _selectedProp(k);
    const preds = [];
    if (typeof PropertyPath !== 'undefined' && typeof PropertyOp !== 'undefined') {
      const pred = (path, list) => ({
        property: path,
        op: list.length > 1 ? PropertyOp.IN : PropertyOp.EQ,
        value: list.length > 1 ? list : list[0],
      });
      if (cats.length)  preds.push(pred(PropertyPath.PRICE_CATEGORY, cats));
      // Характеристики товара (сечение доски, направление, тип забора) — та же
      // механика: фильтр отбирает только товары, у которых характеристика
      // заполнена (у ступеней core_type solid, у доски ДПК и МПК hollow).
      for (const k of Object.keys(D_PROP_FILTERS)) {
        const path = D_PROP_FILTERS[k].path();
        if (props[k].length && path) preds.push(pred(path, props[k]));
      }
    }
    if (preds.length) filters.push(new Filter(FilterType.PROPERTIES, preds));
    filters.push(...dynFilters);
    const res = await rm.getResources(...filters);
    // res === null → ошибка запроса → null (повторяемо); иначе массив (возможно пустой).
    let products = res ? (res.products || []) : null;
    // Пусто, хотя тег есть → товары тега могут лежать НЕ в этом разделе (так было
    // с мебелью, из-за чего появился SECTION_TAG_ONLY). Перезапрашиваем только по
    // тегу: лучше показать товары из соседнего раздела, чем пустой список.
    if (tag && !tagOnly && products && products.length === 0) {
      // Фильтры пользователя (цена, сечение, направление) повтор СОХРАНЯЕТ: он
      // нужен, когда товары тега лежат в соседнем разделе, а не чтобы обойти
      // фильтр. Раньше повтор шёл без них, и выбор, под который товаров нет,
      // показывал весь раздел без отбора.
      const retry = [new Filter(FilterType.TAGS, tags), new Filter(FilterType.LIMIT, 50)];
      if (preds.length) retry.push(new Filter(FilterType.PROPERTIES, preds));
      retry.push(...dynFilters);
      const byTag = await rm.getResources(...retry);
      const alt = byTag ? (byTag.products || []) : [];
      if (alt.length) {
        console.info(`[catalog] раздел ${sectionId}: по section_id+тегу пусто, взяли ${alt.length} товар(ов) по тегу «${tag}»`);
        products = alt;
      }
    }
    // На стенде должно быть видно, что именно приехало по разделу: пустой раздел
    // и ошибка запроса выглядят в интерфейсе одинаково («товаров нет»).
    console.info('[catalog] раздел', sectionId,
                 tags.length ? `(тег${tags.length > 1 ? 'и' : ''} «${tags.join(', ')}»)` : '(без тега)',
                 cats.length ? `(категор${cats.length > 1 ? 'ии' : 'ия'} «${cats.join(', ')}»)` : '',
                 ...Object.keys(props).filter(k => props[k].length).map(k => `(${k} «${props[k].join(', ')}»)`),
                 dyn ? `(фильтры сервера ${JSON.stringify(_dDynSelection(dyn))})` : '',
                 '→', products === null ? 'ошибка запроса' : products.length + ' товар(ов)');
    _catalogCache[key] = products;
    if (products === null) _catalogNoteFail(sectionId);
    // Ответ получен — счётчики сбрасываем: связь есть, прежние сбои были разовыми.
    else { _catalogFails[sectionId] = 0; _catalogFailTotal = 0; }
  } catch (e) {
    console.warn('[catalog] section load failed', sectionId, e);
    _catalogCache[key] = null;
    _catalogNoteFail(sectionId);
  }
  _catalogLoading[key] = false;
  return _catalogCache[key];
}

function _productPrice(p) {
  const v = p && p.prices && p.prices[0] ? parseFloat(p.prices[0].price) : NaN;
  return isNaN(v) ? null : v;
}

// Клиентский фильтр по выбранному ценовому тиру. Границы — по реальному
// распределению цен каталога (₽/м.пог, ревизия 2026-07-31: 250–1305 с разрывами
// на ~500 и ~900); подписи тиров — PRICE_TIERS в state.js, держать в синхроне.
// Предикаты тиров. МПК: надёжный признак — принадлежность разделу 2329
// «Террасная доска из МПК» (тег mpk, ревизия API 2026-07-31); подстрока в
// названии — fallback.
// Разделы, где фильтр ценовых категорий не показывается (см. _dRenderPriceGrid).
const PRICE_TIER_HIDDEN = new Set(['furniture', 'fence', 'beds']);

// Клиентских порогов по цене больше нет (ТЗ п. 4): категорию отбирает сервер, а
// «МПК» — это раздел 2329 / тег mpk, и его по-прежнему узнаём сами.
const PRICE_TIER_MATCH = {
  mpk: p => (p.sections || []).includes(2329) || /мпк/i.test(p.name || ''),
};

// Ценовая категория ТОВАРА — свойство price_category (появилось у доски 2026-08-31).
// Если она есть, тир берём по ней, а не по порогам цены: у бэкенда категория
// расставлена в админке и точнее наших 500/900 ₽. Синонимы — на случай, если
// сервер отдаёт русские или иные названия; незнакомое значение оставляет
// товар на прежнем правиле по цене.
const PROP_PRICE_CATEGORY = 'price_category';
// Значения — PriceCategory из backend_API/ResourceManager.js (budget/balance/premium);
// синонимы оставлены на случай русских подписей в админке.
const PRICE_CATEGORY_ALIASES = {
  budget:   ['budget', 'эконом', 'бюджет'],
  balanced: ['balance', 'balanced', 'standard', 'middle', 'баланс', 'стандарт', 'средний'],
  premium:  ['premium', 'lux', 'премиум', 'люкс'],
};

// Тир в интерфейсе → значение характеристики price_category у товара. По нему
// отбирает САМ БЭКЕНД (predicate PROPERTIES, ревизия API 2026-09-17): вилки цен
// на клиенте больше не считаются. «МПК» в этот список не входит — это тег
// раздела, а не ценовая категория.
const PRICE_TIER_CATEGORY = {
  budget:   (typeof PriceCategory !== 'undefined') ? PriceCategory.BUDGET  : 'budget',
  balanced: (typeof PriceCategory !== 'undefined') ? PriceCategory.BALANCE : 'balance',
  premium:  (typeof PriceCategory !== 'undefined') ? PriceCategory.PREMIUM : 'premium',
};

// Категории, выбранные пользователем, в виде значений для запроса. Пустой массив —
// запрос идёт без предиката: либо ничего не выбрано, либо среди выбранного есть
// «МПК», который отбирается по тегу и на сервере вместе с категорией не сложится.
function _selectedPriceCats() {
  const sel = (typeof catFilter === 'function') ? catFilter(dActiveItem).prices : null;
  if (!sel || !sel.size || sel.has('mpk')) return [];
  return Object.keys(PRICE_TIER_CATEGORY).filter(t => sel.has(t)).map(t => PRICE_TIER_CATEGORY[t]);
}

// Ключ кэша каталога: раздел плюс выбранные категории и значения фильтров по
// характеристикам — выдачи для разных наборов разные, потому что фильтрует сервер.
function _catKey(sectionId) {
  const dyn = _dDynReady(sectionId);
  if (dyn) return `${sectionId}|dyn|${JSON.stringify(_dDynSelection(dyn))}`;
  const parts = [String(sectionId), _selectedPriceCats().join(','),
                 ...Object.keys(D_PROP_FILTERS).map(k => _selectedProp(k).join(','))];
  while (parts.length > 1 && !parts[parts.length - 1]) parts.pop();
  return parts.join('|');
}
function _priceCategoryOf(p) {
  const v = (typeof productProp === 'function') ? productProp(p, PROP_PRICE_CATEGORY) : undefined;
  return (typeof v === 'string' && v) ? v.toLowerCase() : null;
}
// Совпадает ли категория товара с тиром: null — категории нет или она незнакомая,
// тогда решает прежний предикат по цене.
function _tierByCategory(p, tier) {
  const cat = _priceCategoryOf(p);
  if (!cat) return null;
  const known = Object.keys(PRICE_CATEGORY_ALIASES)
    .some(t => PRICE_CATEGORY_ALIASES[t].some(a => cat.includes(a)));
  if (!known) return null;
  const list = PRICE_CATEGORY_ALIASES[tier];
  return list ? list.some(a => cat.includes(a)) : null;
}

// Несколько выбранных тиров объединяются: товар проходит, если подошёл хотя бы
// под один. Раньше тир был один и включение второго снимало первый.
function _filterRealByPrice(products) {
  const _tiers = catFilter(dActiveItem).prices;
  if (!_tiers.size) return products;
  // Запрос уходил уже с предикатом по категории — эта проверка нужна для «МПК»
  // (он идёт тегом) и для смешанного выбора, где предикат не отправляется.
  return products.filter(p => {
    for (const t of _tiers) {
      const m = PRICE_TIER_MATCH[t];
      if (m) { if (m(p)) return true; continue; }
      if (_tierByCategory(p, t)) return true;
    }
    return false;
  });
}

// Селектор раздела каталога (реальные разделы API из CATALOG_SECTIONS).
function _dRenderSectionSelect() {
  const host = document.getElementById('d-section-row');
  if (!host || typeof CATALOG_SECTIONS === 'undefined') return;
  const active = _activeSectionId();
  host.innerHTML = `
    <label class="d-section-lbl">Раздел каталога:</label>
    <select class="d-section-select" onchange="dSelectCatSection(this.value)">
      ${CATALOG_SECTIONS.map(s => `<option value="${s.id}" ${s.id === active ? 'selected' : ''}>${s.label}</option>`).join('')}
    </select>`;
}

function dSelectCatSection(id) {
  S.catSection = parseInt(id, 10) || null;
  dShowResults();
}

// Плейсхолдер «идёт загрузка раздела» (вместо заглушек-досок, чтобы не создавать
// ложного впечатления «доска везде», пока медленный API отвечает).
function _dRenderCatalogLoading() {
  const list = document.getElementById('d-mat-list');
  if (!list) return;
  list.innerHTML = '<div class="d-cat-loading"><div class="d-cat-spinner"></div>Загрузка товаров раздела…</div>';
}

// ── Catalog results (auto-shown) ──
// Показываем товары реального раздела каталога. Пока грузится — «Загрузка…».
// Несуществующих товаров не показываем никогда (правка 2026-10-08): раньше пустой
// раздел и недоступный каталог подменялись заглушками STUB_RESULTS, и их можно
// было «применить» и увидеть в смете. Теперь в этих случаях — сообщение.
function dShowResults() {
  const secId = _activeSectionId();
  // Сначала — набор фильтров раздела с сервера: от него зависит и запрос
  // товаров, и ключ кэша. Пока он едет, показываем «Загрузка»; не приехал —
  // работает прежняя локальная панель.
  const dynState = _dDynEnsure(secId);
  if (dynState === 'loading') { _dRenderCatalogLoading(); return; }
  _dRenderColorGrid();
  _dRenderPriceGrid();
  const key = _catKey(secId);
  const cached = _catalogCache[key];
  if (Array.isArray(cached)) {
    if (cached.length) _dRenderRealResults(cached);
    // Пусто ИЗ-ЗА ФИЛЬТРОВ (сервер отобрал по категории или характеристике и ничего
    // не нашёл) — так и говорим. Раньше здесь тоже шли заглушки, и «Полнотелая» у
    // террасы (все доски пустотелые) выглядела как неработающий фильтр с
    // выдуманными товарами (правка 2026-10-08).
    else if (_dServerFiltersActive()) _dRenderNoMatch();
    else               _dRenderCatalogNote('В этом разделе каталога пока нет товаров.');
    return;
  }
  // Раздел отвечал ошибкой CATALOG_MAX_TRIES раз (например, 400 на section_id), либо
  // каталог целиком признан недоступным — сообщение, а не вечная «Загрузка»: иначе
  // dShowResults и _ensureCatalogSection зацикливались, перезапрашивая сервер.
  if (_catalogDown || (_catalogFails[secId] || 0) >= CATALOG_MAX_TRIES) {
    _dRenderCatalogNote('Каталог временно недоступен, попробуйте позже.');
    if (_catalogDown) _dShowCatalogDown();
    return;
  }
  // undefined (не грузили) или null (прошлая попытка не удалась) → грузим.
  _dRenderCatalogLoading();
  if (!_catalogLoading[key]) {
    _ensureCatalogSection(secId).then(() => dShowResults());
  }
}

// Отбирает ли выдачу СЕРВЕР: ценовая категория или характеристика товара
// (сечение доски, направление, заполнение забора). Пустой ответ при таких
// фильтрах — «под фильтры ничего нет», а не «раздел пуст».
function _dServerFiltersActive() {
  const dyn = _dDynReady(_activeSectionId());
  if (dyn) return Object.keys(_dDynSelection(dyn)).length > 0;
  return _selectedPriceCats().length > 0
    || Object.keys(D_PROP_FILTERS).some(k => _selectedProp(k).length > 0);
}

// Сообщение вместо списка: раздел пуст или каталог недоступен.
function _dRenderCatalogNote(text) {
  const list = document.getElementById('d-mat-list');
  if (list) list.innerHTML = `<div class="d-cat-empty"><div>${text}</div></div>`;
}

// «Под выбранные фильтры товаров нет» + кнопка сброса — одна разметка для
// серверного и клиентского отбора.
function _dRenderNoMatch() {
  const list = document.getElementById('d-mat-list');
  if (!list) return;
  list.innerHTML = `<div class="d-cat-empty">
      <div>По выбранным фильтрам товаров нет.</div>
      <button class="d-cat-reset" onclick="dResetCatFilters()">Сбросить фильтры</button>
    </div>`;
}

// Сбросить ВСЕ фильтры каталога активного раздела: цвет, цену, характеристики,
// а у грядок и ограждения — их специфические фильтры.
function dResetCatFilters() {
  const f = catFilter(dActiveItem);
  for (const k of ['colors', 'prices', ...Object.keys(D_PROP_FILTERS)]) if (f[k]) f[k].clear();
  f.dyn = {}; f.dynRange = {};
  if (dActiveItem === 'beds' && S.bedFilters) for (const k of Object.keys(S.bedFilters)) S.bedFilters[k] = [];
  if (dActiveItem === 'railing' && S.railFilters) for (const k of Object.keys(S.railFilters)) S.railFilters[k] = [];
  _dRenderFilters();
  dShowResults();
}

// ── Фото товара ──
// Открывается кнопкой «Посмотреть» в развёрнутой карточке (лупа с миниатюры
// убрана по TODO). Затемнение — как у окна сметы.

function dShowPhoto(ev, url) {
  if (ev) ev.stopPropagation();   // клик по лупе не должен сворачивать карточку
  const ov = document.getElementById('d-photo-overlay');
  const img = document.getElementById('d-photo-img');
  if (!ov || !img) return;
  img.src = url;
  ov.classList.add('active');
}

function dHidePhoto() {
  const ov = document.getElementById('d-photo-overlay');
  if (ov) ov.classList.remove('active');
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { dHidePhoto(); dCloseProduct(); }
});

// URL картинки из поля каталога. Битрикс отдаёт такие поля по-разному: строкой-URL,
// объектом ({src|url|path}) или числовым id файла — id адресом не является, его
// отбрасываем. Кавычки вырезаем: URL подставляется внутрь style="…url('…')".
function _pictureUrl(v) {
  if (!v) return '';
  if (typeof v === 'object') return _pictureUrl(v.src || v.url || v.path || v.SRC || '');
  if (typeof v !== 'string') return '';
  const s = v.trim().replace(/['"]/g, '');
  return /^\d+$/.test(s) ? '' : s;
}

// Миниатюра карточки товара: у доски превью материала — сама DPK-текстура, у прочих
// товаров (мебель) её нет, поэтому падаем на картинки каталога. Фото товара
// показываем целиком (contain), текстуру — с заполнением (cover).
function _productThumbStyle(p) {
  const tex = (p.textureUrls && p.textureUrls.textures_dpc_diffusion) || '';
  if (tex) return `background-image:url('${tex}');background-size:cover;background-position:center;`;
  const pic = _pictureUrl(p.previewPicture) || _pictureUrl(p.detailPicture);
  if (pic) return `background-image:url('${pic}');background-size:contain;background-repeat:no-repeat;`
                + 'background-position:center;background-color:#fff;';
  return 'background:#bbb;';
}

// Товар уже применён к активному элементу? По нему кнопка «Применить» гаснет.
function _isProductApplied(pid) {
  const el = dActiveItem;
  // Фасад: «Применено» — товар ВЫБРАННОЙ рамки (у рамок он свой).
  if (el === 'facade' || el === 'facade2') {
    const i = facadeActiveIdx(el);
    const r = i !== null ? facadeRects(el)[i] : null;
    return !!(r && r.pid === pid);
  }
  const em = el && S.elementMat ? S.elementMat[el] : null;
  return !!(em && em.productId === pid);
}

// Кнопки «Применить» карточек — по выбранной рамке фасада (выбор меняется в
// сцене без перерисовки каталога).
function _dSyncApplyButtons() {
  document.querySelectorAll('#d-mat-list .d-mat-btn-apply').forEach(b => {
    const m = /dApplyRealMat\(event,\s*'?([^)']+)'?\)/.exec(b.getAttribute('onclick') || '');
    if (!m) return;
    const pid = isNaN(+m[1]) ? m[1] : +m[1];
    const on = _isProductApplied(pid);
    b.disabled = on;
  });
}

function _dRenderRealResults(allProducts) {
  const list = document.getElementById('d-mat-list');
  if (!list) return;
  // Цвет — приоритетно из ПОЛЯ color (появилось в API 2026-07-29, имена совпадают
  // с палитрой COLORS.md); затем название; preview_text — fallback (см. _itemColors).
  // Серверные фильтры отобрали выдачу сами — клиентские отборы не нужны.
  const products = _dDynReady(_activeSectionId()) ? allProducts
    : _bedFilterProducts(_railingFilterProducts(_filterByColors(_filterRealByPrice(allProducts),
    p => [p.color || '', p.name || '', p.previewText || ''])));
  // Связанный товар (терраса ↔ ступени ↔ ограждение) виден всегда: если его
  // отсеяли фильтры или он не попал в выдачу раздела — ставим первым.
  const lf = (_dLinkFocus && _dLinkFocus.sec === dActiveItem) ? _dLinkFocus.product : null;
  if (lf && !products.some(p => p.id === lf.id)) products.unshift(lf);
  if (!products.length) { _dRenderNoMatch(); return; }
  // В «Садовой мебели» по кнопке открывается фото товара, в остальных разделах —
  // текстура (TODO.md, этап 1 п.11). Раздел берём по пункту меню: _activeSectionId()
  // возвращает НОМЕР раздела каталога, а не его id.
  // С правки 2026-11-20 вместо «Посмотреть текстуру» — «Подробнее»: окно с
  // текстурой (или фото) и полной информацией о товаре (dShowProduct).
  list.innerHTML = products.map(p => {
    const price = _productPrice(p);
    const thumbStyle = _productThumbStyle(p);
    const desc = _dProductText(p);
    return `
    <div class="d-mat-card" id="dmc-${p.id}">
      <div class="d-mat-head" onclick="dToggleMatCard(${p.id})">
        <div class="d-mat-thumb" style="${thumbStyle}"></div>
        <div class="d-mat-info">
          <div class="d-mat-name">${p.name || ''}</div>
          <div class="d-mat-price">${price != null ? 'от ' + Math.round(price) + ' ₽' : 'цена по запросу'}</div>
        </div>
        <button class="d-mat-exp">▼</button>
      </div>
      <div class="d-mat-body"><div class="d-mat-detail">
        ${desc ? `<div class="d-mat-desc">${_dEsc(desc)}</div>` : ''}
        <div class="d-mat-actions">
          <button class="d-mat-btn d-mat-btn-view" onclick="dShowProduct(event, ${p.id})">Подробнее</button>
          <button class="d-mat-btn d-mat-btn-apply" onclick="dApplyRealMat(event, ${p.id})"
                  ${_isProductApplied(p.id) ? 'disabled' : ''}>Применить</button>
        </div>
      </div></div>
    </div>`;
  }).join('');
  _dApplyLinkFocus();
}

// ── «Подробнее» о товаре (правка 2026-11-20) ──
// Окно с крупной текстурой (у мебели — фото) и всем, что о товаре отдаёт сервер:
// название, цена, цвет, описание и характеристики. Подписи характеристик — из
// фильтров раздела с сервера (те же «Ширина доски», «Толщина», «Столб:
// ширина»…), для остального — свои (D_PROP_LABELS). Служебные поля (текстуры,
// модели, связанные товары) не показываются.
const D_PROP_LABELS = {
  brand: ['Бренд'],
  price_category: ['Ценовая категория', '', { budget: 'Эконом', balance: 'Средний', premium: 'Премиум' }],
  core_type: ['Сечение доски', '', { solid: 'Полнотелая', hollow: 'Пустотелая' }],
  board_direction: ['Направление доски', '', { horizontal: 'Горизонтально', vertical: 'Вертикально' }],
  fence_type: ['Тип забора', '', { woven: 'Плетёный', board: 'Из доски' }],
  'dimensions.length': ['Длина', 'мм'],
  'dimensions.width': ['Ширина', 'мм'],
  'dimensions.height': ['Высота', 'мм'],
  'components.post.dimensions.width': ['Столб: ширина', 'мм'],
  'components.post_cap.type': ['Крышка-юбка столба', '', { dpk: 'ДПК', plastic: 'Пластик', metal: 'Металл' }],
  'components.corner_bracket.type': ['Тип уголка', '',
    { plastic_joint: 'Пластиковый шарнир', plastic_angle: 'Пластиковый угол', metal: 'Металлический' }],
  material: ['Материал'],
};
const D_PROP_SKIP = /^(textures|related_product_ids|glb_url)(\.|$)/;

// Описание товара текстом: HTML-описание без разметки.
function _dProductText(p) {
  const t = (p && p.previewText) || '';
  if (!t) return '';
  if (p.previewTextType !== 'html') return t.trim();
  const d = new DOMParser().parseFromString(t, 'text/html');
  return (d.body.textContent || '').trim();
}

function _dFindProduct(pid) {
  for (const k in _catalogCache) {
    const arr = _catalogCache[k];
    if (Array.isArray(arr)) { const f = arr.find(p => p.id === pid); if (f) return f; }
  }
  const lf = _dLinkFocus && _dLinkFocus.product;
  return (lf && lf.id === pid) ? lf : null;
}

// Характеристики товара строками [подпись, значение].
function _dProductProps(p) {
  const flat = {};
  const walk = (o, path) => {
    for (const k of Object.keys(o || {})) {
      const v = o[k], key = path ? path + '.' + k : k;
      if (D_PROP_SKIP.test(key)) continue;
      if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, key);
      else if (v !== null && v !== '' && v !== undefined) flat[key] = v;
    }
  };
  walk(p.properties || {}, '');
  const dyn = _dDynReady(_activeSectionId());
  const rows = [];
  if (p.color) rows.push(['Цвет', p.color]);
  for (const key of Object.keys(flat)) {
    const f = dyn && dyn.filters.find(x => x.key === key || x.property === key);
    const loc = D_PROP_LABELS[key];
    if (!f && !loc) continue;                         // неизвестное служебное поле
    const label = (f && f.label) || loc[0];
    const unit = (f && f.unit) || (loc && loc[1]) || '';
    const raw = flat[key];
    const vals = Array.isArray(raw) ? raw : [raw];
    const shown = vals.map(v => {
      const fv = f && (f.values || []).find(x => x.value === v);
      return (loc && loc[2] && loc[2][v]) || (fv && fv.label) || String(v);
    }).join(', ');
    rows.push([label, shown + (unit && /^[\d.,\s]+$/.test(shown) ? ' ' + unit : '')]);
  }
  return rows;
}

function dShowProduct(ev, pid) {
  if (ev) ev.stopPropagation();
  const p = _dFindProduct(pid);
  const ov = document.getElementById('d-prod-overlay');
  if (!p || !ov) return;
  const tex = (p.textureUrls && p.textureUrls.textures_dpc_diffusion) || '';
  const pic = (dActiveItem === 'furniture' || !tex)
    ? (_pictureUrl(p.detailPicture) || _pictureUrl(p.previewPicture) || tex) : tex;
  const price = _productPrice(p);
  const text = _dProductText(p);
  const rows = _dProductProps(p);
  document.getElementById('d-prod-body').innerHTML = `
    <div class="d-prod-pic">${pic
      ? `<img class="loading" src="${_dEsc(pic)}" alt="" onload="this.classList.remove('loading')" onclick="dShowPhoto(event, '${_dEsc(pic).replace(/'/g, "\\'")}')">`
      : '<div class="d-prod-nopic">Нет изображения</div>'}</div>
    <div class="d-prod-info">
      <div class="d-prod-name">${_dEsc(p.name || '')}</div>
      <div class="d-prod-price">${price != null ? 'от ' + Math.round(price) + ' ₽' : 'цена по запросу'}</div>
      ${rows.length ? `<table class="d-prod-props">${rows.map(r =>
        `<tr><td>${_dEsc(r[0])}</td><td>${_dEsc(r[1])}</td></tr>`).join('')}</table>` : ''}
      ${text ? `<div class="d-prod-text">${_dEsc(text)}</div>` : ''}
    </div>`;
  const apply = document.getElementById('d-prod-apply');
  apply.disabled = _isProductApplied(p.id);
  apply.textContent = apply.disabled ? 'Применено' : 'Применить';
  apply.onclick = async e => { await dApplyRealMat(e, p.id); dCloseProduct(); };
  ov.classList.add('active');
}

function dCloseProduct() {
  const ov = document.getElementById('d-prod-overlay');
  if (ov) ov.classList.remove('active');
}

// Применить реальный товар к активному элементу (каждый элемент — независимо).
async function dApplyRealMat(e, pid) {
  const btn = e.currentTarget;
  const orig = btn.textContent;
  btn.textContent = '…';
  let product = null;
  for (const k in _catalogCache) {
    const arr = _catalogCache[k];
    if (Array.isArray(arr)) { const f = arr.find(p => p.id === pid); if (f) { product = f; break; } }
  }
  const rm = _getRM();
  if (!product && rm) { try { product = await rm.getProductById(pid); } catch (_) {} }
  if (!product) { btn.textContent = orig; return; }
  try { await product.loadTextures(); } catch (_) {}

  // modelUrl нужен мебели (GLB-модель товара); для прочих элементов он просто пуст.
  // price — чтобы «Применить» сразу обновляло смету (_setEstimateForActive).
  _applySampleToActive({ id: product.id, name: product.name, color: null,
                         textures: product.textures, modelUrl: product.modelUrl || '',
                         colorName: product.color || '',
                         // Характеристики товара — по ним 3D берёт вид крышки столба,
                         // сечение столба, высоту борта грядки и default_steps_id.
                         // Раньше они сюда не доезжали, и всё это читалось только из
                         // названия (исправлено 2026-08-31).
                         properties: product.properties || null,
                         previewText: product.previewText || '',
                         price: _productPrice(product) });
  // Связка терраса ↔ ступени ↔ ограждение: запоминаем, где выбрали последним, —
  // без террасы источником станет он. Подсказку о связанном товаре убираем:
  // выбор сделан.
  if (LINKED_KEYS[dActiveItem]) _dLinkLast = dActiveItem;
  _dLinkFocus = null;
  _dHideLinkNote();

  // Применённый товар нельзя применить повторно: кнопка гаснет, у остальных
  // карточек — снова активна (применить можно только один товар на элемент).
  btn.textContent = orig;
  const list = document.getElementById('d-mat-list');
  if (list) list.querySelectorAll('.d-mat-btn-apply').forEach(b => { b.disabled = false; });
  btn.disabled = true;
  // На телефоне каталог — отдельный экран: «Применить» возвращает к настройкам
  // элемента (ТЗ мобильной версии, п. 8).
  if (typeof mAfterApply === 'function') mAfterApply();
}

function dToggleMatCard(mid) {
  const el = document.getElementById('dmc-' + mid);
  const was = el.classList.contains('open');
  document.querySelectorAll('.d-mat-card.open').forEach(c => c.classList.remove('open'));
  if (was) return;
  el.classList.add('open');
  // Раскрытая карточка целиком в поле зрения: у карточки внизу списка кнопки
  // «Посмотреть»/«Применить» оказывались за краем контейнера. Центровать не нужно
  // (TODO п.10) — прокручиваем НА МИНИМУМ (`block: 'nearest'`): верхние карточки
  // остаются на месте, нижняя всплывает ровно настолько, чтобы кнопки были видны.
  // Ждём КОНЦА анимации раскрытия: пока max-height едет, карточка ещё низкая, и
  // прокрутка не доводит список до конца. Таймер — страховка, если transitionend
  // не придёт. Прокрутка мгновенная: smooth-анимация в части окружений не запускается.
  const body = el.querySelector('.d-mat-body');
  let scrolled = false;
  const toView = () => {
    if (scrolled) return;
    scrolled = true;
    if (body) body.removeEventListener('transitionend', toView);
    el.scrollIntoView({ block: 'nearest' });
  };
  if (body) body.addEventListener('transitionend', toView);
  setTimeout(toView, 450);
}

// Цена товара → число (на случай строки вида "от 2 400 ₽/м²").
function _parsePriceNum(s) {
  if (typeof s === 'number') return s;
  const digits = String(s || '').replace(/[^\d]/g, '');
  const v = parseInt(digits, 10);
  return isNaN(v) ? null : v;
}

// Записывает товар в смету активного элемента. Вызывается из «Применить»:
// отдельной кнопки «В смету» больше нет — применённый материал И ЕСТЬ выбор
// для сметы, а два действия на карточке путали (материал в 3D один, в смете другой).
function _setEstimateForActive(sample) { _setEstimateFor(dActiveItem, sample); }

function _setEstimateFor(secId, sample) {
  if (!secId) return;
  if (!('price' in sample)) return;   // источник цены не передал — строку сметы не трогаем
  const price = _parsePriceNum(sample.price);
  if (price == null) { delete S.estimate[secId]; _dSyncSummaryBtn(); return; }
  S.estimate[secId] = { id: sample.id, name: sample.name, price };
  _dSyncSummaryBtn();
}

// ── Геометрические метрики элементов (для сметы) ──
const _GRIDm = () => (typeof GRID !== 'undefined' ? GRID : 32);

function _rectsAreaM2(rects) {
  const G = _GRIDm(); let a = 0;
  for (const r of (rects || [])) a += (r.w * G) * (r.h * G);
  return a;
}
function _polyLenM(pts) {
  if (!pts) return 0;
  const G = _GRIDm();
  const segs = (typeof splitAtBreaks === 'function') ? splitAtBreaks(pts) : [pts.filter(p => !p.break)];
  let L = 0;
  for (const s of segs) for (let i = 0; i < s.length - 1; i++) {
    L += Math.hypot((s[i + 1].x - s[i].x) * G, (s[i + 1].y - s[i].y) * G);
  }
  return L;
}
// Ширина доски из названия товара в метрах; не распознали — 0.14 м.
//
// Порядок размеров в каталоге НЕ единый: «доска 20*140*2900» (толщина×ширина×длина),
// но «ступень узкая 150*25*3000» (ширина×толщина×длина). Поэтому не полагаемся на
// позицию: из группы размеров выбрасываем длину (≥ 1000 мм), из оставшихся ширина —
// БОЛЬШЕЕ (толщина доски ДПК — 12–25 мм, ширина — от 80 мм).
// Прежняя версия брала первое число пары и почти всегда падала на фолбэк 0.14: у
// террасной доски он совпадал с реальными 140 мм и ошибку не было видно, а ступени
// (320 мм) и фасадные панели (177 мм) считались с завышением погонажа в 1.3–2.3 раза.
const BOARD_MIN_W_MM = 80, BOARD_MAX_W_MM = 400;

function _boardWidthM(name) {
  const m = /(\d{1,4})\s*[*хxX×]\s*(\d{1,4})(?:\s*[*хxX×]\s*(\d{1,4}))?/.exec(name || '');
  if (m) {
    const dims = [m[1], m[2], m[3]].filter(Boolean).map(Number).filter(v => v < 1000);
    const w = dims.length ? Math.max(...dims) : 0;
    if (w >= BOARD_MIN_W_MM && w <= BOARD_MAX_W_MM) return w / 1000;
  }
  return 0.14;
}

// Площадь дорожек с ВЫЧЕТОМ перекрытий (TODO п.7): считается по тем же
// непересекающимся линиям, что уходят в смету объектами (_pathProjectObjects),
// поэтому цифра в панели и задание на расчёт всегда сходятся.
function _pathsAreaM2() {
  const w = (S.pathWidth || 120) / 100;
  const lines = _pathCenterLines();
  if (!lines.length) return 0;
  const cut = (typeof pathLinesNoOverlap === 'function') ? pathLinesNoOverlap(lines, w / 2) : lines;
  let L = 0;
  for (const wp of cut) for (let i = 1; i < wp.length; i++) {
    L += Math.hypot(wp[i].x - wp[i - 1].x, wp[i].z - wp[i - 1].z);
  }
  return L * w;
}

// Осевые линии дорожек в метрах плана ({x,z} — как ждут геометрические хелперы).
function _pathCenterLines() {
  const pts = S.pts.paths || [];
  const G = _GRIDm();
  const segs = (typeof splitAtBreaks === 'function') ? splitAtBreaks(pts) : [pts.filter(p => !p.break)];
  const lines = [];
  for (const seg of segs) {
    const raw = seg.filter(p => !p.break).map(p => ({ x: p.x * G, z: p.y * G }));
    const wp = [];
    for (const p of raw) {
      if (!wp.length || Math.hypot(p.x - wp[wp.length - 1].x, p.z - wp[wp.length - 1].z) > 0.05) wp.push(p);
    }
    if (wp.length >= 2) lines.push(wp);
  }
  return lines;
}

// Метрика элемента: {kind:'deck'|'linear'|'piece', value, text}.
function _elementMetric(el) {
  if (RECT_SECTIONS[el]) { const a = _rectsAreaM2(secRects(el)); return a > 0 ? { kind: 'deck', value: a, text: a.toFixed(1) + ' м²' } : null; }
  if (el === 'steps')   {
    const G = _GRIDm();
    const list = (typeof stepsAll === 'function') ? stepsAll() : (S.steps ? [S.steps] : []);
    const a = list.reduce((sum, st) => sum + (st.w * G) * (st.h * G), 0);
    return a > 0 ? { kind: 'deck', value: a, text: a.toFixed(1) + ' м²' } : null;
  }
  if (el === 'paths')   { const a = _pathsAreaM2(); return a > 0 ? { kind: 'deck', value: a, text: a.toFixed(1) + ' м²' } : null; }
  if (el === 'fence')   { const len = _polyLenM(S.pts.fence); return len > 0 ? { kind: 'linear', value: len, text: len.toFixed(1) + ' м' } : null; }
  if (el === 'railing') { const len = _polyLenM(S.pts.railing); return len > 0 ? { kind: 'linear', value: len, text: len.toFixed(1) + ' м' } : null; }
  if (el === 'beds')    { const n = (S.beds || []).length; return n > 0 ? { kind: 'piece', value: n, text: n + ' шт' } : null; }
  if (el === 'furniture') {
    // Считаем только точки с выбранным товаром (пустые — просто места под мебель).
    const n = (S.furniture || []).filter(p => p.product).length;
    return n > 0 ? { kind: 'piece', value: n, text: n + ' шт' } : null;
  }
  if (el === 'facade' || el === 'facade2') {
    // Площадь кусков, выбранных В ЭТОЙ отделке (их две) — считает viewer3d.
    const a = (typeof facadeSelectedAreaM2 === 'function') ? facadeSelectedAreaM2(el) : 0;
    return a > 0 ? { kind: 'deck', value: a, text: a.toFixed(1) + ' м²' } : null;
  }
  return null;
}

// Считает смету: строки по элементам + итог. Расчёт ориентировочный:
//   deck   — площадь → погонаж доски (площадь / ширина доски × 1.1 запас) × цена/м.пог;
//   linear — длина × 1.05 × цена/м.пог;
//   piece  — количество × цена/шт.
function _computeEstimate() {
  const order = ['terrace', 'railing', 'steps', 'paths', 'pool_terrace', 'fence',
                 'beds', 'facade', 'facade2', 'furniture'];
  const rows = [];
  for (const el of order) {
    if (!S.sections.includes(el)) continue;
    const metric = _elementMetric(el);
    if (!metric || metric.value <= 0) continue;
    const lbl = (D_SIDEBAR_ITEMS.find(i => i.id === el) || {}).lbl || el;
    const mat = S.estimate[el] || null;
    let qtyUnits = null, subtotal = null;
    if (mat && mat.price) {
      if (metric.kind === 'deck') {
        const lin = Math.ceil(metric.value / _boardWidthM(mat.name) * 1.1);
        qtyUnits = lin + ' м.пог'; subtotal = lin * mat.price;
      } else if (metric.kind === 'linear') {
        const lin = Math.ceil(metric.value * 1.05);
        qtyUnits = lin + ' м.пог'; subtotal = lin * mat.price;
      } else {
        qtyUnits = metric.value + ' шт'; subtotal = metric.value * mat.price;
      }
    }
    rows.push({ el, lbl, metric, mat, qtyUnits, subtotal });
  }
  const total = rows.reduce((s, r) => s + (r.subtotal || 0), 0);
  return { rows, total };
}

function _fmtRub(n) { return Math.round(n).toLocaleString('ru-RU') + ' ₽'; }

// ══════════════════════════════════════════════
// РАСЧЁТ ТЕРРАСЫ НА БЭКЕНДЕ (POST /api/v1/calculate_terrace/)
//
// Бэкенд считает полную спецификацию: доска, лаги, кляймеры, уголки, саморезы,
// подложки, полуступени + работы. Наш клиентский расчёт (_computeEstimate)
// остаётся для остальных элементов — у них своей ручки пока нет.
//
// Запрос: { vertices, doorDirection, deckingBoardProductId, terraceHeight }
//   vertices  — контур террасы в МИЛЛИМЕТРАХ, обход по порядку, у каждой вершины
//               vertexType: 'house' (лежит на стене дома) | 'free';
//   doorDirection — сторона света, см. TERRACE_CALC_NORTH ниже;
//   terraceHeight — высота настила над землёй, мм (= высота фундамента).
// ══════════════════════════════════════════════

// Ось «север» на плане. План: x вправо, y вниз (как canvas и мировой Z).
// Берём картографическое соглашение «север — вверх», т.е. N = −y.
// doorDirection трактуем как СТОРОНУ, где стоит дом с главной дверью, если
// смотреть с террасы: в примере бэкендера дом стоит по ребру y=0 (сверху), а
// направление указано 'N'. NB: пример не различает эту трактовку и обратную
// («куда смотрит дверь» при N = +y) — они дают одну и ту же ОСЬ и различаются
// только знаком. Для приоритета лаг важна ось, поэтому риск мал; если бэкендер
// подтвердит обратный знак — инвертировать здесь одной строкой.
const TERRACE_CALC_NORTH = { x: 0, y: -1 };

function _compassFromVec(vx, vy) {
  // Доминантная ось; север = TERRACE_CALC_NORTH, восток — вправо от него.
  const n = TERRACE_CALC_NORTH;
  const north = vx * n.x + vy * n.y;              // проекция на север
  const east  = vx * (-n.y) + vy * n.x;           // поворот севера на +90° по часовой
  return (Math.abs(north) >= Math.abs(east))
    ? (north >= 0 ? 'N' : 'S')
    : (east  >= 0 ? 'E' : 'W');
}

// Контур террасы в метрах плана (x вправо, y вниз). Берём union-контур блоков —
// тот же, по которому строится ограждение (_terraceUnionLoops из viewer3d-railing.js;
// он работает с любыми координатами, лишь бы rect'ы были в одной системе).
// Возвращает внешний контур (самый большой по площади) или null.
function _terracePlanLoop(secId) {
  const rects = secRects(secId || 'terrace').filter(r => r && r.w > 0 && r.h > 0);
  if (!rects.length || typeof _terraceUnionLoops !== 'function') return null;
  const G = _GRIDm();
  const loops = _terraceUnionLoops(rects.map(r => ({
    minX: r.x * G, maxX: (r.x + r.w) * G,
    minZ: r.y * G, maxZ: (r.y + r.h) * G,
  })));
  if (!loops.length) return null;
  const area = loop => {
    let a = 0;
    for (let i = 0; i < loop.length; i++) {
      const p = loop[i], q = loop[(i + 1) % loop.length];
      a += p.x * q.z - q.x * p.z;
    }
    return Math.abs(a) / 2;
  };
  const outer = loops.reduce((best, l) => (area(l) > area(best) ? l : best), loops[0]);
  return outer.map(p => ({ x: p.x, y: p.z }));   // z контура = y плана
}

// Вершина лежит на стене дома? Рёбра дома берём из getHousePolygonNorm (canvas.js),
// нормированные 0..1 → метры плана. Допуск 0.15 м покрывает люфт снапа к стене.
function _vertexOnHouse(pt, houseEdges, tol) {
  for (const e of houseEdges) {
    const dx = e.x2 - e.x1, dy = e.y2 - e.y1;
    const L2 = dx * dx + dy * dy;
    if (L2 < 1e-9) continue;
    let t = ((pt.x - e.x1) * dx + (pt.y - e.y1) * dy) / L2;
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(pt.x - (e.x1 + dx * t), pt.y - (e.y1 + dy * t));
    if (d <= tol) return true;
  }
  return false;
}

// Направление главной двери. Берём раскладку фасада 1-го этажа (_houseWorldTransform
// из canvas.js): дверь с флагом main, иначе первая попавшаяся. Сторону «наружу»
// определяем пробой точки по нормали (как рисуется створка на плане).
function _mainDoorDirection() {
  if (typeof _houseWorldTransform !== 'function') return null;
  const T = _houseWorldTransform();
  if (!T || !T.layout || !T.layout.edges) return null;
  let found = null;
  for (const e of T.layout.edges) {
    for (const it of e.items) {
      if (it.type !== 'door') continue;
      if (!found || it.main) found = { e, it };
      if (it.main) break;
    }
    if (found && found.it.main) break;
  }
  if (!found) return null;
  const { e, it } = found;
  const mid = T.toNorm(e.x + e.dx * (it.start + it.width / 2),
                       e.z + e.dz * (it.start + it.width / 2));
  const len = Math.hypot(e.dx, e.dz) || 1;
  let nx = -e.dz / len, ny = e.dx / len;          // нормаль к стене в плане
  const probe = 0.5 / _GRIDm();                   // 0.5 м в нормированных единицах
  if (_normPtInHouse(mid.x + nx * probe, mid.y + ny * probe)) { nx = -nx; ny = -ny; }
  // Наружная нормаль показывает ОТ дома; doorDirection — сторона, где дом (см. выше).
  return _compassFromVec(-nx, -ny);
}

// ══════════════════════════════════════════════
// РАСЧЁТ ПРОЕКТА (POST /api/v1/calculate_project/)
//
// Одна ручка считает все объекты сразу и отдаёт смету по каждому. Раньше на
// бэкенде считалась только терраса, остальное прикидывал _computeEstimate.
// mergeMaterials: false — нужен разбор по элементам, как в таблице «Итог»;
// общую стоимость складывает сам Calculator.getTotalCost.
// ══════════════════════════════════════════════

// Нормированные координаты плана (0..1 поля) → миллиметры, как ждёт API.
function _ptsToMm(pts) {
  const k = _GRIDm() * 1000;
  return pts.map(p => ({ x: Math.round(p.x * k), y: Math.round(p.y * k) }));
}

// Вершина линии стоит у СТЕНЫ ДОМА? По этому признаку в расчёт уходит
// vertexType: 'house' (контракт бэкенда от 2026-08-31, необязательное поле точки —
// «для точности расчёта»): у такой вершины линия упирается в дом, а не обрывается.
function _vertexAtHouse(pt, tol) {
  const hp = (typeof getHousePolygonNorm === 'function') ? getHousePolygonNorm() : null;
  if (!hp || !hp.corners || hp.corners.length < 3) return false;
  const c = hp.corners;
  for (let i = 0; i < c.length; i++) {
    const a = c[i], b = c[(i + 1) % c.length];
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    if (l2 < 1e-9) continue;
    let t = ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / l2;
    t = Math.max(0, Math.min(1, t));
    if (Math.hypot(pt.x - (a.x + dx * t), pt.y - (a.y + dy * t)) <= tol) return true;
  }
  return false;
}

// Ломаные элемента: разрывы (break) делят разметку на отдельные линии.
// Концам линии, стоящим на стене дома, проставляется vertexType: 'house' — там
// оградка крепится к дому и столб не нужен (calculation_api.md, «Примыкание к дому»).
// Метить можно ТОЛЬКО первую и последнюю точку: метка на внутренней точке — ошибка 400.
// У забора поле пока ничего не меняет, поэтому шлём его только для оградки.
function _linesToMm(name, markHouse) {
  const pts = S.pts[name] || [];
  const segs = (typeof splitAtBreaks === 'function')
    ? splitAtBreaks(pts)
    : [pts.filter(p => !p.break)];
  const tol = 0.15 / _GRIDm();          // 15 см в долях поля, как у примыкания ступеней
  return segs.filter(s => s.length >= 2).map(seg => {
    const mm = _ptsToMm(seg);
    if (!markHouse) return mm;
    for (const i of [0, seg.length - 1]) {
      if (_vertexAtHouse(seg[i], tol)) mm[i].vertexType = 'house';
    }
    return mm;
  });
}

// Перила лестницы (тумблер «Перила лестницы») в расчёте оградки (правка
// 2026-11-13): у точек высота z, мм — отрезок с концами на разной высоте сервер
// считает перилами на ступенях (длина вдоль уклона, поворотные крепления
// railSwivelBracket; calculation_api.md, «Перила на ступенях»). Геометрия — как
// в 3D (buildSteps3d): по линии с каждого бока лестницы, верх — на оси столба
// ограждения террасы (RAIL_INSET вглубь от кромки) на высоте настила, низ — на
// нижней ступеньке (правка 2026-11-20; раньше — на земле). Верх
// совпадает с концом линии ограждения у прохода — сервер ставит там общий столб.
function _stairRailLines() {
  if (!S.sections.includes('steps') || !(S.toggles && S.toggles['steps-railing'])) return [];
  const G = _GRIDm();
  const found = (parseFloat(document.getElementById('v-found')?.value || 80)) / 100;
  const minH = (typeof TERRACE_MIN_H !== 'undefined') ? TERRACE_MIN_H : 0.15;
  const bh = (typeof isEmptyLot === 'function' && isEmptyLot()) ? 0.35
    : Math.min(found, Math.max(minH, (typeof S.terraceH === 'number') ? S.terraceH : found));
  const rise = (typeof STEP_RISE !== 'undefined') ? STEP_RISE : 0.17;
  const depth = (typeof STEP_DEPTH !== 'undefined') ? STEP_DEPTH : 0.28;
  const nose = (typeof STEP_NOSING !== 'undefined') ? STEP_NOSING : 0.035;
  const inset = (typeof RAIL_INSET !== 'undefined') ? RAIL_INSET : 0.10;
  const riser = (typeof RISER_THICKNESS !== 'undefined') ? RISER_THICKNESS : 0.025;
  const n = Math.max(1, Math.ceil(bh / rise));
  const realRise = bh / n;
  const stairDepth = (n - 1) * depth + nose;
  // Низ — на нижней ступеньке (правка 2026-11-20): центр последней проступи, на
  // её высоте, как столб-ньюэл в buildSteps3d. Одна ступень — низ на кромке.
  const lastOff = n >= 2 ? (n - 2) * depth + (riser + depth + nose) / 2 : stairDepth;
  const zTop = Math.round(bh * 1000), zBot = Math.round((n >= 2 ? realRise : bh) * 1000);
  const Dn = _stepsDepthNorm();
  const sides = _stepsSupportSides();
  const out = [];
  for (const s of (typeof stepsAll === 'function' ? stepsAll() : [])) {
    if (!s || !(s.w > 0) || !(s.h > 0)) continue;
    const alongY = Math.abs(s.h - Dn) <= Math.abs(s.w - Dn);   // спуск по Y
    const axis = alongY ? 'y' : 'x';
    const lo = alongY ? s.y : s.x, hi = lo + (alongY ? s.h : s.w);
    let edge = null, dir = 0, best = Infinity;
    for (const sd of sides) {
      if (sd.axis !== axis) continue;
      const d = sd.out > 0 ? Math.abs(sd.coord - lo) : Math.abs(sd.coord - hi);
      if (d < best) { best = d; edge = sd.coord; dir = sd.out; }
    }
    if (edge === null || best > 0.3 / G) continue;          // лестница не у террасы
    const width = alongY ? s.w : s.h;
    const c = (alongY ? s.x : s.y) + width / 2;
    const off = _stepsRailOffsetNorm(width);
    const top = edge - dir * inset / G, bot = edge + dir * lastOff / G;
    for (const sign of [-1, 1]) {
      const lat = c + sign * off;
      const a = alongY ? { x: lat, y: top } : { x: top, y: lat };
      const b = alongY ? { x: lat, y: bot } : { x: bot, y: lat };
      const mm = _ptsToMm([a, b]);
      mm[0].z = zTop; mm[1].z = zBot;
      out.push(mm);
    }
  }
  return out;
}

// Ступень по умолчанию для выбранной доски террасы: свойство default_steps_id
// (контракт бэкенда от 2026-08-31). Поля может не быть или оно может быть null —
// тогда возвращаем null и всё работает как раньше.
const PROP_DEFAULT_STEPS = 'default_steps_id';
function _defaultStepsProductId() {
  const t = (S.elementMat && S.elementMat.terrace) || null;
  const v = (t && typeof productProp === 'function') ? productProp(t, PROP_DEFAULT_STEPS) : undefined;
  const id = (typeof v === 'string') ? parseInt(v, 10) : v;
  return (typeof id === 'number' && isFinite(id) && id > 0) ? id : null;
}

// id товара, выбранного для элемента: сначала явный выбор «В смету», затем
// применённый к элементу материал. null — бэкенд возьмёт товар по умолчанию.
function _elementProductId(el) {
  const est = S.estimate && S.estimate[el];
  if (est && est.id) return est.id;
  const mat = S.elementMat && S.elementMat[el];
  return (mat && mat.productId) || null;
}

// Вершина лежит на кромке террасы? От этого зависит vertexType ступеней:
// ступеням неоткуда начинаться, если фигура не примыкает к террасе.
function _vertexOnTerrace(pt, tol) {
  for (const r of (S.terraceRects || [])) {
    const insideX = pt.x >= r.x - tol && pt.x <= r.x + r.w + tol;
    const insideY = pt.y >= r.y - tol && pt.y <= r.y + r.h + tol;
    if (!insideX || !insideY) continue;
    const dEdge = Math.min(
      Math.abs(pt.x - r.x), Math.abs(pt.x - (r.x + r.w)),
      Math.abs(pt.y - r.y), Math.abs(pt.y - (r.y + r.h)));
    if (dEdge <= tol) return true;
  }
  return false;
}

// Ступени — прямоугольник на плане; высота подъёма = высота настила террасы.
function _stepsProjectObject(name, stair) {
  const s = stair || S.steps;
  if (!s || !(s.w > 0) || !(s.h > 0)) return null;
  const tol = 0.15 / _GRIDm();          // 15 см в долях поля, как у примыкания к дому
  const corners = [
    { x: s.x, y: s.y }, { x: s.x + s.w, y: s.y },
    { x: s.x + s.w, y: s.y + s.h }, { x: s.x, y: s.y + s.h },
  ];
  const k = _GRIDm() * 1000;
  const vertices = corners.map(c => ({
    x: Math.round(c.x * k), y: Math.round(c.y * k),
    vertexType: _vertexOnTerrace(c, tol) ? 'terrace' : 'free',
  }));
  // Без примыкания к террасе расчёт ступеней заведомо падает («ступеням неоткуда
  // начинаться»), а ошибка одного объекта роняет весь проект. Поэтому такие
  // ступени в запрос не кладём — лучше смета без них, чем никакой.
  if (!vertices.some(v => v.vertexType === 'terrace')) return null;
  const height = Math.round((typeof S.terraceH === 'number' ? S.terraceH : 0.8) * 1000);
  // Свой товар ступеней важнее; если его нет — ступень по умолчанию от доски террасы.
  return { type: CalculationType.STEPS, name, vertices, height,
           stepProductId: _elementProductId('steps') || _defaultStepsProductId() };
}

// Мебель — состав изделий: id товара → количество точек с ним.
function _furnitureProjectObject(name) {
  const items = {};
  for (const p of (S.furniture || [])) {
    if (!p.product || !p.product.id) continue;
    items[p.product.id] = (items[p.product.id] || 0) + 1;
  }
  return Object.keys(items).length
    ? { type: CalculationType.FURNITURE, name, items }
    : null;
}

// Грядки — состав изделий, как у мебели: `items` с идентификаторами конфигураций
// и количеством (calculation_api.md, «Грядки»). Размер грядки — это вариант товара,
// поэтому в расчёт уходит id ВЫБРАННОЙ конфигурации, то есть тот же id, что применён
// к элементу.
function _bedsProjectObject(name) {
  const id = _elementProductId('beds');
  const n = (S.beds || []).length;
  if (!id || !n) return null;
  const type = (typeof CalculationType !== 'undefined') ? CalculationType.GARDEN_BEDS : null;
  if (!type) return null;
  return { type, name, items: { [id]: n } };
}

// ── Дорожки: осевая линия + ширина → замкнутый контур ленты ──
//
// API ждёт КОНТУР (calculation_api.md, «Дорожка»): опорная («стартовая») сторона —
// это ширина дорожки, от неё идёт обход; на каждом повороте у обеих боковых сторон
// появляется по вершине, и число вершин у них должно совпадать. У нас хранится
// осевая ломаная и ширина, поэтому кромки считаем тем же оффсетом с миттером, что
// и 3D-лента (_offsetPolyline из viewer3d-builders) — смета совпадёт с картинкой.
// Порядок вершин: right[0], left[0] (обе 'start'), дальше левая кромка до конца,
// затем правая обратно — как в примере контракта.
// Каждая линия разметки (разрывы {break:true}) — отдельный объект дорожки.
function _pathProjectObjects(name) {
  if (typeof _offsetPolyline !== 'function') return [];
  const halfW = ((S.pathWidth || 120) / 100) / 2;      // м
  // Осевые в метрах плана; {x,z} — как ждёт _offsetPolyline (z = y плана).
  const lines = _pathCenterLines();
  if (!lines.length) return [];
  // Перекрытия вычитаем (TODO п.7): примыкания подрезаются, как в 3D, а куски,
  // накрытые полотном другой дорожки на пересечении, выбрасываются — иначе одна
  // и та же площадь уходила в смету дважды, от каждой из пересекающихся дорожек.
  const trimmed = (typeof pathLinesNoOverlap === 'function')
    ? pathLinesNoOverlap(lines, halfW)
    : ((typeof _trimPathJunctions === 'function') ? _trimPathJunctions(lines, halfW) : lines);
  const productId = _elementProductId('paths');
  const objs = [];
  trimmed.forEach((wp, i) => {
    const { left, right } = _offsetPolyline(wp, halfW);
    const loop = [right[0], ...left, ...right.slice(1).reverse()];
    const ox = Math.min(...loop.map(p => p.x)), oy = Math.min(...loop.map(p => p.z));
    const mm = v => Math.round(v * 1000);
    const vertices = loop.map((p, k) => ({
      x: mm(p.x - ox), y: mm(p.z - oy),
      vertexType: (k <= 1) ? 'start' : 'free',      // опорная сторона right[0]–left[0]
    }));
    objs.push({
      type: CalculationType.PATH,
      name: trimmed.length > 1 ? `${name} ${i + 1}` : name,
      vertices,
      deckingBoardProductId: productId,
    });
  });
  return objs;
}

// Объекты проекта. Терраса у бассейна и причал уходят тем же типом TERRACE —
// это отдельно стоящие террасы, все вершины 'free'.
function _projectObjects() {
  const lbl = id => (D_SIDEBAR_ITEMS.find(i => i.id === id) || {}).lbl || id;
  const objs = [];

  for (const secId of Object.keys(RECT_SECTIONS)) {   // terrace, pool_terrace
    if (!S.sections.includes(secId)) continue;
    const req = buildTerraceCalcRequest(secId);
    if (req.payload) objs.push({ type: CalculationType.TERRACE, name: lbl(secId), ...req.payload });
  }
  if (S.sections.includes('steps')) {
    // Лестниц может быть несколько — каждая идёт в расчёт отдельным объектом
    // (правка 2026-08-30). Номер в имени появляется, только когда их больше одной.
    const stairs = (typeof stepsAll === 'function') ? stepsAll() : (S.steps ? [S.steps] : []);
    stairs.forEach((st, i) => {
      const nm = stairs.length > 1 ? `${lbl('steps')} №${i + 1}` : lbl('steps');
      const o = _stepsProjectObject(nm, st);
      if (o) objs.push(o);
    });
  }
  if (S.sections.includes('paths')) {
    for (const o of _pathProjectObjects(lbl('paths'))) objs.push(o);
  }
  // Перила лестницы — та же оградка, тем же запросом (с высотами точек). Нет
  // ограждения террасы — идут своим объектом оградки.
  const stairRails = _stairRailLines();
  // Верх перил стоит у угла прохода, но на отступе перил от края ступеней — в
  // паре сантиметров от конца линии ограждения. Притягиваем его к этому концу
  // (до 20 см): там один общий столб, а не два рядом.
  if (stairRails.length && S.sections.includes('railing')) {
    const ends = [];
    for (const ln of _linesToMm('railing', false)) ends.push(ln[0], ln[ln.length - 1]);
    for (const ln of stairRails) {
      const t = ln[0];
      let best = null, bd = 200;
      for (const e of ends) {
        const d = Math.hypot(e.x - t.x, e.y - t.y);
        if (d < bd) { bd = d; best = e; }
      }
      if (best) { t.x = best.x; t.y = best.y; }
    }
  }
  if (stairRails.length && !S.sections.includes('railing')) {
    objs.push({ type: CalculationType.RAILING, name: 'Перила лестницы', lines: stairRails,
                sectionProductId: _elementProductId('railing') });
  }
  for (const el of ['railing', 'fence']) {
    if (!S.sections.includes(el)) continue;
    const lines = _linesToMm(el, el === 'railing');
    if (el === 'railing') lines.push(...stairRails);
    if (!lines.length) continue;
    const o = { type: el === 'fence' ? CalculationType.FENCE : CalculationType.RAILING,
                name: lbl(el), lines, sectionProductId: _elementProductId(el) };
    // Калитки в разметке не учитываются — отдельного инструмента для них нет.
    // Калитка в разметке — одна на забор (TODO.md, этап 2 п.8).
    if (el === 'fence') { o.gateCount = S.fenceGate ? 1 : 0; o.picketProductId = null; }
    objs.push(o);
  }
  if (S.sections.includes('beds')) {
    const o = _bedsProjectObject(lbl('beds'));
    if (o) objs.push(o);
  }
  if (S.sections.includes('furniture')) {
    const o = _furnitureProjectObject(lbl('furniture'));
    if (o) objs.push(o);
  }
  // Отделка фасада: каждая из двух идёт своим объектом со своими участками
  // (pieces). Участки собирает viewer3d по выбранным кускам — в системе
  // координат стены, в миллиметрах. walls — все стены дома по кругу с длинами
  // (необязательный ключ, просьба бэкенда 2026-10-19).
  for (const sec of (typeof FACADE_SECS !== 'undefined' ? FACADE_SECS : ['facade'])) {
    if (!S.sections.includes(sec)) continue;
    if (typeof facadePieces !== 'function') break;
    // Товар — у каждой рамки свой; рамка без товара — доска по умолчанию (null).
    const pieces = facadePieces(sec, null);
    if (!pieces.length) continue;
    const o = { type: CalculationType.FACADE, name: lbl(sec), pieces };
    const walls = (typeof facadeWalls === 'function') ? facadeWalls() : [];
    if (walls.length) o.walls = walls;
    objs.push(o);
  }
  return objs;
}

// Тело запроса или причина, по которой считать нечего.
function buildProjectCalcRequest() {
  const objects = _projectObjects();
  if (!objects.length) return { error: 'Разметьте конструкции, чтобы рассчитать смету.' };
  return { payload: { objects, mergeMaterials: false } };
}

// id террасной доски для расчёта: сначала явный выбор «В смету», затем применённый
// к террасе товар (S.elementMat.terrace.productId пишется в _applySampleToActive).
function _deckingBoardProductId(secId) {
  return _elementProductId(secId || 'terrace');
}

// Собирает тело запроса или причину, по которой расчёт невозможен.
// { payload } | { error }
function buildTerraceCalcRequest(secId) {
  const sec = secId || 'terrace';
  const cfg = RECT_SECTIONS[sec];
  if (!S.sections.includes(sec)) return { error: `«${cfg ? cfg.label : sec}» не выбрана в проекте.` };
  const loop = _terracePlanLoop(sec);
  if (!loop || loop.length < 3) return { error: `«${cfg ? cfg.label : sec}» не размечена на плане.` };
  // Доску можно не выбирать: по контракту id необязателен, а сейчас он ещё и не
  // читается — расчёт всегда идёт на товарах по умолчанию (calculation_api.md,
  // «Выбор товаров»). Выбранный id всё равно шлём: заработает, когда в каталоге
  // заполнят характеристики.
  const productId = _deckingBoardProductId(sec);

  const G = _GRIDm();
  // Примыкание к дому считаем ТОЛЬКО для террасы/крыльца. Терраса у бассейна и
  // причал — отдельно стоящие: у них все вершины 'free', дом в расчёте не участвует.
  const houseEdges = (cfg && cfg.house && !isEmptyLot() && typeof getHousePolygonNorm === 'function')
    ? getHousePolygonNorm().edges.map(e => ({
        x1: e.x1 * G, y1: e.y1 * G, x2: e.x2 * G, y2: e.y2 * G,
      }))
    : [];
  // Начало координат — в углу bbox контура, чтобы не гонять смещение сетки участка.
  const ox = Math.min(...loop.map(p => p.x)), oy = Math.min(...loop.map(p => p.y));
  const mm = v => Math.round(v * 1000);
  const vertices = loop.map(p => ({
    x: mm(p.x - ox), y: mm(p.y - oy),
    vertexType: (houseEdges.length && _vertexOnHouse(p, houseEdges, 0.15)) ? 'house' : 'free',
  }));
  // Высота настила над землёй = высота фундамента (см → мм); без дома — 35 см, как в 3D.
  // NB: в опубликованном контракте (calculation_api.md, «Терраса») этого поля нет —
  // там height только у ступеней. Продолжаем слать до ответа бэкендера: лишнее поле
  // расчёту не мешает, а если оно учитывается — терять его нельзя.
  const foundCm = parseFloat(document.getElementById('v-found')?.value || 80);
  // Отметка настила: у пристроенной террасы и у террасы у бассейна — вровень
  // с фундаментом (та же отметка, что в 3D).
  const terraceHeight = isEmptyLot() ? 350 : Math.round(foundCm * 10);
  const payload = {
    vertices,
    doorDirection: _mainDoorDirection() || 'N',
    deckingBoardProductId: productId,
    terraceHeight,
  };
  // Бассейн вырезает часть настила — площадь выреза уходит в задание (TODO.md,
  // этап 2 п.14). Поля в опубликованном контракте нет: шлём как дополнительное,
  // по образцу terraceHeight. Считаем ровно ту часть, что попала на блоки секции.
  if (sec === 'pool_terrace' && S.pool && typeof _poolCutAreaM2 === 'function') {
    const cut = _poolCutAreaM2();
    if (cut > 0.01) {
      payload.poolCutoutArea = Math.round(cut * 1e6);      // мм², как и вершины
      payload.poolShape = S.pool.kind === 'round' ? 'round' : 'rect';
    }
  }
  return { payload };
}

// Площадь выреза под бассейн (м²) — пересечение бассейна с блоками террасы.
function _poolCutAreaM2() {
  if (!S.pool || typeof poolPolygonWorld !== 'function') return 0;
  const lw = (typeof lastHouseSize === 'function') ? lastHouseSize() : { L: 0, W: 0 };
  const poly = poolPolygonWorld(lw.L, lw.W);
  if (!poly) return 0;
  let area = 0;
  for (const pp of (typeof _terraceRectsToPolygons === 'function'
                    ? _terraceRectsToPolygons('pool_terrace') : [])) {
    const w = canvasToWorld(pp, lw.L, lw.W);
    const minX = Math.min(...w.map(p => p.x)), maxX = Math.max(...w.map(p => p.x));
    const minZ = Math.min(...w.map(p => p.z)), maxZ = Math.max(...w.map(p => p.z));
    area += polyAreaM2(clipPolyToRect(poly, minX, maxX, minZ, maxZ));
  }
  return area;
}

// ── Запрос к бэкенду через Calculator + кэш по телу запроса ──
//
// Сетевую часть держит обёртка бэкендера (backend_API/Calculator.js): адрес,
// метод, разбор ответа и ошибок. Свой fetch убран, чтобы формат запроса жил в
// одном месте — в их библиотеке и calculation_api.md.
// { key, payload, error?, tabs: { [id вкладки]: { state:'loading'|'ok'|'err', data, error } } }
// error на верхнем уровне — запрос не собрался, вкладки не запрашивались.
let _projectCalc = null;
let _calculator = null;

function _dCalculator() {
  if (_calculator) return _calculator;
  if (typeof Calculator === 'undefined') return null;
  const domain = (typeof RESOURCE_API_DOMAIN !== 'undefined') ? RESOURCE_API_DOMAIN : '';
  _calculator = new Calculator(domain + '/api/v1/');
  return _calculator;
}

// Текст для пользователя по виду ошибки. Ветвимся по kind, а не по тексту:
// message предназначен для показа, а не для разбора (calculator.md, «Ошибки»).
function _calcErrorText(e) {
  switch (e && e.kind) {
    case CalculationErrorKind.GEOMETRY:  return e.message;   // про контур — показываем как есть
    case CalculationErrorKind.MATERIALS: return 'Расчёт временно недоступен: в каталоге не заполнены характеристики товара.';
    case CalculationErrorKind.NETWORK:   return 'Сервис расчёта недоступен, попробуйте ещё раз.';
    case CalculationErrorKind.TIMEOUT:   return 'Смета не собралась за отведённое время, попробуйте ещё раз.';
    default: return 'Ошибка расчёта, подробности в консоли.';
  }
}

// Запускает расчёт открытой вкладки сметы, если её ещё нет для текущего тела
// запроса; перерисовывает блок по готовности.
// Запрос — НА КАЖДУЮ вкладку со своей опцией (правка 2026-11-01, просьба
// бэкенда). Опцию Calculator применяет к ответу сервера, а у забора и оградки
// «Только товар» — это сводка mainMaterials, которой нет в уже урезанном
// ответе ALL_WITH_WORKS: прежняя схема «один полный запрос, вкладки режем сами»
// теряла её, и оградка в первой вкладке пропадала. Одинаковый запрос сервер
// десять минут отдаёт из кэша, так что лишние запросы почти бесплатны.
// Ответы кэшируются по вкладке, пока не изменится тело запроса.
function _ensureProjectCalc(tabId) {
  const req = buildProjectCalcRequest();
  if (req.error) { _projectCalc = { key: 'x', error: req.error, tabs: {} }; return; }
  const calc = _dCalculator();
  if (!calc) { _projectCalc = { key: 'x', error: 'Сервис расчёта не подключён.', tabs: {} }; return; }
  const key = JSON.stringify(req.payload);
  if (!_projectCalc || _projectCalc.key !== key) _projectCalc = { key, payload: req.payload, tabs: {} };
  const tab = D_EST_TABS.find(t => t.id === (tabId || _dEstTab)) || D_EST_TABS[0];
  const cur = _projectCalc.tabs[tab.id];
  if (cur && cur.state !== 'err') return;
  const slot = _projectCalc.tabs[tab.id] = { state: 'loading' };
  const mine = _projectCalc;
  calc.getCalculation(CalculationType.PROJECT, req.payload, tab.opt())
    .then(data => { slot.state = 'ok'; slot.data = data; })
    .catch(e => {
      console.warn('[calculate_project]', tab.id, e);
      slot.state = 'err'; slot.error = _calcErrorText(e);
    })
    .then(() => { if (_projectCalc === mine) _dRenderProjectCalc(); });
}

// Итог по объекту: материалы + работы.
function _objectCalcTotal(obj) {
  if (!obj) return 0;
  const mats = Object.values(obj.materials || {}).reduce((s, m) => s + (m.totalCost || 0), 0);
  const works = (obj.works || []).reduce((s, w) => s + (w.cost || 0), 0);
  return mats + works;
}

// Вкладки сметы (правка 2026-10-16) → опции Calculator. Каждая вкладка —
// свой запрос с опцией (_ensureProjectCalc).
const D_EST_TABS = [
  { id: 'main',  lbl: 'Только товар',     opt: () => CalculationOption.ONLY_MAIN_MATERIALS },
  { id: 'mats',  lbl: 'С комплектующими', opt: () => CalculationOption.ONLY_MATERIALS },
  { id: 'works', lbl: 'С работой',        opt: () => CalculationOption.ALL_WITH_WORKS },
];
let _dEstTab = 'main';

function dSetEstTab(id) {
  _dEstTab = id;
  try { _ensureProjectCalc(id); }
  catch (e) { console.error('[project calc] не удалось собрать запрос', e); }
  _dRenderProjectCalc();
}

function _dRenderProjectCalc() {
  const host = document.getElementById('d-project-calc');
  if (!host) return;
  const head = '<div class="est-title">Расчёт по спецификации</div>';
  if (!_projectCalc || _projectCalc.error) {
    host.innerHTML = head + `<div class="est-empty">${(_projectCalc && _projectCalc.error) || 'Расчёт недоступен.'}</div>`;
    return;
  }
  const tab = D_EST_TABS.find(t => t.id === _dEstTab) || D_EST_TABS[0];
  // Вкладки видны всегда, даже пока считается или упала одна из них: на другую
  // можно переключиться.
  const tabs = `<div class="est-tabs">${D_EST_TABS.map(t =>
    `<button class="est-tab${t.id === tab.id ? ' active' : ''}"
             onclick="event.stopPropagation(); dSetEstTab('${t.id}')">${t.lbl}</button>`).join('')}</div>`;
  const c = _projectCalc.tabs[tab.id];
  if (!c || c.state === 'loading') {
    host.innerHTML = head + tabs + '<div class="d-cat-loading"><div class="d-cat-spinner"></div>Считаем проект…</div>';
    return;
  }
  if (c.state === 'err') {
    host.innerHTML = head + tabs + `<div class="est-empty">${c.error || 'Расчёт недоступен.'}</div>`;
    return;
  }
  const objects = (c.data && c.data.objects) || [];
  if (!objects.length) {
    host.innerHTML = head + tabs + '<div class="est-empty">Бэкенд вернул пустой расчёт.</div>';
    return;
  }
  const row = (name, tag, qty, unit, price, cost) => `
    <tr>
      <td>${tag || ''}</td>
      <td class="est-mat">${name || ''}</td>
      <td class="est-r">${qty != null ? qty : '—'} ${unit || ''}</td>
      <td class="est-r">${price != null ? _fmtRub(price) : '—'}</td>
      <td class="est-r">${cost != null ? _fmtRub(cost) : '—'}</td>
    </tr>`;

  let total = 0;
  const sections = objects.map(o => {
    const mats = Object.values(o.materials || {});
    const works = o.works || [];
    const sum = _objectCalcTotal(o);
    total += sum;
    // description — краткое описание объекта от сервера («Терраса: доска TalverWood»).
    return `
      <div class="est-obj-title">${o.name || o.type || ''}</div>
      ${o.description ? `<div class="est-obj-desc">${o.description}</div>` : ''}
      <table class="est-table">
        <thead><tr><th>Позиция</th><th>Наименование</th><th class="est-r">Кол-во</th><th class="est-r">Цена</th><th class="est-r">Сумма</th></tr></thead>
        <tbody>
          ${mats.map(m => row(m.name, m.ruTag, m.totalDimensionCount, m.dimension,
                              m.pricePerDimension, m.totalCost)).join('')}
          ${works.map(w => row(w.name, 'Работы', w.totalDimensionCount, w.dimension,
                               w.pricePerDimension, w.cost)).join('')}
        </tbody>
        <tfoot><tr><td colspan="4" class="est-r">Итого:</td><td class="est-r est-total">${_fmtRub(sum)}</td></tr></tfoot>
      </table>`;
  }).join('');

  host.innerHTML = head + tabs + sections + `
    <div class="est-project-total">Итого по проекту: <span class="est-total">${_fmtRub(total)}</span></div>`;
}

// ══════════════════════════════════════════════
// SUMMARY
// ══════════════════════════════════════════════
function dShowSummary() {
  // В смете остаётся ТОЛЬКО расчёт по спецификации (правка 2026-10-04): описание
  // проекта (тип дома, площадь, фундамент, этажи, настроенные разделы) и
  // предварительная клиентская смета убраны. _computeEstimate нужен здесь лишь
  // затем, чтобы понять, размечено ли что-нибудь: без разметки и без товаров
  // расчёт не запускается — вместо него короткое сообщение.
  const head = '<div class="est-title">Расчёт по спецификации</div>';
  const est = _computeEstimate();
  const hasProduct = !!(S.estimate && Object.keys(S.estimate).length);
  const body = document.getElementById('d-sum-body');
  if (!est.rows.length) {
    body.innerHTML = head + '<div class="est-empty">Разметьте конструкции, чтобы рассчитать смету.</div>';
  } else if (!hasProduct) {
    // Спецификация на товарах по умолчанию при «ничего не выбрано» вводила бы в заблуждение.
    body.innerHTML = head + '<div class="est-empty">Товары ещё не выбраны.</div>';
  } else {
    // Блок заполняется асинхронно (_dRenderProjectCalc). Расчёт не должен ломать
    // смету: исключение при сборке запроса раньше обрывало dShowSummary до
    // рендера, и блок оставался пустым — неотличимо от «фичи нет в этой сборке».
    body.innerHTML = '<div id="d-project-calc"></div>';
    try {
      _ensureProjectCalc();
    } catch (e) {
      console.error('[project calc] не удалось собрать запрос', e);
      _projectCalc = { key: 'x', error: 'Не удалось собрать запрос: ' + e.message, tabs: {} };
    }
    _dRenderProjectCalc();
  }
  // Снимки рендера — после расчёта, своим блоком (_dRenderProjectCalc
  // перерисовывает только #d-project-calc).
  body.insertAdjacentHTML('beforeend', _dShotsSummaryHtml());
  document.getElementById('d-summary-overlay').classList.add('active');
}

// ── Заявка: имя, почта, согласие ──────────────────────────────────────────
// «Отправить заявку» в смете открывает это окно; по «Отправить» на сервер уходит
// имя, почта, ОПИСАНИЕ проекта и данные для расчёта (project-io.js): по ним
// бэкенд сам собирает смету в PDF к письму — посчитанной сметы в запросе нет.
// Ключ проекта возвращается в ответе — по нему приходит ссылка в письме.
function dOpenRequest() {
  const ov = document.getElementById('d-req-overlay');
  if (!ov) return;
  const err = document.getElementById('d-req-err');
  if (err) err.textContent = '';
  dSyncRequestConsent();
  ov.classList.add('active');
  const name = document.getElementById('d-req-name');
  if (name) setTimeout(() => name.focus(), 50);
}

// Без галочки согласия «Отправить» заблокирована (правка 2026-09-26). Галочка
// между открытиями окна не сбрасывается: однажды данное согласие переспрашивать
// незачем, а снять его пользователь может сам.
function dSyncRequestConsent() {
  const box = document.getElementById('d-req-consent');
  const btn = document.getElementById('d-req-send');
  if (btn) btn.disabled = !(box && box.checked);
}

// ── Длина и ширина террасы ползунками (правка 2026-11-23) ──────────────────
// Были окном «Задать размеры» (2026-10-04). Ползунки меняют ВЫБРАННЫЙ блок
// через resizeRectTo (canvas.js): прижатая к дому кромка остаётся на месте,
// наложения запрещены, как при перетаскивании. Не помещается — блок не
// меняется, ползунок возвращается, подсказка говорит почему. Длина — первая
// цифра подписи под блоком (по X плана), ширина — вторая.
const D_RECT_SIZE_MAX = 20;      // м — потолок ползунка; участок 32 × 32 м

function dSetTerraceSize(which, v) {
  const sec = 'terrace';
  const idx = secActiveIdx(sec);
  const r = (idx !== null && idx !== undefined) ? secRects(sec)[idx] : null;
  if (!r) return;
  const min = RECT_MIN_M[sec] || SNAP;
  const n = parseFloat(String(v).replace(',', '.'));
  if (!isFinite(n)) return;
  const m = Math.round(Math.min(D_RECT_SIZE_MAX, Math.max(min, n)) / SNAP) * SNAP;
  const wM = which === 'w' ? m : Math.round(r.w * GRID * 100) / 100;
  const hM = which === 'h' ? m : Math.round(r.h * GRID * 100) / 100;
  const res = resizeRectTo(sec, idx, wM, hM);
  if (!res) {
    if (typeof _e3dToastOnce === 'function') _e3dToastOnce('Такой размер здесь не помещается: мешает дом, другой объект или граница участка');
    _dSyncTerraceSize();
    return;
  }
  Object.assign(r, res);
  _secChanged(sec);
  _dSyncTerraceSize();
}

// Ползунки и поля — по выбранному блоку (выбор в сцене, перетаскивание).
function _dSyncTerraceSize() {
  if (dActiveItem !== 'terrace') return;
  const idx = secActiveIdx('terrace');
  const r = (idx !== null && idx !== undefined) ? secRects('terrace')[idx] : null;
  const min = RECT_MIN_M.terrace || SNAP;
  for (const [id, val] of [['len', r && r.w], ['wid', r && r.h]]) {
    const inp = document.getElementById('v-terrace-' + id), rng = document.getElementById('r-terrace-' + id);
    const v = r ? Math.round(val * GRID * 100) / 100 : min;
    for (const el of [inp, rng]) {
      if (!el) continue;
      el.disabled = !r;
      el.min = min; el.max = D_RECT_SIZE_MAX;
    }
    if (inp && document.activeElement !== inp) inp.value = v;
    if (rng) { rng.value = v; _dSyncRangeFill(rng); }
  }
}

function dCloseRequest() {
  const ov = document.getElementById('d-req-overlay');
  if (ov) ov.classList.remove('active');
}

function dCloseRequestDone() {
  const ov = document.getElementById('d-req-done');
  if (ov) ov.classList.remove('active');
}

async function dSendRequest() {
  const nameEl = document.getElementById('d-req-name');
  const mailEl = document.getElementById('d-req-email');
  const err = document.getElementById('d-req-err');
  const btn = document.getElementById('d-req-send');
  const name = (nameEl && nameEl.value || '').trim();
  const email = (mailEl && mailEl.value || '').trim();
  const say = t => { if (err) err.textContent = t; };
  if (!name)  { say('Укажите, как к вам обращаться.'); if (nameEl) nameEl.focus(); return; }
  // Проверка почты нарочно грубая: адреса бывают неожиданные, а отказывать
  // из-за формы адреса хуже, чем отправить письмо в никуда.
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    say('Проверьте адрес почты.'); if (mailEl) mailEl.focus(); return;
  }
  const consent = document.getElementById('d-req-consent');
  if (consent && !consent.checked) { say('Отметьте согласие на обработку данных.'); return; }
  if (typeof saveProjectToServer !== 'function') { say('Сервис недоступен.'); return; }
  say('');
  if (btn) { btn.disabled = true; btn.textContent = _dShots.length ? 'Отправляем со снимками…' : 'Отправляем…'; }
  const dump = document.getElementById('d-req-dump');
  if (dump) dump.hidden = true;
  let res = null;
  try { res = await saveProjectToServer(name, email); }
  catch (e) { console.warn('[project] save failed', e); res = { error: 'Не удалось отправить заявку.', canDump: true }; }
  if (btn) btn.textContent = 'Отправить';
  dSyncRequestConsent();                   // доступность кнопки — снова по галочке
  if (!res || res.error) {
    say((res && res.error) || 'Не удалось отправить заявку.');
    // Отказ разбирает бэкенд — даём выгрузить то, что реально ушло.
    if (dump && typeof pioDumpRequest === 'function') dump.hidden = false;
    return;
  }
  dCloseRequest();
  dCloseSummary();
  const done = document.getElementById('d-req-done');
  const txt = document.getElementById('d-req-done-text');
  if (txt) {
    // Отладочный режим (?debug=…): писем нет, смета — ссылкой на PDF.
    txt.innerHTML = res.debug
      ? ('Отладочная заявка: писем нет. ' + (res.reportUrl
          ? `<a href="${res.reportUrl}" target="_blank" rel="noopener">Смета (PDF)</a>`
          : 'Смета не собралась — подробности в консоли.'))
      : 'Смета и ссылка на текущий проект отправлены менеджеру и вам на почту';
  }
  if (done) done.classList.add('active');
}

function dCloseSummary() {
  document.getElementById('d-summary-overlay').classList.remove('active');
}

// ══════════════════════════════════════════════
// TOGGLES / ACTIVE SECTION
// (Слой совместимости с мобильным флоу удалён вместе с nav.js/ui.js/catalog.js —
// no-op заглушки goTo/updProg/selHouse/tci/renderSec/renderSwatches никого не
// обслуживали. getActive и ttg остаются: их использует viewer3d и index.html.)
// ══════════════════════════════════════════════
// Парных тумблеров не осталось: ограждение стало отдельным элементом проекта,
// а навес над террасой убран совсем (TODO.md, этап 1 п.5).
const TG_PAIRS = {};
function ttg(el) {
  el.classList.toggle('on');
  const isOn = el.classList.contains('on');
  const id = el.dataset.id;
  if (id) S.toggles[id] = isOn;             // зеркало для 3D-слоя (tgOn)
  const partnerId = id && TG_PAIRS[id];
  if (partnerId) {
    const partner = document.querySelector(`.tg[data-id="${partnerId}"]`);
    if (partner) partner.classList.toggle('on', isOn);
    S.toggles[partnerId] = isOn;
  }
}

// getActive() — returns the currently active section for material application
function getActive() {
  if (dActiveItem) {
    const sec = SECS.find(s => s.id === dActiveItem);
    if (sec) return [sec];
  }
  return SECS.slice(0, 1); // fallback
}

// Resize handler
window.addEventListener('resize', () => {
  if (typeof resizeThree === 'function') resizeThree();
});

// ══════════════════════════════════════════════
