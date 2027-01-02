const mongoose = require("mongoose");
const OnlineClassResource = require("../model/onlineClassResource.model");
const Class = require("../model/class.model");
const Section = require("../model/section.model");
const Subject = require("../model/subject.model");
const HumanResource = require("../model/humanResource.model");
const Teacher = require("../model/role/teacher.model");
const School = require("../model/role/school.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const ClassTeacher = require("../model/classTeacher.model");
const { sortByRollAsc } = require("../utils/studentRollSort");

const resources = new Set([
  "course",
  "lesson-report",
  "live-class",
  "live-dashboard",
  "my-classrooms",
]);

const schoolId = (req) => req.user?.schoolId || req.user?.school || null;

const normalizeCoursePayload = (body = {}, existingData = {}) => {
  const courseName = typeof body.courseName === "string" ? body.courseName.trim() : "";
  const subjectId = body.subjectId ?? existingData.subjectId ?? "";
  const subjectName = typeof body.subjectName === "string" ? body.subjectName.trim() : existingData.subjectName || "";
  const classId = body.classId ?? existingData.classId ?? "";
  const className = typeof body.className === "string" ? body.className.trim() : existingData.className || "";
  const sectionIds = Array.isArray(body.sectionIds) ? body.sectionIds : existingData.sectionIds || [];
  const sectionNames = Array.isArray(body.sectionNames) ? body.sectionNames : existingData.sectionNames || [];
  const coordinatorId = body.coordinatorId ?? existingData.coordinatorId ?? "";
  const coordinatorName =
    typeof body.coordinatorName === "string" ? body.coordinatorName.trim() : existingData.coordinatorName || "";
  const isActive =
    typeof body.isActive === "boolean"
      ? body.isActive
      : body.status
        ? body.status === "Active"
        : existingData.isActive !== false;

  return {
    courseName,
    subjectId,
    subjectName,
    classId,
    className,
    sectionIds,
    sectionNames,
    coordinatorId,
    coordinatorName,
    isActive,
    status: isActive ? "Active" : "Inactive",
  };
};

const normalizeLessonReportPayload = (body = {}, existingData = {}) => ({
  coordinatorId: body.coordinatorId ?? existingData.coordinatorId ?? "",
  coordinatorName:
    typeof body.coordinatorName === "string"
      ? body.coordinatorName.trim()
      : existingData.coordinatorName || "",
  date: body.date || existingData.date || new Date().toISOString().split("T")[0],
  classId: body.classId ?? existingData.classId ?? "",
  className:
    typeof body.className === "string" ? body.className.trim() : existingData.className || "",
  sectionId: body.sectionId ?? existingData.sectionId ?? "",
  sectionName:
    typeof body.sectionName === "string"
      ? body.sectionName.trim()
      : existingData.sectionName || "",
  subjectId: body.subjectId ?? existingData.subjectId ?? "",
  subjectName:
    typeof body.subjectName === "string"
      ? body.subjectName.trim()
      : existingData.subjectName || "",
  courseId: body.courseId ?? existingData.courseId ?? "",
  courseName:
    typeof body.courseName === "string" ? body.courseName.trim() : existingData.courseName || "",
  lessonName:
    typeof body.lessonName === "string" ? body.lessonName.trim() : existingData.lessonName || "",
  remarks:
    typeof body.remarks === "string" ? body.remarks.trim() : existingData.remarks || "",
  status: body.status || existingData.status || "Active",
});

const CLASS_TYPES = new Set([
  "External link (Zoom / Google Meet)",
  "Secure broadcast (teacher video)",
  "Interactive meeting (RealtimeKit)",
]);

const normalizeLiveClassPayload = (body = {}, existingData = {}) => {
  const meetingName = typeof body.meetingName === "string" ? body.meetingName.trim() : "";
  const classType = CLASS_TYPES.has(body.classType)
    ? body.classType
    : existingData.classType || "External link (Zoom / Google Meet)";
  const meetingLink = typeof body.meetingLink === "string" ? body.meetingLink.trim() : "";
  const startDateTime = body.startDateTime || existingData.startDateTime || "";
  const endDateTime = body.endDateTime || existingData.endDateTime || "";
  const coordinatorIds = Array.isArray(body.coordinatorIds) ? body.coordinatorIds : existingData.coordinatorIds || [];
  const coordinatorNames = Array.isArray(body.coordinatorNames)
    ? body.coordinatorNames
    : existingData.coordinatorNames || [];
  const classId = body.classId ?? existingData.classId ?? "";
  const className = typeof body.className === "string" ? body.className.trim() : existingData.className || "";
  const subjectId = body.subjectId ?? existingData.subjectId ?? "";
  const subjectName = typeof body.subjectName === "string" ? body.subjectName.trim() : existingData.subjectName || "";
  const sectionIds = Array.isArray(body.sectionIds) ? body.sectionIds : existingData.sectionIds || [];
  const sectionNames = Array.isArray(body.sectionNames) ? body.sectionNames : existingData.sectionNames || [];
  const isActive =
    typeof body.isActive === "boolean"
      ? body.isActive
      : body.status
        ? body.status !== "Inactive"
        : existingData.isActive !== false;

  return {
    meetingName,
    classType,
    meetingLink,
    startDateTime,
    endDateTime,
    coordinatorIds,
    coordinatorNames,
    classId,
    className,
    subjectId,
    subjectName,
    sectionIds,
    sectionNames,
    isActive,
    status: isActive ? "Active" : "Inactive",
  };
};

module.exports = {
  getCourseOptions: async (req, res) => {
    try {
      const school = schoolId(req);
      const [subjects, classes, sections, schoolDoc, staffDocs, teacherDocs, courseDocs] = await Promise.all([
        Subject.find({ school, active: { $ne: false } })
          .select("_id subject_name subject_codename")
          .sort({ subject_name: 1 })
          .lean()
          .catch(() => []),
        Class.find({ school, active: { $ne: false } })
          .select("_id class_text class_num section")
          .sort({ class_num: 1, class_text: 1 })
          .lean()
          .catch(() => []),
        Section.find({ school, active: { $ne: false } })
          .select("_id name position")
          .sort({ position: 1, name: 1 })
          .lean()
          .catch(() => []),
        School.findById(school)
          .select("_id owner_name school_name username email")
          .lean()
          .catch(() => null),
        HumanResource.find({
          school,
          resource: { $in: ["add-staff", "manage-staff"] },
          status: { $ne: "Inactive" },
        })
          .select("_id data status")
          .lean()
          .catch(() => []),
        Teacher.find({ school })
          .select("_id name email qualification")
          .lean()
          .catch(() => []),
        OnlineClassResource.find({
          school,
          resource: "course",
          status: { $ne: "Inactive" },
        })
          .select("_id data status")
          .sort({ createdAt: -1 })
          .lean()
          .catch(() => []),
      ]);

      const coordinators = [];
      const seenIds = new Set();
      const seenEmails = new Set();
      const seenNames = new Set();

      if (schoolDoc) {
        const username = String(schoolDoc.username || "OWNER").trim().toUpperCase();
        const name = String(schoolDoc.owner_name || schoolDoc.school_name || "Owner").trim();
        const email = String(schoolDoc.email || "").trim().toLowerCase();
        coordinators.push({
          _id: String(schoolDoc._id),
          name,
          username,
          email,
          label: `${username}|${name.toUpperCase()}`,
          role: "Owner",
        });
        seenIds.add(String(schoolDoc._id));
        if (email) seenEmails.add(email);
        if (name) seenNames.add(name.toLowerCase());
      }

      for (const staff of staffDocs) {
        const d = staff.data || {};
        if (String(d.status || "").toLowerCase() === "inactive") continue;
        const id = String(staff._id);
        if (seenIds.has(id)) continue;
        const username = String(d.username || "").trim();
        const name = String(d.name || `${d.firstName || ""} ${d.lastName || ""}`.trim()).trim();
        const email = String(d.email || "").trim().toLowerCase();
        if (!name && !username) continue;
        const label =
          username && name
            ? `${username.toUpperCase()}|${name.toUpperCase()}`
            : (name || username).toUpperCase();
        coordinators.push({
          _id: id,
          name: name || username,
          username,
          email,
          label,
          role: String(d.staffRole || d.designation || "Staff").trim(),
        });
        seenIds.add(id);
        if (email) seenEmails.add(email);
        if (name) seenNames.add(name.toLowerCase());
      }

      for (const teacher of teacherDocs) {
        const id = String(teacher._id);
        const name = String(teacher.name || "").trim();
        const email = String(teacher.email || "").trim().toLowerCase();
        if (seenIds.has(id)) continue;
        if (email && seenEmails.has(email)) continue;
        if (name && seenNames.has(name.toLowerCase())) continue;
        if (!name) continue;
        coordinators.push({
          _id: id,
          name,
          username: "TEACHER",
          email,
          label: `TEACHER|${name.toUpperCase()}`,
          role: "Teacher",
        });
        seenIds.add(id);
        if (email) seenEmails.add(email);
        seenNames.add(name.toLowerCase());
      }

      const reqId = String(req.user?.id || req.user?._id || "").trim();
      const reqEmail = String(req.user?.email || "").trim().toLowerCase();
      const reqUsername = String(req.user?.username || "").trim().toLowerCase();
      const reqName = String(req.user?.name || req.user?.owner_name || "").trim().toLowerCase();

      const matchedCoord =
        coordinators.find((c) => reqId && c._id === reqId) ||
        coordinators.find((c) => reqEmail && c.email && c.email === reqEmail) ||
        coordinators.find((c) => reqUsername && c.username && c.username.toLowerCase() === reqUsername) ||
        coordinators.find((c) => reqName && c.name && c.name.toLowerCase() === reqName) ||
        null;

      const courses = courseDocs.map((c) => {
        const d = c.data || {};
        return {
          _id: String(c._id),
          courseName: d.courseName || "",
          subjectId: d.subjectId || "",
          subjectName: d.subjectName || "",
          classId: d.classId || "",
          className: d.className || "",
          sectionIds: Array.isArray(d.sectionIds) ? d.sectionIds : [],
          sectionNames: Array.isArray(d.sectionNames) ? d.sectionNames : [],
          coordinatorId: d.coordinatorId || "",
          coordinatorName: d.coordinatorName || "",
        };
      });

      return res.json({
        success: true,
        data: {
          subjects,
          classes,
          sections,
          coordinators,
          courses,
          currentUserCoordinatorId: matchedCoord ? matchedCoord._id : "",
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load course options",
        error: error.message,
      });
    }
  },

  getLiveSessionDetails: async (req, res) => {
    try {
      const school = schoolId(req);
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid session ID" });
      }

      const session = await OnlineClassResource.findOne({
        _id: id,
        school,
        resource: "live-class",
      }).lean();

      if (!session) {
        return res.status(404).json({ success: false, message: "Online class session not found" });
      }

      const d = session.data || {};
      const now = Date.now();
      const startMs = d.startDateTime ? new Date(d.startDateTime).getTime() : 0;
      const endMs = d.endDateTime ? new Date(d.endDateTime).getTime() : 0;
      const isInactive = d.isActive === false || session.status === "Inactive";
      const isEnded = d.broadcastStatus === "ended";
      const isExpired = !isEnded && Boolean(endMs && endMs < now);
      const isBroadcastLive = d.broadcastStatus === "live";
      const isLiveNow = !isInactive && !isEnded && (isBroadcastLive || Boolean(startMs && endMs && startMs <= now && endMs >= now));
      const oneHourMs = 60 * 60 * 1000;
      const canStart = !isInactive && !isEnded && !isExpired && (isBroadcastLive || !startMs || now >= startMs - oneHourMs);
      const broadcastStatus = isBroadcastLive ? "live" : isEnded ? "ended" : "not_started";
      const isLocked = Boolean(d.isLocked);

      const hasValidClassId = Boolean(d.classId && mongoose.Types.ObjectId.isValid(String(d.classId)));
      const sectionNamesLower = new Set(
        (Array.isArray(d.sectionNames) ? d.sectionNames : [])
          .map((s) => String(s || "").trim().toLowerCase())
          .filter(Boolean)
      );

      const [studentDocs, classTeacherDocs, schoolDoc, hrStaffDocs, teacherDocs] = await Promise.all([
        hasValidClassId
          ? StudentAdmission.find({
              school,
              status: "Active",
              isDisabled: { $ne: true },
              class: d.classId,
            })
              .select("_id firstName lastName rollNumber section admissionNo photo")
              .lean()
              .catch(() => [])
          : Promise.resolve([]),
        hasValidClassId
          ? ClassTeacher.find({
              school,
              class: d.classId,
              status: "Active",
            })
              .populate("sections", "name")
              .lean()
              .catch(() => [])
          : Promise.resolve([]),
        School.findById(school)
          .select("_id owner_name school_name email username")
          .lean()
          .catch(() => null),
        HumanResource.find({
          school,
          resource: { $in: ["add-staff", "manage-staff"] },
          status: { $ne: "Inactive" },
        })
          .select("_id data status")
          .lean()
          .catch(() => []),
        Teacher.find({ school })
          .select("_id name email")
          .lean()
          .catch(() => []),
      ]);

      const studentsAllowed = studentDocs
        .filter((s) => {
          if (sectionNamesLower.size === 0) return true;
          const sec = String(s.section || "").trim().toLowerCase();
          return !sec || sectionNamesLower.has(sec);
        })
        .map((s) => ({
          _id: String(s._id),
          name: `${s.firstName || ""} ${s.lastName || ""}`.trim() || "Student",
          rollNumber: s.rollNumber || "",
          section: s.section || "",
          admissionNo: s.admissionNo || "",
          photo: s.photo || "",
        }));

      // Build staff lookup map
      const staffLookup = new Map();
      hrStaffDocs.forEach((hr) => {
        const hd = hr.data || {};
        const name = String(hd.name || `${hd.firstName || ""} ${hd.lastName || ""}`.trim() || hd.username || "").trim();
        staffLookup.set(String(hr._id), {
          _id: String(hr._id),
          name: name || "Staff",
          role: String(hd.staffRole || hd.designation || "Staff").trim(),
        });
      });
      teacherDocs.forEach((t) => {
        if (!staffLookup.has(String(t._id))) {
          staffLookup.set(String(t._id), {
            _id: String(t._id),
            name: String(t.name || "Teacher").trim(),
            role: "Teacher",
          });
        }
      });

      const staffWithAccess = [];
      const seenStaffKeys = new Set();
      const pushStaff = ({ _id, name, tag, note, scope }) => {
        const cleanName = String(name || "").trim();
        if (!cleanName) return;
        const key = `${String(_id || "")}|${cleanName.toLowerCase()}`;
        const nameKey = `n|${cleanName.toLowerCase()}`;
        if (seenStaffKeys.has(key) || seenStaffKeys.has(nameKey)) return;
        seenStaffKeys.add(key);
        seenStaffKeys.add(nameKey);
        staffWithAccess.push({ _id: String(_id || cleanName), name: cleanName, tag, note, scope });
      };

      // 1. Named Coordinators
      const coordIds = Array.isArray(d.coordinatorIds) ? d.coordinatorIds.map(String) : [];
      const coordNames = Array.isArray(d.coordinatorNames) ? d.coordinatorNames : [];
      coordIds.forEach((cid, idx) => {
        const fromLookup = staffLookup.get(cid);
        const rawName = coordNames[idx] || fromLookup?.name || "";
        const displayName = rawName.includes("|") ? rawName.split("|").slice(1).join("|").trim() : rawName;
        pushStaff({
          _id: cid,
          name: displayName || fromLookup?.name || "Coordinator",
          tag: "Coordinator",
          note: "named on this class",
          scope: "attached",
        });
      });

      // 2. Class Teachers
      classTeacherDocs.forEach((ct) => {
        const tid = String(ct.teacher || "");
        const fromLookup = staffLookup.get(tid);
        const secList = (ct.sections || []).map((s) => s?.name).filter(Boolean);
        if (fromLookup) {
          pushStaff({
            _id: tid,
            name: fromLookup.name,
            tag: "Class Teacher",
            note: secList.length ? `class teacher of ${secList.join(", ")}` : "class teacher",
            scope: "attached",
          });
        }
      });

      // 3. School-wide Admin / Principal
      if (schoolDoc) {
        pushStaff({
          _id: String(schoolDoc._id),
          name: schoolDoc.school_name || schoolDoc.owner_name || "School Admin",
          tag: "Admin / Principal",
          note: "admin / principal — school-wide access",
          scope: "school-wide",
        });
      }
      hrStaffDocs.forEach((hr) => {
        const hd = hr.data || {};
        if (String(hd.status || "").toLowerCase() === "inactive") return;
        const roleStr = `${hd.staffRole || ""} ${hd.designation || ""}`;
        if (/(principal|admin)/i.test(roleStr)) {
          const name = String(hd.name || `${hd.firstName || ""} ${hd.lastName || ""}`.trim()).trim();
          pushStaff({
            _id: String(hr._id),
            name,
            tag: "Admin / Principal",
            note: "admin / principal — school-wide access",
            scope: "school-wide",
          });
        }
      });

      const attachedCount = staffWithAccess.filter((s) => s.scope === "attached").length;
      const schoolWideCount = staffWithAccess.filter((s) => s.scope === "school-wide").length;

      return res.json({
        success: true,
        data: {
          session,
          statusMeta: {
            isLiveNow,
            isExpired,
            isInactive,
            canStart,
            broadcastStatus,
            isLocked,
          },
          studentsAllowed: sortByRollAsc(studentsAllowed),
          staffWithAccess,
          staffSummary: { attachedCount, schoolWideCount },
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load live session details",
        error: error.message,
      });
    }
  },

  updateLiveSessionState: async (req, res) => {
    try {
      const school = schoolId(req);
      const { id } = req.params;
      const { action } = req.body || {};
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid session ID" });
      }
      if (!["start", "end", "toggle-lock"].includes(action)) {
        return res.status(400).json({ success: false, message: "Invalid action" });
      }

      const record = await OnlineClassResource.findOne({
        _id: id,
        school,
        resource: "live-class",
      });

      if (!record) {
        return res.status(404).json({ success: false, message: "Online class session not found" });
      }

      const nextData = { ...(record.data || {}) };
      let message = "Session updated";
      if (action === "start") {
        nextData.broadcastStatus = "live";
        nextData.startedAt = new Date().toISOString();
        message = "Live class started";
      } else if (action === "end") {
        nextData.broadcastStatus = "ended";
        nextData.endedAt = new Date().toISOString();
        message = "Live class ended";
      } else if (action === "toggle-lock") {
        nextData.isLocked = !Boolean(nextData.isLocked);
        message = nextData.isLocked ? "Classroom locked" : "Classroom unlocked";
      }

      record.data = nextData;
      record.markModified("data");
      await record.save();

      return res.json({ success: true, data: record, message });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to update live session state",
        error: error.message,
      });
    }
  },

  prepareClassroomSession: async (req, res) => {
    try {
      const school = schoolId(req);
      const { classId, className = "", sectionId = "", sectionName = "", date = "" } = req.body || {};
      if (!classId || !className) {
        return res.status(400).json({ success: false, message: "Class ID and name are required" });
      }

      const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(String(date).trim())
        ? String(date).trim()
        : (() => {
            const d = new Date();
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
          })();

      const displayDate = new Date(`${targetDate}T00:00:00`).toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
      const meetingTitle = `${String(className).trim()}${sectionName ? ` - ${String(sectionName).trim()}` : ""} · ${displayDate}`;

      // Reuse an existing non-ended daily session for this class/section/date
      const existingList = await OnlineClassResource.find({
        school,
        resource: "live-class",
        status: "Active",
        "data.classId": String(classId),
      })
        .sort({ createdAt: -1 })
        .lean();

      const existing = existingList.find((item) => {
        const d = item.data || {};
        if (d.broadcastStatus === "ended" || d.isActive === false) return false;
        const startDateStr = String(d.startDateTime || "").slice(0, 10);
        if (startDateStr !== targetDate) return false;
        if (!d.isDailyClassroom) return false;
        const secIds = Array.isArray(d.sectionIds) ? d.sectionIds.map(String) : [];
        if (sectionId) return secIds.includes(String(sectionId));
        return secIds.length === 0;
      });

      if (existing) {
        return res.json({ success: true, data: existing, created: false });
      }

      // Resolve logged-in coordinator
      const reqId = String(req.user?.id || req.user?._id || "").trim();
      const reqName = String(
        req.user?.name || req.user?.owner_name || req.user?.username || req.user?.email || "Teacher"
      ).trim();

      const startIso = new Date(`${targetDate}T00:00:00`).toISOString();
      const endIso = new Date(`${targetDate}T23:59:00`).toISOString();

      const created = await OnlineClassResource.create({
        school,
        resource: "live-class",
        status: "Active",
        createdBy: req.user?.id || req.user?._id || null,
        data: {
          meetingName: meetingTitle,
          classType: "Secure broadcast (teacher video)",
          meetingLink: "",
          startDateTime: startIso,
          endDateTime: endIso,
          coordinatorIds: reqId ? [reqId] : [],
          coordinatorNames: [reqName],
          classId: String(classId),
          className: String(className).trim(),
          subjectId: "",
          subjectName: "Daily Class",
          sectionIds: sectionId ? [String(sectionId)] : [],
          sectionNames: sectionName ? [String(sectionName).trim()] : [],
          isDailyClassroom: true,
          broadcastStatus: "not_started",
          isLocked: false,
          isActive: true,
          status: "Active",
        },
      });

      return res.status(201).json({
        success: true,
        data: created,
        created: true,
        message: "Classroom session ready",
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to prepare classroom session",
        error: error.message,
      });
    }
  },

  list: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid online class resource" });
      }

      if (resource === "live-dashboard") {
        const activeLiveClasses = await OnlineClassResource.find({
          school: schoolId(req),
          resource: "live-class",
          status: "Active",
        })
          .sort({ createdAt: -1 })
          .lean();

        const now = Date.now();
        let enriched = activeLiveClasses
          .filter((item) => item.data?.isActive !== false)
          .map((item) => {
            const d = item.data || {};
            const startMs = d.startDateTime ? new Date(d.startDateTime).getTime() : 0;
            const endMs = d.endDateTime ? new Date(d.endDateTime).getTime() : 0;
            const isEnded = d.broadcastStatus === "ended";
            const isBroadcastLive = d.broadcastStatus === "live";
            const isLiveNow = !isEnded && (isBroadcastLive || Boolean(startMs && endMs && startMs <= now && endMs >= now));
            const isExpired = !isEnded && !isLiveNow && Boolean(endMs && endMs < now);
            const isUpcoming = !isEnded && !isLiveNow && !isExpired;
            return {
              ...item,
              sessionState: { isLiveNow, isExpired, isUpcoming, isEnded },
            };
          });

        const liveCount = enriched.filter((i) => i.sessionState.isLiveNow).length;
        const upcomingCount = enriched.filter((i) => i.sessionState.isUpcoming).length;
        const totalCount = enriched.length;

        if (req.query.scope === "live") {
          enriched = enriched.filter((i) => i.sessionState.isLiveNow);
        }

        const searchNeedle = String(req.query.search || "").trim().toLowerCase();
        if (searchNeedle) {
          enriched = enriched.filter((item) => {
            const d = item.data || {};
            const coords = Array.isArray(d.coordinatorNames) ? d.coordinatorNames.join(" ") : "";
            return (
              String(d.className || "").toLowerCase().includes(searchNeedle) ||
              String(d.subjectName || "").toLowerCase().includes(searchNeedle) ||
              String(d.meetingName || "").toLowerCase().includes(searchNeedle) ||
              coords.toLowerCase().includes(searchNeedle)
            );
          });
        }

        enriched.sort((a, b) => {
          const score = (x) => (x.sessionState.isLiveNow ? 0 : x.sessionState.isUpcoming ? 1 : 2);
          return (
            score(a) - score(b) ||
            new Date(a.data?.startDateTime || 0).getTime() - new Date(b.data?.startDateTime || 0).getTime()
          );
        });

        return res.json({
          success: true,
          data: enriched,
          summary: {
            liveCount,
            activeNowCount: liveCount,
            upcomingCount,
            totalCount,
            updatedAt: new Date().toISOString(),
          },
        });
      }

      if (resource === "my-classrooms") {
        const school = schoolId(req);
        const now = Date.now();
        const todayKey = (() => {
          const d = new Date();
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        })();
        const requestedDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || "").trim())
          ? String(req.query.date).trim()
          : todayKey;
        const showAllDates = String(req.query.showAllDates || "").toLowerCase() === "true";

        const schoolObjId = mongoose.Types.ObjectId.isValid(String(school))
          ? new mongoose.Types.ObjectId(String(school))
          : null;

        const [classes, sections, activeSessions, studentCountsRaw, classTeacherDocs, hrStaffDocs, teacherDocs] =
          await Promise.all([
            Class.find({ school, active: { $ne: false } }).sort({ class_num: 1, class_text: 1 }).lean(),
            Section.find({ school, active: { $ne: false } }).sort({ position: 1, name: 1 }).lean(),
            OnlineClassResource.find({ school, resource: "live-class", status: "Active" })
              .sort({ "data.startDateTime": 1, createdAt: -1 })
              .lean(),
            schoolObjId
              ? StudentAdmission.aggregate([
                  { $match: { school: schoolObjId, status: "Active", isDisabled: { $ne: true } } },
                  {
                    $group: {
                      _id: {
                        classId: "$class",
                        section: { $toLower: { $ifNull: ["$section", ""] } },
                      },
                      count: { $sum: 1 },
                    },
                  },
                ]).catch(() => [])
              : Promise.resolve([]),
            ClassTeacher.find({ school, status: "Active" }).populate("sections", "name").lean().catch(() => []),
            HumanResource.find({ school, resource: { $in: ["add-staff", "manage-staff"] } })
              .select("_id data.email data.username data.name data.firstName data.lastName")
              .lean()
              .catch(() => []),
            Teacher.find({ school }).select("_id email name").lean().catch(() => []),
          ]);

        // Resolve candidate IDs for logged-in teacher to mark `isMyClass`
        const reqId = String(req.user?.id || req.user?._id || "").trim();
        const reqEmail = String(req.user?.email || "").trim().toLowerCase();
        const reqUsername = String(req.user?.username || "").trim().toLowerCase();
        const reqName = String(req.user?.name || req.user?.owner_name || "").trim().toLowerCase();
        const myIds = new Set([reqId].filter(Boolean));
        hrStaffDocs.forEach((hr) => {
          const hd = hr.data || {};
          const em = String(hd.email || "").trim().toLowerCase();
          const un = String(hd.username || "").trim().toLowerCase();
          const nm = String(hd.name || `${hd.firstName || ""} ${hd.lastName || ""}`.trim()).trim().toLowerCase();
          if ((reqEmail && em === reqEmail) || (reqUsername && un === reqUsername) || (reqName && nm === reqName)) {
            myIds.add(String(hr._id));
          }
        });
        teacherDocs.forEach((t) => {
          const em = String(t.email || "").trim().toLowerCase();
          const nm = String(t.name || "").trim().toLowerCase();
          if ((reqEmail && em === reqEmail) || (reqName && nm === reqName)) {
            myIds.add(String(t._id));
          }
        });

        const myClassKeys = new Set();
        classTeacherDocs.forEach((ct) => {
          if (!myIds.has(String(ct.teacher || ""))) return;
          const cid = String(ct.class || "");
          const secNames = (ct.sections || []).map((s) => String(s?.name || "").trim().toLowerCase()).filter(Boolean);
          if (secNames.length) secNames.forEach((sn) => myClassKeys.add(`${cid}|${sn}`));
          else myClassKeys.add(`${cid}|*`);
        });

        const studentCountMap = new Map();
        const classTotalMap = new Map();
        studentCountsRaw.forEach((row) => {
          const cid = String(row._id?.classId || "");
          const sec = String(row._id?.section || "").trim().toLowerCase();
          studentCountMap.set(`${cid}|${sec}`, row.count);
          classTotalMap.set(cid, (classTotalMap.get(cid) || 0) + row.count);
        });

        const classrooms = [];
        for (const cls of classes) {
          const cid = String(cls._id);
          if (sections.length > 0) {
            for (const sec of sections) {
              const secId = String(sec._id);
              const secLower = String(sec.name || "").trim().toLowerCase();
              const title = `${cls.class_text} ${sec.name} Daily Class`;
              const matchingSession = activeSessions.find(
                (s) =>
                  s.data?.isActive !== false &&
                  s.data?.broadcastStatus !== "ended" &&
                  String(s.data?.classId) === cid &&
                  Array.isArray(s.data?.sectionIds) &&
                  s.data.sectionIds.some((id) => String(id) === secId)
              );
              classrooms.push({
                _id: `${cid}-${secId}`,
                classId: cid,
                className: cls.class_text,
                sectionId: secId,
                sectionName: sec.name,
                title,
                studentCount: studentCountMap.get(`${cid}|${secLower}`) || 0,
                isMyClass: myClassKeys.has(`${cid}|${secLower}`) || myClassKeys.has(`${cid}|*`),
                activeSession: matchingSession || null,
              });
            }
          } else {
            const title = `${cls.class_text} Daily Class`;
            const matchingSession = activeSessions.find(
              (s) =>
                s.data?.isActive !== false &&
                s.data?.broadcastStatus !== "ended" &&
                String(s.data?.classId) === cid
            );
            classrooms.push({
              _id: cid,
              classId: cid,
              className: cls.class_text,
              sectionId: "",
              sectionName: "",
              title,
              studentCount: classTotalMap.get(cid) || 0,
              isMyClass: myClassKeys.has(`${cid}|*`),
              activeSession: matchingSession || null,
            });
          }
        }

        // Prioritize teacher's assigned classes, then classes with students
        classrooms.sort(
          (a, b) =>
            Number(b.isMyClass) - Number(a.isMyClass) ||
            Number(b.studentCount > 0) - Number(a.studentCount > 0)
        );

        const searchNeedle = String(req.query.search || "").trim().toLowerCase();
        const filtered = searchNeedle
          ? classrooms.filter(
              (c) =>
                c.title.toLowerCase().includes(searchNeedle) ||
                c.className.toLowerCase().includes(searchNeedle) ||
                c.sectionName.toLowerCase().includes(searchNeedle)
            )
          : classrooms;

        const scheduledClasses = activeSessions
          .filter((item) => item.data?.isActive !== false)
          .map((item) => {
            const d = item.data || {};
            const startMs = d.startDateTime ? new Date(d.startDateTime).getTime() : 0;
            const endMs = d.endDateTime ? new Date(d.endDateTime).getTime() : 0;
            const isEnded = d.broadcastStatus === "ended";
            const isBroadcastLive = d.broadcastStatus === "live";
            const isLiveNow = !isEnded && (isBroadcastLive || Boolean(startMs && endMs && startMs <= now && endMs >= now));
            const isExpired = !isEnded && !isLiveNow && Boolean(endMs && endMs < now);
            const isUpcoming = !isEnded && !isLiveNow && !isExpired;
            return {
              ...item,
              sessionState: { isLiveNow, isExpired, isUpcoming, isEnded },
            };
          })
          .filter((item) => {
            const d = item.data || {};
            if (!showAllDates) {
              const startDateKey = String(d.startDateTime || "").slice(0, 10);
              if (startDateKey !== requestedDate) return false;
            }
            if (searchNeedle) {
              const hay = `${d.meetingName || ""} ${d.className || ""} ${d.subjectName || ""} ${(d.coordinatorNames || []).join(" ")}`.toLowerCase();
              if (!hay.includes(searchNeedle)) return false;
            }
            return true;
          });

        return res.json({
          success: true,
          data: filtered,
          scheduledClasses,
          summary: {
            totalClassrooms: filtered.length,
            scheduledCount: scheduledClasses.length,
            liveCount: scheduledClasses.filter((s) => s.sessionState?.isLiveNow).length,
          },
        });
      }

      const query = { school: schoolId(req), resource };
      if (resource === "course") {
        if (req.query.coordinatorId) query["data.coordinatorId"] = req.query.coordinatorId;
        if (req.query.classId) query["data.classId"] = req.query.classId;
        if (req.query.subjectId) query["data.subjectId"] = req.query.subjectId;
        if (req.query.status === "Active" || req.query.status === "Inactive") {
          query.status = req.query.status;
        }
      } else if (resource === "lesson-report") {
        if (req.query.coordinatorId) query["data.coordinatorId"] = req.query.coordinatorId;
        if (req.query.classId) query["data.classId"] = req.query.classId;
        if (req.query.sectionId) query["data.sectionId"] = req.query.sectionId;
        if (req.query.subjectId) query["data.subjectId"] = req.query.subjectId;
      } else if (resource === "live-class") {
        if (req.query.classId) query["data.classId"] = req.query.classId;
      }

      let records = await OnlineClassResource.find(query).sort({ createdAt: -1 }).lean();

      if (resource === "course" && req.query.courseName && String(req.query.courseName).trim()) {
        const needle = String(req.query.courseName).trim().toLowerCase();
        records = records.filter((item) =>
          String(item.data?.courseName || "").toLowerCase().includes(needle)
        );
      }

      if (resource === "lesson-report" && (req.query.startDate || req.query.endDate || req.query.search)) {
        const start = req.query.startDate ? new Date(req.query.startDate) : null;
        const end = req.query.endDate ? new Date(req.query.endDate) : null;
        if (end) end.setHours(23, 59, 59, 999);
        const searchNeedle = String(req.query.search || "").trim().toLowerCase();
        records = records.filter((item) => {
          const data = item.data || {};
          if (start || end) {
            const d = new Date(data.date || item.createdAt);
            if (!Number.isNaN(d.getTime())) {
              if (start && d < start) return false;
              if (end && d > end) return false;
            }
          }
          if (searchNeedle) {
            const hay = `${data.lessonName || ""} ${data.courseName || ""} ${data.subjectName || ""} ${data.coordinatorName || ""} ${data.className || ""}`.toLowerCase();
            if (!hay.includes(searchNeedle)) return false;
          }
          return true;
        });
      }

      if (resource === "live-class" && (req.query.fromDate || req.query.toDate)) {
        const start = req.query.fromDate ? new Date(req.query.fromDate) : null;
        const end = req.query.toDate ? new Date(req.query.toDate) : null;
        if (end) end.setHours(23, 59, 59, 999);
        records = records.filter((item) => {
          const d = new Date(item.data?.startDateTime || item.createdAt);
          if (Number.isNaN(d.getTime())) return true;
          if (start && d < start) return false;
          if (end && d > end) return false;
          return true;
        });
      }

      const summary = {
        totalRecords: records.length,
        active: records.filter((item) => (item.status || item.data?.status || "Active") === "Active").length,
      };

      return res.json({ success: true, data: records, summary });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load online class records", error: error.message });
    }
  },

  create: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid online class resource" });
      }

      if (!req.body || typeof req.body !== "object") {
        return res.status(400).json({ success: false, message: "Online class data is required" });
      }

      let payloadData = req.body;
      let status = req.body.status || "Active";

      if (resource === "course") {
        const normalized = normalizeCoursePayload(req.body);
        if (!normalized.subjectId && !normalized.subjectName) {
          return res.status(400).json({ success: false, message: "Subject is required" });
        }
        if (!normalized.courseName) {
          return res.status(400).json({ success: false, message: "Course Name is required" });
        }
        if (!normalized.classId && !normalized.className) {
          return res.status(400).json({ success: false, message: "For Class is required" });
        }
        if (!normalized.sectionIds.length) {
          return res.status(400).json({ success: false, message: "Please select For Section!" });
        }
        if (!normalized.coordinatorId && !normalized.coordinatorName) {
          return res.status(400).json({ success: false, message: "Course Coordinator is required" });
        }

        payloadData = normalized;
        status = normalized.status;
      } else if (resource === "lesson-report") {
        const normalized = normalizeLessonReportPayload(req.body);
        if (!normalized.lessonName && !normalized.courseName) {
          return res.status(400).json({ success: false, message: "Lesson name or course name is required" });
        }
        payloadData = normalized;
        status = normalized.status;
      } else if (resource === "live-class") {
        const normalized = normalizeLiveClassPayload(req.body);
        if (!normalized.meetingName) {
          return res.status(400).json({ success: false, message: "Meeting Name is required" });
        }
        if (normalized.classType === "External link (Zoom / Google Meet)" && !normalized.meetingLink) {
          return res.status(400).json({ success: false, message: "Meeting Link is required" });
        }
        if (!normalized.startDateTime) {
          return res.status(400).json({ success: false, message: "Meeting Date Time is required" });
        }
        if (!normalized.endDateTime) {
          return res.status(400).json({ success: false, message: "Meeting End Date Time is required" });
        }
        if (new Date(normalized.endDateTime) < new Date(normalized.startDateTime)) {
          return res.status(400).json({ success: false, message: "Meeting End Date Time cannot be before start time" });
        }
        if (!normalized.coordinatorIds.length) {
          return res.status(400).json({ success: false, message: "Meeting Coordinator is required" });
        }
        if (!normalized.classId) {
          return res.status(400).json({ success: false, message: "For Class is required" });
        }
        if (!normalized.subjectId) {
          return res.status(400).json({ success: false, message: "Subject is required" });
        }
        if (!normalized.sectionIds.length) {
          return res.status(400).json({ success: false, message: "Please select For Section!" });
        }

        payloadData = normalized;
        status = normalized.status;
      }

      const record = await OnlineClassResource.create({
        school: schoolId(req),
        resource,
        data: payloadData,
        status,
        createdBy: req.user?.id || req.user?._id || null,
      });

      const messageByResource = {
        course: "Course created successfully",
        "lesson-report": "Lesson report saved successfully",
        "live-class": "Online class scheduled successfully",
      };

      return res.status(201).json({
        success: true,
        data: record,
        message: messageByResource[resource] || "Saved successfully",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to save online class record", error: error.message });
    }
  },

  update: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid online class resource" });
      }

      let updateFields = { data: req.body };
      if (req.body.status !== undefined) {
        updateFields.status = req.body.status;
      }

      if (resource === "course") {
        const existingRecord = await OnlineClassResource.findOne({
          _id: id,
          school: schoolId(req),
          resource: "course",
        }).lean();

        if (!existingRecord) {
          return res.status(404).json({ success: false, message: "Course not found" });
        }

        const merged = { ...(existingRecord.data || {}), ...req.body };
        const normalized = normalizeCoursePayload(merged, existingRecord.data || {});
        if (!normalized.courseName) {
          return res.status(400).json({ success: false, message: "Course Name is required" });
        }

        updateFields = {
          data: normalized,
          status: normalized.status,
        };
      } else if (resource === "lesson-report") {
        const existingRecord = await OnlineClassResource.findOne({
          _id: id,
          school: schoolId(req),
          resource: "lesson-report",
        }).lean();

        if (!existingRecord) {
          return res.status(404).json({ success: false, message: "Lesson report not found" });
        }

        const merged = { ...(existingRecord.data || {}), ...req.body };
        const normalized = normalizeLessonReportPayload(merged, existingRecord.data || {});
        if (!normalized.lessonName && !normalized.courseName) {
          return res.status(400).json({ success: false, message: "Lesson name or course name is required" });
        }

        updateFields = {
          data: normalized,
          status: normalized.status,
        };
      } else if (resource === "live-class") {
        const existingRecord = await OnlineClassResource.findOne({
          _id: id,
          school: schoolId(req),
          resource: "live-class",
        }).lean();

        if (!existingRecord) {
          return res.status(404).json({ success: false, message: "Online class not found" });
        }

        const merged = { ...(existingRecord.data || {}), ...req.body };
        const normalized = normalizeLiveClassPayload(merged, existingRecord.data || {});
        if (!normalized.meetingName) {
          return res.status(400).json({ success: false, message: "Meeting Name is required" });
        }

        updateFields = {
          data: normalized,
          status: normalized.status,
        };
      }

      const record = await OnlineClassResource.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource },
        updateFields,
        { new: true }
      );

      if (!record) {
        return res.status(404).json({ success: false, message: "Record not found" });
      }

      const messageByResource = {
        course: "Course updated successfully",
        "lesson-report": "Lesson report updated successfully",
        "live-class": "Online class updated successfully",
      };

      return res.json({
        success: true,
        data: record,
        message: messageByResource[resource] || "Updated successfully",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update online class record", error: error.message });
    }
  },

  remove: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid online class resource" });
      }

      const deleted = await OnlineClassResource.findOneAndDelete({
        _id: id,
        school: schoolId(req),
        resource,
      });

      if (!deleted) {
        return res.status(404).json({ success: false, message: "Record not found" });
      }

      return res.json({
        success: true,
        data: deleted._id,
        message:
          resource === "course"
            ? "Course deleted successfully"
            : resource === "lesson-report"
              ? "Lesson report deleted successfully"
              : "Deleted successfully",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to delete online class record", error: error.message });
    }
  },
};
