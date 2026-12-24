const mongoose = require("mongoose");
const School = require("../model/role/school.model");
const { pickCurrentSessionFromConfigs } = require("../utils/academicSession");
const ClassModel = require("../model/class.model");
const Section = require("../model/section.model");
const MasterConfiguration = require("../model/masterConfiguration.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const StudentFeeReceipt = require("../model/studentFee/studentFeeReceipt.model");
const LegacyFeePayment = require("../model/feeCollections/feePayment.model");
const FeeType = require("../model/feeCollections/feeType.model");
const FeeGroup = require("../model/feeCollections/feeGroup.model");
const FeeTerm = require("../model/studentFee/feeTerm.model");
const HumanResource = require("../model/humanResource.model");

const schoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

function matchesStudentStatus(rawStatus, selectedStatus) {
  if (!selectedStatus) return true;
  const normalized = String(rawStatus || "").trim().toUpperCase().replace(/\s+/g, " ");
  const target = String(selectedStatus || "").trim().toUpperCase().replace(/\s+/g, " ");
  if (target === "CURRENTLY STUDYING" || target === "CURRENTLYSTUDYING") {
    return (
      !normalized ||
      normalized === "CURRENTLY STUDYING" ||
      normalized === "ACTIVE" ||
      (!normalized.includes("DROP") && !normalized.includes("GRAD") && !normalized.includes("PASS"))
    );
  }
  if (target === "DROPOUT") return normalized.includes("DROP");
  if (target === "PASSOUT" || target === "GRADUATED") return normalized.includes("GRAD") || normalized.includes("PASS");
  return normalized === target;
}

function enumerateDates(startDate, endDate) {
  const from = new Date(`${startDate}T00:00:00.000Z`);
  const to = new Date(`${endDate}T00:00:00.000Z`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) return [];
  const dates = [];
  const cur = new Date(from);
  // Cap at 366 days to prevent accidental huge ranges
  let guard = 0;
  while (cur <= to && guard < 366) {
    dates.push(cur.toISOString().split("T")[0]);
    cur.setUTCDate(cur.getUTCDate() + 1);
    guard += 1;
  }
  return dates;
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
        feeTypes,
        feeGroups,
        feeTerms,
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
        FeeType.find({ school, isActive: { $ne: false } }).select("name").lean(),
        FeeGroup.find({ school, isActive: { $ne: false } }).select("name").lean(),
        FeeTerm.find({ school, status: { $ne: "Inactive" } }).select("name").sort({ order: 1, name: 1 }).lean(),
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

      const feeTypeNames = [
        ...new Set([
          ...feeTypes.map((ft) => String(ft.name || "").trim()).filter(Boolean),
          ...feeGroups.map((fg) => String(fg.name || "").trim()).filter(Boolean),
        ]),
      ].sort((a, b) => a.localeCompare(b));

      const termNames = [
        ...new Set(feeTerms.map((t) => String(t.name || "").trim()).filter(Boolean)),
      ];

      const staffNames = staffDocs
        .map((st) => {
          const code = st.data?.employeeId || st.data?.empId || "";
          const nm = st.name || st.data?.name || "";
          return code && nm ? `${code}|${nm}` : nm;
        })
        .filter(Boolean);

      const ownerEntry = schoolDoc?.owner_name
        ? `OWNER|${String(schoolDoc.owner_name).trim().toUpperCase()}`
        : "";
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
          feeTypes: feeTypeNames,
          terms: termNames,
          createdByList,
          studentStatuses,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load datewise fee collected report options",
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
        feeType = "",
        term = "",
        studentStatus = "",
        createdBy = "",
        session = "",
      } = req.query || {};

      const toList = (val) =>
        String(val || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);

      const classIdList = toList(classId).filter((id) => mongoose.Types.ObjectId.isValid(id));
      const sectionList = toList(section).map((s) => s.toLowerCase());
      const feeTypeList = toList(feeType);
      const feeTypeLowerSet = new Set(feeTypeList.map((s) => s.toLowerCase()));
      const termLowerSet = new Set(toList(term).map((s) => s.toLowerCase()));
      const creatorFilter = String(createdBy || "").trim().toLowerCase();
      const cleanSession = String(session || "").trim();

      const dateFilter = {};
      if (startDate) {
        const from = new Date(`${startDate}T00:00:00.000Z`);
        if (!Number.isNaN(from.getTime())) dateFilter.$gte = from;
      }
      if (endDate) {
        const to = new Date(`${endDate}T23:59:59.999Z`);
        if (!Number.isNaN(to.getTime())) dateFilter.$lte = to;
      }

      let targetClassNames = [];
      if (classIdList.length) {
        const clsDocs = await ClassModel.find({ _id: { $in: classIdList }, school }).select("class_text").lean();
        targetClassNames = clsDocs.map((c) => String(c.class_text || "").trim().toLowerCase()).filter(Boolean);
      }

      const receiptQuery = { school, status: "Active" };
      if (Object.keys(dateFilter).length) receiptQuery.datePaid = dateFilter;
      if (cleanSession) receiptQuery.session = cleanSession;

      const legacyQuery = { school, isReverted: { $ne: true } };
      if (Object.keys(dateFilter).length) legacyQuery.paymentDate = dateFilter;

      const [receipts, legacyPayments] = await Promise.all([
        StudentFeeReceipt.find(receiptQuery).sort({ datePaid: 1, createdAt: 1 }).lean(),
        LegacyFeePayment.find(legacyQuery)
          .populate({
            path: "student",
            select: "section studentStatus admissionSession class",
            populate: { path: "class", select: "class_text" },
          })
          .sort({ paymentDate: 1, createdAt: 1 })
          .lean(),
      ]);

      const studentIds = [
        ...new Set(
          receipts
            .map((r) => r.studentId)
            .filter((id) => id && mongoose.Types.ObjectId.isValid(id))
            .map(String)
        ),
      ];

      const admDocs = studentIds.length
        ? await StudentAdmission.find({ _id: { $in: studentIds }, school })
            .populate("class", "class_text")
            .select("_id studentStatus admissionSession class section")
            .lean()
        : [];
      const admById = new Map(admDocs.map((a) => [String(a._id), a]));

      const dateMap = new Map();
      const feeHeadSet = new Set();
      const seenReceipts = new Set();

      if (startDate && endDate) {
        for (const dStr of enumerateDates(startDate, endDate)) {
          dateMap.set(dStr, { date: dStr, amounts: {}, total: 0 });
        }
      }

      const addEntry = (dateStr, headName, amt) => {
        if (!dateStr) return;
        feeHeadSet.add(headName);
        if (!dateMap.has(dateStr)) {
          dateMap.set(dateStr, { date: dateStr, amounts: {}, total: 0 });
        }
        const entry = dateMap.get(dateStr);
        entry.amounts[headName] = (entry.amounts[headName] || 0) + amt;
        entry.total += amt;
      };

      for (const r of receipts) {
        const rNo = String(r.receiptNo || "").trim();
        if (rNo) seenReceipts.add(rNo.toLowerCase());
        const adm = admById.get(String(r.studentId));
        const clsName = String(r.className || adm?.class?.class_text || "").trim().toLowerCase();
        const secName = String(r.section || adm?.section || "").trim().toLowerCase();
        const rawStatus = adm?.studentStatus || "CURRENTLY STUDYING";

        if (targetClassNames.length && !targetClassNames.includes(clsName)) continue;
        if (sectionList.length && !sectionList.includes(secName)) continue;
        if (!matchesStudentStatus(rawStatus, studentStatus)) continue;
        if (creatorFilter) {
          const cLower = String(r.collectedByUser || "").trim().toLowerCase();
          if (!cLower.includes(creatorFilter) && !creatorFilter.includes(cLower)) continue;
        }

        const dateStr = r.datePaid ? new Date(r.datePaid).toISOString().split("T")[0] : "";
        const allocations = Array.isArray(r.allocations) ? r.allocations : [];
        if (allocations.length) {
          for (const a of allocations) {
            const tName = String(a.term || "").trim().toLowerCase();
            const gName = String(a.groupName || "General Fee").trim();
            if (termLowerSet.size && !termLowerSet.has(tName)) continue;
            if (feeTypeLowerSet.size && !feeTypeLowerSet.has(gName.toLowerCase())) continue;
            addEntry(dateStr, gName, Number(a.paidAmount || 0));
          }
        } else if (!termLowerSet.size) {
          const gName = "General Fee";
          if (feeTypeLowerSet.size && !feeTypeLowerSet.has(gName.toLowerCase())) continue;
          addEntry(dateStr, gName, Number(r.amountPaid || 0));
        }
      }

      for (const lp of legacyPayments) {
        const rNo = String(lp.receiptNumber || lp.paymentId || "").trim();
        if (rNo && seenReceipts.has(rNo.toLowerCase())) continue;
        const st = lp.student || {};
        const clsName = String(st.class?.class_text || "").trim().toLowerCase();
        const secName = String(st.section || "").trim().toLowerCase();
        const rawStatus = st.studentStatus || "CURRENTLY STUDYING";

        if (cleanSession && st.admissionSession && st.admissionSession !== cleanSession) continue;
        if (targetClassNames.length && !targetClassNames.includes(clsName)) continue;
        if (sectionList.length && !sectionList.includes(secName)) continue;
        if (!matchesStudentStatus(rawStatus, studentStatus)) continue;
        if (creatorFilter) {
          const cLower = String(lp.collectedByName || "").trim().toLowerCase();
          if (!cLower.includes(creatorFilter) && !creatorFilter.includes(cLower)) continue;
        }
        if (termLowerSet.size) continue;

        const gName = "General Fee";
        if (feeTypeLowerSet.size && !feeTypeLowerSet.has(gName.toLowerCase())) continue;
        const dateStr = lp.paymentDate ? new Date(lp.paymentDate).toISOString().split("T")[0] : "";
        addEntry(dateStr, gName, Number(lp.amount || 0));
      }

      const feeTypeColumns = feeTypeList.length
        ? [...new Set([...feeTypeList, ...Array.from(feeHeadSet)])]
        : Array.from(feeHeadSet);

      const rows = Array.from(dateMap.values()).sort((a, b) => a.date.localeCompare(b.date));

      return res.json({
        success: true,
        data: {
          feeTypeColumns,
          records: rows,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load datewise fee collected report",
        error: error.message,
      });
    }
  },
};
