const School = require("../model/role/school.model");
const ClassModel = require("../model/class.model");
const Section = require("../model/section.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const SchoolSettings = require("../model/studentInformation/schoolSettings.model");
const { sortByRollAsc } = require("../utils/studentRollSort");

const resolveSchoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

const formatDateDMY = (d) => {
  if (!d) return "-";
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return String(d);
  const dd = String(dt.getDate()).padStart(2, "0");
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const yyyy = dt.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
};

const getTotalAdmissionCurrentAcyFilters = async (req, res) => {
  try {
    const school = resolveSchoolId(req);
    if (!school) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    const [schoolDoc, classes, sectionDocs, admSections, studentTypes, genders] =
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
        StudentAdmission.distinct("section", { school, section: { $nin: ["", null] } }),
        StudentAdmission.distinct("studentType", { school, studentType: { $nin: ["", null] } }),
        StudentAdmission.distinct("gender", { school, gender: { $nin: ["", null] } }),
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
        studentTypes: [...new Set(studentTypes.map((t) => String(t || "").trim()).filter(Boolean))].sort(
          (a, b) => a.localeCompare(b)
        ),
        genders: [...new Set(genders.map((g) => String(g || "").trim()).filter(Boolean))].sort(
          (a, b) => a.localeCompare(b)
        ),
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to load total admission filters",
      error: error.message,
    });
  }
};

const getTotalAdmissionCurrentAcyReport = async (req, res) => {
  try {
    const school = resolveSchoolId(req);
    if (!school) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    const username = String(req.query?.username || "").trim().toLowerCase();
    const classId = String(req.query?.classId || "").trim();
    const section = String(req.query?.section || "").trim();
    const studentType = String(req.query?.studentType || "").trim().toLowerCase();
    const gender = String(req.query?.gender || "").trim().toLowerCase();
    const rollNo = String(req.query?.rollNo || "").trim().toLowerCase();
    const admissionNo = String(req.query?.admissionNo || "").trim().toLowerCase();
    const search = String(req.query?.search || "").trim().toLowerCase();

    const query = { school };
    if (classId) query.class = classId;
    if (section) query.section = section;

    const [schoolDoc, settingsDoc, students] = await Promise.all([
      School.findById(school).select("school_name address phone email school_image").lean(),
      SchoolSettings.findOne({ school }).select("currentSession activeSession session").lean(),
      StudentAdmission.find(query)
        .populate("class", "class_text")
        .sort({ admissionDate: -1, createdAt: -1 })
        .lean(),
    ]);

    const activeSession = String(
      settingsDoc?.currentSession || settingsDoc?.activeSession || settingsDoc?.session || ""
    ).trim();
    const currentYear = new Date().getFullYear();

    const rows = [];
    for (const st of students) {
      const statusNorm = String(st.studentStatus || "").trim().toUpperCase();
      if (statusNorm.includes("DROP") || statusNorm.includes("GRAD") || statusNorm.includes("PASS")) {
        continue;
      }

      // Match current academic year / session
      const admSession = String(st.admissionSession || "").trim();
      const admDt = st.admissionDate ? new Date(st.admissionDate) : st.createdAt ? new Date(st.createdAt) : null;
      const matchesSession = activeSession
        ? !admSession || admSession === activeSession
        : !admDt || admDt.getFullYear() === currentYear || admDt.getFullYear() === currentYear - 1;
      if (!matchesSession) continue;

      const uName = String(st.username || "").trim();
      const fullName = [st.firstName, st.lastName].filter(Boolean).join(" ").trim();
      const stType = String(st.studentType || "").trim();
      const stGender = String(st.gender || "").trim();
      const stRoll = String(st.rollNumber || "").trim();
      const stAdmNo = String(st.admissionNo || "").trim();
      const stContact = String(st.mobileNumber || st.smsNumber || st.whatsappNumber || "").trim();

      if (username && !uName.toLowerCase().includes(username)) continue;
      if (studentType && stType.toLowerCase() !== studentType) continue;
      if (gender && stGender.toLowerCase() !== gender) continue;
      if (rollNo && !stRoll.toLowerCase().includes(rollNo)) continue;
      if (admissionNo && !stAdmNo.toLowerCase().includes(admissionNo)) continue;
      if (search) {
        const hay = `${uName} ${fullName} ${stAdmNo} ${stContact} ${stRoll}`.toLowerCase();
        if (!hay.includes(search)) continue;
      }

      rows.push({
        _id: String(st._id),
        studentId: String(st._id),
        username: uName || "-",
        rollNo: stRoll || "-",
        className: st.class?.class_text || "-",
        section: st.section || "-",
        name: fullName || "-",
        contactNo: stContact || "-",
        admissionNo: stAdmNo || "-",
        admissionDate: formatDateDMY(st.admissionDate || st.createdAt),
        rawAdmissionDate: admDt ? admDt.getTime() : 0,
      });
    }

    return res.json({
      success: true,
      data: sortByRollAsc(rows),
      schoolInfo: schoolDoc || {},
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to load total admission report",
      error: error.message,
    });
  }
};

module.exports = {
  getTotalAdmissionCurrentAcyFilters,
  getTotalAdmissionCurrentAcyReport,
};
