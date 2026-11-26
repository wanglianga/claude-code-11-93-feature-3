// UI 渲染冒烟（node + renderToStaticMarkup，无需 jsdom）：
// 确保 AppealView / CsView 在初始、走完两种取证流程、各裁决状态下都能渲染而不抛错。
import 'fake-indexeddb/auto';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadSnapshot } from '../lib/db';
import { resetDemo } from '../lib/actions';
import { ACCOUNTS } from '../lib/seed';
import { AppealView } from '../components/AppealView';
import { CsView } from '../components/CsView';
import {
  addTeamNote, decideInsufficient, decideMakeup, leaderProvideMaterial,
  pullFullDossier, requestDisputeEvidence,
} from '../lib/appealActions';
import type { Account } from '../types';

const acc = (role: Account['role']): Account => ACCOUNTS.find((a) => a.role === role)!;

describe('申诉页渲染冒烟', () => {
  beforeEach(async () => {
    await resetDemo();
  });

  it('三种角色在初始状态都能渲染 S8 时序与流程页', async () => {
    const s = await loadSnapshot();
    for (const role of ['cs', 'leader', 'supervisor'] as const) {
      const html = renderToStaticMarkup(React.createElement(AppealView, { snap: s, account: acc(role) }));
      expect(html).toContain('可信时序');
      expect(html).toContain('AP-20261126-08');
      expect(html).toContain('一次性调出该线路所有材料');
      expect(html).toContain('按争议点逐项申请最小证据');
    }
    // 客服工作台（含页签）也能渲染
    const csHtml = renderToStaticMarkup(React.createElement(CsView, { snap: s, account: acc('cs') }));
    expect(csHtml).toContain('居民申诉复核');
  });

  it('全量调卷 + 逐项往返 + 班组说明 + 证据不足/补收各状态均可渲染', async () => {
    let s = await loadSnapshot();
    const id = s.appeals[0].id;

    await pullFullDossier(s, id, '陈客服');
    s = await loadSnapshot();
    let html = renderToStaticMarkup(React.createElement(AppealView, { snap: s, account: acc('cs') }));
    expect(html).toContain('郑德海'); // 全量隐私暴露名单
    expect(html).toContain('本次全量调卷暴露');

    // 走完六个争议点（version 已闭合）
    for (const key of ['identity', 'arrival', 'scanTiming', 'weigh', 'photoTiming'] as const) {
      await requestDisputeEvidence(s, id, `DP-${key}`, '陈客服');
      s = await loadSnapshot();
      await leaderProvideMaterial(s, id, `DP-${key}`, '孙班长');
      s = await loadSnapshot();
      const dp = s.appeals[0].disputes.find((d) => d.key === key)!;
      if (dp.status === 'still-missing') {
        await requestDisputeEvidence(s, id, dp.id, '陈客服');
        s = await loadSnapshot();
        await leaderProvideMaterial(s, id, dp.id, '孙班长');
        s = await loadSnapshot();
      }
    }
    await addTeamNote(s, id, { author: '孙班长', team: '槐荫清运三班', text: '现场确实停留过，时钟不准。' });
    s = await loadSnapshot();
    html = renderToStaticMarkup(React.createElement(AppealView, { snap: s, account: acc('supervisor') }));
    expect(html).toContain('六个争议点已逐项闭合');

    // 证据不足状态渲染
    await decideInsufficient(s, id, { supervisor: '周主管', rationale: '仍缺直接凭证' });
    s = await loadSnapshot();
    html = renderToStaticMarkup(React.createElement(AppealView, { snap: s, account: acc('supervisor') }));
    expect(html).toContain('证据不足 · 待补证');

    // 补收会新建任务；用一个新申诉状态较难，这里直接对同一单改走补收前先重置，验证补收台账渲染
    await resetDemo();
    s = await loadSnapshot();
    const id2 = s.appeals[0].id;
    const task = await decideMakeup(s, id2, { supervisor: '周主管', rationale: '安排补收', dueMin: 810 });
    s = await loadSnapshot();
    html = renderToStaticMarkup(React.createElement(AppealView, { snap: s, account: acc('leader') }));
    expect(html).toContain(task.id);
    expect(html).toContain('补收执行任务');
  });
});
