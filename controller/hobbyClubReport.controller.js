const School = require("../model/role/school.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const MasterConfiguration = require("../model/masterConfiguration.model");
const StudentActivity = require("../model/studentActivity.model");
const { sortByRollAsc } = require("../utils/studentRollSort");

const resolveSchoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

const getHobbyClubFilters = async (req, res) => {
  try {
    const school = resolveSchoolId(req);
    if (!school) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    const [masterHobbies, activityHobbies, students] = await Promise.all([
      MasterConfiguration.find({
        school,
        active: { $ne: false },
        module: { $in: ["hobby", "hobby-club", "hobbies", "club"] },
      })
        .select("name data")
        .sort({ createdAt: 1 })
        .lean(),
      StudentActivity.find({
        school,
        resource: { $in: ["hobby", "hobby-club", "club"] },
      })
        .select("data")
        .lean(),
      StudentAdmission.find({ school }).select("hobby hobbyClub hobbies").lean(),
    ]);

    const hobbySet = new Set();
    const add = (val) => {
      const s = String(val || "").trim();
      if (s) hobbySet.add(s);
    };

    for (const m of masterHobbies) add(m.name || m.data?.name || m.data?.title);
    for (const a of activityHobbies) add(a.data?.hobby || a.data?.hobbyName || a.data?.clubName || a.data?.name);
    for (const st of students) {
      add(st.hobby);
      add(st.hobbyClub);
      if (Array.isArray(st.hobbies)) {
        st.hobbies.forEach(add);
      }
    }

    return res.json({
      success: true,
      hobbies: Array.from(hobbySet).sort((a, b) => a.localeCompare(b)),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to load hobby club filters",
      error: error.message,
    });
  }
};

const getHobbyClubReport = async (req, res) => {
  try {
    const school = resolveSchoolId(req);
    if (!school) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    const hobbyFilter = String(req.query?.hobby || "").trim().toLowerCase();

    const [schoolDoc, students, activityHobbies] = await Promise.all([
      School.findById(school).select("school_name address phone email school_image").lean(),
      StudentAdmission.find({ school })
        .populate("class", "class_text")
        .lean(),
      StudentActivity.find({
        school,
        resource: { $in: ["hobby", "hobby-club", "club"] },
      }).lean(),
    ]);

    const activityHobbiesByStudent = new Map();
    for (const act of activityHobbies) {
      const sid = String(act.data?.studentId || "").trim();
      const hName = String(
        act.data?.hobby || act.data?.hobbyName || act.data?.clubName || act.data?.name || ""
      ).trim();
      if (sid && hName) {
        if (!activityHobbiesByStudent.has(sid)) {
          activityHobbiesByStudent.set(sid, []);
        }
        activityHobbiesByStudent.get(sid).push(hName);
      }
    }

    const activeStudents = students.filter((st) => {
      const statusNorm = String(st.studentStatus || "").trim().toUpperCase();
      return !statusNorm.includes("DROP") && !statusNorm.includes("GRAD") && !statusNorm.includes("PASS");
    });

    const getStudentHobbies = (st) => {
      const list = [];
      if (st.hobby) list.push(String(st.hobby).trim());
      if (st.hobbyClub) list.push(String(st.hobbyClub).trim());
      if (Array.isArray(st.hobbies)) {
        st.hobbies.forEach((h) => {
          if (h) list.push(String(h).trim());
        });
      }
      const actList = activityHobbiesByStudent.get(String(st._id)) || [];
      actList.forEach((h) => list.push(h));
      return [...new Set(list.filter(Boolean))];
    };

    const studentsWithAnyHobby = activeStudents.filter((st) => getStudentHobbies(st).length > 0);
    const sourceList = hobbyFilter
      ? activeStudents.filter((st) =>
          getStudentHobbies(st).some((h) => h.toLowerCase() === hobbyFilter)
        )
      : studentsWithAnyHobby.length > 0
      ? studentsWithAnyHobby
      : [];

    const mappedRows = sortByRollAsc(sourceList.map((st) => ({
      _id: String(st._id),
      studentId: String(st._id),
      admissionNo: st.admissionNo || "-",
      username: st.username || "-",
      fullName: [st.firstName, st.lastName].filter(Boolean).join(" ").trim() || "-",
      className: st.class?.class_text || "-",
      section: st.section || "-",
      rollNo: st.rollNumber || "-",
      contactNo: st.mobileNumber || st.smsNumber || st.whatsappNumber || "-",
      hobbies: getStudentHobbies(st),
    })));

    const limit = Math.max(1, Number(req.query?.limit) || 10);
    const totalCount = mappedRows.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / limit));
    const page = Math.min(totalPages, Math.max(1, Number(req.query?.page) || 1));
    const startIdx = (page - 1) * limit;

    return res.json({
      success: true,
      data: mappedRows.slice(startIdx, startIdx + limit),
      pagination: {
        page,
        limit,
        totalCount,
        totalPages,
      },
      schoolInfo: schoolDoc || {},
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to load hobby club report",
      error: error.message,
    });
  }
};

module.exports = {
  getHobbyClubFilters,
  getHobbyClubReport,
};
