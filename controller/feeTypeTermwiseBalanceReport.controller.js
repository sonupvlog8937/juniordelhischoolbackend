const mongoose = require("mongoose");
const School = require("../model/role/school.model");
const ClassModel = require("../model/class.model");
const Section = require("../model/section.model");
const MasterConfiguration = require("../model/masterConfiguration.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const FeeCollection = require("../model/feeCollections/feeCollection.model");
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
        colCollectors,
        staffDocs,
        admStatuses,
        sessionConfigs,
      ] = await Promise.all([
        School.findById(school).select("school_name address phone email school_image owner_name").lean(),
        ClassModel.find({ school }).select("_id class_text class_num").sort({ class_num: 1, class_text: 1 }).lean(),
        Section.find({ school, active: { $ne: false } }).select("name").sort({ position: 1, name: 1 }).lean(),
        StudentAdmission.distinct("section", { school, section: { $nin: ["", null] } }),
        FeeType.find({ school, isActive: { $ne: false } }).select("name").lean(),
        FeeGroup.find({ school, isActive: { $ne: false } }).select("name").lean(),
        FeeTerm.find({ school, status: { $ne: "Inactive" } }).select("name").sort({ order: 1, name: 1 }).lean(),
        FeeCollection.distinct("collectedByName", { school, collectedByName: { $nin: ["", null] } }),
        HumanResource.find({ school }).select("name data").lean(),
        StudentAdmission.distinct("studentStatus", { school, studentStatus: { $nin: ["", null] } }),
        MasterConfiguration.find({ school, module: "session", active: { $ne: false } }).sort({ createdAt: -1 }).lean(),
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
          ...colCollectors.map((c) => String(c || "").trim()).filter(Boolean),
          ...staffNames,
        ].filter(Boolean)),
      ];

      const studentStatuses = ["CURRENTLY STUDYING", "DROPOUT", "PASSOUT"];

      const currentSessionDoc =
        sessionConfigs.find((c) => Boolean(c.data?.isCurrent)) || sessionConfigs[0];
      const currentSession = String(
        currentSessionDoc?.name || currentSessionDoc?.data?.session || ""
      ).trim();

      return res.json({
        success: true,
        data: {
          schoolInfo: schoolDoc || {},
          currentSession,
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
        message: "Unable to load fee type/termwise balance report options",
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
      const selectedFeeTypes = toList(feeType);
      const feeTypeLowerSet = new Set(selectedFeeTypes.map((s) => s.toLowerCase()));
      const selectedTerms = toList(term);
      const termLowerSet = new Set(selectedTerms.map((s) => s.toLowerCase()));
      const creatorFilter = String(createdBy || "").trim().toLowerCase();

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

      const feeCollections = filteredStudentIds.length
        ? await FeeCollection.find({ school, student: { $in: filteredStudentIds } })
            .select("feeGroup feeCode balance collectedByName")
            .lean()
        : [];

      const configuredTerms = [...new Set(feeTerms.map((t) => String(t.name || "").trim()).filter(Boolean))];
      const termCandidates = selectedTerms.length ? selectedTerms : configuredTerms;

      const termMap = new Map();
      const feeHeadSet = new Set();

      for (const fc of feeCollections) {
        if (creatorFilter) {
          const cLower = String(fc.collectedByName || "").trim().toLowerCase();
          if (!cLower.includes(creatorFilter) && !creatorFilter.includes(cLower)) continue;
        }

        const headName = String(fc.feeGroup || "General Fee").trim();
        if (feeTypeLowerSet.size && !feeTypeLowerSet.has(headName.toLowerCase())) {
          continue;
        }

        const codeLower = String(fc.feeCode || "").trim().toLowerCase();
        let matchedTerm = "";
        for (const tName of termCandidates) {
          if (codeLower.includes(tName.toLowerCase())) {
            matchedTerm = tName;
            break;
          }
        }
        if (termLowerSet.size && !matchedTerm) {
          continue;
        }
        if (!matchedTerm) {
          matchedTerm = "General";
        }

        const bal = Math.max(0, Number(fc.balance || 0));
        feeHeadSet.add(headName);
        if (!termMap.has(matchedTerm)) {
          termMap.set(matchedTerm, { termName: matchedTerm, amounts: {}, total: 0 });
        }
        const entry = termMap.get(matchedTerm);
        entry.amounts[headName] = (entry.amounts[headName] || 0) + bal;
        entry.total += bal;
      }

      const feeTypeColumns = selectedFeeTypes.length
        ? [...new Set([...selectedFeeTypes, ...Array.from(feeHeadSet)])]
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
        message: "Unable to load fee type/termwise balance report",
        error: error.message,
      });
    }
  },
};
