/** 轨迹页 */
import { icon } from '../core/icons.js';
import { CanvasMap, resolveTileProvider } from '../components/mapview.js';
import { getTrailTracker, onTrailEvent } from '../services/session.js';
import { watchPosition, getPosition, haversine } from '../services/geo.js';
import { trailRepo, bus } from '../core/store.js';
import { config } from '../config.js';
import {
  formatDate,
  formatTime,
  formatDistance,
  formatDuration,
  humanDuration
} from '../core/format.js';
import { download, toGPX } from '../services/exporter.js';
import { buildNarrative } from '../services/narrative.js';
import { mountainRemembers } from '../services/companion.js';
import { renderCard, downloadCard, shareCard } from '../services/sharecard.js';
import { confirmDialog, formDialog, openModal } from '../core/modal.js';
import { addPhoto, listPhotos, removePhoto } from '../services/photoStore.js';
import { toastOk, toastError, toastWarn } from '../core/toast.js';
import { escapeHtml } from '../core/dom.js';
import { appState, currentMountain, setMyPosition, allMountains } from '../state.js';

/** 读取图片并压缩成不超过 1280px 的 JPEG DataURL，避免 IndexedDB 被原图撑爆 */
async function fileToDataUrl(file) {
  const raw = await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(file);
  });
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = raw;
    });
    const max = 1280;
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.width * scale));
    c.height = Math.max(1, Math.round(img.height * scale));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  } catch {
    return raw;
  }
}

/** 照片墙弹窗：只存在本机 */
function openPhotos() {
  const { el: modalEl } = openModal({
    title: '照片墙',
    wide: true,
    body: `<div id="photoGrid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:10px"></div>
      <div style="margin-top:14px">
        <input type="file" id="photoInput" accept="image/*" hidden />
        <button class="btn btn--sm btn--primary" type="button" id="photoAdd">添加照片</button>
        <span class="muted" style="font-size:12px;margin-left:8px">只保存在本机，不上传</span>
      </div>`,
    actions: [{ label: '关闭', variant: 'ghost' }]
  });
  const grid = modalEl.querySelector('#photoGrid');
  const input = modalEl.querySelector('#photoInput');
  const renderGrid = async () => {
    const list = await listPhotos();
    grid.innerHTML = list.length
      ? list
          .map(
            (p) =>
              `<div style="position:relative"><img src="${p.dataUrl}" alt="照片" style="width:100%;border-radius:8px;display:block" /><button type="button" data-photo-del="${p.id}" style="position:absolute;top:4px;right:4px;background:rgba(0,0,0,.55);color:#fff;border:0;border-radius:50%;width:22px;height:22px;cursor:pointer;line-height:1">×</button></div>`
          )
          .join('')
      : '<p class="muted">还没有照片。上山拍的照片可以存在这里，只保存在本机。</p>';
  };
  modalEl.querySelector('#photoAdd').addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      const dataUrl = await fileToDataUrl(file);
      await addPhoto({ dataUrl });
      renderGrid();
    } catch {
      toastWarn('照片读取失败');
    }
  });
  grid.addEventListener('click', async (e) => {
    const del = e.target.closest('[data-photo-del]');
    if (del) {
      await removePhoto(del.dataset.photoDel);
      renderGrid();
    }
  });
  renderGrid();
}

/**
 * 把点序列切成多段：时间断档或异常跳变处断开。
 * 段与段之间不连线，避免把「不知道中间怎么走」的一段距离画成一条假直线。
 */
const GAP_MS = 90 * 1000; // 超过 90 秒没有点，视为断档
const MAX_SPEED_MPS = 90; // 速度异常（≈324km/h）视为 GPS 跳点
function buildPathSegments(points) {
  if (!Array.isArray(points) || !points.length) return [];
  const segs = [];
  let cur = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const dt = (b.ts || 0) - (a.ts || 0);
    const d = haversine(a, b);
    const speed = dt > 0 ? d / (dt / 1000) : Infinity;
    if (dt > GAP_MS || speed > MAX_SPEED_MPS) {
      if (cur.length) segs.push(cur);
      cur = [b];
    } else {
      cur.push(b);
    }
  }
  if (cur.length) segs.push(cur);
  return segs;
}

/** 生成一段示例轨迹（无 GPS 环境体验用） */
function demoPoints() {
  const base = currentMountain();
  const pts = [];
  const n = 160;
  const start = Date.now() - 3.2 * 3600e3;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const angle = t * Math.PI * 2.2;
    const radius = 0.012 * (1 - t * 0.35);
    pts.push({
      lat: base.lat + Math.cos(angle) * radius + Math.sin(t * 9) * 0.0012,
      lon: base.lon + Math.sin(angle) * radius * 0.9,
      altitude:
        base.elevation * 0.35 +
        base.elevation * 0.6 * Math.sin(Math.min(1, t * 1.25) * Math.PI) +
        Math.sin(t * 30) * 6,
      accuracy: 8,
      ts: start + i * 72000
    });
  }
  return pts;
}

export default {
  id: 'trail',
  title: '轨迹',
  icon: 'footprint',

  template() {
    return `
      <div class="page-head">
        <div>
          <h1 class="page-head__title">轨迹</h1>
          <p class="page-head__desc">GPS 记录 · 后台计算 · 可导出 GPX</p>
        </div>
        <div class="page-head__actions">
          <button class="icon-btn" type="button" data-action="card" title="生成光之卡片">${icon('sparkles', 19)}</button>
          <button class="icon-btn" type="button" data-action="export" title="导出 GPX">${icon('download', 19)}</button>
          <button class="icon-btn" type="button" data-action="cache-map" title="缓存当前视野（离线地图）">${icon('layers', 19)}</button>
          <button class="icon-btn" type="button" data-action="photos" title="照片墙">${icon('sparkles', 19)}</button>
        </div>
      </div>

      <div class="trail-map" id="trailMapWrap">
        <canvas id="trailCanvas"></canvas>
        <div class="team-map__tools">
          <button class="map-tool" type="button" data-action="layers" id="layerBtn" title="切换底图" aria-haspopup="true" aria-expanded="false">${icon('layers', 16)}</button>
          <button class="map-tool" type="button" data-action="locate" title="定位到我">${icon('crosshair', 16)}</button>
          <button class="map-tool" type="button" data-action="zoom-in" title="放大">${icon('zoomIn', 16)}</button>
          <button class="map-tool" type="button" data-action="zoom-out" title="缩小">${icon('zoomOut', 16)}</button>
          <button class="map-tool" type="button" data-action="fit" title="适配范围">${icon('expand', 16)}</button>
        </div>
        <div class="map-layer-menu" id="mapLayerMenu" hidden>
          <div class="map-layer-menu__title">底图来源</div>
          ${[
            ['amap', '高德', '加载快 · 中文标注'],
            ['satellite', '卫星', '真实影像'],
            ['opentopomap', '等高线', '地形 · 可离线'],
            ['osm', 'OSM', 'OpenStreetMap'],
            ['none', '无', '纯地形背景']
          ]
            .map(
              ([v, label, hint]) =>
                `<button type="button" class="map-layer-opt ${
                  config.get('map.provider', 'amap') === v ? 'is-active' : ''
                }" data-map-set="${v}">
                  <span class="map-layer-opt__text"><span class="map-layer-opt__label">${label}</span><span class="map-layer-opt__hint">${hint}</span></span>
                  <span class="map-layer-opt__check">${icon('check', 14)}</span>
                </button>`
            )
            .join('')}
        </div>
        <div class="map-empty" id="trailEmpty">
          <div class="map-empty__card">
            ${icon('mountain', 26)}
            <div>地图准备中…<br />点「开始记录」采集轨迹，或先「载入示例轨迹」看看效果</div>
            <div class="muted" style="font-size:11px;margin-top:8px;line-height:1.5">没有网络时这里只是一片深色地形，属正常；可在右上角图层里切「无 / 纯地形」。</div>
          </div>
        </div>
        <div class="trail-map__overlay">
          <span class="trail-map__badge is-idle" id="trailState"><span class="dot"></span>待机</span>
          <span class="trail-map__badge" id="trailPointCount">0 个点</span>
        </div>
      </div>

      <div class="stat-grid" style="margin-top:14px">
        <div class="stat"><div class="stat__label">距离</div><div class="stat__value" id="stDistance">0.00<small>km</small></div></div>
        <div class="stat"><div class="stat__label">累计爬升</div><div class="stat__value" id="stGain">0<small>m</small></div></div>
        <div class="stat"><div class="stat__label">用时</div><div class="stat__value" id="stTime">00:00</div></div>
        <div class="stat"><div class="stat__label">平均配速</div><div class="stat__value" id="stPace">--</div></div>
      </div>

      <div class="trail-controls">
        <button class="trail-record" type="button" id="recordBtn">${icon('play', 17)} 开始记录</button>
        <button class="btn btn--icon btn--ghost" type="button" data-action="pause" id="pauseBtn" style="display:none" title="暂停">${icon('pause', 17)}</button>
      </div>

      <div class="trail-profile" style="margin-top:14px">
        <canvas id="trailProfile"></canvas>
        <div class="trail-profile__label">
          <span id="profileMin">--</span>
          <span>海拔剖面</span>
          <span id="profileMax">--</span>
        </div>
      </div>

      <section class="section" style="margin-top:22px">
        <div class="section__head">
          <div>
            <h2 class="section__title">历史记录</h2>
            <p class="section__desc">存在本机 IndexedDB，不上传云端</p>
          </div>
          <button class="btn btn--sm btn--ghost" type="button" data-action="demo" title="生成一段示例轨迹，仅用于体验卡片生成，不是你真实走过的路">载入示例轨迹</button>
        </div>
        <div class="stack" id="trailHistory">
          <div class="loading-inline"><span class="spinner"></span>读取中…</div>
        </div>
      </section>
    `;
  },

  async mount(el, ctx) {
    const $ = (s) => el.querySelector(s);
    const canvas = $('#trailCanvas');
    const map = new CanvasMap(canvas, {
      tile: resolveTileProvider(config.get('map.provider', 'amap')),
      onMarkerClick: (m) => {
        if (m.kind === 'peak') toastOk(`任务山峰：${m.label}`);
      },
      onTileError: () => toastWarn('底图加载失败，已切换为离线地形背景')
    });
    map.setView({ lat: currentMountain().lat, lon: currentMountain().lon, zoom: 13 });

    /* ---------- 底图切换 ---------- */
    const layerMenu = $('#mapLayerMenu');
    const layerBtn = $('#layerBtn');
    const syncLayerLabel = () => {
      const name = config.get('map.provider', 'amap');
      const label =
        { amap: '高德', satellite: '卫星', opentopomap: '等高线', osm: 'OSM', none: '无' }[name] ||
        '高德';
      layerBtn.title = `切换底图 · 当前：${label}`;
    };
    const closeLayerMenu = () => {
      layerMenu.hidden = true;
      layerBtn.setAttribute('aria-expanded', 'false');
    };
    const toggleLayerMenu = () => {
      const open = layerMenu.hidden;
      layerMenu.hidden = !open;
      layerBtn.setAttribute('aria-expanded', String(open));
    };
    const applyMapProvider = (name) => {
      config.set({ map: { provider: name } });
      map.setTileProvider(resolveTileProvider(name));
      el.querySelectorAll('[data-map-set]').forEach((b) => {
        b.classList.toggle('is-active', b.dataset.mapSet === name);
      });
      bus.emit('config:change', config.all);
      syncLayerLabel();
      closeLayerMenu();
    };
    const onDocPointerDown = (e) => {
      if (layerMenu.hidden) return;
      if (layerMenu.contains(e.target) || layerBtn.contains(e.target)) return;
      closeLayerMenu();
    };
    document.addEventListener('pointerdown', onDocPointerDown);
    syncLayerLabel();

    const profileCanvas = $('#trailProfile');
    let currentPoints = [];
    let profile = [];
    let savedTrails = [];
    let currentStats = null;
    let activeTrail = null;
    let myPos = null;
    let myPosErr = null;
    let firstFix = false;
    let presenceBound = false;
    let stopPresence = null;

    /* ---------- 标记：任务山峰 + 我的位置 + 邻近山峰 ---------- */
    const refreshMarkers = () => {
      const m = currentMountain();
      const markers = [];
      // 其余山峰作为小点，帮助判断方位
      allMountains().forEach((p) => {
        if (p.id === m.id) return;
        markers.push({ id: `poi-${p.id}`, lat: p.lat, lon: p.lon, kind: 'poi', color: '#a7cdb4' });
      });
      // 任务所在的山峰
      markers.push({
        id: 'peak',
        lat: m.lat,
        lon: m.lon,
        label: m.name,
        color: '#e5a457',
        kind: 'peak'
      });
      // 我当前的位置（实时定位优先，其次取最后轨迹点）
      const here = myPos || (currentPoints.length ? currentPoints[currentPoints.length - 1] : null);
      if (here && Number.isFinite(here.lat) && Number.isFinite(here.lon)) {
        markers.push({
          id: 'self',
          lat: here.lat,
          lon: here.lon,
          label: '我',
          color: '#7fd39a',
          kind: 'self'
        });
      }
      map.setMarkers(markers);
    };

    /* ---------- 实时定位（独立于记录器，进入页面即显示「我在哪」） ---------- */
    const bindPresence = () => {
      if (presenceBound) return;
      presenceBound = true;
      stopPresence = watchPosition(
        (pos) => {
          myPos = pos;
          myPosErr = null;
          setMyPosition(pos);
          refreshMarkers();
          $('#trailEmpty')?.classList.add('hidden');
          if (!firstFix) {
            firstFix = true;
            // 首次定位：把我与任务山峰一起框进视野（记录中不打断当前视野）
            if (!tracker || !tracker.isRunning) {
              const m = currentMountain();
              map.fitBounds(
                [
                  { lat: pos.lat, lon: pos.lon },
                  { lat: m.lat, lon: m.lon }
                ],
                54,
                15
              );
            }
          }
        },
        (err) => {
          myPosErr = err;
          if (!firstFix) {
            const card = $('#trailEmpty .map-empty__card');
            if (card) {
              const denied = err?.code === 1 || /denied|permission/i.test(err?.message || '');
              card.innerHTML = `${icon('crosshair', 26)}<div>${
                denied ? '定位权限还没开' : '暂时拿不到定位'
              }<br /><span class="muted" style="font-size:11px">点「开始记录」时会再请求一次；没有定位就只能手动补录</span></div>`;
            }
          }
        },
        { maximumAge: 3000, timeout: 20000 }
      );
    };
    bindPresence();

    /* ---------- 绘制 ---------- */
    const drawProfile = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(
        80,
        profileCanvas.clientWidth || profileCanvas.parentElement.clientWidth - 28
      );
      const h = 74;
      profileCanvas.width = Math.max(1, w * dpr);
      profileCanvas.height = h * dpr;
      const c = profileCanvas.getContext('2d');
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, w, h);

      if (!profile.length) {
        c.strokeStyle = 'rgba(125,143,131,0.4)';
        c.setLineDash([3, 4]);
        c.beginPath();
        c.moveTo(0, h / 2);
        c.lineTo(w, h / 2);
        c.stroke();
        c.setLineDash([]);
        $('#profileMin').textContent = '--';
        $('#profileMax').textContent = '--';
        return;
      }

      const min = Math.min(...profile);
      const max = Math.max(...profile);
      const span = Math.max(1, max - min);
      const step = w / Math.max(1, profile.length - 1);

      const yOf = (v) => h - 8 - ((v - min) / span) * (h - 22);

      // 面积
      const grad = c.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, 'rgba(229,164,87,0.34)');
      grad.addColorStop(1, 'rgba(229,164,87,0.02)');
      c.beginPath();
      c.moveTo(0, h);
      profile.forEach((v, i) => c.lineTo(i * step, yOf(v)));
      c.lineTo(w, h);
      c.closePath();
      c.fillStyle = grad;
      c.fill();

      // 折线
      c.beginPath();
      profile.forEach((v, i) => {
        const x = i * step;
        const y = yOf(v);
        if (i === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      });
      c.strokeStyle = '#e5a457';
      c.lineWidth = 1.8;
      c.lineJoin = 'round';
      c.stroke();

      $('#profileMin').textContent = `${Math.round(min)} m`;
      $('#profileMax').textContent = `${Math.round(max)} m`;
    };

    const renderStats = (stats) => {
      if (!stats) return;
      currentStats = stats;
      $('#stDistance').innerHTML = `${(stats.distanceKm || 0).toFixed(2)}<small>km</small>`;
      $('#stGain').innerHTML = `${stats.elevation?.gain || 0}<small>m</small>`;
      $('#stTime').textContent = formatDuration(stats.duration || 0);
      $('#stPace').innerHTML = stats.avgPace
        ? `${Math.floor(stats.avgPace / 60000)}'${String(Math.floor((stats.avgPace % 60000) / 1000)).padStart(2, '0')}"<small>/km</small>`
        : '--';
    };

    const setStateBadge = (status) => {
      const badge = $('#trailState');
      if (status.running) {
        badge.classList.remove('is-idle');
        badge.innerHTML = `<span class="dot"></span>${status.paused ? '已暂停' : '记录中'}`;
      } else {
        badge.classList.add('is-idle');
        badge.innerHTML = '<span class="dot"></span>待机';
      }
      $('#trailPointCount').textContent = `${status.pointCount || 0} 个点`;
    };

    const onTrackerUpdate = (stats, points) => {
      currentPoints = points;
      profile = stats.profile || [];
      const path = stats.simplified || points;
      map.setPath(buildPathSegments(path));
      refreshMarkers();
      $('#trailEmpty')?.classList.toggle('hidden', path.length > 1 || !!myPos);
      renderStats(stats);
      drawProfile();
    };

    /* ---------- 记录器：全局单例，上山中页读同一份状态 ---------- */
    const tracker = getTrailTracker();
    const updateRecordUI = (status) => {
      setStateBadge(status);
      const btn = $('#recordBtn');
      const pauseBtn = $('#pauseBtn');
      if (!btn) return;
      if (status.running) {
        btn.classList.add('is-recording');
        btn.innerHTML = `${icon('square', 16)} 结束并保存`;
        pauseBtn.style.display = status.paused ? 'none' : 'grid';
        if (status.paused) {
          btn.innerHTML = `${icon('play', 16)} 继续记录`;
        }
      } else {
        btn.classList.remove('is-recording');
        btn.innerHTML = `${icon('play', 17)} 开始记录`;
        pauseBtn.style.display = 'none';
      }
    };
    const offSession = onTrailEvent((type, payload) => {
      if (type === 'update') onTrackerUpdate(payload.stats, payload.points);
      else if (type === 'status') updateRecordUI(payload);
      else if (type === 'error') toastError(payload?.message || '定位失败');
    });
    updateRecordUI(tracker.isRunning ? { running: true, paused: tracker.paused, pointCount: tracker.points.length } : { running: false });

    const startRecord = async () => {
      if (!navigator.geolocation) {
        toastError('当前环境不支持定位');
        return;
      }
      try {
        map.setPath([]);
        profile = [];
        drawProfile();
        await tracker.start();
        $('#trailEmpty')?.classList.add('hidden');
        toastOk(
          tracker.native
            ? '已开始记录：锁屏 / 切后台也会持续记录，结束后点「结束并保存」'
            : '开始记录，请保持应用在前台以获得更准的轨迹'
        );
        // 把我与任务山峰一起框进视野，便于看清起点与目标
        const m = currentMountain();
        const frame = [{ lat: m.lat, lon: m.lon }];
        if (myPos) frame.push({ lat: myPos.lat, lon: myPos.lon });
        map.fitBounds(frame, 54, 15);
        refreshMarkers();
      } catch (err) {
        toastError(err.message);
      }
    };

    /* ---------- 保存 ---------- */
    const stopRecord = async () => {
      const result = await tracker.stop();
      const stats = result?.stats;
      if (!stats || (stats.distance || 0) < 5) {
        toastWarn('轨迹太短，未保存');
        tracker.discard();
        return;
      }

      const name = await formDialog({
        title: '保存轨迹',
        desc: `共 ${formatDistance(stats.distance)}，累计爬升 ${stats.elevation?.gain || 0} m`,
        fields: [
          {
            name: 'name',
            label: '轨迹名称',
            value: `${currentMountain().name} · ${new Date().getMonth() + 1}/${new Date().getDate()}`,
            required: true
          },
          {
            name: 'note',
            label: '备注（可选）',
            type: 'textarea',
            placeholder: '路况、天气、同行的人…'
          }
        ],
        submitText: '保存'
      });

      if (!name) {
        tracker.discard();
        return;
      }

      // 先取保存前的历史，再 save —— 这样"第 N 次"基于真实的历史计数
      const before = await trailRepo.list();

      const saved = await trailRepo.save({
        name: name.name,
        note: name.note,
        points: result.points,
        stats,
        startedAt: result.startedAt,
        endedAt: result.endedAt,
        mountainId: currentMountain().id,
        mountainName: currentMountain().name
      });
      toastOk('已保存到本机');
      tracker.discard();
      loadHistory();

      // —— 山记得你：一次轻仪式，不是打卡，是"被记住" ——
      const memory = mountainRemembers(saved, before);
      if (memory) openMemoryModal(memory, saved);
    };

    /* ---------- 历史 ---------- */
    const loadHistory = async () => {
      savedTrails = await trailRepo.list();
      const host = $('#trailHistory');
      if (!savedTrails.length) {
        host.innerHTML = `<div class="card"><div class="empty">
          ${icon('footprint', 34)}
          <div class="empty__title">还没有轨迹</div>
          <div class="empty__desc">点上方「开始记录」实时采集，或载入示例查看效果</div>
        </div></div>`;
        return;
      }

      host.innerHTML = savedTrails
        .map((t) => {
          const s = t.stats || {};
          return `<div class="card" style="padding:12px">
            <div class="row row--between" style="align-items:flex-start">
              <div class="grow">
                <div style="font-size:14px;font-weight:600">${escapeHtml(t.name)}</div>
                <div class="trail-item__meta">
                  <span>${formatDate(t.startedAt)}</span>
                  <span>${formatDistance(s.distance ?? (s.distanceKm || 0) * 1000)}</span>
                  <span>爬升 ${s.elevation?.gain || 0} m</span>
                  <span>${humanDuration((t.endedAt || 0) - (t.startedAt || 0))}</span>
                </div>
              </div>
              <div class="row" style="gap:2px">
                <button class="icon-btn" type="button" data-preview="${t.id}" title="查看">${icon('map', 17)}</button>
                <button class="icon-btn" type="button" data-gpx="${t.id}" title="导出 GPX">${icon('download', 17)}</button>
                <button class="icon-btn" type="button" data-share="${t.id}" title="分享">${icon('share', 17)}</button>
                <button class="icon-btn" type="button" data-del="${t.id}" title="删除">${icon('trash', 17)}</button>
              </div>
            </div>
          </div>`;
        })
        .join('');
    };

    /* ---------- 山记得你：保存后的一次轻仪式 ---------- */
    const openMemoryModal = (memory, trail) => {
      const statRow = memory.stat
        ? `<p class="modal__desc" style="margin:0 0 4px">${escapeHtml(memory.stat)}</p>`
        : '';
      openModal({
        title: memory.title,
        body: `<p class="modal__desc" style="margin:0 0 6px">${escapeHtml(memory.text)}</p>${statRow}`,
        actions: [
          { label: '好', variant: 'ghost' },
          {
            label: '生成光之卡片',
            variant: 'primary',
            close: false,
            onClick: ({ close }) => {
              close();
              openCard(trail);
            }
          }
        ]
      });
    };

    /* ---------- 光之卡片 ---------- */
    const openCard = (trail) => {
      const mountain = currentMountain();
      const startedAt = trail.startedAt || Date.now();
      const hour = new Date(startedAt).getHours();
      // 天没亮就出发的，只陈述"赶在天亮前上了山"，不臆断看没看到日出
      const mode = hour < 9 ? 'dawn' : 'hike';

      const narrative = buildNarrative({
        trail,
        weather: appState.weather,
        mountain,
        mode
      });

      const canvas = renderCard({
        narrative,
        mode: 'hike',
        sourceLabel: appState.weather?.providerName
          ? `${appState.weather.providerName} · ${formatTime(appState.weather.updatedAt)}`
          : '未取到天气'
      });

      const filename = `晓山青-${trail.startedAt ? formatDate(trail.startedAt) : '轨迹'}.png`;

      openModal({
        title: '光之卡片',
        desc: '时间、坐标、海拔、当时的天气，都在这张图上',
        wide: true,
        body: `<div class="card-preview"><canvas id="trailCardCanvas"></canvas></div>`,
        actions: [
          {
            label: '分享',
            variant: 'primary',
            close: false,
            onClick: async () => {
              const ok = await shareCard(canvas, { title: '晓山青', text: narrative.headline });
              if (!ok) {
                await downloadCard(canvas, filename);
                toastOk('已保存图片');
              }
            }
          },
          {
            label: '保存图片',
            close: false,
            onClick: async () => {
              await downloadCard(canvas, filename);
              toastOk('已保存图片');
            }
          }
        ],
        onMount: (modalEl) => {
          const host = modalEl.querySelector('#trailCardCanvas');
          if (!host) return;
          host.width = canvas.width;
          host.height = canvas.height;
          host.getContext('2d').drawImage(canvas, 0, 0);
        }
      });
    };

    /* ---------- 事件 ---------- */
    el.addEventListener('click', async (e) => {
      const mapOpt = e.target.closest('[data-map-set]');
      if (mapOpt) {
        applyMapProvider(mapOpt.dataset.mapSet);
        return;
      }

      const target = e.target.closest(
        '[data-action], [data-preview], [data-gpx], [data-share], [data-del]'
      );
      if (!target) return;

      if (target.id === 'recordBtn') return;

      const action = target.dataset.action;
      if (action === 'layers') {
        toggleLayerMenu();
        return;
      }
      if (action === 'locate') {
        if (myPos) {
          map.centerOn(myPos.lat, myPos.lon, 16);
          toastOk('已定位到我的位置');
        } else {
          target.classList.add('is-busy');
          try {
            const pos = await getPosition();
            myPos = pos;
            myPosErr = null;
            setMyPosition(pos);
            refreshMarkers();
            $('#trailEmpty')?.classList.add('hidden');
            map.centerOn(pos.lat, pos.lon, 16);
            toastOk('已定位到我的位置');
          } catch (err) {
            toastError(myPosErr?.message || err.message || '定位失败，请检查定位权限');
          } finally {
            target.classList.remove('is-busy');
          }
        }
      }
      if (action === 'zoom-in') map.zoomBy(1);
      if (action === 'zoom-out') map.zoomBy(-1);
      if (action === 'fit')
        map.fitBounds(
          currentPoints.length
            ? currentPoints
            : [{ lat: currentMountain().lat, lon: currentMountain().lon }]
        );
      if (action === 'pause') {
        if (tracker.paused) tracker.resume();
        else tracker.pause();
      }
      if (action === 'export') {
        if (!currentPoints.length) {
          toastWarn('当前没有可导出的轨迹');
          return;
        }
        download(
          `track-${Date.now()}.gpx`,
          toGPX({ name: '晓山青轨迹', points: currentPoints, startedAt: currentPoints[0]?.ts }),
          'application/gpx+xml'
        );
        toastOk('GPX 已导出');
      }
      if (action === 'cache-map') {
        try {
          const n = map.prefetchView();
          toastOk(`已缓存当前视野约 ${n} 张瓦片，离线可看`);
        } catch {
          toastWarn('当前底图不支持离线缓存');
        }
      }
      if (action === 'photos') openPhotos();
      if (action === 'card') {
        if (!currentPoints.length) {
          toastWarn('还没有轨迹可以生成卡片');
          return;
        }
        openCard(
          activeTrail || {
            name: `${currentMountain().name} 轨迹`,
            startedAt: currentPoints[0]?.ts || Date.now(),
            endedAt: currentPoints[currentPoints.length - 1]?.ts || Date.now(),
            points: currentPoints,
            stats: currentStats || {}
          }
        );
      }
      if (action === 'demo') {
        const points = demoPoints();
        const fake = await new Promise((resolve) => {
          const worker = tracker.worker;
          worker
            .analyze(points)
            .then(resolve)
            .catch(() => resolve(null));
        });
        if (!fake) {
          toastError('示例计算失败');
          return;
        }
        currentPoints = points;
        profile = fake.profile || [];
        map.setPath(buildPathSegments(fake.simplified || points));
        map.fitBounds(points);
        refreshMarkers();
        $('#trailEmpty')?.classList.add('hidden');
        renderStats(fake);
        drawProfile();
        $('#trailState').innerHTML = '<span class="dot"></span>示例轨迹';
        $('#trailPointCount').textContent = `${fake.pointCount} 个点`;
        toastOk('已载入示例轨迹（不会保存）');
      }

      const previewId = target.dataset.preview;
      if (previewId) {
        const trail = savedTrails.find((t) => t.id === previewId);
        if (!trail) return;
        activeTrail = trail;
        currentPoints = trail.points || [];
        profile = trail.stats?.profile || [];
        map.setPath(buildPathSegments(trail.stats?.simplified || trail.points || []));
        map.fitBounds(trail.points || []);
        refreshMarkers();
        renderStats(trail.stats);
        drawProfile();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }

      const gpxId = target.dataset.gpx;
      if (gpxId) {
        const trail = savedTrails.find((t) => t.id === gpxId);
        download(`${trail.name || 'trail'}.gpx`, toGPX(trail), 'application/gpx+xml');
        toastOk('GPX 已导出');
      }

      const shareId = target.dataset.share;
      if (shareId) {
        const trail = savedTrails.find((t) => t.id === shareId);
        if (trail) openCard(trail);
      }

      const delId = target.dataset.del;
      if (delId) {
        const ok = await confirmDialog({
          title: '删除这条轨迹？',
          desc: '删除后不可恢复，导出的 GPX 文件不受影响。',
          confirmText: '删除',
          danger: true
        });
        if (ok) {
          await trailRepo.remove(delId);
          toastOk('已删除');
          loadHistory();
        }
      }
    });

    $('#recordBtn').addEventListener('click', async () => {
      if (!tracker.isRunning) {
        await startRecord();
      } else if (tracker.paused) {
        tracker.resume();
      } else {
        await stopRecord();
      }
    });

    const profileObserver = new ResizeObserver(() => drawProfile());
    profileObserver.observe(profileCanvas.parentElement);

    const off = bus.on('trail:change', loadHistory);
    // 导入备份 / 清除数据后，历史也要跟着变（页面是缓存挂载的）
    const offData = bus.on('data:change', loadHistory);
    await loadHistory();

    // 默认展示最近一条轨迹（保留视野，定位到达后再框住「我 + 山」）
    if (savedTrails.length) {
      const t = savedTrails[0];
      activeTrail = t;
      currentPoints = t.points || [];
      profile = t.stats?.profile || [];
      map.setPath(buildPathSegments(t.stats?.simplified || t.points || []));
      renderStats(t.stats);
      drawProfile();
      $('#trailState').innerHTML = `<span class="dot"></span>${t.name}`;
      $('#trailEmpty')?.classList.add('hidden');
    }
    refreshMarkers();
    drawProfile();

    // 上山中页的「结束并保存」跳到本页并触发同一个保存流程
    el._finishRecording = () => stopRecord();

    // 首次进入就带 finish=1（从上山中直接跳过来）时，也要走一次保存
    if (ctx?.query && new URLSearchParams(ctx.query).get('finish') === '1' && tracker.isRunning) {
      await stopRecord();
    }

    return () => {
      off();
      offData();
      offSession();
      profileObserver.disconnect();
      stopPresence?.();
      document.removeEventListener('pointerdown', onDocPointerDown);
      map.destroy();
      // tracker 保持运行（后台记录），只解绑 UI
    };
  },

  onShow(section, ctx) {
    if (!ctx?.query) return;
    const params = new URLSearchParams(ctx.query);
    if (params.get('finish') === '1') section._finishRecording?.();
  }
};
