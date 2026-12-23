/** 离线包：把一座山的底图瓦片与预报装进本机，山里没信号也能打开 */
import { icon } from '../core/icons.js';
import { allMountains } from '../data/customMountains.js';
import { resolveTileProvider } from '../components/mapview.js';
import { config } from '../config.js';
import { wgs84ToGcj02 } from '../services/geo.js';
import { fetchOpenMeteo } from '../services/openmeteo.js';
import { cacheRepo } from '../core/store.js';
import { navigate } from '../router.js';
import { escapeHtml } from '../core/dom.js';
import { toastOk, toastWarn, toastError } from '../core/toast.js';

const PACK_KEY = 'mossy.offlinePacks';
const TILE_CACHE = 'mossy-tiles'; // 与 Service Worker 共用一个瓦片缓存
const ZOOMS = [12, 13, 14];
const RADIUS = 1; // 每级 3×3 张瓦片，约覆盖山峰周边 3–4 km

function readPacks() {
  try {
    return JSON.parse(localStorage.getItem(PACK_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

function writePacks(packs) {
  try {
    localStorage.setItem(PACK_KEY, JSON.stringify(packs));
  } catch {
    /* 配额满了就算了，页面会显示未保存 */
  }
}

function tileXY(lat, lon, z) {
  const n = 2 ** z;
  const x = Math.floor(((lon + 180) / 360) * n);
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  const y = Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n);
  return { x, y };
}

function tileUrl(provider, z, x, y) {
  const subs = provider.subdomains?.length ? provider.subdomains : ['a', 'b', 'c'];
  return provider.url
    .replace('{s}', subs[(x + y) % subs.length])
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y));
}

function buildTiles(mountain, provider) {
  const center =
    provider.crs === 'gcj02'
      ? wgs84ToGcj02(mountain.lat, mountain.lon)
      : { lat: mountain.lat, lon: mountain.lon };
  const urls = [];
  for (const z of ZOOMS) {
    const { x, y } = tileXY(center.lat, center.lon, z);
    for (let dx = -RADIUS; dx <= RADIUS; dx++) {
      for (let dy = -RADIUS; dy <= RADIUS; dy++) {
        urls.push(tileUrl(provider, z, x + dx, y + dy));
      }
    }
  }
  return urls;
}

function sizeText(pack) {
  if (!pack) return '';
  const mb = (pack.tiles * 14) / 1024; // 瓦片平均约 14KB，够用的估算
  return mb >= 1 ? `约 ${mb.toFixed(1)} MB` : `约 ${Math.round(mb * 1024)} KB`;
}

function whenText(ts) {
  if (!ts) return '';
  const diff = Date.now() - ts;
  if (diff < 3600e3) return '刚刚';
  if (diff < 86400e3) return `${Math.floor(diff / 3600e3)} 小时前`;
  return `${Math.floor(diff / 86400e3)} 天前`;
}

export default {
  id: 'offline',
  title: '离线包',
  icon: 'download',

  template() {
    return `
      <div class="page-head">
        <div>
          <h1 class="page-head__title">离线包</h1>
          <p class="page-head__desc">按山下载底图与预报，山里没信号也能打开</p>
        </div>
        <div class="page-head__actions">
          <button class="icon-btn" type="button" data-action="back" aria-label="返回设置">${icon('chevronRight', 18)}</button>
        </div>
      </div>

      <div class="pack-summary" id="packSummary"></div>
      <div class="pack-list" id="packList">
        <div class="loading-inline"><span class="spinner"></span>正在读取…</div>
      </div>
      <p class="footnote" id="packFoot"></p>
    `;
  },

  async mount(el) {
    const $ = (s) => el.querySelector(s);
    const mountains = allMountains();
    let packs = readPacks();
    let busy = null;

    const providerName = config.get('map.provider', 'amap');
    const provider = resolveTileProvider(providerName);

    const render = () => {
      const list = $('#packList');
      const summary = $('#packSummary');
      const foot = $('#packFoot');
      const entries = Object.entries(packs);
      const tiles = entries.reduce((s, [, p]) => s + (p.tiles || 0), 0);

      if (summary) {
        summary.innerHTML = `
          <div class="pack-summary__main">
            <b>${entries.length}</b><span>座山峰已装好</span>
            <em>${tiles} 张瓦片 · ${entries.length ? sizeText({ tiles }) : '0 KB'}</em>
          </div>
          <div class="pack-summary__provider">${provider ? escapeHtml(provider.label) : '无底图（纯地形）'}</div>`;
      }

      if (foot) {
        foot.textContent = provider
          ? `下载会抓取每座山周边 ${ZOOMS.length} 个缩放级别的瓦片（约 ${ZOOMS.length * 9} 张），存进本机缓存；未下载的区域离线时是地形背景。`
          : '当前底图设置为「无」，离线包只会缓存预报与路线；可在设置里切换底图后再下载。';
      }

      list.innerHTML = mountains
        .map((m) => {
          const pack = packs[m.id];
          const isBusy = busy === m.id;
          const status = isBusy
            ? '下载中…'
            : pack
              ? `已就绪 · ${whenText(pack.at)}`
              : '未下载';
          return `<div class="pack-row">
            <div class="pack-row__main">
              <div class="pack-row__name">${escapeHtml(m.name)} <span>${m.elevation} m</span></div>
              <div class="pack-row__meta">${escapeHtml(m.area || '')} · ${status}${
                pack ? ` · ${sizeText(pack)}` : ''
              }</div>
            </div>
            <div class="pack-row__actions">
              ${
                isBusy
                  ? '<span class="pack-row__busy">…</span>'
                  : `<button class="btn btn--sm ${pack ? 'btn--ghost' : 'btn--primary'}" type="button" data-dl="${m.id}">
                      ${pack ? '更新' : '下载'}
                    </button>`
              }
              ${pack && !isBusy ? `<button class="btn btn--sm btn--ghost" type="button" data-del="${m.id}">删除</button>` : ''}
            </div>
          </div>`;
        })
        .join('');
    };

    const download = async (id) => {
      const mountain = mountains.find((m) => m.id === id);
      if (!mountain) return;
      if (busy) return;
      busy = id;
      render();
      try {
        let ok = 0;
        const urls = provider && 'caches' in window ? buildTiles(mountain, provider) : [];
        if (urls.length) {
          const cache = await caches.open(TILE_CACHE);
          for (const url of urls) {
            try {
              const res = await fetch(url, { mode: 'no-cors', credentials: 'omit' });
              await cache.put(url, res.clone());
              ok++;
            } catch {
              /* 单张失败不阻断整包 */
            }
          }
        }

        // 预报快照：换机 / 断网时至少还能看到下载那一刻的预报
        try {
          const wx = await fetchOpenMeteo(mountain.lat, mountain.lon, mountain.name);
          await cacheRepo.set(
            `pack:${id}`,
            {
              at: Date.now(),
              name: mountain.name,
              daily: (wx.daily || []).slice(0, 3),
              now: wx.now
            },
            30 * 24 * 3600
          );
        } catch {
          /* 预报失败不影响瓦片 */
        }

        packs = readPacks();
        packs[id] = {
          at: Date.now(),
          tiles: ok,
          total: urls.length,
          urls,
          provider: providerName
        };
        writePacks(packs);
        if (urls.length && ok === 0) toastWarn('瓦片没下下来（可能被服务端拒绝），预报已缓存');
        else toastOk(`${mountain.name} 已装好${ok ? ` · ${ok} 张瓦片` : ''}`);
      } catch (err) {
        toastError(err.message || '下载失败');
      } finally {
        busy = null;
        render();
      }
    };

    const remove = async (id) => {
      const pack = packs[id];
      if (!pack) return;
      try {
        if ('caches' in window) {
          const cache = await caches.open(TILE_CACHE);
          await Promise.all((pack.urls || []).map((u) => cache.delete(u).catch(() => false)));
        }
      } catch {
        /* 缓存删不掉就算了 */
      }
      delete packs[id];
      writePacks(packs);
      try {
        const { idb } = await import('../core/db.js');
        await idb.remove('cache', `pack:${id}`).catch(() => {});
      } catch {
        /* ignore */
      }
      toastOk('已删除离线包');
      render();
    };

    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-action="back"]')) {
        navigate('settings');
        return;
      }
      const dl = e.target.closest('[data-dl]');
      if (dl) {
        download(dl.dataset.dl);
        return;
      }
      const del = e.target.closest('[data-del]');
      if (del) remove(del.dataset.del);
    });

    render();
  }
};