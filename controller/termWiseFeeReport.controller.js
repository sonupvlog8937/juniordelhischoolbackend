const mongoose = require("mongoose");
const School = require("../model/role/school.model");
const ClassModel = require("../model/class.model");
const Section = require("../model/section.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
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
        message: "Unable to load term wise fee report options",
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
      const termLowerSet = new Set(selectedTerms.map((s) => s.toLowerCase()));

      const studentQuery = { school, isDisabled: { $ne: true }, status: { $ne: "Inactive" } };
      if (classIdList.length) studentQuery.class = { $in: classIdList };

      const [students, feeTerms] = await Promise.all([
        StudentAdmission.find(studentQuery).select("_id section studentStatus").lean(),
        FeeTerm.find({ school, status: { $ne: "Inactive" } }).select("name").sort({ order: 1, name: 1 }).lean(),
      ]);

      const filteredStudentIds = students
        .filter((s) => {
          if (sectionList.length && !sectionList.includes(String(s.section || "").trim().toLowerCase())) {
            return false;
          }
          if (!matchesStudentStatus(s.studentStatus, studentStatus)) {
            return false;
          }
          return true;
        })
        .map((s) => s._id);

      const configuredTerms = [
        ...new Set(feeTerms.map((t) => String(t.name || "").trim()).filter(Boolean)),
      ];
      const targetTerms = selectedTerms.length ? selectedTerms : configuredTerms;

      const termMap = new Map();
      for (const tName of targetTerms) {
        termMap.set(tName, {
          term: tName,
          fee: 0,
          adjustmentFee: 0,
          totalFee: 0,
          amountPaid: 0,
          balance: 0,
        });
      }

      const [feeCollections, adjustments] = await Promise.all([
        filteredStudentIds.length
          ? FeeCollection.find({ school, student: { $in: filteredStudentIds } })
              .select("feeGroup feeCode amount paidAmount balance")
              .lean()
          : [],
        filteredStudentIds.length
          ? FeeAdjustment.find({ school, status: "Approved", studentId: { $in: filteredStudentIds } })
              .select("feeType feeTerm amount adjustmentType")
              .lean()
          : [],
      ]);

      const ensureTerm = (tName) => {
        if (!termMap.has(tName)) {
          termMap.set(tName, {
            term: tName,
            fee: 0,
            adjustmentFee: 0,
            totalFee: 0,
            amountPaid: 0,
            balance: 0,
          });
        }
        return termMap.get(tName);
      };

      for (const fc of feeCollections) {
        const headName = String(fc.feeGroup || "").trim().toLowerCase();
        const codeLower = String(fc.feeCode || "").trim().toLowerCase();
        if (feeTypeLowerSet.size && !feeTypeLowerSet.has(headName)) continue;

        let matchedTerm = "";
        for (const tName of targetTerms) {
          if (codeLower.includes(tName.toLowerCase())) {
            matchedTerm = tName;
            break;
          }
        }
        if (termLowerSet.size && !matchedTerm) continue;
        if (!matchedTerm) matchedTerm = targetTerms[0] || "General";

        const entry = ensureTerm(matchedTerm);
        const amt = Number(fc.amount || 0);
        const paid = Number(fc.paidAmount || 0);
        const bal = Math.max(0, Number(fc.balance || 0));

        entry.fee += amt;
        entry.totalFee += amt;
        entry.amountPaid += paid;
        entry.balance += bal;
      }

      for (const adj of adjustments) {
        const fType = String(adj.feeType || "").trim().toLowerCase();
        const fTerm = String(adj.feeTerm || "").trim();
        if (feeTypeLowerSet.size && !feeTypeLowerSet.has(fType)) continue;

        let matchedTerm = "";
        if (fTerm) {
          const exact = targetTerms.find((t) => t.toLowerCase() === fTerm.toLowerCase());
          matchedTerm = exact || fTerm;
        }
        if (termLowerSet.size && (!matchedTerm || !termLowerSet.has(matchedTerm.toLowerCase()))) {
          continue;
        }
        if (!matchedTerm) matchedTerm = targetTerms[0] || "General";

        const signed =
          adj.adjustmentType === "Credit" ? -Number(adj.amount || 0) : Number(adj.amount || 0);
        const entry = ensureTerm(matchedTerm);
        entry.adjustmentFee += signed;
        entry.totalFee += signed;
      }

      const rows = Array.from(termMap.values());
      const totals = rows.reduce(
        (acc, r) => ({
          fee: acc.fee + r.fee,
          adjustmentFee: acc.adjustmentFee + r.adjustmentFee,
          totalFee: acc.totalFee + r.totalFee,
          amountPaid: acc.amountPaid + r.amountPaid,
          balance: acc.balance + r.balance,
        }),
        { fee: 0, adjustmentFee: 0, totalFee: 0, amountPaid: 0, balance: 0 }
      );

      return res.json({
        success: true,
        data: {
          records: rows,
          totals,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load term wise fee report",
        error: error.message,
      });
    }
  },
};
