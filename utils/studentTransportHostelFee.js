const mongoose = require("mongoose");
const TransportRoute = require("../model/transport.model");
const TransportResource = require("../model/transportResource.model");
const HostelResource = require("../model/hostelResource.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const Student = require("../model/role/student.model");
const StudentFeeGroup = require("../model/studentFee/studentFeeGroup.model");
const FeeCollection = require("../model/feeCollections/feeCollection.model");

const TRANSPORT_ITEM_REGEX = /transport|bus|conveyance/i;
const HOSTEL_ITEM_REGEX = /hostel|boarding/i;
const NON_TRANSPORT_MODES = new Set(["", "self", "walking", "parent drop"]);

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function escapeRegex(str = "") {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripParenSuffix(str = "") {
  return String(str || "")
    .trim()
    .replace(/\s*\([^)]*\)\s*$/, "")
    .trim();
}

function extractGroupIdFromNote(note = "") {
  const match = String(note || "").match(/\[(?:GROUP|FG):([a-f0-9]{24})\]/i);
  return match ? match[1] : null;
}

function groupIdNoteRegex(groupId) {
  return new RegExp(`\\[(?:GROUP|FG):${escapeRegex(String(groupId))}\\]`, "i");
}

function isBackDueCollection(col) {
  const noteStr = String(col?.note || "");
  const groupStr = String(col?.feeGroup || "");
  return /\[BACKDUE:/i.test(noteStr) || /^back dues$/i.test(groupStr.trim());
}

function isPurgedTransport(note = "") {
  return /\[PURGED:TRANSPORT\]/i.test(String(note || ""));
}

function isPurgedHostel(note = "") {
  return /\[PURGED:HOSTEL\]/i.test(String(note || ""));
}

function isNoAutoTransportHostel(note = "") {
  return /\[NO_AUTO_TH\]/i.test(String(note || ""));
}

function sumFeeDetailsItems(rawStudent, regex) {
  let sum = 0;
  const details = rawStudent?.feesDetails;
  if (!Array.isArray(details)) return 0;
  for (const fd of details) {
    const feeItems = fd?.feeItems;
    if (!Array.isArray(feeItems)) continue;
    for (const fi of feeItems) {
      if (regex.test(String(fi?.feesType || ""))) {
        sum += Number(fi?.amount) || 0;
      }
    }
  }
  return round2(Math.max(0, sum));
}

function pickPositiveNumber(...values) {
  for (const v of values) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) return round2(n);
  }
  return 0;
}

async function buildSchoolTransportHostelLookup(school) {
  const [transportRoutes, transportResources, hostelResources] = await Promise.all([
    TransportRoute.find({ school }).select("_id fare route_name").lean(),
    TransportResource.find({
      school,
      resource: { $in: ["assign-student", "stoppage"] },
      status: { $ne: "Inactive" },
    }).lean(),
    HostelResource.find({
      school,
      resource: { $in: ["assign-fee", "room-type", "rooms"] },
      status: { $ne: "Inactive" },
    }).lean(),
  ]);

  const routeFareById = new Map();
  for (const r of transportRoutes) {
    const fee = pickPositiveNumber(r.fare);
    if (fee > 0) {
      routeFareById.set(String(r._id), {
        fee,
        label: String(r.route_name || "").trim(),
      });
    }
  }

  const stoppageById = new Map();
  const stoppageByName = new Map();
  for (const tr of transportResources) {
    if (tr.resource !== "stoppage") continue;
    const d = tr.data || {};
    const id = String(tr._id);
    const name = String(d.stoppageName || d.name || d.stopName || "").trim();
    const normName = stripParenSuffix(name).toLowerCase();
    const fee = pickPositiveNumber(d.farePerStudent, d.fare, d.fee, d.amount, d.monthlyFee);
    const entry = {
      stoppageId: id,
      stoppageName: name,
      routeName: String(d.routeName || "").trim(),
      fee,
      label: name || String(d.routeName || "").trim(),
    };
    stoppageById.set(id, entry);
    if (normName && (!stoppageByName.has(normName) || fee > 0)) {
      stoppageByName.set(normName, entry);
    }
  }

  const assignedTransportByStudent = new Map();
  for (const tr of transportResources) {
    if (tr.resource !== "assign-student") continue;
    const d = tr.data || {};
    const sid = String(d.studentId || d.student || "").trim();
    const adm = String(d.admissionNo || "").trim().toLowerCase();
    const stoppageId = String(d.stoppageId || "").trim();
    const rawStopName = String(d.stoppageName || d.label || "").trim();
    const normStopName = stripParenSuffix(rawStopName).toLowerCase();

    const liveStop =
      (stoppageId && stoppageById.get(stoppageId)) ||
      (normStopName && stoppageByName.get(normStopName)) ||
      null;

    const fee =
      (liveStop && liveStop.fee > 0 ? liveStop.fee : 0) ||
      pickPositiveNumber(d.farePerStudent, d.fare, d.fee, d.amount, d.transportFee, d.monthlyFee);

    const label =
      (liveStop?.stoppageName || stripParenSuffix(rawStopName) || String(d.routeName || "").trim()) ||
      "Transport";

    const entry = {
      fee,
      stoppageId: stoppageId || liveStop?.stoppageId || "",
      stoppageName: liveStop?.stoppageName || stripParenSuffix(rawStopName),
      routeName: String(d.routeName || liveStop?.routeName || "").trim(),
      label,
    };

    if (sid) assignedTransportByStudent.set(sid, entry);
    if (adm) assignedTransportByStudent.set(`adm:${adm}`, entry);
  }

  const roomTypeById = new Map();
  const roomTypeByName = new Map();
  for (const hr of hostelResources) {
    if (hr.resource !== "room-type") continue;
    const d = hr.data || {};
    const id = String(hr._id);
    const name = String(d.roomType || d.roomTypeName || d.name || "").trim();
    const normName = stripParenSuffix(name).toLowerCase();
    const fee = pickPositiveNumber(d.rent, d.cost, d.fee, d.amount, d.monthlyFee);
    const entry = {
      roomTypeId: id,
      roomTypeName: name,
      fee,
      label: name || "Hostel",
    };
    roomTypeById.set(id, entry);
    if (normName && (!roomTypeByName.has(normName) || fee > 0)) {
      roomTypeByName.set(normName, entry);
    }
  }

  const roomByNumber = new Map();
  for (const hr of hostelResources) {
    if (hr.resource !== "rooms") continue;
    const d = hr.data || {};
    const roomNo = String(d.roomNumber || d.roomNo || d.name || "").trim().toLowerCase();
    if (!roomNo) continue;
    const rtId = String(d.roomTypeId || "").trim();
    const rtName = stripParenSuffix(d.roomTypeName || "").toLowerCase();
    const liveRt = (rtId && roomTypeById.get(rtId)) || (rtName && roomTypeByName.get(rtName)) || null;
    const fee =
      (liveRt && liveRt.fee > 0 ? liveRt.fee : 0) ||
      pickPositiveNumber(d.costPerBed, d.rent, d.fee, d.amount, d.monthlyFee);
    if (fee > 0 || !roomByNumber.has(roomNo)) {
      roomByNumber.set(roomNo, {
        fee,
        label: liveRt?.roomTypeName || String(d.roomTypeName || d.roomNumber || "Hostel").trim(),
      });
    }
  }

  const assignedHostelByStudent = new Map();
  for (const hr of hostelResources) {
    if (hr.resource !== "assign-fee") continue;
    const d = hr.data || {};
    const sid = String(d.studentId || d.student || "").trim();
    const adm = String(d.admissionNo || "").trim().toLowerCase();
    const roomTypeId = String(d.roomTypeId || "").trim();
    const rawRtName = String(d.roomTypeName || d.label || "").trim();
    const normRtName = stripParenSuffix(rawRtName).toLowerCase();

    const liveRt =
      (roomTypeId && roomTypeById.get(roomTypeId)) ||
      (normRtName && roomTypeByName.get(normRtName)) ||
      null;

    const fee =
      (liveRt && liveRt.fee > 0 ? liveRt.fee : 0) ||
      pickPositiveNumber(d.rent, d.cost, d.fee, d.amount, d.hostelFee, d.monthlyFee, d.totalAmount);

    const label = liveRt?.roomTypeName || stripParenSuffix(rawRtName) || "Hostel";
    const entry = {
      fee,
      roomTypeId: roomTypeId || liveRt?.roomTypeId || "",
      roomTypeName: liveRt?.roomTypeName || stripParenSuffix(rawRtName),
      label,
    };

    if (sid) assignedHostelByStudent.set(sid, entry);
    if (adm) assignedHostelByStudent.set(`adm:${adm}`, entry);
  }

  return {
    routeFareById,
    stoppageById,
    stoppageByName,
    assignedTransportByStudent,
    roomTypeById,
    roomTypeByName,
    roomByNumber,
    assignedHostelByStudent,
  };
}

function resolveStudentTransportHostel(studentDoc, lookup = {}) {
  const raw = studentDoc?.raw || studentDoc || {};
  const sid = String(studentDoc?._id || raw?._id || "").trim();
  const admNo = String(studentDoc?.admissionNo || raw?.admissionNo || "").trim().toLowerCase();
  const admKey = admNo ? `adm:${admNo}` : "";

  const assignedTransportByStudent = lookup.assignedTransportByStudent || new Map();
  const stoppageByName = lookup.stoppageByName || new Map();
  const routeFareById = lookup.routeFareById || new Map();

  const assignedHostelByStudent = lookup.assignedHostelByStudent || new Map();
  const roomTypeByName = lookup.roomTypeByName || new Map();
  const roomByNumber = lookup.roomByNumber || new Map();

  // Transport resolution
  let transportFee = 0;
  let transportLabel = "";
  const assignedT = (sid && assignedTransportByStudent.get(sid)) || (admKey && assignedTransportByStudent.get(admKey)) || null;
  const modeLower = String(raw.modeOfTransport || "").trim().toLowerCase();
  const hasTransportProfileFlag = Boolean(
    raw.transportEnabled ||
      String(raw.pickupPoint || "").trim() ||
      (modeLower && !NON_TRANSPORT_MODES.has(modeLower))
  );

  if (assignedT && assignedT.fee > 0) {
    transportFee = round2(assignedT.fee);
    transportLabel = assignedT.label || assignedT.stoppageName || assignedT.routeName || "Transport";
  } else if (hasTransportProfileFlag) {
    const stopKey = stripParenSuffix(raw.pickupPoint || "").toLowerCase();
    const stopMatch = stopKey ? stoppageByName.get(stopKey) : null;
    const routeMatch = raw.route ? routeFareById.get(String(raw.route)) : null;

    if (stopMatch && stopMatch.fee > 0) {
      transportFee = round2(stopMatch.fee);
      transportLabel = stopMatch.stoppageName || String(raw.pickupPoint || "").trim() || "Transport";
    } else if (routeMatch && routeMatch.fee > 0) {
      transportFee = round2(routeMatch.fee);
      transportLabel = routeMatch.label || "Transport";
    } else {
      const fdSum = sumFeeDetailsItems(raw, TRANSPORT_ITEM_REGEX);
      if (fdSum > 0) {
        transportFee = fdSum;
        transportLabel = String(raw.pickupPoint || raw.modeOfTransport || "Transport").trim();
      }
    }
  } else if (raw.transportEnabled !== false) {
    const fdSum = sumFeeDetailsItems(raw, TRANSPORT_ITEM_REGEX);
    if (fdSum > 0) {
      transportFee = fdSum;
      transportLabel = "Transport";
    }
  }

  // Hostel resolution
  let hostelFee = 0;
  let hostelLabel = "";
  const assignedH = (sid && assignedHostelByStudent.get(sid)) || (admKey && assignedHostelByStudent.get(admKey)) || null;
  const hasHostelProfileFlag = Boolean(
    raw.hostelEnabled ||
      String(raw.hostelRoomType || "").trim() ||
      /^hosteller$/i.test(String(raw.studentType || "").trim())
  );

  if (assignedH && assignedH.fee > 0) {
    hostelFee = round2(assignedH.fee);
    hostelLabel = assignedH.label || assignedH.roomTypeName || "Hostel";
  } else if (hasHostelProfileFlag) {
    const rtKey = stripParenSuffix(raw.hostelRoomType || "").toLowerCase();
    const rtMatch = rtKey ? roomTypeByName.get(rtKey) : null;
    const roomKey = String(raw.roomNumber || "").trim().toLowerCase();
    const roomMatch = roomKey ? roomByNumber.get(roomKey) : null;

    if (rtMatch && rtMatch.fee > 0) {
      hostelFee = round2(rtMatch.fee);
      hostelLabel = rtMatch.roomTypeName || String(raw.hostelRoomType || "").trim() || "Hostel";
    } else if (roomMatch && roomMatch.fee > 0) {
      hostelFee = round2(roomMatch.fee);
      hostelLabel = roomMatch.label || String(raw.roomNumber || "Hostel").trim();
    } else {
      const fdSum = sumFeeDetailsItems(raw, HOSTEL_ITEM_REGEX);
      if (fdSum > 0) {
        hostelFee = fdSum;
        hostelLabel = String(raw.hostelRoomType || raw.roomNumber || "Hostel").trim();
      }
    }
  } else if (raw.hostelEnabled !== false) {
    const fdSum = sumFeeDetailsItems(raw, HOSTEL_ITEM_REGEX);
    if (fdSum > 0) {
      hostelFee = fdSum;
      hostelLabel = "Hostel";
    }
  }

  return {
    transportEnabled: transportFee > 0,
    transportFee,
    transportLabel: transportFee > 0 ? transportLabel : "",
    hostelEnabled: hostelFee > 0,
    hostelFee,
    hostelLabel: hostelFee > 0 ? hostelLabel : "",
  };
}

function buildEffectiveGroupItems(
  groupItems = [],
  transportHostel = {},
  { includeTransport = true, includeHostel = true } = {}
) {
  const items = (Array.isArray(groupItems) ? groupItems : []).map((it) => ({
    feeTypeId: it?.feeTypeId || null,
    feeType: String(it?.feeType || "").trim(),
    amount: round2(it?.amount || 0),
    source: it?.source || "group",
    meta: it?.meta || "",
  }));

  const hasTransport = items.some((i) => TRANSPORT_ITEM_REGEX.test(i.feeType));
  const hasHostel = items.some((i) => HOSTEL_ITEM_REGEX.test(i.feeType));

  let addedTransport = 0;
  let addedHostel = 0;

  const tFee = round2(transportHostel?.transportFee || 0);
  if (includeTransport && tFee > 0 && !hasTransport) {
    items.push({
      feeTypeId: null,
      feeType: "Transport",
      amount: tFee,
      source: "transport",
      meta: String(transportHostel?.transportLabel || "").trim(),
    });
    addedTransport = tFee;
  }

  const hFee = round2(transportHostel?.hostelFee || 0);
  if (includeHostel && hFee > 0 && !hasHostel) {
    items.push({
      feeTypeId: null,
      feeType: "Hostel",
      amount: hFee,
      source: "hostel",
      meta: String(transportHostel?.hostelLabel || "").trim(),
    });
    addedHostel = hFee;
  }

  const totalAmount = round2(items.reduce((sum, i) => sum + (Number(i.amount) || 0), 0));
  return { items, totalAmount, addedTransport, addedHostel };
}

function itemsAreEqual(a = [], b = []) {
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (
      String(a[i]?.feeType || "").trim() !== String(b[i]?.feeType || "").trim() ||
      round2(a[i]?.amount || 0) !== round2(b[i]?.amount || 0) ||
      String(a[i]?.source || "group") !== String(b[i]?.source || "group") ||
      String(a[i]?.meta || "") !== String(b[i]?.meta || "")
    ) {
      return false;
    }
  }
  return true;
}

async function syncStudentUnpaidFeeCollections(school, studentId, options = {}) {
  const sidStr = String(studentId || "").trim();
  if (!school || !mongoose.Types.ObjectId.isValid(sidStr)) {
    return { updatedCount: 0, transportHostel: resolveStudentTransportHostel({}, {}) };
  }

  let studentDoc = options.studentDoc || null;
  if (!studentDoc) {
    studentDoc = await StudentAdmission.findOne({ _id: sidStr, school }).lean();
    if (!studentDoc) {
      studentDoc = await Student.findOne({ _id: sidStr, school }).lean();
    }
  }

  const lookup = options.lookup || (await buildSchoolTransportHostelLookup(school));
  const th = resolveStudentTransportHostel(studentDoc || { _id: sidStr }, lookup);

  const unpaidCols = await FeeCollection.find({
    school,
    student: sidStr,
    paidAmount: { $lte: 0 },
  }).lean();

  if (!unpaidCols.length) {
    return { updatedCount: 0, transportHostel: th };
  }

  const eligibleCols = unpaidCols.filter(
    (col) => !isBackDueCollection(col) && !isNoAutoTransportHostel(col.note) && Boolean(extractGroupIdFromNote(col.note))
  );

  if (!eligibleCols.length) {
    return { updatedCount: 0, transportHostel: th };
  }

  const groupIds = [
    ...new Set(
      eligibleCols
        .map((c) => extractGroupIdFromNote(c.note))
        .filter((id) => id && mongoose.Types.ObjectId.isValid(id))
    ),
  ];

  const groups = groupIds.length
    ? await StudentFeeGroup.find({ _id: { $in: groupIds }, school }).lean()
    : [];
  const groupById = new Map(groups.map((g) => [String(g._id), g]));

  let updatedCount = 0;

  for (const col of eligibleCols) {
    const gid = extractGroupIdFromNote(col.note);
    const groupDoc = gid ? groupById.get(gid) : null;
    if (!groupDoc) continue;

    let baseItems = null;
    const hasColItems = Array.isArray(col.items) && col.items.length > 0;

    if (hasColItems) {
      baseItems = col.items.filter((it) => it.source !== "transport" && it.source !== "hostel");
    } else {
      // Legacy record without col.items: only derive if amount matches group total (or group total + current transport/hostel)
      const colAmt = round2(col.amount || 0);
      const grpAmt = round2(groupDoc.totalAmount || 0);
      const allowedTotals = [
        grpAmt,
        round2(grpAmt + th.transportFee),
        round2(grpAmt + th.hostelFee),
        round2(grpAmt + th.transportFee + th.hostelFee),
      ];
      if (!allowedTotals.some((t) => Math.abs(colAmt - t) <= 0.01)) {
        continue;
      }
      baseItems = (groupDoc.items || []).map((it) => ({
        feeTypeId: it.feeTypeId || null,
        feeType: it.feeType,
        amount: round2(it.amount),
        source: "group",
        meta: "",
      }));
    }

    const next = buildEffectiveGroupItems(baseItems, th, {
      includeTransport: !isPurgedTransport(col.note),
      includeHostel: !isPurgedHostel(col.note),
    });

    const amountChanged = Math.abs(round2(col.amount || 0) - next.totalAmount) > 0.009;
    const itemsChanged = !hasColItems || !itemsAreEqual(col.items, next.items);

    if (!amountChanged && !itemsChanged) continue;

    const paid = round2(col.paidAmount || 0);
    const disc = round2(col.discountAmount || 0);
    const fine = round2(col.fineAmount || 0);
    const nextBalance = Math.max(0, round2(next.totalAmount - paid - disc + fine));
    const nextStatus = nextBalance <= 0 ? "Paid" : paid > 0 ? "Partial" : "Pending";
    const feeCode = `${groupDoc.feeTerm} (${next.items.map((i) => i.feeType).join(", ")})`;

    await FeeCollection.updateOne(
      { _id: col._id },
      {
        $set: {
          items: next.items,
          amount: next.totalAmount,
          balance: nextBalance,
          status: nextStatus,
          feeCode,
        },
      }
    );
    updatedCount += 1;
  }

  return { updatedCount, transportHostel: th };
}

async function syncStudentAdmissionTransportHostelResources(school, studentDoc) {
  if (!school || !studentDoc?._id) return;
  const studentId = String(studentDoc._id);

  // Sync TransportResource (assign-student)
  if (studentDoc.transportEnabled && String(studentDoc.pickupPoint || "").trim()) {
    const stopNorm = stripParenSuffix(studentDoc.pickupPoint).toLowerCase();
    const stoppages = await TransportResource.find({
      school,
      resource: "stoppage",
      status: { $ne: "Inactive" },
    }).lean();
    const match = stoppages.find(
      (s) => stripParenSuffix(s.data?.stoppageName || s.data?.name || "").toLowerCase() === stopNorm
    );
    if (match) {
      const stoppageName = String(match.data?.stoppageName || studentDoc.pickupPoint).trim();
      const farePerStudent = Number(match.data?.farePerStudent ?? match.data?.fare ?? 0) || 0;
      await TransportResource.findOneAndUpdate(
        { school, resource: "assign-student", "data.studentId": studentId },
        {
          $set: {
            data: {
              studentId,
              routeId: String(match.data?.routeId || ""),
              routeName: String(match.data?.routeName || ""),
              stoppageId: String(match._id),
              stoppageName,
              farePerStudent,
              label: `${stoppageName} (${farePerStudent})`,
            },
            status: "Active",
          },
        },
        { new: true, upsert: true, setDefaultsOnInsert: true }
      );
    }
  } else if (!studentDoc.transportEnabled) {
    await TransportResource.findOneAndDelete({
      school,
      resource: "assign-student",
      "data.studentId": studentId,
    });
  }

  // Sync HostelResource (assign-fee)
  if (studentDoc.hostelEnabled && String(studentDoc.hostelRoomType || "").trim()) {
    const rtNorm = stripParenSuffix(studentDoc.hostelRoomType).toLowerCase();
    const roomTypes = await HostelResource.find({
      school,
      resource: "room-type",
      status: { $ne: "Inactive" },
    }).lean();
    const match = roomTypes.find(
      (rt) => stripParenSuffix(rt.data?.roomType || rt.data?.name || "").toLowerCase() === rtNorm
    );
    if (match) {
      const roomTypeName = String(match.data?.roomType || studentDoc.hostelRoomType).trim();
      const rent = Number(match.data?.rent ?? match.data?.cost ?? 0) || 0;
      await HostelResource.findOneAndUpdate(
        { school, resource: "assign-fee", "data.studentId": studentId },
        {
          $set: {
            data: {
              studentId,
              roomTypeId: String(match._id),
              roomTypeName,
              rent,
              label: `${roomTypeName} (${rent})`,
            },
            status: "Active",
          },
        },
        { new: true, upsert: true, setDefaultsOnInsert: true }
      );
    }
  } else if (!studentDoc.hostelEnabled) {
    await HostelResource.findOneAndDelete({
      school,
      resource: "assign-fee",
      "data.studentId": studentId,
    });
  }
}

module.exports = {
  TRANSPORT_ITEM_REGEX,
  HOSTEL_ITEM_REGEX,
  NON_TRANSPORT_MODES,
  round2,
  escapeRegex,
  stripParenSuffix,
  extractGroupIdFromNote,
  groupIdNoteRegex,
  isBackDueCollection,
  isPurgedTransport,
  isPurgedHostel,
  isNoAutoTransportHostel,
  buildSchoolTransportHostelLookup,
  resolveStudentTransportHostel,
  buildEffectiveGroupItems,
  syncStudentUnpaidFeeCollections,
  syncStudentAdmissionTransportHostelResources,
};
