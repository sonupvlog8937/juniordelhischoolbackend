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
const FeeType = require("../model/feeCollections/feeType.model");
const FeeGroup = require("../model/feeCollections/feeGroup.model");
const FeeTerm = require("../model/studentFee/feeTerm.model");
const HumanResource = require("../model/humanResource.model");

const schoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

function formatDate(d) {
  if (!d) return "";
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return "";
  const dd = String(dt.getDate()).padStart(2, "0");
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const yyyy = dt.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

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
          feeTypes: feeTypeNames,
          terms: termNames,
          createdByList,
          studentStatuses,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load fee discount report options",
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
        balanceMin = "",
        balanceMax = "",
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
      const feeTypeList = toList(feeType).map((s) => s.toLowerCase());
      const termList = toList(term).map((s) => s.toLowerCase());
      const creatorFilter = String(createdBy || "").trim().toLowerCase();
      const cleanSession = String(session || "").trim();

      const hasMin = balanceMin !== "" && Number.isFinite(Number(balanceMin));
      const hasMax = balanceMax !== "" && Number.isFinite(Number(balanceMax));
      const minBal = hasMin ? Number(balanceMin) : null;
      const maxBal = hasMax ? Number(balanceMax) : null;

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
              .select("student balance")
              .lean()
          : [],
      ]);

      const admById = new Map(admDocs.map((a) => [String(a._id), a]));

      const balanceMap = new Map();
      for (const fc of feeCollections) {
        const sid = String(fc.student);
        balanceMap.set(sid, (balanceMap.get(sid) || 0) + Math.max(0, Number(fc.balance || 0)));
      }

      const seenReceipts = new Set();
      const rows = [];
      const feeHeadSet = new Set();

      const pushRow = (item) => {
        if (
          targetClassNames.length &&
          !targetClassNames.includes(String(item.className || "").trim().toLowerCase())
        ) {
          return;
        }
        if (
          sectionList.length &&
          !sectionList.includes(String(item.section || "").trim().toLowerCase())
        ) {
          return;
        }
        if (cleanSession && item.session && item.session !== cleanSession) {
          return;
        }
        if (!matchesStudentStatus(item.rawStatus, studentStatus)) {
          return;
        }
        if (creatorFilter) {
          const cLower = String(item.createdBy || "").trim().toLowerCase();
          if (!cLower.includes(creatorFilter) && !creatorFilter.includes(cLower)) return;
        }
        if (hasMin && item.balance < minBal) return;
        if (hasMax && item.balance > maxBal) return;

        if (feeTypeList.length) {
          const hasType = item.allocations.some((a) => {
            const gName = String(a.groupName || "").toLowerCase();
            return feeTypeList.some((ft) => gName.includes(ft));
          });
          if (!hasType) return;
        }
        if (termList.length) {
          const hasTerm = item.allocations.some((a) => {
            const tName = String(a.term || "").toLowerCase();
            return termList.some((tm) => tName.includes(tm));
          });
          if (!hasTerm) return;
        }

        Object.keys(item.discountHeads || {}).forEach((head) => feeHeadSet.add(head));
        rows.push(item);
      };

      for (const r of receipts) {
        const rNo = String(r.receiptNo || "").trim();
        if (rNo) seenReceipts.add(rNo.toLowerCase());
        const sid = r.studentId ? String(r.studentId) : "";
        const adm = admById.get(sid);
        const rawStatus = adm?.studentStatus || "CURRENTLY STUDYING";

        const discountHeads = {};
        const allocations = Array.isArray(r.allocations) ? r.allocations : [];
        for (const a of allocations) {
          const headName = String(a.groupName || "General Fee").trim();
          const disc = Number(a.discountAmount || 0);
          discountHeads[headName] = (discountHeads[headName] || 0) + (disc > 0 ? -disc : disc);
        }

        pushRow({
          _id: String(r._id),
          studentId: sid,
          username: r.username || adm?.username || "",
          name: r.studentName || [adm?.firstName, adm?.lastName].filter(Boolean).join(" ") || "Student",
          className: r.className || adm?.class?.class_text || "",
          section: r.section || adm?.section || "",
          rollNo: adm?.rollNumber || "",
          admissionNo: r.admissionNo || adm?.admissionNo || "",
          contact: adm?.mobileNumber || adm?.smsNumber || "",
          fatherName: adm?.fatherName || "",
          date: formatDate(r.datePaid || r.createdAt),
          createdBy: r.collectedByUser || "ADMIN",
          receiptNo: rNo,
          session: r.session || adm?.admissionSession || "",
          rawStatus,
          balance: balanceMap.get(sid) || 0,
          totalDiscount: Number(r.feeDiscount || 0),
          discountHeads,
          allocations,
        });
      }

      for (const lp of legacyPayments) {
        const rNo = String(lp.receiptNumber || lp.paymentId || "").trim();
        if (rNo && seenReceipts.has(rNo.toLowerCase())) continue;
        const st = lp.student || {};
        const sid = st._id ? String(st._id) : "";
        const rawStatus = st.studentStatus || "CURRENTLY STUDYING";
        const disc = Number(lp.discountAmount || 0);

        pushRow({
          _id: String(lp._id),
          studentId: sid,
          username: st.username || "",
          name: [st.firstName, st.lastName].filter(Boolean).join(" ") || "Student",
          className: st.class?.class_text || "",
          section: st.section || "",
          rollNo: st.rollNumber || "",
          admissionNo: st.admissionNo || "",
          contact: st.mobileNumber || st.smsNumber || "",
          fatherName: st.fatherName || "",
          date: formatDate(lp.paymentDate || lp.createdAt),
          createdBy: lp.collectedByName || "ADMIN",
          receiptNo: rNo,
          session: st.admissionSession || "",
          rawStatus,
          balance: balanceMap.get(sid) || 0,
          totalDiscount: disc,
          discountHeads: disc > 0 ? { "General Fee": -disc } : {},
          allocations: [],
        });
      }

      return res.json({
        success: true,
        data: {
          feeHeadColumns: Array.from(feeHeadSet),
          records: sortByRollAsc(rows),
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load fee discount report",
        error: error.message,
      });
    }
  },
};
