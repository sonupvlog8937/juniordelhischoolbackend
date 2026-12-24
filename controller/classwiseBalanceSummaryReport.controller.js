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
        message: "Unable to load classwise balance summary options",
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
      const termLowerSet = new Set(toList(term).map((s) => s.toLowerCase()));

      const studentQuery = { school, isDisabled: { $ne: true }, status: { $ne: "Inactive" } };
      if (classIdList.length) studentQuery.class = { $in: classIdList };

      const students = await StudentAdmission.find(studentQuery)
        .populate("class", "class_text class_num")
        .select("_id class section studentStatus")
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
              .select("student feeGroup feeCode amount paidAmount balance")
              .lean()
          : [],
        studentIds.length
          ? FeeAdjustment.find({ school, status: "Approved", studentId: { $in: studentIds } })
              .select("studentId amount adjustmentType")
              .lean()
          : [],
      ]);

      const adjByStudent = new Map();
      for (const adj of adjustments) {
        const sid = String(adj.studentId);
        const signed = adj.adjustmentType === "Credit" ? -Number(adj.amount || 0) : Number(adj.amount || 0);
        adjByStudent.set(sid, (adjByStudent.get(sid) || 0) + signed);
      }

      const colByStudent = new Map();
      for (const fc of feeCollections) {
        const sid = String(fc.student);
        const headName = String(fc.feeGroup || "").trim().toLowerCase();
        const codeLower = String(fc.feeCode || "").trim().toLowerCase();

        if (feeTypeLowerSet.size && !feeTypeLowerSet.has(headName)) continue;
        if (termLowerSet.size) {
          const matchesTerm = Array.from(termLowerSet).some((t) => codeLower.includes(t));
          if (!matchesTerm) continue;
        }

        if (!colByStudent.has(sid)) {
          colByStudent.set(sid, { fee: 0, paid: 0, balance: 0 });
        }
        const entry = colByStudent.get(sid);
        entry.fee += Number(fc.amount || 0);
        entry.paid += Number(fc.paidAmount || 0);
        entry.balance += Math.max(0, Number(fc.balance || 0));
      }

      const groupMap = new Map();
      for (const s of filteredStudents) {
        const sid = String(s._id);
        const clsName = s.class?.class_text || "Unassigned";
        const secName = s.section || "-";
        const key = `${clsName}__${secName}`;

        if (!groupMap.has(key)) {
          groupMap.set(key, {
            key,
            className: clsName,
            section: secName,
            fee: 0,
            adjustmentFee: 0,
            totalFee: 0,
            amountPaid: 0,
            balance: 0,
          });
        }
        const g = groupMap.get(key);
        const col = colByStudent.get(sid) || { fee: 0, paid: 0, balance: 0 };
        const adj = adjByStudent.get(sid) || 0;

        g.fee += col.fee;
        g.adjustmentFee += adj;
        g.totalFee += col.fee + adj;
        g.amountPaid += col.paid;
        g.balance += col.balance;
      }

      const rows = Array.from(groupMap.values()).sort(
        (a, b) => a.className.localeCompare(b.className) || a.section.localeCompare(b.section)
      );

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
        message: "Unable to load classwise balance summary",
        error: error.message,
      });
    }
  },
};
