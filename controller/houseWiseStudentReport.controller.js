const ClassModel = require("../model/class.model");
const Section = require("../model/section.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const StudentHouse = require("../model/studentInformation/studentHouse.model");
const { sortByRollAsc } = require("../utils/studentRollSort");

const resolveSchoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

const parseListParam = (val) => {
  if (!val) return [];
  if (Array.isArray(val)) return val.map((v) => String(v).trim()).filter(Boolean);
  return String(val)
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
};

const matchesStatusList = (rawStatus, selectedStatuses) => {
  if (!selectedStatuses || selectedStatuses.length === 0) return true;
  const normalized = String(rawStatus || "").trim().toUpperCase().replace(/\s+/g, " ");
  return selectedStatuses.some((sel) => {
    const target = String(sel || "").trim().toUpperCase().replace(/\s+/g, " ");
    if (target === "CURRENTLY STUDYING" || target === "CURRENTLYSTUDYING") {
      return (
        !normalized ||
        normalized === "CURRENTLY STUDYING" ||
        normalized === "ACTIVE" ||
        (!normalized.includes("DROP") &&
          !normalized.includes("GRAD") &&
          !normalized.includes("PASS"))
      );
    }
    if (target === "DROPOUT") return normalized.includes("DROP");
    if (target === "PASSOUT" || target === "GRADUATED") return normalized.includes("GRAD") || normalized.includes("PASS");
    return normalized === target;
  });
};

const getHouseWiseStudentFilters = async (req, res) => {
  try {
    const school = resolveSchoolId(req);
    if (!school) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    const [
      houseDocs,
      admHouses,
      classes,
      sectionDocs,
      admSections,
      admGenders,
      admStatuses,
    ] = await Promise.all([
      StudentHouse.find({ school }).select("name").sort({ name: 1 }).lean(),
      StudentAdmission.distinct("house", { school, house: { $nin: ["", null] } }),
      ClassModel.find({ school })
        .select("_id class_text class_num")
        .sort({ class_num: 1, class_text: 1 })
        .lean(),
      Section.find({ school, active: { $ne: false } })
        .select("name")
        .sort({ position: 1, name: 1 })
        .lean(),
      StudentAdmission.distinct("section", { school, section: { $nin: ["", null] } }),
      StudentAdmission.distinct("gender", { school, gender: { $nin: ["", null] } }),
      StudentAdmission.distinct("studentStatus", {
        school,
        studentStatus: { $nin: ["", null] },
      }),
    ]);

    const houses = [
      ...new Set([
        ...houseDocs.map((h) => String(h.name || "").trim()).filter(Boolean),
        ...admHouses.map((h) => String(h || "").trim()).filter(Boolean),
      ]),
    ].sort((a, b) => a.localeCompare(b));

    const sections = [
      ...new Set([
        ...sectionDocs.map((s) => String(s.name || "").trim()).filter(Boolean),
        ...admSections.map((s) => String(s || "").trim()).filter(Boolean),
      ]),
    ].sort((a, b) => a.localeCompare(b));

    const genders = [
      ...new Set(admGenders.map((g) => String(g || "").trim()).filter(Boolean)),
    ].sort((a, b) => a.localeCompare(b));

    const statuses = ["CURRENTLY STUDYING", "DROPOUT", "PASSOUT"];

    return res.json({
      success: true,
      data: {
        houses,
        classes: classes.map((c) => ({ _id: String(c._id), label: c.class_text })),
        sections,
        genders,
        statuses,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to load house-wise student filters",
      error: error.message,
    });
  }
};

const getHouseWiseStudentReport = async (req, res) => {
  try {
    const school = resolveSchoolId(req);
    if (!school) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    const selectedHouses = parseListParam(req.query?.houses);
    const selectedClassIds = parseListParam(req.query?.classIds);
    const selectedSections = parseListParam(req.query?.sections);
    const selectedGender = String(req.query?.gender || "").trim();
    const selectedStatuses = parseListParam(req.query?.statuses);

    const query = { school };
    if (selectedClassIds.length > 0) {
      query.class = { $in: selectedClassIds };
    }
    if (selectedSections.length > 0) {
      query.section = { $in: selectedSections };
    }

    const students = await StudentAdmission.find(query)
      .populate("class", "class_text class_num")
      .lean();

    const houseLowerSet = new Set(selectedHouses.map((h) => h.toLowerCase()));
    const genderLower = selectedGender.toLowerCase();

    const filtered = students.filter((st) => {
      if (!matchesStatusList(st.studentStatus, selectedStatuses)) return false;

      if (genderLower) {
        const g = String(st.gender || "").trim().toLowerCase();
        if (g !== genderLower) return false;
      }

      if (houseLowerSet.size > 0) {
        const h = String(st.house || "").trim().toLowerCase();
        const key = h || "none";
        if (!houseLowerSet.has(key) && !houseLowerSet.has(h)) return false;
      }

      return true;
    });

    // Build house summary cards
    const houseSummaryMap = new Map();
    for (const st of filtered) {
      const rawHouse = String(st.house || "").trim();
      const key = rawHouse || "__NO_HOUSE__";
      if (!houseSummaryMap.has(key)) {
        houseSummaryMap.set(key, {
          key,
          label: rawHouse || "— No House —",
          count: 0,
          male: 0,
          female: 0,
        });
      }
      const entry = houseSummaryMap.get(key);
      entry.count += 1;
      const g = String(st.gender || "").trim().toLowerCase();
      if (g === "male" || g === "m") entry.male += 1;
      else if (g === "female" || g === "f") entry.female += 1;
    }

    const houseCards = Array.from(houseSummaryMap.values()).sort((a, b) => {
      if (a.key === "__NO_HOUSE__") return -1;
      if (b.key === "__NO_HOUSE__") return 1;
      return a.label.localeCompare(b.label);
    });

    const mappedRows = sortByRollAsc(filtered.map((st) => ({
      _id: String(st._id),
      studentId: String(st._id),
      name: [st.firstName, st.lastName].filter(Boolean).join(" ").trim() || "-",
      admissionNo: st.admissionNo || "-",
      photo: st.photo || "",
      className: st.class?.class_text || "-",
      section: st.section || "",
      classSection: [st.class?.class_text, st.section].filter(Boolean).join(" ").trim() || "-",
      rollNo: st.rollNumber || "-",
      gender: st.gender || "-",
      house: String(st.house || "").trim() || "None",
      fatherName: st.fatherName || st.guardianName || "-",
      phone: st.mobileNumber || st.smsNumber || st.whatsappNumber || "-",
    })));

    const isAll = String(req.query?.limit || "").toLowerCase() === "all";
    const totalCount = mappedRows.length;
    const limit = isAll ? Math.max(1, totalCount) : Math.max(1, Number(req.query?.limit) || 50);
    const totalPages = Math.max(1, Math.ceil(totalCount / limit));
    const page = isAll ? 1 : Math.min(totalPages, Math.max(1, Number(req.query?.page) || 1));
    const startIdx = (page - 1) * limit;
    const paginatedRows = isAll ? mappedRows : mappedRows.slice(startIdx, startIdx + limit);

    return res.json({
      success: true,
      data: paginatedRows,
      summary: {
        total: totalCount,
        houses: houseCards,
      },
      pagination: {
        page,
        limit,
        totalCount,
        totalPages,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to load house-wise student report",
      error: error.message,
    });
  }
};

module.exports = {
  getHouseWiseStudentFilters,
  getHouseWiseStudentReport,
};
