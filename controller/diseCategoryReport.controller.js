const School = require("../model/role/school.model");
const ClassModel = require("../model/class.model");
const StudentCategory = require("../model/studentInformation/studentCategory.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const MasterConfiguration = require("../model/masterConfiguration.model");

const resolveSchoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

const getDiseCategoryReport = async (req, res) => {
  try {
    const school = resolveSchoolId(req);
    if (!school) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    const [schoolDoc, classes, categoryDocs, masterCategories, students] =
      await Promise.all([
        School.findById(school).select("school_name address phone email school_image").lean(),
        ClassModel.find({ school })
          .select("_id class_text class_num")
          .sort({ class_num: 1, class_text: 1 })
          .lean(),
        StudentCategory.find({ school }).select("name").sort({ categoryId: 1, name: 1 }).lean(),
        MasterConfiguration.find({
          school,
          active: { $ne: false },
          module: { $in: ["category", "student-category", "caste"] },
        })
          .select("name data")
          .sort({ createdAt: 1 })
          .lean(),
        StudentAdmission.find({ school }).select("class category studentStatus").lean(),
      ]);

    const categoryOrder = [];
    const seenLower = new Map(); // lower -> display label
    const addCategory = (val) => {
      const label = String(val || "").trim();
      const lower = label.toLowerCase();
      if (label && !seenLower.has(lower)) {
        seenLower.set(lower, label);
        categoryOrder.push(label);
      }
    };

    for (const c of categoryDocs) addCategory(c.name);
    for (const m of masterCategories) addCategory(m.name || m.data?.name || m.data?.title);
    for (const st of students) addCategory(st.category);

    const countsByClass = new Map();
    for (const st of students) {
      const statusNorm = String(st.studentStatus || "").trim().toUpperCase();
      if (statusNorm.includes("DROP") || statusNorm.includes("GRAD") || statusNorm.includes("PASS")) {
        continue;
      }
      const cid = String(st.class || "");
      const catLower = String(st.category || "").trim().toLowerCase();
      const catLabel = seenLower.get(catLower);
      if (!cid || !catLabel) continue;

      if (!countsByClass.has(cid)) {
        countsByClass.set(cid, {});
      }
      const entry = countsByClass.get(cid);
      entry[catLabel] = (entry[catLabel] || 0) + 1;
    }

    const totals = {};
    for (const cat of categoryOrder) totals[cat] = 0;

    const rows = classes.map((cls) => {
      const cid = String(cls._id);
      const classCounts = countsByClass.get(cid) || {};
      const counts = {};
      for (const cat of categoryOrder) {
        const val = classCounts[cat] || 0;
        counts[cat] = val;
        totals[cat] += val;
      }
      return {
        _id: cid,
        className: cls.class_text || "",
        counts,
      };
    });

    return res.json({
      success: true,
      categories: categoryOrder,
      data: rows,
      totals,
      schoolInfo: schoolDoc || {},
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to load dise category report",
      error: error.message,
    });
  }
};

module.exports = {
  getDiseCategoryReport,
};
