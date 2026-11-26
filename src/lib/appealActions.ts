// 申诉复核动作层：全量调卷 / 逐项最小申请 / 班组说明补证 / 主管三选一裁决 / 补收任务闭环
// 所有写操作：改快照对象 → 写 IndexedDB → 事件日志 → bus 广播刷新。
import type {
  Appeal, EvidenceAccessRecord, EvidenceItem, MakeupTask, TeamNote,
} from '../types';
import { getDb, type Snapshot } from './db';
import { bus } from './actions';
import { DISPUTE_CATALOG, disputeLabel } from './appeals';

function emitChange() {
  bus.dispatchEvent(new Event('change'));
}

async function log(db: any, tsMin: number, actor: string, type: string, message: string) {
  await db.add('events', { tsMin, actor, type, message });
}

function getAppeal(snap: Snapshot, appealId: string): Appeal {
  const a = snap.appeals.find((x) => x.id === appealId);
  if (!a) throw new Error(`申诉单 ${appealId} 不存在`);
  return a;
}

/** 复核台自有时间轴：固定从 12:00 起，每次操作 +1 分钟，保证晚于上午的作业证据且顺序确定。 */
function nextReviewMin(appeal: Appeal): number {
  let m = 720;
  for (const r of appeal.accessRecords) m = Math.max(m, r.atMin);
  for (const n of appeal.teamNotes) m = Math.max(m, n.atMin);
  if (appeal.decision) m = Math.max(m, appeal.decision.atMin);
  for (const d of appeal.disputes) {
    if (d.requestedAtMin != null) m = Math.max(m, d.requestedAtMin);
    if (d.providedAtMin != null) m = Math.max(m, d.providedAtMin);
  }
  return m + 1;
}

let seq = 0;
function nextId(prefix: string): string {
  seq += 1;
  return `${prefix}-${seq}`;
}

function touchGathering(appeal: Appeal) {
  if (appeal.status === 'open') appeal.status = 'evidence-gathering';
}

// ---------- 流程一：一次性全量调卷 ----------

export async function pullFullDossier(snap: Snapshot, appealId: string, actor: string): Promise<void> {
  const db = await getDb();
  const appeal = getAppeal(snap, appealId);
  if (appeal.fullDossierPulled) return;

  const t = nextReviewMin(appeal);
  const piiCount = appeal.evidence.filter((e) => e.containsThirdPartyPii).length;
  const record: EvidenceAccessRecord = {
    id: nextId('AR-FULL'),
    appealId,
    mode: 'full-dossier',
    atMin: t,
    actor,
    scopeEvidenceIds: appeal.evidence.map((e) => e.id),
    thirdPartyPiiCount: piiCount,
    stage: 'request',
    note: `一次性调出 T3 槐荫线当日全部材料（含 S5–S9 所有住户/站点、全日轨迹与称重台账）；其中 ${piiCount} 份含无关第三方个人信息。`,
  };
  appeal.accessRecords.push(record);
  appeal.fullDossierPulled = true;
  appeal.fullDossierPulledAtMin = t;
  touchGathering(appeal);

  await db.put('appeals', appeal);
  await log(db, t, actor, 'appeal-dossier',
    `${appeal.code} 全量调卷：调出 T3 线路所有材料，暴露 ${piiCount} 份无关住户/站点 PII 材料（隐私范围大）`);
  emitChange();
}

// ---------- 流程二：按争议点逐项申请最小证据 ----------

export async function requestDisputeEvidence(
  snap: Snapshot, appealId: string, disputeId: string, actor: string,
): Promise<void> {
  const db = await getDb();
  const appeal = getAppeal(snap, appealId);
  const dp = appeal.disputes.find((d) => d.id === disputeId);
  if (!dp) throw new Error(`争议点 ${disputeId} 不存在`);
  if (dp.status !== 'not-requested' && dp.status !== 'still-missing') return;

  const t = nextReviewMin(appeal);
  const isSecondRound = dp.status === 'still-missing';
  const ask = isSecondRound && dp.missing ? dp.missing : dp.minimalAsk;
  dp.status = 'requested';
  if (dp.requestedAtMin == null) dp.requestedAtMin = t;

  const record: EvidenceAccessRecord = {
    id: nextId('AR-MIN'),
    appealId,
    mode: 'minimal-by-dispute',
    atMin: t,
    actor,
    disputeId: dp.id,
    scopeEvidenceIds: dp.evidenceIds.slice(),
    thirdPartyPiiCount: 0, // 最小范围只取 S8/该争议点，不含第三方 PII
    stage: 'request',
    note: `${isSecondRound ? '因缺项再次申请（往返）' : '首次申请'}「${disputeLabel(dp.key)}」：${ask}`,
  };
  appeal.accessRecords.push(record);
  touchGathering(appeal);

  await db.put('appeals', appeal);
  await log(db, t, actor, 'appeal-request',
    `${appeal.code} 就「${disputeLabel(dp.key)}」${isSecondRound ? '再次' : ''}申请最小证据：${ask}（仅 S8 范围，PII 暴露 0）`);
  emitChange();
}

/**
 * 班组长按当前申请提交材料（演示用“模拟班组调取/上传”）。
 * 第一次提交目录中的 first；若 first 标注仍缺一项，则进入 still-missing，
 * 客服需再发起一次申请（往返）；第二次提交 second 后闭合争议点。
 */
export async function leaderProvideMaterial(
  snap: Snapshot, appealId: string, disputeId: string, actor: string,
): Promise<void> {
  const db = await getDb();
  const appeal = getAppeal(snap, appealId);
  const dp = appeal.disputes.find((d) => d.id === disputeId);
  if (!dp) throw new Error(`争议点 ${disputeId} 不存在`);
  if (dp.status !== 'requested') return;

  const cat = DISPUTE_CATALOG[dp.key];
  const suppliedCount = appeal.evidence.filter((e) => e.disputeId === dp.id).length;
  const tpl = suppliedCount === 0 ? cat.first : cat.second;
  if (!tpl) return;

  const t = nextReviewMin(appeal);
  const item: EvidenceItem = {
    id: nextId('EV-SUP'),
    appealId,
    disputeId: dp.id,
    kind: tpl.kind,
    title: tpl.title,
    detail: tpl.detail,
    source: `班组/平台补证 · ${actor}`,
    recordedMin: t,
    stationId: 'S8',
    strength: tpl.strength,
    provesCompletion: tpl.provesCompletion,
    flags: tpl.flags ?? [],
    seeded: false,
  };
  appeal.evidence.push(item);
  dp.evidenceIds.push(item.id);

  const hasFollowUp = suppliedCount === 0 && !!tpl.leavesMissing && !!cat.second;
  if (hasFollowUp) {
    dp.status = 'still-missing';
    dp.missing = tpl.leavesMissing;
    dp.finding = tpl.finding;
  } else {
    dp.status = 'provided';
    dp.missing = undefined;
    dp.finding = tpl.finding;
    dp.providedAtMin = t;
  }

  const record: EvidenceAccessRecord = {
    id: nextId('AR-PROVIDE'),
    appealId,
    mode: 'minimal-by-dispute',
    atMin: t,
    actor,
    disputeId: dp.id,
    scopeEvidenceIds: [item.id],
    thirdPartyPiiCount: 0,
    stage: 'provide',
    note: `班组就「${disputeLabel(dp.key)}」提交：${tpl.title}`,
  };
  appeal.accessRecords.push(record);

  await db.put('appeals', appeal);
  await log(db, t, actor, 'appeal-evidence',
    `${appeal.code} 班组补交「${disputeLabel(dp.key)}」材料：${tpl.title}${hasFollowUp ? `；仍缺：${tpl.leavesMissing}（需再往返）` : '；该争议点闭合'}`);
  emitChange();
}

// ---------- 班组补充说明 ----------

export async function addTeamNote(
  snap: Snapshot,
  appealId: string,
  input: { author: string; team: string; text: string; admitsMiss?: boolean },
): Promise<void> {
  const db = await getDb();
  const appeal = getAppeal(snap, appealId);
  const text = input.text.trim();
  if (!text) throw new Error('说明内容不能为空');

  const t = nextReviewMin(appeal);
  const note: TeamNote = {
    id: nextId('TN'),
    appealId,
    atMin: t,
    author: input.author,
    team: input.team,
    text,
    admitsMiss: input.admitsMiss,
  };
  appeal.teamNotes.push(note);
  touchGathering(appeal);

  await db.put('appeals', appeal);
  await log(db, t, input.author, 'appeal-note',
    `${appeal.code} 班组补充说明${input.admitsMiss ? '（确认当日漏收）' : ''}：${text}`);
  emitChange();
}

// ---------- 主管裁决 ----------

function requireRationale(rationale: string) {
  if (!rationale || !rationale.trim()) throw new Error('主管裁决必须填写书面理由');
}

/** 裁决一：补收 —— 强制生成一张新的补收执行任务（独立流转）。 */
export async function decideMakeup(
  snap: Snapshot,
  appealId: string,
  input: { supervisor: string; rationale: string; dueMin: number; assigneeTeam?: string; vehicleId?: string },
): Promise<MakeupTask> {
  const db = await getDb();
  const appeal = getAppeal(snap, appealId);
  requireRationale(input.rationale);

  const t = nextReviewMin(appeal);
  const seqNo = snap.makeupTasks.length + 1;
  const task: MakeupTask = {
    id: `MT-${appeal.stationId}-${String(seqNo).padStart(2, '0')}`,
    appealId,
    stationId: appeal.stationId,
    stationName: appeal.stationName,
    address: appeal.address,
    residentName: appeal.residentName,
    dueMin: input.dueMin,
    reason: input.rationale.trim(),
    assigneeTeam: input.assigneeTeam?.trim() || appeal.teamName,
    vehicleId: input.vehicleId,
    status: 'created',
    createdAtMin: t,
    createdBy: input.supervisor,
  };
  await db.put('makeupTasks', task);

  appeal.decision = {
    kind: 'makeup', atMin: t, supervisor: input.supervisor,
    rationale: input.rationale.trim(), makeupTaskId: task.id,
  };
  appeal.status = 'upheld-makeup';
  await db.put('appeals', appeal);

  await log(db, t, input.supervisor, 'appeal-decision',
    `${appeal.code} 主管裁决【补收】，已生成新的执行任务 ${task.id}（${task.assigneeTeam}，限 ${task.dueMin} 前完成）：${task.reason}`);
  emitChange();
  return task;
}

/** 裁决二：误报 —— 必须显式操作；若系统评估仍证据不足，需要主管勾选担责确认。系统绝不会自动调用本动作。 */
export async function decideFalseReport(
  snap: Snapshot,
  appealId: string,
  input: { supervisor: string; rationale: string; acknowledgedInsufficient?: boolean; systemInsufficient: boolean },
): Promise<void> {
  const db = await getDb();
  const appeal = getAppeal(snap, appealId);
  requireRationale(input.rationale);
  if (input.systemInsufficient && !input.acknowledgedInsufficient) {
    throw new Error('系统评估仍为证据不足；主管如仍要认定误报，必须勾选“已知悉并书面担责”');
  }

  const t = nextReviewMin(appeal);
  appeal.decision = {
    kind: 'false-report', atMin: t, supervisor: input.supervisor, rationale: input.rationale.trim(),
  };
  appeal.status = 'false-report';
  await db.put('appeals', appeal);
  await log(db, t, input.supervisor, 'appeal-decision',
    `${appeal.code} 主管裁决【误报/申诉不成立】${input.systemInsufficient ? '（证据仍有不足，主管书面担责认定）' : ''}：${input.rationale.trim()}`);
  emitChange();
}

/** 裁决三：证据不足 —— 挂起并保留补证清单，明确不是驳回，居民可继续得到补充核查。 */
export async function decideInsufficient(
  snap: Snapshot, appealId: string, input: { supervisor: string; rationale: string },
): Promise<void> {
  const db = await getDb();
  const appeal = getAppeal(snap, appealId);
  requireRationale(input.rationale);

  const t = nextReviewMin(appeal);
  appeal.decision = {
    kind: 'insufficient', atMin: t, supervisor: input.supervisor, rationale: input.rationale.trim(),
  };
  appeal.status = 'needs-more-evidence'; // 关键：保持开放待补证，绝不落到 false-report/驳回
  await db.put('appeals', appeal);
  await log(db, t, input.supervisor, 'appeal-decision',
    `${appeal.code} 主管裁决【证据不足】，挂起并继续补证（不自动驳回）：${input.rationale.trim()}`);
  emitChange();
}

// ---------- 补收执行任务闭环 ----------

export async function dispatchMakeupTask(
  snap: Snapshot, taskId: string, actor: string, vehicleId?: string,
): Promise<void> {
  const db = await getDb();
  const task = snap.makeupTasks.find((x) => x.id === taskId);
  if (!task || task.status !== 'created') return;
  task.status = 'dispatched';
  task.dispatchedAtMin = task.createdAtMin + 1;
  if (vehicleId) task.vehicleId = vehicleId;
  await db.put('makeupTasks', task);
  await log(db, task.dispatchedAtMin, actor, 'makeup-dispatch',
    `补收任务 ${task.id} 已派发${vehicleId ? `至 ${vehicleId}` : ''}（${task.assigneeTeam}）`);
  emitChange();
}

export async function completeMakeupTask(
  snap: Snapshot, taskId: string, actor: string, resultNote: string,
): Promise<void> {
  const db = await getDb();
  const task = snap.makeupTasks.find((x) => x.id === taskId);
  if (!task || task.status === 'done') return;
  task.status = 'done';
  task.doneAtMin = task.dueMin;
  task.resultNote = resultNote.trim() || '已完成补收，桶点清空并拍照留档';
  await db.put('makeupTasks', task);
  await log(db, task.doneAtMin ?? task.createdAtMin, actor, 'makeup-done',
    `补收任务 ${task.id} 已完成：${task.resultNote}`);
  emitChange();
}
