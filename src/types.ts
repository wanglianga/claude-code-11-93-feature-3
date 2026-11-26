// ===================== 领域类型定义 =====================
// 时间统一使用“自当日 00:00 起的分钟数”（如 09:20 = 560）

export type ID = string;
export type Role = 'dispatcher' | 'driver' | 'cs' | 'leader' | 'supervisor';

export interface Account {
  id: ID;
  username: string;
  password: string;
  name: string;
  role: Role;
  vehicleId?: ID; // 司机账号绑定车辆
}

export interface Vehicle {
  id: ID;
  name: string;
  plate: string;
  capacityTon: number;
  loadTon: number;
  heightM: number;
  widthM: number;
  posNodeId: string;
  driverId: string;
  driverName: string;
}

export type StationStatus = 'pending' | 'arrived' | 'scanned' | 'completed' | 'rejected';

export interface Station {
  id: ID;
  name: string;
  nodeId: string;
  estTon: number;          // 估重（吨）——不是实称
  actualTon?: number;      // 实称（吨），称重后才有
  deadlineMin: number;     // 服务截止时刻
  serviceMin: number;      // 到站作业时长（分钟）
  status: StationStatus;
  assignedVehicleId: ID;
  completedBy?: string;
  completedAtMin?: number;
  overflowReported?: boolean;
  rejectReason?: string;
}

export interface Road {
  id: ID;
  group: string;           // 同一物理道路（双向）归为一组，封闭按组生效
  name?: string;
  from: string;
  to: string;
  minutes: number;
  heightLimitM?: number;   // 限高（米）
  widthLimitM?: number;    // 限宽（米）
}

export interface Closure {
  id: ID;
  roadGroup: string;
  label: string;
  fromMin: number;
  toMin: number;
  reason: string;
}

export interface DumpSite {
  id: ID;
  name: string;
  nodeId: string;
  windows: { startMin: number; endMin: number }[]; // 开放时段
  unloadMin: number;                                // 卸载作业时长
}

export interface NodeDef {
  id: string;
  name: string;
  x: number;
  y: number;
  kind: 'depot' | 'station' | 'dump' | 'point';
}

export type NotificationStatus = 'valid' | 'needs-resend' | 'fulfilled' | 'invalid';

export interface NotificationDoc {
  id: ID;
  stationId: ID;
  resident: string;
  slotText: string;             // 居民预约时段文案
  notifiedVehicleId: ID;        // 通知时依据的车辆
  notifiedEtaMin: number;       // 通知时告知的预计到达
  notifiedSeq: number;          // 通知时在该车线路中的序号
  notifiedRouteVersionId: ID;   // 通知依据的线路版本
  status: NotificationStatus;
  resendReasons: string[];      // 需重发的原因
}

export type RouteStrategy = 'initial' | 'insert' | 'global' | 'manual';

export interface RouteVersion {
  id: ID;
  vehicleId: ID;
  versionNo: number;
  stopIds: ID[];                // 该版本下完整的站点顺序（含已完成）
  strategy: RouteStrategy;
  reason: string;
  createdAtMin: number;
  basedOnVersionId?: ID;
}

export type ReceiptAction = 'arrive' | 'scan' | 'weigh' | 'overflow' | 'closure';
export type ReceiptStatus = 'accepted' | 'duplicate' | 'conflict';

export interface Receipt {
  id: ID;                       // 回执凭证号（客户端生成，幂等键）
  credentialId: string;         // 扫码凭证内容（同一二维码重传只计一次）
  stationId?: ID;
  vehicleId: ID;
  routeVersionId: ID;           // 执行人操作时依据的线路版本
  executorId: string;
  executorName: string;
  action: ReceiptAction;
  payload?: string;             // 如称重吨数、说明
  deviceTimeMin: number;        // 设备端发生时间（离线时早于上传时间）
  uploadedAtMin: number;
  status: ReceiptStatus;
  note?: string;
}

export interface EventLog {
  id?: number;
  tsMin: number;
  actor: string;
  type: string;
  message: string;
}

// ===================== 居民申诉复核领域 =====================
// 一个申诉（如 S8“预约时段内没有清走”）把预约、线路版本、扫码、称重、位置、照片
// 六类错时证据按可信时序并列；班组补充说明，主管在 补收 / 误报 / 证据不足 间裁决。

/** 六类核心证据 + 班组说明 + 其他补证 */
export type EvidenceKind =
  | 'appointment'   // 预约（居民预约时段）
  | 'routeVersion'  // 线路版本
  | 'scan'          // 扫码（含离线晚到）
  | 'weigh'         // 称重
  | 'location'      // 位置 / 轨迹（经过道路 ≠ 到站完成）
  | 'photo'         // 照片（拍摄时间 / 上传时间）
  | 'statement'     // 班组说明
  | 'supplement';   // 按争议点补来的其他材料

/** 证据可信级别：决定它能否单独证明“站点已完成” */
export type EvidenceStrength = 'direct' | 'corroborating' | 'circumstantial' | 'unreliable';

export interface EvidenceItem {
  id: ID;
  appealId: ID;
  kind: EvidenceKind;
  title: string;
  detail: string;
  source: string;              // 来源系统/提交人
  /** 事件实际发生时间（分钟）。照片为拍摄时间，扫码为设备时间 */
  eventMin?: number;
  /** 系统收录/上传时间（分钟）；离线材料会明显晚于 eventMin */
  recordedMin?: number;
  /** 关联线路版本（若有） */
  routeVersionId?: ID;
  /** 关联车辆/站点，用于隐私范围判定 */
  vehicleId?: ID;
  stationId?: ID;
  /** 是否包含无关住户/站点的个人信息（全量卷宗隐私暴露用） */
  containsThirdPartyPii?: boolean;
  /** 该证据能否直接证明站点完成 */
  strength: EvidenceStrength;
  /** 是否可直接作为“已清走”的完成凭证（如绑定 S8 的称重/明确清后影像） */
  provesCompletion?: boolean;
  /** 仅存在于全量卷宗、默认不进入六类可信时序（如含大量第三方轨迹的总包） */
  dossierOnly?: boolean;
  /** 预置的错时/瑕疵标记，如“照片时间早于预约开始 20 分钟” */
  flags: string[];
  /** 班组按最小证据申请补交时，对应的争议点 id */
  disputeId?: ID;
  /** 是否为初始卷宗已内置；false 表示后续补证 */
  seeded?: boolean;
}

/** 争议点：逐项申请最小证据的“项” */
export type DisputeKey =
  | 'arrival'      // 是否真的到站/停留，而不只是经过道路
  | 'scanTiming'   // 离线扫码的真实发生时刻与版本
  | 'weigh'        // 是否有对应称重/装载
  | 'photoTiming'  // 照片拍摄时间为何早于预约
  | 'version'      // 当时依据哪个线路版本、S8 是否在列
  | 'identity';    // 扫码/照片是否确为 S8 桶点而非其他站点

export interface DisputePoint {
  id: ID;
  appealId: ID;
  key: DisputeKey;
  question: string;
  /** 认定该争议点所需的“最小证据项”说明 */
  minimalAsk: string;
  /** 最小申请当前状态：未申请 / 已申请待班组提供 / 已补齐 / 仍缺项需再往返 */
  status: 'not-requested' | 'requested' | 'provided' | 'still-missing';
  /** 本次申请实际调取到的证据 id（逐项、最小范围） */
  evidenceIds: ID[];
  /** 缺哪一项（可能导致再一次往返） */
  missing?: string;
  /** 该争议点目前能形成的判断 */
  finding?: string;
  requestedAtMin?: number;
  providedAtMin?: number;
}

/** 取证流程：全量卷宗（快但暴露无关隐私） vs 逐项最小申请（隐私小但可能往返） */
export type EvidenceFlowMode = 'full-dossier' | 'minimal-by-dispute';

export interface EvidenceAccessRecord {
  id: ID;
  appealId: ID;
  mode: EvidenceFlowMode;
  atMin: number;
  actor: string;
  /** 本次调取的证据/材料 id */
  scopeEvidenceIds: ID[];
  /** 本次暴露的第三方（无关住户/站点）信息条目数 */
  thirdPartyPiiCount: number;
  /** 最小申请对应的争议点（全量时为空） */
  disputeId?: ID;
  /** 该条访问是“发起申请”还是“班组提交材料” */
  stage?: 'request' | 'provide';
  note: string;
}

/** 班组补充说明 */
export interface TeamNote {
  id: ID;
  appealId: ID;
  atMin: number;
  author: string;
  team: string;
  text: string;
  /** 班组是否明确确认当日漏收（影响主管可形成的结论） */
  admitsMiss?: boolean;
}

/** 主管裁决结论 */
export type DecisionKind = 'makeup' | 'false-report' | 'insufficient';

export interface SupervisorDecision {
  kind: DecisionKind;
  atMin: number;
  supervisor: string;
  rationale: string;
  /** 补收时生成的新执行任务 id */
  makeupTaskId?: ID;
}

export type AppealStatus =
  | 'open'                 // 待复核
  | 'evidence-gathering'  // 取证/班组说明中
  | 'needs-more-evidence' // 主管判“证据不足”，挂起待补证（不是驳回）
  | 'upheld-makeup'       // 申诉成立，已补收
  | 'false-report';       // 认定误报，结案

export interface Appeal {
  id: ID;
  code: string;               // 申诉单号，如 AP-2026-1126-08
  stationId: ID;              // S8
  stationName: string;
  residentName: string;
  residentPhone: string;
  address: string;
  slotText: string;           // 预约时段文案
  slotStartMin: number;
  slotEndMin: number;
  claim: string;              // 申诉原话
  receivedAtMin: number;
  status: AppealStatus;
  /** 责任班组/车辆，用于班组补充说明与补收任务 */
  teamName: string;
  vehicleId: ID;
  driverName: string;
  evidence: EvidenceItem[];
  disputes: DisputePoint[];
  accessRecords: EvidenceAccessRecord[];
  teamNotes: TeamNote[];
  decision?: SupervisorDecision;
  /** 全量卷宗是否已一次性调取 */
  fullDossierPulled?: boolean;
  fullDossierPulledAtMin?: number;
}

/** 补收执行任务：主管裁决“补收”时必须新建，独立于申诉单流转 */
export type MakeupTaskStatus = 'created' | 'dispatched' | 'done';

export interface MakeupTask {
  id: ID;                     // 新执行任务号 MT-...
  appealId: ID;
  stationId: ID;
  stationName: string;
  address: string;
  residentName: string;
  /** 要求补收的预约/时限 */
  dueMin: number;
  reason: string;
  assigneeTeam: string;
  vehicleId?: ID;
  status: MakeupTaskStatus;
  createdAtMin: number;
  createdBy: string;
  dispatchedAtMin?: number;
  doneAtMin?: number;
  resultNote?: string;
}

// ===================== 时间工具 =====================

export function fmtMin(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function parseMin(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
