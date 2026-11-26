// 申诉复核固定场景：居民申诉“预约时段内没有清走 S8”。
// 这是与 S1–S4 封路重排相互独立的一份历史卷宗（槐荫线 T3，2026-11-26 上午），
// 因此不写入 operational 的 stations/vehicles，避免影响既有排线视图与测试。
import type { Appeal, DisputePoint, EvidenceItem, MakeupTask } from '../types';
import { DISPUTE_CATALOG, DISPUTE_ORDER } from './appeals';

const SLOT_START = 600; // 10:00
const SLOT_END = 630;   // 10:30

function coreEvidence(appealId: string): EvidenceItem[] {
  return [
    {
      id: 'EV-APPT-S8', appealId, kind: 'appointment',
      title: '居民预约单 APPT-S8',
      detail: '黄桂兰（136****2210，槐荫里 8 号后门桶点 S8）预约 2026-11-26 10:00–10:30 上门清运，预约在前一日 16:20 下单并短信确认。',
      source: '预约/客服系统', eventMin: SLOT_START, recordedMin: 500,
      stationId: 'S8', strength: 'corroborating', flags: ['预约时段 10:00–10:30'], seeded: true,
    },
    {
      id: 'EV-RV-T3-1', appealId, kind: 'routeVersion',
      title: '线路版本 RV-T3-1（08:30 旧版）',
      detail: '槐荫线 T3 早班初始版本：[S5 → S6 → S7 → S8 → S9]，S8 为第 4 站，计划 10:10 到达。晚到的离线扫码引用的就是这个旧版本。',
      source: '线路版本库', eventMin: 510, routeVersionId: 'RV-T3-1', vehicleId: 'T3', stationId: 'S8',
      strength: 'corroborating', flags: ['离线扫码引用此旧版本'], seeded: true,
    },
    {
      id: 'EV-RV-T3-2', appealId, kind: 'routeVersion',
      title: '线路版本 RV-T3-2（09:50 当前版）',
      detail: '因 S7 农贸后门占道微调时刻，站序不变：[S5 → S6 → S7 → S8 → S9]，S8 仍为第 4 站，计划 10:12 到达，落在预约时段内。预约通知 N8 依据此版本。',
      source: '线路版本库', eventMin: 590, routeVersionId: 'RV-T3-2', vehicleId: 'T3', stationId: 'S8',
      strength: 'corroborating', flags: ['作业时当前版本', 'S8 仍在线'], seeded: true,
    },
    {
      id: 'EV-GPS-S8-ROAD', appealId, kind: 'location',
      title: '道路级 GPS 轨迹（10:09 途经槐荫路）',
      detail: 'T3 车机 GPS：10:09:18 定位槐荫路，距 S8 桶点电子围栏中心约 46 米，时速约 21km/h；前后定位点显示车辆沿槐荫路直行，未进入半径 25m 的 S8 围栏，也无停留。',
      source: '车机 GPS（30 秒稀疏定位）', eventMin: 609, recordedMin: 609,
      vehicleId: 'T3', stationId: 'S8', strength: 'circumstantial',
      flags: ['仅证明经过道路', '距围栏 46m', '未进入围栏/无停留', '经过道路 ≠ 到站完成'], seeded: true,
    },
    {
      id: 'EV-WEIGH-S8', appealId, kind: 'weigh',
      title: '一条未绑定站点的称重增量（10:14，+0.62t）',
      detail: '车载称重终端 10:14 上报一次 +0.62t 增量，但站点/桶芯片字段为空，上报坐标靠近 S7；S8 当日没有绑定 S8 的称重回执。该增量暂不能计给 S8。',
      source: '车载称重终端', eventMin: 614, recordedMin: 614,
      vehicleId: 'T3', stationId: 'S8', strength: 'unreliable', provesCompletion: false,
      flags: ['未绑定站点/桶芯片', '坐标靠近 S7', '无 S8 称重回执'], seeded: true,
    },
    {
      id: 'EV-SCAN-S8-LATE', appealId, kind: 'scan',
      title: '离线扫码回执（晚到）RC-SCAN-S8',
      detail: '凭证 QR-S8-20261126：设备时间 10:26 在 S8 扫码，依据旧版本 RV-T3-1；该条存在 PDA 离线队列，11:52 回到车场 Wi-Fi 才上传入库，比设备发生时间晚约 86 分钟。',
      source: 'PDA 离线队列/回执库', eventMin: 626, recordedMin: 712,
      routeVersionId: 'RV-T3-1', vehicleId: 'T3', stationId: 'S8',
      strength: 'corroborating',
      flags: ['离线回执晚到 86 分钟', '依据旧版本 RV-T3-1', '设备时间尚待可信校验', '扫码 ≠ 清空完成'], seeded: true,
    },
    {
      id: 'EV-PHOTO-S8-EARLY', appealId, kind: 'photo',
      title: '“S8 清后”照片 IMG-0826.jpg',
      detail: '班组回传的清后照片，叠加时间显示 09:40。该时间比预约开始 10:00 早整 20 分钟；同一时刻道路轨迹显示 T3 正在 S6 附近。转发件已丢失原始 EXIF，暂不能解释这 20 分钟错位。',
      source: '班组微信群转发件', eventMin: 580, recordedMin: 638,
      vehicleId: 'T3', stationId: 'S8', strength: 'unreliable',
      flags: ['拍摄时间 09:40 早于预约开始 20 分钟', '与 09:40 位于 S6 的轨迹冲突', '转发件无 EXIF', '时间矛盾未排除前不可采信'], seeded: true,
    },
  ];
}

/** 全量调卷才会带出的材料：T3 全日轨迹/称重总包 + 无关住户 PII。 */
function dossierMaterials(appealId: string): EvidenceItem[] {
  const bundle: EvidenceItem = {
    id: 'EV-FULL-TELEMETRY-T3', appealId, kind: 'supplement', dossierOnly: true,
    title: 'T3 全日 GPS 轨迹 + 称重台账总包',
    detail:
      '含 T3 当日全部站点、全部道路的连续轨迹与每次称重绑定：可直接交叉读出 10:12–10:27 在 S8 围栏内停留；10:14 的 +0.62t 绑定桶芯片 BT-S7-03（属 S7）。同时包含司机全天行踪与所有住户点位。',
    source: '车联网/称重平台（全量导出）', vehicleId: 'T3',
    strength: 'corroborating', containsThirdPartyPii: true,
    flags: ['含司机全天行踪', '含所有站点轨迹'], seeded: true,
  };

  const neighbors: Array<[string, string, string]> = [
    ['S5', 'EV-N-S5', '郑德海'],
    ['S6', 'EV-N-S6', '冯丽'],
    ['S7', 'EV-N-S7', '何志国'],
    ['S9', 'EV-N-S9', '马晓东'],
  ];
  const pii: EvidenceItem[] = [];
  for (const [sid, base, name] of neighbors) {
    pii.push({
      id: `${base}-APPT`, appealId, kind: 'appointment', dossierOnly: true, containsThirdPartyPii: true,
      title: `${sid} 预约/通知记录（无关住户 ${name}）`,
      detail: `完整姓名、手机号、详细门牌、预约时段、通知与重发记录。`,
      source: '预约/客服系统', stationId: sid, strength: 'corroborating', flags: ['无关第三方个人信息'], seeded: true,
    });
    pii.push({
      id: `${base}-PHOTO`, appealId, kind: 'photo', dossierOnly: true, containsThirdPartyPii: true,
      title: `${sid} 上门/桶位照片（无关站点）`,
      detail: `含住户门口、桶位、家庭成员/车牌等可能入镜的上门照片原图与拍摄定位。`,
      source: '班组作业相册', stationId: sid, strength: 'corroborating', flags: ['无关第三方影像与定位'], seeded: true,
    });
  }
  return [bundle, ...pii];
}

function buildDisputes(appealId: string, evidence: EvidenceItem[]): DisputePoint[] {
  const coreIdsByKey: Record<string, string[]> = {
    version: ['EV-RV-T3-1', 'EV-RV-T3-2'],
    identity: ['EV-SCAN-S8-LATE'],
    arrival: ['EV-GPS-S8-ROAD'],
    scanTiming: ['EV-SCAN-S8-LATE'],
    weigh: ['EV-WEIGH-S8'],
    photoTiming: ['EV-PHOTO-S8-EARLY'],
  };
  return DISPUTE_ORDER.map((key, i) => {
    const cat = DISPUTE_CATALOG[key];
    const dp: DisputePoint = {
      id: `DP-${key}`,
      appealId,
      key,
      question: cat.question,
      minimalAsk: cat.minimalAsk,
      status: key === 'version' ? 'provided' : 'not-requested',
      evidenceIds: coreIdsByKey[key]
        .map((eid) => evidence.find((e) => e.id === eid)?.id)
        .filter((x): x is string => !!x),
      finding: key === 'version' ? cat.first.finding : undefined,
    };
    void i;
    return dp;
  });
}

export function buildSeedAppeal(): Appeal {
  const appealId = 'AP-S8';
  const evidence = [...coreEvidence(appealId), ...dossierMaterials(appealId)];
  return {
    id: appealId,
    code: 'AP-20261126-08',
    stationId: 'S8',
    stationName: '槐荫里 8 号桶点',
    residentName: '黄桂兰',
    residentPhone: '136****2210',
    address: '槐荫里 8 号后门',
    slotText: '10:00–10:30',
    slotStartMin: SLOT_START,
    slotEndMin: SLOT_END,
    claim: '我约了 10:00–10:30 来收 S8 的两桶厨余，等到 10:40 车早过去了也没人清，桶还在原地，要求给个说法并安排补收。',
    receivedAtMin: 646, // 10:46 客服接诉
    status: 'open',
    teamName: '槐荫清运三班',
    vehicleId: 'T3',
    driverName: '孙强',
    evidence,
    disputes: buildDisputes(appealId, evidence),
    accessRecords: [],
    teamNotes: [],
    fullDossierPulled: false,
  };
}

export const APPEALS: Appeal[] = [buildSeedAppeal()];
export const MAKEUP_TASKS: MakeupTask[] = [];
