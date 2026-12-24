const School = require("../model/role/school.model");
const ClassModel = require("../model/class.model");
const Section = require("../model/section.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const MasterConfiguration = require("../model/masterConfiguration.model");

const resolveSchoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

const getDiseReligionReport = async (req, res) => {
  try {
    const school = resolveSchoolId(req);
    if (!school) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    const [schoolDoc, classes, sectionDocs, masterReligions, students] =
      await Promise.all([
        School.findById(school).select("school_name address phone email school_image").lean(),
        ClassModel.find({ school })
          .select("_id class_text class_num")
          .sort({ class_num: 1, class_text: 1 })
          .lean(),
        Section.find({ school, active: { $ne: false } })
          .select("name")
          .sort({ position: 1, name: 1 })
          .lean(),
        MasterConfiguration.find({ school, active: { $ne: false }, module: "religion" })
          .select("name data")
          .sort({ createdAt: 1 })
          .lean(),
        StudentAdmission.find({ school })
          .select("class section religion studentStatus")
          .lean(),
      ]);

    const religionOrder = [];
    const seenRel = new Set();
    const addReligion = (val) => {
      const upper = String(val || "").trim().toUpperCase();
      if (upper && !seenRel.has(upper)) {
        seenRel.add(upper);
        religionOrder.push(upper);
      }
    };

    for (const m of masterReligions) {
      addReligion(m.name || m.data?.name || m.data?.title);
    }
    for (const st of students) {
      addReligion(st.religion);
    }

    const baseSections = [
      ...new Set([
        ...sectionDocs.map((s) => String(s.name || "").trim().toUpperCase()).filter(Boolean),
        ...students.map((s) => String(s.section || "").trim().toUpperCase()).filter(Boolean),
      ]),
    ].sort((a, b) => a.localeCompare(b));

    const countsMap = new Map();
    for (const st of students) {
      const statusNorm = String(st.studentStatus || "").trim().toUpperCase();
      if (statusNorm.includes("DROP") || statusNorm.includes("GRAD") || statusNorm.includes("PASS")) {
        continue;
      }
      const cid = String(st.class || "");
      const sec = String(st.section || "").trim().toUpperCase() || "A";
      const rel = String(st.religion || "").trim().toUpperCase();
      if (!cid || !rel) continue;

      const key = `${cid}__${sec}`;
      if (!countsMap.has(key)) {
        countsMap.set(key, {});
      }
      const mapEntry = countsMap.get(key);
      mapEntry[rel] = (mapEntry[rel] || 0) + 1;
    }

    const rows = [];
    const sectionsToUse = baseSections.length > 0 ? baseSections : ["A"];

    for (const cls of classes) {
      const cid = String(cls._id);
      for (const sec of sectionsToUse) {
        const key = `${cid}__${sec}`;
        const relCounts = countsMap.get(key) || {};
        const counts = {};
        for (const rel of religionOrder) {
          counts[rel] = relCounts[rel] || 0;
        }
        rows.push({
          _id: key,
          className: cls.class_text || "",
          section: sec,
          counts,
        });
      }
    }

    return res.json({
      success: true,
      religions: religionOrder,
      data: rows,
      schoolInfo: schoolDoc || {},
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to load dise religion report",
      error: error.message,
    });
  }
};

module.exports = {
  getDiseReligionReport,
};
