const School = require("../model/role/school.model");
const ClassModel = require("../model/class.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");

const resolveSchoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

const getDiseGenderReport = async (req, res) => {
  try {
    const school = resolveSchoolId(req);
    if (!school) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    const [schoolDoc, classes, students] = await Promise.all([
      School.findById(school).select("school_name address phone email school_image").lean(),
      ClassModel.find({ school })
        .select("_id class_text class_num")
        .sort({ class_num: 1, class_text: 1 })
        .lean(),
      StudentAdmission.find({ school })
        .select("class section gender studentStatus")
        .lean(),
    ]);

    const classMetaMap = new Map(
      classes.map((c, idx) => [
        String(c._id),
        { className: c.class_text || "", order: c.class_num ?? idx },
      ])
    );

    const groupMap = new Map();
    for (const st of students) {
      const statusNorm = String(st.studentStatus || "").trim().toUpperCase();
      if (statusNorm.includes("DROP") || statusNorm.includes("GRAD") || statusNorm.includes("PASS")) {
        continue;
      }
      const cid = String(st.class || "");
      const meta = classMetaMap.get(cid);
      if (!meta) continue;
      const sec = String(st.section || "").trim().toUpperCase() || "A";
      const key = `${cid}__${sec}`;

      if (!groupMap.has(key)) {
        groupMap.set(key, {
          _id: key,
          className: meta.className,
          classOrder: meta.order,
          section: sec,
          boys: 0,
          girls: 0,
          other: 0,
        });
      }
      const entry = groupMap.get(key);
      const g = String(st.gender || "").trim().toLowerCase();
      if (g === "male" || g === "m" || g === "boy" || g === "boys") entry.boys += 1;
      else if (g === "female" || g === "f" || g === "girl" || g === "girls") entry.girls += 1;
      else if (g) entry.other += 1;
    }

    const rows = Array.from(groupMap.values())
      .sort((a, b) => {
        if (a.section !== b.section) return a.section.localeCompare(b.section);
        if (a.classOrder !== b.classOrder) return a.classOrder - b.classOrder;
        return a.className.localeCompare(b.className);
      })
      .map(({ classOrder, ...rest }) => rest);

    const totals = rows.reduce(
      (acc, r) => {
        acc.boys += r.boys;
        acc.girls += r.girls;
        acc.other += r.other;
        return acc;
      },
      { boys: 0, girls: 0, other: 0 }
    );

    return res.json({
      success: true,
      data: rows,
      totals,
      schoolInfo: schoolDoc || {},
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to load dise gender report",
      error: error.message,
    });
  }
};

module.exports = {
  getDiseGenderReport,
};
