const mongoose = require("mongoose");
const StudentFeeGroup = require("../model/studentFee/studentFeeGroup.model");
const FeeTerm = require("../model/studentFee/feeTerm.model");
const FeeRebateRule = require("../model/studentFee/feeRebateRule.model");
const FeeGroupAssignment = require("../model/studentFee/feeGroupAssignment.model");
const FeeAdjustment = require("../model/studentFee/feeAdjustment.model");
const FeeReminder = require("../model/studentFee/feeReminder.model");
const { FeeDemandNotice, FeeDemandTermwise } = require("../model/studentFee/feeDemand.model");
const FeeSchedule = require("../model/studentFee/feeSchedule.model");
const FeePromoteStructure = require("../model/studentFee/feePromote.model");
const StudentFeeReceipt = require("../model/studentFee/studentFeeReceipt.model");
const { FeeBackDue, FeePromoteBackDue } = require("../model/studentFee/feeBackDue.model");
const FeeType = require("../model/feeCollections/feeType.model");
const FeeCollection = require("../model/feeCollections/feeCollection.model");
const LegacyFeePayment = require("../model/feeCollections/feePayment.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const Student = require("../model/role/student.model");
const StudentInfoActivity = require("../model/studentInfoActivity.model");
const School = require("../model/role/school.model");
const ViceAdmin = require("../model/role/viceAdmin.model");
const Accountant = require("../model/role/accountant.model");
const Receptionist = require("../model/role/receptionist.model");
const Teacher = require("../model/role/teacher.model");
const MasterConfiguration = require("../model/masterConfiguration.model");
const InventoryResource = require("../model/inventoryResource.model");
const {
  TRANSPORT_ITEM_REGEX,
  HOSTEL_ITEM_REGEX,
  extractGroupIdFromNote: sharedExtractGroupIdFromNote,
  groupIdNoteRegex,
  buildSchoolTransportHostelLookup,
  resolveStudentTransportHostel,
  buildEffectiveGroupItems,
  syncStudentUnpaidFeeCollections,
} = require("../utils/studentTransportHostelFee");

const APPROVAL_CONFIG_MODULE = "fee_adjustment_approval";
const APPROVAL_CONFIG_NAME = "Fee Adjustment Approval Settings";

async function getApprovalSettingsDoc(school) {
  const doc = await MasterConfiguration.findOne({
    school,
    module: APPROVAL_CONFIG_MODULE,
    name: APPROVAL_CONFIG_NAME,
  }).lean();
  return {
    requireApproval: Boolean(doc?.data?.requireApproval),
    approvers: Array.isArray(doc?.data?.approvers) ? doc.data.approvers : [],
    updatedAt: doc?.updatedAt || null,
  };
}

const schoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;
const escapeRegex = (str = "") => String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const normalizeTermKey = (str = "") => String(str || "").trim().toUpperCase();
const normalizeSectionToken = (val = "") =>
  String(val || "")
    .trim()
    .replace(/^section[\s:-]*/i, "")
    .trim()
    .toUpperCase();

const MONTH_ORDER = {
  APRIL: 1,
  MAY: 2,
  JUNE: 3,
  JULY: 4,
  AUGUST: 5,
  SEPTEMBER: 6,
  OCTOBER: 7,
  NOVEMBER: 8,
  DECEMBER: 9,
  JANUARY: 10,
  FEBRUARY: 11,
  MARCH: 12,
};

const groupTag = (groupId) => `[GROUP:${String(groupId)}]`;

function handleError(res, error, fallback = "Fee payment operation failed") {
  console.error("[studentFeePayment.controller]", error);
  return res.status(500).json({ success: false, message: error?.message || fallback });
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function computeBalance(doc) {
  const amt = Number(doc?.amount) || 0;
  const paid = Number(doc?.paidAmount) || 0;
  const disc = Number(doc?.discountAmount) || 0;
  const fine = Number(doc?.fineAmount) || 0;
  return Math.max(0, round2(amt - paid - disc + fine));
}

function computePayStatus(doc) {
  const bal = computeBalance(doc);
  const paid = Number(doc?.paidAmount) || 0;
  if (bal <= 0) return "PAID";
  if (paid > 0) return "PARTIALLY-PAID";
  return "UN-PAID";
}

function computeCollectionDbStatus(doc) {
  const bal = computeBalance(doc);
  const paid = Number(doc?.paidAmount) || 0;
  if (bal <= 0) return "Paid";
  if (paid > 0) return "Partial";
  return "Pending";
}

function extractGroupIdFromNote(note = "") {
  return sharedExtractGroupIdFromNote(note);
}

function extractSessionFromNote(note = "") {
  const backMatch = String(note || "").match(/\[BACKDUE:([^\]]+)\]/i);
  if (backMatch) return backMatch[1].trim();
  const sessMatch = String(note || "").match(/Session:\s*([^|\n]+)/i);
  return sessMatch ? sessMatch[1].trim() : "";
}

function extractTermFromCol(col, groupDoc) {
  if (groupDoc?.feeTerm) return normalizeTermKey(groupDoc.feeTerm);
  const noteStr = String(col?.note || "");
  if (/\[BACKDUE:/i.test(noteStr) || /^back dues$/i.test(String(col?.feeGroup || ""))) {
    return "BACK DUES";
  }
  const termMatch = noteStr.match(/Term:\s*([^|\n]+)/i);
  if (termMatch) return normalizeTermKey(termMatch[1]);
  const code = String(col?.feeCode || "").trim();
  if (code) {
    const parenIdx = code.indexOf("(");
    return normalizeTermKey(parenIdx > 0 ? code.slice(0, parenIdx) : code);
  }
  return "GENERAL";
}

function matchesSessionForCollection(col, targetSession) {
  if (!targetSession) return true;
  const noteSession = extractSessionFromNote(col?.note);
  if (noteSession) {
    return noteSession.toLowerCase() === String(targetSession).trim().toLowerCase();
  }
  return true;
}

function computeRebateForStudent(student, groupItems = [], activeRules = []) {
  if (!activeRules.length || !groupItems.length) return 0;
  const studentType = String(student?.category || student?.studentType || "General").trim().toLowerCase();
  const studentGender = String(student?.gender || "").trim().toLowerCase();
  let totalDiscount = 0;

  for (const item of groupItems) {
    const itemHead = String(item.feeType || "").trim().toLowerCase();
    const itemAmt = Number(item.amount) || 0;
    if (itemAmt <= 0) continue;

    let itemDiscount = 0;
    for (const rule of activeRules) {
      if (rule.status !== "Active") continue;
      const cType = String(rule.criteriaType || "").trim().toLowerCase();
      const cVal = String(rule.criteriaValue || "").trim().toLowerCase();
      let matched = false;
      if (cType === "student type" || cType === "category") {
        matched = Boolean(cVal) && studentType === cVal;
      } else if (cType === "gender") {
        matched = Boolean(cVal) && studentGender === cVal;
      }
      if (!matched) continue;

      const ruleHead = String(rule.feeHead || "All Fee Heads").trim().toLowerCase();
      if (ruleHead && ruleHead !== "all fee heads" && ruleHead !== "all" && ruleHead !== itemHead) {
        continue;
      }

      const rVal = Number(rule.value) || 0;
      const rMode = String(rule.discountType || "Percentage").toLowerCase();
      const d = rMode === "fixed" ? rVal : (itemAmt * rVal) / 100;
      itemDiscount = Math.max(itemDiscount, Math.min(itemAmt, d));
    }
    totalDiscount += itemDiscount;
  }
  return round2(totalDiscount);
}

async function generateNextReceiptNo(school) {
  const latest = await StudentFeeReceipt.find({ school })
    .select("receiptNo")
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();

  let maxNum = 22000;
  for (const r of latest) {
    const digits = String(r.receiptNo || "").replace(/\D/g, "");
    const parsed = parseInt(digits, 10);
    if (Number.isFinite(parsed) && parsed > maxNum) {
      maxNum = parsed;
    }
  }
  return String(maxNum + 1);
}

async function resolveStudentRecord(school, studentId) {
  const adm = await StudentAdmission.findOne({ _id: studentId, school })
    .populate("class", "class_text class_num")
    .populate("studentUser", "email name student_image")
    .lean();

  if (adm) {
    const classId = adm.class?._id ? String(adm.class._id) : adm.class ? String(adm.class) : "";
    const className = adm.class?.class_text || "";
    const fullName = `${adm.firstName || ""} ${adm.lastName || ""}`.trim() || adm.studentUser?.name || "";
    const username =
      String(adm.username || "").trim() ||
      (adm.studentUser?.email
        ? String(adm.studentUser.email).split("@")[0].toUpperCase()
        : adm.admissionNo || String(adm._id).slice(-6).toUpperCase());
    return {
      _id: String(adm._id),
      source: "admission",
      name: fullName,
      username,
      admissionNo: adm.admissionNo || "",
      folioNo: adm.folioNo || adm.admissionNo || "",
      rollNo: adm.rollNumber || "",
      classId,
      className,
      section: adm.section || "",
      fatherName: adm.fatherName || "",
      motherName: adm.motherName || "",
      contactNo: adm.mobileNumber || adm.fatherPhone || adm.motherPhone || "",
      address: adm.currentAddress || adm.permanentAddress || "",
      studentType: adm.category || "NONE",
      gender: adm.gender || "",
      photo: adm.studentPhoto || adm.studentUser?.student_image || "",
      status: adm.status || (adm.isDisabled ? "Disabled" : "Active"),
      raw: adm,
    };
  }

  const legacy = await Student.findOne({ _id: studentId, school })
    .populate("student_class", "class_text class_num")
    .lean();
  if (!legacy) return null;

  const classId = legacy.student_class?._id
    ? String(legacy.student_class._id)
    : legacy.student_class
      ? String(legacy.student_class)
      : "";
  const className = legacy.student_class?.class_text || "";
  const username = legacy.email
    ? String(legacy.email).split("@")[0].toUpperCase()
    : legacy.roll_number || String(legacy._id).slice(-6).toUpperCase();

  return {
    _id: String(legacy._id),
    source: "student",
    name: legacy.name || "",
    username,
    admissionNo: legacy.roll_number || username,
    folioNo: legacy.roll_number || username,
    rollNo: legacy.roll_number || "",
    classId,
    className,
    section: "",
    fatherName: legacy.guardian || "",
    motherName: "",
    contactNo: legacy.guardian_phone || "",
    address: legacy.address || "",
    studentType: "NONE",
    gender: legacy.gender || "",
    photo: legacy.student_image || "",
    status: "Active",
    raw: legacy,
  };
}

async function syncBackDueFromCollection(school, col) {
  const noteStr = String(col?.note || "");
  const backMatch = noteStr.match(/\[BACKDUE:([^\]]+)\]/i);
  if (!backMatch) return;
  const session = backMatch[1].trim();
  const backDue = await FeeBackDue.findOne({ school, studentId: col.student, session });
  if (!backDue) return;
  const paid = round2(col.paidAmount || 0);
  const bal = computeBalance(col);
  backDue.paidAmount = paid;
  backDue.balance = bal;
  if (bal <= 0) backDue.status = "Recovered";
  else if (paid > 0) backDue.status = "Partial";
  else backDue.status = "Pending";
  await backDue.save();
}

async function persistCollectionAmounts(col, { paidAmount, discountAmount, fineAmount, amount, paymentMode, paymentDate, transactionId, receiptNumber }) {
  if (amount !== undefined) col.amount = Math.max(0, round2(amount));
  if (paidAmount !== undefined) col.paidAmount = Math.max(0, round2(paidAmount));
  if (discountAmount !== undefined) col.discountAmount = Math.max(0, round2(discountAmount));
  if (fineAmount !== undefined) col.fineAmount = Math.max(0, round2(fineAmount));
  if (paymentMode) col.paymentMode = paymentMode;
  if (paymentDate) col.paymentDate = paymentDate;
  if (transactionId !== undefined) col.transactionId = transactionId;
  if (receiptNumber !== undefined) col.receiptNumber = receiptNumber;

  const bal = computeBalance(col);
  const status = computeCollectionDbStatus(col);

  await FeeCollection.updateOne(
    { _id: col._id },
    {
      $set: {
        amount: col.amount,
        paidAmount: col.paidAmount,
        discountAmount: col.discountAmount,
        fineAmount: col.fineAmount,
        balance: bal,
        status,
        paymentMode: col.paymentMode,
        paymentDate: col.paymentDate,
        transactionId: col.transactionId,
        ...(receiptNumber !== undefined ? { receiptNumber } : {}),
      },
    }
  );
  col.balance = bal;
  col.status = status;
  return col;
}

const studentFeePaymentController = {
  // GET /api/student-fee/payment/search-students
  searchPaymentStudents: async (req, res) => {
    try {
      const school = schoolId(req);
      const {
        mode = "student",
        session = "",
        dueDate = "",
        username = "",
        classId = "",
        section = "",
        rollNo = "",
        studyStatus = "CURRENTLY STUDYING",
        admissionNo = "",
        search = "",
      } = req.query || {};

      const cleanSession = String(session || "").trim();
      const statusFilter = String(studyStatus || "").trim().toUpperCase();
      const sectionNorm = normalizeSectionToken(section);
      const hasValidClass = Boolean(classId && mongoose.Types.ObjectId.isValid(classId));

      const admQuery = { school };
      if (hasValidClass) {
        admQuery.$or = [{ class: classId }, { additionalClasses: classId }];
      }

      const [admStudents, legacyStudents, activities] = await Promise.all([
        StudentAdmission.find(admQuery)
          .populate("class", "class_text class_num")
          .populate("studentUser", "email name student_image")
          .sort({ rollNumber: 1, firstName: 1 })
          .lean(),
        Student.find(hasValidClass ? { school, student_class: classId } : { school })
          .populate("student_class", "class_text class_num")
          .sort({ roll_number: 1, name: 1 })
          .lean(),
        StudentInfoActivity.find({
          school,
          resource: { $in: ["dropout", "passout", "leaving"] },
        })
          .select("resource studentId admissionNo")
          .lean(),
      ]);

      const activityByStudent = new Map();
      const activityByAdm = new Map();
      for (const act of activities) {
        const tag = act.resource === "passout" ? "PASSOUT" : "DROPOUT";
        if (act.studentId) activityByStudent.set(String(act.studentId), tag);
        if (act.admissionNo) activityByAdm.set(String(act.admissionNo).toLowerCase(), tag);
      }

      const linkedUserIds = new Set();
      const combined = [];

      for (const s of admStudents) {
        if (s.studentUser?._id) linkedUserIds.add(String(s.studentUser._id));
        const sid = String(s._id);
        const admNo = String(s.admissionNo || "").trim();
        let derivedStatus = "CURRENTLY STUDYING";
        if (activityByStudent.has(sid)) derivedStatus = activityByStudent.get(sid);
        else if (admNo && activityByAdm.has(admNo.toLowerCase())) derivedStatus = activityByAdm.get(admNo.toLowerCase());
        else if (s.isDisabled || String(s.status || "").toLowerCase() === "disabled") derivedStatus = "DROPOUT";
        else if (/passout|alumni|graduated/i.test(String(s.status || ""))) derivedStatus = "PASSOUT";

        const fullName = `${s.firstName || ""} ${s.lastName || ""}`.trim() || s.studentUser?.name || "";
        const uname = String(s.username || "").trim()
          || (s.studentUser?.email ? String(s.studentUser.email).split("@")[0].toUpperCase() : "")
          || admNo || sid.slice(-6).toUpperCase();

        combined.push({
          _id: sid,
          source: "admission",
          username: uname,
          classId: s.class?._id ? String(s.class._id) : "",
          className: s.class?.class_text || "",
          section: s.section || "",
          rollNo: s.rollNumber || "",
          name: fullName,
          fatherName: s.fatherName || "",
          contactNo: s.mobileNumber || s.fatherPhone || s.motherPhone || "",
          admissionNo: admNo,
          studentType: s.category || "NONE",
          studyStatus: derivedStatus,
        });
      }

      for (const ls of legacyStudents) {
        if (linkedUserIds.has(String(ls._id))) continue;
        const sid = String(ls._id);
        const uname = ls.email ? String(ls.email).split("@")[0].toUpperCase() : ls.roll_number || sid.slice(-6).toUpperCase();
        combined.push({
          _id: sid,
          source: "student",
          username: uname,
          classId: ls.student_class?._id ? String(ls.student_class._id) : "",
          className: ls.student_class?.class_text || "",
          section: "",
          rollNo: ls.roll_number || "",
          name: ls.name || "",
          fatherName: ls.guardian || "",
          contactNo: ls.guardian_phone || "",
          admissionNo: ls.roll_number || uname,
          studentType: "NONE",
          studyStatus: "CURRENTLY STUDYING",
        });
      }

      const uFilter = String(username || "").trim().toLowerCase();
      const rFilter = String(rollNo || "").trim().toLowerCase();
      const aFilter = String(admissionNo || "").trim().toLowerCase();
      const qFilter = String(search || "").trim().toLowerCase();

      let filtered = combined.filter((st) => {
        if (statusFilter && statusFilter !== "ALL" && st.studyStatus !== statusFilter) return false;
        if (sectionNorm && normalizeSectionToken(st.section) !== sectionNorm) return false;
        if (uFilter && !st.username.toLowerCase().includes(uFilter)) return false;
        if (rFilter && !String(st.rollNo || "").toLowerCase().includes(rFilter)) return false;
        if (aFilter && !String(st.admissionNo || "").toLowerCase().includes(aFilter)) return false;
        if (qFilter) {
          const hay = `${st.name} ${st.username} ${st.fatherName} ${st.contactNo} ${st.admissionNo} ${st.rollNo} ${st.className}`.toLowerCase();
          if (!hay.includes(qFilter)) return false;
        }
        return true;
      });

      // Attach live fee balances from FeeCollection
      const studentIds = filtered.map((s) => new mongoose.Types.ObjectId(s._id));
      const collections = studentIds.length
        ? await FeeCollection.find({ school, student: { $in: studentIds } })
            .select("student amount paidAmount discountAmount fineAmount balance dueDate note")
            .lean()
        : [];

      const statsByStudent = new Map();
      const cutoffDate = dueDate ? new Date(`${dueDate}T23:59:59.999Z`) : null;
      const validCutoff = cutoffDate && !Number.isNaN(cutoffDate.getTime()) ? cutoffDate : null;

      for (const col of collections) {
        if (!matchesSessionForCollection(col, cleanSession)) continue;
        const sid = String(col.student);
        if (!statsByStudent.has(sid)) {
          statsByStudent.set(sid, { totalFee: 0, totalPaid: 0, amountLeft: 0, dueByDateAmount: 0, overdueCount: 0, nearestDueDate: null });
        }
        const st = statsByStudent.get(sid);
        const bal = computeBalance(col);
        st.totalFee = round2(st.totalFee + (Number(col.amount) || 0));
        st.totalPaid = round2(st.totalPaid + (Number(col.paidAmount) || 0));
        st.amountLeft = round2(st.amountLeft + bal);

        if (bal > 0) {
          const colDue = col.dueDate ? new Date(col.dueDate) : null;
          if (!validCutoff || (colDue && !Number.isNaN(colDue.getTime()) && colDue <= validCutoff)) {
            st.dueByDateAmount = round2(st.dueByDateAmount + bal);
            st.overdueCount += 1;
          }
          if (colDue && !Number.isNaN(colDue.getTime())) {
            if (!st.nearestDueDate || colDue < st.nearestDueDate) st.nearestDueDate = colDue;
          }
        }
      }

      filtered = filtered.map((st) => {
        const stats = statsByStudent.get(st._id) || {
          totalFee: 0,
          totalPaid: 0,
          amountLeft: 0,
          dueByDateAmount: 0,
          overdueCount: 0,
          nearestDueDate: null,
        };
        return { ...st, ...stats };
      });

      if (String(mode).toLowerCase() === "due_date") {
        filtered = filtered.filter((st) => (validCutoff ? st.dueByDateAmount > 0 : st.amountLeft > 0));
      }

      res.json({
        success: true,
        data: {
          mode,
          session: cleanSession,
          students: filtered,
          totalCount: filtered.length,
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to search students for fee payment");
    }
  },

  // GET /api/student-fee/payment/student/:studentId
  getMyFees: async (req, res) => {
    try {
      const school = schoolId(req);
      const userId = req.user?.id || req.user?._id;
      const roleUpper = String(req.user?.portalRole || req.user?.role || "").trim().toUpperCase();

      const admissionFilter =
        roleUpper === "PARENT"
          ? { school, parentUser: userId }
          : { school, studentUser: userId };

      let admission = school && userId
        ? await StudentAdmission.findOne(admissionFilter).select("_id").lean().catch(() => null)
        : null;

      let studentDoc = null;
      if (!admission && roleUpper !== "PARENT" && userId && mongoose.Types.ObjectId.isValid(userId)) {
        studentDoc = await Student.findById(userId)
          .select("name email roll_number student_class")
          .populate("student_class", "class_text")
          .lean()
          .catch(() => null);
        if (studentDoc && school) {
          const fallbackOr = [];
          if (studentDoc.email) fallbackOr.push({ email: studentDoc.email });
          if (studentDoc.roll_number) fallbackOr.push({ rollNumber: studentDoc.roll_number });
          if (fallbackOr.length > 0) {
            admission = await StudentAdmission.findOne({ school, $or: fallbackOr })
              .select("_id")
              .lean()
              .catch(() => null);
          }
        }
      }

      if (admission?._id) {
        const delegatedReq = Object.create(req);
        delegatedReq.params = { ...(req.params || {}), studentId: String(admission._id) };
        return module.exports.getStudentPaymentDashboard(delegatedReq, res);
      }

      const schoolDoc = school
        ? await School.findById(school).select("school_name address phone email school_image").lean().catch(() => null)
        : null;

      return res.json({
        success: true,
        data: {
          session: String(req.query?.session || "").trim(),
          school: schoolDoc || { school_name: "School", address: "", phone: "", email: "" },
          student: {
            name: studentDoc?.name || req.user?.name || req.user?.username || "Student",
            className: studentDoc?.student_class?.class_text || "",
            admissionNo: "",
            rollNumber: studentDoc?.roll_number || "",
            amountLeft: 0,
          },
          summary: {
            totalFee: 0,
            totalPaid: 0,
            totalDiscount: 0,
            totalFine: 0,
            amountLeft: 0,
            paidCount: 0,
            partialCount: 0,
            unpaidCount: 0,
          },
          feeDetails: [],
          receipts: [],
          adjustments: [],
        },
      });
    } catch (error) {
      return handleError(res, error, "Unable to load your fee details");
    }
  },

  getStudentPaymentDashboard: async (req, res) => {
    try {
      const school = schoolId(req);
      const { studentId } = req.params;
      const cleanSession = String(req.query?.session || "").trim();

      if (!mongoose.Types.ObjectId.isValid(studentId)) {
        return res.status(400).json({ success: false, message: "Invalid student ID" });
      }

      const student = await resolveStudentRecord(school, studentId);
      if (!student) {
        return res.status(404).json({ success: false, message: "Student not found" });
      }

      const lookup = await buildSchoolTransportHostelLookup(school);
      const th = resolveStudentTransportHostel(student, lookup);
      await syncStudentUnpaidFeeCollections(school, studentId, { studentDoc: student, lookup });

      const groupFilter = { school, status: "Active" };
      if (cleanSession) groupFilter.session = cleanSession;
      if (student.classId && mongoose.Types.ObjectId.isValid(student.classId)) {
        groupFilter.classId = student.classId;
      }

      const [schoolDoc, rawCollections, receipts, adjustments, availableGroups, feeTerms, feeTypes] = await Promise.all([
        School.findById(school).select("school_name address phone email school_image").lean(),
        FeeCollection.find({ school, student: studentId }).sort({ dueDate: 1, createdAt: 1 }).lean(),
        StudentFeeReceipt.find({
          school,
          studentId,
          status: "Active",
          ...(cleanSession ? { session: cleanSession } : {}),
        })
          .sort({ datePaid: -1, createdAt: -1 })
          .lean(),
        FeeAdjustment.find({
          school,
          studentId,
          status: { $ne: "Rejected" },
          ...(cleanSession ? { session: cleanSession } : {}),
        })
          .sort({ createdAt: -1 })
          .lean(),
        StudentFeeGroup.find(groupFilter).sort({ termOrder: 1, createdAt: 1 }).lean(),
        FeeTerm.find({ school, ...(cleanSession ? { session: cleanSession } : {}) }).lean(),
        FeeType.find({ school, status: { $ne: "Inactive" } }).sort({ name: 1 }).lean(),
      ]);

      // Fetch any referenced StudentFeeGroups for breakdown items
      const referencedGroupIds = [
        ...new Set(
          rawCollections
            .map((c) => extractGroupIdFromNote(c.note))
            .filter((id) => id && mongoose.Types.ObjectId.isValid(id))
        ),
      ];
      const referencedGroups = referencedGroupIds.length
        ? await StudentFeeGroup.find({ _id: { $in: referencedGroupIds }, school }).lean()
        : [];
      const groupById = new Map(referencedGroups.map((g) => [String(g._id), g]));
      const termOrderMap = new Map(feeTerms.map((t) => [normalizeTermKey(t.name), Number(t.order) || 0]));

      const assignedGroupIds = new Set();
      const feeDetails = [];

      for (const col of rawCollections) {
        if (!matchesSessionForCollection(col, cleanSession)) continue;
        const gid = extractGroupIdFromNote(col.note);
        if (gid) assignedGroupIds.add(gid);
        const groupDoc = gid ? groupById.get(gid) : null;
        const term = extractTermFromCol(col, groupDoc);
        const order =
          term === "BACK DUES"
            ? 0
            : groupDoc?.termOrder || termOrderMap.get(term) || MONTH_ORDER[term] || 50;

        const bal = computeBalance(col);
        const paid = round2(col.paidAmount || 0);
        const totalFee = round2(col.amount || 0);
        const discount = round2(col.discountAmount || 0);
        const fine = round2(col.fineAmount || 0);
        const payStatus = computePayStatus(col);

        const rawItems =
          Array.isArray(col.items) && col.items.length
            ? col.items
            : Array.isArray(groupDoc?.items) && groupDoc.items.length
              ? groupDoc.items
              : [{ feeType: col.feeCode || col.feeGroup || "Fee", amount: totalFee, source: "group", meta: "" }];

        const items = rawItems.map((it) => ({
          feeType: it.feeType,
          amount: round2(it.amount),
          source:
            it.source ||
            (TRANSPORT_ITEM_REGEX.test(String(it.feeType || ""))
              ? "transport"
              : HOSTEL_ITEM_REGEX.test(String(it.feeType || ""))
                ? "hostel"
                : "group"),
          meta: it.meta || "",
        }));

        const transportAmount = round2(
          items
            .filter((it) => it.source === "transport" || TRANSPORT_ITEM_REGEX.test(String(it.feeType || "")))
            .reduce((s, it) => s + (Number(it.amount) || 0), 0)
        );
        const hostelAmount = round2(
          items
            .filter((it) => it.source === "hostel" || HOSTEL_ITEM_REGEX.test(String(it.feeType || "")))
            .reduce((s, it) => s + (Number(it.amount) || 0), 0)
        );

        feeDetails.push({
          _id: String(col._id),
          groupId: gid,
          groupName: col.feeGroup || groupDoc?.name || "Fee Group",
          term,
          termOrder: order,
          feeCode: col.feeCode || "",
          totalFee,
          paidAmount: paid,
          discountAmount: discount,
          fineAmount: fine,
          feeBalance: bal,
          dueDate: col.dueDate || groupDoc?.dueDate || null,
          payStatus,
          note: col.note || "",
          items,
          transportAmount,
          hostelAmount,
          canRemove: paid <= 0,
          canSetDueDate: bal > 0,
        });
      }

      feeDetails.sort((a, b) => a.termOrder - b.termOrder || a.term.localeCompare(b.term));

      const summary = feeDetails.reduce(
        (acc, row) => {
          acc.totalFee = round2(acc.totalFee + row.totalFee);
          acc.totalPaid = round2(acc.totalPaid + row.paidAmount);
          acc.totalDiscount = round2(acc.totalDiscount + row.discountAmount);
          acc.totalFine = round2(acc.totalFine + row.fineAmount);
          acc.amountLeft = round2(acc.amountLeft + row.feeBalance);
          if (row.payStatus === "PAID") acc.paidCount += 1;
          else if (row.payStatus === "PARTIALLY-PAID") acc.partialCount += 1;
          else acc.unpaidCount += 1;
          return acc;
        },
        {
          totalFee: 0,
          totalPaid: 0,
          totalDiscount: 0,
          totalFine: 0,
          amountLeft: 0,
          paidCount: 0,
          partialCount: 0,
          unpaidCount: 0,
        }
      );

      res.json({
        success: true,
        data: {
          session: cleanSession,
          school: schoolDoc || { school_name: "School", address: "", phone: "", email: "" },
          student: {
            ...student,
            transportEnabled: th.transportEnabled,
            transportFee: th.transportFee,
            transportLabel: th.transportLabel,
            hostelEnabled: th.hostelEnabled,
            hostelFee: th.hostelFee,
            hostelLabel: th.hostelLabel,
            amountLeft: summary.amountLeft,
          },
          summary,
          feeDetails,
          receipts: receipts.map((r) => ({
            ...r,
            _id: String(r._id),
          })),
          adjustments: adjustments.map((a) => ({
            ...a,
            _id: String(a._id),
            feeTerm: a.feeTerm || "-",
            feeType: a.feeType || "General",
            description: a.reason || "",
          })),
          availableGroups: availableGroups.map((g) => {
            const effective = buildEffectiveGroupItems(g.items, th);
            return {
              _id: String(g._id),
              name: g.name,
              feeTerm: g.feeTerm,
              baseAmount: round2(g.totalAmount),
              totalAmount: effective.totalAmount,
              effectiveTotal: effective.totalAmount,
              transportAddon: effective.addedTransport,
              hostelAddon: effective.addedHostel,
              dueDate: g.dueDate || null,
              alreadyAssigned: assignedGroupIds.has(String(g._id)),
              items: effective.items,
            };
          }),
          feeTypes: feeTypes.map((ft) => ({
            _id: String(ft._id),
            name: ft.name,
          })),
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to load student fee payment dashboard");
    }
  },

  // POST /api/student-fee/payment/student/:studentId/assign-group
  assignStudentFeeGroup: async (req, res) => {
    try {
      const school = schoolId(req);
      const { studentId } = req.params;
      const { session = "", groupIds = [], groupId = "" } = req.body || {};

      if (!mongoose.Types.ObjectId.isValid(studentId)) {
        return res.status(400).json({ success: false, message: "Invalid student ID" });
      }
      const ids = [
        ...new Set(
          [...(Array.isArray(groupIds) ? groupIds : []), groupId]
            .filter((id) => id && mongoose.Types.ObjectId.isValid(id))
            .map(String)
        ),
      ];
      if (!ids.length) {
        return res.status(400).json({ success: false, message: "Please select at least one Fee Group" });
      }

      const [student, groups, activeRebates, lookup] = await Promise.all([
        resolveStudentRecord(school, studentId),
        StudentFeeGroup.find({ _id: { $in: ids }, school, status: "Active" }),
        FeeRebateRule.find({ school, status: "Active" }).lean(),
        buildSchoolTransportHostelLookup(school),
      ]);

      if (!student) return res.status(404).json({ success: false, message: "Student not found" });
      if (!groups.length) return res.status(404).json({ success: false, message: "Selected fee group(s) not found" });

      const th = resolveStudentTransportHostel(student, lookup);

      let assigned = 0;
      let skipped = 0;
      let transportAddedCount = 0;
      let hostelAddedCount = 0;

      for (const group of groups) {
        const tag = groupTag(group._id);
        const exists = await FeeCollection.findOne({
          school,
          student: studentId,
          note: groupIdNoteRegex(group._id),
        }).lean();

        if (exists) {
          skipped += 1;
          continue;
        }

        const effective = buildEffectiveGroupItems(group.items, th);
        if (effective.addedTransport > 0) transportAddedCount += 1;
        if (effective.addedHostel > 0) hostelAddedCount += 1;

        const discount = computeRebateForStudent(student.raw || student, effective.items, activeRebates);
        const netBalance = Math.max(0, round2(effective.totalAmount - discount));

        await FeeCollection.create({
          school,
          student: studentId,
          feeGroup: group.name,
          feeCode: `${group.feeTerm} (${effective.items.map((i) => i.feeType).join(", ")})`,
          dueDate: group.dueDate || new Date(),
          amount: effective.totalAmount,
          paidAmount: 0,
          discountAmount: discount,
          fineAmount: 0,
          balance: netBalance,
          status: netBalance <= 0 ? "Paid" : "Pending",
          items: effective.items,
          note: `${tag} Session: ${group.session || session} | Class: ${group.className} | Term: ${group.feeTerm}`,
          collectedBy: req.user?.id || school,
        });

        const assignedSet = new Set((group.assignedStudentIds || []).map(String));
        assignedSet.add(String(studentId));
        group.assignedStudentIds = Array.from(assignedSet);
        group.assignedCount = assignedSet.size;
        group.lastAssignedAt = new Date();
        await group.save();

        // Sync FeeGroupAssignment record
        const cleanSess = group.session || session;
        if (cleanSess) {
          let fga = await FeeGroupAssignment.findOne({ school, studentId, session: cleanSess });
          const entry = {
            groupId: group._id,
            name: group.name,
            feeTerm: group.feeTerm,
            amount: effective.totalAmount,
          };
          if (fga) {
            const existsInFga = (fga.groups || []).some((g) => String(g.groupId) === String(group._id));
            if (!existsInFga) {
              fga.groups.push(entry);
              fga.totalAmount = round2(fga.groups.reduce((s, g) => s + (Number(g.amount) || 0), 0));
              await fga.save();
            }
          } else {
            await FeeGroupAssignment.create({
              school,
              studentId,
              studentName: student.name,
              admissionNo: student.admissionNo,
              className: student.className,
              section: student.section,
              session: cleanSess,
              groups: [entry],
              totalAmount: entry.amount,
              status: "Active",
              createdBy: req.user?.id || null,
            });
          }
        }
        assigned += 1;
      }

      if (assigned === 0 && skipped > 0) {
        return res.status(400).json({
          success: false,
          message: "Selected fee group(s) are already assigned to this student",
        });
      }

      const addonParts = [];
      if (transportAddedCount > 0) addonParts.push(`Transport ₹${th.transportFee.toLocaleString("en-IN")}`);
      if (hostelAddedCount > 0) addonParts.push(`Hostel ₹${th.hostelFee.toLocaleString("en-IN")}`);

      res.status(201).json({
        success: true,
        message: `Assigned ${assigned} fee group(s)${addonParts.length ? ` with ${addonParts.join(" + ")}` : ""}${skipped ? ` (${skipped} already assigned)` : ""}`,
        data: { assigned, skipped, transportAddedCount, hostelAddedCount },
      });
    } catch (error) {
      handleError(res, error, "Unable to assign fee group to student");
    }
  },

  // POST /api/student-fee/payment/student/:studentId/collect
  collectStudentPayment: async (req, res) => {
    try {
      const school = schoolId(req);
      const { studentId } = req.params;
      const {
        session = "",
        amountPaid = 0,
        feeDiscount = 0,
        fineAmount = 0,
        paymentMode = "Cash",
        transactionId = "",
        datePaid,
        remarks = "",
        allocations: requestedAllocations = [],
      } = req.body || {};

      if (!mongoose.Types.ObjectId.isValid(studentId)) {
        return res.status(400).json({ success: false, message: "Invalid student ID" });
      }

      const student = await resolveStudentRecord(school, studentId);
      if (!student) return res.status(404).json({ success: false, message: "Student not found" });

      const cleanSession = String(session || "").trim();
      const totalPaidNum = Math.max(0, round2(amountPaid));
      const totalDiscountNum = Math.max(0, round2(feeDiscount));
      const totalFineNum = Math.max(0, round2(fineAmount));

      if (totalPaidNum <= 0 && totalDiscountNum <= 0) {
        return res.status(400).json({
          success: false,
          message: "Please enter a valid Amount Paid or Fee Discount greater than 0",
        });
      }

      const allCols = await FeeCollection.find({ school, student: studentId }).sort({ dueDate: 1, createdAt: 1 });
      const sessionCols = allCols.filter((c) => matchesSessionForCollection(c, cleanSession));
      const colMap = new Map(sessionCols.map((c) => [String(c._id), c]));

      const payDateObj = datePaid ? new Date(datePaid) : new Date();
      const validPayDate = Number.isNaN(payDateObj.getTime()) ? new Date() : payDateObj;
      const receiptNo = await generateNextReceiptNo(school);

      const finalAllocations = [];

      // Case A: Explicit allocations from UI
      const validReqAllocs = Array.isArray(requestedAllocations)
        ? requestedAllocations.filter(
            (a) =>
              a?.feeCollectionId &&
              colMap.has(String(a.feeCollectionId)) &&
              ((Number(a.paidAmount) || 0) > 0 || (Number(a.discountAmount) || 0) > 0 || (Number(a.fineAmount) || 0) > 0)
          )
        : [];

      if (validReqAllocs.length > 0) {
        for (const reqA of validReqAllocs) {
          const col = colMap.get(String(reqA.feeCollectionId));
          const pAmt = Math.max(0, round2(reqA.paidAmount || 0));
          const dAmt = Math.max(0, round2(reqA.discountAmount || 0));
          const fAmt = Math.max(0, round2(reqA.fineAmount || 0));

          await persistCollectionAmounts(col, {
            paidAmount: round2((col.paidAmount || 0) + pAmt),
            discountAmount: round2((col.discountAmount || 0) + dAmt),
            fineAmount: round2((col.fineAmount || 0) + fAmt),
            paymentMode,
            paymentDate: validPayDate,
            transactionId: String(transactionId || "").trim(),
          });
          await syncBackDueFromCollection(school, col);

          finalAllocations.push({
            feeCollectionId: col._id,
            groupName: col.feeGroup || "",
            term: extractTermFromCol(col),
            paidAmount: pAmt,
            discountAmount: dAmt,
            fineAmount: fAmt,
          });
        }
      } else {
        // Case B: Auto FIFO distribution across unpaid / partially paid rows in term order
        const unpaidCols = sessionCols
          .map((c) => ({ col: c, bal: computeBalance(c), term: extractTermFromCol(c) }))
          .filter((x) => x.bal > 0)
          .sort((a, b) => {
            const oa = a.term === "BACK DUES" ? 0 : MONTH_ORDER[a.term] || 50;
            const ob = b.term === "BACK DUES" ? 0 : MONTH_ORDER[b.term] || 50;
            return oa - ob;
          });

        if (!unpaidCols.length) {
          return res.status(400).json({
            success: false,
            message: "No pending fee balance found for this student in the selected session",
          });
        }

        let remPay = totalPaidNum;
        let remDisc = totalDiscountNum;
        let remFine = totalFineNum;

        for (let i = 0; i < unpaidCols.length; i += 1) {
          if (remPay <= 0 && remDisc <= 0 && remFine <= 0) break;
          const { col, bal, term } = unpaidCols[i];

          const applyFine = i === 0 ? remFine : 0;
          remFine = round2(remFine - applyFine);

          const effectiveDue = round2(bal + applyFine);
          const applyDisc = Math.min(effectiveDue, remDisc);
          remDisc = round2(remDisc - applyDisc);

          const afterDiscDue = Math.max(0, round2(effectiveDue - applyDisc));
          const applyPay = i === unpaidCols.length - 1 ? remPay : Math.min(afterDiscDue, remPay);
          remPay = round2(remPay - applyPay);

          if (applyPay <= 0 && applyDisc <= 0 && applyFine <= 0) continue;

          await persistCollectionAmounts(col, {
            paidAmount: round2((col.paidAmount || 0) + applyPay),
            discountAmount: round2((col.discountAmount || 0) + applyDisc),
            fineAmount: round2((col.fineAmount || 0) + applyFine),
            paymentMode,
            paymentDate: validPayDate,
            transactionId: String(transactionId || "").trim(),
          });
          await syncBackDueFromCollection(school, col);

          finalAllocations.push({
            feeCollectionId: col._id,
            groupName: col.feeGroup || "",
            term,
            paidAmount: applyPay,
            discountAmount: applyDisc,
            fineAmount: applyFine,
          });
        }
      }

      const actualPaid = round2(finalAllocations.reduce((s, a) => s + a.paidAmount, 0)) || totalPaidNum;
      const actualDiscount = round2(finalAllocations.reduce((s, a) => s + a.discountAmount, 0)) || totalDiscountNum;
      const actualFine = round2(finalAllocations.reduce((s, a) => s + a.fineAmount, 0)) || totalFineNum;

      const collectorName =
        req.user?.username ||
        req.user?.name ||
        req.user?.owner_name ||
        (req.user?.email ? String(req.user.email).split("@")[0].toUpperCase() : "ADMIN");

      const receipt = await StudentFeeReceipt.create({
        school,
        studentId,
        studentName: student.name,
        username: student.username,
        admissionNo: student.admissionNo,
        className: student.className,
        section: student.section,
        session: cleanSession || "Current",
        receiptNo,
        collectedBy: req.user?.id || school,
        collectedByUser: collectorName,
        amountPaid: actualPaid,
        feeDiscount: actualDiscount,
        fineAmount: actualFine,
        paymentMode,
        transactionId: String(transactionId || "").trim(),
        datePaid: validPayDate,
        remarks: String(remarks || "").trim(),
        allocations: finalAllocations,
        status: "Active",
      });

      res.status(201).json({
        success: true,
        message: `Receipt #${receiptNo} saved — ₹${actualPaid.toLocaleString("en-IN")} collected`,
        data: receipt.toObject(),
      });
    } catch (error) {
      handleError(res, error, "Unable to collect fee payment");
    }
  },

  // PUT /api/student-fee/payment/receipt/:receiptId
  updateStudentReceipt: async (req, res) => {
    try {
      const school = schoolId(req);
      const { receiptId } = req.params;
      if (!mongoose.Types.ObjectId.isValid(receiptId)) {
        return res.status(400).json({ success: false, message: "Invalid receipt ID" });
      }

      const receipt = await StudentFeeReceipt.findOne({ _id: receiptId, school });
      if (!receipt) return res.status(404).json({ success: false, message: "Receipt not found" });

      const {
        amountPaid,
        feeDiscount,
        fineAmount,
        paymentMode,
        transactionId,
        datePaid,
        remarks,
      } = req.body || {};

      const newPaid = amountPaid !== undefined ? Math.max(0, round2(amountPaid)) : receipt.amountPaid;
      const newDisc = feeDiscount !== undefined ? Math.max(0, round2(feeDiscount)) : receipt.feeDiscount;
      const newFine = fineAmount !== undefined ? Math.max(0, round2(fineAmount)) : receipt.fineAmount;

      if (newPaid <= 0 && newDisc <= 0) {
        return res.status(400).json({ success: false, message: "Amount Paid or Fee Discount must be greater than 0" });
      }

      // Step 1: Revert previous allocations cleanly
      for (const alloc of receipt.allocations || []) {
        const col = await FeeCollection.findOne({ _id: alloc.feeCollectionId, school });
        if (!col) continue;
        await persistCollectionAmounts(col, {
          paidAmount: Math.max(0, round2((col.paidAmount || 0) - (alloc.paidAmount || 0))),
          discountAmount: Math.max(0, round2((col.discountAmount || 0) - (alloc.discountAmount || 0))),
          fineAmount: Math.max(0, round2((col.fineAmount || 0) - (alloc.fineAmount || 0))),
        });
        await syncBackDueFromCollection(school, col);
      }

      // Step 2: Re-apply new amounts FIFO across student's session FeeCollections
      const allCols = await FeeCollection.find({ school, student: receipt.studentId }).sort({ dueDate: 1, createdAt: 1 });
      const sessionCols = allCols
        .filter((c) => matchesSessionForCollection(c, receipt.session))
        .map((c) => ({ col: c, bal: computeBalance(c), term: extractTermFromCol(c) }))
        .filter((x) => x.bal > 0)
        .sort((a, b) => {
          const oa = a.term === "BACK DUES" ? 0 : MONTH_ORDER[a.term] || 50;
          const ob = b.term === "BACK DUES" ? 0 : MONTH_ORDER[b.term] || 50;
          return oa - ob;
        });

      const validPayDate = datePaid ? new Date(datePaid) : receipt.datePaid;
      const finalDate = Number.isNaN(validPayDate.getTime()) ? receipt.datePaid : validPayDate;
      const newAllocs = [];

      let remPay = newPaid;
      let remDisc = newDisc;
      let remFine = newFine;

      for (let i = 0; i < sessionCols.length; i += 1) {
        if (remPay <= 0 && remDisc <= 0 && remFine <= 0) break;
        const { col, bal, term } = sessionCols[i];
        const applyFine = i === 0 ? remFine : 0;
        remFine = round2(remFine - applyFine);

        const effectiveDue = round2(bal + applyFine);
        const applyDisc = Math.min(effectiveDue, remDisc);
        remDisc = round2(remDisc - applyDisc);

        const afterDiscDue = Math.max(0, round2(effectiveDue - applyDisc));
        const applyPay = i === sessionCols.length - 1 ? remPay : Math.min(afterDiscDue, remPay);
        remPay = round2(remPay - applyPay);

        if (applyPay <= 0 && applyDisc <= 0 && applyFine <= 0) continue;

        await persistCollectionAmounts(col, {
          paidAmount: round2((col.paidAmount || 0) + applyPay),
          discountAmount: round2((col.discountAmount || 0) + applyDisc),
          fineAmount: round2((col.fineAmount || 0) + applyFine),
          paymentMode: paymentMode || receipt.paymentMode,
          paymentDate: finalDate,
          transactionId: transactionId !== undefined ? String(transactionId).trim() : receipt.transactionId,
        });
        await syncBackDueFromCollection(school, col);

        newAllocs.push({
          feeCollectionId: col._id,
          groupName: col.feeGroup || "",
          term,
          paidAmount: applyPay,
          discountAmount: applyDisc,
          fineAmount: applyFine,
        });
      }

      receipt.amountPaid = newPaid;
      receipt.feeDiscount = newDisc;
      receipt.fineAmount = newFine;
      if (paymentMode) receipt.paymentMode = paymentMode;
      if (transactionId !== undefined) receipt.transactionId = String(transactionId).trim();
      receipt.datePaid = finalDate;
      if (remarks !== undefined) receipt.remarks = String(remarks).trim();
      receipt.allocations = newAllocs;
      await receipt.save();

      res.json({
        success: true,
        message: `Receipt #${receipt.receiptNo} updated successfully`,
        data: receipt.toObject(),
      });
    } catch (error) {
      handleError(res, error, "Unable to update payment receipt");
    }
  },

  // DELETE /api/student-fee/payment/receipt/:receiptId
  deleteStudentReceipt: async (req, res) => {
    try {
      const school = schoolId(req);
      const { receiptId } = req.params;
      if (!mongoose.Types.ObjectId.isValid(receiptId)) {
        return res.status(400).json({ success: false, message: "Invalid receipt ID" });
      }

      const receipt = await StudentFeeReceipt.findOne({ _id: receiptId, school });
      if (!receipt) return res.status(404).json({ success: false, message: "Receipt not found" });

      for (const alloc of receipt.allocations || []) {
        const col = await FeeCollection.findOne({ _id: alloc.feeCollectionId, school });
        if (!col) continue;
        await persistCollectionAmounts(col, {
          paidAmount: Math.max(0, round2((col.paidAmount || 0) - (alloc.paidAmount || 0))),
          discountAmount: Math.max(0, round2((col.discountAmount || 0) - (alloc.discountAmount || 0))),
          fineAmount: Math.max(0, round2((col.fineAmount || 0) - (alloc.fineAmount || 0))),
        });
        await syncBackDueFromCollection(school, col);
      }

      await StudentFeeReceipt.deleteOne({ _id: receipt._id });

      res.json({
        success: true,
        message: `Receipt #${receipt.receiptNo} deleted and student fee balance restored`,
        data: String(receipt._id),
      });
    } catch (error) {
      handleError(res, error, "Unable to delete payment receipt");
    }
  },

  // DELETE /api/student-fee/payment/fee-detail/:feeCollectionId
  removeStudentFeeDetail: async (req, res) => {
    try {
      const school = schoolId(req);
      const { feeCollectionId } = req.params;
      if (!mongoose.Types.ObjectId.isValid(feeCollectionId)) {
        return res.status(400).json({ success: false, message: "Invalid fee detail ID" });
      }

      const col = await FeeCollection.findOne({ _id: feeCollectionId, school });
      if (!col) return res.status(404).json({ success: false, message: "Fee detail not found" });
      if ((Number(col.paidAmount) || 0) > 0) {
        return res.status(400).json({
          success: false,
          message: "Cannot remove a partially or fully paid fee item. Delete the payment receipt first.",
        });
      }

      const gid = extractGroupIdFromNote(col.note);
      await FeeCollection.deleteOne({ _id: col._id });

      if (gid && mongoose.Types.ObjectId.isValid(gid)) {
        const group = await StudentFeeGroup.findOne({ _id: gid, school });
        if (group) {
          group.assignedStudentIds = (group.assignedStudentIds || []).filter(
            (id) => String(id) !== String(col.student)
          );
          group.assignedCount = group.assignedStudentIds.length;
          await group.save();
        }
      }

      res.json({
        success: true,
        message: `${col.feeGroup} (${extractTermFromCol(col)}) removed from student fee details`,
        data: String(col._id),
      });
    } catch (error) {
      handleError(res, error, "Unable to remove fee detail");
    }
  },

  // PATCH /api/student-fee/payment/fee-detail/:feeCollectionId/due-date
  setFeeDetailDueDate: async (req, res) => {
    try {
      const school = schoolId(req);
      const { feeCollectionId } = req.params;
      const { dueDate } = req.body || {};

      if (!mongoose.Types.ObjectId.isValid(feeCollectionId)) {
        return res.status(400).json({ success: false, message: "Invalid fee detail ID" });
      }
      if (!dueDate) {
        return res.status(400).json({ success: false, message: "Please select a Due Date" });
      }
      const parsed = new Date(dueDate);
      if (Number.isNaN(parsed.getTime())) {
        return res.status(400).json({ success: false, message: "Invalid Due Date format" });
      }

      const updated = await FeeCollection.findOneAndUpdate(
        { _id: feeCollectionId, school },
        { $set: { dueDate: parsed } },
        { new: true }
      ).lean();

      if (!updated) return res.status(404).json({ success: false, message: "Fee detail not found" });

      res.json({
        success: true,
        message: `Due date updated to ${parsed.toLocaleDateString("en-IN")}`,
        data: { _id: String(updated._id), dueDate: updated.dueDate },
      });
    } catch (error) {
      handleError(res, error, "Unable to update due date");
    }
  },

  // POST /api/student-fee/payment/student/:studentId/purge-head  (Transport or Hostel)
  purgeStudentFeeHead: async (req, res) => {
    try {
      const school = schoolId(req);
      const { studentId } = req.params;
      const headType = String(req.body?.headType || req.params?.headType || "").trim();
      const cleanSession = String(req.body?.session || "").trim();

      if (!mongoose.Types.ObjectId.isValid(studentId)) {
        return res.status(400).json({ success: false, message: "Invalid student ID" });
      }
      if (!/^(transport|hostel)$/i.test(headType)) {
        return res.status(400).json({ success: false, message: "Invalid fee head type (must be Transport or Hostel)" });
      }

      const headRegex = /^transport$/i.test(headType) ? TRANSPORT_ITEM_REGEX : HOSTEL_ITEM_REGEX;
      const allCols = await FeeCollection.find({ school, student: studentId });
      const sessionCols = allCols.filter((c) => matchesSessionForCollection(c, cleanSession));

      const groupIds = [
        ...new Set(
          sessionCols.map((c) => extractGroupIdFromNote(c.note)).filter((id) => id && mongoose.Types.ObjectId.isValid(id))
        ),
      ];
      const groups = groupIds.length
        ? await StudentFeeGroup.find({ _id: { $in: groupIds }, school }).lean()
        : [];
      const groupById = new Map(groups.map((g) => [String(g._id), g]));

      let purgedCount = 0;
      let totalReduced = 0;

      for (const col of sessionCols) {
        const bal = computeBalance(col);
        if (bal <= 0) continue;

        const gid = extractGroupIdFromNote(col.note);
        const groupDoc = gid ? groupById.get(gid) : null;

        // Check if this collection is standalone Transport/Hostel
        if (headRegex.test(String(col.feeGroup || "")) && (Number(col.paidAmount) || 0) <= 0) {
          totalReduced = round2(totalReduced + bal);
          await FeeCollection.deleteOne({ _id: col._id });
          purgedCount += 1;
          continue;
        }

        // Check if group items include Transport/Hostel and it hasn't been purged on this row yet
        const purgeMarker = `[PURGED:${headType.toUpperCase()}]`;
        if (String(col.note || "").includes(purgeMarker)) continue;

        let headAmt = 0;
        let updatedItems = null;
        let updatedFeeCode = null;
        if (Array.isArray(col.items) && col.items.length > 0) {
          const isMatchItem = (it) =>
            it.source === headType.toLowerCase() || headRegex.test(String(it.feeType || ""));
          const matchedItems = col.items.filter(isMatchItem);
          if (matchedItems.length > 0) {
            headAmt = round2(matchedItems.reduce((s, it) => s + (Number(it.amount) || 0), 0));
            updatedItems = col.items.filter((it) => !isMatchItem(it));
            const term = extractTermFromCol(col, groupDoc);
            updatedFeeCode = `${term} (${updatedItems.map((i) => i.feeType).join(", ") || "No Items"})`;
          }
        } else if (groupDoc?.items?.length) {
          headAmt = round2(
            groupDoc.items
              .filter((it) => headRegex.test(String(it.feeType || "")))
              .reduce((s, it) => s + (Number(it.amount) || 0), 0)
          );
        } else if (headRegex.test(String(col.feeCode || "")) && (Number(col.paidAmount) || 0) <= 0) {
          headAmt = bal;
        }

        if (headAmt > 0) {
          const deduct = Math.min(bal, headAmt);
          const newAmt = Math.max(round2(col.paidAmount || 0), round2((col.amount || 0) - deduct));
          col.note = `${col.note || ""} ${purgeMarker}`.trim();
          const metaSet = { note: col.note };
          if (updatedItems !== null) metaSet.items = updatedItems;
          if (updatedFeeCode !== null) metaSet.feeCode = updatedFeeCode;
          await FeeCollection.updateOne({ _id: col._id }, { $set: metaSet });
          await persistCollectionAmounts(col, { amount: newAmt });
          totalReduced = round2(totalReduced + deduct);
          purgedCount += 1;
        }
      }

      if (purgedCount === 0) {
        return res.json({
          success: true,
          message: `No unpaid ${headType} fee found to purge for this student`,
          data: { purgedCount: 0, totalReduced: 0 },
        });
      }

      res.json({
        success: true,
        message: `Purged ${headType} fee from ${purgedCount} term(s) (₹${totalReduced.toLocaleString("en-IN")} reduced)`,
        data: { purgedCount, totalReduced },
      });
    } catch (error) {
      handleError(res, error, "Unable to purge fee head");
    }
  },

  // POST /api/student-fee/payment/student/:studentId/purge-all-groups
  purgeAllStudentFeeGroups: async (req, res) => {
    try {
      const school = schoolId(req);
      const { studentId } = req.params;
      const cleanSession = String(req.body?.session || "").trim();

      if (!mongoose.Types.ObjectId.isValid(studentId)) {
        return res.status(400).json({ success: false, message: "Invalid student ID" });
      }

      const allCols = await FeeCollection.find({ school, student: studentId });
      const removable = allCols.filter(
        (c) => matchesSessionForCollection(c, cleanSession) && (Number(c.paidAmount) || 0) <= 0
      );

      if (!removable.length) {
        return res.json({
          success: true,
          message: "No unpaid fee groups found to purge (paid terms are preserved)",
          data: { removedCount: 0 },
        });
      }

      const groupIds = [
        ...new Set(
          removable.map((c) => extractGroupIdFromNote(c.note)).filter((id) => id && mongoose.Types.ObjectId.isValid(id))
        ),
      ];

      await FeeCollection.deleteMany({ _id: { $in: removable.map((c) => c._id) } });

      if (groupIds.length) {
        const groups = await StudentFeeGroup.find({ _id: { $in: groupIds }, school });
        for (const g of groups) {
          g.assignedStudentIds = (g.assignedStudentIds || []).filter((id) => String(id) !== String(studentId));
          g.assignedCount = g.assignedStudentIds.length;
          await g.save();
        }
      }

      res.json({
        success: true,
        message: `Purged ${removable.length} unpaid fee group entry(ies) for this student`,
        data: { removedCount: removable.length },
      });
    } catch (error) {
      handleError(res, error, "Unable to purge all fee groups");
    }
  },

  // POST /api/student-fee/payment/student/:studentId/adjustment
  createStudentFeeAdjustment: async (req, res) => {
    try {
      const school = schoolId(req);
      const { studentId } = req.params;
      const {
        session = "",
        feeCollectionId = "",
        feeTerm = "",
        feeType = "",
        adjustmentType = "Credit",
        amount = 0,
        description = "",
      } = req.body || {};

      if (!mongoose.Types.ObjectId.isValid(studentId)) {
        return res.status(400).json({ success: false, message: "Invalid student ID" });
      }

      const numAmt = round2(amount);
      if (!Number.isFinite(numAmt) || numAmt <= 0) {
        return res.status(400).json({ success: false, message: "Adjusted Fee amount must be greater than 0" });
      }

      const student = await resolveStudentRecord(school, studentId);
      if (!student) return res.status(404).json({ success: false, message: "Student not found" });

      let targetCol = null;
      if (feeCollectionId && mongoose.Types.ObjectId.isValid(feeCollectionId)) {
        targetCol = await FeeCollection.findOne({ _id: feeCollectionId, school, student: studentId });
      }

      const resolvedTerm = feeTerm || (targetCol ? extractTermFromCol(targetCol) : "GENERAL");
      const resolvedType = String(feeType || "General").trim();
      const resolvedAdjType = adjustmentType === "Debit" ? "Debit" : "Credit";
      const cleanDesc = String(description || `${resolvedAdjType} Adjustment`).trim();
      const approvalSettings = await getApprovalSettingsDoc(school);
      const needsApproval = Boolean(approvalSettings.requireApproval);

      if (targetCol && !needsApproval) {
        if (resolvedAdjType === "Credit") {
          const maxCredit = computeBalance(targetCol);
          const appliedCredit = Math.min(maxCredit, numAmt);
          await persistCollectionAmounts(targetCol, {
            discountAmount: round2((targetCol.discountAmount || 0) + appliedCredit),
          });
        } else {
          await persistCollectionAmounts(targetCol, {
            fineAmount: round2((targetCol.fineAmount || 0) + numAmt),
          });
        }
      }

      const userLabel =
        req.user?.username ||
        req.user?.name ||
        req.user?.owner_name ||
        "Admin";

      const created = await FeeAdjustment.create({
        school,
        studentId,
        studentName: student.name,
        admissionNo: student.admissionNo,
        className: student.className,
        section: student.section || "",
        session: String(session || "").trim(),
        feeTerm: resolvedTerm,
        feeType: resolvedType,
        feeCollectionId: targetCol ? targetCol._id : null,
        actualFee: round2(targetCol?.amount || 0),
        amount: numAmt,
        adjustmentType: resolvedAdjType,
        reason: cleanDesc,
        requestedBy: userLabel,
        approvedBy: needsApproval ? "" : userLabel,
        reviewedAt: needsApproval ? null : new Date(),
        status: needsApproval ? "Pending" : "Approved",
        createdBy: req.user?.id || null,
      });

      res.status(201).json({
        success: true,
        message: needsApproval
          ? `Fee adjustment of ₹${numAmt.toLocaleString("en-IN")} submitted for approval (Pending)`
          : `Fee adjustment of ₹${numAmt.toLocaleString("en-IN")} (${resolvedAdjType}) applied`,
        data: created.toObject(),
      });
    } catch (error) {
      handleError(res, error, "Unable to apply fee adjustment");
    }
  },

  // DELETE /api/student-fee/payment/adjustment/:adjustmentId
  deleteStudentFeeAdjustment: async (req, res) => {
    try {
      const school = schoolId(req);
      const { adjustmentId } = req.params;
      if (!mongoose.Types.ObjectId.isValid(adjustmentId)) {
        return res.status(400).json({ success: false, message: "Invalid adjustment ID" });
      }

      const adj = await FeeAdjustment.findOne({ _id: adjustmentId, school });
      if (!adj) return res.status(404).json({ success: false, message: "Adjustment not found" });

      if (adj.feeCollectionId && adj.status === "Approved") {
        const col = await FeeCollection.findOne({ _id: adj.feeCollectionId, school });
        if (col) {
          if (adj.adjustmentType === "Credit") {
            await persistCollectionAmounts(col, {
              discountAmount: Math.max(0, round2((col.discountAmount || 0) - (adj.amount || 0))),
            });
          } else {
            await persistCollectionAmounts(col, {
              fineAmount: Math.max(0, round2((col.fineAmount || 0) - (adj.amount || 0))),
            });
          }
        }
      }

      await FeeAdjustment.deleteOne({ _id: adj._id });

      res.json({
        success: true,
        message: "Fee adjustment removed and balance recalculated",
        data: String(adj._id),
      });
    } catch (error) {
      handleError(res, error, "Unable to remove fee adjustment");
    }
  },

  // GET /api/student-fee/payment/student/:studentId/inventory-balance
  getStudentInventoryBalance: async (req, res) => {
    try {
      const school = schoolId(req);
      const { studentId } = req.params;
      if (!mongoose.Types.ObjectId.isValid(studentId)) {
        return res.status(400).json({ success: false, message: "Invalid student ID" });
      }

      const student = await resolveStudentRecord(school, studentId);
      if (!student) return res.status(404).json({ success: false, message: "Student not found" });

      const records = await InventoryResource.find({
        school,
        resource: { $in: ["sell", "sell-collection", "return-invoice"] },
      })
        .sort({ createdAt: -1 })
        .limit(500)
        .lean();

      const sidLower = String(studentId).toLowerCase();
      const admLower = String(student.admissionNo || "").trim().toLowerCase();
      const unameLower = String(student.username || "").trim().toLowerCase();
      const nameLower = String(student.name || "").trim().toLowerCase();

      const matched = records.filter((rec) => {
        const d = rec.data || {};
        const vals = [
          d.studentId,
          d.student,
          d.buyerId,
          d.admissionNo,
          d.username,
          d.studentName,
          d.buyerName,
          d.customerName,
        ]
          .filter(Boolean)
          .map((v) => String(v).trim().toLowerCase());

        if (vals.includes(sidLower)) return true;
        if (admLower && vals.includes(admLower)) return true;
        if (unameLower && vals.includes(unameLower)) return true;
        if (nameLower && vals.includes(nameLower)) return true;
        return false;
      });

      let totalBilled = 0;
      let totalPaid = 0;
      let totalReturned = 0;

      const invoices = matched.map((rec) => {
        const d = rec.data || {};
        const amount = round2(d.totalAmount || d.grandTotal || d.amount || d.netAmount || 0);
        const paid = round2(d.paidAmount || d.receivedAmount || (rec.resource === "sell-collection" ? amount : 0));
        if (rec.resource === "sell") {
          totalBilled = round2(totalBilled + amount);
          totalPaid = round2(totalPaid + paid);
        } else if (rec.resource === "sell-collection") {
          totalPaid = round2(totalPaid + paid);
        } else if (rec.resource === "return-invoice") {
          totalReturned = round2(totalReturned + amount);
        }
        return {
          _id: String(rec._id),
          type: rec.resource,
          invoiceNo: d.invoiceNo || d.billNo || String(rec._id).slice(-6).toUpperCase(),
          itemName: d.itemName || d.bundleName || d.description || "Inventory Item",
          date: d.date || d.sellDate || rec.createdAt,
          amount,
          paid,
          balance: Math.max(0, round2(amount - paid)),
          status: rec.status || "Active",
        };
      });

      const balanceDue = Math.max(0, round2(totalBilled - totalPaid - totalReturned));

      res.json({
        success: true,
        data: {
          studentName: student.name,
          admissionNo: student.admissionNo,
          totalBilled,
          totalPaid,
          totalReturned,
          balanceDue,
          invoices,
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to fetch student inventory balance");
    }
  },

  // ─── Fee Adjustment Approval Settings & Queue ──────────────────────────────
  // GET /api/student-fee/adjustment-approvals/dashboard
  getAdjustmentApprovalDashboard: async (req, res) => {
    try {
      const school = schoolId(req);
      const statusFilter = String(req.query?.status || "Pending").trim();
      const sessionFilter = String(req.query?.session || "").trim();

      const [settings, schoolDoc, viceAdmins, accountants, receptionists, teachers, allAdjustments] =
        await Promise.all([
          getApprovalSettingsDoc(school),
          School.findById(school).select("_id school_name owner_name email").lean(),
          ViceAdmin.find({ school, status: { $ne: "Inactive" } }).select("_id name email").lean(),
          Accountant.find({ school, status: { $ne: "Inactive" } }).select("_id name email").lean(),
          Receptionist.find({ school, status: { $ne: "Inactive" } }).select("_id name email").lean(),
          Teacher.find({ school }).select("_id name email").limit(100).lean(),
          FeeAdjustment.find({
            school,
            ...(sessionFilter ? { session: sessionFilter } : {}),
          })
            .sort({ createdAt: -1 })
            .lean(),
        ]);

      // Build dynamic approver candidates from real school users
      const approverCandidates = [];
      if (schoolDoc) {
        approverCandidates.push({
          id: String(schoolDoc._id),
          name: schoolDoc.owner_name || schoolDoc.school_name || "School Admin",
          email: schoolDoc.email || "",
          role: "School Admin",
        });
      }
      for (const va of viceAdmins) {
        approverCandidates.push({ id: String(va._id), name: va.name, email: va.email || "", role: "Vice Admin" });
      }
      for (const acc of accountants) {
        approverCandidates.push({ id: String(acc._id), name: acc.name, email: acc.email || "", role: "Accountant" });
      }
      for (const rec of receptionists) {
        approverCandidates.push({ id: String(rec._id), name: rec.name, email: rec.email || "", role: "Receptionist" });
      }
      for (const t of teachers) {
        approverCandidates.push({ id: String(t._id), name: t.name, email: t.email || "", role: "Teacher" });
      }

      // Enrich adjustments with actualFee from linked FeeCollection if not stored yet
      const colIds = [
        ...new Set(
          allAdjustments
            .filter((a) => a.feeCollectionId && (!a.actualFee || a.actualFee <= 0))
            .map((a) => String(a.feeCollectionId))
        ),
      ];
      const linkedCols = colIds.length
        ? await FeeCollection.find({ _id: { $in: colIds }, school }).select("_id amount balance").lean()
        : [];
      const colAmountMap = new Map(linkedCols.map((c) => [String(c._id), round2(c.amount || 0)]));

      const enriched = allAdjustments.map((a) => {
        const actualFee =
          a.actualFee && a.actualFee > 0
            ? round2(a.actualFee)
            : a.feeCollectionId
              ? colAmountMap.get(String(a.feeCollectionId)) || 0
              : 0;
        const grade = [a.className, a.section].filter(Boolean).join(" - ") || "-";
        return {
          ...a,
          _id: String(a._id),
          actualFee,
          grade,
          feeType: a.feeType || "General",
          feeTerm: a.feeTerm || "-",
        };
      });

      const counts = {
        pending: enriched.filter((a) => a.status === "Pending").length,
        approved: enriched.filter((a) => a.status === "Approved").length,
        rejected: enriched.filter((a) => a.status === "Rejected").length,
        total: enriched.length,
        pendingAmount: round2(
          enriched.filter((a) => a.status === "Pending").reduce((s, a) => s + (Number(a.amount) || 0), 0)
        ),
      };

      const filtered =
        !statusFilter || statusFilter === "All"
          ? enriched
          : enriched.filter((a) => a.status === statusFilter);

      res.json({
        success: true,
        data: {
          settings,
          approverCandidates,
          adjustments: filtered,
          counts,
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to load fee adjustment approval dashboard");
    }
  },

  // PUT /api/student-fee/adjustment-approvals/settings
  saveAdjustmentApprovalSettings: async (req, res) => {
    try {
      const school = schoolId(req);
      const { requireApproval = false, approvers = [] } = req.body || {};

      const cleanApprovers = Array.isArray(approvers)
        ? approvers
            .filter((a) => a && (a.id || a._id))
            .map((a) => ({
              id: String(a.id || a._id),
              name: String(a.name || "").trim(),
              email: String(a.email || "").trim(),
              role: String(a.role || "Staff").trim(),
            }))
        : [];

      if (Boolean(requireApproval) && cleanApprovers.length === 0) {
        return res.status(400).json({
          success: false,
          message: "Please select at least one approver when approval requirement is turned ON",
        });
      }

      const updated = await MasterConfiguration.findOneAndUpdate(
        { school, module: APPROVAL_CONFIG_MODULE, name: APPROVAL_CONFIG_NAME },
        {
          $set: {
            school,
            module: APPROVAL_CONFIG_MODULE,
            name: APPROVAL_CONFIG_NAME,
            active: true,
            data: {
              requireApproval: Boolean(requireApproval),
              approvers: cleanApprovers,
              updatedBy: req.user?.id ? String(req.user.id) : null,
            },
          },
        },
        { upsert: true, new: true }
      ).lean();

      res.json({
        success: true,
        message: Boolean(requireApproval)
          ? `Approval required enabled with ${cleanApprovers.length} approver(s)`
          : "Approval requirement disabled — fee adjustments will apply immediately",
        data: {
          requireApproval: Boolean(updated?.data?.requireApproval),
          approvers: updated?.data?.approvers || [],
          updatedAt: updated?.updatedAt || new Date(),
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to save fee adjustment approval settings");
    }
  },

  // POST /api/student-fee/adjustment-approvals/:id/approve
  approveFeeAdjustment: async (req, res) => {
    try {
      const school = schoolId(req);
      const { id } = req.params;
      const { reviewNote = "" } = req.body || {};

      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid adjustment ID" });
      }

      const [adj, settings] = await Promise.all([
        FeeAdjustment.findOne({ _id: id, school }),
        getApprovalSettingsDoc(school),
      ]);

      if (!adj) return res.status(404).json({ success: false, message: "Fee adjustment not found" });
      if (adj.status !== "Pending") {
        return res.status(400).json({ success: false, message: `Adjustment is already ${adj.status}` });
      }

      // Check approver authorization (School main admin is always authorized)
      const userRole = String(req.user?.role || "").toUpperCase();
      const userIdStr = String(req.user?.id || "");
      const approverIds = (settings.approvers || []).map((a) => String(a.id));
      if (
        settings.requireApproval &&
        approverIds.length > 0 &&
        userRole !== "SCHOOL" &&
        !approverIds.includes(userIdStr)
      ) {
        return res.status(403).json({
          success: false,
          message: "You are not listed as an authorized approver in Fee Adjustment Approval Settings",
        });
      }

      // Apply adjustment to linked FeeCollection now
      if (adj.feeCollectionId) {
        const col = await FeeCollection.findOne({ _id: adj.feeCollectionId, school });
        if (col) {
          if (adj.adjustmentType === "Credit") {
            const maxCredit = computeBalance(col);
            const appliedCredit = Math.min(maxCredit, round2(adj.amount));
            await persistCollectionAmounts(col, {
              discountAmount: round2((col.discountAmount || 0) + appliedCredit),
            });
          } else {
            await persistCollectionAmounts(col, {
              fineAmount: round2((col.fineAmount || 0) + round2(adj.amount)),
            });
          }
        }
      }

      const approverName =
        req.user?.username ||
        req.user?.name ||
        req.user?.owner_name ||
        (req.user?.email ? String(req.user.email).split("@")[0] : "Admin");

      adj.status = "Approved";
      adj.approvedBy = approverName;
      adj.reviewNote = String(reviewNote || "").trim();
      adj.reviewedAt = new Date();
      await adj.save();

      res.json({
        success: true,
        message: `Adjustment of ₹${Number(adj.amount || 0).toLocaleString("en-IN")} approved and applied to ${adj.studentName}'s ledger`,
        data: adj.toObject(),
      });
    } catch (error) {
      handleError(res, error, "Unable to approve fee adjustment");
    }
  },

  // POST /api/student-fee/adjustment-approvals/:id/reject
  rejectFeeAdjustment: async (req, res) => {
    try {
      const school = schoolId(req);
      const { id } = req.params;
      const { reviewNote = "" } = req.body || {};

      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid adjustment ID" });
      }

      const [adj, settings] = await Promise.all([
        FeeAdjustment.findOne({ _id: id, school }),
        getApprovalSettingsDoc(school),
      ]);

      if (!adj) return res.status(404).json({ success: false, message: "Fee adjustment not found" });
      if (adj.status !== "Pending") {
        return res.status(400).json({ success: false, message: `Adjustment is already ${adj.status}` });
      }

      const userRole = String(req.user?.role || "").toUpperCase();
      const userIdStr = String(req.user?.id || "");
      const approverIds = (settings.approvers || []).map((a) => String(a.id));
      if (
        settings.requireApproval &&
        approverIds.length > 0 &&
        userRole !== "SCHOOL" &&
        !approverIds.includes(userIdStr)
      ) {
        return res.status(403).json({
          success: false,
          message: "You are not listed as an authorized approver in Fee Adjustment Approval Settings",
        });
      }

      const approverName =
        req.user?.username ||
        req.user?.name ||
        req.user?.owner_name ||
        (req.user?.email ? String(req.user.email).split("@")[0] : "Admin");

      adj.status = "Rejected";
      adj.approvedBy = approverName;
      adj.reviewNote = String(reviewNote || "").trim();
      adj.reviewedAt = new Date();
      await adj.save();

      res.json({
        success: true,
        message: `Fee adjustment for ${adj.studentName} rejected`,
        data: adj.toObject(),
      });
    } catch (error) {
      handleError(res, error, "Unable to reject fee adjustment");
    }
  },

  // ─── Fee Reminder Search, Send & History ───────────────────────────────────
  // GET /api/student-fee/reminder/search
  searchFeeReminderStudents: async (req, res) => {
    try {
      const school = schoolId(req);
      const {
        session = "",
        classIds = "",
        sections = "",
        feeTypes = "",
        terms = "",
        balanceMin = "",
        balanceMax = "",
        studyStatus = "CURRENTLY STUDYING",
      } = req.query || {};

      const cleanSession = String(session || "").trim();
      const classIdList = String(classIds || "")
        .split(",")
        .map((x) => x.trim())
        .filter((x) => mongoose.Types.ObjectId.isValid(x));
      const sectionSet = new Set(
        String(sections || "")
          .split(",")
          .map((x) => normalizeSectionToken(x))
          .filter(Boolean)
      );
      const feeTypeSet = new Set(
        String(feeTypes || "")
          .split(",")
          .map((x) => x.trim().toLowerCase())
          .filter(Boolean)
      );
      const termSet = new Set(
        String(terms || "")
          .split(",")
          .map((x) => normalizeTermKey(x))
          .filter(Boolean)
      );
      const statusFilter = String(studyStatus || "").trim().toUpperCase();

      const hasMin = balanceMin !== "" && balanceMin !== null && balanceMin !== undefined && Number.isFinite(Number(balanceMin));
      const hasMax = balanceMax !== "" && balanceMax !== null && balanceMax !== undefined && Number.isFinite(Number(balanceMax));
      const minBalNum = hasMin ? Number(balanceMin) : null;
      const maxBalNum = hasMax ? Number(balanceMax) : null;

      const admQuery = { school };
      const legacyQuery = { school };
      if (classIdList.length) {
        admQuery.$or = [{ class: { $in: classIdList } }, { additionalClasses: { $in: classIdList } }];
        legacyQuery.student_class = { $in: classIdList };
      }

      const [admStudents, legacyStudents, activities, dbFeeTypes, dbFeeTerms] = await Promise.all([
        StudentAdmission.find(admQuery)
          .populate("class", "class_text class_num")
          .populate("studentUser", "email name")
          .sort({ rollNumber: 1, firstName: 1 })
          .lean(),
        Student.find(legacyQuery)
          .populate("student_class", "class_text class_num")
          .sort({ roll_number: 1, name: 1 })
          .lean(),
        StudentInfoActivity.find({
          school,
          resource: { $in: ["dropout", "passout", "leaving"] },
        })
          .select("resource studentId admissionNo")
          .lean(),
        FeeType.find({ school, status: { $ne: "Inactive" } }).sort({ name: 1 }).lean(),
        FeeTerm.find({ school, ...(cleanSession ? { session: cleanSession } : {}), status: { $ne: "Inactive" } })
          .sort({ order: 1, name: 1 })
          .lean(),
      ]);

      const activityByStudent = new Map();
      const activityByAdm = new Map();
      for (const act of activities) {
        const tag = act.resource === "passout" ? "PASSOUT" : "DROPOUT";
        if (act.studentId) activityByStudent.set(String(act.studentId), tag);
        if (act.admissionNo) activityByAdm.set(String(act.admissionNo).toLowerCase(), tag);
      }

      const linkedUserIds = new Set();
      const students = [];

      for (const s of admStudents) {
        if (s.studentUser?._id) linkedUserIds.add(String(s.studentUser._id));
        const sid = String(s._id);
        const admNo = String(s.admissionNo || "").trim();
        let derivedStatus = "CURRENTLY STUDYING";
        if (activityByStudent.has(sid)) derivedStatus = activityByStudent.get(sid);
        else if (admNo && activityByAdm.has(admNo.toLowerCase())) derivedStatus = activityByAdm.get(admNo.toLowerCase());
        else if (s.isDisabled || String(s.status || "").toLowerCase() === "disabled") derivedStatus = "DROPOUT";
        else if (/passout|alumni|graduated/i.test(String(s.status || ""))) derivedStatus = "PASSOUT";

        if (statusFilter && statusFilter !== "ALL" && derivedStatus !== statusFilter) continue;
        if (sectionSet.size > 0 && !sectionSet.has(normalizeSectionToken(s.section))) continue;

        const fullName = `${s.firstName || ""} ${s.lastName || ""}`.trim() || s.studentUser?.name || "";
        const uname = String(s.username || "").trim()
          || (s.studentUser?.email ? String(s.studentUser.email).split("@")[0].toUpperCase() : "")
          || admNo || sid.slice(-6).toUpperCase();

        students.push({
          _id: sid,
          username: uname,
          name: fullName,
          classId: s.class?._id ? String(s.class._id) : "",
          className: s.class?.class_text || "",
          section: s.section || "",
          rollNo: s.rollNumber || "",
          admissionNo: admNo,
          contactNo: s.mobileNumber || s.fatherPhone || s.motherPhone || "",
          fatherName: s.fatherName || "",
          studyStatus: derivedStatus,
        });
      }

      for (const ls of legacyStudents) {
        if (linkedUserIds.has(String(ls._id))) continue;
        if (statusFilter && statusFilter !== "ALL" && statusFilter !== "CURRENTLY STUDYING") continue;
        if (sectionSet.size > 0) continue;
        const sid = String(ls._id);
        const uname = ls.email ? String(ls.email).split("@")[0].toUpperCase() : ls.roll_number || sid.slice(-6).toUpperCase();

        students.push({
          _id: sid,
          username: uname,
          name: ls.name || "",
          classId: ls.student_class?._id ? String(ls.student_class._id) : "",
          className: ls.student_class?.class_text || "",
          section: "",
          rollNo: ls.roll_number || "",
          admissionNo: ls.roll_number || uname,
          contactNo: ls.guardian_phone || "",
          fatherName: ls.guardian || "",
          studyStatus: "CURRENTLY STUDYING",
        });
      }

      const studentObjectIds = students.map((s) => new mongoose.Types.ObjectId(s._id));
      const collections = studentObjectIds.length
        ? await FeeCollection.find({ school, student: { $in: studentObjectIds } }).lean()
        : [];

      // Fetch referenced StudentFeeGroups for Fee Type filtering & term breakdown
      const refGroupIds = [
        ...new Set(
          collections
            .map((c) => extractGroupIdFromNote(c.note))
            .filter((id) => id && mongoose.Types.ObjectId.isValid(id))
        ),
      ];
      const refGroups = refGroupIds.length
        ? await StudentFeeGroup.find({ _id: { $in: refGroupIds }, school }).lean()
        : [];
      const groupById = new Map(refGroups.map((g) => [String(g._id), g]));

      const statsByStudent = new Map();

      for (const col of collections) {
        if (!matchesSessionForCollection(col, cleanSession)) continue;
        const gid = extractGroupIdFromNote(col.note);
        const groupDoc = gid ? groupById.get(gid) : null;
        const term = extractTermFromCol(col, groupDoc);

        if (termSet.size > 0 && !termSet.has(term)) continue;

        // Fee Type filter check
        if (feeTypeSet.size > 0) {
          const effectiveItemList = Array.isArray(col.items) && col.items.length > 0 ? col.items : groupDoc?.items || [];
          const itemTypes = effectiveItemList.map((i) => String(i.feeType || "").trim().toLowerCase());
          const codeLower = String(col.feeCode || "").toLowerCase();
          const groupLower = String(col.feeGroup || "").toLowerCase();
          const matchedType =
            itemTypes.some((t) => feeTypeSet.has(t)) ||
            Array.from(feeTypeSet).some((ft) => codeLower.includes(ft) || groupLower.includes(ft));
          if (!matchedType) continue;
        }

        const sid = String(col.student);
        if (!statsByStudent.has(sid)) {
          statsByStudent.set(sid, {
            totalFee: 0,
            adjustmentFee: 0,
            effectiveTotal: 0,
            totalPaid: 0,
            balance: 0,
            termBreakdown: [],
          });
        }
        const agg = statsByStudent.get(sid);
        const amt = round2(col.amount || 0);
        const disc = round2(col.discountAmount || 0);
        const fine = round2(col.fineAmount || 0);
        const paid = round2(col.paidAmount || 0);
        const netAdj = round2(fine - disc); // Negative for discount/credit, positive for debit/fine
        const eff = Math.max(0, round2(amt + netAdj));
        const bal = Math.max(0, round2(eff - paid));

        agg.totalFee = round2(agg.totalFee + amt);
        agg.adjustmentFee = round2(agg.adjustmentFee + netAdj);
        agg.effectiveTotal = round2(agg.effectiveTotal + eff);
        agg.totalPaid = round2(agg.totalPaid + paid);
        agg.balance = round2(agg.balance + bal);
        agg.termBreakdown.push({
          term,
          groupName: col.feeGroup || "",
          totalFee: amt,
          adjustmentFee: netAdj,
          effectiveTotal: eff,
          totalPaid: paid,
          balance: bal,
        });
      }

      const rows = [];
      for (const st of students) {
        const agg = statsByStudent.get(st._id) || {
          totalFee: 0,
          adjustmentFee: 0,
          effectiveTotal: 0,
          totalPaid: 0,
          balance: 0,
          termBreakdown: [],
        };

        // If user specifically filtered by Term or Fee Type, only show students with matching fee records
        if ((termSet.size > 0 || feeTypeSet.size > 0) && agg.termBreakdown.length === 0) {
          continue;
        }
        if (hasMin && agg.balance < minBalNum) continue;
        if (hasMax && agg.balance > maxBalNum) continue;

        rows.push({
          ...st,
          totalFee: agg.totalFee,
          adjustmentFee: agg.adjustmentFee,
          effectiveTotal: agg.effectiveTotal,
          totalPaid: agg.totalPaid,
          balance: agg.balance,
          termBreakdown: agg.termBreakdown,
        });
      }

      const summary = rows.reduce(
        (acc, r) => {
          acc.totalStudents += 1;
          if (r.balance > 0) acc.studentsWithDue += 1;
          acc.totalFee = round2(acc.totalFee + r.totalFee);
          acc.totalAdjustment = round2(acc.totalAdjustment + r.adjustmentFee);
          acc.totalEffective = round2(acc.totalEffective + r.effectiveTotal);
          acc.totalPaid = round2(acc.totalPaid + r.totalPaid);
          acc.totalBalance = round2(acc.totalBalance + r.balance);
          return acc;
        },
        {
          totalStudents: 0,
          studentsWithDue: 0,
          totalFee: 0,
          totalAdjustment: 0,
          totalEffective: 0,
          totalPaid: 0,
          totalBalance: 0,
        }
      );

      res.json({
        success: true,
        data: {
          session: cleanSession,
          students: rows,
          summary,
          meta: {
            feeTypes: dbFeeTypes.map((ft) => ({ value: ft.name, label: ft.name })),
            feeTerms: dbFeeTerms.map((t) => ({ value: normalizeTermKey(t.name), label: t.name })),
          },
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to search fee reminder students");
    }
  },

  // POST /api/student-fee/reminder/send
  sendFeeReminders: async (req, res) => {
    try {
      const school = schoolId(req);
      const {
        session = "",
        channel = "SMS",
        title = "Fee Payment Reminder",
        message = "",
        dueDate = "",
        students = [],
      } = req.body || {};

      if (!Array.isArray(students) || students.length === 0) {
        return res.status(400).json({ success: false, message: "Please select at least one student to send reminder" });
      }
      if (!String(message || "").trim()) {
        return res.status(400).json({ success: false, message: "Reminder message is required" });
      }

      const cleanRecipients = students.map((s) => ({
        studentId: mongoose.Types.ObjectId.isValid(s._id || s.studentId) ? s._id || s.studentId : null,
        studentName: String(s.name || s.studentName || "").trim(),
        username: String(s.username || "").trim(),
        className: String(s.className || "").trim(),
        section: String(s.section || "").trim(),
        contactNo: String(s.contactNo || "").trim(),
        balance: round2(s.balance || 0),
      }));

      const uniqueClasses = [...new Set(cleanRecipients.map((r) => r.className).filter(Boolean))];
      const totalBalanceNotified = round2(cleanRecipients.reduce((sum, r) => sum + (r.balance || 0), 0));
      const senderName =
        req.user?.username ||
        req.user?.name ||
        req.user?.owner_name ||
        "Admin";

      const parsedDue = dueDate ? new Date(dueDate) : null;
      const validDue = parsedDue && !Number.isNaN(parsedDue.getTime()) ? parsedDue : undefined;

      const created = await FeeReminder.create({
        school,
        title: String(title || "Fee Payment Reminder").trim(),
        message: String(message).trim(),
        channel: ["Notice Board", "SMS", "WhatsApp", "Email", "In-App", "Print"].includes(channel)
          ? channel
          : "SMS",
        className: uniqueClasses.join(", ") || "Multiple Classes",
        session: String(session || "").trim(),
        dueDate: validDue,
        recipientsCount: cleanRecipients.length,
        totalBalanceNotified,
        recipients: cleanRecipients,
        sentBy: senderName,
        sentAt: new Date(),
        status: "Sent",
        createdBy: req.user?.id || null,
      });

      res.status(201).json({
        success: true,
        message: `Fee reminder sent via ${created.channel} to ${cleanRecipients.length} student(s) (Total Due: ₹${totalBalanceNotified.toLocaleString("en-IN")})`,
        data: created.toObject(),
      });
    } catch (error) {
      handleError(res, error, "Unable to send fee reminders");
    }
  },

  // GET /api/student-fee/reminder/history
  listFeeReminderHistory: async (req, res) => {
    try {
      const school = schoolId(req);
      const cleanSession = String(req.query?.session || "").trim();
      const query = { school };
      if (cleanSession) query.session = cleanSession;

      const history = await FeeReminder.find(query).sort({ createdAt: -1 }).limit(100).lean();
      res.json({
        success: true,
        data: history.map((h) => ({ ...h, _id: String(h._id) })),
      });
    } catch (error) {
      handleError(res, error, "Unable to load fee reminder history");
    }
  },

  // ─── Fee Demand Notice Search & Log ────────────────────────────────────────
  // GET /api/student-fee/demand-notice/search
  searchFeeDemandNotice: async (req, res) => {
    try {
      const school = schoolId(req);
      const {
        session = "",
        classIds = "",
        sections = "",
        feeTypes = "",
        terms = "",
        balanceMin = "",
        balanceMax = "",
        studyStatus = "CURRENTLY STUDYING",
      } = req.query || {};

      const cleanSession = String(session || "").trim();
      const classIdList = String(classIds || "")
        .split(",")
        .map((x) => x.trim())
        .filter((x) => mongoose.Types.ObjectId.isValid(x));
      const sectionSet = new Set(
        String(sections || "")
          .split(",")
          .map((x) => normalizeSectionToken(x))
          .filter(Boolean)
      );
      const feeTypeSet = new Set(
        String(feeTypes || "")
          .split(",")
          .map((x) => x.trim().toLowerCase())
          .filter(Boolean)
      );
      const termSet = new Set(
        String(terms || "")
          .split(",")
          .map((x) => normalizeTermKey(x))
          .filter(Boolean)
      );
      const statusFilter = String(studyStatus || "").trim().toUpperCase();

      const hasMin = balanceMin !== "" && balanceMin !== null && balanceMin !== undefined && Number.isFinite(Number(balanceMin));
      const hasMax = balanceMax !== "" && balanceMax !== null && balanceMax !== undefined && Number.isFinite(Number(balanceMax));
      const minBalNum = hasMin ? Number(balanceMin) : null;
      const maxBalNum = hasMax ? Number(balanceMax) : null;

      const admQuery = { school };
      const legacyQuery = { school };
      if (classIdList.length) {
        admQuery.$or = [{ class: { $in: classIdList } }, { additionalClasses: { $in: classIdList } }];
        legacyQuery.student_class = { $in: classIdList };
      }

      const [schoolDoc, admStudents, legacyStudents, activities, dbFeeTypes] = await Promise.all([
        School.findById(school).select("school_name address phone email school_image").lean(),
        StudentAdmission.find(admQuery)
          .populate("class", "class_text class_num")
          .populate("studentUser", "email name")
          .sort({ rollNumber: 1, firstName: 1 })
          .lean(),
        Student.find(legacyQuery)
          .populate("student_class", "class_text class_num")
          .sort({ roll_number: 1, name: 1 })
          .lean(),
        StudentInfoActivity.find({
          school,
          resource: { $in: ["dropout", "passout", "leaving"] },
        })
          .select("resource studentId admissionNo")
          .lean(),
        FeeType.find({ school, status: { $ne: "Inactive" } }).sort({ createdAt: 1, name: 1 }).lean(),
      ]);

      // Order Fee Type columns cleanly: Back Dues, Transport, Hostel first, then custom DB Fee Types
      const priorityOrder = ["back dues", "transport", "hostel"];
      const seenTypes = new Set();
      const feeTypeColumns = [];
      for (const pName of priorityOrder) {
        const found = dbFeeTypes.find((ft) => String(ft.name || "").trim().toLowerCase() === pName);
        if (found) {
          feeTypeColumns.push(found.name);
          seenTypes.add(pName);
        }
      }
      for (const ft of dbFeeTypes) {
        const key = String(ft.name || "").trim().toLowerCase();
        if (key && !seenTypes.has(key)) {
          feeTypeColumns.push(ft.name);
          seenTypes.add(key);
        }
      }
      const canonicalFeeType = (rawName = "") => {
        const low = String(rawName || "").trim().toLowerCase();
        const match = feeTypeColumns.find((c) => c.toLowerCase() === low);
        return match || String(rawName || "").trim();
      };

      const activityByStudent = new Map();
      const activityByAdm = new Map();
      for (const act of activities) {
        const tag = act.resource === "passout" ? "PASSOUT" : "DROPOUT";
        if (act.studentId) activityByStudent.set(String(act.studentId), tag);
        if (act.admissionNo) activityByAdm.set(String(act.admissionNo).toLowerCase(), tag);
      }

      const linkedUserIds = new Set();
      const students = [];

      for (const s of admStudents) {
        if (s.studentUser?._id) linkedUserIds.add(String(s.studentUser._id));
        const sid = String(s._id);
        const admNo = String(s.admissionNo || "").trim();
        let derivedStatus = "CURRENTLY STUDYING";
        if (activityByStudent.has(sid)) derivedStatus = activityByStudent.get(sid);
        else if (admNo && activityByAdm.has(admNo.toLowerCase())) derivedStatus = activityByAdm.get(admNo.toLowerCase());
        else if (s.isDisabled || String(s.status || "").toLowerCase() === "disabled") derivedStatus = "DROPOUT";
        else if (/passout|alumni|graduated/i.test(String(s.status || ""))) derivedStatus = "PASSOUT";

        if (statusFilter && statusFilter !== "ALL" && derivedStatus !== statusFilter) continue;
        if (sectionSet.size > 0 && !sectionSet.has(normalizeSectionToken(s.section))) continue;

        const fullName = `${s.firstName || ""} ${s.lastName || ""}`.trim() || s.studentUser?.name || "";
        const uname = String(s.username || "").trim()
          || (s.studentUser?.email ? String(s.studentUser.email).split("@")[0].toUpperCase() : "")
          || admNo || sid.slice(-6).toUpperCase();

        students.push({
          _id: sid,
          username: uname,
          name: fullName,
          classId: s.class?._id ? String(s.class._id) : "",
          className: s.class?.class_text || "",
          section: s.section || "",
          rollNo: s.rollNumber || "",
          admissionNo: admNo,
          ledgerFolioNo: s.folioNo || admNo || uname,
          contactNo: s.mobileNumber || s.fatherPhone || s.motherPhone || "",
          fatherName: s.fatherName || "",
          studyStatus: derivedStatus,
        });
      }

      for (const ls of legacyStudents) {
        if (linkedUserIds.has(String(ls._id))) continue;
        if (statusFilter && statusFilter !== "ALL" && statusFilter !== "CURRENTLY STUDYING") continue;
        if (sectionSet.size > 0) continue;
        const sid = String(ls._id);
        const uname = ls.email ? String(ls.email).split("@")[0].toUpperCase() : ls.roll_number || sid.slice(-6).toUpperCase();

        students.push({
          _id: sid,
          username: uname,
          name: ls.name || "",
          classId: ls.student_class?._id ? String(ls.student_class._id) : "",
          className: ls.student_class?.class_text || "",
          section: "",
          rollNo: ls.roll_number || "",
          admissionNo: ls.roll_number || uname,
          ledgerFolioNo: ls.roll_number || uname,
          contactNo: ls.guardian_phone || "",
          fatherName: ls.guardian || "",
          studyStatus: "CURRENTLY STUDYING",
        });
      }

      const studentObjectIds = students.map((s) => new mongoose.Types.ObjectId(s._id));
      const collections = studentObjectIds.length
        ? await FeeCollection.find({ school, student: { $in: studentObjectIds } }).lean()
        : [];

      const refGroupIds = [
        ...new Set(
          collections
            .map((c) => extractGroupIdFromNote(c.note))
            .filter((id) => id && mongoose.Types.ObjectId.isValid(id))
        ),
      ];
      const refGroups = refGroupIds.length
        ? await StudentFeeGroup.find({ _id: { $in: refGroupIds }, school }).lean()
        : [];
      const groupById = new Map(refGroups.map((g) => [String(g._id), g]));

      const statsByStudent = new Map();

      for (const col of collections) {
        if (!matchesSessionForCollection(col, cleanSession)) continue;
        const gid = extractGroupIdFromNote(col.note);
        const groupDoc = gid ? groupById.get(gid) : null;
        const term = extractTermFromCol(col, groupDoc);

        if (termSet.size > 0 && !termSet.has(term)) continue;

        if (feeTypeSet.size > 0) {
          const effectiveItemList = Array.isArray(col.items) && col.items.length > 0 ? col.items : groupDoc?.items || [];
          const itemTypes = effectiveItemList.map((i) => String(i.feeType || "").trim().toLowerCase());
          const codeLower = String(col.feeCode || "").toLowerCase();
          const groupLower = String(col.feeGroup || "").toLowerCase();
          const matchedType =
            itemTypes.some((t) => feeTypeSet.has(t)) ||
            Array.from(feeTypeSet).some((ft) => codeLower.includes(ft) || groupLower.includes(ft));
          if (!matchedType) continue;
        }

        const sid = String(col.student);
        if (!statsByStudent.has(sid)) {
          const initialHeadMap = {};
          feeTypeColumns.forEach((c) => {
            initialHeadMap[c] = 0;
          });
          statsByStudent.set(sid, {
            totalFee: 0,
            adjustmentFee: 0,
            totalPaid: 0,
            balance: 0,
            feeTypeBalances: initialHeadMap,
            matchedTerms: new Set(),
            termBreakdown: [],
          });
        }

        const agg = statsByStudent.get(sid);
        const amt = round2(col.amount || 0);
        const disc = round2(col.discountAmount || 0);
        const fine = round2(col.fineAmount || 0);
        const paid = round2(col.paidAmount || 0);
        const netAdj = round2(fine - disc);
        const eff = Math.max(0, round2(amt + netAdj));
        const bal = Math.max(0, round2(eff - paid));

        agg.totalFee = round2(agg.totalFee + amt);
        agg.adjustmentFee = round2(agg.adjustmentFee + netAdj);
        agg.totalPaid = round2(agg.totalPaid + paid);
        agg.balance = round2(agg.balance + bal);
        if (term && term !== "GENERAL") agg.matchedTerms.add(term);

        // Allocate remaining balance across Fee Type columns
        if (bal > 0) {
          if (/\[BACKDUE:/i.test(String(col.note || "")) || /^back dues$/i.test(String(col.feeGroup || ""))) {
            const key = canonicalFeeType("Back Dues");
            if (!feeTypeColumns.includes(key)) feeTypeColumns.push(key);
            agg.feeTypeBalances[key] = round2((agg.feeTypeBalances[key] || 0) + bal);
          } else if (
            (Array.isArray(col.items) && col.items.length > 0) ||
            (Array.isArray(groupDoc?.items) && groupDoc.items.length > 0)
          ) {
            const breakdownItems = Array.isArray(col.items) && col.items.length > 0 ? col.items : groupDoc.items;
            const itemsTotal = breakdownItems.reduce((s, it) => s + (Number(it.amount) || 0), 0);
            let remaining = bal;
            breakdownItems.forEach((it, idx) => {
              const key = canonicalFeeType(it.feeType);
              if (!feeTypeColumns.includes(key)) feeTypeColumns.push(key);
              const share =
                idx === breakdownItems.length - 1
                  ? remaining
                  : itemsTotal > 0
                    ? round2((bal * (Number(it.amount) || 0)) / itemsTotal)
                    : 0;
              remaining = Math.max(0, round2(remaining - share));
              agg.feeTypeBalances[key] = round2((agg.feeTypeBalances[key] || 0) + share);
            });
          } else {
            const fallbackHead = canonicalFeeType(col.feeGroup || "MONTHLY FEE");
            if (!feeTypeColumns.includes(fallbackHead)) feeTypeColumns.push(fallbackHead);
            agg.feeTypeBalances[fallbackHead] = round2((agg.feeTypeBalances[fallbackHead] || 0) + bal);
          }
        }

        agg.termBreakdown.push({
          term,
          groupName: col.feeGroup || "",
          totalFee: amt,
          adjustmentFee: netAdj,
          totalPaid: paid,
          balance: bal,
        });
      }

      const rows = [];
      for (const st of students) {
        const emptyHeads = {};
        feeTypeColumns.forEach((c) => {
          emptyHeads[c] = 0;
        });
        const agg = statsByStudent.get(st._id) || {
          totalFee: 0,
          adjustmentFee: 0,
          totalPaid: 0,
          balance: 0,
          feeTypeBalances: emptyHeads,
          matchedTerms: new Set(),
          termBreakdown: [],
        };

        if ((termSet.size > 0 || feeTypeSet.size > 0) && agg.termBreakdown.length === 0) continue;
        if (hasMin && agg.balance < minBalNum) continue;
        if (hasMax && agg.balance > maxBalNum) continue;

        // Ensure every dynamic column exists on every student row
        const normalizedHeads = {};
        feeTypeColumns.forEach((c) => {
          normalizedHeads[c] = round2(agg.feeTypeBalances[c] || 0);
        });

        rows.push({
          ...st,
          totalFee: agg.totalFee,
          adjustmentFee: agg.adjustmentFee,
          totalPaid: agg.totalPaid,
          balance: agg.balance,
          feeTypeBalances: normalizedHeads,
          matchedTerms: Array.from(agg.matchedTerms),
          termBreakdown: agg.termBreakdown,
        });
      }

      const summary = rows.reduce(
        (acc, r) => {
          acc.totalStudents += 1;
          if (r.balance > 0) acc.studentsWithDue += 1;
          acc.totalFee = round2(acc.totalFee + r.totalFee);
          acc.totalAdjustment = round2(acc.totalAdjustment + r.adjustmentFee);
          acc.totalPaid = round2(acc.totalPaid + r.totalPaid);
          acc.totalBalance = round2(acc.totalBalance + r.balance);
          return acc;
        },
        {
          totalStudents: 0,
          studentsWithDue: 0,
          totalFee: 0,
          totalAdjustment: 0,
          totalPaid: 0,
          totalBalance: 0,
        }
      );

      res.json({
        success: true,
        data: {
          session: cleanSession,
          school: schoolDoc || { school_name: "School", address: "", email: "", phone: "", school_image: "" },
          feeTypeColumns,
          students: rows,
          summary,
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to search fee demand notices");
    }
  },

  // POST /api/student-fee/demand-notice/log
  logPrintedDemandNotices: async (req, res) => {
    try {
      const school = schoolId(req);
      const { session = "", students = [] } = req.body || {};
      if (!Array.isArray(students) || !students.length) {
        return res.json({ success: true, message: "No students to log", data: { count: 0 } });
      }

      const docs = students.map((s) => ({
        school,
        studentId: mongoose.Types.ObjectId.isValid(s._id) ? s._id : null,
        studentName: String(s.name || "Student").trim(),
        admissionNo: String(s.admissionNo || "").trim(),
        className: String(s.className || "").trim(),
        session: String(session || "Current").trim(),
        totalAmount: round2(s.totalFee || 0),
        paidAmount: round2(s.totalPaid || 0),
        balance: round2(s.balance || 0),
        status: (Number(s.balance) || 0) <= 0 ? "Paid" : (Number(s.totalPaid) || 0) > 0 ? "Partial" : "Issued",
        createdBy: req.user?.id || null,
      }));

      await FeeDemandNotice.insertMany(docs);
      res.status(201).json({
        success: true,
        message: `Generated Fee Demand Notice for ${docs.length} student(s)`,
        data: { count: docs.length },
      });
    } catch (error) {
      handleError(res, error, "Unable to log demand notice issuance");
    }
  },

  // ─── Fee Demand Notice Termwise Search & Log ───────────────────────────────
  // GET /api/student-fee/demand-notice-termwise/search
  searchFeeDemandTermwise: async (req, res) => {
    try {
      const school = schoolId(req);
      const {
        session = "",
        classIds = "",
        sections = "",
        feeTypes = "",
        terms = "",
        balanceMin = "",
        balanceMax = "",
        studyStatus = "CURRENTLY STUDYING",
      } = req.query || {};

      const cleanSession = String(session || "").trim();
      const classIdList = String(classIds || "")
        .split(",")
        .map((x) => x.trim())
        .filter((x) => mongoose.Types.ObjectId.isValid(x));
      const sectionSet = new Set(
        String(sections || "")
          .split(",")
          .map((x) => normalizeSectionToken(x))
          .filter(Boolean)
      );
      const feeTypeSet = new Set(
        String(feeTypes || "")
          .split(",")
          .map((x) => x.trim().toLowerCase())
          .filter(Boolean)
      );
      const termSet = new Set(
        String(terms || "")
          .split(",")
          .map((x) => normalizeTermKey(x))
          .filter(Boolean)
      );
      const statusFilter = String(studyStatus || "").trim().toUpperCase();

      const hasMin = balanceMin !== "" && balanceMin !== null && balanceMin !== undefined && Number.isFinite(Number(balanceMin));
      const hasMax = balanceMax !== "" && balanceMax !== null && balanceMax !== undefined && Number.isFinite(Number(balanceMax));
      const minBalNum = hasMin ? Number(balanceMin) : null;
      const maxBalNum = hasMax ? Number(balanceMax) : null;

      const admQuery = { school };
      const legacyQuery = { school };
      if (classIdList.length) {
        admQuery.$or = [{ class: { $in: classIdList } }, { additionalClasses: { $in: classIdList } }];
        legacyQuery.student_class = { $in: classIdList };
      }

      const [schoolDoc, admStudents, legacyStudents, activities, dbFeeTerms] = await Promise.all([
        School.findById(school).select("school_name address phone email school_image").lean(),
        StudentAdmission.find(admQuery)
          .populate("class", "class_text class_num")
          .populate("studentUser", "email name")
          .sort({ rollNumber: 1, firstName: 1 })
          .lean(),
        Student.find(legacyQuery)
          .populate("student_class", "class_text class_num")
          .sort({ roll_number: 1, name: 1 })
          .lean(),
        StudentInfoActivity.find({
          school,
          resource: { $in: ["dropout", "passout", "leaving"] },
        })
          .select("resource studentId admissionNo")
          .lean(),
        FeeTerm.find({ school, ...(cleanSession ? { session: cleanSession } : {}), status: { $ne: "Inactive" } })
          .sort({ order: 1, name: 1 })
          .lean(),
      ]);

      // Build ordered term columns from DB FeeTerms (or standard APRIL..MARCH order)
      const termColumns = [];
      const seenTermCols = new Set();
      const termOrderLookup = new Map();
      dbFeeTerms.forEach((t, idx) => {
        const key = normalizeTermKey(t.name);
        if (key && !seenTermCols.has(key)) {
          if (termSet.size === 0 || termSet.has(key)) {
            termColumns.push(key);
            seenTermCols.add(key);
          }
          termOrderLookup.set(key, Number(t.order) || idx + 1);
        }
      });

      const activityByStudent = new Map();
      const activityByAdm = new Map();
      for (const act of activities) {
        const tag = act.resource === "passout" ? "PASSOUT" : "DROPOUT";
        if (act.studentId) activityByStudent.set(String(act.studentId), tag);
        if (act.admissionNo) activityByAdm.set(String(act.admissionNo).toLowerCase(), tag);
      }

      const linkedUserIds = new Set();
      const students = [];

      for (const s of admStudents) {
        if (s.studentUser?._id) linkedUserIds.add(String(s.studentUser._id));
        const sid = String(s._id);
        const admNo = String(s.admissionNo || "").trim();
        let derivedStatus = "CURRENTLY STUDYING";
        if (activityByStudent.has(sid)) derivedStatus = activityByStudent.get(sid);
        else if (admNo && activityByAdm.has(admNo.toLowerCase())) derivedStatus = activityByAdm.get(admNo.toLowerCase());
        else if (s.isDisabled || String(s.status || "").toLowerCase() === "disabled") derivedStatus = "DROPOUT";
        else if (/passout|alumni|graduated/i.test(String(s.status || ""))) derivedStatus = "PASSOUT";

        if (statusFilter && statusFilter !== "ALL" && derivedStatus !== statusFilter) continue;
        if (sectionSet.size > 0 && !sectionSet.has(normalizeSectionToken(s.section))) continue;

        const fullName = `${s.firstName || ""} ${s.lastName || ""}`.trim() || s.studentUser?.name || "";
        const uname = String(s.username || "").trim()
          || (s.studentUser?.email ? String(s.studentUser.email).split("@")[0].toUpperCase() : "")
          || admNo || sid.slice(-6).toUpperCase();

        students.push({
          _id: sid,
          username: uname,
          name: fullName,
          classId: s.class?._id ? String(s.class._id) : "",
          className: s.class?.class_text || "",
          section: s.section || "",
          rollNo: s.rollNumber || "",
          admissionNo: admNo,
          ledgerFolioNo: s.folioNo || admNo || uname,
          contactNo: s.mobileNumber || s.fatherPhone || s.motherPhone || "",
          fatherName: s.fatherName || "",
          studyStatus: derivedStatus,
        });
      }

      for (const ls of legacyStudents) {
        if (linkedUserIds.has(String(ls._id))) continue;
        if (statusFilter && statusFilter !== "ALL" && statusFilter !== "CURRENTLY STUDYING") continue;
        if (sectionSet.size > 0) continue;
        const sid = String(ls._id);
        const uname = ls.email ? String(ls.email).split("@")[0].toUpperCase() : ls.roll_number || sid.slice(-6).toUpperCase();

        students.push({
          _id: sid,
          username: uname,
          name: ls.name || "",
          classId: ls.student_class?._id ? String(ls.student_class._id) : "",
          className: ls.student_class?.class_text || "",
          section: "",
          rollNo: ls.roll_number || "",
          admissionNo: ls.roll_number || uname,
          ledgerFolioNo: ls.roll_number || uname,
          contactNo: ls.guardian_phone || "",
          fatherName: ls.guardian || "",
          studyStatus: "CURRENTLY STUDYING",
        });
      }

      const studentObjectIds = students.map((s) => new mongoose.Types.ObjectId(s._id));
      const collections = studentObjectIds.length
        ? await FeeCollection.find({ school, student: { $in: studentObjectIds } }).lean()
        : [];

      const refGroupIds = [
        ...new Set(
          collections
            .map((c) => extractGroupIdFromNote(c.note))
            .filter((id) => id && mongoose.Types.ObjectId.isValid(id))
        ),
      ];
      const refGroups = refGroupIds.length
        ? await StudentFeeGroup.find({ _id: { $in: refGroupIds }, school }).lean()
        : [];
      const groupById = new Map(refGroups.map((g) => [String(g._id), g]));

      const statsByStudent = new Map();

      for (const col of collections) {
        if (!matchesSessionForCollection(col, cleanSession)) continue;
        const gid = extractGroupIdFromNote(col.note);
        const groupDoc = gid ? groupById.get(gid) : null;
        const term = extractTermFromCol(col, groupDoc);

        if (termSet.size > 0 && !termSet.has(term)) continue;

        if (feeTypeSet.size > 0) {
          const effectiveItemList = Array.isArray(col.items) && col.items.length > 0 ? col.items : groupDoc?.items || [];
          const itemTypes = effectiveItemList.map((i) => String(i.feeType || "").trim().toLowerCase());
          const codeLower = String(col.feeCode || "").toLowerCase();
          const groupLower = String(col.feeGroup || "").toLowerCase();
          const matchedType =
            itemTypes.some((t) => feeTypeSet.has(t)) ||
            Array.from(feeTypeSet).some((ft) => codeLower.includes(ft) || groupLower.includes(ft));
          if (!matchedType) continue;
        }

        if (term && !seenTermCols.has(term)) {
          termColumns.push(term);
          seenTermCols.add(term);
        }

        const sid = String(col.student);
        if (!statsByStudent.has(sid)) {
          statsByStudent.set(sid, {
            totalFee: 0,
            adjustmentFee: 0,
            totalPaid: 0,
            balance: 0,
            termBalances: {},
            termHeadMap: {}, // term -> { headName: balance }
            matchedCount: 0,
          });
        }

        const agg = statsByStudent.get(sid);
        const amt = round2(col.amount || 0);
        const disc = round2(col.discountAmount || 0);
        const fine = round2(col.fineAmount || 0);
        const paid = round2(col.paidAmount || 0);
        const netAdj = round2(fine - disc);
        const eff = Math.max(0, round2(amt + netAdj));
        const bal = Math.max(0, round2(eff - paid));

        agg.totalFee = round2(agg.totalFee + amt);
        agg.adjustmentFee = round2(agg.adjustmentFee + netAdj);
        agg.totalPaid = round2(agg.totalPaid + paid);
        agg.balance = round2(agg.balance + bal);
        agg.matchedCount += 1;

        if (term) {
          agg.termBalances[term] = round2((agg.termBalances[term] || 0) + bal);
          if (!agg.termHeadMap[term]) agg.termHeadMap[term] = {};

          if (bal > 0) {
            if (/\[BACKDUE:/i.test(String(col.note || "")) || /^back dues$/i.test(String(col.feeGroup || ""))) {
              agg.termHeadMap[term]["Back Dues"] = round2((agg.termHeadMap[term]["Back Dues"] || 0) + bal);
            } else if (
              (Array.isArray(col.items) && col.items.length > 0) ||
              (Array.isArray(groupDoc?.items) && groupDoc.items.length > 0)
            ) {
              const breakdownItems = Array.isArray(col.items) && col.items.length > 0 ? col.items : groupDoc.items;
              const itemsTotal = breakdownItems.reduce((s, it) => s + (Number(it.amount) || 0), 0);
              let remaining = bal;
              breakdownItems.forEach((it, idx) => {
                const hName = String(it.feeType || "Fee").trim();
                const share =
                  idx === breakdownItems.length - 1
                    ? remaining
                    : itemsTotal > 0
                      ? round2((bal * (Number(it.amount) || 0)) / itemsTotal)
                      : 0;
                remaining = Math.max(0, round2(remaining - share));
                if (share > 0) {
                  agg.termHeadMap[term][hName] = round2((agg.termHeadMap[term][hName] || 0) + share);
                }
              });
            } else {
              const hName = String(col.feeGroup || "MONTHLY FEE").trim();
              agg.termHeadMap[term][hName] = round2((agg.termHeadMap[term][hName] || 0) + bal);
            }
          }
        }
      }

      // Sort term columns chronologically (BACK DUES first, then DB FeeTerm order / APRIL..MARCH)
      termColumns.sort((a, b) => {
        const oa = a === "BACK DUES" ? 0 : termOrderLookup.get(a) || MONTH_ORDER[a] || 50;
        const ob = b === "BACK DUES" ? 0 : termOrderLookup.get(b) || MONTH_ORDER[b] || 50;
        return oa - ob || a.localeCompare(b);
      });

      const rows = [];
      for (const st of students) {
        const agg = statsByStudent.get(st._id) || {
          totalFee: 0,
          adjustmentFee: 0,
          totalPaid: 0,
          balance: 0,
          termBalances: {},
          termHeadMap: {},
          matchedCount: 0,
        };

        if ((termSet.size > 0 || feeTypeSet.size > 0) && agg.matchedCount === 0) continue;
        if (hasMin && agg.balance < minBalNum) continue;
        if (hasMax && agg.balance > maxBalNum) continue;

        const normalizedTerms = {};
        const termDetails = [];
        for (const tCol of termColumns) {
          const tBal = round2(agg.termBalances[tCol] || 0);
          normalizedTerms[tCol] = tBal;
          if (tBal > 0) {
            const headsObj = agg.termHeadMap[tCol] || {};
            const headEntries = Object.entries(headsObj)
              .filter(([, v]) => Number(v) > 0)
              .map(([k, v]) => ({ feeType: k, amount: round2(v) }));
            const detailsText = headEntries.length
              ? headEntries.map((h) => `${h.feeType}: ${h.amount}`).join(", ")
              : `Fee: ${tBal}`;
            termDetails.push({
              term: tCol,
              balance: tBal,
              heads: headEntries,
              detailsText,
            });
          }
        }

        rows.push({
          ...st,
          totalFee: agg.totalFee,
          adjustmentFee: agg.adjustmentFee,
          totalPaid: agg.totalPaid,
          balance: agg.balance,
          termBalances: normalizedTerms,
          termDetails,
        });
      }

      const summary = rows.reduce(
        (acc, r) => {
          acc.totalStudents += 1;
          if (r.balance > 0) acc.studentsWithDue += 1;
          acc.totalFee = round2(acc.totalFee + r.totalFee);
          acc.totalAdjustment = round2(acc.totalAdjustment + r.adjustmentFee);
          acc.totalPaid = round2(acc.totalPaid + r.totalPaid);
          acc.totalBalance = round2(acc.totalBalance + r.balance);
          return acc;
        },
        {
          totalStudents: 0,
          studentsWithDue: 0,
          totalFee: 0,
          totalAdjustment: 0,
          totalPaid: 0,
          totalBalance: 0,
        }
      );

      res.json({
        success: true,
        data: {
          session: cleanSession,
          school: schoolDoc || { school_name: "School", address: "", email: "", phone: "", school_image: "" },
          termColumns,
          students: rows,
          summary,
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to search termwise fee demand notices");
    }
  },

  // POST /api/student-fee/demand-notice-termwise/log
  logPrintedDemandTermwise: async (req, res) => {
    try {
      const school = schoolId(req);
      const { session = "", students = [] } = req.body || {};
      if (!Array.isArray(students) || !students.length) {
        return res.json({ success: true, message: "No students to log", data: { count: 0 } });
      }

      const docs = [];
      for (const s of students) {
        const termsList = Array.isArray(s.termDetails) && s.termDetails.length
          ? s.termDetails.map((t) => t.term).join(", ")
          : "ALL TERMS";
        docs.push({
          school,
          studentId: mongoose.Types.ObjectId.isValid(s._id) ? s._id : null,
          studentName: String(s.name || "Student").trim(),
          admissionNo: String(s.admissionNo || "").trim(),
          className: String(s.className || "").trim(),
          session: String(session || "Current").trim(),
          term: termsList,
          totalAmount: round2(s.totalFee || 0),
          paidAmount: round2(s.totalPaid || 0),
          balance: round2(s.balance || 0),
          status: (Number(s.balance) || 0) <= 0 ? "Paid" : (Number(s.totalPaid) || 0) > 0 ? "Partial" : "Issued",
          createdBy: req.user?.id || null,
        });
      }

      await FeeDemandTermwise.insertMany(docs);
      res.status(201).json({
        success: true,
        message: `Generated Termwise Fee Demand Notice for ${docs.length} student(s)`,
        data: { count: docs.length },
      });
    } catch (error) {
      handleError(res, error, "Unable to log termwise demand notices");
    }
  },

  // ─── Promote Fee Structure (Preview, Execute & History) ────────────────────
  // GET /api/student-fee/promote-structure/preview
  previewPromoteFeeStructure: async (req, res) => {
    try {
      const school = schoolId(req);
      const fromSession = String(req.query?.fromSession || "").trim();
      const toSession = String(req.query?.toSession || "").trim();

      if (!fromSession || !toSession) {
        return res.status(400).json({ success: false, message: "Both From Session and To Session are required" });
      }

      const [
        fromTerms,
        toTerms,
        fromGroups,
        toGroups,
        fromSchedules,
        toSchedules,
      ] = await Promise.all([
        FeeTerm.find({ school, session: fromSession, status: { $ne: "Inactive" } }).sort({ order: 1 }).lean(),
        FeeTerm.find({ school, session: toSession, status: { $ne: "Inactive" } }).select("_id name").lean(),
        StudentFeeGroup.find({ school, session: fromSession, status: { $ne: "Inactive" } }).select("_id name className feeTerm totalAmount").lean(),
        StudentFeeGroup.find({ school, session: toSession, status: { $ne: "Inactive" } }).select("_id name className feeTerm").lean(),
        FeeSchedule.find({ school, session: fromSession, status: { $ne: "Inactive" } }).select("_id className feeType amount").lean(),
        FeeSchedule.find({ school, session: toSession, status: { $ne: "Inactive" } }).select("_id className feeType").lean(),
      ]);

      const classNames = [
        ...new Set([
          ...fromGroups.map((g) => g.className).filter(Boolean),
          ...fromSchedules.map((s) => s.className).filter(Boolean),
        ]),
      ];

      res.json({
        success: true,
        data: {
          fromSession,
          toSession,
          sameSession: fromSession.toLowerCase() === toSession.toLowerCase(),
          source: {
            termsCount: fromTerms.length,
            groupsCount: fromGroups.length,
            schedulesCount: fromSchedules.length,
            classes: classNames,
            totalItems: fromTerms.length + fromGroups.length + fromSchedules.length,
          },
          target: {
            termsCount: toTerms.length,
            groupsCount: toGroups.length,
            schedulesCount: toSchedules.length,
            totalItems: toTerms.length + toGroups.length + toSchedules.length,
          },
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to preview fee structure promotion");
    }
  },

  // POST /api/student-fee/promote-structure/execute
  executePromoteFeeStructure: async (req, res) => {
    try {
      const school = schoolId(req);
      const {
        fromSession = "",
        toSession = "",
        includeTerms = true,
        includeGroups = true,
        includeSchedules = true,
        overwriteExisting = false,
        percentageHike = 0,
      } = req.body || {};

      const cleanFrom = String(fromSession || "").trim();
      const cleanTo = String(toSession || "").trim();

      if (!cleanFrom || !cleanTo) {
        return res.status(400).json({ success: false, message: "Please select both From Session and To Session" });
      }
      if (cleanFrom.toLowerCase() === cleanTo.toLowerCase()) {
        return res.status(400).json({ success: false, message: "From Session and To Session cannot be the same" });
      }
      if (!includeTerms && !includeGroups && !includeSchedules) {
        return res.status(400).json({ success: false, message: "Please select at least one structure item to promote" });
      }

      const hikePct = Number(percentageHike) || 0;
      const applyHike = (val) => {
        const base = Number(val) || 0;
        if (!hikePct) return round2(base);
        return Math.max(0, Math.round(base * (1 + hikePct / 100)));
      };

      const extractStartYear = (s) => {
        const m = String(s || "").match(/\d{4}/);
        return m ? parseInt(m[0], 10) : null;
      };
      const yFrom = extractStartYear(cleanFrom);
      const yTo = extractStartYear(cleanTo);
      const yearShift = yFrom && yTo ? yTo - yFrom : 1;

      const shiftDateByYears = (d) => {
        if (!d) return null;
        const dt = new Date(d);
        if (Number.isNaN(dt.getTime())) return null;
        dt.setFullYear(dt.getFullYear() + yearShift);
        return dt;
      };

      let termsCreated = 0;
      let termsUpdated = 0;
      let groupsCreated = 0;
      let groupsUpdated = 0;
      let schedulesCreated = 0;
      let schedulesUpdated = 0;
      let skippedCount = 0;

      // 1. Promote Fee Terms
      if (includeTerms) {
        const srcTerms = await FeeTerm.find({ school, session: cleanFrom, status: { $ne: "Inactive" } })
          .sort({ order: 1 })
          .lean();

        for (const st of srcTerms) {
          const existing = await FeeTerm.findOne({
            school,
            session: cleanTo,
            name: new RegExp(`^${escapeRegex(st.name)}$`, "i"),
          });

          const shiftedStart = shiftDateByYears(st.startDate) || new Date();
          const shiftedEnd = shiftDateByYears(st.endDate) || shiftedStart;
          const shiftedDue = shiftDateByYears(st.dueDate) || shiftedEnd;

          if (existing) {
            if (overwriteExisting) {
              existing.startDate = shiftedStart;
              existing.endDate = shiftedEnd;
              existing.dueDate = shiftedDue;
              existing.order = st.order || existing.order;
              existing.status = "Active";
              await existing.save();
              termsUpdated += 1;
            } else {
              skippedCount += 1;
            }
          } else {
            await FeeTerm.create({
              school,
              name: st.name,
              session: cleanTo,
              startDate: shiftedStart,
              endDate: shiftedEnd,
              dueDate: shiftedDue,
              order: st.order || 0,
              status: "Active",
              createdBy: req.user?.id || null,
            });
            termsCreated += 1;
          }
        }
      }

      // Build map of target session FeeTerms for linking groups & schedule installments
      const targetTerms = await FeeTerm.find({ school, session: cleanTo }).lean();
      const targetTermMap = new Map(targetTerms.map((t) => [normalizeTermKey(t.name), t]));

      // 2. Promote Student Fee Groups
      if (includeGroups) {
        const srcGroups = await StudentFeeGroup.find({ school, session: cleanFrom, status: { $ne: "Inactive" } })
          .sort({ termOrder: 1 })
          .lean();

        for (const sg of srcGroups) {
          const termKey = normalizeTermKey(sg.feeTerm);
          const matchedTerm = targetTermMap.get(termKey) || null;
          const promotedItems = (sg.items || []).map((it) => ({
            feeTypeId: it.feeTypeId || null,
            feeType: it.feeType,
            amount: applyHike(it.amount),
          }));
          const promotedTotal = round2(promotedItems.reduce((sum, it) => sum + (Number(it.amount) || 0), 0));
          const shiftedDue = matchedTerm?.dueDate || shiftDateByYears(sg.dueDate);

          const existing = await StudentFeeGroup.findOne({
            school,
            session: cleanTo,
            classId: sg.classId,
            feeTerm: sg.feeTerm,
            name: new RegExp(`^${escapeRegex(sg.name)}$`, "i"),
          });

          if (existing) {
            if (overwriteExisting) {
              existing.items = promotedItems;
              existing.totalAmount = promotedTotal;
              existing.feeTermId = matchedTerm?._id || existing.feeTermId;
              existing.dueDate = shiftedDue || existing.dueDate;
              existing.termOrder = sg.termOrder || existing.termOrder;
              existing.status = "Active";
              await existing.save();
              groupsUpdated += 1;
            } else {
              skippedCount += 1;
            }
          } else {
            await StudentFeeGroup.create({
              school,
              session: cleanTo,
              name: sg.name,
              classId: sg.classId,
              className: sg.className,
              feeTermId: matchedTerm?._id || null,
              feeTerm: sg.feeTerm,
              termOrder: sg.termOrder || matchedTerm?.order || 0,
              dueDate: shiftedDue || null,
              items: promotedItems,
              totalAmount: promotedTotal,
              status: "Active",
              assignedStudentIds: [],
              assignedCount: 0,
              lastAssignedAt: null,
              createdBy: req.user?.id || null,
            });
            groupsCreated += 1;
          }
        }
      }

      // 3. Promote Class-wise Fee Schedules
      if (includeSchedules) {
        const srcSchedules = await FeeSchedule.find({ school, session: cleanFrom, status: { $ne: "Inactive" } }).lean();

        for (const sc of srcSchedules) {
          const promotedInstallments = (sc.installments || []).map((inst) => {
            const matchedTerm = targetTermMap.get(normalizeTermKey(inst.label)) || null;
            return {
              termId: matchedTerm?._id || null,
              label: inst.label,
              amount: applyHike(inst.amount),
              dueDate: matchedTerm?.dueDate || shiftDateByYears(inst.dueDate),
              order: inst.order || matchedTerm?.order || 0,
            };
          });
          const promotedAmt = promotedInstallments.length
            ? round2(promotedInstallments.reduce((s, i) => s + (Number(i.amount) || 0), 0))
            : applyHike(sc.amount);

          const existing = await FeeSchedule.findOne({
            school,
            session: cleanTo,
            className: sc.className,
            section: sc.section || "",
            feeType: sc.feeType,
          });

          if (existing) {
            if (overwriteExisting) {
              existing.amount = promotedAmt;
              existing.frequency = sc.frequency;
              existing.feeGroup = sc.feeGroup || "";
              existing.dueDate = shiftDateByYears(sc.dueDate) || existing.dueDate;
              existing.installments = promotedInstallments;
              existing.status = "Active";
              await existing.save();
              schedulesUpdated += 1;
            } else {
              skippedCount += 1;
            }
          } else {
            await FeeSchedule.create({
              school,
              classId: sc.classId || null,
              className: sc.className,
              section: sc.section || "",
              session: cleanTo,
              feeType: sc.feeType,
              feeGroup: sc.feeGroup || "",
              amount: promotedAmt,
              frequency: sc.frequency || "Annually",
              dueDate: shiftDateByYears(sc.dueDate) || undefined,
              installments: promotedInstallments,
              status: "Active",
              createdBy: req.user?.id || null,
            });
            schedulesCreated += 1;
          }
        }
      }

      const termsPromoted = termsCreated + termsUpdated;
      const groupsPromoted = groupsCreated + groupsUpdated;
      const schedulesPromoted = schedulesCreated + schedulesUpdated;
      const totalPromoted = termsPromoted + groupsPromoted + schedulesPromoted;

      if (totalPromoted === 0 && skippedCount === 0) {
        return res.status(400).json({
          success: false,
          message: `No active fee terms, groups, or schedules found in ${cleanFrom} to promote`,
        });
      }

      const userLabel =
        req.user?.username ||
        req.user?.name ||
        req.user?.owner_name ||
        "Admin";

      const summaryNote = `Terms: ${termsPromoted}, Groups: ${groupsPromoted}, Schedules: ${schedulesPromoted}${skippedCount ? ` (${skippedCount} skipped)` : ""}`;

      const log = await FeePromoteStructure.create({
        school,
        fromSession: cleanFrom,
        toSession: cleanTo,
        className: "All Classes",
        feeType: "Full Structure",
        amount: 0,
        termsPromoted,
        groupsPromoted,
        schedulesPromoted,
        skippedCount,
        percentageHike: hikePct,
        overwriteExisting: Boolean(overwriteExisting),
        promotedBy: userLabel,
        summaryNote,
        status: "Applied",
        createdBy: req.user?.id || null,
      });

      res.status(201).json({
        success: true,
        message:
          totalPromoted > 0
            ? `Promoted Fee Structure from ${cleanFrom} to ${cleanTo} (${summaryNote})`
            : `All ${skippedCount} item(s) already exist in ${cleanTo}. Enable "Overwrite Existing" to update them.`,
        data: {
          termsCreated,
          termsUpdated,
          groupsCreated,
          groupsUpdated,
          schedulesCreated,
          schedulesUpdated,
          skippedCount,
          log: log.toObject(),
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to promote fee structure");
    }
  },

  // GET /api/student-fee/promote-structure/history
  listPromoteFeeStructureHistory: async (req, res) => {
    try {
      const school = schoolId(req);
      const history = await FeePromoteStructure.find({ school }).sort({ createdAt: -1 }).limit(100).lean();
      res.json({
        success: true,
        data: history.map((h) => ({ ...h, _id: String(h._id) })),
      });
    } catch (error) {
      handleError(res, error, "Unable to load fee structure promotion history");
    }
  },

  // ─── Promote Back Dues (Preview, Execute & History) ────────────────────────
  // GET /api/student-fee/promote-back-dues/preview
  previewPromoteBackDues: async (req, res) => {
    try {
      const school = schoolId(req);
      const {
        fromSession = "",
        toSession = "",
        classId = "",
        sections = "",
        studyStatus = "CURRENTLY STUDYING",
      } = req.query || {};

      const cleanFrom = String(fromSession || "").trim();
      const cleanTo = String(toSession || "").trim();
      if (!cleanFrom) {
        return res.status(400).json({ success: false, message: "Please select From Session" });
      }

      const sectionSet = new Set(
        String(sections || "")
          .split(",")
          .map((x) => normalizeSectionToken(x))
          .filter(Boolean)
      );
      const rawStatus = String(studyStatus || "").trim().toUpperCase();
      // Map GRADUATED <-> PASSOUT seamlessly
      const normalizedFilterStatus = rawStatus === "GRADUATED" ? "GRADUATED" : rawStatus;
      const hasValidClass = Boolean(classId && mongoose.Types.ObjectId.isValid(classId));

      const admQuery = { school };
      const legacyQuery = { school };
      if (hasValidClass) {
        admQuery.$or = [{ class: classId }, { additionalClasses: classId }];
        legacyQuery.student_class = classId;
      }

      const [admStudents, legacyStudents, activities] = await Promise.all([
        StudentAdmission.find(admQuery)
          .populate("class", "class_text class_num")
          .populate("studentUser", "email name")
          .sort({ rollNumber: 1, firstName: 1 })
          .lean(),
        Student.find(legacyQuery)
          .populate("student_class", "class_text class_num")
          .sort({ roll_number: 1, name: 1 })
          .lean(),
        StudentInfoActivity.find({
          school,
          resource: { $in: ["dropout", "passout", "leaving"] },
        })
          .select("resource studentId admissionNo")
          .lean(),
      ]);

      const activityByStudent = new Map();
      const activityByAdm = new Map();
      for (const act of activities) {
        const tag = act.resource === "passout" ? "GRADUATED" : "DROPOUT";
        if (act.studentId) activityByStudent.set(String(act.studentId), tag);
        if (act.admissionNo) activityByAdm.set(String(act.admissionNo).toLowerCase(), tag);
      }

      const linkedUserIds = new Set();
      const candidates = [];

      for (const s of admStudents) {
        if (s.studentUser?._id) linkedUserIds.add(String(s.studentUser._id));
        const sid = String(s._id);
        const admNo = String(s.admissionNo || "").trim();
        let derivedStatus = "CURRENTLY STUDYING";
        if (activityByStudent.has(sid)) derivedStatus = activityByStudent.get(sid);
        else if (admNo && activityByAdm.has(admNo.toLowerCase())) derivedStatus = activityByAdm.get(admNo.toLowerCase());
        else if (s.isDisabled || String(s.status || "").toLowerCase() === "disabled") derivedStatus = "DROPOUT";
        else if (/passout|alumni|graduated/i.test(String(s.status || ""))) derivedStatus = "GRADUATED";

        if (normalizedFilterStatus && normalizedFilterStatus !== "ALL") {
          const matchStatus =
            derivedStatus === normalizedFilterStatus ||
            (normalizedFilterStatus === "PASSOUT" && derivedStatus === "GRADUATED");
          if (!matchStatus) continue;
        }
        if (sectionSet.size > 0 && !sectionSet.has(normalizeSectionToken(s.section))) continue;

        const fullName = `${s.firstName || ""} ${s.lastName || ""}`.trim() || s.studentUser?.name || "";
        const uname = String(s.username || "").trim()
          || (s.studentUser?.email ? String(s.studentUser.email).split("@")[0].toUpperCase() : "")
          || admNo || sid.slice(-6).toUpperCase();

        candidates.push({
          _id: sid,
          username: uname,
          name: fullName,
          classId: s.class?._id ? String(s.class._id) : "",
          className: s.class?.class_text || "",
          section: s.section || "",
          rollNo: s.rollNumber || "",
          admissionNo: admNo,
          fatherName: s.fatherName || "",
          contactNo: s.mobileNumber || s.fatherPhone || s.motherPhone || "",
          studyStatus: derivedStatus,
        });
      }

      for (const ls of legacyStudents) {
        if (linkedUserIds.has(String(ls._id))) continue;
        if (normalizedFilterStatus && normalizedFilterStatus !== "ALL" && normalizedFilterStatus !== "CURRENTLY STUDYING") continue;
        if (sectionSet.size > 0) continue;
        const sid = String(ls._id);
        const uname = ls.email ? String(ls.email).split("@")[0].toUpperCase() : ls.roll_number || sid.slice(-6).toUpperCase();

        candidates.push({
          _id: sid,
          username: uname,
          name: ls.name || "",
          classId: ls.student_class?._id ? String(ls.student_class._id) : "",
          className: ls.student_class?.class_text || "",
          section: "",
          rollNo: ls.roll_number || "",
          admissionNo: ls.roll_number || uname,
          fatherName: ls.guardian || "",
          contactNo: ls.guardian_phone || "",
          studyStatus: "CURRENTLY STUDYING",
        });
      }

      const studentObjectIds = candidates.map((c) => new mongoose.Types.ObjectId(c._id));
      const [collections, fromBackDues, toBackDues, alreadyPromotedLogs] = studentObjectIds.length
        ? await Promise.all([
            FeeCollection.find({ school, student: { $in: studentObjectIds } }).lean(),
            FeeBackDue.find({ school, studentId: { $in: studentObjectIds }, session: cleanFrom }).lean(),
            cleanTo
              ? FeeBackDue.find({ school, studentId: { $in: studentObjectIds }, session: cleanTo }).lean()
              : [],
            cleanTo
              ? FeePromoteBackDue.find({
                  school,
                  studentId: { $in: studentObjectIds },
                  fromSession: cleanFrom,
                  toSession: cleanTo,
                  status: "Promoted",
                }).lean()
              : [],
          ])
        : [[], [], [], []];

      // Compute pending balance in fromSession from FeeCollection
      const fromColDueByStudent = new Map();
      const hasBackDueColInFrom = new Set();
      for (const col of collections) {
        if (!matchesSessionForCollection(col, cleanFrom)) continue;
        const sid = String(col.student);
        const bal = computeBalance(col);
        if (/\[BACKDUE:/i.test(String(col.note || ""))) hasBackDueColInFrom.add(sid);
        fromColDueByStudent.set(sid, round2((fromColDueByStudent.get(sid) || 0) + bal));
      }

      // Include any standalone FeeBackDue from fromSession not already mirrored in FeeCollection
      for (const bd of fromBackDues) {
        const sid = String(bd.studentId);
        if (hasBackDueColInFrom.has(sid)) continue;
        if (bd.status === "Cancelled" || bd.status === "Recovered") continue;
        const bdBal = Math.max(0, round2(bd.balance ?? (Number(bd.amount) || 0) - (Number(bd.paidAmount) || 0)));
        if (bdBal > 0) {
          fromColDueByStudent.set(sid, round2((fromColDueByStudent.get(sid) || 0) + bdBal));
        }
      }

      const toBackDueMap = new Map();
      for (const bd of toBackDues) {
        toBackDueMap.set(String(bd.studentId), round2(bd.amount || 0));
      }

      const promotedLogSet = new Set(alreadyPromotedLogs.map((l) => String(l.studentId)));

      const rows = candidates.map((st) => {
        const pendingBalance = round2(fromColDueByStudent.get(st._id) || 0);
        const targetExistingBackDue = round2(toBackDueMap.get(st._id) || 0);
        const alreadyPromoted = promotedLogSet.has(st._id);
        return {
          ...st,
          pendingBalance,
          targetExistingBackDue,
          alreadyPromoted,
        };
      });

      const summary = rows.reduce(
        (acc, r) => {
          acc.totalStudents += 1;
          if (r.pendingBalance > 0) {
            acc.eligibleStudents += 1;
            acc.totalPendingBalance = round2(acc.totalPendingBalance + r.pendingBalance);
          }
          if (r.alreadyPromoted) acc.alreadyPromotedCount += 1;
          return acc;
        },
        { totalStudents: 0, eligibleStudents: 0, totalPendingBalance: 0, alreadyPromotedCount: 0 }
      );

      res.json({
        success: true,
        data: {
          fromSession: cleanFrom,
          toSession: cleanTo,
          students: rows,
          summary,
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to preview student back dues for promotion");
    }
  },

  // POST /api/student-fee/promote-back-dues/execute
  executePromoteBackDues: async (req, res) => {
    try {
      const school = schoolId(req);
      const {
        fromSession = "",
        toSession = "",
        students = [],
        overwriteExisting = false,
        syncFeeCollection = true,
      } = req.body || {};

      const cleanFrom = String(fromSession || "").trim();
      const cleanTo = String(toSession || "").trim();

      if (!cleanFrom || !cleanTo) {
        return res.status(400).json({ success: false, message: "Please select both From Session and To Session" });
      }
      if (cleanFrom.toLowerCase() === cleanTo.toLowerCase()) {
        return res.status(400).json({ success: false, message: "From Session and To Session cannot be the same" });
      }

      const eligible = (Array.isArray(students) ? students : []).filter(
        (s) => s && mongoose.Types.ObjectId.isValid(s._id || s.studentId) && (Number(s.pendingBalance ?? s.amount) || 0) > 0
      );

      if (!eligible.length) {
        return res.status(400).json({
          success: false,
          message: `No students with pending balance > ₹0 selected to promote from ${cleanFrom} to ${cleanTo}`,
        });
      }

      let promotedCount = 0;
      let skippedCount = 0;
      let totalAmountPromoted = 0;
      const createdLogs = [];

      for (const st of eligible) {
        const sid = String(st._id || st.studentId);
        const amt = round2(st.pendingBalance ?? st.amount ?? 0);
        if (amt <= 0) continue;

        const existingPromoted = await FeePromoteBackDue.findOne({
          school,
          studentId: sid,
          fromSession: cleanFrom,
          toSession: cleanTo,
          status: "Promoted",
        });

        if (existingPromoted && !overwriteExisting) {
          skippedCount += 1;
          continue;
        }

        const reasonText = `Promoted Back Dues from ${cleanFrom}`;

        // 1. Upsert FeeBackDue in target session
        let backDue = await FeeBackDue.findOne({ school, studentId: sid, session: cleanTo });
        if (backDue) {
          const newAmount = overwriteExisting ? amt : round2((backDue.amount || 0) + amt);
          const paid = round2(backDue.paidAmount || 0);
          const bal = Math.max(0, round2(newAmount - paid));
          backDue.studentName = st.name || backDue.studentName;
          backDue.admissionNo = st.admissionNo || backDue.admissionNo;
          backDue.className = st.className || backDue.className;
          backDue.amount = newAmount;
          backDue.balance = bal;
          backDue.reason = reasonText;
          backDue.status = bal <= 0 ? "Recovered" : paid > 0 ? "Partial" : "Pending";
          await backDue.save();
        } else {
          backDue = await FeeBackDue.create({
            school,
            studentId: sid,
            studentName: st.name || "Student",
            admissionNo: st.admissionNo || "",
            className: st.className || "",
            session: cleanTo,
            amount: amt,
            paidAmount: 0,
            balance: amt,
            reason: reasonText,
            status: "Pending",
            createdBy: req.user?.id || null,
          });
        }

        // 2. Sync to FeeCollection in target session so it appears immediately in Fee Payment & Demand Notices
        if (syncFeeCollection) {
          const tag = `[BACKDUE:${cleanTo}]`;
          const existingCol = await FeeCollection.findOne({
            school,
            student: sid,
            note: new RegExp(escapeRegex(tag)),
          });

          if (existingCol) {
            await persistCollectionAmounts(existingCol, { amount: backDue.amount });
          } else {
            await FeeCollection.create({
              school,
              student: sid,
              feeGroup: "Back Dues",
              feeCode: `Back Dues (${cleanFrom} → ${cleanTo})`,
              dueDate: new Date(),
              amount: backDue.amount,
              paidAmount: 0,
              discountAmount: 0,
              fineAmount: 0,
              balance: backDue.amount,
              status: "Pending",
              note: `${tag} ${reasonText}`,
              collectedBy: req.user?.id || school,
            });
          }
        }

        // 3. Log in FeePromoteBackDue
        if (existingPromoted) {
          existingPromoted.amount = amt;
          existingPromoted.className = st.className || existingPromoted.className;
          existingPromoted.studentName = st.name || existingPromoted.studentName;
          existingPromoted.admissionNo = st.admissionNo || existingPromoted.admissionNo;
          existingPromoted.status = "Promoted";
          await existingPromoted.save();
          createdLogs.push(existingPromoted.toObject());
        } else {
          const log = await FeePromoteBackDue.create({
            school,
            studentId: sid,
            studentName: st.name || "Student",
            admissionNo: st.admissionNo || "",
            className: st.className || "",
            session: cleanTo,
            fromSession: cleanFrom,
            toSession: cleanTo,
            amount: amt,
            status: "Promoted",
            createdBy: req.user?.id || null,
          });
          createdLogs.push(log.toObject());
        }

        promotedCount += 1;
        totalAmountPromoted = round2(totalAmountPromoted + amt);
      }

      res.status(201).json({
        success: true,
        message:
          promotedCount > 0
            ? `Promoted ₹${totalAmountPromoted.toLocaleString("en-IN")} back dues for ${promotedCount} student(s) (${cleanFrom} → ${cleanTo})${skippedCount ? ` · ${skippedCount} skipped` : ""}`
            : `All ${skippedCount} selected student(s) were already promoted to ${cleanTo}. Enable "Overwrite Existing" to update.`,
        data: {
          promotedCount,
          skippedCount,
          totalAmountPromoted,
          logs: createdLogs,
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to promote student back dues");
    }
  },

  // GET /api/student-fee/promote-back-dues/history
  listPromoteBackDuesHistory: async (req, res) => {
    try {
      const school = schoolId(req);
      const history = await FeePromoteBackDue.find({ school }).sort({ createdAt: -1 }).limit(150).lean();
      res.json({
        success: true,
        data: history.map((h) => ({ ...h, _id: String(h._id) })),
      });
    } catch (error) {
      handleError(res, error, "Unable to load promoted back dues history");
    }
  },

  // ─── Dynamic Student Dues Dashboard API ────────────────────────────────────
  // GET /api/student-fee/student-dues/search
  searchStudentDuesReport: async (req, res) => {
    try {
      const school = schoolId(req);
      const {
        session = "",
        classIds = "",
        sections = "",
        feeGroups = "",
        terms = "",
        dueStatus = "ALL_DUES",
        studyStatus = "CURRENTLY STUDYING",
        balanceMin = "",
        balanceMax = "",
        search = "",
      } = req.query || {};

      const cleanSession = String(session || "").trim();
      const classIdList = String(classIds || "")
        .split(",")
        .map((x) => x.trim())
        .filter((x) => mongoose.Types.ObjectId.isValid(x));
      const sectionSet = new Set(
        String(sections || "")
          .split(",")
          .map((x) => normalizeSectionToken(x))
          .filter(Boolean)
      );
      const groupSet = new Set(
        String(feeGroups || "")
          .split(",")
          .map((x) => x.trim().toLowerCase())
          .filter(Boolean)
      );
      const termSet = new Set(
        String(terms || "")
          .split(",")
          .map((x) => normalizeTermKey(x))
          .filter(Boolean)
      );
      const statusFilter = String(studyStatus || "").trim().toUpperCase();
      const dueFilter = String(dueStatus || "ALL_DUES").trim().toUpperCase();
      const qFilter = String(search || "").trim().toLowerCase();

      const hasMin = balanceMin !== "" && balanceMin !== null && balanceMin !== undefined && Number.isFinite(Number(balanceMin));
      const hasMax = balanceMax !== "" && balanceMax !== null && balanceMax !== undefined && Number.isFinite(Number(balanceMax));
      const minBalNum = hasMin ? Number(balanceMin) : null;
      const maxBalNum = hasMax ? Number(balanceMax) : null;

      const admQuery = { school };
      const legacyQuery = { school };
      if (classIdList.length) {
        admQuery.$or = [{ class: { $in: classIdList } }, { additionalClasses: { $in: classIdList } }];
        legacyQuery.student_class = { $in: classIdList };
      }

      const [schoolDoc, admStudents, legacyStudents, activities, dbFeeGroups, dbFeeTerms] = await Promise.all([
        School.findById(school).select("school_name address phone email school_image").lean(),
        StudentAdmission.find(admQuery)
          .populate("class", "class_text class_num")
          .populate("studentUser", "email name student_image")
          .sort({ rollNumber: 1, firstName: 1 })
          .lean(),
        Student.find(legacyQuery)
          .populate("student_class", "class_text class_num")
          .sort({ roll_number: 1, name: 1 })
          .lean(),
        StudentInfoActivity.find({
          school,
          resource: { $in: ["dropout", "passout", "leaving"] },
        })
          .select("resource studentId admissionNo")
          .lean(),
        StudentFeeGroup.find({ school, ...(cleanSession ? { session: cleanSession } : {}), status: { $ne: "Inactive" } })
          .select("name")
          .lean(),
        FeeTerm.find({ school, ...(cleanSession ? { session: cleanSession } : {}), status: { $ne: "Inactive" } })
          .sort({ order: 1, name: 1 })
          .lean(),
      ]);

      const activityByStudent = new Map();
      const activityByAdm = new Map();
      for (const act of activities) {
        const tag = act.resource === "passout" ? "PASSOUT" : "DROPOUT";
        if (act.studentId) activityByStudent.set(String(act.studentId), tag);
        if (act.admissionNo) activityByAdm.set(String(act.admissionNo).toLowerCase(), tag);
      }

      const linkedUserIds = new Set();
      const candidates = [];

      for (const s of admStudents) {
        if (s.studentUser?._id) linkedUserIds.add(String(s.studentUser._id));
        const sid = String(s._id);
        const admNo = String(s.admissionNo || "").trim();
        let derivedStatus = "CURRENTLY STUDYING";
        if (activityByStudent.has(sid)) derivedStatus = activityByStudent.get(sid);
        else if (admNo && activityByAdm.has(admNo.toLowerCase())) derivedStatus = activityByAdm.get(admNo.toLowerCase());
        else if (s.isDisabled || String(s.status || "").toLowerCase() === "disabled") derivedStatus = "DROPOUT";
        else if (/passout|alumni|graduated/i.test(String(s.status || ""))) derivedStatus = "PASSOUT";

        if (statusFilter && statusFilter !== "ALL" && derivedStatus !== statusFilter) continue;
        if (sectionSet.size > 0 && !sectionSet.has(normalizeSectionToken(s.section))) continue;

        const fullName = `${s.firstName || ""} ${s.lastName || ""}`.trim() || s.studentUser?.name || "";
        const uname = String(s.username || "").trim()
          || (s.studentUser?.email ? String(s.studentUser.email).split("@")[0].toUpperCase() : "")
          || admNo || sid.slice(-6).toUpperCase();

        const rec = {
          _id: sid,
          username: uname,
          name: fullName,
          classId: s.class?._id ? String(s.class._id) : "",
          className: s.class?.class_text || "Unassigned",
          section: s.section || "",
          rollNo: s.rollNumber || "",
          admissionNo: admNo,
          ledgerFolioNo: s.folioNo || admNo || uname,
          fatherName: s.fatherName || "",
          contactNo: s.mobileNumber || s.fatherPhone || s.motherPhone || "",
          photo: s.studentPhoto || s.studentUser?.student_image || "",
          studyStatus: derivedStatus,
        };

        if (qFilter) {
          const hay = `${rec.name} ${rec.username} ${rec.admissionNo} ${rec.rollNo} ${rec.fatherName} ${rec.contactNo} ${rec.className}`.toLowerCase();
          if (!hay.includes(qFilter)) continue;
        }
        candidates.push(rec);
      }

      for (const ls of legacyStudents) {
        if (linkedUserIds.has(String(ls._id))) continue;
        if (statusFilter && statusFilter !== "ALL" && statusFilter !== "CURRENTLY STUDYING") continue;
        if (sectionSet.size > 0) continue;
        const sid = String(ls._id);
        const uname = ls.email ? String(ls.email).split("@")[0].toUpperCase() : ls.roll_number || sid.slice(-6).toUpperCase();

        const rec = {
          _id: sid,
          username: uname,
          name: ls.name || "",
          classId: ls.student_class?._id ? String(ls.student_class._id) : "",
          className: ls.student_class?.class_text || "Unassigned",
          section: "",
          rollNo: ls.roll_number || "",
          admissionNo: ls.roll_number || uname,
          ledgerFolioNo: ls.roll_number || uname,
          fatherName: ls.guardian || "",
          contactNo: ls.guardian_phone || "",
          photo: ls.student_image || "",
          studyStatus: "CURRENTLY STUDYING",
        };

        if (qFilter) {
          const hay = `${rec.name} ${rec.username} ${rec.admissionNo} ${rec.rollNo} ${rec.fatherName} ${rec.contactNo} ${rec.className}`.toLowerCase();
          if (!hay.includes(qFilter)) continue;
        }
        candidates.push(rec);
      }

      const studentObjectIds = candidates.map((c) => new mongoose.Types.ObjectId(c._id));
      const collections = studentObjectIds.length
        ? await FeeCollection.find({ school, student: { $in: studentObjectIds } }).sort({ dueDate: 1 }).lean()
        : [];

      const refGroupIds = [
        ...new Set(
          collections
            .map((c) => extractGroupIdFromNote(c.note))
            .filter((id) => id && mongoose.Types.ObjectId.isValid(id))
        ),
      ];
      const refGroups = refGroupIds.length
        ? await StudentFeeGroup.find({ _id: { $in: refGroupIds }, school }).lean()
        : [];
      const groupById = new Map(refGroups.map((g) => [String(g._id), g]));

      const now = new Date();
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const msPerDay = 86400000;

      const aggMap = new Map();
      const discoveredGroups = new Set(dbFeeGroups.map((g) => g.name).filter(Boolean));
      discoveredGroups.add("Back Dues");

      for (const col of collections) {
        if (!matchesSessionForCollection(col, cleanSession)) continue;
        const gid = extractGroupIdFromNote(col.note);
        const groupDoc = gid ? groupById.get(gid) : null;
        const term = extractTermFromCol(col, groupDoc);
        const groupName = String(col.feeGroup || groupDoc?.name || "General").trim();
        discoveredGroups.add(groupName);

        if (groupSet.size > 0 && !groupSet.has(groupName.toLowerCase())) continue;
        if (termSet.size > 0 && !termSet.has(term)) continue;

        const sid = String(col.student);
        if (!aggMap.has(sid)) {
          aggMap.set(sid, {
            totalFee: 0,
            discountAmount: 0,
            fineAmount: 0,
            totalPaid: 0,
            balance: 0,
            overdueAmount: 0,
            overdueTermsCount: 0,
            pendingTermsCount: 0,
            maxDaysOverdue: 0,
            nearestDueDate: null,
            feeGroups: new Set(),
            termDetails: [],
          });
        }

        const agg = aggMap.get(sid);
        const amt = round2(col.amount || 0);
        const disc = round2(col.discountAmount || 0);
        const fine = round2(col.fineAmount || 0);
        const paid = round2(col.paidAmount || 0);
        const bal = computeBalance(col);

        agg.totalFee = round2(agg.totalFee + amt);
        agg.discountAmount = round2(agg.discountAmount + disc);
        agg.fineAmount = round2(agg.fineAmount + fine);
        agg.totalPaid = round2(agg.totalPaid + paid);
        agg.balance = round2(agg.balance + bal);
        agg.feeGroups.add(groupName);

        let daysOverdue = 0;
        const colDue = col.dueDate ? new Date(col.dueDate) : null;
        const validDue = colDue && !Number.isNaN(colDue.getTime()) ? colDue : null;
        if (bal > 0) {
          agg.pendingTermsCount += 1;
          if (validDue) {
            if (!agg.nearestDueDate || validDue < agg.nearestDueDate) agg.nearestDueDate = validDue;
            if (validDue < startOfToday) {
              daysOverdue = Math.floor((startOfToday - validDue) / msPerDay);
              agg.overdueAmount = round2(agg.overdueAmount + bal);
              agg.overdueTermsCount += 1;
              if (daysOverdue > agg.maxDaysOverdue) agg.maxDaysOverdue = daysOverdue;
            }
          }
        }

        // Build per-term Fee Type Details string for Demand Notice preview + row expansion
        let detailsText = "";
        const breakdownItems =
          Array.isArray(col.items) && col.items.length > 0
            ? col.items
            : Array.isArray(groupDoc?.items) && groupDoc.items.length > 0
              ? groupDoc.items
              : [];
        if (breakdownItems.length > 0 && bal > 0) {
          const itemsSum = breakdownItems.reduce((s, it) => s + (Number(it.amount) || 0), 0);
          let rem = bal;
          const parts = [];
          breakdownItems.forEach((it, idx) => {
            const share = idx === breakdownItems.length - 1 ? rem : itemsSum > 0 ? round2((bal * (Number(it.amount) || 0)) / itemsSum) : 0;
            rem = Math.max(0, round2(rem - share));
            if (share > 0) parts.push(`${it.feeType}: ${share}`);
          });
          detailsText = parts.join(", ");
        } else {
          detailsText = `${groupName}: ${bal > 0 ? bal : amt}`;
        }

        agg.termDetails.push({
          _id: String(col._id),
          groupName,
          term,
          totalFee: amt,
          discountAmount: disc,
          fineAmount: fine,
          paidAmount: paid,
          balance: bal,
          dueDate: validDue,
          daysOverdue,
          payStatus: computePayStatus(col),
          detailsText,
        });
      }

      // Assemble full student rows + Class-wise breakdown (across all filtered candidates before dueStatus split)
      const classStatsMap = new Map();
      const allEvaluated = [];

      for (const st of candidates) {
        const agg = aggMap.get(st._id) || {
          totalFee: 0,
          discountAmount: 0,
          fineAmount: 0,
          totalPaid: 0,
          balance: 0,
          overdueAmount: 0,
          overdueTermsCount: 0,
          pendingTermsCount: 0,
          maxDaysOverdue: 0,
          nearestDueDate: null,
          feeGroups: new Set(),
          termDetails: [],
        };

        if ((groupSet.size > 0 || termSet.size > 0) && agg.termDetails.length === 0) continue;

        let dueCategory = "Cleared";
        if (agg.balance > 0) {
          if (agg.overdueAmount > 0) dueCategory = "Overdue";
          else if (agg.totalPaid > 0) dueCategory = "Partial";
          else dueCategory = "Unpaid";
        }

        // Update class-wise breakdown
        const clsKey = st.className || "Unassigned";
        if (!classStatsMap.has(clsKey)) {
          classStatsMap.set(clsKey, {
            classId: st.classId,
            className: clsKey,
            studentsCount: 0,
            dueStudentsCount: 0,
            overdueStudentsCount: 0,
            totalFee: 0,
            totalPaid: 0,
            totalBalance: 0,
          });
        }
        const cs = classStatsMap.get(clsKey);
        cs.studentsCount += 1;
        if (agg.balance > 0) cs.dueStudentsCount += 1;
        if (agg.overdueAmount > 0) cs.overdueStudentsCount += 1;
        cs.totalFee = round2(cs.totalFee + agg.totalFee);
        cs.totalPaid = round2(cs.totalPaid + agg.totalPaid);
        cs.totalBalance = round2(cs.totalBalance + agg.balance);

        allEvaluated.push({
          ...st,
          totalFee: agg.totalFee,
          discountAmount: agg.discountAmount,
          fineAmount: agg.fineAmount,
          adjustmentFee: round2(agg.fineAmount - agg.discountAmount),
          totalPaid: agg.totalPaid,
          balance: agg.balance,
          overdueAmount: agg.overdueAmount,
          overdueTermsCount: agg.overdueTermsCount,
          pendingTermsCount: agg.pendingTermsCount,
          maxDaysOverdue: agg.maxDaysOverdue,
          nearestDueDate: agg.nearestDueDate,
          dueCategory,
          feeGroups: Array.from(agg.feeGroups),
          termDetails: agg.termDetails,
        });
      }

      // Compute tab counts across allEvaluated
      const tabCounts = {
        ALL_DUES: allEvaluated.filter((r) => r.balance > 0).length,
        OVERDUE: allEvaluated.filter((r) => r.overdueAmount > 0).length,
        PARTIAL: allEvaluated.filter((r) => r.balance > 0 && r.totalPaid > 0).length,
        UNPAID: allEvaluated.filter((r) => r.balance > 0 && r.totalPaid <= 0).length,
        CLEARED: allEvaluated.filter((r) => r.balance <= 0).length,
        ALL: allEvaluated.length,
      };

      // Filter by dueStatus + balanceMin/Max
      const filteredRows = allEvaluated.filter((r) => {
        if (dueFilter === "ALL_DUES" && r.balance <= 0) return false;
        if (dueFilter === "OVERDUE" && r.overdueAmount <= 0) return false;
        if (dueFilter === "PARTIAL" && !(r.balance > 0 && r.totalPaid > 0)) return false;
        if (dueFilter === "UNPAID" && !(r.balance > 0 && r.totalPaid <= 0)) return false;
        if (dueFilter === "CLEARED" && r.balance > 0) return false;
        if (hasMin && r.balance < minBalNum) return false;
        if (hasMax && r.balance > maxBalNum) return false;
        return true;
      });

      // Default sort: highest balance first so biggest dues stand out immediately
      filteredRows.sort((a, b) => b.balance - a.balance || b.maxDaysOverdue - a.maxDaysOverdue);

      const summary = filteredRows.reduce(
        (acc, r) => {
          acc.totalStudents += 1;
          if (r.balance > 0) acc.defaulterCount += 1;
          if (r.overdueAmount > 0) acc.overdueStudentsCount += 1;
          acc.totalFee = round2(acc.totalFee + r.totalFee);
          acc.totalDiscount = round2(acc.totalDiscount + r.discountAmount);
          acc.totalFine = round2(acc.totalFine + r.fineAmount);
          acc.totalPaid = round2(acc.totalPaid + r.totalPaid);
          acc.totalBalance = round2(acc.totalBalance + r.balance);
          acc.totalOverdue = round2(acc.totalOverdue + r.overdueAmount);
          return acc;
        },
        {
          totalStudents: 0,
          defaulterCount: 0,
          overdueStudentsCount: 0,
          totalFee: 0,
          totalDiscount: 0,
          totalFine: 0,
          totalPaid: 0,
          totalBalance: 0,
          totalOverdue: 0,
        }
      );

      const classBreakdown = Array.from(classStatsMap.values())
        .map((c) => {
          const denom = c.totalPaid + c.totalBalance;
          return {
            ...c,
            collectionPct: denom > 0 ? Math.round((c.totalPaid / denom) * 100) : 100,
          };
        })
        .sort((a, b) => b.totalBalance - a.totalBalance);

      res.json({
        success: true,
        data: {
          session: cleanSession,
          school: schoolDoc || { school_name: "School", address: "", email: "", phone: "", school_image: "" },
          students: filteredRows,
          summary,
          tabCounts,
          classBreakdown,
          meta: {
            feeGroups: Array.from(discoveredGroups).sort().map((n) => ({ value: n, label: n })),
            feeTerms: dbFeeTerms.map((t) => ({ value: normalizeTermKey(t.name), label: t.name })),
          },
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to load student dues dashboard");
    }
  },

  // ─── Dynamic Search Fee Payment Receipts ───────────────────────────────────
  // GET /api/student-fee/payment/search-receipts
  searchFeePaymentReceipts: async (req, res) => {
    try {
      const school = schoolId(req);
      const {
        session = "",
        receiptNo = "",
        search = "",
        classId = "",
        section = "",
        paymentMode = "",
        collectedBy = "",
        dateFrom = "",
        dateTo = "",
        minAmount = "",
        maxAmount = "",
      } = req.query || {};

      const cleanSession = String(session || "").trim();
      const recFilter = String(receiptNo || "").trim().toLowerCase();
      const qFilter = String(search || "").trim().toLowerCase();
      const modeFilter = String(paymentMode || "").trim().toLowerCase();
      const collectorFilter = String(collectedBy || "").trim().toLowerCase();
      const sectionNorm = normalizeSectionToken(section);

      const fromDateObj = dateFrom ? new Date(`${dateFrom}T00:00:00.000Z`) : null;
      const toDateObj = dateTo ? new Date(`${dateTo}T23:59:59.999Z`) : null;
      const validFrom = fromDateObj && !Number.isNaN(fromDateObj.getTime()) ? fromDateObj : null;
      const validTo = toDateObj && !Number.isNaN(toDateObj.getTime()) ? toDateObj : null;

      const hasMin = minAmount !== "" && minAmount !== null && minAmount !== undefined && Number.isFinite(Number(minAmount));
      const hasMax = maxAmount !== "" && maxAmount !== null && maxAmount !== undefined && Number.isFinite(Number(maxAmount));
      const minNum = hasMin ? Number(minAmount) : null;
      const maxNum = hasMax ? Number(maxAmount) : null;

      // Resolve selected class name if classId provided
      let targetClassName = "";
      if (classId && mongoose.Types.ObjectId.isValid(classId)) {
        const clsModel = require("../model/class.model");
        const clsDoc = await clsModel.findOne({ _id: classId, school }).select("class_text").lean();
        targetClassName = String(clsDoc?.class_text || "").trim().toLowerCase();
      }

      const [schoolDoc, receipts, legacyPayments] = await Promise.all([
        School.findById(school).select("school_name address phone email school_image").lean(),
        StudentFeeReceipt.find({
          school,
          status: "Active",
          ...(cleanSession ? { session: cleanSession } : {}),
        })
          .sort({ datePaid: -1, createdAt: -1 })
          .limit(1000)
          .lean(),
        LegacyFeePayment.find({
          school,
          isReverted: { $ne: true },
        })
          .populate({
            path: "student",
            select: "firstName lastName admissionNo rollNumber section fatherName mobileNumber class",
            populate: { path: "class", select: "class_text" },
          })
          .sort({ paymentDate: -1, createdAt: -1 })
          .limit(500)
          .lean(),
      ]);

      // Fetch latest student contact/father info for receipts
      const receiptStudentIds = [
        ...new Set(
          receipts
            .map((r) => (r.studentId && mongoose.Types.ObjectId.isValid(r.studentId) ? String(r.studentId) : null))
            .filter(Boolean)
        ),
      ];
      const admLookupDocs = receiptStudentIds.length
        ? await StudentAdmission.find({ _id: { $in: receiptStudentIds }, school })
            .select("_id fatherName mobileNumber fatherPhone rollNumber")
            .lean()
        : [];
      const admById = new Map(admLookupDocs.map((a) => [String(a._id), a]));

      const seenReceiptNos = new Set();
      const combined = [];

      for (const r of receipts) {
        const rNo = String(r.receiptNo || "").trim();
        if (rNo) seenReceiptNos.add(rNo.toLowerCase());
        const admInfo = admById.get(String(r.studentId));
        combined.push({
          _id: String(r._id),
          source: "receipt",
          canEditDelete: true,
          receiptNo: rNo,
          studentId: r.studentId ? String(r.studentId) : "",
          studentName: r.studentName || "Student",
          username: r.username || "",
          admissionNo: r.admissionNo || "",
          rollNo: admInfo?.rollNumber || "",
          className: r.className || "",
          section: r.section || "",
          fatherName: admInfo?.fatherName || "",
          contactNo: admInfo?.mobileNumber || admInfo?.fatherPhone || "",
          session: r.session || "",
          collectedByUser: r.collectedByUser || "ADMIN",
          amountPaid: round2(r.amountPaid || 0),
          feeDiscount: round2(r.feeDiscount || 0),
          fineAmount: round2(r.fineAmount || 0),
          paymentMode: r.paymentMode || "Cash",
          transactionId: r.transactionId || "",
          datePaid: r.datePaid || r.createdAt,
          remarks: r.remarks || "",
          allocations: r.allocations || [],
        });
      }

      // Include legacy FeePayment rows (when no session filter or legacy rows don't conflict)
      for (const lp of legacyPayments) {
        const rNo = String(lp.receiptNumber || lp.paymentId || "").trim();
        if (rNo && seenReceiptNos.has(rNo.toLowerCase())) continue;
        const st = lp.student || {};
        combined.push({
          _id: String(lp._id),
          source: "legacy",
          canEditDelete: false,
          receiptNo: rNo || String(lp._id).slice(-6).toUpperCase(),
          studentId: st._id ? String(st._id) : "",
          studentName: `${st.firstName || ""} ${st.lastName || ""}`.trim() || "Student",
          username: st.admissionNo || "",
          admissionNo: st.admissionNo || "",
          rollNo: st.rollNumber || "",
          className: st.class?.class_text || "",
          section: st.section || "",
          fatherName: st.fatherName || "",
          contactNo: st.mobileNumber || "",
          session: cleanSession || "",
          collectedByUser: lp.collectedByName || "ADMIN",
          amountPaid: round2(lp.amount || 0),
          feeDiscount: round2(lp.discountAmount || 0),
          fineAmount: round2(lp.fineAmount || 0),
          paymentMode: lp.paymentMode || "Cash",
          transactionId: lp.paymentId || "",
          datePaid: lp.paymentDate || lp.createdAt,
          remarks: lp.note || "",
          allocations: [
            {
              groupName: lp.feeType === "carry-forward" ? "Back Dues" : "Fee Payment",
              term: "-",
              paidAmount: round2(lp.amount || 0),
              discountAmount: round2(lp.discountAmount || 0),
              fineAmount: round2(lp.fineAmount || 0),
            },
          ],
        });
      }

      // Sort newest first
      combined.sort((a, b) => new Date(b.datePaid || 0) - new Date(a.datePaid || 0));

      // Collect dynamic list of collectors before filtering by collector
      const collectors = [...new Set(combined.map((x) => x.collectedByUser).filter(Boolean))].sort();

      // Compute Today's collection across school/session receipts
      const now = new Date();
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
      let todayCollected = 0;
      let todayReceiptsCount = 0;
      for (const item of combined) {
        const d = item.datePaid ? new Date(item.datePaid) : null;
        if (d && !Number.isNaN(d.getTime()) && d >= todayStart && d <= todayEnd) {
          todayCollected = round2(todayCollected + item.amountPaid);
          todayReceiptsCount += 1;
        }
      }

      // Apply filters
      const filtered = combined.filter((item) => {
        if (recFilter) {
          const hayRec = `${item.receiptNo} ${item.transactionId}`.toLowerCase();
          if (!hayRec.includes(recFilter)) return false;
        }
        if (qFilter) {
          const hay = `${item.studentName} ${item.username} ${item.admissionNo} ${item.fatherName} ${item.contactNo} ${item.className} ${item.remarks} ${item.receiptNo}`.toLowerCase();
          if (!hay.includes(qFilter)) return false;
        }
        if (targetClassName && String(item.className || "").trim().toLowerCase() !== targetClassName) return false;
        if (sectionNorm && normalizeSectionToken(item.section) !== sectionNorm) return false;
        if (modeFilter && modeFilter !== "all" && String(item.paymentMode || "").toLowerCase() !== modeFilter) return false;
        if (collectorFilter && String(item.collectedByUser || "").toLowerCase() !== collectorFilter) return false;
        if (validFrom || validTo) {
          const dt = item.datePaid ? new Date(item.datePaid) : null;
          if (!dt || Number.isNaN(dt.getTime())) return false;
          if (validFrom && dt < validFrom) return false;
          if (validTo && dt > validTo) return false;
        }
        if (hasMin && item.amountPaid < minNum) return false;
        if (hasMax && item.amountPaid > maxNum) return false;
        return true;
      });

      // Compute summary & mode breakdown on filtered results
      const uniqueStudents = new Set();
      const modeMap = new Map();
      let totalCollected = 0;
      let totalDiscount = 0;
      let totalFine = 0;

      for (const item of filtered) {
        if (item.studentId) uniqueStudents.add(item.studentId);
        totalCollected = round2(totalCollected + item.amountPaid);
        totalDiscount = round2(totalDiscount + item.feeDiscount);
        totalFine = round2(totalFine + item.fineAmount);

        const m = item.paymentMode || "Cash";
        if (!modeMap.has(m)) modeMap.set(m, { mode: m, count: 0, amount: 0 });
        const md = modeMap.get(m);
        md.count += 1;
        md.amount = round2(md.amount + item.amountPaid);
      }

      const modeBreakdown = Array.from(modeMap.values())
        .map((m) => ({
          ...m,
          sharePct: totalCollected > 0 ? Math.round((m.amount / totalCollected) * 100) : 0,
        }))
        .sort((a, b) => b.amount - a.amount);

      res.json({
        success: true,
        data: {
          session: cleanSession,
          school: schoolDoc || { school_name: "School", address: "", email: "", phone: "", school_image: "" },
          receipts: filtered,
          summary: {
            totalReceipts: filtered.length,
            uniqueStudentsCount: uniqueStudents.size,
            totalCollected,
            totalDiscount,
            totalFine,
            avgReceiptAmount: filtered.length > 0 ? round2(totalCollected / filtered.length) : 0,
            todayCollected,
            todayReceiptsCount,
          },
          modeBreakdown,
          collectors,
        },
      });
    } catch (error) {
      handleError(res, error, "Unable to search fee payment receipts");
    }
  },
};

module.exports = studentFeePaymentController;
