// 申诉复核领域规则（纯函数）：可信时序、错时证据判定、两种取证流程的结论与隐私范围
// 规则要点：
//  - “车辆经过道路”只是间接/环境证据，不能据此认定站点完成；
//  - 离线扫码以设备时间为准、收录（上传）时间明显更晚，且可能依据旧线路版本；
//  - 照片拍摄时间早于预约开始 20 分钟，时间矛盾未排除前不可采信为“S8 清后照”；
//  - 证据不足时系统只能给出“证据不足/继续补证”的建议，绝不自动按误报驳回；
//  - 只有出现可直接证明 S8 完成的可靠凭证，证据建议才会转为“可认定误报”。
import type {
  Appeal, DecisionKind, DisputeKey, DisputePoint, EvidenceItem,
} from '../types';

// ---------- 争议点目录：每个争议点所需的“最小证据项”与补证剧本 ----------

export interface ProvisionTemplate {
  title: string;
  detail: string;
  kind: EvidenceItem['kind'];
  strength: EvidenceItem['strength'];
  provesCompletion?: boolean;
  flags?: string[];
  /** 提供该材料后该争议点能形成的判断 */
  finding: string;
  /** 若仍缺关键一项，则这一项的说明（触发再一次往返） */
  leavesMissing?: string;
}

export interface DisputeCatalogEntry {
  key: DisputeKey;
  question: string;
  minimalAsk: string;
  /** 仅凭初始错时证据能形成的初步判断 */
  initialFinding: string;
  /** 第一次按最小申请调来的材料 */
  first: ProvisionTemplate;
  /** 第一次材料仍缺一项时，第二次（再往返）调来的材料 */
  second?: ProvisionTemplate;
}

export const DISPUTE_CATALOG: Record<DisputeKey, DisputeCatalogEntry> = {
  version: {
    key: 'version',
    question: '预约时与作业时，S8 分别依据哪个线路版本？S8 是否在线？',
    minimalAsk: '当日 T3 的全部线路版本，以及 S8 在各版本中的站序（仅版本号与站点号）',
    initialFinding:
      'RV-T3-2（09:50 生成）仍含 S8（第 4 站，计划 10:12 到），落在预约时段内；晚到扫码引用的 RV-T3-1 是 08:30 旧版。两版中 S8 均属 T3，版本瑕疵本身不否定作业。',
    first: {
      kind: 'routeVersion',
      title: 'T3 版本链与 S8 站序（最小调取）',
      detail: 'RV-T3-1=[S5,S6,S7,S8,S9]；09:50 因农贸后门占道微调为 RV-T3-2=[S5,S6,S7,S8,S9]（仅时刻变化，站序未变）。S8 在两版均为第 4 站。',
      strength: 'direct',
      finding: '版本连续可追溯，S8 当日始终在 T3 线路上，预约依据有效。',
    },
  },
  arrival: {
    key: 'arrival',
    question: '车辆是否真正进入 S8 桶点并停留作业，而不只是驶过槐荫路？',
    minimalAsk: 'S8 桶点电子围栏的进/出与停留记录（只取该围栏、该时段）',
    initialFinding:
      '现有道路级 GPS 仅显示 10:09 经过槐荫路：距 S8 围栏中心约 46 米、时速约 21km，未进入 S8 围栏且无停留。经过道路 ≠ 到站，更 ≠ 完成。',
    first: {
      kind: 'location',
      title: 'S8 电子围栏进出/停留记录',
      detail: '半径 25m 围栏：10:12 进入、10:27 离开，停留 15 分 12 秒；车载桶提升传感器在 10:14、10:26 各有一次提升信号。',
      strength: 'corroborating',
      flags: ['仅 S8 围栏数据，未调取全天轨迹'],
      finding: '围栏与提升信号证明人车在预约时段内于 S8 点位停留并有提升动作；但“停留+提升”是作业过程，不能单独证明桶已清空。',
    },
  },
  scanTiming: {
    key: 'scanTiming',
    question: '10:26 的 S8 离线扫码是否真实、时间是否可信？为何 11:52 才到系统？',
    minimalAsk: '该离线扫码包的设备数字签名与网关接收日志（先取这一项）',
    initialFinding:
      '扫码凭证 QR-S8 真实，但设备时间 10:26、系统收录 11:52，晚到约 86 分钟，且引用旧版本 RV-T3-1。离线晚到本身可解释，设备时间是否准确尚不能确认。',
    first: {
      kind: 'supplement',
      title: '离线包签名与网关接收日志',
      detail: '11:52:04 经车场 Wi-Fi 批量上传；离线包链式哈希完整、数字签名校验通过。但网关日志显示该终端 11:51 刚做过一次 NTP 校时，校时前钟差未知。',
      strength: 'corroborating',
      leavesMissing: '作业终端当日 NTP 校时记录与时钟偏差校准单（确认 10:26 设备时间是否准确）',
      finding: '签名通过只能证明离线包未被篡改，不能证明设备时钟准确；因上传前刚校时，10:26 的真实性仍差“时钟校准”这一项。',
    },
    second: {
      kind: 'supplement',
      title: 'TC-PDA-03 时钟校准记录',
      detail: '网管台校准单：该终端当日 11:51 校时前时钟快约 2 分钟，校时后正常。故扫码设备时间 10:26 对应实际约 10:24，仍在预约时段内。',
      strength: 'corroborating',
      finding: '时钟偏差方向与幅度已知，扫码实际约 10:24 可信。但扫码只是流程节点，扫过码 ≠ 清空完成。',
    },
  },
  weigh: {
    key: 'weigh',
    question: '10:14 那条 +0.62t 装载增量是否来自 S8？S8 有没有称重回执？',
    minimalAsk: '车载称重按桶芯片/坐标绑定的明细，以及 S8 当日称重回执（仅该时段）',
    initialFinding:
      '卷宗里没有绑定 S8 的称重回执，只有一条 10:14 的 +0.62t 增量且站点字段为空、坐标靠近 S7。重量是否属于 S8 存疑。',
    first: {
      kind: 'weigh',
      title: '称重明细绑定结果 + 中转站磅单',
      detail:
        '称重平台回传：10:14 的 +0.62t 绑定桶芯片 BT-S7-03，坐标落在 S7 围栏，属 S7；S8 当日无任何绑定称重。D2 入站磅单合计与 T3 各站已绑定重量累加一致，未多出可归给 S8 的一吨。',
      strength: 'direct',
      provesCompletion: false,
      finding: '+0.62t 已查明归 S7；S8 既无称重也无磅差增量，缺少“垃圾确已入车”的直接计量证据。',
    },
  },
  photoTiming: {
    key: 'photoTiming',
    question: '“S8 清后”照片为何拍摄时间 09:40，比预约开始 10:00 还早 20 分钟？',
    minimalAsk: '照片原始文件 EXIF（DateTimeOriginal / GPS / 设备号），不要压缩转发件',
    initialFinding:
      '转发照片叠加时间为 09:40，比预约开始早整 20 分钟；而 09:40 道路轨迹显示 T3 在 S6 附近。时间、地点互相矛盾，未排除前不能作为 S8 清后照。',
    first: {
      kind: 'photo',
      title: '原始照片 EXIF',
      detail: 'DateTimeOriginal=09:40:12，写入设备 TC-PDA-03；EXIF GPS 定位在 S8 围栏内（精度圈约 200m）。EXIF 时间来自终端时钟，且无同批连拍可比对。',
      strength: 'unreliable',
      leavesMissing: 'TC-PDA-03 当日时钟校准记录 + 同作业批次连拍原图（排除时钟错误/旧图复用/错站拍摄）',
      finding: '原始 EXIF 时间仍是 09:40、GPS 却指向 S8，存在“时钟错误 / 旧图复用 / 错站拍摄”三种可能，单凭 EXIF 无法排除。',
    },
    second: {
      kind: 'photo',
      title: '时钟校准单 + 同批连拍原图',
      detail:
        'TC-PDA-03 当日摄像头时钟慢约 47 分钟（11:55 校时记录），EXIF 的 09:40 换算实际约 10:27；同批 4 张连拍（实际 10:25–10:28）GPS 均在 S8，画面为 S8 桶点、桶已腾空、车尾入镜。',
      strength: 'corroborating',
      provesCompletion: false,
      flags: ['时钟校正后与围栏/扫码时序闭合', '仍属影像佐证，无 S8 称重等直接凭证'],
      finding: '校正后照片实际约 10:27 拍摄，与停留、扫码时序闭合，连拍可排除旧图复用，画面显示桶已腾空，较强支撑“已清走”；但仍无 S8 绑定称重等直接完成凭证。',
    },
  },
  identity: {
    key: 'identity',
    question: '扫码凭证、桶芯片与照片是否确属 S8，而不是其他站点？',
    minimalAsk: 'S8 二维码/桶芯片与站点编号的注册对照（仅注册表一条）',
    initialFinding: '扫码内容为 QR-S8-20261126，命名指向 S8，但需与凭证注册表核对，防止错码/套码。',
    first: {
      kind: 'supplement',
      title: '凭证注册表核对',
      detail: 'QR-S8-20261126 与桶芯片 BT-S8-11/12 均注册在 S8（槐荫里 8 号桶点），当日无挂失/换码记录。',
      strength: 'direct',
      finding: '扫码凭证与桶芯片身份均确属 S8，不存在错码；但身份为真不等于作业完成。',
    },
  },
};

export const DISPUTE_ORDER: DisputeKey[] = [
  'version', 'identity', 'arrival', 'scanTiming', 'weigh', 'photoTiming',
];

// ---------- 可信时序 ----------

/** 进入主时序的证据：排除“仅全量卷宗”的大总包与无关第三方材料。 */
export function timelineOf(appeal: Appeal): EvidenceItem[] {
  return appeal.evidence
    .filter((e) => !e.dossierOnly && !e.containsThirdPartyPii)
    .slice()
    .sort((a, b) => {
      const ta = a.eventMin ?? a.recordedMin ?? Number.MAX_SAFE_INTEGER;
      const tb = b.eventMin ?? b.recordedMin ?? Number.MAX_SAFE_INTEGER;
      if (ta !== tb) return ta - tb;
      return a.kind.localeCompare(b.kind);
    });
}

export interface TimelineAnomaly {
  photoEarlyMin?: number;
  scanLateMin?: number;
  roadPassOnly: boolean;
}

/** 针对这组“错时证据”的量化异常。 */
export function anomaliesOf(appeal: Appeal): TimelineAnomaly {
  const photo = appeal.evidence.find((e) => e.kind === 'photo' && e.seeded);
  const scan = appeal.evidence.find((e) => e.kind === 'scan' && e.seeded);
  const gps = appeal.evidence.find((e) => e.kind === 'location' && e.seeded);
  return {
    photoEarlyMin:
      photo?.eventMin != null ? appeal.slotStartMin - photo.eventMin : undefined,
    scanLateMin:
      scan?.eventMin != null && scan?.recordedMin != null
        ? scan.recordedMin - scan.eventMin
        : undefined,
    roadPassOnly: !!gps && gps.strength === 'circumstantial',
  };
}

// ---------- 证据充分性 / 系统建议（绝不自动驳回） ----------

export type Recommendation = DecisionKind; // 'makeup' | 'false-report' | 'insufficient'

export interface Assessment {
  recommendation: Recommendation;
  reason: string;
  /** 可直接证明 S8 完成的可靠凭证 */
  directCompletion: EvidenceItem[];
  /** 班组是否确认漏收 */
  admitsMiss: boolean;
  /** 仍未补齐的争议点当前待办说明 */
  pendingItems: string[];
  allDisputesResolved: boolean;
}

export function assessAppeal(appeal: Appeal): Assessment {
  const admitsMiss = appeal.teamNotes.some((n) => n.admitsMiss);
  const directCompletion = appeal.evidence.filter(
    (e) => e.provesCompletion === true && e.strength !== 'unreliable',
  );
  const pendingItems = appeal.disputes
    .filter((d) => d.status !== 'provided')
    .map((d) => (d.status === 'still-missing' && d.missing ? d.missing : d.minimalAsk));
  const allDisputesResolved = appeal.disputes.every((d) => d.status === 'provided');

  let recommendation: Recommendation = 'insufficient';
  let reason: string;
  if (admitsMiss) {
    recommendation = 'makeup';
    reason = '班组已书面确认当日漏收 S8，申诉成立，建议安排补收（补收必须生成新的执行任务）。';
  } else if (directCompletion.length > 0) {
    recommendation = 'false-report';
    reason = `已出现可直接证明 S8 在预约时段完成的可靠凭证（${directCompletion
      .map((e) => e.title)
      .join('、')}），主管可据此认定“误报/申诉不成立”。仍须主管本人裁决，系统不自动结案。`;
  } else {
    recommendation = 'insufficient';
    reason =
      '现有证据只能证明“经过道路 / 停留 / 扫码 / 时间存疑的照片”，缺少绑定 S8 的称重或无可辩驳的清后直接凭证，错时矛盾也未全部排除，不能认定已完成，也不能据此驳回居民。应判“证据不足”并继续补证，系统不会自动按误报驳回。';
  }
  return { recommendation, reason, directCompletion, admitsMiss, pendingItems, allDisputesResolved };
}

// ---------- 隐私范围 ----------

export interface NeighborSubject {
  stationId: string;
  resident: string;
  info: string;
}

/** 全量调卷会波及的无关住户/站点（固定场景数据）。 */
export const ROUTE_NEIGHBORS: NeighborSubject[] = [
  { stationId: 'S5', resident: '郑德海', info: '姓名、138****0142、槐荫里5号、预约时段与上门照片' },
  { stationId: 'S6', resident: '冯丽', info: '姓名、139****7723、槐荫里6号院、预约与家中桶位照片' },
  { stationId: 'S7', resident: '何志国（农贸后门商户）', info: '店名/姓名、137****5510、称重与经营信息' },
  { stationId: 'S9', resident: '马晓东', info: '姓名、135****8860、滨河小区、预约时段与照片' },
];

export interface PrivacySummary {
  unrelatedHouseholds: number;
  unrelatedStations: string[];
  piiMaterialCount: number;
}

/** 全量卷宗的隐私暴露范围（所有含第三方 PII 的材料都会被调出）。 */
export function fullDossierPrivacy(appeal: Appeal): PrivacySummary {
  const pii = appeal.evidence.filter((e) => e.containsThirdPartyPii);
  const stations = Array.from(new Set(pii.map((e) => e.stationId).filter((x): x is string => !!x && x !== appeal.stationId)));
  return {
    unrelatedHouseholds: ROUTE_NEIGHBORS.length,
    unrelatedStations: stations,
    piiMaterialCount: pii.length,
  };
}

/** 逐项最小申请累计暴露的第三方 PII 数：最小范围只取 S8，恒为 0。 */
export function minimalPrivacyExposed(appeal: Appeal): number {
  return appeal.accessRecords
    .filter((r) => r.mode === 'minimal-by-dispute')
    .reduce((sum, r) => sum + r.thirdPartyPiiCount, 0);
}

// ---------- 两种取证流程各自能形成的结论 ----------

export interface FlowConclusion {
  available: boolean;
  headline: string;
  established: string[];
  stillMissing: string[];
  conclusion: string;
}

/** 流程一：一次性全量调取 T3 线路所有材料。 */
export function fullDossierConclusion(appeal: Appeal): FlowConclusion {
  if (!appeal.fullDossierPulled) {
    return {
      available: false,
      headline: '尚未一次性调卷',
      established: [],
      stillMissing: [],
      conclusion: '点击“一次性调出 T3 线路所有材料”后，这里给出该流程可立即形成的结论与隐私暴露范围。',
    };
  }
  const privacy = fullDossierPrivacy(appeal);
  const a = anomaliesOf(appeal);
  return {
    available: true,
    headline: '一次调卷：复核快、可交叉核对，但越权暴露无关住户与站点',
    established: [
      `立即拿到 T3 全日轨迹/称重台账：10:09 仅途经槐荫路；10:12–10:27 在 S8 停留，但 10:14 的 +0.62t 当场可交叉确认绑定 S7，不能计给 S8。`,
      `版本链一次看清：S8 始终在 T3（RV-T3-1→RV-T3-2），预约 10:00–10:30 有效，计划 10:12 到达。`,
      a.photoEarlyMin != null
        ? `照片时间异常一目了然：拍摄时间比预约开始早 ${a.photoEarlyMin} 分钟，且与 09:40 位于 S6 的轨迹冲突。`
        : '照片时间异常可被直接比对。',
      a.scanLateMin != null ? `离线扫码晚到 ${a.scanLateMin} 分钟、引用旧版本，可与网关日志同卷核对。` : '离线扫码晚到可被核对。',
    ],
    stillMissing: [
      '离线扫码终端的时钟校准记录（签名只能证明未篡改，不能证明设备时间准）。',
      '照片原始 EXIF 之外的终端时钟校准与同批连拍（解释 09:40 与预约的 20 分钟差）。',
      '即便补齐上述两项，仍无 S8 绑定称重这一直接计量凭证。',
    ],
    conclusion: `全量流程无需逐项等待，一次即可形成初步结论：不能认定 S8 已在预约时段完成，也不能驳回居民，应走“证据不足/补证”或由班组说明后补收。代价是一次性暴露 ${privacy.unrelatedHouseholds} 户无关住户（${ROUTE_NEIGHBORS
      .map((n) => n.stationId)
      .join('、')}）和 ${privacy.unrelatedStations.length} 个无关站点的 ${privacy.piiMaterialCount} 份个人信息材料，不符合最小必要。`,
  };
}

/** 流程二：按争议点逐项申请最小证据。 */
export function minimalFlowConclusion(appeal: Appeal): FlowConclusion & { requests: number; secondRounds: number } {
  const minimalRecords = appeal.accessRecords.filter((r) => r.mode === 'minimal-by-dispute');
  const requestRecords = minimalRecords.filter((r) => r.stage !== 'provide');
  const requests = requestRecords.length;
  // 同一争议点发起 2 次及以上申请 = 因缺项再往返
  const reqByDispute = new Map<string, number>();
  for (const r of requestRecords) {
    if (!r.disputeId) continue;
    reqByDispute.set(r.disputeId, (reqByDispute.get(r.disputeId) ?? 0) + 1);
  }
  const secondRounds = Array.from(reqByDispute.values()).filter((n) => n >= 2).length;

  const provided = appeal.disputes.filter((d) => d.status === 'provided');
  const open = appeal.disputes.filter((d) => d.status !== 'provided');
  const established = provided.map((d) => `【${disputeLabel(d.key)}】${d.finding ?? '已补齐'}`);
  const stillMissing = open.map((d) =>
    d.status === 'still-missing' && d.missing ? `【${disputeLabel(d.key)}】${d.missing}` : `【${disputeLabel(d.key)}】${d.minimalAsk}`,
  );

  let conclusion: string;
  if (requests === 0) {
    conclusion = '尚未按争议点发起最小证据申请。该流程隐私范围最小（只取 S8 相关项，第三方 PII 暴露为 0），但一次往往要不到能闭合争议的全部材料，可能因缺一项再往返。';
  } else if (open.length > 0) {
    conclusion = `已发起 ${requests} 次逐项申请，${provided.length}/${appeal.disputes.length} 个争议点已闭合；仍有 ${open.length} 项在等待或需“再申请缺失项”。这正是最小取证的往返成本：范围小、不扰民，但可能多跑一轮。`;
  } else {
    conclusion = `六个争议点已逐项闭合，累计 ${requests} 次最小调取、第三方 PII 暴露为 0。最终可形成的结论与全量流程一致：人车确在时段内停留、扫码与校正后的照片时间闭合，但缺少 S8 绑定称重等直接完成凭证，故“已清走”仍不能被直接证明——应判证据不足继续补证，或在班组确认漏收后补收，或由主管结合较强影像佐证谨慎认定误报；系统不自动驳回。`;
  }
  return {
    available: requests > 0,
    headline: '逐项最小申请：隐私范围最小，但可能因缺一项再往返',
    established,
    stillMissing,
    conclusion,
    requests,
    secondRounds,
  };
}

export function disputeLabel(key: DisputeKey): string {
  const map: Record<DisputeKey, string> = {
    version: '线路版本',
    identity: '凭证身份',
    arrival: '到站/停留',
    scanTiming: '扫码时序',
    weigh: '称重归属',
    photoTiming: '照片时序',
  };
  return map[key];
}

/** 主管裁决三选项的展示元数据。 */
export const DECISION_META: Record<DecisionKind, { label: string; badge: string; desc: string }> = {
  makeup: { label: '补收', badge: 'badge orange', desc: '申诉成立/服务补救：必须生成一张新的补收执行任务。' },
  'false-report': { label: '误报', badge: 'badge green', desc: '认定当日已清走、申诉不成立：需主管依据充分材料与书面理由。' },
  insufficient: { label: '证据不足', badge: 'badge gray', desc: '挂起并列出补证清单，继续取证；不得自动按误报驳回。' },
};
