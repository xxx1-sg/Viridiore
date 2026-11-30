/**
 * 上山计划卡：把「哪座山、哪天、几点出发、多大几率、带什么」画成一张可分享的图。
 * 与光之卡片（轨迹回顾）互补——这是"出发前"的邀请卡，适合发群里约伴。
 * 纯 Canvas 手绘，离线可用。
 */
import { openModal } from '../core/modal.js';
import { downloadCard, shareCard } from './sharecard.js';

const W = 1080;
const H = 1350;

const C = {
  top: '#0b1a13',
  mid: '#1d3a2a',
  low: '#5c6244',
  dawn: '#e9a95e',
  dawnSoft: '#f6d3a0',
  ink: '#f2f7f2',
  inkSoft: 'rgba(242,247,242,0.72)',
  inkFaint: 'rgba(242,247,242,0.42)'
};

const FONT_SERIF = '"Songti SC", "Source Han Serif SC", "Noto Serif CJK SC", "STSong", serif';
const FONT_SANS = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif';

function ridge(ctx, baseY, amp, seed, fill) {
  ctx.beginPath();
  ctx.moveTo(0, H);
  ctx.lineTo(0, baseY);
  let s = seed;
  const rnd = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  for (let x = 0; x <= W; x += 24) {
    const t = x / W;
    const y =
      baseY -
      amp *
        (0.5 * Math.sin(t * Math.PI * 2.4 + seed) +
          0.35 * Math.sin(t * Math.PI * 5 + seed * 1.7) +
          0.15 * (rnd() - 0.5));
    ctx.lineTo(x, y);
  }
  ctx.lineTo(W, H);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

export function renderPlanCard(data = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, C.top);
  sky.addColorStop(0.55, C.mid);
  sky.addColorStop(0.82, C.low);
  sky.addColorStop(1, '#a8794a');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  // 太阳
  const sunY = H * 0.36;
  const g = ctx.createRadialGradient(W / 2, sunY, 10, W / 2, sunY, 220);
  g.addColorStop(0, 'rgba(255,240,205,0.95)');
  g.addColorStop(0.5, 'rgba(242,189,119,0.5)');
  g.addColorStop(1, 'rgba(233,169,94,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(W / 2, sunY, 220, 0, Math.PI * 2);
  ctx.fill();

  ridge(ctx, H * 0.62, 90, 3.1, '#1c3527');
  ridge(ctx, H * 0.76, 70, 7.7, '#0f2418');
  ridge(ctx, H * 0.9, 55, 12.3, '#0a1710');

  // 品牌
  ctx.fillStyle = C.ink;
  ctx.font = `600 34px ${FONT_SERIF}`;
  ctx.fillText('晓山青', 72, 108);
  ctx.fillStyle = C.inkFaint;
  ctx.font = `500 18px ${FONT_SANS}`;
  ctx.fillText('V I R I D I O R E', 232, 106);

  // 标签
  ctx.fillStyle = 'rgba(233,169,94,0.16)';
  ctx.fillRect(72, 170, 210, 46);
  ctx.fillStyle = C.dawn;
  ctx.font = `600 22px ${FONT_SANS}`;
  ctx.fillText('上山计划', 96, 201);

  // 山名
  ctx.fillStyle = C.ink;
  ctx.font = `700 92px ${FONT_SERIF}`;
  ctx.fillText(String(data.mountainName || '未命名'), 72, 340);

  ctx.fillStyle = C.inkSoft;
  ctx.font = `400 28px ${FONT_SANS}`;
  const sub = [data.area, data.date, data.modeName].filter(Boolean).join(' · ');
  ctx.fillText(sub, 76, 392);

  // 大号概率
  ctx.fillStyle = C.dawnSoft;
  ctx.font = `700 150px ${FONT_SANS}`;
  ctx.fillText(`${data.probability ?? '--'}%`, 72, 560);
  ctx.fillStyle = C.inkSoft;
  ctx.font = `400 30px ${FONT_SANS}`;
  ctx.fillText(
    data.gradeLabel ? `${data.modeName || ''} · ${data.gradeLabel}` : data.modeName || '',
    78,
    606
  );

  // 时间线
  const rows = [
    ['最佳时间', data.bestTime || '--:--'],
    ['出发', data.departure || '--:--'],
    ['起登', data.trailhead || '--:--']
  ];
  let y = 700;
  ctx.strokeStyle = 'rgba(242,247,242,0.18)';
  ctx.lineWidth = 2;
  rows.forEach(([k, v]) => {
    ctx.fillStyle = C.inkFaint;
    ctx.font = `400 26px ${FONT_SANS}`;
    ctx.fillText(k, 76, y);
    ctx.fillStyle = C.ink;
    ctx.font = `600 34px ${FONT_SANS}`;
    ctx.fillText(String(v), 320, y);
    y += 66;
  });

  // 装备
  if (Array.isArray(data.gear) && data.gear.length) {
    ctx.fillStyle = C.inkFaint;
    ctx.font = `400 26px ${FONT_SANS}`;
    ctx.fillText('装备', 76, y + 6);
    ctx.fillStyle = C.inkSoft;
    ctx.font = `400 28px ${FONT_SANS}`;
    ctx.fillText(data.gear.join(' · '), 320, y + 6);
  }

  // 底部
  ctx.fillStyle = C.inkFaint;
  ctx.font = `400 24px ${FONT_SANS}`;
  ctx.fillText('无痕山林 · 只带走照片，只留下脚印', 76, H - 70);
  ctx.textAlign = 'right';
  ctx.fillText('晓山青 Viridiore', W - 72, H - 70);
  ctx.textAlign = 'left';

  return canvas;
}

export function sharePlanCard(data = {}) {
  const canvas = renderPlanCard(data);
  const filename = `晓山青-计划-${data.date || 'plan'}.png`;
  const { el } = openModal({
    title: '上山计划卡',
    body: '<div style="display:flex;justify-content:center"></div>',
    actions: [
      {
        label: '分享',
        variant: 'primary',
        close: false,
        onClick: async () => {
          const ok = await shareCard(canvas, {
            title: '晓山青 · 上山计划',
            text: `${data.mountainName || ''} ${data.date || ''} ${data.modeName || ''} ${data.probability ?? ''}%`
          });
          if (!ok) {
            await downloadCard(canvas, filename);
          }
        }
      },
      {
        label: '保存图片',
        variant: 'ghost',
        close: false,
        onClick: async () => {
          await downloadCard(canvas, filename);
        }
      }
    ],
    onMount: (modalEl) => {
      const host = modalEl.querySelector('div[style="display:flex;justify-content:center"]');
      if (!host) return;
      const img = document.createElement('img');
      img.src = canvas.toDataURL('image/png');
      img.style.width = '100%';
      img.style.maxWidth = '460px';
      img.style.borderRadius = '12px';
      host.appendChild(img);
    }
  });
  return el;
}
