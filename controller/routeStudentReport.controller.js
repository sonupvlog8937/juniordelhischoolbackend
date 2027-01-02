const TransportResource = require("../model/transportResource.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const { sortByRollAsc } = require("../utils/studentRollSort");
const Student = require("../model/role/student.model");
const School = require("../model/role/school.model");

const resolveSchoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

const getRouteStudentFilters = async (req, res) => {
  try {
    const schoolId = resolveSchoolId(req);
    if (!schoolId) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    const [routeDocs, stoppageDocs, distinctStatuses] = await Promise.all([
      TransportResource.find({ school: schoolId, resource: "routes" })
        .sort({ createdAt: 1 })
        .lean(),
      TransportResource.find({ school: schoolId, resource: "stoppage" })
        .sort({ createdAt: 1 })
        .lean(),
      StudentAdmission.distinct("studentStatus", { school: schoolId }),
    ]);

    const routes = routeDocs
      .filter((r) => (r.status || r.data?.status || "Active") === "Active")
      .map((r) => ({
        _id: String(r._id),
        routeName: String(r.data?.routeName || r.data?.name || "").trim(),
      }))
      .filter((r) => r.routeName);

    const stoppages = stoppageDocs
      .filter((s) => (s.status || s.data?.status || "Active") === "Active")
      .map((s) => {
        const name = String(s.data?.stoppageName || "").trim();
        const fare = Number(s.data?.farePerStudent ?? 0) || 0;
        return {
          _id: String(s._id),
          routeId: String(s.data?.routeId || ""),
          routeName: String(s.data?.routeName || "").trim(),
          stoppageName: name,
          farePerStudent: fare,
          label: name ? `${name} (${fare})` : "",
        };
      })
      .filter((s) => s.stoppageName);

    const statusSet = new Set(["CURRENTLY STUDYING"]);
    for (const st of distinctStatuses || []) {
      const val = String(st || "").trim();
      if (val) statusSet.add(val);
    }

    return res.json({
      success: true,
      routes,
      stoppages,
      statuses: Array.from(statusSet),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to load route student filters",
      error: error.message,
    });
  }
};

const getRouteStudentReport = async (req, res) => {
  try {
    const schoolId = resolveSchoolId(req);
    if (!schoolId) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    const routeIdFilter = String(req.query?.routeId || "").trim();
    const stoppageIdFilter = String(req.query?.stoppageId || "").trim();
    const statusFilter = String(req.query?.studentStatus || "CURRENTLY STUDYING").trim();

    const [schoolDoc, assignDocs, stoppageDocs, admissions, legacyStudents] = await Promise.all([
      School.findById(schoolId)
        .select("school_name address email phone school_image")
        .lean(),
      TransportResource.find({ school: schoolId, resource: "assign-student" }).lean(),
      TransportResource.find({ school: schoolId, resource: "stoppage" }).lean(),
      StudentAdmission.find({ school: schoolId })
        .populate("class", "class_text")
        .lean(),
      Student.find({ school: schoolId })
        .populate("student_class", "class_text")
        .lean(),
    ]);

    const stoppageMap = new Map(
      stoppageDocs.map((s) => [
        String(s._id),
        {
          routeId: String(s.data?.routeId || ""),
          stoppageName: String(s.data?.stoppageName || "").trim(),
          farePerStudent: Number(s.data?.farePerStudent ?? 0) || 0,
        },
      ])
    );

    const assignmentByStudent = new Map();
    for (const doc of assignDocs) {
      const d = doc.data || {};
      const sid = String(d.studentId || "").trim();
      if (!sid) continue;
      const stopMeta = stoppageMap.get(String(d.stoppageId || ""));
      const effectiveRouteId = String(d.routeId || stopMeta?.routeId || "").trim();
      const effectiveStoppageId = String(d.stoppageId || "").trim();
      const stopLabel =
        String(d.label || "").trim() ||
        (d.stoppageName
          ? `${d.stoppageName} (${Number(d.farePerStudent ?? stopMeta?.farePerStudent ?? 0) || 0})`
          : stopMeta?.stoppageName
          ? `${stopMeta.stoppageName} (${stopMeta.farePerStudent})`
          : "-");

      assignmentByStudent.set(sid, {
        routeId: effectiveRouteId,
        stoppageId: effectiveStoppageId,
        stoppageName: stopLabel,
      });
    }

    const rows = [];
    const seenIds = new Set();

    for (const st of admissions) {
      const sid = String(st._id);
      const assign = assignmentByStudent.get(sid);
      if (!assign) continue;

      if (routeIdFilter && assign.routeId !== routeIdFilter) continue;
      if (stoppageIdFilter && assign.stoppageId !== stoppageIdFilter) continue;

      const stStatus = String(st.studentStatus || "CURRENTLY STUDYING").trim();
      if (
        statusFilter &&
        statusFilter.toUpperCase() !== "ALL" &&
        stStatus.toUpperCase() !== statusFilter.toUpperCase()
      ) {
        continue;
      }

      seenIds.add(sid);
      const fullName = `${st.firstName || ""} ${st.lastName || ""}`.trim();
      rows.push({
        _id: sid,
        studentId: sid,
        username: st.username || "-",
        className: st.class?.class_text || "-",
        section: st.section || "-",
        rollNo: st.rollNumber || "-",
        name: fullName || "-",
        fatherName: st.fatherName || st.guardianName || "-",
        contactNo: st.mobileNumber || st.smsNumber || st.whatsappNumber || "-",
        admissionNo: st.admissionNo || "-",
        stoppageName: assign.stoppageName || "-",
        routeId: assign.routeId,
        stoppageId: assign.stoppageId,
        studentStatus: stStatus,
      });
    }

    for (const st of legacyStudents) {
      const sid = String(st._id);
      if (seenIds.has(sid)) continue;
      const assign = assignmentByStudent.get(sid);
      if (!assign) continue;

      if (routeIdFilter && assign.routeId !== routeIdFilter) continue;
      if (stoppageIdFilter && assign.stoppageId !== stoppageIdFilter) continue;

      const stStatus = "CURRENTLY STUDYING";
      if (
        statusFilter &&
        statusFilter.toUpperCase() !== "ALL" &&
        stStatus.toUpperCase() !== statusFilter.toUpperCase()
      ) {
        continue;
      }

      rows.push({
        _id: sid,
        studentId: sid,
        username: st.email || "-",
        className: st.student_class?.class_text || "-",
        section: "-",
        rollNo: st.roll_number || "-",
        name: st.name || "-",
        fatherName: st.guardian || "-",
        contactNo: st.guardian_phone || "-",
        admissionNo: "-",
        stoppageName: assign.stoppageName || "-",
        routeId: assign.routeId,
        stoppageId: assign.stoppageId,
        studentStatus: stStatus,
      });
    }

    return res.json({
      success: true,
      data: sortByRollAsc(rows),
      school: schoolDoc
        ? {
            school_name: schoolDoc.school_name || "",
            address: schoolDoc.address || "",
            email: schoolDoc.email || "",
            phone: schoolDoc.phone || "",
            school_image: schoolDoc.school_image || "",
          }
        : null,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to load route student report",
      error: error.message,
    });
  }
};

module.exports = {
  getRouteStudentFilters,
  getRouteStudentReport,
};
