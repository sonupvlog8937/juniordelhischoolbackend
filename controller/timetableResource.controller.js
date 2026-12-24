const TimetableResource = require("../model/timetableResource.model");
const Class = require("../model/class.model");
const Teacher = require("../model/role/teacher.model");
const HumanResource = require("../model/humanResource.model");
const Student = require("../model/role/student.model");

const resources = new Set([
  "configurations",
  "subject-requirements",
  "teacher-workload",
  "generate",
  "view-active-timetable",
]);

const schoolId = (req) => req.user?.schoolId || req.user?.school;

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const VALID_CONFIG_TYPES = new Set(["Default", "Summer", "Winter", "Custom"]);
const DEFAULT_WORKING_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const normalizeConfigurationPayload = (body = {}, existingData = {}) => {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const type = VALID_CONFIG_TYPES.has(body.type) ? body.type : "Default";
  const effectiveFrom = body.effectiveFrom || "";
  const effectiveTo = body.effectiveTo || "";
  const workingDays = Array.isArray(body.workingDays)
    ? body.workingDays.filter((day) => typeof day === "string" && day.trim())
    : existingData.workingDays || DEFAULT_WORKING_DAYS;
  const defaultMaxPeriodsPerDay = Math.max(1, Number(body.defaultMaxPeriodsPerDay ?? existingData.defaultMaxPeriodsPerDay ?? 6) || 6);
  const defaultMaxPeriodsPerWeek = Math.max(1, Number(body.defaultMaxPeriodsPerWeek ?? existingData.defaultMaxPeriodsPerWeek ?? 30) || 30);
  const classes = Array.isArray(body.classes) ? body.classes : existingData.classes || [];
  const periods = Array.isArray(body.periods) ? body.periods : existingData.periods || [];
  const isActive =
    typeof body.isActive === "boolean"
      ? body.isActive
      : typeof existingData.isActive === "boolean"
        ? existingData.isActive
        : true;

  return {
    name,
    type,
    effectiveFrom,
    effectiveTo,
    workingDays,
    defaultMaxPeriodsPerDay,
    defaultMaxPeriodsPerWeek,
    classes,
    periods,
    isActive,
    status: isActive ? "Active" : "Inactive",
  };
};

const normalizeSubjectRequirementsPayload = (body = {}) => {
  const configId = body.configId || "";
  const configName = typeof body.configName === "string" ? body.configName.trim() : "";
  const classId = body.classId || "";
  const className = typeof body.className === "string" ? body.className.trim() : "";
  const sectionId = body.sectionId || "";
  const sectionName = typeof body.sectionName === "string" ? body.sectionName.trim() : "";
  const rawItems = Array.isArray(body.items) ? body.items : [];
  const items = rawItems.map((item) => ({
    subjectId: item.subjectId || "",
    subjectName: typeof item.subjectName === "string" ? item.subjectName.trim() : "",
    subjectType: item.subjectType || "theory",
    periodsPerWeek: Math.max(0, Number(item.periodsPerWeek ?? 0) || 0),
    maxPerDay: Math.max(0, Number(item.maxPerDay ?? 1) || 1),
    allowConsecutive: Boolean(item.allowConsecutive),
  }));

  return {
    configId,
    configName,
    classId,
    className,
    sectionId,
    sectionName,
    items,
    status: body.status || "Active",
  };
};

const normalizeTeacherWorkloadPayload = (body = {}) => {
  const rawItems = Array.isArray(body.items) ? body.items : [];
  const items = rawItems
    .filter((item) => item && (item.teacherId || item.teacherName))
    .map((item) => ({
      teacherId: item.teacherId || "",
      teacherName: typeof item.teacherName === "string" ? item.teacherName.trim() : "",
      username: typeof item.username === "string" ? item.username.trim() : "",
      maxPeriodsPerDay: Math.max(1, Number(item.maxPeriodsPerDay ?? 6) || 6),
      maxPeriodsPerWeek: Math.max(1, Number(item.maxPeriodsPerWeek ?? 30) || 30),
      status: "Configured",
    }));

  return {
    items,
    status: "Active",
  };
};

const buildGeneratedTimetable = async (school, configRecord) => {
  const configData = configRecord.data || {};
  const workingDays =
    Array.isArray(configData.workingDays) && configData.workingDays.length > 0
      ? configData.workingDays
      : DEFAULT_WORKING_DAYS;
  const periodsPerDay = Math.max(1, Number(configData.defaultMaxPeriodsPerDay ?? 6) || 6);

  const [requirements, workloadDoc, classes, legacyTeachers, hrStaff] = await Promise.all([
    TimetableResource.find({ school, resource: "subject-requirements", "data.configId": String(configRecord._id) }).lean(),
    TimetableResource.findOne({ school, resource: "teacher-workload" }).lean(),
    Class.find({ school }).populate("asignSubTeach.subject", "subject_name").populate("asignSubTeach.teacher", "name").lean(),
    Teacher.find({ school }).select("name").lean(),
    HumanResource.find({ school, resource: { $in: ["add-staff", "manage-staff"] }, status: "Active" }).select("data").lean(),
  ]);

  const hrTeachers = hrStaff
    .filter((s) => {
      const role = String(s.data?.staffRole || "").toLowerCase();
      const designation = String(s.data?.designation || "").toLowerCase();
      return role.includes("teacher") || designation.includes("teacher");
    })
    .map((s) => ({ _id: s._id, name: s.data?.name || "Teacher" }));
  const teachers = hrTeachers.length > 0 ? hrTeachers : legacyTeachers;

  const workloadMap = new Map(
    (workloadDoc?.data?.items || []).map((item) => [String(item.teacherId), item])
  );

  const teacherBusy = new Set(); // `${day}-${period}-${teacherId}`
  const teacherDayCount = new Map(); // `${day}-${teacherId}` -> count
  const teacherWeekCount = new Map(); // `${teacherId}` -> count
  const schedule = [];
  let unresolved = 0;

  const reqByClass = new Map(
    requirements.map((reqDoc) => [String(reqDoc.data?.classId), reqDoc.data])
  );

  for (const cls of classes) {
    const classReq = reqByClass.get(String(cls._id));
    const subjectItems = classReq?.items || [];
    const assignments = cls.asignSubTeach || [];

    const subjectTeacherMap = new Map();
    for (const entry of assignments) {
      const sId = String(entry.subject?._id || entry.subject || "");
      const tId = String(entry.teacher?._id || entry.teacher || "");
      const tName = entry.teacher?.name || "";
      if (sId && tId) subjectTeacherMap.set(sId, { teacherId: tId, teacherName: tName });
    }

    const queue = [];
    if (subjectItems.length > 0) {
      for (const item of subjectItems) {
        const count = Math.max(0, Number(item.periodsPerWeek || 0));
        const mapped = subjectTeacherMap.get(String(item.subjectId)) || {
          teacherId: teachers[0]?._id ? String(teachers[0]._id) : "",
          teacherName: teachers[0]?.name || "Unassigned",
        };
        for (let i = 0; i < count; i += 1) {
          queue.push({
            subjectId: item.subjectId,
            subjectName: item.subjectName || "Subject",
            teacherId: mapped.teacherId,
            teacherName: mapped.teacherName,
          });
        }
      }
    } else if (assignments.length > 0) {
      for (const entry of assignments) {
        queue.push({
          subjectId: String(entry.subject?._id || entry.subject || ""),
          subjectName: entry.subject?.subject_name || "Subject",
          teacherId: String(entry.teacher?._id || entry.teacher || ""),
          teacherName: entry.teacher?.name || "Unassigned",
        });
      }
    }

    const classSlots = [];
    let qIdx = 0;
    for (const day of workingDays) {
      for (let period = 1; period <= periodsPerDay; period += 1) {
        if (qIdx >= queue.length) break;
        const item = queue[qIdx];
        const tId = item.teacherId;
        const wl = workloadMap.get(tId);
        const maxDay = Number(wl?.maxPeriodsPerDay ?? configData.defaultMaxPeriodsPerDay ?? 6);
        const maxWeek = Number(wl?.maxPeriodsPerWeek ?? configData.defaultMaxPeriodsPerWeek ?? 30);

        const busyKey = `${day}-${period}-${tId}`;
        const dayKey = `${day}-${tId}`;
        const curDay = teacherDayCount.get(dayKey) || 0;
        const curWeek = teacherWeekCount.get(tId) || 0;

        if (tId && (teacherBusy.has(busyKey) || curDay >= maxDay || curWeek >= maxWeek)) {
          unresolved += 1;
          qIdx += 1;
          continue;
        }

        if (tId) {
          teacherBusy.add(busyKey);
          teacherDayCount.set(dayKey, curDay + 1);
          teacherWeekCount.set(tId, curWeek + 1);
        }

        classSlots.push({
          day,
          period,
          className: cls.class_text,
          subjectName: item.subjectName,
          teacherName: item.teacherName,
        });
        qIdx += 1;
      }
    }

    if (qIdx < queue.length) {
      unresolved += queue.length - qIdx;
    }

    schedule.push({
      classId: String(cls._id),
      className: cls.class_text,
      slots: classSlots,
    });
  }

  return {
    name: `${configData.name || "Timetable"} - ${new Date().toLocaleDateString("en-IN")}`,
    configId: String(configRecord._id),
    configName: configData.name || "Default",
    method: "Auto",
    isActive: true,
    unresolved,
    schedule,
    status: "Active",
  };
};

module.exports = {
  list: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid timetable resource" });
      }

      const query = { school: schoolId(req), resource };
      if (resource === "subject-requirements") {
        if (req.query.configId) query["data.configId"] = req.query.configId;
        if (req.query.classId) query["data.classId"] = req.query.classId;
        if (req.query.sectionId) query["data.sectionId"] = req.query.sectionId;
      }

      const records = await TimetableResource.find(query).sort({ createdAt: -1 }).lean();
      const summary = {
        totalRecords: records.length,
        active: records.filter((item) => item.status === "Active").length,
        pending: records.filter((item) => item.status === "Pending").length,
      };

      return res.json({ success: true, data: records, summary });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load timetable records", error: error.message });
    }
  },

  create: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid timetable resource" });
      }

      if (!req.body || typeof req.body !== "object") {
        return res.status(400).json({ success: false, message: "Timetable data is required" });
      }

      let payloadData = req.body;
      let status = req.body.status || "Active";

      if (resource === "configurations") {
        const normalized = normalizeConfigurationPayload(req.body);
        if (!normalized.name) {
          return res.status(400).json({ success: false, message: "Configuration name is required" });
        }
        if (normalized.effectiveFrom && normalized.effectiveTo && new Date(normalized.effectiveTo) < new Date(normalized.effectiveFrom)) {
          return res.status(400).json({ success: false, message: "Effective To date cannot be before Effective From date" });
        }

        const duplicate = await TimetableResource.findOne({
          school: schoolId(req),
          resource: "configurations",
          "data.name": { $regex: `^${escapeRegex(normalized.name)}$`, $options: "i" },
        }).lean();

        if (duplicate) {
          return res.status(409).json({ success: false, message: "A configuration with this name already exists" });
        }

        payloadData = normalized;
        status = normalized.status;
      } else if (resource === "subject-requirements") {
        const normalized = normalizeSubjectRequirementsPayload(req.body);
        if (!normalized.configId) {
          return res.status(400).json({ success: false, message: "Timetable config is required" });
        }
        if (!normalized.classId) {
          return res.status(400).json({ success: false, message: "Class is required" });
        }

        const existing = await TimetableResource.findOneAndUpdate(
          {
            school: schoolId(req),
            resource: "subject-requirements",
            "data.configId": normalized.configId,
            "data.classId": normalized.classId,
            "data.sectionId": normalized.sectionId || "",
          },
          {
            data: normalized,
            status: normalized.status,
          },
          { new: true }
        );

        if (existing) {
          return res.json({
            success: true,
            data: existing,
            message: "Subject period requirements updated successfully",
          });
        }

        payloadData = normalized;
        status = normalized.status;
      } else if (resource === "teacher-workload") {
        const normalized = normalizeTeacherWorkloadPayload(req.body);
        const existing = await TimetableResource.findOneAndUpdate(
          {
            school: schoolId(req),
            resource: "teacher-workload",
          },
          {
            data: normalized,
            status: normalized.status,
          },
          { new: true }
        );

        if (existing) {
          return res.json({
            success: true,
            data: existing,
            message: "Teacher workload saved successfully",
          });
        }

        payloadData = normalized;
        status = normalized.status;
      } else if (resource === "generate") {
        const configId = req.body.configId;
        if (!configId) {
          return res.status(400).json({ success: false, message: "Timetable configuration is required" });
        }

        const configRecord = await TimetableResource.findOne({
          _id: configId,
          school: schoolId(req),
          resource: "configurations",
        }).lean();

        if (!configRecord) {
          return res.status(404).json({ success: false, message: "Timetable configuration not found" });
        }

        payloadData = await buildGeneratedTimetable(schoolId(req), configRecord);
        status = "Active";
      }

      const record = await TimetableResource.create({
        school: schoolId(req),
        resource,
        data: payloadData,
        status,
        createdBy: req.user?.id,
      });

      const messageByResource = {
        configurations: "Configuration created successfully",
        "subject-requirements": "Subject period requirements saved successfully",
        "teacher-workload": "Teacher workload saved successfully",
        generate: "Timetable generated successfully",
      };

      return res.status(201).json({
        success: true,
        data: record,
        message: messageByResource[resource] || "Timetable record created",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to create timetable record", error: error.message });
    }
  },

  update: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid timetable resource" });
      }

      if (!req.body || typeof req.body !== "object") {
        return res.status(400).json({ success: false, message: "Timetable data is required" });
      }

      let updateFields = { data: req.body };
      if (req.body.status !== undefined) {
        updateFields.status = req.body.status;
      }

      if (resource === "configurations") {
        const existingRecord = await TimetableResource.findOne({
          _id: id,
          school: schoolId(req),
          resource: "configurations",
        }).lean();

        if (!existingRecord) {
          return res.status(404).json({ success: false, message: "Configuration not found" });
        }

        const mergedBody = { ...(existingRecord.data || {}), ...req.body };
        const normalized = normalizeConfigurationPayload(mergedBody, existingRecord.data || {});
        if (!normalized.name) {
          return res.status(400).json({ success: false, message: "Configuration name is required" });
        }
        if (normalized.effectiveFrom && normalized.effectiveTo && new Date(normalized.effectiveTo) < new Date(normalized.effectiveFrom)) {
          return res.status(400).json({ success: false, message: "Effective To date cannot be before Effective From date" });
        }

        const duplicate = await TimetableResource.findOne({
          _id: { $ne: id },
          school: schoolId(req),
          resource: "configurations",
          "data.name": { $regex: `^${escapeRegex(normalized.name)}$`, $options: "i" },
        }).lean();

        if (duplicate) {
          return res.status(409).json({ success: false, message: "A configuration with this name already exists" });
        }

        updateFields = {
          data: normalized,
          status: normalized.status,
        };
      } else if (resource === "generate") {
        const existingRecord = await TimetableResource.findOne({
          _id: id,
          school: schoolId(req),
          resource: "generate",
        }).lean();

        if (!existingRecord) {
          return res.status(404).json({ success: false, message: "Generated timetable not found" });
        }

        const nextActive =
          typeof req.body.isActive === "boolean"
            ? req.body.isActive
            : existingRecord.data?.isActive !== false;

        updateFields = {
          data: {
            ...(existingRecord.data || {}),
            ...req.body,
            isActive: nextActive,
            status: nextActive ? "Active" : "Inactive",
          },
          status: nextActive ? "Active" : "Inactive",
        };
      }

      const record = await TimetableResource.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource },
        updateFields,
        { new: true }
      );

      if (!record) {
        return res.status(404).json({ success: false, message: "Timetable record not found" });
      }

      const messageByResource = {
        configurations: "Configuration updated successfully",
        generate: "Generated timetable updated successfully",
      };

      return res.json({
        success: true,
        data: record,
        message: messageByResource[resource] || "Timetable record updated",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update timetable record", error: error.message });
    }
  },

  // Timetable conflict check (grs timetable-gen validation):
  // GET /conflicts?className=&teacherName=&day=&period= — scans active timetables
  conflicts: async (req, res) => {
    try {
      const { className, teacherName, day, period } = req.query;
      const records = await TimetableResource.find({ school: schoolId(req), resource: "view-active-timetable", status: "Active" }).lean();

      const pick = (obj, keys) => {
        for (const k of keys) { const v = obj?.[k]; if (v !== undefined && v !== null && v !== "") return String(v).toLowerCase(); }
        return "";
      };
      const DAY_KEYS = ["day", "dayName", "dayOfWeek"];
      const PERIOD_KEYS = ["period", "periodNumber", "periodNo", "slot", "timeSlot"];
      const CLASS_KEYS = ["className", "class", "classText", "grade"];
      const SECTION_KEYS = ["section", "sectionName"];
      const TEACHER_KEYS = ["teacherName", "teacher", "teacherId", "faculty"];
      const SUBJECT_KEYS = ["subject", "subjectName"];

      const want = {
        className: String(className || "").toLowerCase(),
        section: String(req.query.section || "").toLowerCase(),
        teacherName: String(teacherName || "").toLowerCase(),
        day: String(day || "").toLowerCase(),
        period: String(period || "").toLowerCase(),
      };

      const conflicts = [];
      const walk = (node, path) => {
        if (!node) return;
        if (Array.isArray(node)) { node.forEach((item, i) => walk(item, `${path}[${i}]`)); return; }
        if (typeof node !== "object") return;
        const eDay = pick(node, DAY_KEYS);
        const ePeriod = pick(node, PERIOD_KEYS);
        if (eDay && ePeriod && want.day && want.period && eDay === want.day && ePeriod === want.period) {
          const eClass = pick(node, CLASS_KEYS);
          const eSection = pick(node, SECTION_KEYS);
          const eTeacher = pick(node, TEACHER_KEYS);
          const eSubject = pick(node, SUBJECT_KEYS);
          const classHit = want.className && (eClass.includes(want.className) || want.className.includes(eClass));
          const sectionHit = !want.section || !eSection || eSection === want.section;
          const teacherHit = want.teacherName && (eTeacher.includes(want.teacherName) || want.teacherName.includes(eTeacher));
          if ((classHit && sectionHit) || teacherHit) {
            conflicts.push({ path, className: eClass, section: eSection, teacherName: eTeacher, subject: eSubject, day: eDay, period: ePeriod });
          }
        }
        Object.values(node).forEach((v) => { if (v && typeof v === "object") walk(v, path); });
      };
      records.forEach((rec) => walk(rec.data, "data"));

      return res.json({ success: true, data: { conflicts, checked: { ...want }, timetableRecords: records.length } });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to check conflicts", error: error.message });
    }
  },

  remove: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid timetable resource" });
      }

      const record = await TimetableResource.findOneAndDelete({ _id: id, school: schoolId(req), resource });
      if (!record) {
        return res.status(404).json({ success: false, message: "Timetable record not found" });
      }

      return res.json({ success: true, data: record._id });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to remove timetable record", error: error.message });
    }
  },

  getActiveTimetable: async (req, res) => {
    try {
      const { classId = "", sectionId = "" } = req.query;
      if (!classId) {
        return res.status(400).json({ success: false, message: "Class is required" });
      }

      const school = schoolId(req);
      if (req.user.role === "STUDENT") {
        const student = await Student.findOne({ _id: req.user.id, school }).select("student_class").lean();
        if (!student?.student_class || String(student.student_class) !== String(classId)) {
          return res.status(403).json({ success: false, message: "Students can view timetable only for their assigned class." });
        }
      }
      const [configs, generatedList, manualActiveList] = await Promise.all([
        TimetableResource.find({ school, resource: "configurations", status: "Active" }).sort({ createdAt: -1 }).lean(),
        TimetableResource.find({ school, resource: "generate", status: "Active" }).sort({ createdAt: -1 }).lean(),
        TimetableResource.find({ school, resource: "view-active-timetable", status: "Active" }).sort({ createdAt: -1 }).lean(),
      ]);

      const matchingConfig = configs.find((cfg) => {
        const cfgClasses = cfg.data?.classes;
        if (!Array.isArray(cfgClasses) || cfgClasses.length === 0) return true;
        return cfgClasses.some((c) => String(c) === String(classId));
      });

      if (!matchingConfig) {
        return res.json({
          success: true,
          data: {
            found: false,
            message: "No timetable configuration found for this class in this session.",
            workingDays: [],
            periodsCount: 0,
            slots: [],
          },
        });
      }

      const workingDays =
        Array.isArray(matchingConfig.data?.workingDays) && matchingConfig.data.workingDays.length > 0
          ? matchingConfig.data.workingDays
          : DEFAULT_WORKING_DAYS;
      const periodsCount = Math.max(1, Number(matchingConfig.data?.defaultMaxPeriodsPerDay ?? 6) || 6);

      let slots = [];
      const matchingGenerated =
        generatedList.find((g) => String(g.data?.configId || "") === String(matchingConfig._id)) ||
        generatedList[0];

      if (matchingGenerated?.data?.schedule) {
        const classSchedule = matchingGenerated.data.schedule.find(
          (item) => String(item.classId) === String(classId)
        );
        if (classSchedule?.slots) {
          slots = classSchedule.slots;
        }
      }

      if (slots.length === 0 && manualActiveList.length > 0) {
        slots = manualActiveList
          .filter((item) => {
            const d = item.data || {};
            const classMatch = !d.classId || String(d.classId) === String(classId);
            const sectionMatch = !sectionId || !d.sectionId || String(d.sectionId) === String(sectionId);
            return classMatch && sectionMatch;
          })
          .map((item) => item.data || {});
      }

      return res.json({
        success: true,
        data: {
          found: true,
          configName: matchingConfig.data?.name || "Default",
          workingDays,
          periodsCount,
          slots,
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load active timetable", error: error.message });
    }
  },
};
