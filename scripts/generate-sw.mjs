/**
 * 生成 Service Worker：把 dist 里的静态资源写进 precache 清单
 * 策略：
 *  - 静态资源 Cache First（带版本号，更新即换缓存）
 *  - 导航请求 Network First，失败回退 index.html
 *  - 天气类 API Network First（5s 超时后读缓存）
 *
 * 两个刻意的设计：
 *  - **离线瓦片缓存不参与版本轮换**。旧版把瓦片缓存也带构建版本号，
 *    每次更新 activate 会删掉全部非当前版本的缓存，用户离线地图一夜归零。
 *    瓦片是"浏览过就有用"的内容，用固定缓存名 + 容量裁剪，跨版本保留。
 *  - **只缓存 Open-Meteo，不缓存和风**。和风的 Key 在 URL query 里，
 *    缓存响应等于把 Key 写进 Cache Storage，任何能读缓存的脚本都能拿到。
 */
import { readdirSync, statSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = process.cwd();
const DIST = join(ROOT, 'dist');

/**
 * 生成 Service Worker 源码。抽成纯函数以便单元测试：
 * 给定预缓存清单与版本号，返回可写盘的 SW 源码。
 * @param {string[]} urls 预缓存资源（相对 sw.js 的路径）
 * @param {string} version 构建版本号
 */
export function renderSw(urls, version) {
return `/* 晓山青 Service Worker — 自动生成，请勿手改 */
const VERSION = '${version}';
const STATIC_CACHE = 'mossy-static-' + VERSION;
const RUNTIME_CACHE = 'mossy-runtime-' + VERSION;
/* 离线瓦片用固定缓存名：不参与版本轮换，更新后离线地图不丢。
   用容量裁剪（近似 LRU，按瓦片 URL 字典序，够用且简单）而非版本删除。 */
const TILE_CACHE = 'mossy-tiles';
const MAX_TILES = 400;

const PRECACHE = ${JSON.stringify(urls, null, 2)};

/** 裁剪瓦片缓存到 MAX_TILES 条，避免无限增长占满配额 */
function pruneTileCache(cache) {
  return cache.keys().then((keys) => {
    if (keys.length <= MAX_TILES) return;
    return Promise.all(keys.slice(0, keys.length - MAX_TILES).map((k) => cache.delete(k)));
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE)
      .then(async (cache) => {
        // 逐条预缓存：单个资源失败（例如某张图 404）不应让整个离线缓存作废
        await Promise.all(
          PRECACHE.map((url) =>
            cache.add(url).catch((err) => console.warn('[sw] 预缓存跳过', url, err))
          )
        );
        await self.skipWaiting();
      })
      .catch((err) => console.warn('[sw] 预缓存失败', err))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        // 只清理带旧版本号的静态/运行时缓存；瓦片缓存保留
        keys
          .filter((k) => !k.endsWith(VERSION) && k !== TILE_CACHE)
          .map((k) => caches.delete(k))
      )
    )
      .then(() => caches.open(TILE_CACHE).then(pruneTileCache))
      .then(() => self.clients.claim())
  );
});

/** 只缓存 Open-Meteo：免费、无 Key，离线回退有价值。 */
function isOpenMeteo(url) {
  return /open-meteo/i.test(url.hostname) && url.hostname !== self.location.hostname;
}

/**
 * 和风的 Key 在 URL query 里。缓存它的响应会把 Key 写进 Cache Storage，
 * 因此不缓存，也不做离线回退——取数失败就如实报错，不拿旧值冒充。
 */
function isQWeather(url) {
  return /(qweather|qweatherapi)/i.test(url.hostname) && url.hostname !== self.location.hostname;
}

// 离线地图：把浏览过的瓦片缓存下来，没信号时仍能显示去过的区域
function isTile(url) {
  return /(is\.autonavi\.com|webst\d*\.is\.autonavi\.com|tile\.openstreetmap\.org|openstreetmap|tile\.opentopomap\.org|opentopomap)/i.test(
    url.hostname
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // 导航：Network First，离线回退 index.html
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(RUNTIME_CACHE).then((c) => c.put(request, copy));
          return res;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          return cached || caches.match('./index.html') || Response.error();
        })
    );
    return;
  }

  // 和风：不缓存，直接透传（Key 不进缓存，失败也不拿旧值冒充）
  if (isQWeather(url)) return;

  // 天气接口（仅 Open-Meteo）：Network First + 5s 超时
  if (isOpenMeteo(url)) {
    event.respondWith(
      Promise.race([
        fetch(request),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 5000))
      ])
        .then((res) => {
          const copy = res.clone();
          caches.open(RUNTIME_CACHE).then((c) => c.put(request, copy));
          return res;
        })
        .catch(() => caches.match(request).then((r) => r || Response.error()))
    );
    return;
  }

  // 地图瓦片：Cache First（opaque 响应也照样缓存，离线回退）
  if (isTile(url)) {
    event.respondWith(
      caches.open(TILE_CACHE).then((cache) =>
        cache.match(request).then((cached) => {
          if (cached) return cached;
          return fetch(request)
            .then((res) => {
              if (res && (res.status === 200 || res.type === 'opaque')) {
                cache.put(request, res.clone()).then(() => pruneTileCache(cache));
              }
              return res;
            })
            .catch(() => cached || Response.error());
        })
      )
    );
    return;
  }

  // 同源静态资源：Cache First
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(RUNTIME_CACHE).then((c) => c.put(request, copy));
            }
            return res;
          })
      )
    );
  }
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});
`;
}

/* ---------------- 可执行入口：从 dist/ 生成 sw.js ---------------- */

// 仅当本文件被直接执行时生成 sw.js；被测试 import 时只暴露 renderSw
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  function walk(dir, files = []) {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) walk(full, files);
      else files.push(full);
    }
    return files;
  }

  if (!existsSync(DIST)) {
    console.error('[sw] 未找到 dist，请先执行 vite build');
    process.exit(1);
  }

  const files = walk(DIST).filter((f) => !f.endsWith('sw.js'));
  const urls = files.map((f) => './' + relative(DIST, f).split(sep).join('/'));

  const hash = createHash('md5');
  files.forEach((f) => hash.update(f + statSync(f).mtimeMs));
  const VERSION = hash.digest('hex').slice(0, 10);

  mkdirSync(DIST, { recursive: true });
  writeFileSync(join(DIST, 'sw.js'), renderSw(urls, VERSION), 'utf8');
  console.log(`[sw] 已生成 sw.js（${urls.length} 个预缓存资源，版本 ${VERSION}）`);
}
