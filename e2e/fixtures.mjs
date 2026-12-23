/**
 * E2E 网络 / 定位夹具。
 *
 * 测试不依赖真实天气服务：所有 Open-Meteo 请求都返回同一份构造数据，
 * 时间按 Asia/Shanghai 的“墙上时间”生成，浏览器也固定在该时区。
 */

const TZ_MS = 8 * 3600 * 1000;
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

const pad = (n) => String(n).padStart(2, '0');

function shWall(date = new Date()) {
  return new Date(date.getTime() + TZ_MS);
}

function dateStr(d) {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function dateTimeStr(d) {
  return `${dateStr(d)}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

function buildForecast() {
  const nowSh = shWall();
  const y = nowSh.getUTCFullYear();
  const m = nowSh.getUTCMonth();
  const d = nowSh.getUTCDate();

  // 用“上海墙上时间”当 UTC 来生成字符串；浏览器时区固定 Asia/Shanghai 后解析一致。
  const start = new Date(Date.UTC(y, m, d) - 2 * DAY);
  const hours = 10 * 24;
  const times = Array.from({ length: hours }, (_, i) => dateTimeStr(new Date(start.getTime() + i * HOUR)));
  const wave = (i, base, amp) => Number((base + amp * Math.sin(((i - 6) / 24) * Math.PI * 2)).toFixed(1));

  const current = {
    time: dateTimeStr(nowSh),
    temperature_2m: 20,
    relative_humidity_2m: 78,
    dew_point_2m: 16,
    apparent_temperature: 20,
    is_day: 1,
    precipitation: 0,
    weather_code: 1,
    cloud_cover: 30,
    cloud_cover_low: 15,
    pressure_msl: 1015,
    surface_pressure: 1000,
    wind_speed_10m: 3,
    wind_direction_10m: 90,
    wind_gusts_10m: 5,
    visibility: 20000
  };

  const hourly = {
    time: times,
    temperature_2m: times.map((_, i) => wave(i, 20, 4)),
    relative_humidity_2m: times.map(() => 78),
    dew_point_2m: times.map(() => 16),
    apparent_temperature: times.map((_, i) => wave(i, 20, 4)),
    precipitation: times.map(() => 0),
    precipitation_probability: times.map(() => 10),
    cloud_cover: times.map(() => 30),
    cloud_cover_low: times.map(() => 15),
    cloud_cover_mid: times.map(() => 20),
    cloud_cover_high: times.map(() => 25),
    visibility: times.map(() => 20000),
    wind_speed_10m: times.map(() => 3),
    wind_direction_10m: times.map(() => 90),
    wind_gusts_10m: times.map(() => 5),
    pressure_msl: times.map(() => 1015),
    weather_code: times.map(() => 1),
    uv_index: times.map(() => 3),
    temperature_925hPa: times.map(() => 15),
    relative_humidity_925hPa: times.map(() => 70),
    geopotential_height_925hPa: times.map(() => 800),
    temperature_850hPa: times.map(() => 10),
    relative_humidity_850hPa: times.map(() => 65),
    geopotential_height_850hPa: times.map(() => 1500),
    wind_speed_850hPa: times.map(() => 5)
  };

  const dailyTimes = Array.from({ length: 7 }, (_, i) => {
    const day = new Date(Date.UTC(y, m, d) + i * DAY);
    return dateStr(day);
  });

  const daily = {
    time: dailyTimes,
    weather_code: dailyTimes.map(() => 1),
    temperature_2m_max: dailyTimes.map(() => 24),
    temperature_2m_min: dailyTimes.map(() => 14),
    sunrise: dailyTimes.map((day) => `${day}T06:55`),
    sunset: dailyTimes.map((day) => `${day}T17:50`),
    precipitation_sum: dailyTimes.map(() => 0),
    precipitation_probability_max: dailyTimes.map(() => 10),
    wind_speed_10m_max: dailyTimes.map(() => 5),
    wind_direction_10m_dominant: dailyTimes.map(() => 90),
    uv_index_max: dailyTimes.map(() => 4)
  };

  return {
    latitude: 22.54,
    longitude: 114.06,
    elevation: 20,
    current,
    hourly,
    daily
  };
}

function buildAir() {
  const now = shWall();
  return {
    current: {
      time: dateTimeStr(now),
      pm2_5: 12,
      pm10: 20,
      carbon_monoxide: 0.4,
      nitrogen_dioxide: 15,
      sulphur_dioxide: 4,
      ozone: 60
    }
  };
}

export async function mockOpenMeteo(page, { fail = false } = {}) {
  // 冒烟测试不走首次引导弹窗：避免它在慢测试中途弹出、遮住目标元素。
  await page.addInitScript(() => {
    try {
      const prefs = JSON.parse(localStorage.getItem('mossy.prefs') || '{}');
      prefs.onboarded = true;
      localStorage.setItem('mossy.prefs', JSON.stringify(prefs));
    } catch {
      /* ignore */
    }
  });

  // 后台接口（如果构建时误配了 VITE_API_BASE）返回 404，让 App 走内置数据。
  await page.route('**/api/v1/**', (route) =>
    route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'not_found', message: 'e2e: backend disabled' })
    })
  );

  await page.route('**/v1/forecast**', async (route) => {
    if (fail) return route.abort('failed');
    const url = new URL(route.request().url());
    if (url.searchParams.has('minutely_15')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          minutely_15: { time: [], precipitation: [] }
        })
      });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(buildForecast())
    });
  });

  await page.route('**/v1/air-quality**', async (route) => {
    if (fail) return route.abort('failed');
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(buildAir())
    });
  });

  // 底图瓦片不参与冒烟测试，避免外部网络影响稳定性。
  await page.route(/https:\/\/[^/]*(?:amap|autonavi|openstreetmap)\./, (route) =>
    route.abort()
  );
}

/** 用可手动推进的假定位替换 navigator.geolocation，供轨迹保存测试使用。 */
export async function mockGeolocation(page) {
  await page.addInitScript(() => {
    let current = {
      lat: 22.581,
      lon: 114.219,
      accuracy: 5,
      altitude: 900,
      ts: Date.now()
    };
    const watchers = new Map();
    let nextId = 1;

    const fix = () => {
      current.ts = Date.now();
      return {
        coords: {
          latitude: current.lat,
          longitude: current.lon,
          accuracy: current.accuracy,
          altitude: current.altitude,
          altitudeAccuracy: 5,
          heading: 0,
          speed: 0
        },
        timestamp: current.ts
      };
    };

    const geo = {
      getCurrentPosition(ok) {
        // 与真实 Geolocation 一样异步回调；同步回调会在页面 mount 尚未完成时重入。
        setTimeout(() => ok(fix()), 0);
      },
      watchPosition(ok) {
        const id = nextId++;
        watchers.set(id, ok);
        setTimeout(() => {
          if (watchers.has(id)) ok(fix());
        }, 0);
        return id;
      },
      clearWatch(id) {
        watchers.delete(id);
      }
    };

    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: geo
    });

    window.__setGeo = (lat, lon, altitude = 900) => {
      current = { ...current, lat, lon, altitude };
      setTimeout(() => {
        const pos = fix();
        for (const fn of watchers.values()) fn(pos);
      }, 0);
    };
  });
}
