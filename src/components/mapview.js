/**
 * 轻量 Canvas 地图
 * - 支持在线栅格底图（高德 / 卫星 / OpenStreetMap，可切换），断网时自动回退为地形底色
 * - 高德底图为 GCJ-02 坐标，内部自动把 GPS(WGS-84) 点转换到瓦片坐标系，保证定位不偏移
 * - 保留平移 / 缩放 / 标记 / 轨迹绘制，无第三方地图库依赖
 */
import { wgs84ToGcj02, gcj02ToWgs84 } from '../services/geo.js';

const TILE = 256;
const WORLD = TILE; // 世界像素 = 256 * 2^zoom
const TILE_CACHE_MAX = 280;

/** 内置底图提供方。key 对应轨迹页保存的 map.provider */
export const TILE_PROVIDERS = {
  amap: {
    label: '高德地图',
    url: 'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}',
    subdomains: ['1', '2', '3', '4'],
    crs: 'gcj02',
    attribution: '© 高德地图',
    maxZoom: 18
  },
  satellite: {
    label: '卫星影像',
    url: 'https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}',
    subdomains: ['1', '2', '3', '4'],
    crs: 'gcj02',
    attribution: '© 高德地图',
    maxZoom: 18
  },
  osm: {
    label: 'OpenStreetMap',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    subdomains: [],
    crs: 'wgs84',
    attribution: '© OpenStreetMap',
    maxZoom: 19
  },
  opentopomap: {
    label: '等高线地形',
    // OpenTopoMap：带等高线的地形图，适合山野辨向；瓦片可被 Service Worker 离线缓存
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    subdomains: ['a', 'b', 'c'],
    crs: 'wgs84',
    attribution: '© OpenTopoMap (CC-BY-SA)',
    maxZoom: 17
  }
};

/** 把设置里的 provider 名字解析为提供方对象；'none' 返回 null（纯地形背景） */
export function resolveTileProvider(name) {
  if (!name || name === 'none') return null;
  return TILE_PROVIDERS[name] || TILE_PROVIDERS.amap;
}

function toWorld(lat, lon, zoom) {
  const scale = WORLD * Math.pow(2, zoom);
  const clampedLat = Math.max(-85.05, Math.min(85.05, lat));
  const x = ((lon + 180) / 360) * scale;
  const s = Math.sin((clampedLat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale;
  return { x, y };
}

function fromWorld(x, y, zoom) {
  const scale = WORLD * Math.pow(2, zoom);
  const lon = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat, lon };
}

function metersPerPixel(lat, zoom) {
  return (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
}

export class CanvasMap {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.options = {
      minZoom: 8,
      maxZoom: 18,
      padding: 40,
      tile: null, // { url, subdomains, crs, attribution, maxZoom }
      onMarkerClick: null,
      onViewChange: null,
      onTileError: null,
      ...options
    };
    this.view = { lat: 22.55, lon: 114.06, zoom: 12 };
    this.markers = [];
    this.path = [];
    this.selectedId = null;
    this.pointers = new Map();
    this.dragging = false;
    this.lastPointer = null;
    this.pinchStart = null;
    this.raf = null;
    this.destroyed = false;

    this.tileCache = new Map();
    this._tilesOk = 0;
    this._tilesFailed = 0;
    this._tileErrorNotified = false;

    this._bind();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas.parentElement || canvas);
    this.resize();
  }

  /* ---------------- 尺寸 ---------------- */
  resize() {
    const parent = this.canvas.parentElement || this.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = parent.clientWidth;
    const h = parent.clientHeight;
    if (!w || !h) return;
    this.width = w;
    this.height = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.render();
  }

  /* ---------------- 底图 ---------------- */
  setTileProvider(provider) {
    this.options.tile = provider || null;
    if (provider?.maxZoom) this.options.maxZoom = provider.maxZoom;
    this.tileCache.clear();
    this._tilesOk = 0;
    this._tilesFailed = 0;
    this._tileErrorNotified = false;
    this.render();
  }

  /* ---------------- 坐标系辅助 ---------------- */
  _toCrs(lat, lon) {
    const t = this.options.tile;
    if (t && t.crs === 'gcj02') return wgs84ToGcj02(lat, lon);
    return { lat, lon };
  }

  _fromCrs(lat, lon) {
    const t = this.options.tile;
    if (t && t.crs === 'gcj02') return gcj02ToWgs84(lat, lon);
    return { lat, lon };
  }

  _centerWorld(zoom) {
    const c = this._toCrs(this.view.lat, this.view.lon);
    return toWorld(c.lat, c.lon, zoom);
  }

  /* ---------------- 数据 ---------------- */
  setView(view) {
    this.view = { ...this.view, ...view };
    this.view.zoom = Math.max(this.options.minZoom, Math.min(this.options.maxZoom, this.view.zoom));
    this.render();
  }

  setMarkers(markers = []) {
    this.markers = markers;
    this.render();
  }

  /**
   * 设置轨迹。支持两种形态：
   *  - 扁平的坐标数组 [ {lat,lon}, ... ] → 单段
   *  - 分段数组 [ [ {lat,lon}, ... ], ... ] → 多段（段与段之间不连线）
   */
  setPath(points = []) {
    this.path = points;
    this.render();
  }

  /** 把 path 统一成「多段」结构，供渲染使用 */
  _normalizeSegments(path) {
    if (!Array.isArray(path) || !path.length) return [];
    if (Array.isArray(path[0])) {
      return path.filter((seg) => Array.isArray(seg) && seg.length);
    }
    return [path];
  }

  select(id) {
    this.selectedId = id;
    this.render();
  }

  fitBounds(points, padding = this.options.padding, zoomCap = this.options.maxZoom) {
    const pts = (points || []).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
    if (!pts.length) return;

    if (pts.length === 1) {
      this.setView({ lat: pts[0].lat, lon: pts[0].lon, zoom: Math.min(15, zoomCap) });
      return;
    }

    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLon = Infinity;
    let maxLon = -Infinity;
    pts.forEach((p) => {
      minLat = Math.min(minLat, p.lat);
      maxLat = Math.max(maxLat, p.lat);
      minLon = Math.min(minLon, p.lon);
      maxLon = Math.max(maxLon, p.lon);
    });

    const center = { lat: (minLat + maxLat) / 2, lon: (minLon + maxLon) / 2 };
    const aCrs = this._toCrs(maxLat, minLon);
    const bCrs = this._toCrs(minLat, maxLon);

    let zoom = this.view.zoom;
    const w = Math.max(40, this.width - padding * 2);
    const h = Math.max(40, this.height - padding * 2);

    for (let z = Math.min(this.options.maxZoom, zoomCap); z >= this.options.minZoom; z--) {
      const a = toWorld(aCrs.lat, aCrs.lon, z);
      const b = toWorld(bCrs.lat, bCrs.lon, z);
      if (Math.abs(b.x - a.x) <= w && Math.abs(b.y - a.y) <= h) {
        zoom = z;
        break;
      }
      zoom = z;
    }

    this.view = { ...center, zoom };
    this.render();
  }

  centerOn(lat, lon, zoom = 16) {
    this.setView({ lat, lon, zoom });
  }

  zoomBy(delta) {
    const next = Math.max(
      this.options.minZoom,
      Math.min(this.options.maxZoom, this.view.zoom + delta)
    );
    if (next === this.view.zoom) return;
    this.view.zoom = next;
    this.render();
    this.options.onViewChange?.(this.view);
  }

  /* ---------------- 投影 ---------------- */
  project(lat, lon) {
    const c = this._centerWorld(this.view.zoom);
    const q = this._toCrs(lat, lon);
    const p = toWorld(q.lat, q.lon, this.view.zoom);
    return {
      x: p.x - c.x + this.width / 2,
      y: p.y - c.y + this.height / 2
    };
  }

  unproject(x, y) {
    const c = this._centerWorld(this.view.zoom);
    const w = fromWorld(c.x + x - this.width / 2, c.y + y - this.height / 2, this.view.zoom);
    return this._fromCrs(w.lat, w.lon);
  }

  /* ---------------- 交互 ---------------- */
  _bind() {
    const el = this.canvas;
    el.style.touchAction = 'none';

    this._onPointerDown = (e) => {
      el.setPointerCapture?.(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        this.pinchStart = {
          dist: Math.hypot(a.x - b.x, a.y - b.y),
          zoom: this.view.zoom
        };
      }
      this.dragging = true;
      this.moved = 0;
      this.lastPointer = { x: e.offsetX, y: e.offsetY };
    };

    this._onPointerMove = (e) => {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });

      if (this.pointers.size === 2 && this.pinchStart) {
        const [a, b] = [...this.pointers.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        const ratio = dist / (this.pinchStart.dist || dist);
        const zoom = Math.max(
          this.options.minZoom,
          Math.min(this.options.maxZoom, this.pinchStart.zoom + Math.log2(ratio))
        );
        this.view.zoom = zoom;
        this.render();
        return;
      }

      if (!this.dragging || !this.lastPointer) return;
      const dx = e.offsetX - this.lastPointer.x;
      const dy = e.offsetY - this.lastPointer.y;
      this.moved += Math.abs(dx) + Math.abs(dy);
      this.lastPointer = { x: e.offsetX, y: e.offsetY };

      const c = this._centerWorld(this.view.zoom);
      const nextCrs = fromWorld(c.x - dx, c.y - dy, this.view.zoom);
      const next = this._fromCrs(nextCrs.lat, nextCrs.lon);
      this.view.lat = Math.max(-84, Math.min(84, next.lat));
      this.view.lon = next.lon;
      this.scheduleRender();
    };

    this._onPointerUp = (e) => {
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.pinchStart = null;
      if (this.pointers.size === 0) {
        this.dragging = false;
        this.lastPointer = null;
        if (this.moved < 6) this._hitTest(e.offsetX, e.offsetY);
        this.options.onViewChange?.(this.view);
      }
    };

    this._onWheel = (e) => {
      e.preventDefault();
      const delta = e.deltaY > 0 ? -0.5 : 0.5;
      const before = this.unproject(e.offsetX, e.offsetY);
      const next = Math.max(
        this.options.minZoom,
        Math.min(this.options.maxZoom, this.view.zoom + delta)
      );
      if (next === this.view.zoom) return;
      this.view.zoom = next;
      // 让光标下的地理点保持不动
      const after = this.unproject(e.offsetX, e.offsetY);
      this.view.lat -= after.lat - before.lat;
      this.view.lon -= after.lon - before.lon;
      this.render();
      this.options.onViewChange?.(this.view);
    };

    el.addEventListener('pointerdown', this._onPointerDown);
    el.addEventListener('pointermove', this._onPointerMove);
    el.addEventListener('pointerup', this._onPointerUp);
    el.addEventListener('pointercancel', this._onPointerUp);
    el.addEventListener('pointerleave', this._onPointerUp);
    el.addEventListener('wheel', this._onWheel, { passive: false });
  }

  _hitTest(x, y) {
    const hit = [...this.markers].reverse().find((m) => {
      const p = this.project(m.lat, m.lon);
      return Math.hypot(p.x - x, p.y - y) < 22;
    });
    if (hit) {
      this.selectedId = hit.id;
      this.render();
      this.options.onMarkerClick?.(hit);
    }
  }

  /* ---------------- 渲染 ---------------- */
  scheduleRender() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = null;
      this.render();
    });
  }

  colors() {
    const style = getComputedStyle(document.documentElement);
    const get = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
    return {
      moss: get('--moss-400', '#649776'),
      mossDeep: get('--moss-600', '#326046'),
      dawn: get('--dawn-400', '#e5a457'),
      danger: get('--danger', '#c04b40'),
      ink: get('--ink', '#16261d'),
      text: get('--ink-2', '#4c6156')
    };
  }

  render() {
    if (this.destroyed || !this.width) return;
    const { ctx, width: w, height: h } = this;
    const c = this.colors();
    const hasTiles = !!this.options.tile;

    ctx.clearRect(0, 0, w, h);

    // 地形底色（瓦片未加载 / 断网时的兜底）
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#0d1d15');
    bg.addColorStop(0.55, '#12291d');
    bg.addColorStop(1, '#0a1710');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    if (!hasTiles) {
      // 无底图：保留地形斑块与网格
      ctx.save();
      ctx.globalAlpha = 0.5;
      const blobs = [
        { x: w * 0.24, y: h * 0.32, r: h * 0.42, color: 'rgba(63,107,76,0.28)' },
        { x: w * 0.74, y: h * 0.62, r: h * 0.5, color: 'rgba(43,84,60,0.3)' },
        { x: w * 0.55, y: h * 0.15, r: h * 0.3, color: 'rgba(90,120,80,0.16)' }
      ];
      blobs.forEach((b) => {
        const g = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r);
        g.addColorStop(0, b.color);
        g.addColorStop(1, 'transparent');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.restore();

      // 网格
      const gridSize = 64;
      const origin = this.project(this.view.lat, this.view.lon);
      ctx.strokeStyle = 'rgba(255,255,255,0.045)';
      ctx.lineWidth = 1;
      const offX = ((origin.x % gridSize) + gridSize) % gridSize;
      const offY = ((origin.y % gridSize) + gridSize) % gridSize;
      for (let x = offX; x < w; x += gridSize) {
        ctx.beginPath();
        ctx.moveTo(Math.round(x) + 0.5, 0);
        ctx.lineTo(Math.round(x) + 0.5, h);
        ctx.stroke();
      }
      for (let y = offY; y < h; y += gridSize) {
        ctx.beginPath();
        ctx.moveTo(0, Math.round(y) + 0.5);
        ctx.lineTo(w, Math.round(y) + 0.5);
        ctx.stroke();
      }
    } else {
      this._drawTiles(ctx);
    }

    // 轨迹（支持单段 / 多段。多段用于跨过时间断档，避免把两段未知区域连成一条假直线）
    const segments = this._normalizeSegments(this.path)
      .map((seg) => seg.map((p) => this.project(p.lat, p.lon)))
      .filter((seg) => seg.length > 1);

    if (segments.length) {
      const drawPath = (pts, lineWidth, color, blur) => {
        ctx.save();
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.lineWidth = lineWidth;
        ctx.strokeStyle = color;
        if (blur) {
          ctx.shadowColor = color;
          ctx.shadowBlur = blur;
        }
        ctx.beginPath();
        pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.stroke();
        ctx.restore();
      };
      segments.forEach((pts) => {
        drawPath(pts, 11, 'rgba(0,0,0,0.22)', 0);
        drawPath(pts, 7, 'rgba(229,164,87,0.32)', 0);
        drawPath(pts, 4, c.dawn, 8);
        drawPath(pts, 1.4, 'rgba(255,240,215,0.9)', 0);
      });

      // 起终点（整条轨迹的首、末）
      const first = segments[0];
      const last = segments[segments.length - 1];
      const s = first[0];
      const e = last[last.length - 1];
      this._dot(s.x, s.y, 5, '#8fd6a8');
      this._dot(e.x, e.y, 6, '#f0b268');
    }

    // 标记
    this._labelRects = [];
    this.markers.forEach((m) => {
      const p = this.project(m.lat, m.lon);
      if (p.x < -60 || p.y < -60 || p.x > w + 60 || p.y > h + 60) return;
      this._marker(p, m);
    });

    // 比例尺
    this._scaleBar();

    // 底图版权
    if (hasTiles) this._attribution(c);

    // 暗角（有底图时更轻）
    const vg = ctx.createRadialGradient(
      w / 2,
      h / 2,
      Math.min(w, h) * 0.36,
      w / 2,
      h / 2,
      Math.max(w, h) * 0.8
    );
    vg.addColorStop(0, 'transparent');
    vg.addColorStop(1, hasTiles ? 'rgba(3,10,6,0.26)' : 'rgba(3,10,6,0.5)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);
  }

  /* ---------------- 瓦片底图 ---------------- */
  _tileUrl(provider, z, x, y) {
    let url = provider.url.replace('{z}', z).replace('{x}', x).replace('{y}', y);
    if (url.includes('{s}')) {
      const subs =
        provider.subdomains && provider.subdomains.length ? provider.subdomains : ['a', 'b', 'c'];
      url = url.replace('{s}', subs[(x + y) % subs.length]);
    }
    return url;
  }

  _getTile(provider, z, x, y) {
    const key = `${z}/${x}/${y}`;
    let tile = this.tileCache.get(key);
    if (tile) return tile;

    tile = { status: 'loading', img: null };
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      tile.status = 'loaded';
      tile.img = img;
      this._tilesOk++;
      this.scheduleRender();
    };
    img.onerror = () => {
      tile.status = 'error';
      this._tilesFailed++;
      if (!this._tileErrorNotified && this._tilesFailed >= 4 && this._tilesOk === 0) {
        this._tileErrorNotified = true;
        this.options.onTileError?.();
      }
    };
    img.src = this._tileUrl(provider, z, x, y);
    this.tileCache.set(key, tile);

    // 简单的 LRU 上限，避免长时间使用占内存
    while (this.tileCache.size > TILE_CACHE_MAX) {
      const oldest = this.tileCache.keys().next().value;
      this.tileCache.delete(oldest);
    }
    return tile;
  }

  _drawTiles(ctx) {
    const provider = this.options.tile;
    if (!provider) return;
    const maxZ = provider.maxZoom || this.options.maxZoom;
    const z = Math.max(0, Math.min(maxZ, Math.round(this.view.zoom)));
    const scale = Math.pow(2, this.view.zoom - z); // 分数缩放：让瓦片与连续缩放对齐
    const size = TILE * scale;

    const center = this._centerWorld(z);
    const originX = center.x - this.width / 2 / scale;
    const originY = center.y - this.height / 2 / scale;

    const startX = Math.floor(originX / TILE);
    const endX = Math.floor((originX + this.width / scale) / TILE);
    const startY = Math.floor(originY / TILE);
    const endY = Math.floor((originY + this.height / scale) / TILE);
    const n = Math.pow(2, z);

    for (let ty = startY; ty <= endY; ty++) {
      if (ty < 0 || ty >= n) continue;
      for (let tx0 = startX; tx0 <= endX; tx0++) {
        const tx = ((tx0 % n) + n) % n;
        const screenX = (tx0 * TILE - originX) * scale;
        const screenY = (ty * TILE - originY) * scale;
        const tile = this._getTile(provider, z, tx, ty);
        if (tile.status === 'loaded' && tile.img) {
          ctx.drawImage(tile.img, screenX, screenY, size + 0.6, size + 0.6);
        }
      }
    }
  }

  /** 预热当前视野的瓦片：触发图片请求，由 Service Worker 写入离线缓存 */
  prefetchView() {
    const provider = this.options.tile;
    if (!provider) return 0;
    const maxZ = provider.maxZoom || this.options.maxZoom;
    const z = Math.max(0, Math.min(maxZ, Math.round(this.view.zoom)));
    const scale = Math.pow(2, this.view.zoom - z);
    const center = this._centerWorld(z);
    const originX = center.x - this.width / 2 / scale;
    const originY = center.y - this.height / 2 / scale;
    const startX = Math.floor(originX / TILE);
    const endX = Math.floor((originX + this.width / scale) / TILE);
    const startY = Math.floor(originY / TILE);
    const endY = Math.floor((originY + this.height / scale) / TILE);
    const n = Math.pow(2, z);
    this._prefetch = this._prefetch || [];
    let count = 0;
    for (let ty = startY; ty <= endY; ty++) {
      if (ty < 0 || ty >= n) continue;
      for (let tx0 = startX; tx0 <= endX; tx0++) {
        const tx = ((tx0 % n) + n) % n;
        const img = new Image();
        img.src = this._tileUrl(provider, z, tx, ty);
        // 保留引用，避免图片尚在加载时就被 GC 取消请求
        this._prefetch.push(img);
        count++;
      }
    }
    if (this._prefetch.length > 400) this._prefetch.splice(0, this._prefetch.length - 400);
    return count;
  }

  _attribution() {
    const { ctx } = this;
    const provider = this.options.tile;
    const text = provider?.attribution || '';
    if (!text) return;
    ctx.save();
    ctx.font = '9.5px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
    const tw = ctx.measureText(text).width;
    const padX = 6;
    const bw = tw + padX * 2;
    const bh = 16;
    const x = 8;
    const y = 8;
    ctx.fillStyle = 'rgba(8,18,12,0.5)';
    ctx.beginPath();
    const r = 4;
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + bw, y, x + bw, y + bh, r);
    ctx.arcTo(x + bw, y + bh, x, y + bh, r);
    ctx.arcTo(x, y + bh, x, y, r);
    ctx.arcTo(x, y, x + bw, y, r);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(230,240,232,0.78)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + padX, y + bh / 2 + 0.5);
    ctx.restore();
  }

  _dot(x, y, r, color) {
    const { ctx } = this;
    ctx.beginPath();
    ctx.arc(x, y, r + 3, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(8,20,13,0.55)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.stroke();
  }

  _marker(p, m) {
    const { ctx } = this;
    const selected = m.id === this.selectedId;
    const color = m.color || '#e5a457';
    const isPoi = m.kind === 'poi';
    const baseR = isPoi ? 3.4 : 6.5;

    if (m.kind === 'self') {
      const pulse = (performance.now() % 2000) / 2000;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 10 + pulse * 20, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(127,211,154,${0.24 * (1 - pulse)})`;
      ctx.fill();
      // 外圈白边，便于在任何底图上辨认
      ctx.beginPath();
      ctx.arc(p.x, p.y, 9, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(p.x, p.y, 6.5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(p.x, p.y, selected ? baseR + 1.5 : baseR, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = isPoi ? 1.2 : 2;
      ctx.strokeStyle = 'rgba(255,255,255,0.92)';
      ctx.stroke();
    }

    if (selected && !isPoi) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, baseR + 9, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    const showLabel =
      m.label &&
      !isPoi &&
      (selected ||
        m.kind === 'peak' ||
        m.kind === 'self' ||
        this.markers.length <= 4 ||
        this.view.zoom >= 13.2) &&
      this._labelRects.length < 8;

    if (showLabel) {
      const fontSize = 10.5;
      ctx.font = `600 ${fontSize}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`;
      const textWidth = ctx.measureText(m.label).width;
      const bw = textWidth + 12;
      const bh = 18;
      const bx = p.x - bw / 2;
      const by = p.y - 11 - bh;

      // 与已绘制标签碰撞时跳过
      const collides = this._labelRects.some(
        (r) => bx < r.x + r.w + 3 && bx + bw > r.x - 3 && by < r.y + r.h + 3 && by + bh > r.y - 3
      );
      if (collides && !selected) return;
      this._labelRects.push({ x: bx, y: by, w: bw, h: bh });
      ctx.beginPath();
      const r = 6;
      ctx.moveTo(bx + r, by);
      ctx.arcTo(bx + bw, by, bx + bw, by + bh, r);
      ctx.arcTo(bx + bw, by + bh, bx, by + bh, r);
      ctx.arcTo(bx, by + bh, bx, by, r);
      ctx.arcTo(bx, by, bx + bw, by, r);
      ctx.closePath();
      ctx.fillStyle = selected ? 'rgba(229,164,87,0.95)' : 'rgba(9,22,15,0.82)';
      ctx.fill();
      ctx.fillStyle = selected ? '#2c1d0c' : '#e8f2ea';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(m.label, p.x, by + bh / 2);
    }
  }

  _scaleBar() {
    const { ctx, height: h } = this;
    const mpp = metersPerPixel(this.view.lat, this.view.zoom);
    const targetPx = 80;
    const meters = mpp * targetPx;
    const nice =
      [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000].find(
        (v) => v >= meters / 2
      ) || 50000;
    const px = nice / mpp;

    const x = 14;
    const y = h - 52;
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y - 5);
    ctx.lineTo(x, y);
    ctx.lineTo(x + px, y);
    ctx.lineTo(x + px, y - 5);
    ctx.stroke();

    ctx.font = '10px -apple-system, "PingFang SC", sans-serif';
    ctx.fillStyle = 'rgba(230,240,232,0.78)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(nice >= 1000 ? `${nice / 1000} km` : `${nice} m`, x + 2, y - 6);
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver?.disconnect();
    const el = this.canvas;
    el.removeEventListener('pointerdown', this._onPointerDown);
    el.removeEventListener('pointermove', this._onPointerMove);
    el.removeEventListener('pointerup', this._onPointerUp);
    el.removeEventListener('pointercancel', this._onPointerUp);
    el.removeEventListener('pointerleave', this._onPointerUp);
    el.removeEventListener('wheel', this._onWheel);
    this.tileCache.clear();
  }
}
