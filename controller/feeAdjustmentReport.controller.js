const mongoose = require("mongoose");
const School = require("../model/role/school.model");
const ClassModel = require("../model/class.model");
const Section = require("../model/section.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const { sortByRollAsc } = require("../utils/studentRollSort");
const FeeAdjustment = require("../model/studentFee/feeAdjustment.model");
const FeeType = require("../model/feeCollections/feeType.model");
const FeeGroup = require("../model/feeCollections/feeGroup.model");
const FeeTerm = require("../model/studentFee/feeTerm.model");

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
        feeTypes,
        feeGroups,
        adjFeeTypes,
        feeTerms,
        admStatuses,
      ] = await Promise.all([
        School.findById(school).select("school_name address phone email school_image").lean(),
        ClassModel.find({ school }).select("_id class_text class_num").sort({ class_num: 1, class_text: 1 }).lean(),
        Section.find({ school, active: { $ne: false } }).select("name").sort({ position: 1, name: 1 }).lean(),
        StudentAdmission.distinct("section", { school, section: { $nin: ["", null] } }),
        FeeType.find({ school, isActive: { $ne: false } }).select("name").lean(),
        FeeGroup.find({ school, isActive: { $ne: false } }).select("name").lean(),
        FeeAdjustment.distinct("feeType", { school, feeType: { $nin: ["", null] } }),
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
          ...adjFeeTypes.map((af) => String(af || "").trim()).filter(Boolean),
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
        message: "Unable to load fee adjustment report options",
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
        adjustmentMin = "",
        adjustmentMax = "",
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

      const hasMin = adjustmentMin !== "" && Number.isFinite(Number(adjustmentMin));
      const hasMax = adjustmentMax !== "" && Number.isFinite(Number(adjustmentMax));
      const minAdj = hasMin ? Number(adjustmentMin) : null;
      const maxAdj = hasMax ? Number(adjustmentMax) : null;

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

      const adjQuery = { school, status: "Approved" };
      if (Object.keys(dateFilter).length) {
        adjQuery.createdAt = dateFilter;
      }

      const adjustments = await FeeAdjustment.find(adjQuery)
        .sort({ createdAt: -1 })
        .lean();

      const studentIds = [
        ...new Set(
          adjustments
            .map((a) => a.studentId)
            .filter((id) => id && mongoose.Types.ObjectId.isValid(id))
            .map(String)
        ),
      ];

      const admDocs = studentIds.length
        ? await StudentAdmission.find({ _id: { $in: studentIds }, school })
            .populate("class", "class_text")
            .select("_id username admissionNo rollNumber firstName lastName class section fatherName mobileNumber smsNumber studentStatus")
            .lean()
        : [];
      const admById = new Map(admDocs.map((a) => [String(a._id), a]));

      const rows = [];
      for (const adj of adjustments) {
        const adm = admById.get(String(adj.studentId));
        const clsName = String(adj.className || adm?.class?.class_text || "").trim();
        const secName = String(adj.section || adm?.section || "").trim();
        const rawStatus = adm?.studentStatus || "CURRENTLY STUDYING";

        if (targetClassNames.length && !targetClassNames.includes(clsName.toLowerCase())) continue;
        if (sectionList.length && !sectionList.includes(secName.toLowerCase())) continue;
        if (!matchesStudentStatus(rawStatus, studentStatus)) continue;

        const fType = String(adj.feeType || "").trim();
        const fTerm = String(adj.feeTerm || "").trim();
        if (feeTypeLowerSet.size && !feeTypeLowerSet.has(fType.toLowerCase())) continue;
        if (termLowerSet.size && !termLowerSet.has(fTerm.toLowerCase())) continue;

        const signedAmount =
          adj.adjustmentType === "Credit" ? -Number(adj.amount || 0) : Number(adj.amount || 0);

        if (hasMin && signedAmount < minAdj) continue;
        if (hasMax && signedAmount > maxAdj) continue;

        rows.push({
          _id: String(adj._id),
          studentId: adj.studentId ? String(adj.studentId) : adm?._id ? String(adm._id) : "",
          username: adm?.username || "",
          name:
            adj.studentName ||
            [adm?.firstName, adm?.lastName].filter(Boolean).join(" ").trim() ||
            "Student",
          className: clsName,
          section: secName,
          rollNo: adm?.rollNumber || "",
          admNo: adj.admissionNo || adm?.admissionNo || "",
          contact: adm?.mobileNumber || adm?.smsNumber || "",
          fatherName: adm?.fatherName || "",
          date: formatDate(adj.reviewedAt || adj.createdAt),
          term: fTerm,
          feeTypeName: fType,
          adjustmentFee: signedAmount,
          description: adj.reason || "",
        });
      }

      return res.json({
        success: true,
        data: {
          records: sortByRollAsc(rows),
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load fee adjustment report",
        error: error.message,
      });
    }
  },
};
