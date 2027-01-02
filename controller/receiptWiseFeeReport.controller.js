const mongoose = require("mongoose");
const School = require("../model/role/school.model");
const { pickCurrentSessionFromConfigs } = require("../utils/academicSession");
const ClassModel = require("../model/class.model");
const Section = require("../model/section.model");
const MasterConfiguration = require("../model/masterConfiguration.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const { sortByRollAsc } = require("../utils/studentRollSort");
const StudentFeeReceipt = require("../model/studentFee/studentFeeReceipt.model");
const LegacyFeePayment = require("../model/feeCollections/feePayment.model");
const FeeCollection = require("../model/feeCollections/feeCollection.model");
const HumanResource = require("../model/humanResource.model");

const schoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

function formatDateTime(d) {
  if (!d) return "";
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return "";
  const dd = String(dt.getDate()).padStart(2, "0");
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const yyyy = dt.getFullYear();
  const hh = dt.getHours();
  const min = String(dt.getMinutes()).padStart(2, "0");
  return `${dd}-${mm}-${yyyy} ${hh}:${min}`;
}

function normalizeStatusDisplay(raw) {
  const s = String(raw || "").trim().toUpperCase();
  if (!s || s === "CURRENTLY STUDYING" || s === "CURRENTLYSTUDYING" || s === "ACTIVE") {
    return "Studying";
  }
  if (s.includes("DROP")) return "Dropout";
  if (s.includes("GRAD") || s.includes("PASS")) return "Passout";
  return raw;
}

function matchesStudentStatus(rawStatus, selectedStatuses) {
  if (!Array.isArray(selectedStatuses) || selectedStatuses.length === 0) return true;
  const normalized = String(rawStatus || "").trim().toUpperCase().replace(/\s+/g, " ");
  return selectedStatuses.some((sel) => {
    const target = String(sel || "").trim().toUpperCase().replace(/\s+/g, " ");
    if (target === "CURRENTLY STUDYING" || target === "CURRENTLYSTUDYING") {
      return !normalized || normalized === "CURRENTLY STUDYING" || normalized === "ACTIVE" || (!normalized.includes("DROP") && !normalized.includes("GRAD") && !normalized.includes("PASS"));
    }
    if (target === "DROPOUT") return normalized.includes("DROP");
    if (target === "PASSOUT" || target === "GRADUATED") return normalized.includes("GRAD") || normalized.includes("PASS");
    return normalized === target;
  });
}

module.exports = {
  getOptions: async (req, res) => {
    try {
      const school = schoolId(req);

      const [
        schoolDoc,
        classes,
        sectionDocs,
        admSections,
        sessionConfigs,
        receiptSessions,
        admSessions,
        paymentMethodConfigs,
        receiptModes,
        legacyModes,
        receiptCollectors,
        legacyCollectors,
        staffDocs,
        admStatuses,
      ] = await Promise.all([
        School.findById(school).select("school_name address phone email school_image owner_name").lean(),
        ClassModel.find({ school }).select("_id class_text class_num").sort({ class_num: 1, class_text: 1 }).lean(),
        Section.find({ school, active: { $ne: false } }).select("name").sort({ position: 1, name: 1 }).lean(),
        StudentAdmission.distinct("section", { school, section: { $nin: ["", null] } }),
        MasterConfiguration.find({ school, module: "session", active: { $ne: false } }).sort({ createdAt: -1 }).lean(),
        StudentFeeReceipt.distinct("session", { school, session: { $nin: ["", null] } }),
        StudentAdmission.distinct("admissionSession", { school, admissionSession: { $nin: ["", null] } }),
        MasterConfiguration.find({ school, module: "payment-method", active: { $ne: false } }).lean(),
        StudentFeeReceipt.distinct("paymentMode", { school, paymentMode: { $nin: ["", null] } }),
        LegacyFeePayment.distinct("paymentMode", { school, paymentMode: { $nin: ["", null] } }),
        StudentFeeReceipt.distinct("collectedByUser", { school, collectedByUser: { $nin: ["", null] } }),
        LegacyFeePayment.distinct("collectedByName", { school, collectedByName: { $nin: ["", null] } }),
        HumanResource.find({ school }).select("name data").lean(),
        StudentAdmission.distinct("studentStatus", { school, studentStatus: { $nin: ["", null] } }),
      ]);

      const sections = [
        ...new Set([
          ...sectionDocs.map((s) => String(s.name || "").trim()).filter(Boolean),
          ...admSections.map((s) => String(s || "").trim()).filter(Boolean),
        ]),
      ].sort((a, b) => a.localeCompare(b));

      const currentSession = pickCurrentSessionFromConfigs(sessionConfigs);
      const sessions = [
        ...new Set([
          currentSession,
          ...sessionConfigs.map((c) => String(c.name || c.data?.session || c.data?.name || "").trim()).filter(Boolean),
          ...receiptSessions.map((s) => String(s || "").trim()).filter(Boolean),
          ...admSessions.map((s) => String(s || "").trim()).filter(Boolean),
        ].filter(Boolean)),
      ];

      const paymentMethods = [
        ...new Set([
          ...paymentMethodConfigs.map((c) => String(c.name || c.data?.name || "").trim()).filter(Boolean),
          ...receiptModes.map((m) => String(m || "").trim()).filter(Boolean),
          ...legacyModes.map((m) => String(m || "").trim()).filter(Boolean),
        ]),
      ].sort((a, b) => a.localeCompare(b));

      const staffNames = staffDocs
        .map((st) => {
          const code = st.data?.employeeId || st.data?.empId || "";
          const nm = st.name || st.data?.name || "";
          return code && nm ? `${code}|${nm}` : nm;
        })
        .filter(Boolean);

      const ownerEntry = schoolDoc?.owner_name ? `OWNER|${String(schoolDoc.owner_name).trim().toUpperCase()}` : "";

      const createdByList = [
        ...new Set([
          ownerEntry,
          ...receiptCollectors.map((c) => String(c || "").trim()).filter(Boolean),
          ...legacyCollectors.map((c) => String(c || "").trim()).filter(Boolean),
          ...staffNames,
        ].filter(Boolean)),
      ];

      const studentStatuses = ["CURRENTLY STUDYING", "DROPOUT", "PASSOUT"];

      return res.json({
        success: true,
        data: {
          schoolInfo: schoolDoc || {},
          classes: classes.map((c) => ({ _id: String(c._id), label: c.class_text })),
          sections,
          sessions,
          currentSession,
          paymentMethods,
          createdByList,
          studentStatuses,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load receipt-wise fee report options",
        error: error.message,
      });
    }
  },

  searchReport: async (req, res) => {
    try {
      const school = schoolId(req);
      const {
        startDate = "",
        endDate = "",
        classId = "",
        section = "",
        createdBy = "",
        paymentMethod = "",
        sessions = "",
        studentStatus = "",
      } = req.query || {};

      const sessionList = String(sessions || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      const statusList = String(studentStatus || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      const dateFilter = {};
      if (startDate) {
        const from = new Date(`${startDate}T00:00:00.000Z`);
        if (!Number.isNaN(from.getTime())) dateFilter.$gte = from;
      }
      if (endDate) {
        const to = new Date(`${endDate}T23:59:59.999Z`);
        if (!Number.isNaN(to.getTime())) dateFilter.$lte = to;
      }

      let targetClassName = "";
      if (classId && mongoose.Types.ObjectId.isValid(classId)) {
        const clsDoc = await ClassModel.findOne({ _id: classId, school }).select("class_text").lean();
        targetClassName = String(clsDoc?.class_text || "").trim().toLowerCase();
      }
      const targetSection = String(section || "").trim().toLowerCase();
      const targetMethod = String(paymentMethod || "").trim().toLowerCase();
      const targetCreator = String(createdBy || "").trim().toLowerCase();

      const receiptQuery = { school, status: "Active" };
      if (Object.keys(dateFilter).length) receiptQuery.datePaid = dateFilter;
      if (sessionList.length) receiptQuery.session = { $in: sessionList };

      const legacyQuery = { school, isReverted: { $ne: true } };
      if (Object.keys(dateFilter).length) legacyQuery.paymentDate = dateFilter;

      const [receipts, legacyPayments] = await Promise.all([
        StudentFeeReceipt.find(receiptQuery).sort({ datePaid: -1, createdAt: -1 }).lean(),
        LegacyFeePayment.find(legacyQuery)
          .populate({
            path: "student",
            select: "firstName lastName admissionNo rollNumber username section fatherName mobileNumber smsNumber studentStatus admissionSession class",
            populate: { path: "class", select: "class_text" },
          })
          .sort({ paymentDate: -1, createdAt: -1 })
          .lean(),
      ]);

      const studentIds = [
        ...new Set(
          [
            ...receipts.map((r) => r.studentId),
            ...legacyPayments.map((lp) => lp.student?._id || lp.student),
          ]
            .filter((id) => id && mongoose.Types.ObjectId.isValid(id))
            .map(String)
        ),
      ];

      const [admDocs, feeCollections] = await Promise.all([
        studentIds.length
          ? StudentAdmission.find({ _id: { $in: studentIds }, school })
              .populate("class", "class_text")
              .select("_id username admissionNo rollNumber firstName lastName section fatherName mobileNumber smsNumber studentStatus admissionSession class")
              .lean()
          : [],
        studentIds.length
          ? FeeCollection.find({ school, student: { $in: studentIds } })
              .select("student amount paidAmount discountAmount fineAmount balance")
              .lean()
          : [],
      ]);

      const admById = new Map(admDocs.map((a) => [String(a._id), a]));

      // Compute per-student total fee & balance from FeeCollection
      const studentTotalsMap = new Map();
      for (const fc of feeCollections) {
        const sid = String(fc.student);
        if (!studentTotalsMap.has(sid)) {
          studentTotalsMap.set(sid, { totalFee: 0, totalBalance: 0 });
        }
        const entry = studentTotalsMap.get(sid);
        entry.totalFee += Number(fc.amount || 0);
        entry.totalBalance += Math.max(0, Number(fc.balance || 0));
      }

      const seenReceipts = new Set();
      const rows = [];

      const pushRow = (item) => {
        if (targetClassName && String(item.className || "").trim().toLowerCase() !== targetClassName) {
          return;
        }
        if (targetSection && String(item.section || "").trim().toLowerCase() !== targetSection) {
          return;
        }
        if (targetMethod) {
          const modeLower = String(item.paymentMode || "").trim().toLowerCase();
          if (targetMethod === "online") {
            if (!["upi", "bank transfer", "card", "online"].includes(modeLower)) return;
          } else if (modeLower !== targetMethod) {
            return;
          }
        }
        if (targetCreator) {
          const creatorLower = String(item.createdBy || "").trim().toLowerCase();
          if (!creatorLower.includes(targetCreator) && !targetCreator.includes(creatorLower)) {
            return;
          }
        }
        if (sessionList.length && item.session && !sessionList.includes(item.session)) {
          return;
        }
        if (!matchesStudentStatus(item.rawStatus, statusList)) {
          return;
        }

        rows.push(item);
      };

      for (const r of receipts) {
        const rNo = String(r.receiptNo || "").trim();
        if (rNo) seenReceipts.add(rNo.toLowerCase());
        const sid = r.studentId ? String(r.studentId) : "";
        const adm = admById.get(sid);
        const stTotals = studentTotalsMap.get(sid) || { totalFee: 0, totalBalance: 0 };

        const feeDetails = Array.isArray(r.allocations) && r.allocations.length
          ? r.allocations.map((a) => [a.groupName, a.term, a.paidAmount].filter(Boolean).join(" - ")).join(", ")
          : "Fee Payment";

        const rawStatus = adm?.studentStatus || "CURRENTLY STUDYING";

        pushRow({
          _id: String(r._id),
          studentId: sid,
          username: r.username || adm?.username || "",
          admissionNo: r.admissionNo || adm?.admissionNo || "",
          rollNo: adm?.rollNumber || "",
          name: r.studentName || [adm?.firstName, adm?.lastName].filter(Boolean).join(" ") || "Student",
          className: r.className || adm?.class?.class_text || "",
          section: r.section || adm?.section || "",
          session: r.session || adm?.admissionSession || "",
          rawStatus,
          status: normalizeStatusDisplay(rawStatus),
          receiptNo: rNo,
          paymentDate: formatDateTime(r.datePaid || r.createdAt),
          rawPaymentDate: r.datePaid || r.createdAt,
          contactNo: adm?.mobileNumber || adm?.smsNumber || "",
          paymentMode: r.paymentMode || "Cash",
          total: stTotals.totalFee || Number(r.amountPaid || 0),
          paid: Number(r.amountPaid || 0),
          discount: Number(r.feeDiscount || 0),
          balance: stTotals.totalBalance,
          fatherName: adm?.fatherName || "",
          createdBy: r.collectedByUser || "ADMIN",
          feeDetails,
        });
      }

      for (const lp of legacyPayments) {
        const rNo = String(lp.receiptNumber || lp.paymentId || "").trim();
        if (rNo && seenReceipts.has(rNo.toLowerCase())) continue;
        const st = lp.student || {};
        const sid = st._id ? String(st._id) : "";
        const stTotals = studentTotalsMap.get(sid) || { totalFee: 0, totalBalance: 0 };
        const rawStatus = st.studentStatus || "CURRENTLY STUDYING";

        pushRow({
          _id: String(lp._id),
          studentId: sid,
          username: st.username || "",
          admissionNo: st.admissionNo || "",
          rollNo: st.rollNumber || "",
          name: [st.firstName, st.lastName].filter(Boolean).join(" ") || "Student",
          className: st.class?.class_text || "",
          section: st.section || "",
          session: st.admissionSession || "",
          rawStatus,
          status: normalizeStatusDisplay(rawStatus),
          receiptNo: rNo,
          paymentDate: formatDateTime(lp.paymentDate || lp.createdAt),
          rawPaymentDate: lp.paymentDate || lp.createdAt,
          contactNo: st.mobileNumber || st.smsNumber || "",
          paymentMode: lp.paymentMode || "Cash",
          total: stTotals.totalFee || Number(lp.amount || 0),
          paid: Number(lp.amount || 0),
          discount: Number(lp.discountAmount || 0),
          balance: stTotals.totalBalance,
          fatherName: st.fatherName || "",
          createdBy: lp.collectedByName || "ADMIN",
          feeDetails: lp.note || "Fee Payment",
        });
      }

      // Summary KPIs
      let totalFee = 0;
      let totalPaid = 0;
      let totalDiscount = 0;
      let totalBalance = 0;
      let cashPaid = 0;
      let onlinePaid = 0;

      const countedStudentsForFee = new Set();
      for (const row of rows) {
        totalPaid += row.paid;
        totalDiscount += row.discount;

        if (row.studentId && !countedStudentsForFee.has(row.studentId)) {
          countedStudentsForFee.add(row.studentId);
          totalFee += row.total;
          totalBalance += row.balance;
        } else if (!row.studentId) {
          totalFee += row.total;
          totalBalance += row.balance;
        }

        if (String(row.paymentMode || "").toLowerCase() === "cash") {
          cashPaid += row.paid;
        } else {
          onlinePaid += row.paid;
        }
      }

      return res.json({
        success: true,
        data: {
          summary: {
            totalFee,
            totalPaid,
            totalDiscount,
            totalBalance,
            cashPaid,
            onlinePaid,
          },
          records: sortByRollAsc(rows),
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load receipt-wise fee collection report",
        error: error.message,
      });
    }
  },
};
