/**
 * 运行时配置
 * 优先级：本地设置（App 内「设置」页）> 构建时环境变量 > 默认值
 */

const env = import.meta.env || {};

const DEFAULTS = {
  qweather: {
    key: env.VITE_QWEATHER_KEY || '',
    host: env.VITE_QWEATHER_HOST || '',
    geoHost: env.VITE_QWEATHER_GEOHOST || '',
    // 和风代理（见 worker/）：填了它就不需要 key / host，Key 由服务端持有
    proxy: env.VITE_QWEATHER_PROXY || ''
  },
  app: {
    version: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '2.1.0',
    city: '深圳',
    location: { lat: 22.5431, lon: 114.0579, name: '深圳' },
    // 分享链接指向的线上网页版地址（可在设置/环境里覆盖）
    shareBase: 'https://xxx1-sg.github.io/Viridiore/app/'
  },
  /**
   * 自建后台（worker/ 里的 Cloudflare Worker）。
   * 留空时所有远端能力整体关闭，行为和没有后台时完全一致——
   * 没部署的人不会因为多了个配置项而受影响。
   */
  api: {
    base: env.VITE_API_BASE || ''
  },
  /**
   * 轨迹地图底图。默认高德（国内加载快、中文标注）。
   * 可选 'amap' | 'satellite' | 'opentopomap'（等高线地形） | 'osm' | 'none'（无底图，纯地形色）。
   */
  map: {
    provider: 'amap'
  }
};

const SETTINGS_KEY = 'mossy.config';

function readOverrides() {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
  } catch {
    return {};
  }
}

function deepMerge(base, extra) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  if (!extra || typeof extra !== 'object') return out;
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined || v === null || v === '') continue;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = deepMerge(out[k] || {}, v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

let current = deepMerge(DEFAULTS, readOverrides());

export const config = {
  get all() {
    return current;
  },
  get(key, fallback) {
    const parts = key.split('.');
    let node = current;
    for (const p of parts) {
      if (node == null) return fallback;
      node = node[p];
    }
    return node === undefined || node === '' ? fallback : node;
  },
  set(patch) {
    const overrides = deepMerge(readOverrides(), patch);
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(overrides));
    current = deepMerge(DEFAULTS, overrides);
    return current;
  },
  reset() {
    localStorage.removeItem(SETTINGS_KEY);
    current = deepMerge(DEFAULTS, {});
  },
  /**
   * 和风是否可用。三种来源，优先级从高到低：
   *   1. 配了代理 —— 直接用，Key 在 Worker 里，客户端什么都不用填
   *   2. 填了 Key + Host —— 直连和风（老用法，Key 会随安装包发出去）
   *   3. 都没有 —— 退回 Open-Meteo，功能照常
   */
  hasQWeather() {
    if (this.usesProxy()) return true;
    const { key, host } = current.qweather;
    return !!key && !/^YOUR_/.test(key) && !!host;
  },
  /** 是否走自建代理（worker/） */
  usesProxy() {
    return !!String(current.qweather.proxy || '').trim();
  },
  /** 是否配置了自建后台（worker/ 里的 Cloudflare Worker） */
  hasBackend() {
    return !!String(current.api?.base || '').trim();
  },
  /**
   * 主数据源说明。
   * v2.2 起追光与天气默认走 Open-Meteo（免费、无需注册、提供气压层），
   * 和风 Key 变成可选增强项，不再是"能不能用"的开关。
   */
  weatherSource() {
    if (!this.hasQWeather()) return 'Open-Meteo';
    return this.usesProxy()
      ? '和风天气（经代理，实况/预报/预警/AQI） + Open-Meteo（层结）'
      : '和风天气（实况/预报） + Open-Meteo（层结）';
  }
};

export const DEMO_LOCATION = DEFAULTS.app.location;
