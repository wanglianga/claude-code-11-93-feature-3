// 申诉复核场景测试（fake-indexeddb）：
// 错时证据时序、两种取证流程的结论/隐私/往返、证据不足不自动驳回、补收必生成新任务
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadSnapshot, type Snapshot } from '../lib/db';
import { resetDemo } from '../lib/actions';
import {
  addTeamNote, decideFalseReport, decideInsufficient, decideMakeup,
  leaderProvideMaterial, pullFullDossier, requestDisputeEvidence,
  completeMakeupTask, dispatchMakeupTask,
} from '../lib/appealActions';
import {
  anomaliesOf, assessAppeal, fullDossierConclusion, fullDossierPrivacy,
  minimalFlowConclusion, minimalPrivacyExposed, timelineOf,
} from '../lib/appeals';
import type { DisputeKey } from '../types';

async function fresh(): Promise<Snapshot> {
  return loadSnapshot();
}

beforeEach(async () => {
  await resetDemo();
});

describe('S8 错时证据种子与可信时序', () => {
  it('六类证据齐全，照片早 20 分钟、离线扫码晚 86 分钟、位置仅道路经过', async () => {
    const s = await fresh();
    expect(s.appeals).toHaveLength(1);
    const a = s.appeals[0];
    expect(a.stationId).toBe('S8');

    const kinds = new Set(a.evidence.map((e) => e.kind));
    for (const k of ['appointment', 'routeVersion', 'scan', 'weigh', 'location', 'photo'] as const) {
      expect(kinds.has(k)).toBe(true);
    }

    const an = anomaliesOf(a);
    expect(an.photoEarlyMin).toBe(20); // 09:40 vs 预约开始 10:00
    expect(an.scanLateMin).toBe(86);  // 设备 10:26 vs 收录 11:52
    expect(an.roadPassOnly).toBe(true);

    const tl = timelineOf(a);
    // 主时序不含无关第三方材料/全量大总包
    expect(tl.every((e) => !e.containsThirdPartyPii && !e.dossierOnly)).toBe(true);
    // 按事件时间非递减
    const times = tl.map((e) => e.eventMin ?? e.recordedMin ?? 0);
    for (let i = 1; i < times.length; i++) expect(times[i]).toBeGreaterThanOrEqual(times[i - 1]);
  });

  it('初始错时证据下系统建议只能是“证据不足”，且无直接完成凭证', async () => {
    const s = await fresh();
    const a = s.appeals[0];
    const assessment = assessAppeal(a);
    expect(assessment.recommendation).toBe('insufficient');
    expect(assessment.directCompletion).toHaveLength(0);
    expect(assessment.pendingItems.length).toBeGreaterThan(0);
  });
});

describe('流程一：一次性全量调卷', () => {
  it('一次调出全部材料：可立即形成证据不足结论，但暴露 4 户无关住户/4 个无关站点', async () => {
    let s = await fresh();
    const appealId = s.appeals[0].id;

    const before = fullDossierConclusion(s.appeals[0]);
    expect(before.available).toBe(false);

    await pullFullDossier(s, appealId, '陈客服');
    s = await fresh();
    const a = s.appeals[0];

    expect(a.fullDossierPulled).toBe(true);
    const fullRecord = a.accessRecords.find((r) => r.mode === 'full-dossier')!;
    expect(fullRecord).toBeTruthy();
    expect(fullRecord.scopeEvidenceIds.length).toBe(a.evidence.length);
    expect(fullRecord.thirdPartyPiiCount).toBeGreaterThan(0);

    const privacy = fullDossierPrivacy(a);
    expect(privacy.unrelatedHouseholds).toBe(4);
    expect(privacy.unrelatedStations.sort()).toEqual(['S5', 'S6', 'S7', 'S9']);
    expect(privacy.piiMaterialCount).toBeGreaterThanOrEqual(8);

    const conclusion = fullDossierConclusion(a);
    expect(conclusion.available).toBe(true);
    // 全量流程同样不能认定完成/不能驳回，结论落在证据不足
    expect(conclusion.conclusion).toContain('证据不足');
    expect(conclusion.stillMissing.length).toBeGreaterThan(0);
  });

  it('全量调卷重复执行不产生第二条记录', async () => {
    let s = await fresh();
    const id = s.appeals[0].id;
    await pullFullDossier(s, id, '陈客服');
    s = await fresh();
    await pullFullDossier(s, id, '陈客服');
    s = await fresh();
    expect(s.appeals[0].accessRecords.filter((r) => r.mode === 'full-dossier')).toHaveLength(1);
  });
});

describe('流程二：按争议点逐项最小申请', () => {
  it('扫码/照片各需二次往返；全部闭合后第三方 PII 暴露仍为 0，结论仍证据不足', async () => {
    let s = await fresh();
    const id = s.appeals[0].id;
    const oneRound: DisputeKey[] = ['identity', 'arrival', 'weigh'];
    const twoRound: DisputeKey[] = ['scanTiming', 'photoTiming'];

    for (const key of oneRound) {
      await requestDisputeEvidence(s, id, `DP-${key}`, '陈客服');
      s = await fresh();
      await leaderProvideMaterial(s, id, `DP-${key}`, '孙班长');
      s = await fresh();
      expect(s.appeals[0].disputes.find((d) => d.key === key)!.status).toBe('provided');
    }

    for (const key of twoRound) {
      // 第一次申请 + 第一次提交 → 仍缺“时钟校准”一项
      await requestDisputeEvidence(s, id, `DP-${key}`, '陈客服');
      s = await fresh();
      await leaderProvideMaterial(s, id, `DP-${key}`, '孙班长');
      s = await fresh();
      let dp = s.appeals[0].disputes.find((d) => d.key === key)!;
      expect(dp.status).toBe('still-missing');
      expect(dp.missing).toBeTruthy();

      // 就缺失项再往返一次 → 提交第二项后闭合
      await requestDisputeEvidence(s, id, dp.id, '陈客服');
      s = await fresh();
      dp = s.appeals[0].disputes.find((d) => d.key === key)!;
      expect(dp.status).toBe('requested');
      await leaderProvideMaterial(s, id, dp.id, '孙班长');
      s = await fresh();
      expect(s.appeals[0].disputes.find((d) => d.key === key)!.status).toBe('provided');
    }

    const a = s.appeals[0];
    expect(a.disputes.every((d) => d.status === 'provided')).toBe(true);

    const minimal = minimalFlowConclusion(a);
    expect(minimal.requests).toBe(5 + 2); // 5 个非内置争议点，其中 2 个二次申请
    expect(minimal.secondRounds).toBe(2);
    expect(minimalPrivacyExposed(a)).toBe(0);
    expect(
      a.accessRecords
        .filter((r) => r.mode === 'minimal-by-dispute')
        .every((r) => r.thirdPartyPiiCount === 0),
    ).toBe(true);

    // 即便逐项闭合，仍无 S8 绑定称重等直接完成凭证 → 不会自动转为“误报”
    expect(assessAppeal(a).recommendation).toBe('insufficient');
  });
});

describe('班组说明与主管裁决', () => {
  it('班组确认漏收后，系统建议转为补收', async () => {
    let s = await fresh();
    const id = s.appeals[0].id;
    await addTeamNote(s, id, { author: '孙班长', team: '槐荫清运三班', text: '当天人手紧，S8 确实漏收了。', admitsMiss: true });
    s = await fresh();
    expect(assessAppeal(s.appeals[0]).recommendation).toBe('makeup');
  });

  it('证据不足裁决：状态为待补证而非驳回/误报，且可继续处理', async () => {
    let s = await fresh();
    const id = s.appeals[0].id;
    await decideInsufficient(s, id, { supervisor: '周主管', rationale: '照片与扫码时间瑕疵未完全排除，先挂起补时钟校准。' });
    s = await fresh();
    const a = s.appeals[0];
    expect(a.status).toBe('needs-more-evidence');
    expect(a.decision?.kind).toBe('insufficient');
    expect(a.status).not.toBe('false-report'); // 证据不足不得自动驳回
  });

  it('误报是显式人工动作：系统不足时缺少担责确认会被拒绝，且不改变状态', async () => {
    let s = await fresh();
    const id = s.appeals[0].id;
    await expect(
      decideFalseReport(s, id, {
        supervisor: '周主管', rationale: '我仍认为已完成',
        systemInsufficient: true, acknowledgedInsufficient: false,
      }),
    ).rejects.toThrow(/担责/);
    s = await fresh();
    expect(s.appeals[0].status).toBe('open');
    expect(s.appeals[0].decision).toBeUndefined();

    await decideFalseReport(s, id, {
      supervisor: '周主管', rationale: '结合校正后连拍与停留记录，主管判断当日已清走，书面担责。',
      systemInsufficient: true, acknowledgedInsufficient: true,
    });
    s = await fresh();
    expect(s.appeals[0].status).toBe('false-report');
    expect(s.appeals[0].decision?.kind).toBe('false-report');
  });

  it('裁决理由为空一律拒绝', async () => {
    const s = await fresh();
    const id = s.appeals[0].id;
    await expect(decideInsufficient(s, id, { supervisor: '周主管', rationale: '   ' })).rejects.toThrow();
    await expect(decideMakeup(s, id, { supervisor: '周主管', rationale: '', dueMin: 810 })).rejects.toThrow();
  });
});

describe('补收必须生成新的执行任务', () => {
  it('补收裁决 → 新建 MT-S8 任务并可派发/完成，申诉与任务双向关联', async () => {
    let s = await fresh();
    const id = s.appeals[0].id;
    expect(s.makeupTasks).toHaveLength(0);

    const task = await decideMakeup(s, id, {
      supervisor: '周主管', rationale: '居民诉求合理，先行服务补救，安排补收。', dueMin: 810,
    });
    s = await fresh();

    expect(s.makeupTasks).toHaveLength(1);
    const stored = s.makeupTasks[0];
    expect(stored.id).toBe(task.id);
    expect(stored.id).toMatch(/^MT-S8-\d+$/); // 一张全新的执行任务
    expect(stored.appealId).toBe(id);
    expect(stored.stationId).toBe('S8');
    expect(stored.status).toBe('created');
    expect(stored.dueMin).toBe(810);

    const a = s.appeals[0];
    expect(a.status).toBe('upheld-makeup');
    expect(a.decision?.kind).toBe('makeup');
    expect(a.decision?.makeupTaskId).toBe(stored.id);

    await dispatchMakeupTask(s, stored.id, '张调度', 'T3');
    s = await fresh();
    expect(s.makeupTasks[0].status).toBe('dispatched');
    expect(s.makeupTasks[0].vehicleId).toBe('T3');

    await completeMakeupTask(s, stored.id, '孙班长', '两桶厨余已补收，桶点清空');
    s = await fresh();
    expect(s.makeupTasks[0].status).toBe('done');
    expect(s.makeupTasks[0].resultNote).toContain('已补收');
  });
});
