const mongoose = require("mongoose");
const School = require("../model/role/school.model");
const ClassModel = require("../model/class.model");
const Section = require("../model/section.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const { sortByRollAsc } = require("../utils/studentRollSort");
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
        message: "Unable to load fee balance report options",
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
      const selectedFeeTypes = toList(feeType);
      const feeTypeLowerSet = new Set(selectedFeeTypes.map((s) => s.toLowerCase()));
      const selectedTerms = toList(term);
      const termLowerSet = new Set(selectedTerms.map((s) => s.toLowerCase()));

      const hasMin = balanceMin !== "" && Number.isFinite(Number(balanceMin));
      const hasMax = balanceMax !== "" && Number.isFinite(Number(balanceMax));
      const minBal = hasMin ? Number(balanceMin) : null;
      const maxBal = hasMax ? Number(balanceMax) : null;

      const studentQuery = { school, isDisabled: { $ne: true }, status: { $ne: "Inactive" } };
      if (classIdList.length) studentQuery.class = { $in: classIdList };

      const students = await StudentAdmission.find(studentQuery)
        .populate("class", "class_text class_num")
        .select("_id username admissionNo rollNumber firstName lastName class section fatherName mobileNumber smsNumber studentStatus")
        .lean();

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

      const [feeCollections, adjustments] = await Promise.all([
        studentIds.length
          ? FeeCollection.find({ school, student: { $in: studentIds } })
              .select("student feeGroup feeCode amount paidAmount discountAmount balance")
              .lean()
          : [],
        studentIds.length
          ? FeeAdjustment.find({ school, status: "Approved", studentId: { $in: studentIds } })
              .select("studentId amount adjustmentType")
              .lean()
          : [],
      ]);

      const adjMap = new Map();
      for (const adj of adjustments) {
        const sid = String(adj.studentId);
        const signed = adj.adjustmentType === "Credit" ? -Number(adj.amount || 0) : Number(adj.amount || 0);
        adjMap.set(sid, (adjMap.get(sid) || 0) + signed);
      }

      const ledgerMap = new Map();
      const feeHeadSet = new Set();

      for (const fc of feeCollections) {
        const sid = String(fc.student);
        const headName = String(fc.feeGroup || "General Fee").trim();
        const codeText = String(fc.feeCode || "").toLowerCase();

        if (feeTypeLowerSet.size && !feeTypeLowerSet.has(headName.toLowerCase())) {
          continue;
        }
        if (termLowerSet.size) {
          const matchesTerm = Array.from(termLowerSet).some((t) => codeText.includes(t));
          if (!matchesTerm) continue;
        }

        feeHeadSet.add(headName);
        if (!ledgerMap.has(sid)) {
          ledgerMap.set(sid, { totalFee: 0, totalPaid: 0, balance: 0, headBalances: {} });
        }
        const entry = ledgerMap.get(sid);
        const bal = Math.max(0, Number(fc.balance || 0));
        entry.totalFee += Number(fc.amount || 0);
        entry.totalPaid += Number(fc.paidAmount || 0);
        entry.balance += bal;
        entry.headBalances[headName] = (entry.headBalances[headName] || 0) + bal;
      }

      const feeHeadColumns = selectedFeeTypes.length
        ? [...new Set([...selectedFeeTypes, ...Array.from(feeHeadSet)])]
        : Array.from(feeHeadSet);

      let sumTotalFee = 0;
      let sumAdjustment = 0;
      let sumTotalPaid = 0;
      let sumTotalBalance = 0;

      const rows = [];
      for (const s of filteredStudents) {
        const sid = String(s._id);
        const ledger = ledgerMap.get(sid) || {
          totalFee: 0,
          totalPaid: 0,
          balance: 0,
          headBalances: {},
        };
        const adjustmentFee = adjMap.get(sid) || 0;

        if (hasMin && ledger.balance < minBal) continue;
        if (hasMax && ledger.balance > maxBal) continue;

        sumTotalFee += ledger.totalFee;
        sumAdjustment += adjustmentFee;
        sumTotalPaid += ledger.totalPaid;
        sumTotalBalance += ledger.balance;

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
          totalPaid: ledger.totalPaid,
          balance: ledger.balance,
          headBalances: ledger.headBalances,
        });
      }

      const sortedRows = sortByRollAsc(rows);

      return res.json({
        success: true,
        data: {
          summary: {
            totalFee: sumTotalFee,
            adjustmentFee: sumAdjustment,
            totalPaid: sumTotalPaid,
            totalBalance: sumTotalBalance,
          },
          feeHeadColumns,
          records: sortedRows,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load fee balance report",
        error: error.message,
      });
    }
  },
};
