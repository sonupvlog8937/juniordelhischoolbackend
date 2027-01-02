const mongoose = require("mongoose");
const School = require("../model/role/school.model");
const ClassModel = require("../model/class.model");
const Section = require("../model/section.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const { sortByRollAsc } = require("../utils/studentRollSort");
const FeeCollection = require("../model/feeCollections/feeCollection.model");
const FeeRebateRule = require("../model/studentFee/feeRebateRule.model");

const schoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

function matchesRule(student, rule) {
  const cType = String(rule.criteriaType || "").trim();
  const cVal = String(rule.criteriaValue || "").trim().toLowerCase();
  if (!cVal) return false;

  if (cType === "Student Type") {
    return String(student.studentType || "").trim().toLowerCase() === cVal;
  }
  if (cType === "Gender") {
    return String(student.gender || "").trim().toLowerCase() === cVal;
  }
  return (
    String(student.studentType || "").trim().toLowerCase() === cVal ||
    String(student.gender || "").trim().toLowerCase() === cVal
  );
}

function computeRebateAmount(originalFee, rule) {
  if (originalFee <= 0) return 0;
  let rebate = 0;
  if (rule.rebateType === "Percentage") {
    rebate = Math.round((originalFee * Number(rule.value || 0)) / 100);
  } else {
    rebate = Number(rule.value || 0);
  }
  if (rule.maxLimit > 0 && rebate > rule.maxLimit) {
    rebate = rule.maxLimit;
  }
  return Math.min(originalFee, Math.max(0, rebate));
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
        admTypes,
        admGenders,
        rules,
      ] = await Promise.all([
        School.findById(school).select("school_name address phone email school_image").lean(),
        ClassModel.find({ school }).select("_id class_text class_num").sort({ class_num: 1, class_text: 1 }).lean(),
        Section.find({ school, active: { $ne: false } }).select("name").sort({ position: 1, name: 1 }).lean(),
        StudentAdmission.distinct("section", { school, section: { $nin: ["", null] } }),
        StudentAdmission.distinct("studentType", { school, studentType: { $nin: ["", null, "None"] } }),
        StudentAdmission.distinct("gender", { school, gender: { $nin: ["", null] } }),
        FeeRebateRule.find({ school, status: "Active" }).select("criteriaType criteriaValue").lean(),
      ]);

      const sections = [
        ...new Set([
          ...sectionDocs.map((s) => String(s.name || "").trim()).filter(Boolean),
          ...admSections.map((s) => String(s || "").trim()).filter(Boolean),
        ]),
      ].sort((a, b) => a.localeCompare(b));

      const ruleTypes = rules
        .filter((r) => r.criteriaType === "Student Type")
        .map((r) => String(r.criteriaValue || "").trim())
        .filter(Boolean);

      const studentTypes = [
        ...new Set([...admTypes.map((t) => String(t || "").trim()).filter(Boolean), ...ruleTypes]),
      ].sort((a, b) => a.localeCompare(b));

      const ruleGenders = rules
        .filter((r) => r.criteriaType === "Gender")
        .map((r) => String(r.criteriaValue || "").trim())
        .filter(Boolean);

      const genders = [
        ...new Set([
          ...admGenders.map((g) => String(g || "").trim()).filter(Boolean),
          ...ruleGenders,
        ]),
      ].sort((a, b) => a.localeCompare(b));

      return res.json({
        success: true,
        data: {
          schoolInfo: schoolDoc || {},
          classes: classes.map((c) => ({ _id: String(c._id), label: c.class_text })),
          sections,
          studentTypes,
          genders,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load fee rebate report options",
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
        studentType = "",
        gender = "",
        page = 1,
        limit = 25,
      } = req.query || {};

      const studentQuery = {
        school,
        isDisabled: { $ne: true },
        status: { $ne: "Inactive" },
      };
      if (classId && mongoose.Types.ObjectId.isValid(classId)) {
        studentQuery.class = classId;
      }
      if (section) {
        studentQuery.section = new RegExp(`^${String(section).trim()}$`, "i");
      }
      if (studentType) {
        studentQuery.studentType = new RegExp(`^${String(studentType).trim()}$`, "i");
      }
      if (gender) {
        studentQuery.gender = new RegExp(`^${String(gender).trim()}$`, "i");
      }

      const [students, rules] = await Promise.all([
        StudentAdmission.find(studentQuery)
          .populate("class", "class_text")
          .select("_id username admissionNo rollNumber firstName lastName fatherName class section studentType gender")
          .lean(),
        FeeRebateRule.find({ school, status: "Active" }).lean(),
      ]);

      const studentIds = students.map((s) => s._id);
      const feeCollections = studentIds.length
        ? await FeeCollection.find({ school, student: { $in: studentIds } })
            .select("student feeGroup amount")
            .lean()
        : [];

      const origFeeByStudent = new Map();
      const headFeeByStudent = new Map();
      for (const fc of feeCollections) {
        const sid = String(fc.student);
        const amt = Number(fc.amount || 0);
        origFeeByStudent.set(sid, (origFeeByStudent.get(sid) || 0) + amt);
        if (!headFeeByStudent.has(sid)) headFeeByStudent.set(sid, {});
        const hMap = headFeeByStudent.get(sid);
        const gKey = String(fc.feeGroup || "").trim().toLowerCase();
        hMap[gKey] = (hMap[gKey] || 0) + amt;
      }

      const allRows = [];
      const breakdownMap = new Map();
      let totalOriginalFee = 0;
      let totalRebate = 0;
      let totalFinalFee = 0;

      for (const s of students) {
        const sid = String(s._id);
        const matchingRules = rules.filter((r) => {
          if (r.applicableTo === "Class" && r.className) {
            if (String(r.className).trim().toLowerCase() !== String(s.class?.class_text || "").trim().toLowerCase()) {
              return false;
            }
          }
          return matchesRule(s, r);
        });

        if (!matchingRules.length) continue;

        const originalFee = origFeeByStudent.get(sid) || 0;
        const headMap = headFeeByStudent.get(sid) || {};

        let rebate = 0;
        for (const r of matchingRules) {
          let base = originalFee;
          if ((r.applicableTo === "Fee Group" || r.applicableTo === "Fee Type") && (r.feeGroup || r.feeType || r.feeHead)) {
            const targetHead = String(r.feeGroup || r.feeType || r.feeHead).trim().toLowerCase();
            base = headMap[targetHead] || 0;
          }
          rebate += computeRebateAmount(base, r);
        }
        rebate = Math.min(originalFee, rebate);
        const finalFee = Math.max(0, originalFee - rebate);

        totalOriginalFee += originalFee;
        totalRebate += rebate;
        totalFinalFee += finalFee;

        const typeKey = String(s.studentType || "General").trim().toUpperCase();
        if (!breakdownMap.has(typeKey)) {
          breakdownMap.set(typeKey, { label: typeKey, count: 0, rebate: 0 });
        }
        const bk = breakdownMap.get(typeKey);
        bk.count += 1;
        bk.rebate += rebate;

        allRows.push({
          _id: sid,
          username: s.username || "",
          admNo: s.admissionNo || "",
          name: [s.firstName, s.lastName].filter(Boolean).join(" ").trim(),
          fatherName: s.fatherName || "",
          className: s.class?.class_text || "",
          section: s.section || "",
          rollNo: s.rollNumber || "",
          type: s.studentType || "",
          gender: s.gender || "",
          matchingRules: matchingRules.map((r) => r.name).join(", "),
          originalFee,
          rebate,
          finalFee,
        });
      }

      const sortedAllRows = sortByRollAsc(allRows);

      const pageNum = Math.max(1, parseInt(page, 10) || 1);
      const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 25));
      const total = sortedAllRows.length;
      const totalPages = Math.max(1, Math.ceil(total / limitNum));
      const startIdx = (pageNum - 1) * limitNum;
      const pagedRows = sortedAllRows.slice(startIdx, startIdx + limitNum);

      return res.json({
        success: true,
        data: {
          summary: {
            totalStudents: total,
            totalOriginalFee,
            totalRebate,
            totalFinalFee,
          },
          breakdown: Array.from(breakdownMap.values()),
          records: pagedRows,
          pagination: {
            page: pageNum,
            limit: limitNum,
            total,
            totalPages,
          },
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load fee rebate report",
        error: error.message,
      });
    }
  },
};
