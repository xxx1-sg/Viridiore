/**
 * 成就：全部由本机真实数据（轨迹 / 反馈）推导，不做任何虚构。
 */
import { trailRepo } from '../core/store.js';
import { safeAll } from '../core/db.js';

export async function computeAchievements() {
  const [trails, feedback] = await Promise.all([trailRepo.list(), safeAll('feedback')]);
  const totalDist = trails.reduce((s, t) => s + (t.stats?.distanceKm || 0), 0);
  const totalGain = trails.reduce((s, t) => s + (t.stats?.elevation?.gain || 0), 0);
  const byMountain = new Map();
  trails.forEach((t) => byMountain.set(t.name, (byMountain.get(t.name) || 0) + 1));
  const maxSame = byMountain.size ? Math.max(...byMountain.values()) : 0;
  const hits = feedback.filter((r) => r.observed).length;

  return [
    {
      id: 'first',
      title: '初次登顶',
      desc: '保存第一条轨迹',
      earned: trails.length >= 1,
      value: trails.length,
      goal: 1
    },
    {
      id: 'tenkm',
      title: '十公里',
      desc: '累计徒步 10 公里',
      earned: totalDist >= 10,
      value: Math.round(totalDist * 10) / 10,
      goal: 10
    },
    {
      id: 'climb',
      title: '爬升 5000 米',
      desc: '累计爬升 5000 米',
      earned: totalGain >= 5000,
      value: Math.round(totalGain),
      goal: 5000
    },
    {
      id: 'regular',
      title: '老山友',
      desc: '同一座山去过 3 次',
      earned: maxSame >= 3,
      value: maxSame,
      goal: 3
    },
    {
      id: 'chaser',
      title: '追光达人',
      desc: '累计 5 条追光反馈',
      earned: feedback.length >= 5,
      value: feedback.length,
      goal: 5
    },
    {
      id: 'sunrise',
      title: '守到日出',
      desc: '“看到了”累计 3 次',
      earned: hits >= 3,
      value: hits,
      goal: 3
    }
  ];
}
