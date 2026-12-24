const mongoose = require("mongoose");
const School = require("../model/role/school.model");
const ClassModel = require("../model/class.model");
const Section = require("../model/section.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const StudentFeeReceipt = require("../model/studentFee/studentFeeReceipt.model");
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
        receiptCollectors,
        staffDocs,
        admStatuses,
      ] = await Promise.all([
        School.findById(school).select("school_name address phone email school_image owner_name").lean(),
        ClassModel.find({ school }).select("_id class_text class_num").sort({ class_num: 1, class_text: 1 }).lean(),
        Section.find({ school, active: { $ne: false } }).select("name").sort({ position: 1, name: 1 }).lean(),
        StudentAdmission.distinct("section", { school, section: { $nin: ["", null] } }),
        FeeType.find({ school, isActive: { $ne: false } }).select("name").lean(),
        FeeGroup.find({ school, isActive: { $ne: false } }).select("name").lean(),
        FeeTerm.find({ school, status: { $ne: "Inactive" } }).select("name").sort({ order: 1, name: 1 }).lean(),
        StudentFeeReceipt.distinct("collectedByUser", { school, collectedByUser: { $nin: ["", null] } }),
        HumanResource.find({ school }).select("name data").lean(),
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
          feeTypes: feeTypeNames,
          terms: termNames,
          createdByList,
          studentStatuses,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load fee type/term wise report options",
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
        createdBy = "",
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
      const termList = toList(term);
      const termLowerSet = new Set(termList.map((s) => s.toLowerCase()));
      const creatorFilter = String(createdBy || "").trim().toLowerCase();

      let targetClassNames = [];
      if (classIdList.length) {
        const clsDocs = await ClassModel.find({ _id: { $in: classIdList }, school }).select("class_text").lean();
        targetClassNames = clsDocs.map((c) => String(c.class_text || "").trim().toLowerCase()).filter(Boolean);
      }

      const receipts = await StudentFeeReceipt.find({ school, status: "Active" })
        .sort({ datePaid: -1, createdAt: -1 })
        .lean();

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
            .select("_id studentStatus class section")
            .lean()
        : [];
      const admById = new Map(admDocs.map((a) => [String(a._id), a]));

      const termMap = new Map();
      const feeHeadSet = new Set();

      for (const r of receipts) {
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

        const allocations = Array.isArray(r.allocations) ? r.allocations : [];
        if (allocations.length) {
          for (const a of allocations) {
            const tName = String(a.term || "General").trim();
            const gName = String(a.groupName || "General Fee").trim();
            const amt = Number(a.paidAmount || 0);

            if (termLowerSet.size && !termLowerSet.has(tName.toLowerCase())) continue;
            if (feeTypeLowerSet.size && !feeTypeLowerSet.has(gName.toLowerCase())) continue;

            feeHeadSet.add(gName);
            if (!termMap.has(tName)) {
              termMap.set(tName, { termName: tName, amounts: {}, total: 0 });
            }
            const entry = termMap.get(tName);
            entry.amounts[gName] = (entry.amounts[gName] || 0) + amt;
            entry.total += amt;
          }
        } else if (!termLowerSet.size) {
          const tName = "General";
          const gName = "General Fee";
          if (feeTypeLowerSet.size && !feeTypeLowerSet.has(gName.toLowerCase())) continue;
          const amt = Number(r.amountPaid || 0);
          feeHeadSet.add(gName);
          if (!termMap.has(tName)) {
            termMap.set(tName, { termName: tName, amounts: {}, total: 0 });
          }
          const entry = termMap.get(tName);
          entry.amounts[gName] = (entry.amounts[gName] || 0) + amt;
          entry.total += amt;
        }
      }

      const feeTypeColumns = feeTypeList.length
        ? [...new Set([...feeTypeList, ...Array.from(feeHeadSet)])]
        : Array.from(feeHeadSet);

      const rows = Array.from(termMap.values());
      const totals = { termName: "Total", amounts: {}, total: 0 };
      for (const col of feeTypeColumns) {
        totals.amounts[col] = 0;
      }
      for (const row of rows) {
        totals.total += row.total;
        for (const col of feeTypeColumns) {
          totals.amounts[col] = (totals.amounts[col] || 0) + (row.amounts[col] || 0);
        }
      }

      return res.json({
        success: true,
        data: {
          feeTypeColumns,
          records: rows,
          totals,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load fee type/term wise report",
        error: error.message,
      });
    }
  },
};
