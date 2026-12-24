const School = require("../model/role/school.model");
const HumanResource = require("../model/humanResource.model");

const resolveSchoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

const formatYMD = (d) => {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
};

const getDaywiseStaffAttendanceReport = async (req, res) => {
  try {
    const school = resolveSchoolId(req);
    if (!school) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    const rawDate = String(req.query?.date || "").trim();
    const targetDate = rawDate ? new Date(`${rawDate}T00:00:00`) : new Date();
    const validDate = Number.isNaN(targetDate.getTime()) ? new Date() : targetDate;
    const dateStr = rawDate && !Number.isNaN(targetDate.getTime()) ? rawDate : formatYMD(validDate);

    const [schoolDoc, staffDocs, attendanceDocs] = await Promise.all([
      School.findById(school).select("school_name address phone email school_image").lean(),
      HumanResource.find({ school, resource: { $in: ["add-staff", "manage-staff"] } })
        .select("status")
        .lean(),
      HumanResource.find({
        school,
        resource: "staff-attendance",
        "data.date": dateStr,
      })
        .select("data.status")
        .lean(),
    ]);

    const total = staffDocs.filter((s) => (s.status || "Active") !== "Inactive").length;

    let present = 0;
    let absent = 0;
    let halfDay = 0;
    let late = 0;
    let leave = 0;
    let holiday = 0;

    for (const att of attendanceDocs) {
      const st = String(att.data?.status || "").trim().toLowerCase();
      if (st === "present") present += 1;
      else if (st === "absent") absent += 1;
      else if (st === "half day" || st === "halfday") halfDay += 1;
      else if (st === "late") late += 1;
      else if (st === "leave" || st === "lv" || st === "on leave") leave += 1;
      else if (st === "holiday") holiday += 1;
    }

    const rows = [
      {
        _id: dateStr,
        date: dateStr,
        total,
        present,
        absent,
        halfDay,
        late,
        leave,
        holiday,
      },
    ];

    const limit = Math.max(1, Number(req.query?.limit) || 10);
    const totalCount = rows.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / limit));
    const page = Math.min(totalPages, Math.max(1, Number(req.query?.page) || 1));

    return res.json({
      success: true,
      date: dateStr,
      data: rows.slice((page - 1) * limit, page * limit),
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
      message: "Failed to load daywise staff attendance report",
      error: error.message,
    });
  }
};

module.exports = {
  getDaywiseStaffAttendanceReport,
};
