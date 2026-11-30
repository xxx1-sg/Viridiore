/**
 * 登山口实用信息数据集（与 mountains.js 的 travel 互补）。
 * 原则：只放可核实的字段，未确认的一律留空，界面显示「暂未收录」，绝不编造。
 * 停车信息优先使用 mountains.js 里已有的 travel.drive.parking。
 */
export const TRAILHEADS = {
  wutong: {
    ticket: '免费（公共山野）',
    water: '北大门、登山口有补给点',
    toilet: '北大门游客中心有公厕'
  },
  qiniang: {
    ticket: '免费（地质公园登记入山）',
    water: '登山口无补给，需自带',
    toilet: '地质公园游客中心有公厕'
  },
  maluan: { ticket: '免费（公共山野）', water: '', toilet: '' },
  paiya: { ticket: '免费（公共山野）', water: '', toilet: '' },
  meishajian: { ticket: '免费（公共山野）', water: '', toilet: '' },
  tanglang: { ticket: '免费（公共山野）', water: '', toilet: '' },
  fenghuang: { ticket: '免费（公共山野）', water: '', toilet: '' },
  yangtaishan: { ticket: '免费（公共山野）', water: '', toilet: '入口有公厕' },
  dananshan: { ticket: '免费（公共山野）', water: '', toilet: '' },
  luofu: { ticket: '景区门票（以景区公示为准）', water: '', toilet: '' },
  nankun: { ticket: '景区门票（以景区公示为准）', water: '', toilet: '' },
  yinhu: { ticket: '免费（公共山野）', water: '', toilet: '' }
};

export function trailheadInfo(id) {
  const info = TRAILHEADS[id] || {};
  return {
    ticket: info.ticket || '',
    water: info.water || '',
    toilet: info.toilet || '',
    note: '人工整理，仅供参考，出行前请以官方信息为准'
  };
}
