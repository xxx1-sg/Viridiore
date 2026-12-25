/** 追光页：七天窗口的概率、证据与可保存的预测卡 */
import { icon, weatherIcon } from '../core/icons.js';
import { appState, currentMountain, setMountain, setMyPosition } from '../state.js';
import { loadWeather } from '../services/weather.js';
import {
  rankDays,
  advice,
  compensation,
  MODES,
  summitTemp,
  relativeDay,
  isWindowPast,
  verdictForMode,
  toneFromProbability
} from '../services/chase.js';
import { calibrationFor, recordFeedback } from '../services/calibration.js';
import { sunTimes, sunriseAzimuth, facingSlopeLabel } from '../services/sun.js';
import { renderCard, downloadCard, shareCard } from '../services/sharecard.js';
import { buildTravelPlan } from '../services/travel.js';
import { getPosition } from '../services/geo.js';
import { allMountains } from '../data/customMountains.js';
import { trailheadInfo } from '../data/trailheads.js';
import { sharePlanCard } from '../services/planCard.js';
import { buildChaseUrl, readChaseParams } from '../services/shareLink.js';
import { drawQr } from '../services/qr.js';
import { copyText } from '../services/exporter.js';
import { logPrediction, ymd } from '../services/predictionLog.js';
import { maybeAutoRemind } from '../services/reminder.js';
import { fetchEnsemble, ensembleSpread } from '../services/ensemble.js';
import { buildIcs, downloadIcs } from '../services/calendar.js';
import { astroSummary } from '../services/astronomy.js';
import { fetchMarine, isCoastalMountain } from '../services/marine.js';
import { recordCheckin } from '../services/checkin.js';
import { readImageAsDataUrl } from '../services/photoInput.js';
import { publishSighting, fetchSightings } from '../services/sightings.js';
import { hasBackend } from '../services/backend.js';
import { prefsStore } from '../core/store.js';
import { formatTime, formatDate } from '../core/format.js';
import { openSheet, openModal } from '../core/modal.js';
import { navigate } from '../router.js';
import { toastError, toastOk, toastWarn } from '../core/toast.js';
import { escapeHtml } from '../core/dom.js';

const RING_R = 34;
const CIRC = 2 * Math.PI * RING_R;
function ringSvg(prob, tone) {
  const offset = CIRC * (1 - prob / 100);
  const color =
    tone === 'great'
      ? '#f0bb7f'
      : tone === 'good'
        ? '#e5a457'
        : tone === 'fair'
          ? '#9dbd9f'
          : '#7d8f83';
  return `<svg width="84" height="84" viewBox="0 0 84 84">
    <circle cx="42" cy="42" r="${RING_R}" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="5"/>
    <circle cx="42" cy="42" r="${RING_R}" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round"
      stroke-dasharray="${CIRC}" stroke-dashoffset="${offset}" style="transition:stroke-dashoffset .9s cubic-bezier(.22,1,.36,1)"/>
  </svg>`;
}

export default {
  id: 'chase',
  title: '追光',
  icon: 'sunrise',

  template() {
    const m = currentMountain();
    return `
      <div class="page-head">
        <div>
          <h1 class="page-head__title">追光</h1>
          <p class="page-head__desc">七天窗口，每一天都给一个可被证伪的概率</p>
        </div>
        <div class="page-head__actions">
          <button class="icon-btn" type="button" data-action="detail" title="这座山的详情">${icon('info', 19)}</button>
          <button class="icon-btn" type="button" data-action="mountain" title="换山头">${icon('mountain', 19)}</button>
          <button class="icon-btn" type="button" data-action="refresh" title="刷新">${icon('refresh', 19)}</button>
        </div>
      </div>

      <div class="mountain-strip" id="chaseMountainStrip" role="group" aria-label="选择山峰">
        ${allMountains()
          .map(
            (mm) =>
              `<button class="chip chip--sm${mm.id === m.id ? ' is-active' : ''}" type="button"
              aria-pressed="${mm.id === m.id}" data-mountain-pick="${mm.id}"
              title="${mm.area} · 海拔 ${mm.elevation}m">${mm.name}</button>`
          )
          .join('')}
      </div>

      <div class="segmented" style="margin-bottom:16px" id="chaseModes">
        ${['cloudsea', 'sunrise', 'stars']
          .map(
            (k, i) =>
              `<button type="button" data-mode="${k}" class="${i === 0 ? 'is-active' : ''}">${MODES[k].name}</button>`
          )
          .join('')}
      </div>

      <div class="chase-hero" id="chaseHero">
        <div class="chase-hero__glow"></div>
        <div class="chase-hero__top">
          <div>
            <div class="chase-mountain__name" id="chaseName">${m.name}</div>
            <div class="chase-mountain__meta" id="chaseMeta">海拔 ${m.elevation}m · ${m.area}</div>
          </div>
          <div class="chase-score">
            <div class="chase-score__ring" id="chaseRing">${ringSvg(0)}<div class="chase-score__prob" id="chaseProb">--</div></div>
            <div class="chase-score__label" id="chaseGrade">概率</div>
          </div>
        </div>
        <div class="chase-best">
          ${icon('sunrise', 20)}
          <div>
            <div class="chase-best__k" id="chaseBestK">最佳窗口</div>
            <div class="chase-best__v" id="chaseBest">正在计算…</div>
          </div>
        </div>
      </div>

      <p class="chase-sentence" id="chaseSentence">正在根据温湿与逆温条件估算…</p>

      <section class="section">
        <div class="section__head">
          <div>
            <h2 class="section__title">七天窗口</h2>
            <p class="section__desc" id="chaseWindowDesc">按日期排列，概率做周内对比</p>
          </div>
          <button class="btn btn--sm btn--ghost" type="button" data-action="ensemble">${icon('layers', 14)} 多模式对比</button>
        </div>
        <div class="chase-days" id="chaseDays">
          <div class="skeleton" style="height:56px"></div>
          <div class="skeleton" style="height:56px"></div>
          <div class="skeleton" style="height:56px"></div>
        </div>
      </section>

      <section class="section">
        <div class="section__head">
          <div>
            <h2 class="section__title">判断依据</h2>
            <p class="section__desc" id="chaseEvidenceDesc">每一项都可以被反驳</p>
          </div>
        </div>
        <div class="card card--flush" id="chaseFactors"></div>
      </section>

      <section class="section">
        <div class="card">
          <div class="card__head">
            <span class="card__title">${icon('clock', 16)} 天文时刻</span>
            <span class="badge" id="chaseMoon">--</span>
          </div>
          <div class="stat-grid">
            <div class="stat"><div class="stat__label">日出</div><div class="stat__value" id="chaseSunrise">--:--</div></div>
            <div class="stat"><div class="stat__label">日落</div><div class="stat__value" id="chaseSunset">--:--</div></div>
            <div class="stat"><div class="stat__label">日出方位</div><div class="stat__value" id="chaseAzimuth">--</div></div>
            <div class="stat"><div class="stat__label">建议坡向</div><div class="stat__value" id="chaseSlope">--</div></div>
          </div>
          <div class="kv" style="margin-top:12px">
            <span class="kv__k">参考路线</span>
            <span class="kv__v" id="chaseRoute">--</span>
          </div>
          <div class="kv">
            <span class="kv__k">最佳季节</span>
            <span class="kv__v" id="chaseSeason">--</span>
          </div>
        </div>
        <p class="footnote" id="chaseFoot"></p>
      </section>

      <section class="section" id="chaseAstro" hidden>
        <div class="card">
          <div class="card__head">
            <span class="card__title">${icon('star', 16)} 银河与流星</span>
            <span class="badge" id="astroBadge">--</span>
          </div>
          <div id="astroBody"></div>
        </div>
      </section>

      <section class="section" id="chaseSea" hidden>
        <div class="card">
          <div class="card__head">
            <span class="card__title">${icon('droplet', 16)} 海况</span>
            <span class="badge" id="seaBadge">--</span>
          </div>
          <div id="seaBody"></div>
        </div>
        <p class="footnote">海况来自 Open-Meteo Marine（浪高/周期/海表温度）；免费接口不含潮位，涉水与出海请以官方潮汐表为准。</p>
      </section>

      <section class="section">
        <div class="section__head">
          <div>
            <h2 class="section__title">出行方案</h2>
            <p class="section__desc" id="travelDesc">从出发地到登山口，再到山顶</p>
          </div>
          <div class="page-head__actions">
            <button class="btn btn--sm btn--ghost" type="button" data-action="locate">${icon('crosshair', 14)} 用我的位置</button>
            <button class="btn btn--sm btn--ghost" type="button" data-action="calendar">${icon('calendar', 14)} 加入日历</button>
          </div>
        </div>
        <div class="card travel" id="travelCard">
          <div class="loading-inline"><span class="spinner"></span>正在整理出行方案…</div>
        </div>
        <div class="card travel-advice" id="travelAdvice" hidden></div>
        <p class="footnote" id="travelFoot"></p>
      </section>

      <section class="section">
        <div class="feedback-card" id="chaseFeedback">
          <div class="feedback-card__text">
            <strong id="chaseFeedbackTitle">这一趟看到了吗</strong>
            <span id="chaseFeedbackHint">一次点击，让下一次的百分比更准。数据只留在本机。</span>
          </div>
          <div class="feedback-card__actions" id="chaseFeedbackActions">
            <button class="btn btn--sm btn--ghost" type="button" data-feedback="1">${icon('check', 14)} 看到了</button>
            <button class="btn btn--sm btn--ghost" type="button" data-feedback="0">${icon('x', 14)} 白跑一趟</button>
            <button class="btn btn--sm btn--ghost" type="button" data-checkin="1">${icon('star', 14)} 打卡带照片</button>
          </div>
        </div>
      </section>

      <section class="section" id="chaseSightingsSec" hidden>
        <div class="card" style="padding:14px">
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
            <strong style="font-size:14px">近 72 小时实况</strong>
            <span class="muted" id="chaseSightingsSub" style="font-size:12px"></span>
          </div>
          <div id="chaseSightings" class="muted" style="font-size:13px">正在读取…</div>
          <p class="field__hint" style="margin-top:8px">匿名聚合：只显示「多少人看到 / 白跑」，不显示个人、坐标或精确时间。</p>
        </div>
      </section>

      <section class="section">
        <button class="btn btn--dawn btn--block btn--lg" type="button" data-action="share">
          ${icon('share', 17)} 生成预测卡
        </button>
        <button class="btn btn--ghost btn--block" type="button" data-action="plan-share" style="margin-top:10px">
          ${icon('share', 17)} 分享上山计划
        </button>
      </section>
    `;
  },

  async mount(el) {
    const $ = (s) => el.querySelector(s);
    let mode = 'cloudsea';
    let wx = null;
    let ranked = null;
    let calib = { offset: 0, n: 0 };
    let loadSeq = 0;
    let lastBest = null;
    let selectedIndex = null;
    // 近期实况聚合（仅在配置了自建后台时拉取/展示）
    let sightings = null;
    // 海况按山缓存，避免每次 render 都联网
    const seaCache = {};
    const seaState = {};

    // 支持分享链接：#/chase?m=<山id>&k=<模式>&d=YYYYMMDD
    const route = readChaseParams();
    const rawMode = new URLSearchParams(location.hash.split('?')[1] || '').get('mode');
    const requested = route.mode && MODES[route.mode] ? route.mode : rawMode;
    if (requested && MODES[requested]) {
      mode = requested;
      el.querySelectorAll('[data-mode]').forEach((b) =>
        b.classList.toggle('is-active', b.dataset.mode === mode)
      );
    }
    if (route.mountainId && allMountains().some((m) => m.id === route.mountainId)) {
      setMountain(route.mountainId);
      el.querySelectorAll('[data-mountain-pick]').forEach((b) => {
        const on = b.dataset.mountainPick === route.mountainId;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', String(on));
      });
    }
    let requestedDate = route.date;

    /* ---------------- 渲染 ---------------- */
    const render = () => {
      if (!wx || !ranked) return;
      const mountain = currentMountain();
      $('#chaseName').textContent = mountain.name;
      $('#chaseMeta').textContent = `海拔 ${mountain.elevation}m · ${mountain.area}`;

      const now = Date.now();
      // 跳过已经过去的当日窗口；若分享链接指定了日期，优先显示那一天（未过期时）
      const pinned =
        requestedDate &&
        ranked.all.find(
          (d) =>
            String(d.day.date) === requestedDate &&
            !isWindowPast(d.day, d.index, mode, mountain, now)
        );
      // 用户点了七天里的某一天：主卡、证据、出行方案都跟着那一天走。
      const selected =
        selectedIndex != null ? ranked.all.find((d) => d.index === selectedIndex) : null;
      const best =
        pinned ||
        selected ||
        ranked.ranked.find((d) => !isWindowPast(d.day, d.index, mode, mountain, now)) ||
        ranked.ranked[0];
      if (!best) return;
      if (selectedIndex != null && !selected) selectedIndex = null;
      lastBest = best;
      requestedDate = null; // 链接里的日期只用一次，之后切模式/切山回到「最佳窗口」

      $('#chaseRing').innerHTML = ringSvg(best.probability, toneFromProbability(best.probability));
      const probNode = document.createElement('div');
      probNode.className = 'chase-score__prob';
      probNode.id = 'chaseProb';
      probNode.innerHTML = `${best.probability}<small>%</small>`;
      $('#chaseRing').appendChild(probNode);
      $('#chaseGrade').textContent = `${MODES[mode].name} · ${verdictForMode(mode, best.probability)}`;

      const dateObj = best.day.dateObj instanceof Date ? best.day.dateObj : new Date(best.day.date);
      const sun = sunTimes(dateObj, mountain.lat, mountain.lon);
      const az = sunriseAzimuth(dateObj, mountain.lat);

      // 记录本地预测（供次日打卡）+ 好窗口且开启提醒时自动排提醒
      logPrediction({
        mountainId: mountain.id,
        mode,
        date: ymd(dateObj),
        probability: best.probability
      });
      if (prefsStore.get('reminderEnabled') && best.index >= 1) {
        maybeAutoRemind({
          mountainId: mountain.id,
          mountainName: mountain.name,
          mode,
          date: ymd(dateObj),
          probability: best.probability,
          threshold: prefsStore.get('reminderThreshold', 60)
        });
      }

      const picked = selectedIndex != null ? '你选的 · ' : '';
      $('#chaseBestK').textContent =
        mode === 'stars'
          ? `${picked}${relativeDay(best.index, best.day)} 天黑后`
          : `${picked}${relativeDay(best.index, best.day)} · ${formatTime(sun.sunrise)} 前后`;
      $('#chaseBest').textContent = `${best.probability}% · ${best.verdict}`;
      $('#chaseSentence').textContent = advice(best, mode, mountain);

      // 反馈卡文案跟随高亮日，避免"推荐后天却问今天这趟"；
      // 只有窗口真的过去了才允许打卡——给未来的日子先记一笔，会把校准样本喂脏。
      const fbTitle = $('#chaseFeedbackTitle');
      const fbHint = $('#chaseFeedbackHint');
      const fbActions = $('#chaseFeedbackActions');
      const windowPassed = isWindowPast(best.day, best.index, mode, mountain, now);
      if (fbTitle) {
        fbTitle.textContent = windowPassed
          ? `${relativeDay(best.index, best.day)}（${String(best.day.date).slice(5)}）这趟看到了吗`
          : `${relativeDay(best.index, best.day)}（${String(best.day.date).slice(5)}）的窗口还没到`;
      }
      if (fbHint) {
        fbHint.textContent = windowPassed
          ? '一次点击，让下一次的百分比更准。数据只留在本机。'
          : '回来之后再点，样本才算数；提前打的卡会把模型带偏。';
      }
      if (fbActions) fbActions.hidden = !windowPassed;

      /* 七天：每一天都可点，主卡 / 证据 / 出行方案随选中日切换。
         条形按「整十档刻度」缩放并画出当日基准率竖线：云海七日常挤在 5%–20%，
         若按 0–100% 全宽画，6% 与 21% 几乎等长，会被读成「七天都差不多」。 */
      const order = [...ranked.all];
      /* 刻度：在「全周最高值 / 基准率」之上留 15% 余量再取整十档。
         这样最好的一天不会顶满整条（否则会被读成 100%），
         基准线也不会贴在轨道最右端（那看起来像边框，不像参照线）。 */
      const peak = Math.max(1, ...order.map((d) => Math.max(d.probability, d.baseRate || 0)));
      const SCALES = [10, 15, 20, 25, 30, 40, 50, 60, 70, 80, 90, 100];
      const scaleMax = SCALES.find((s) => s >= peak * 1.15) || 100;
      const barWidth = (p) => Math.max(2, Math.min(100, Math.round((p / scaleMax) * 100)));
      /* 只比基准率高 1–2 个百分点不算好消息：差值至少 3 个百分点，
         且不低于基准率的 20%，才配得上「高于基准」的强调。 */
      const clearlyAbove = (d) => d.probability - d.baseRate >= Math.max(3, d.baseRate * 0.2);
      const baseRates = order.map((d) => d.baseRate);
      const baseLabel =
        Math.min(...baseRates) === Math.max(...baseRates)
          ? `${baseRates[0]}%`
          : `${Math.min(...baseRates)}%–${Math.max(...baseRates)}%`;
      /* 只有「唯一最高、且确实高于基准率」才配高亮。
         七天并列时框住任意一天，都是在暗示那天更好；比基准还低时更不该框。 */
      const probs = order.map((d) => d.probability);
      const topProb = Math.max(...probs);
      const topEntries = order.filter((d) => d.probability === topProb);
      const uniqueTop = topEntries.length === 1;
      /* 高亮只给「推荐那一天」，且必须同时满足：唯一最高 + 明显高于基准率。
         并列时框住任意一天都是在暗示那天更好；比基准还低时更不该框。 */
      const rec = order.find((d) => d.index === best.index) || null;
      const highlight = !!(uniqueTop && rec && rec.probability === topProb && clearlyAbove(rec));
      /* 谁最高、以及它是否值得一提，都写成文字，不让读者靠颜色猜。 */
      const topLabel = uniqueTop
        ? `周内最高 <b>${relativeDay(topEntries[0].index, topEntries[0].day)} ${topProb}%</b>`
        : `周内最高 <b>${topProb}%（${topEntries.length} 天并列）</b>`;
      /* 差多少就写多少：图上明明越过了灰线，文字却说「未明显高于」只会更困惑。 */
      const topDelta = uniqueTop ? topEntries[0].probability - topEntries[0].baseRate : 0;
      const topNote =
        !uniqueTop || clearlyAbove(topEntries[0])
          ? ''
          : topDelta > 0
            ? `（仅比基准率高 ${topDelta} 个百分点）`
            : topDelta === 0
              ? '（与基准率持平）'
              : `（比基准率低 ${-topDelta} 个百分点）`;
      const legendHtml = `<p class="chase-days__legend">
          <span>条长 = 概率（整条 <b>${scaleMax}%</b>，周内相对）</span>
          <span>灰线 = 当月基准率 <b>${baseLabel}</b></span>
          <span>${topLabel}${topNote}</span>
        </p>`;
      $('#chaseDays').innerHTML =
        legendHtml +
        order
          .map((d) => {
            const isBest = highlight && d.index === best.index;
            const isSelected = selectedIndex === d.index;
            const past = isWindowPast(d.day, d.index, mode, mountain, now);
            const label = relativeDay(d.index, d.day);
            const above = clearlyAbove(d);
            // 数字配色只看绝对概率，不因「本周相对最好」变金，
            // 否则 21% 这种仍属「不值得跑一趟」的数字会读成好消息。
            const high = ['great', 'good'].includes(toneFromProbability(d.probability));
            return `<button class="chase-day${isBest ? ' is-best' : ''}${isBest && above ? ' is-best--above' : ''}${isSelected ? ' is-selected' : ''}${past ? ' is-past' : ''}"
            type="button" data-day-index="${d.index}" aria-pressed="${isSelected}">
            <span class="chase-day__date">${label}${
              past ? '<em>已过</em>' : isSelected ? '<em class="is-sel">已选</em>' : ''
            }<small>${String(d.day.date).slice(5)}</small></span>
            <span class="chase-day__icon">${weatherIcon(d.day.codeDay, 22)}</span>
            <span class="chase-day__bar">
              <span class="chase-day__fill${above ? ' is-above' : ''}" style="width:${barWidth(d.probability)}%"></span>
              <span class="chase-day__base" style="left:${barWidth(d.baseRate)}%"></span>
            </span>
            <span class="chase-day__score${high ? ' is-high' : ''}">${d.probability}%</span>
          </button>`;
          })
          .join('');

      $('#chaseWindowDesc').textContent = `${MODES[mode].name} · 基准率 ${best.baseRate}% · ${
        wx.providerName || '实时预报'
      }`;

      /* 证据链：跟随当前高亮的"最佳窗口"，保证大数字与依据是同一天，
         否则会出现"主卡显示后天 15%、依据却是今天因子"的算不平。 */
      const target = best;
      $('#chaseEvidenceDesc').textContent = `${relativeDay(target.index, target.day)}（${String(
        target.day.date
      ).slice(5)}）· 共 ${target.factors.length} 项因子`;
      $('#chaseFactors').innerHTML = `<div class="factor-list">
        ${target.factors
          .map(
            (f) => `<div class="factor ${f.tone}">
              <span class="factor__sign">${f.tone === 'pro' ? '+' : '−'}</span>
              <span class="factor__main">
                <span class="factor__head"><b>${escapeHtml(f.label)}</b><em>${escapeHtml(String(f.value))}</em></span>
                <span class="factor__detail">${escapeHtml(f.detail)}</span>
              </span>
              <span class="factor__delta">${f.delta > 0 ? '+' : ''}${f.delta.toFixed(1)}</span>
            </div>`
          )
          .join('')}
      </div>`;

      const temp = summitTemp(target.day, mountain.elevation);
      $('#chaseMoon').textContent = wx.moon ? wx.moon.phaseName : '--';
      $('#chaseSunrise').textContent = sun.sunrise ? formatTime(sun.sunrise) : '--:--';
      $('#chaseSunset').textContent = sun.sunset ? formatTime(sun.sunset) : '--:--';
      $('#chaseAzimuth').textContent = `${Math.round(az)}°`;
      $('#chaseSlope').textContent = facingSlopeLabel(az);
      $('#chaseRoute').textContent =
        Number(mountain.route?.distance) > 0
          ? `${mountain.route.distance} km / 爬升 ${mountain.route.ascent ?? '—'} m / 约 ${mountain.route.hours ?? '—'} h`
          : `距离未填 / 爬升 ${mountain.route?.ascent ?? '—'} m / 约 ${mountain.route?.hours ?? '—'} h`;
      $('#chaseSeason').textContent = mountain.season || '未收录';

      const conf = target.confidence;
      $('#chaseFoot').innerHTML = `模型：月度基准率 + 云层高度（LCL）等 ${
        target.factors.length
      } 项物理证据。置信度 <b>${conf.label}</b>（${conf.hint}）${
        calib.n ? `；已用你 ${calib.n} 次反馈校准（偏移 ${calib.offset.toFixed(2)}）` : ''
      }${temp != null ? `。山顶约 ${temp} ℃` : ''}。`;

      /* 补偿：只在「主卡就是今天、而今天不划算」时出现。
         主卡已经是最好的窗口时再补一句「N 天后更好」，会自相矛盾。 */
      const todayRow = ranked.all[0];
      const comp = compensation({ all: ranked.all, mode, todayProb: todayRow?.probability });
      if (best.index === 0 && todayRow && !['great', 'good'].includes(todayRow.grade?.tone) && comp) {
        $('#chaseSentence').textContent += ` ${comp.text}`;
      }

      renderTravel(best, mountain);
      renderAstro(best, mountain);
      renderSea(mountain);
      renderSightings();
    };

    /* ---------------- 出行方案 ---------------- */
    const renderTravel = (best, mountain) => {
      const card = $('#travelCard');
      if (!card) return;
      const from = appState.myPosition || appState.location;
      const fromLabel = appState.myPosition ? '当前位置' : appState.location.name || '当前城市';
      const tp = buildTravelPlan({ mountain, day: best?.day, mode, from });
      const { plan, road } = tp;

      const timeText = (d) => (d ? formatTime(d) : '--:--');

      const steps = [];
      if (plan.homeAt) {
        steps.push({
          time: timeText(plan.homeAt),
          title: '从出发地动身',
          meta: `自驾约 ${road.minutes} 分钟到登山口（含 10 分钟停车缓冲）`,
          tone: 'moss'
        });
      }
      if (plan.trailheadAt) {
        steps.push({
          time: timeText(plan.trailheadAt),
          title: '登山口起登',
          meta: `预留 ${plan.ascentHours} 小时登顶（按常速参考）`,
          tone: 'dawn'
        });
      }
      if (plan.summitAt) {
        steps.push({
          time: timeText(plan.summitAt),
          title: mode === 'stars' ? '山顶看星空' : '山顶等日出',
          meta:
            mode === 'stars'
              ? '日落后约 45 分钟，天色已全黑'
              : plan.sun.sunrise
                ? `日出 ${timeText(plan.sun.sunrise)}，提前 30 分钟到顶`
                : '',
          tone: 'dawn'
        });
      }

      const timelineHtml = steps
        .map(
          (s) => `<div class="travel-step is-${s.tone}">
            <span class="travel-step__dot"></span>
            <span class="travel-step__time">${s.time}</span>
            <span class="travel-step__body">
              <b>${s.title}</b>
              ${s.meta ? `<em>${escapeHtml(s.meta)}</em>` : ''}
            </span>
          </div>`
        )
        .join('');

      const modesHtml = tp.modes
        .map(
          (m) => `<div class="travel-mode${m.recommended ? ' is-recommended' : ''}">
            <span class="travel-mode__icon">${icon(m.icon, 17)}</span>
            <div class="travel-mode__main">
              <div class="travel-mode__head">
                <b>${m.name}</b>
                <span class="badge badge--${m.tone}">${m.badge}</span>
              </div>
              <div class="travel-mode__meta">${escapeHtml(m.meta)}</div>
              <div class="travel-mode__detail">${escapeHtml(m.detail)}</div>
            </div>
          </div>`
        )
        .join('');

      const trailheadsHtml = tp.trailheads.length
        ? `<div class="travel-sub">
            <div class="travel-sub__title">${icon('mountain', 14)} 常用登山口</div>
            <div class="travel-sub__chips">${tp.trailheads
              .map((h) => `<span class="chip chip--sm">${escapeHtml(h)}</span>`)
              .join('')}</div>
          </div>`
        : '';

      const th = trailheadInfo(mountain.id);
      const facilities = [
        ['停车', mountain.travel?.drive?.parking || ''],
        ['门票', th.ticket],
        ['水源', th.water],
        ['厕所', th.toilet]
      ].filter(([, v]) => v);
      const facilitiesHtml = `<div class="travel-sub">
          <div class="travel-sub__title">${icon('info', 14)} 登山口信息</div>
          <ul class="travel-list">${facilities
            .map(([k, v]) => `<li><b>${k}</b>：${escapeHtml(v)}</li>`)
            .join('')}</ul>
          <div class="muted" style="font-size:11px;margin-top:4px">${escapeHtml(th.note)}</div>
        </div>`;

      const warnHtml = tp.warnings.length
        ? `<div class="travel-warns">${tp.warnings
            .map(
              (w) =>
                `<div class="travel-warn is-${w.tone}">${icon(
                  w.tone === 'warn' ? 'alert' : 'info',
                  14
                )}<span>${escapeHtml(w.text)}</span></div>`
            )
            .join('')}</div>`
        : '';

      const gearHtml = tp.gear.length
        ? `<div class="travel-sub">
            <div class="travel-sub__title">${icon('backpack', 14)} 装备建议</div>
            <div class="travel-sub__chips">${tp.gear
              .map((g) => `<span class="chip chip--sm">${escapeHtml(g)}</span>`)
              .join('')}</div>
          </div>`
        : '';

      const safetyHtml = tp.safety.length
        ? `<div class="travel-sub">
            <div class="travel-sub__title">${icon('shield', 14)} 安全提示</div>
            <ul class="travel-list">${tp.safety.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ul>
          </div>`
        : '';

      card.innerHTML = `
        <div class="travel__origin">
          <span>${icon('navigation', 14)} 出发地：<b>${escapeHtml(fromLabel)}</b></span>
          ${
            road
              ? `<span class="muted">直线 ${road.straightKm.toFixed(1)} km · 参考道路 ${road.roadKm.toFixed(0)} km</span>`
              : '<span class="muted">未获取定位，按所在城市估算</span>'
          }
        </div>
        <div class="travel__timeline">${timelineHtml || '<p class="muted">暂无可用时间信息</p>'}</div>
        <div class="travel__modes">${modesHtml}</div>
        ${trailheadsHtml}
        ${facilitiesHtml}
      `;

      const advice = $('#travelAdvice');
      if (advice) {
        advice.innerHTML = `${warnHtml}${gearHtml}${safetyHtml}`;
        advice.hidden = !(warnHtml || gearHtml || safetyHtml);
      }

      const foot = $('#travelFoot');
      if (foot) {
        foot.innerHTML = `出行时间由 <b>${mountain.name}</b> 的真实日出 / 日落时间倒推；距离与耗时按直线距离和城市道路速度折算，<b>仅供参考，以导航与实时班次为准</b>。公交 / 地铁站点为人工整理，出发前请再核对。`;
      }

      const desc = $('#travelDesc');
      if (desc) {
        desc.textContent =
          mode === 'stars' ? '按夜间观星安排，从出发地到山顶' : '从出发地到登山口，再到山顶';
      }
    };

    /* ---------------- 银河与流星（仅星空模式） ---------------- */
    const renderAstro = (best, mountain) => {
      const section = $('#chaseAstro');
      if (!section) return;
      if (mode !== 'stars') {
        section.hidden = true;
        return;
      }
      const dateObj = best.day.dateObj instanceof Date ? best.day.dateObj : new Date(best.day.date);
      const sun = sunTimes(dateObj, mountain.lat, mountain.lon);
      const cloud = Number(best.sounding?.starNightCloud ?? NaN);
      let sum;
      try {
        sum = astroSummary({
          date: dateObj,
          lat: mountain.lat,
          lon: mountain.lon,
          moonIllum: wx.moon?.illumination ?? 0,
          cloudCover: cloud,
          sun
        });
      } catch {
        section.hidden = true;
        return;
      }
      const gc = sum.galactic;
      const gcText = gc.visible ? `最高 ${gc.maxAlt}°，约 ${formatTime(gc.maxAltTime)}` : '整夜在地平线以下';
      const showerHtml = sum.showers.length
        ? sum.showers
            .slice(0, 2)
            .map(
              (s) =>
                `<li><b>${escapeHtml(s.name)}</b> · 峰值 ${s.peakLabel} · ZHR≈${s.zhr}${
                  s.isPeak ? ' · 今晚正峰值' : ''
                }${s.visible ? ` · 辐射点 ${s.radiantAlt}°` : ' · 辐射点偏低'}</li>`
            )
            .join('')
        : '<li>近期无主要流星雨活动</li>';
      $('#astroBadge').textContent = sum.verdict;
      $('#astroBody').innerHTML = `
        <div class="stat-grid">
          <div class="stat"><div class="stat__label">银河核心</div><div class="stat__value" style="font-size:15px">${gcText}</div></div>
          <div class="stat"><div class="stat__label">月光</div><div class="stat__value" style="font-size:15px">${escapeHtml(sum.moon.label)}</div></div>
          <div class="stat"><div class="stat__label">光污染</div><div class="stat__value" style="font-size:15px">Bortle ${sum.light.bortle} · ${escapeHtml(sum.light.label)}</div></div>
          <div class="stat"><div class="stat__label">观星指数</div><div class="stat__value" style="font-size:15px">${sum.score}/100</div></div>
        </div>
        <div class="kv" style="margin-top:12px"><span class="kv__k">活跃流星雨</span><span class="kv__v"></span></div>
        <ul class="travel-list" style="margin:6px 0 0">${showerHtml}</ul>
        <p class="field__hint" style="margin-top:8px">${escapeHtml(
          sum.light.note
        )}。银河核心高度由恒星时实时计算，流星雨用 IMO 固定峰值日期（ZHR 为理想黑暗天空理论值）。</p>`;
      section.hidden = false;
    };

    /* ---------------- 海况（仅海岸山） ---------------- */
    const renderSea = (mountain) => {
      const section = $('#chaseSea');
      if (!section) return;
      if (!isCoastalMountain(mountain)) {
        section.hidden = true;
        return;
      }
      const id = mountain.id;
      if (seaState[id] === undefined) {
        seaState[id] = 'loading';
        fetchMarine(mountain.lat, mountain.lon)
          .then((d) => {
            seaCache[id] = d;
            seaState[id] = 'done';
            if (appState.mountainId === id) render();
          })
          .catch(() => {
            seaCache[id] = null;
            seaState[id] = 'done';
          });
      }
      const data = seaCache[id];
      if (seaState[id] === 'loading' && data === undefined) {
        section.hidden = false;
        $('#seaBadge').textContent = '加载中';
        $('#seaBody').innerHTML =
          '<div class="loading-inline"><span class="spinner"></span>正在获取海况…</div>';
        return;
      }
      if (!data) {
        // 该点无海面数据（多半在陆地格点），整块隐藏，不用占位符糊弄
        section.hidden = true;
        return;
      }
      const n = data.now;
      $('#seaBadge').textContent = n.level || '海况';
      const maxWave = (data.dailyMax || []).find((d) => d.maxHeight != null);
      $('#seaBody').innerHTML = `
        <div class="stat-grid">
          <div class="stat"><div class="stat__label">浪高</div><div class="stat__value">${n.height}<i> m</i></div></div>
          <div class="stat"><div class="stat__label">浪向</div><div class="stat__value" style="font-size:15px">${escapeHtml(n.direction || '--')}</div></div>
          <div class="stat"><div class="stat__label">周期</div><div class="stat__value" style="font-size:15px">${n.period != null ? `${n.period} s` : '--'}</div></div>
          <div class="stat"><div class="stat__label">海表温度</div><div class="stat__value" style="font-size:15px">${n.seaTemp != null ? `${n.seaTemp} ℃` : '--'}</div></div>
        </div>
        ${
          maxWave
            ? `<div class="kv" style="margin-top:12px"><span class="kv__k">近 7 日最大浪</span><span class="kv__v">${maxWave.maxHeight} m · ${escapeHtml(maxWave.direction || '')}（${maxWave.date.slice(5)}）</span></div>`
            : ''
        }
        <p class="field__hint" style="margin-top:8px">${escapeHtml(n.level)}${
          data.approx ? `（取山体附近约 ${data.sampledKm} km 海域）` : ''
        }。海边看日出注意浪打湿滑岩面，涉水段务必结伴并留足退路。</p>`;
      section.hidden = false;
    };

    const useMyLocation = async (btn) => {
      if (btn) btn.disabled = true;
      try {
        const pos = await getPosition();
        setMyPosition({ lat: pos.lat, lon: pos.lon, accuracy: pos.accuracy, ts: pos.ts });
        if (lastBest) renderTravel(lastBest, currentMountain());
        toastOk('已按当前位置重算出行距离');
      } catch (err) {
        toastWarn(err.message || '定位失败，仍按所在城市估算');
      } finally {
        if (btn) btn.disabled = false;
      }
    };

    /* ---------------- 近期实况（仅自建后台） ---------------- */
    const renderSightings = () => {
      const sec = $('#chaseSightingsSec');
      const host = $('#chaseSightings');
      if (!sec || !host) return;
      if (!hasBackend()) {
        sec.hidden = true;
        return;
      }
      sec.hidden = false;
      const sub = $('#chaseSightingsSub');
      const d = sightings;
      if (!d) {
        if (sub) sub.textContent = '';
        host.textContent = '正在读取…';
        return;
      }
      if (d.suppressed) {
        if (sub) sub.textContent = '';
        host.innerHTML =
          '<span class="muted">近期实况还在积累（样本太少时暂不展示，避免暴露到个人）。</span>';
        return;
      }
      if (sub) sub.textContent = `${d.hours} 小时内 · 共 ${d.total} 条`;
      const rows = (d.byMode || [])
        .filter((x) => !x.withheld)
        .map((x) => {
          const name = MODES[x.mode]?.name || x.mode;
          const photo = x.hasPhoto ? ` · 带图 ${x.hasPhoto}` : '';
          return `<div class="kv" style="margin-top:6px"><span class="kv__k">${escapeHtml(name)}</span><span class="kv__v">看到 ${x.saw} · 白跑 ${x.dud}${photo}</span></div>`;
        })
        .join('');
      host.innerHTML = rows || '<span class="muted">近期还没有实况。</span>';
    };

    const refreshSightings = async () => {
      if (!hasBackend()) return;
      const mid = currentMountain().id;
      const r = await fetchSightings(mid, { hours: 72 });
      if (appState.mountainId !== mid) return; // 期间切了山，丢弃过期结果
      sightings = r.ok ? r.data : null;
      renderSightings();
    };

    /* ---------------- 数据 ---------------- */
    const load = async (force = false) => {
      // 用自增序号丢弃过期请求：连点山头/模式时只有最后一次能落地，
      // 避免「新山的名字 + 旧山的概率」串台。
      const seq = ++loadSeq;
      const mountain = currentMountain();
      const reqMode = mode;
      $('#chaseWindowDesc').textContent = '正在获取山区天气…';
      try {
        const c = await calibrationFor(mountain.id, reqMode);
        const data = await loadWeather({
          lat: mountain.lat,
          lon: mountain.lon,
          name: mountain.name,
          force
        });
        if (seq !== loadSeq) return;
        calib = c;
        wx = data;
        ranked = rankDays(wx.daily, reqMode, { mountain, source: wx.source, calibration: calib });
        render();
        refreshSightings();
      } catch (err) {
        if (seq !== loadSeq) return;
        toastError(err.message || '数据加载失败');
        const card = $('#travelCard');
        if (card) {
          card.innerHTML =
            '<p class="muted">出行方案需要天气数据来计算出发时间，取数失败后暂时无法估算。</p>';
        }
      }
    };

    /* ---------------- 预测卡 ---------------- */
    const makeCard = () => {
      const mountain = currentMountain();
      const best = lastBest || ranked.ranked[0];
      const dateObj = best.day.dateObj instanceof Date ? best.day.dateObj : new Date(best.day.date);
      const sun = sunTimes(dateObj, mountain.lat, mountain.lon);
      const az = sunriseAzimuth(dateObj, mountain.lat);
      const temp = summitTemp(best.day, mountain.elevation);

      const narrative = {
        headline: `${dateObj.getMonth() + 1} 月 ${dateObj.getDate()} 日 ${formatTime(sun.sunrise)}，${mountain.name}${facingSlopeLabel(
          az
        )}，看到${MODES[mode].name}概率 ${best.probability}%。`,
        detail: `山顶约 ${temp} ℃`,
        tags: [MODES[mode].name, `${best.probability}%`, best.grade.label],
        meta: {
          date: formatDate(dateObj),
          time: formatTime(sun.sunrise),
          place: mountain.name,
          elevation: mountain.elevation,
          coord: `${mountain.lat.toFixed(4)}, ${mountain.lon.toFixed(4)}`,
          temp,
          weather: facingSlopeLabel(az)
        }
      };

      const shareUrl = buildChaseUrl({ mountainId: mountain.id, mode, date: best.day.date });

      const canvas = renderCard({
        narrative,
        mode,
        probability: best.probability,
        sourceLabel: `${wx.providerName || '实时预报'} · ${formatTime(wx.updatedAt)} 更新`,
        shareUrl
      });

      openModal({
        title: '预测卡',
        desc: '明天带着这张图上山，回来对照；也让朋友扫码看同一天同一座山',
        wide: true,
        body: `<div class="card-preview"><canvas id="cardCanvas"></canvas></div>
          <div class="share-qr" id="shareQr">
            <canvas id="qrCanvas"></canvas>
            <div class="share-qr__text">
              <b>扫码 / 打开这张预测</b>
              <span style="word-break:break-all">${escapeHtml(shareUrl)}</span>
            </div>
          </div>`,
        actions: [
          {
            label: '分享',
            variant: 'primary',
            close: false,
            onClick: async () => {
              const ok = await shareCard(canvas, {
                title: '晓山青 · 预测卡',
                text: `${narrative.headline}\n${shareUrl}`
              });
              if (!ok) {
                await downloadCard(canvas, `晓山青-预测-${best.day.date}.png`);
                toastOk('已保存图片');
              }
            }
          },
          {
            label: '复制链接',
            variant: 'ghost',
            close: false,
            onClick: async () => {
              const ok = await copyText(shareUrl);
              toastOk(ok ? '链接已复制，发给朋友即可打开' : '复制失败，请手动长按链接');
            }
          },
          {
            label: '保存图片',
            variant: 'ghost',
            close: false,
            onClick: async () => {
              await downloadCard(canvas, `晓山青-预测-${best.day.date}.png`);
              toastOk('已保存图片');
            }
          }
        ],
        onMount: (modalEl) => {
          const host = modalEl.querySelector('#cardCanvas');
          if (host) {
            host.width = canvas.width;
            host.height = canvas.height;
            host.getContext('2d').drawImage(canvas, 0, 0);
          }
          const qrCanvas = modalEl.querySelector('#qrCanvas');
          const qrWrap = modalEl.querySelector('#shareQr');
          if (qrCanvas && qrWrap) {
            const ok = drawQr(qrCanvas, shareUrl, { pixelSize: 168 });
            if (!ok) qrWrap.hidden = true; // 链接过长等，退回只显示文字链接
          }
        }
      });
    };

    /* ---------------- 分享上山计划 ---------------- */
    const sharePlan = () => {
      const mountain = currentMountain();
      const best = lastBest;
      if (!best) return;
      const dateObj = best.day.dateObj instanceof Date ? best.day.dateObj : new Date(best.day.date);
      const sun = sunTimes(dateObj, mountain.lat, mountain.lon);
      const from = appState.myPosition || appState.location;
      let plan = null;
      try {
        plan = buildTravelPlan({ mountain, day: best.day, mode, from }).plan;
      } catch {
        plan = null;
      }
      sharePlanCard({
        mountainName: mountain.name,
        area: mountain.area,
        date: best.day.date,
        modeName: MODES[mode].name,
        probability: best.probability,
        gradeLabel: best.grade?.label || '',
        bestTime: mode === 'stars' ? '日落后' : sun.sunrise ? formatTime(sun.sunrise) : '--:--',
        departure: plan?.homeAt ? formatTime(plan.homeAt) : '--:--',
        trailhead: plan?.trailheadAt ? formatTime(plan.trailheadAt) : '--:--',
        gear: (mountain.travel?.gear || []).slice(0, 4)
      });
    };

    /* ---------------- 反馈 ---------------- */
    const submitFeedback = async (observed) => {
      const target = lastBest;
      if (!target) return;
      const d =
        target.day.dateObj instanceof Date ? target.day.dateObj : new Date(target.day.date);
      await recordFeedback({
        mountainId: currentMountain().id,
        mode,
        date: ymd(d),
        predicted: target.probability,
        observed,
        source: wx.source
      });
      calib = await calibrationFor(currentMountain().id, mode);
      ranked = rankDays(wx.daily, mode, {
        mountain: currentMountain(),
        source: wx.source,
        calibration: calib
      });
      render();
      toastOk(observed ? '记下了，恭喜看到' : '记下了，模型会往下修正');
    };

    /* ---------------- 打卡带照片 ---------------- */
    /**
     * 把一次「看到了 / 白跑」升级成带照片的打卡：照片与一句话只存本机，
     * 同时写一条 feedback 样本喂校准。照片压缩后再存，避免撑爆配额。
     */
    const openCheckin = () => {
      const target = lastBest;
      if (!target) return toastWarn('数据还没加载完');
      const publicBlock = hasBackend()
        ? `<label class="field" style="flex-direction:row;align-items:center;gap:8px">
            <input type="checkbox" id="checkinPublic" />
            <span class="field__label" style="margin:0">公开这次实况（匿名）</span>
          </label>
          <p class="field__hint" style="margin-top:-6px">公开的只有：这座山、哪种光、看到 / 白跑、日期与大致时段。不公开照片、坐标、昵称或精确时间，且 72 小时后自动过期。</p>`
        : '';
      openModal({
        title: '打卡带照片',
        desc: '照片和一句话只存在本机、不会上传；只有你主动「导出打卡样本」时才导出匿名计数。',
        body: `<div class="stack" style="gap:14px">
          <label class="field">
            <span class="field__label">照片（可选）</span>
            <input class="input" type="file" accept="image/*" id="checkinPhoto" />
          </label>
          <label class="field">
            <span class="field__label">一句话（可选）</span>
            <input class="input" type="text" id="checkinNote" maxlength="200" placeholder="比如：云顶翻涌、山顶大雾…" />
          </label>
          ${publicBlock}
          <p class="field__hint">照片会压缩到最长边 1280px 后存进本机；不写坐标，不上传。</p>
        </div>`,
        actions: [
          {
            label: '白跑一趟',
            variant: 'ghost',
            onClick: ({ modal }) => commitCheckin(modal, false)
          },
          {
            label: '看到了',
            variant: 'primary',
            onClick: ({ modal }) => commitCheckin(modal, true)
          }
        ]
      });
    };

    /** 读取弹层里的照片/文字并落库；返回 false 表示失败、别关闭弹层 */
    const commitCheckin = async (modalEl, observed) => {
      const target = lastBest;
      if (!target) return false;
      const file = modalEl.querySelector('#checkinPhoto')?.files?.[0] || null;
      const note = modalEl.querySelector('#checkinNote')?.value || '';
      const makePublic = !!modalEl.querySelector('#checkinPublic')?.checked;
      let photoDataUrl = null;
      if (file) {
        try {
          photoDataUrl = await readImageAsDataUrl(file);
        } catch {
          photoDataUrl = null;
          toastWarn('照片读取失败，本次只记文字');
        }
      }
      const mountain = currentMountain();
      const d = target.day.dateObj instanceof Date ? target.day.dateObj : new Date(target.day.date);
      try {
        await recordCheckin({
          mountainId: mountain.id,
          mountainName: mountain.name,
          mode,
          date: ymd(d),
          predicted: target.probability,
          observed,
          note,
          photoDataUrl
        });
      } catch (err) {
        toastError(`打卡保存失败：${err?.message || '未知错误'}`);
        return false;
      }

      // 仅在用户勾选「公开实况」时发布；发布失败不影响本地打卡落库
      let published = false;
      if (makePublic && hasBackend()) {
        const pub = await publishSighting({
          mountainId: mountain.id,
          mode,
          outcome: observed ? 1 : 0,
          date: ymd(d),
          ts: Date.now()
        });
        published = pub.ok;
      }

      calib = await calibrationFor(mountain.id, mode);
      ranked = rankDays(wx.daily, mode, { mountain, source: wx.source, calibration: calib });
      render();
      const baseMsg = observed ? '已记录，照片只存在本机' : '已记录白跑，照片只存在本机';
      toastOk(makePublic ? `${baseMsg}；${published ? '实况已匿名公开' : '实况公开失败，已保留本地'}` : baseMsg);
      refreshSightings();
      return undefined;
    };

    /* ---------------- 山峰切换 ---------------- */
    const applyMountain = (id) => {
      if (!id || id === appState.mountainId) return;
      setMountain(id);
      el.querySelectorAll('[data-mountain-pick]').forEach((b) => {
        const on = b.dataset.mountainPick === id;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', String(on));
      });
      // 缓存优先：同一座山 10 分钟内直接复用，避免连点反复联网；刷新按钮仍强制更新
      load(false);
    };

    const openMountainSheet = () => {
      const body = `<div class="list">
        ${allMountains()
          .map(
            (m) => `<button class="list-row" type="button" data-mountain="${m.id}">
            <span class="list-row__icon">${icon('mountain', 18)}</span>
            <span class="list-row__main">
              <span class="list-row__title">${m.name} <span class="muted" style="font-weight:400">${m.elevation}m</span></span>
              <span class="list-row__sub">${m.area} · ${m.tags.join(' / ')}</span>
            </span>
            <span class="list-row__tail">${m.id === appState.mountainId ? '当前' : ''}</span>
          </button>`
          )
          .join('')}
      </div>`;
      const { el: sheet, close } = openSheet({ title: '选择山峰', body });
      sheet.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-mountain]');
        if (!btn) return;
        close();
        applyMountain(btn.dataset.mountain);
      });
    };

    /* ---------------- 加入日历 ---------------- */
    const exportCalendar = () => {
      const mountain = currentMountain();
      const best = lastBest;
      if (!best) return toastWarn('数据还没加载完');
      const dateObj = best.day.dateObj instanceof Date ? best.day.dateObj : new Date(best.day.date);
      const sun = sunTimes(dateObj, mountain.lat, mountain.lon);
      const from = appState.myPosition || appState.location;
      let plan = null;
      try {
        plan = buildTravelPlan({ mountain, day: best.day, mode, from }).plan;
      } catch {
        plan = null;
      }
      let start =
        plan?.homeAt ||
        plan?.trailheadAt ||
        (sun.sunrise ? new Date(sun.sunrise.getTime() - 2 * 3600e3) : new Date(dateObj.getTime() + 5 * 3600e3));
      let end = plan?.summitAt
        ? new Date(plan.summitAt.getTime() + 60 * 60000)
        : new Date(new Date(start).getTime() + 3 * 3600e3);
      if (!(start instanceof Date)) start = new Date(start);
      if (end <= start) end = new Date(start.getTime() + 2 * 3600e3);

      const kind = MODES[mode].name;
      const timeText = (d) => (d ? formatTime(d) : '--:--');
      const desc = [
        `${kind}概率 ${best.probability}%。`,
        sun.sunrise ? `日出 ${timeText(sun.sunrise)}，日落 ${timeText(sun.sunset)}。` : '',
        plan?.homeAt ? `建议 ${timeText(plan.homeAt)} 从出发地动身。` : '',
        plan?.trailheadAt ? `${timeText(plan.trailheadAt)} 登山口起登。` : '',
        plan?.summitAt ? `${timeText(plan.summitAt)} 到顶。` : '',
        '行程与耗时仅供参考，出发前请核对实时班次与路况。'
      ]
        .filter(Boolean)
        .join('\n');

      const ics = buildIcs([
        {
          title: `晓山青 · ${mountain.name} ${kind}`,
          description: desc,
          location: mountain.travel?.drive?.nav || mountain.name,
          start,
          end,
          alarmMinutesBefore: 30
        }
      ]);
      const ok = downloadIcs(`${mountain.name}-${kind}-${String(best.day.date)}.ics`, ics);
      toastOk(ok ? '已生成日历文件，打开即可加入系统日历' : '当前环境无法下载日历文件');
    };

    /* ---------------- 多模式对比 ---------------- */
    const openEnsemble = () => {
      const mountain = currentMountain();
      const { el: modalEl } = openModal({
        title: '多模式对比',
        desc: 'ECMWF / GFS / 中国气象局 GRAPES 各算一遍，看分歧有多大',
        wide: true,
        body: '<div class="loading-inline"><span class="spinner"></span>正在拉取三家模式（约数秒）…</div>'
      });
      fetchEnsemble({ lat: mountain.lat, lon: mountain.lon, mode, mountain })
        .then(({ dates, models }) => {
          const body = modalEl.querySelector('.modal__body');
          if (!body) return;
          if (!dates.length) {
            body.innerHTML =
              '<div class="empty__desc">三家模式都没取到数据，请稍后再试。</div>';
            return;
          }
          const spread = ensembleSpread(models.map((m) => m.probs));
          const header = `<div class="ensemble-row ensemble-row--head"><span>日期</span>${models
            .map((m) => `<span>${escapeHtml(m.name)}</span>`)
            .join('')}<span>分歧</span></div>`;
          const rows = dates
            .map((date, i) => {
              const label = i === 0 ? '今天' : i === 1 ? '明天' : i === 2 ? '后天' : String(date).slice(5);
              const cells = models
                .map((m) => {
                  const p = m.probs?.[i];
                  return `<span class="ensemble-cell">${Number.isFinite(p) ? `${p}%` : '—'}</span>`;
                })
                .join('');
              const sp = spread[i];
              const tone =
                sp.spread == null ? '' : sp.spread <= 8 ? 'is-low' : sp.spread <= 18 ? 'is-mid' : 'is-high';
              return `<div class="ensemble-row"><span class="ensemble-day">${label}</span>${cells}<span class="ensemble-spread ${tone}">${
                sp.label
              }${Number.isFinite(sp.spread) ? ` ±${Math.round(sp.spread / 2)}` : ''}</span></div>`;
            })
            .join('');
          body.innerHTML = `${header}${rows}
            <p class="field__hint" style="margin-top:12px">三家模式用同一套物理判据各算一遍，差异只来自预报本身。「分歧大」的日子别当真——说明连模式自己都没把握。</p>`;
        })
        .catch((err) => {
          const body = modalEl.querySelector('.modal__body');
          if (body)
            body.innerHTML = `<div class="empty__desc">拉取失败：${escapeHtml(err?.message || '网络错误')}</div>`;
        });
    };

    /* ---------------- 事件 ---------------- */
    el.addEventListener('click', (e) => {
      const dayBtn = e.target.closest('[data-day-index]');
      if (dayBtn) {
        const idx = Number(dayBtn.dataset.dayIndex);
        // 再点一次同一天 = 取消选择，回到「最佳窗口」
        selectedIndex = selectedIndex === idx ? null : idx;
        render();
        return;
      }

      const pick = e.target.closest('[data-mountain-pick]');
      if (pick) {
        applyMountain(pick.dataset.mountainPick);
        return;
      }

      const modeBtn = e.target.closest('[data-mode]');
      if (modeBtn) {
        mode = modeBtn.dataset.mode;
        el.querySelectorAll('[data-mode]').forEach((b) =>
          b.classList.toggle('is-active', b === modeBtn)
        );
        load(false);
        return;
      }

      const fb = e.target.closest('[data-feedback]');
      if (fb) {
        submitFeedback(fb.dataset.feedback === '1');
        return;
      }

      const checkinBtn = e.target.closest('[data-checkin]');
      if (checkinBtn) {
        openCheckin();
        return;
      }

      const action = e.target.closest('[data-action]');
      if (!action) return;
      if (action.dataset.action === 'mountain') openMountainSheet();
      if (action.dataset.action === 'detail') {
        navigate(`mountain?id=${encodeURIComponent(appState.mountainId)}`);
      }
      if (action.dataset.action === 'refresh') load(true);
      if (action.dataset.action === 'locate') useMyLocation(action);
      if (action.dataset.action === 'calendar') exportCalendar();
      if (action.dataset.action === 'ensemble') openEnsemble();
      if (action.dataset.action === 'share') {
        if (!ranked) return toastWarn('数据还没加载完');
        makeCard();
      }
      if (action.dataset.action === 'plan-share') {
        if (!lastBest) return toastWarn('数据还没加载完');
        sharePlan();
      }
    });

    /**
     * 处理路由参数：首页的模式卡（?mode=）与分享链接（?k=&m=）共用。
     * 页面已经挂载过时由 router 的 onShow 调用，不再重建整页。
     */
    el.applyChaseQuery = (queryStr) => {
      const params = new URLSearchParams(String(queryStr || ''));
      const wantedMode = params.get('k') || params.get('mode');
      const wantedMountain = params.get('m');

      let modeChanged = false;
      if (wantedMode && MODES[wantedMode] && wantedMode !== mode) {
        mode = wantedMode;
        el.querySelectorAll('[data-mode]').forEach((b) =>
          b.classList.toggle('is-active', b.dataset.mode === mode)
        );
        modeChanged = true;
      }

      if (
        wantedMountain &&
        wantedMountain !== appState.mountainId &&
        allMountains().some((mm) => mm.id === wantedMountain)
      ) {
        // applyMountain 内部会 load()，用的是上面已经切好的 mode
        applyMountain(wantedMountain);
        return;
      }
      if (modeChanged) load(false);
    };

    await load();
    return () => {};
  },

  onShow(section, ctx) {
    if (ctx?.query) section.applyChaseQuery?.(ctx.query);
  }
};
