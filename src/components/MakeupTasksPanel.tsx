// 补收执行任务面板：主管裁决“补收”后生成的是独立的新执行任务，可派发、可完成闭环
import React from 'react';
import type { Snapshot } from '../lib/db';
import type { Account } from '../types';
import { fmtMin } from '../types';
import { completeMakeupTask, dispatchMakeupTask } from '../lib/appealActions';

const TASK_BADGE: Record<string, [string, string]> = {
  created: ['待派发', 'badge orange'],
  dispatched: ['已派发/待补收', 'badge blue'],
  done: ['已完成', 'badge green'],
};

export function MakeupTasksPanel({ snap, account, compact }: { snap: Snapshot; account?: Account; compact?: boolean }) {
  const [msg, setMsg] = React.useState('');
  const canExecute = !account || account.role === 'leader' || account.role === 'supervisor' || account.role === 'dispatcher';
  const tasks = snap.makeupTasks.slice().sort((a, b) => b.createdAtMin - a.createdAtMin);

  if (tasks.length === 0) {
    return compact ? <div className="muted small">暂无补收任务；主管在申诉单中选择“补收”后，会在此生成新的执行任务。</div> : null;
  }

  return (
    <div className={compact ? '' : 'panel'}>
      {!compact && <h3>补收执行任务（裁决“补收”必须新建）</h3>}
      {msg && <div className="demo-msg">{msg}</div>}
      {tasks.map((t) => {
        const [text, cls] = TASK_BADGE[t.status];
        return (
          <div key={t.id} className={`makeup-task ${t.status === 'done' ? 'done' : ''}`}>
            <div className="veh-head">
              <b className="mono">{t.id}</b>
              <span className={cls}>{text}</span>
              <span className="tag">来源申诉 {t.appealId}</span>
              <span className="muted small">{t.stationId} {t.stationName} · {t.address} · 住户 {t.residentName}</span>
            </div>
            <div className="small" style={{ lineHeight: 1.6 }}>
              <div>责任班组：<b>{t.assigneeTeam}</b>{t.vehicleId ? ` · 车辆 ${t.vehicleId}` : ''}；限 <b className="mono">{fmtMin(t.dueMin)}</b> 前补收</div>
              <div className="muted">裁决依据：{t.reason}</div>
              <div className="tiny muted">生成于 {fmtMin(t.createdAtMin)}（{t.createdBy}）{t.dispatchedAtMin != null ? ` · 派发于 ${fmtMin(t.dispatchedAtMin)}` : ''}{t.doneAtMin != null ? ` · 完成于 ${fmtMin(t.doneAtMin)}` : ''}</div>
              {t.resultNote && <div className="ok">结果：{t.resultNote}</div>}
            </div>
            {canExecute && t.status !== 'done' && (
              <div className="btn-row" style={{ marginTop: 6 }}>
                {t.status === 'created' && (
                  <button className="btn small primary" onClick={async () => {
                    await dispatchMakeupTask(snap, t.id, account?.name ?? '调度', 'T3');
                    setMsg(`${t.id} 已派发至 T3 / ${t.assigneeTeam}`);
                  }}>派发给 T3 班组</button>
                )}
                {t.status === 'dispatched' && (
                  <button className="btn small" onClick={async () => {
                    await completeMakeupTask(snap, t.id, account?.name ?? '班组', '已上门补收两桶厨余，桶点清空并拍照留档');
                    setMsg(`${t.id} 已完成补收`);
                  }}>完成补收并回填结果</button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
