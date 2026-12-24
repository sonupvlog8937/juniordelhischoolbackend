const mongoose = require("mongoose");
const School = require("../model/role/school.model");
const ClassModel = require("../model/class.model");
const Section = require("../model/section.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const FeeCollection = require("../model/feeCollections/feeCollection.model");
const FeeAdjustment = require("../model/studentFee/feeAdjustment.model");
const FeeTerm = require("../model/studentFee/feeTerm.model");

const schoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

function formatDateDMY(d) {
  if (!d) return "";
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return "";
  const dd = String(dt.getDate()).padStart(2, "0");
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const yyyy = dt.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

module.exports = {
  getOptions: async (req, res) => {
    try {
      const school = schoolId(req);

      const [schoolDoc, classes, sectionDocs, admSections] = await Promise.all([
        School.findById(school).select("school_name address phone email school_image").lean(),
        ClassModel.find({ school }).select("_id class_text class_num").sort({ class_num: 1, class_text: 1 }).lean(),
        Section.find({ school, active: { $ne: false } }).select("name").sort({ position: 1, name: 1 }).lean(),
        StudentAdmission.distinct("section", { school, section: { $nin: ["", null] } }),
      ]);

      const sections = [
        ...new Set([
          ...sectionDocs.map((s) => String(s.name || "").trim()).filter(Boolean),
          ...admSections.map((s) => String(s || "").trim()).filter(Boolean),
        ]),
      ].sort((a, b) => a.localeCompare(b));

      return res.json({
        success: true,
        data: {
          schoolInfo: schoolDoc || {},
          classes: classes.map((c) => ({ _id: String(c._id), label: c.class_text })),
          sections,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load fee due date report options",
        error: error.message,
      });
    }
  },

  searchReport: async (req, res) => {
    try {
      const school = schoolId(req);
      const {
        dueDate = "",
        classId = "",
        section = "",
        page = 1,
        limit = 50,
      } = req.query || {};

      const cutoffDate = dueDate
        ? new Date(`${dueDate}T23:59:59.999Z`)
        : new Date(new Date().setHours(23, 59, 59, 999));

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

      const [students, feeTerms] = await Promise.all([
        StudentAdmission.find(studentQuery)
          .populate("class", "class_text class_num")
          .select("_id username admissionNo rollNumber firstName lastName class section fatherName mobileNumber smsNumber")
          .lean(),
        FeeTerm.find({ school, status: { $ne: "Inactive" } }).select("name").sort({ order: 1, name: 1 }).lean(),
      ]);

      const studentMap = new Map(students.map((s) => [String(s._id), s]));
      const studentIds = students.map((s) => s._id);
      const termNames = [...new Set(feeTerms.map((t) => String(t.name || "").trim()).filter(Boolean))];

      const [dueCollections, adjustments] = await Promise.all([
        studentIds.length
          ? FeeCollection.find({
              school,
              student: { $in: studentIds },
              balance: { $gt: 0 },
              dueDate: { $lte: cutoffDate },
            })
              .select("student feeGroup feeCode dueDate amount paidAmount balance")
              .sort({ dueDate: 1 })
              .lean()
          : [],
        studentIds.length
          ? FeeAdjustment.find({ school, status: "Approved", studentId: { $in: studentIds } })
              .select("studentId feeTerm amount adjustmentType")
              .lean()
          : [],
      ]);

      const adjByStudentTerm = new Map();
      const adjByStudent = new Map();
      for (const adj of adjustments) {
        const sid = String(adj.studentId);
        const signed =
          adj.adjustmentType === "Credit" ? -Number(adj.amount || 0) : Number(adj.amount || 0);
        adjByStudent.set(sid, (adjByStudent.get(sid) || 0) + signed);
        if (adj.feeTerm) {
          const key = `${sid}__${String(adj.feeTerm).trim().toLowerCase()}`;
          adjByStudentTerm.set(key, (adjByStudentTerm.get(key) || 0) + signed);
        }
      }

      // Group due collections by student + term (or feeCode)
      const grouped = new Map();
      for (const fc of dueCollections) {
        const sid = String(fc.student);
        const codeLower = String(fc.feeCode || "").toLowerCase();
        let matchedTerm = "";
        for (const tName of termNames) {
          if (codeLower.includes(tName.toLowerCase())) {
            matchedTerm = tName;
            break;
          }
        }
        const termLabel = matchedTerm || fc.feeGroup || "GENERAL";
        const gKey = `${sid}__${termLabel}`;

        if (!grouped.has(gKey)) {
          const st = studentMap.get(sid) || {};
          const adjTermVal = matchedTerm
            ? adjByStudentTerm.get(`${sid}__${matchedTerm.toLowerCase()}`) || 0
            : 0;
          grouped.set(gKey, {
            _id: gKey,
            studentId: sid,
            admNo: st.admissionNo || "",
            username: st.username || "",
            name: [st.firstName, st.lastName].filter(Boolean).join(" ").trim(),
            className: st.class?.class_text || "",
            section: st.section || "",
            rollNo: st.rollNumber || "",
            fatherName: st.fatherName || "",
            contact: st.mobileNumber || st.smsNumber || "",
            term: termLabel,
            dueDate: formatDateDMY(fc.dueDate),
            rawDueDate: fc.dueDate,
            totalFee: 0,
            paidFee: 0,
            adjustment: adjTermVal,
            balance: 0,
          });
        }
        const entry = grouped.get(gKey);
        entry.totalFee += Number(fc.amount || 0);
        entry.paidFee += Number(fc.paidAmount || 0);
        entry.balance += Math.max(0, Number(fc.balance || 0));
      }

      const allRows = Array.from(grouped.values()).sort(
        (a, b) => a.className.localeCompare(b.className) || a.name.localeCompare(b.name)
      );

      const uniqueStudents = new Set(allRows.map((r) => r.studentId)).size;
      const pageNum = Math.max(1, parseInt(page, 10) || 1);
      const limitNum = Math.min(200, Math.max(1, parseInt(limit, 10) || 50));
      const total = allRows.length;
      const totalPages = Math.max(1, Math.ceil(total / limitNum));
      const startIdx = (pageNum - 1) * limitNum;
      const pagedRows = allRows.slice(startIdx, startIdx + limitNum);

      const pageSummary = pagedRows.reduce(
        (acc, r) => ({
          totalFee: acc.totalFee + r.totalFee,
          paidFee: acc.paidFee + r.paidFee,
          adjustment: acc.adjustment + r.adjustment,
          balance: acc.balance + r.balance,
        }),
        { totalFee: 0, paidFee: 0, adjustment: 0, balance: 0 }
      );

      return res.json({
        success: true,
        data: {
          studentsCount: uniqueStudents,
          pageSummary,
          records: pagedRows,
          allRecordsCount: total,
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
        message: "Unable to load fee due date report",
        error: error.message,
      });
    }
  },
};
