const mongoose = require("mongoose");
const School = require("../model/role/school.model");
const ClassModel = require("../model/class.model");
const Section = require("../model/section.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const { sortByRollAsc } = require("../utils/studentRollSort");
const StudentFeeReceipt = require("../model/studentFee/studentFeeReceipt.model");
const FeeCollection = require("../model/feeCollections/feeCollection.model");
const FeeAdjustment = require("../model/studentFee/feeAdjustment.model");
const FeeType = require("../model/feeCollections/feeType.model");
const FeeGroup = require("../model/feeCollections/feeGroup.model");
const FeeTerm = require("../model/studentFee/feeTerm.model");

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

module.exports = {
  getOptions: async (req, res) => {
    try {
      const school = schoolId(req);

      const [
        schoolDoc,
        classes,
        sectionDocs,
        admSections,
        feeTypes,
        feeGroups,
        feeTerms,
        admStatuses,
      ] = await Promise.all([
        School.findById(school).select("school_name address phone email school_image").lean(),
        ClassModel.find({ school }).select("_id class_text class_num").sort({ class_num: 1, class_text: 1 }).lean(),
        Section.find({ school, active: { $ne: false } }).select("name").sort({ position: 1, name: 1 }).lean(),
        StudentAdmission.distinct("section", { school, section: { $nin: ["", null] } }),
        FeeType.find({ school, isActive: { $ne: false } }).select("name").lean(),
        FeeGroup.find({ school, isActive: { $ne: false } }).select("name").lean(),
        FeeTerm.find({ school, status: { $ne: "Inactive" } }).select("name").sort({ order: 1, name: 1 }).lean(),
        StudentAdmission.distinct("studentStatus", { school, studentStatus: { $nin: ["", null] } }),
      ]);

      const sections = [
        ...new Set([
          ...sectionDocs.map((s) => String(s.name || "").trim()).filter(Boolean),
          ...admSections.map((s) => String(s || "").trim()).filter(Boolean),
        ]),
      ].sort((a, b) => a.localeCompare(b));

      const feeTypeNames = [
        ...new Set([
          ...feeTypes.map((ft) => String(ft.name || "").trim()).filter(Boolean),
          ...feeGroups.map((fg) => String(fg.name || "").trim()).filter(Boolean),
        ]),
      ].sort((a, b) => a.localeCompare(b));

      const termNames = [
        ...new Set(feeTerms.map((t) => String(t.name || "").trim()).filter(Boolean)),
      ];

      const studentStatuses = ["CURRENTLY STUDYING", "DROPOUT", "PASSOUT"];

      return res.json({
        success: true,
        data: {
          schoolInfo: schoolDoc || {},
          classes: classes.map((c) => ({ _id: String(c._id), label: c.class_text })),
          sections,
          feeTypes: feeTypeNames,
          terms: termNames,
          studentStatuses,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load termwise fee collected report options",
        error: error.message,
      });
    }
  },

  searchReport: async (req, res) => {
    try {
      const school = schoolId(req);
      const {
        classId = "",
        section = "",
        balanceMin = "",
        balanceMax = "",
        feeType = "",
        term = "",
        studentStatus = "",
      } = req.query || {};

      const toList = (val) =>
        String(val || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);

      const classIdList = toList(classId).filter((id) => mongoose.Types.ObjectId.isValid(id));
      const sectionList = toList(section).map((s) => s.toLowerCase());
      const feeTypeLowerSet = new Set(toList(feeType).map((s) => s.toLowerCase()));
      const selectedTerms = toList(term);
      const selectedTermLowerSet = new Set(selectedTerms.map((s) => s.toLowerCase()));

      const hasMin = balanceMin !== "" && Number.isFinite(Number(balanceMin));
      const hasMax = balanceMax !== "" && Number.isFinite(Number(balanceMax));
      const minBal = hasMin ? Number(balanceMin) : null;
      const maxBal = hasMax ? Number(balanceMax) : null;

      const studentQuery = { school, isDisabled: { $ne: true }, status: { $ne: "Inactive" } };
      if (classIdList.length) studentQuery.class = { $in: classIdList };

      const [students, feeTerms] = await Promise.all([
        StudentAdmission.find(studentQuery)
          .populate("class", "class_text class_num")
          .select("_id username admissionNo rollNumber firstName lastName class section fatherName mobileNumber smsNumber studentStatus")
          .lean(),
        FeeTerm.find({ school, status: { $ne: "Inactive" } }).select("name").sort({ order: 1, name: 1 }).lean(),
      ]);

      const filteredStudents = students.filter((s) => {
        if (sectionList.length && !sectionList.includes(String(s.section || "").trim().toLowerCase())) {
          return false;
        }
        if (!matchesStudentStatus(s.studentStatus, studentStatus)) {
          return false;
        }
        return true;
      });

      const studentIds = filteredStudents.map((s) => s._id);

      const [feeCollections, receipts, adjustments] = await Promise.all([
        studentIds.length
          ? FeeCollection.find({ school, student: { $in: studentIds } })
              .select("student amount paidAmount discountAmount balance")
              .lean()
          : [],
        studentIds.length
          ? StudentFeeReceipt.find({ school, status: "Active", studentId: { $in: studentIds } })
              .select("studentId amountPaid allocations")
              .lean()
          : [],
        studentIds.length
          ? FeeAdjustment.find({ school, status: "Approved", studentId: { $in: studentIds } })
              .select("studentId amount adjustmentType")
              .lean()
          : [],
      ]);

      const ledgerMap = new Map();
      for (const fc of feeCollections) {
        const sid = String(fc.student);
        if (!ledgerMap.has(sid)) {
          ledgerMap.set(sid, { totalFee: 0, totalPaid: 0, balance: 0 });
        }
        const entry = ledgerMap.get(sid);
        entry.totalFee += Number(fc.amount || 0);
        entry.totalPaid += Number(fc.paidAmount || 0);
        entry.balance += Math.max(0, Number(fc.balance || 0));
      }

      const adjMap = new Map();
      for (const adj of adjustments) {
        const sid = String(adj.studentId);
        const signed = adj.adjustmentType === "Credit" ? -Number(adj.amount || 0) : Number(adj.amount || 0);
        adjMap.set(sid, (adjMap.get(sid) || 0) + signed);
      }

      const termAmountsByStudent = new Map();
      const paidByFilterMap = new Map();
      const discoveredTerms = new Set();

      for (const r of receipts) {
        const sid = String(r.studentId);
        if (!termAmountsByStudent.has(sid)) termAmountsByStudent.set(sid, {});
        const map = termAmountsByStudent.get(sid);

        const allocations = Array.isArray(r.allocations) ? r.allocations : [];
        for (const a of allocations) {
          const gName = String(a.groupName || "").trim().toLowerCase();
          const tName = String(a.term || "").trim();
          const amt = Number(a.paidAmount || 0);

          if (feeTypeLowerSet.size && !feeTypeLowerSet.has(gName)) continue;
          if (selectedTermLowerSet.size && !selectedTermLowerSet.has(tName.toLowerCase())) continue;

          if (tName) {
            discoveredTerms.add(tName);
            map[tName] = (map[tName] || 0) + amt;
          }
          paidByFilterMap.set(sid, (paidByFilterMap.get(sid) || 0) + amt);
        }
      }

      const configuredTermNames = [...new Set(feeTerms.map((t) => String(t.name || "").trim()).filter(Boolean))];
      const termColumns = selectedTerms.length
        ? selectedTerms
        : configuredTermNames.length
          ? configuredTermNames
          : Array.from(discoveredTerms);

      const rows = [];
      for (const s of filteredStudents) {
        const sid = String(s._id);
        const ledger = ledgerMap.get(sid) || { totalFee: 0, totalPaid: 0, balance: 0 };
        const adjustmentFee = adjMap.get(sid) || 0;
        const totalPaid =
          feeTypeLowerSet.size || selectedTermLowerSet.size
            ? paidByFilterMap.get(sid) || 0
            : ledger.totalPaid || paidByFilterMap.get(sid) || 0;
        const balance = ledger.balance;

        if (hasMin && balance < minBal) continue;
        if (hasMax && balance > maxBal) continue;

        rows.push({
          _id: sid,
          username: s.username || "",
          name: [s.firstName, s.lastName].filter(Boolean).join(" ").trim(),
          className: s.class?.class_text || "",
          section: s.section || "",
          rollNo: s.rollNumber || "",
          admNo: s.admissionNo || "",
          contact: s.mobileNumber || s.smsNumber || "",
          fatherName: s.fatherName || "",
          totalFee: ledger.totalFee,
          adjustmentFee,
          totalPaid,
          balance,
          termAmounts: termAmountsByStudent.get(sid) || {},
        });
      }

      const sortedRows = sortByRollAsc(rows);

      return res.json({
        success: true,
        data: {
          termColumns,
          records: sortedRows,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load termwise fee collected report",
        error: error.message,
      });
    }
  },
};
