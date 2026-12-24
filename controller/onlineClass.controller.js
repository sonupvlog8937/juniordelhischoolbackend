const OnlineClassResource = require("../model/onlineClassResource.model");
const Class = require("../model/class.model");
const Section = require("../model/section.model");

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

const normalizeLessonReportPayload = (body = {}) => ({
  coordinatorId: body.coordinatorId || "",
  coordinatorName: typeof body.coordinatorName === "string" ? body.coordinatorName.trim() : "",
  date: body.date || new Date().toISOString().split("T")[0],
  classId: body.classId || "",
  className: typeof body.className === "string" ? body.className.trim() : "",
  sectionId: body.sectionId || "",
  sectionName: typeof body.sectionName === "string" ? body.sectionName.trim() : "",
  subjectId: body.subjectId || "",
  subjectName: typeof body.subjectName === "string" ? body.subjectName.trim() : "",
  courseId: body.courseId || "",
  courseName: typeof body.courseName === "string" ? body.courseName.trim() : "",
  lessonName: typeof body.lessonName === "string" ? body.lessonName.trim() : "",
  status: body.status || "Active",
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
        let running = activeLiveClasses.filter((item) => {
          const d = item.data || {};
          if (d.isActive === false) return false;
          const startMs = d.startDateTime ? new Date(d.startDateTime).getTime() : 0;
          const endMs = d.endDateTime ? new Date(d.endDateTime).getTime() : 0;
          return startMs > 0 && endMs > 0 && startMs <= now && endMs >= now;
        });

        const searchNeedle = String(req.query.search || "").trim().toLowerCase();
        if (searchNeedle) {
          running = running.filter((item) => {
            const d = item.data || {};
            return (
              String(d.className || "").toLowerCase().includes(searchNeedle) ||
              String(d.subjectName || "").toLowerCase().includes(searchNeedle) ||
              String(d.meetingName || "").toLowerCase().includes(searchNeedle)
            );
          });
        }

        return res.json({
          success: true,
          data: running,
          summary: {
            liveCount: running.length,
            activeNowCount: running.length,
            updatedAt: new Date().toISOString(),
          },
        });
      }

      if (resource === "my-classrooms") {
        const school = schoolId(req);
        const [classes, sections, activeSessions] = await Promise.all([
          Class.find({ school }).sort({ class_num: 1, class_text: 1 }).lean(),
          Section.find({ school, active: { $ne: false } }).sort({ position: 1, name: 1 }).lean(),
          OnlineClassResource.find({ school, resource: "live-class", status: "Active" }).sort({ createdAt: -1 }).lean(),
        ]);

        const classrooms = [];
        for (const cls of classes) {
          if (sections.length > 0) {
            for (const sec of sections) {
              const title = `${cls.class_text} ${sec.name} Daily Class`;
              const matchingSession = activeSessions.find(
                (s) =>
                  String(s.data?.classId) === String(cls._id) &&
                  Array.isArray(s.data?.sectionIds) &&
                  s.data.sectionIds.some((id) => String(id) === String(sec._id))
              );
              classrooms.push({
                _id: `${cls._id}-${sec._id}`,
                classId: String(cls._id),
                className: cls.class_text,
                sectionId: String(sec._id),
                sectionName: sec.name,
                title,
                activeSession: matchingSession || null,
              });
            }
          } else {
            const title = `${cls.class_text} Daily Class`;
            const matchingSession = activeSessions.find(
              (s) => String(s.data?.classId) === String(cls._id)
            );
            classrooms.push({
              _id: String(cls._id),
              classId: String(cls._id),
              className: cls.class_text,
              sectionId: "",
              sectionName: "",
              title,
              activeSession: matchingSession || null,
            });
          }
        }

        const searchNeedle = String(req.query.search || "").trim().toLowerCase();
        const filtered = searchNeedle
          ? classrooms.filter(
              (c) =>
                c.title.toLowerCase().includes(searchNeedle) ||
                c.className.toLowerCase().includes(searchNeedle)
            )
          : classrooms;

        return res.json({
          success: true,
          data: filtered,
          summary: { totalClassrooms: filtered.length },
        });
      }

      const query = { school: schoolId(req), resource };
      if (resource === "course") {
        if (req.query.coordinatorId) query["data.coordinatorId"] = req.query.coordinatorId;
        if (req.query.classId) query["data.classId"] = req.query.classId;
        if (req.query.subjectId) query["data.subjectId"] = req.query.subjectId;
      } else if (resource === "lesson-report") {
        if (req.query.coordinatorId) query["data.coordinatorId"] = req.query.coordinatorId;
        if (req.query.classId) query["data.classId"] = req.query.classId;
        if (req.query.sectionId) query["data.sectionId"] = req.query.sectionId;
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

      if (resource === "lesson-report" && (req.query.startDate || req.query.endDate)) {
        const start = req.query.startDate ? new Date(req.query.startDate) : null;
        const end = req.query.endDate ? new Date(req.query.endDate) : null;
        if (end) end.setHours(23, 59, 59, 999);
        records = records.filter((item) => {
          const d = new Date(item.data?.date || item.createdAt);
          if (Number.isNaN(d.getTime())) return true;
          if (start && d < start) return false;
          if (end && d > end) return false;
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
        message: resource === "course" ? "Course deleted successfully" : "Deleted successfully",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to delete online class record", error: error.message });
    }
  },
};
