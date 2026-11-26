// 申诉处理页：六类证据可信时序并列 + 两种取证流程（全量卷宗 / 逐项最小申请）
// + 争议点补证往返 + 班组说明 + 主管三选一裁决 + 补收执行任务。
import React from 'react';
import type { Snapshot } from '../lib/db';
import type { Account, Appeal, DisputePoint, EvidenceKind } from '../types';
import { fmtMin } from '../types';
import {
  addTeamNote, decideFalseReport, decideInsufficient, decideMakeup,
  leaderProvideMaterial, pullFullDossier, requestDisputeEvidence,
} from '../lib/appealActions';
import {
  anomaliesOf, assessAppeal, DECISION_META, DISPUTE_CATALOG, disputeLabel,
  fullDossierConclusion, fullDossierPrivacy, minimalFlowConclusion,
  minimalPrivacyExposed, ROUTE_NEIGHBORS, timelineOf,
} from '../lib/appeals';
import { EventLogPanel } from './Shared';
import { MakeupTasksPanel } from './MakeupTasksPanel';

const KIND_LABEL: Record<EvidenceKind, string> = {
  appointment: '预约',
  routeVersion: '线路版本',
  scan: '扫码',
  weigh: '称重',
  location: '位置',
  photo: '照片',
  statement: '班组说明',
  supplement: '补证',
};

const APPEAL_STATUS: Record<Appeal['status'], [string, string]> = {
  open: ['待复核', 'badge gray'],
  'evidence-gathering': ['取证/说明中', 'badge blue'],
  'needs-more-evidence': ['证据不足 · 待补证（未驳回）', 'badge amber'],
  'upheld-makeup': ['已裁决 · 补收', 'badge orange'],
  'false-report': ['已结案 · 误报', 'badge green'],
};

const DP_STATUS: Record<DisputePoint['status'], [string, string]> = {
  'not-requested': ['未申请', 'badge gray'],
  requested: ['已申请 · 待班组提交', 'badge blue'],
  provided: ['已闭合', 'badge green'],
  'still-missing': ['仍缺一项 · 需再往返', 'badge amber'],
};

const DOT_COLOR: Partial<Record<EvidenceKind, string>> = {
  appointment: '#2563eb', routeVersion: '#4338ca', scan: '#0891b2',
  weigh: '#ca8a04', location: '#16a34a', photo: '#db2777',
  statement: '#7c3aed', supplement: '#64748b',
};

function isAnomalyFlags(flags: string[]): boolean {
  return flags.some((f) => f.includes('早于') || f.includes('晚到') || f.includes('冲突') || f.includes('不可采信') || f.includes('≠'));
}

export function AppealView({ snap, account }: { snap: Snapshot; account: Account }) {
  const appeal = snap.appeals[0];
  const [noteText, setNoteText] = React.useState('');
  const [admitMiss, setAdmitMiss] = React.useState(false);
  const [rationale, setRationale] = React.useState('');
  const [dueMin, setDueMin] = React.useState('810');
  const [ack, setAck] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);

  if (!appeal) {
    return (
      <div className="layout single">
        <div className="panel">
          <h3>居民申诉复核</h3>
          <p className="muted">未找到申诉卷宗。可在调度员面板“重置并重放”以写入 S8 申诉场景。</p>
        </div>
      </div>
    );
  }

  const isCs = account.role === 'cs';
  const isLeader = account.role === 'leader';
  const isSupervisor = account.role === 'supervisor';

  const assessment = assessAppeal(appeal);
  const anomalies = anomaliesOf(appeal);
  const full = fullDossierConclusion(appeal);
  const minimal = minimalFlowConclusion(appeal);
  const privacy = fullDossierPrivacy(appeal);
  const minimalPii = minimalPrivacyExposed(appeal);
  const timeline = timelineOf(appeal);
  const [statusText, statusCls] = APPEAL_STATUS[appeal.status];
  const finalClosed = appeal.status === 'upheld-makeup' || appeal.status === 'false-report';
  const systemInsufficient = assessment.recommendation === 'insufficient';

  const flash = (text: string, ok = true) => setMsg({ ok, text });

  const run = async (fn: () => Promise<unknown>, okText?: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fn();
      if (okText) flash(okText);
      else if (typeof r === 'object' && r && 'id' in (r as any)) flash(`已生成 ${(r as any).id}`);
    } catch (e) {
      flash(e instanceof Error ? e.message : String(e), false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="layout single">
      {msg && <div className={`demo-msg ${msg.ok ? '' : 'bad'}`} style={msg.ok ? {} : { background: '#fef2f2', borderColor: '#fca5a5' }}>{msg.text}</div>}

      {/* 申诉头 + 系统证据评估 */}
      <div className="panel">
        <div className="appeal-head">
          <h3 style={{ margin: 0 }}>居民申诉复核 · {appeal.code}</h3>
          <span className={statusCls}>{statusText}</span>
          <span className="tag">{appeal.stationId} {appeal.stationName}</span>
          <div className="appeal-meta" style={{ flexBasis: '100%' }}>
            <div>申诉居民：<b>{appeal.residentName}</b>（{appeal.residentPhone}）</div>
            <div>地址：<b>{appeal.address}</b></div>
            <div>预约时段：<b className="mono">{appeal.slotText}</b></div>
            <div>接诉：<b className="mono">{fmtMin(appeal.receivedAtMin)}</b></div>
            <div>责任：<b>{appeal.teamName}</b> / {appeal.vehicleId} {appeal.driverName}</div>
          </div>
          <div className="claim">📣 <b>申诉原话：</b>“{appeal.claim}”</div>
        </div>

        <div className={`assess-banner ${assessment.recommendation}`} style={{ marginTop: 12 }}>
          <div>系统证据评估建议：
            <span className="rec">
              {assessment.recommendation === 'makeup' && '建议补收（班组已确认漏收）'}
              {assessment.recommendation === 'false-report' && '已有直接完成凭证，可支持认定误报'}
              {assessment.recommendation === 'insufficient' && '证据不足 / 继续补证'}
            </span>
          </div>
          <div style={{ marginTop: 4 }}>{assessment.reason}</div>
          {assessment.pendingItems.length > 0 && (
            <div style={{ marginTop: 6 }}><b>待补：</b>{assessment.pendingItems.length} 项 —— {assessment.pendingItems.slice(0, 3).join('；')}{assessment.pendingItems.length > 3 ? ' …' : ''}</div>
          )}
          <div className="no-auto-reject">⚠ 证据不足时系统只给建议并挂起，绝不会自动按“误报/驳回”结案；最终结论须主管本人裁决。</div>
        </div>
      </div>

      {/* 可信时序 */}
      <div className="panel">
        <h3>可信时序并列（预约 · 线路版本 · 扫码 · 称重 · 位置 · 照片）</h3>
        <p className="muted small" style={{ marginTop: 0 }}>
          左侧为证据所述事件/设备时间；“收录”为进入系统的时间。按事件时间排序，错时项红框标出。
          {anomalies.photoEarlyMin != null && <> 照片比预约开始早 <b className="bad">{anomalies.photoEarlyMin}</b> 分钟；</>}
          {anomalies.scanLateMin != null && <> 离线扫码晚到 <b className="bad">{anomalies.scanLateMin}</b> 分钟；</>}
          {anomalies.roadPassOnly && <> 位置证据仅为<b className="bad">道路经过</b>。</>}
        </p>
        <ol className="timeline">
          {timeline.map((e) => {
            const shown = e.eventMin ?? e.recordedMin ?? 0;
            const hasTwoTimes = e.eventMin != null && e.recordedMin != null && e.eventMin !== e.recordedMin;
            const anomaly = e.strength === 'unreliable' || isAnomalyFlags(e.flags);
            return (
              <li key={e.id} className="tl-item">
                <div className="tl-time">{fmtMin(shown)}</div>
                <span className="tl-dot" style={{ background: DOT_COLOR[e.kind] ?? '#94a3b8' }} />
                <div className={`tl-body ${anomaly ? 'anomaly' : ''} ${!e.seeded ? 'supplement' : ''}`}>
                  <div className="tl-title">
                    <span className={`ekind ${e.kind}`}>{KIND_LABEL[e.kind]}</span>
                    {e.title}
                    {e.routeVersionId && <span className="tag mono small">{e.routeVersionId}</span>}
                    {!e.seeded && <span className="badge purple">补证</span>}
                  </div>
                  <div className="tl-detail">{e.detail}</div>
                  {e.flags.length > 0 && (
                    <div className="tl-flags">
                      {e.flags.map((f) => <span key={f} className={`flag-pill ${f.includes('可信') || f.includes('闭合') ? 'ok' : ''}`}>{f}</span>)}
                    </div>
                  )}
                  <div className="tl-sub">
                    来源：{e.source}
                    {hasTwoTimes && <> · 事件/设备 <span className="mono">{fmtMin(e.eventMin!)}</span> ／ 收录 <span className="mono">{fmtMin(e.recordedMin!)}</span></>}
                    {!e.eventMin && e.recordedMin != null && <> · 收录时间 <span className="mono">{fmtMin(e.recordedMin)}</span></>}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </div>

      {/* 两种取证流程对照 */}
      <div className="panel">
        <h3>两种取证流程：能形成什么结论 · 隐私代价</h3>
        <div className="flow-grid">
          {/* 全量卷宗 */}
          <div className="flow-card full">
            <h4>流程一 · 一次性调出该线路所有材料</h4>
            <div className="flow-pros-cons">
              ✅ 一次调齐、复核快，可交叉核对全程轨迹/称重；<br />
              ❌ 越权暴露同线 <b>{privacy.unrelatedHouseholds} 户无关住户</b> 与 <b>{privacy.unrelatedStations.length} 个无关站点</b> 的姓名、电话、门牌、照片等 <b>{privacy.piiMaterialCount} 份</b>个人信息材料。
            </div>
            <div className="btn-row">
              <button className="btn small primary" disabled={busy || appeal.fullDossierPulled || !isCs}
                title={!isCs ? '由客服发起调卷' : ''}
                onClick={() => run(() => pullFullDossier(snap, appeal.id, account.name), '已一次性调出 T3 线路全部材料，并记录隐私暴露范围')}>
                {appeal.fullDossierPulled ? '✓ 已全量调卷' : '一次性调出 T3 线路所有材料'}
              </button>
              {!isCs && <span className="muted tiny">（客服操作）</span>}
            </div>
            {appeal.fullDossierPulled && (
              <>
                <div className="privacy-box bad">
                  🔴 本次全量调卷暴露 {privacy.piiMaterialCount} 份含第三方 PII 的材料，波及：
                  <div style={{ marginTop: 4 }}>
                    {ROUTE_NEIGHBORS.map((n) => (
                      <div key={n.stationId}>· <b>{n.stationId}</b> {n.resident}：{n.info}</div>
                    ))}
                  </div>
                </div>
                <details className="flow-conclusion" style={{ marginTop: 8 }}>
                  <summary style={{ cursor: 'pointer', fontWeight: 600 }}>查看本次一次性调出的全部卷宗材料（{appeal.evidence.filter((e) => e.dossierOnly).length} 份全量/第三方材料）</summary>
                  {appeal.evidence.filter((e) => e.dossierOnly).map((e) => (
                    <div key={e.id} style={{ borderTop: '1px dashed #cbd5e1', paddingTop: 6, marginTop: 6 }}>
                      <div className="tl-title"><span className={`ekind ${e.kind}`}>{KIND_LABEL[e.kind]}</span>{e.title}</div>
                      <div className="tl-detail">{e.detail}</div>
                    </div>
                  ))}
                </details>
                <div className="flow-conclusion">
                  <b>{full.headline}</b>
                  <ul>{full.established.map((x, i) => <li key={i}>{x}</li>)}</ul>
                  <b>仍需补证：</b>
                  <ul>{full.stillMissing.map((x, i) => <li key={i}>{x}</li>)}</ul>
                  <div>{full.conclusion}</div>
                </div>
              </>
            )}
          </div>

          {/* 逐项最小申请 */}
          <div className="flow-card minimal">
            <h4>流程二 · 按争议点逐项申请最小证据</h4>
            <div className="flow-pros-cons">
              ✅ 每项只取闭合该争议所需的最小材料，仅限 S8，第三方 PII 暴露 <b>{minimalPii}</b>；<br />
              ❌ 一次往往要不全，扫码/照片的“签名/EXIF”之后还缺“时钟校准”，会发生 <b>{minimal.secondRounds}</b> 项再往返。
            </div>
            <div className="privacy-box good" style={{ marginTop: 8 }}>
              🟢 已发起 <b>{minimal.requests}</b> 次最小调取，其中 <b>{minimal.secondRounds}</b> 个争议点因缺一项二次往返；累计第三方 PII 暴露 <b>{minimalPii}</b>。
            </div>
            <div className="flow-conclusion">
              <b>{minimal.headline}</b>
              {minimal.established.length > 0 && (
                <><b>已能认定：</b><ul>{minimal.established.map((x, i) => <li key={i}>{x}</li>)}</ul></>
              )}
              {minimal.stillMissing.length > 0 && (
                <><b>尚缺/进行中：</b><ul>{minimal.stillMissing.map((x, i) => <li key={i}>{x}</li>)}</ul></>
              )}
              <div>{minimal.conclusion}</div>
            </div>
            <div className="muted tiny" style={{ marginTop: 6 }}>具体申请/补传操作在下方“争议点逐项工作台”。</div>
          </div>
        </div>
      </div>

      {/* 争议点工作台 */}
      <div className="panel">
        <h3>争议点逐项工作台（最小证据 · 缺项再往返）</h3>
        {appeal.disputes.map((dp) => {
          const cat = DISPUTE_CATALOG[dp.key];
          const [dText, dCls] = DP_STATUS[dp.status];
          return (
            <div key={dp.id} className={`dispute dp-${dp.status}`}>
              <div className="dispute-head">
                <span className="ekind routeVersion">{disputeLabel(dp.key)}</span>
                <span className="dispute-q">{dp.question}</span>
                <span className={dCls}>{dText}</span>
              </div>
              <div className="dispute-ask">🎯 <b>最小证据项：</b>{dp.minimalAsk}</div>
              <div className="muted small">初始错时证据判断：{cat.initialFinding}</div>
              {dp.finding && <div className="dispute-finding">✅ {dp.finding}</div>}
              {dp.status === 'still-missing' && dp.missing && <div className="dispute-missing">⛔ 还缺这一项：{dp.missing}</div>}
              <div className="btn-row" style={{ marginTop: 6 }}>
                {isCs && (dp.status === 'not-requested' || dp.status === 'still-missing') && (
                  <button className="btn small primary" disabled={busy}
                    onClick={() => run(() => requestDisputeEvidence(snap, appeal.id, dp.id, account.name),
                      dp.status === 'still-missing' ? '已就缺失项再次发起最小申请（第二次往返）' : '已发起最小证据申请，等待班组提交')}>
                    {dp.status === 'still-missing' ? '申请缺失项（再往返一次）' : '申请该最小证据'}
                  </button>
                )}
                {isLeader && dp.status === 'requested' && (
                  <button className="btn small primary" disabled={busy}
                    onClick={() => run(() => leaderProvideMaterial(snap, appeal.id, dp.id, account.name), '班组材料已提交')}>
                    班组提交当前申请材料（模拟调取/上传）
                  </button>
                )}
                {dp.status === 'requested' && !isLeader && (
                  <span className="muted tiny">已申请，等待班组长（leader/lead123）提交材料。</span>
                )}
                {!isCs && (dp.status === 'not-requested' || dp.status === 'still-missing') && (
                  <span className="muted tiny">由客服（service/svc123）发起申请。</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* 班组说明 + 访问留痕 */}
      <div className="flow-grid">
        <div className="panel" style={{ margin: 0 }}>
          <h3>班组补充说明</h3>
          {appeal.teamNotes.length === 0 && <div className="muted small">暂无班组说明。</div>}
          {appeal.teamNotes.map((n) => (
            <div key={n.id} className="note-item">
              <div className="meta">{n.author}（{n.team}）· <span className="mono">{fmtMin(n.atMin)}</span>{n.admitsMiss && <span className="admit-pill">确认漏收</span>}</div>
              <div>{n.text}</div>
            </div>
          ))}
          {isLeader ? (
            <>
              <textarea className="input" rows={3} placeholder="班组补充说明：当天现场情况、PDA/摄像头时钟、是否漏收……"
                value={noteText} onChange={(e) => setNoteText(e.target.value)} />
              <label className="switch" style={{ marginTop: 6 }}>
                <input type="checkbox" checked={admitMiss} onChange={(e) => setAdmitMiss(e.target.checked)} />
                班组确认当日确实漏收 S8（勾选后系统建议转为“补收”）
              </label>
              <div className="btn-row">
                <button className="btn primary" disabled={busy || !noteText.trim()}
                  onClick={() => run(async () => {
                    await addTeamNote(snap, appeal.id, { author: account.name, team: appeal.teamName, text: noteText, admitsMiss: admitMiss });
                    setNoteText(''); setAdmitMiss(false);
                  }, '班组说明已记录')}>
                  提交补充说明
                </button>
                <button className="btn ghost" disabled={busy}
                  onClick={() => { setNoteText('10:12 确实进了 S8 后院停留作业，PDA 和摄像头时钟当天都不准；现场两桶厨余当时装车了，但称重没绑上 S8。以平台核查为准。'); }}>
                  填入示例说明
                </button>
              </div>
            </>
          ) : (
            <div className="role-hint">当前角色不可代班组填写；请退出后使用班组长账号 <b>leader / lead123</b> 登录补充说明。</div>
          )}
        </div>

        <div className="panel" style={{ margin: 0 }}>
          <h3>取证访问留痕（最小必要审计）</h3>
          <table className="tbl small">
            <thead><tr><th>时刻</th><th>流程</th><th>操作人</th><th>范围</th><th>第三方PII</th></tr></thead>
            <tbody>
              {appeal.accessRecords.slice().reverse().map((r) => (
                <tr key={r.id}>
                  <td className="mono">{fmtMin(r.atMin)}</td>
                  <td>{r.mode === 'full-dossier' ? <span className="badge red">全量卷宗</span> : <span className="badge green">最小申请</span>}{r.stage === 'provide' && <span className="tag tiny">提交</span>}</td>
                  <td>{r.actor}</td>
                  <td className="small">{r.note}</td>
                  <td>{r.thirdPartyPiiCount > 0 ? <b className="bad">{r.thirdPartyPiiCount} 份</b> : <b className="ok">0</b>}</td>
                </tr>
              ))}
              {appeal.accessRecords.length === 0 && <tr><td colSpan={5} className="muted">尚未发生证据调取。</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {/* 主管裁决 */}
      <div className="panel">
        <h3>主管裁决（补收 / 误报 / 证据不足）</h3>
        {appeal.decision && (
          <div className={`assess-banner ${appeal.decision.kind}`} style={{ marginBottom: 10 }}>
            已有裁决：<b>{DECISION_META[appeal.decision.kind].label}</b> · {appeal.decision.supervisor} · <span className="mono">{fmtMin(appeal.decision.atMin)}</span>
            <div>{appeal.decision.rationale}</div>
            {appeal.decision.makeupTaskId && <div>已生成补收执行任务 <b className="mono">{appeal.decision.makeupTaskId}</b>（见下方）。</div>}
          </div>
        )}

        {finalClosed ? (
          <div className="role-hint">该申诉已终局结案。可在调度员面板“重置并重放”后重新演练。</div>
        ) : isSupervisor ? (
          <div className="decision-bar">
            <textarea className="input" rows={2} placeholder="主管书面裁决理由（必填，计入审计）……" value={rationale} onChange={(e) => setRationale(e.target.value)} />
            <div className="btn-row" style={{ marginTop: 6 }}>
              <label className="small">补收时限：
                <select value={dueMin} onChange={(e) => setDueMin(e.target.value)} style={{ marginLeft: 6 }}>
                  <option value="810">今日 13:30</option>
                  <option value="840">今日 14:00</option>
                  <option value="870">今日 14:30</option>
                  <option value="900">今日 15:00</option>
                </select>
              </label>
            </div>
            {systemInsufficient && (
              <label className="ack-row">
                <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
                <span>我已知悉系统评估仍为“证据不足/存在未闭合矛盾”，仍以主管判断认定“误报”，并对该结论书面担责。（不勾选无法作出误报裁决；系统不会自动驳回）</span>
              </label>
            )}
            <div className="decision-actions">
              <button className="decision-btn" disabled={busy || !rationale.trim()}
                onClick={() => run(() => decideMakeup(snap, appeal.id, {
                  supervisor: account.name, rationale, dueMin: Number(dueMin),
                }), '')}>
                <b style={{ color: '#c2410c' }}>① 补收</b>
                <p>申诉成立/服务补救。<b>必定生成一张新的补收执行任务</b>，派发班组上门并回填结果。</p>
              </button>
              <button className="decision-btn" disabled={busy || !rationale.trim() || (systemInsufficient && !ack)}
                onClick={() => run(() => decideFalseReport(snap, appeal.id, {
                  supervisor: account.name, rationale, systemInsufficient, acknowledgedInsufficient: ack,
                }), '已裁决为误报并结案')}>
                <b style={{ color: '#15803d' }}>② 误报</b>
                <p>认定当日已清走、申诉不成立。证据不足时须勾选担责确认，不能由系统自动作出。</p>
              </button>
              <button className="decision-btn" disabled={busy || !rationale.trim()}
                onClick={() => run(() => decideInsufficient(snap, appeal.id, { supervisor: account.name, rationale }),
                  '已判定证据不足：挂起并保留补证清单，未驳回居民')}>
                <b style={{ color: '#475569' }}>③ 证据不足</b>
                <p>挂起案件、列出补证清单继续核查；<b>不自动驳回</b>，补齐后可再次裁决。</p>
              </button>
            </div>
          </div>
        ) : (
          <div className="role-hint">裁决仅主管可操作；请退出后使用主管账号 <b>supervisor / sup123</b> 登录。班组长可用 leader/lead123 补说明，客服 service/svc123 发起取证。</div>
        )}
      </div>

      {/* 补收执行任务 */}
      <div className="panel">
        <h3>补收执行任务台账</h3>
        <MakeupTasksPanel snap={snap} account={account} compact />
      </div>

      <EventLogPanel events={snap.events} />
    </div>
  );
}
