const mongoose = require("mongoose");
const School = require("../model/role/school.model");
const ClassModel = require("../model/class.model");
const Section = require("../model/section.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const { sortByRollAsc } = require("../utils/studentRollSort");
const FeeCollection = require("../model/feeCollections/feeCollection.model");
const FeeAdjustment = require("../model/studentFee/feeAdjustment.model");
const FeeTerm = require("../model/studentFee/feeTerm.model");

const schoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

module.exports = {
  getOptions: async (req, res) => {
    try {
      const school = schoolId(req);

      const [schoolDoc, classes, sectionDocs, admSections, feeTerms] = await Promise.all([
        School.findById(school).select("school_name address phone email school_image").lean(),
        ClassModel.find({ school }).select("_id class_text class_num").sort({ class_num: 1, class_text: 1 }).lean(),
        Section.find({ school, active: { $ne: false } }).select("name").sort({ position: 1, name: 1 }).lean(),
        StudentAdmission.distinct("section", { school, section: { $nin: ["", null] } }),
        FeeTerm.find({ school, status: { $ne: "Inactive" } }).select("name").sort({ order: 1, name: 1 }).lean(),
      ]);

      const sections = [
        ...new Set([
          ...sectionDocs.map((s) => String(s.name || "").trim()).filter(Boolean),
          ...admSections.map((s) => String(s || "").trim()).filter(Boolean),
        ]),
      ].sort((a, b) => a.localeCompare(b));

      const terms = [
        ...new Set(feeTerms.map((t) => String(t.name || "").trim()).filter(Boolean)),
      ];

      return res.json({
        success: true,
        data: {
          schoolInfo: schoolDoc || {},
          classes: classes.map((c) => ({ _id: String(c._id), label: c.class_text })),
          sections,
          terms,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load student with more balance options",
        error: error.message,
      });
    }
  },

  searchReport: async (req, res) => {
    try {
      const school = schoolId(req);
      const { classId = "", section = "", term = "", limit = 20 } = req.query || {};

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

      const students = await StudentAdmission.find(studentQuery)
        .populate("class", "class_text")
        .select("_id username admissionNo rollNumber firstName lastName class section fatherName mobileNumber smsNumber")
        .lean();

      const studentIds = students.map((s) => s._id);

      const [feeCollections, adjustments] = await Promise.all([
        studentIds.length
          ? FeeCollection.find({ school, student: { $in: studentIds } })
              .select("student feeCode amount paidAmount balance")
              .lean()
          : [],
        studentIds.length
          ? FeeAdjustment.find({ school, status: "Approved", studentId: { $in: studentIds } })
              .select("studentId feeTerm amount adjustmentType")
              .lean()
          : [],
      ]);

      const termFilterLower = String(term || "").trim().toLowerCase();

      const adjByStudent = new Map();
      for (const adj of adjustments) {
        if (termFilterLower && String(adj.feeTerm || "").trim().toLowerCase() !== termFilterLower) {
          continue;
        }
        const sid = String(adj.studentId);
        const signed =
          adj.adjustmentType === "Credit" ? -Number(adj.amount || 0) : Number(adj.amount || 0);
        adjByStudent.set(sid, (adjByStudent.get(sid) || 0) + signed);
      }

      const ledgerByStudent = new Map();
      for (const fc of feeCollections) {
        if (termFilterLower && !String(fc.feeCode || "").toLowerCase().includes(termFilterLower)) {
          continue;
        }
        const sid = String(fc.student);
        if (!ledgerByStudent.has(sid)) {
          ledgerByStudent.set(sid, { fee: 0, totalPaid: 0, balance: 0 });
        }
        const entry = ledgerByStudent.get(sid);
        entry.fee += Number(fc.amount || 0);
        entry.totalPaid += Number(fc.paidAmount || 0);
        entry.balance += Math.max(0, Number(fc.balance || 0));
      }

      const rows = [];
      for (const s of students) {
        const sid = String(s._id);
        const ledger = ledgerByStudent.get(sid) || { fee: 0, totalPaid: 0, balance: 0 };
        const adjustmentFee = adjByStudent.get(sid) || 0;
        const totalFee = ledger.fee + adjustmentFee;

        if (ledger.balance <= 0) continue;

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
          fee: ledger.fee,
          adjustmentFee,
          totalFee,
          totalPaid: ledger.totalPaid,
          balance: ledger.balance,
        });
      }

      rows.sort((a, b) => b.balance - a.balance);

      const topLimit = Math.min(500, Math.max(1, parseInt(limit, 10) || 20));
      const limitedRows = sortByRollAsc(rows.slice(0, topLimit));

      return res.json({
        success: true,
        data: {
          records: limitedRows,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load student with more balance report",
        error: error.message,
      });
    }
  },
};
