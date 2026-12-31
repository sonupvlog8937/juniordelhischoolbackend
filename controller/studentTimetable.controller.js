const mongoose = require("mongoose");
const Class = require("../model/class.model");
const Period = require("../model/period.model");
const Section = require("../model/section.model");
const Subject = require("../model/subject.model");
const Teacher = require("../model/role/teacher.model");
const Student = require("../model/role/student.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const ClassTeacher = require("../model/classTeacher.model");
const TimetableResource = require("../model/timetableResource.model");
const StudentTimetable = require("../model/studentTimetable.model");

const DEFAULT_WORKING_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const schoolId = (req) => req.user?.schoolId || req.user?.school;
const classSectionLabel = (className, sectionName) => {
  const cleanClassName = String(className || "").trim();
  const cleanSectionName = String(sectionName || "").trim();
  if (!cleanSectionName || cleanClassName.toLowerCase().endsWith(cleanSectionName.toLowerCase())) {
    return cleanClassName;
  }
  return `${cleanClassName} ${cleanSectionName}`;
};

const getWorkingDays = async (school) => {
  const config = await TimetableResource.findOne({
    school,
    resource: "configurations",
    status: "Active",
  }).sort({ createdAt: -1 }).lean();
  const configuredDays = config?.data?.workingDays;
  return Array.isArray(configuredDays) && configuredDays.length > 0
    ? configuredDays
    : DEFAULT_WORKING_DAYS;
};

const populateSlot = (query) => query
  .populate("period", "period startTime endTime")
  .populate("subject", "subject_name")
  .populate("teacher", "name");

const validateReferences = async ({ school, classId, sectionId, periodId, subjectId, teacherId }) => {
  const classRecord = await Class.findOne({ _id: classId, school }).select("_id section").lean();
  if (!classRecord) return "Select a valid class";
  const effectiveSectionId = sectionId || classRecord.section;
  const [section, period, subject, teacher] = await Promise.all([
    effectiveSectionId ? Section.findOne({ _id: effectiveSectionId, school }).select("_id").lean() : null,
    Period.findOne({ _id: periodId, school, status: "Active" }).select("_id").lean(),
    Subject.findOne({ _id: subjectId, school, active: { $ne: false } }).select("_id").lean(),
    Teacher.findOne({ _id: teacherId, school }).select("_id").lean(),
  ]);
  if (classRecord.section && String(classRecord.section) !== String(effectiveSectionId)) return "Select a valid class and section";
  if (effectiveSectionId && !section) return "Selected section was not found";
  if (!period) return "Select a valid active period";
  if (!subject) return "Select a valid subject";
  if (!teacher) return "Select a valid teacher";
  return { sectionId: effectiveSectionId ? String(effectiveSectionId) : null };
};

module.exports = {
  options: async (req, res) => {
    try {
      const school = schoolId(req);
      const [classes, sections, periods, subjects, teachers, days] = await Promise.all([
        Class.find({ school, active: { $ne: false } })
          .populate({ path: "section", select: "name", match: { active: { $ne: false } } })
          .sort({ class_num: 1, class_text: 1 })
          .lean(),
        Section.find({ school, active: { $ne: false } }).sort({ position: 1, name: 1 }).lean(),
        Period.find({ school, status: "Active" }).sort({ createdAt: 1 }).lean(),
        Subject.find({ school, active: { $ne: false } }).sort({ subject_name: 1 }).lean(),
        Teacher.find({ school }).select("name").sort({ name: 1 }).lean(),
        getWorkingDays(school),
      ]);
      const classSections = classes.flatMap((item) => {
        const availableSections = item.section ? [item.section] : sections;
        const classSectionItems = availableSections.length > 0 ? availableSections : [null];
        return classSectionItems.map((section) => ({
          classId: item._id,
          className: item.class_text,
          sectionId: section?._id || null,
          sectionName: section?.name || "",
          label: classSectionLabel(item.class_text, section?.name),
        }));
      });
      return res.json({
        success: true,
        data: { classSections, periods, subjects, teachers, days },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load student timetable options", error: error.message });
    }
  },

  getSchedule: async (req, res) => {
    try {
      const school = schoolId(req);
      const { classId } = req.params;
      const classRecord = await Class.findOne({ _id: classId, school })
        .populate({ path: "section", select: "name", match: { active: { $ne: false } } })
        .lean();
      if (!classRecord) return res.status(404).json({ success: false, message: "Class was not found" });

      const requestedSection = req.query.sectionId || classRecord.section?._id || null;
      if (classRecord.section && String(requestedSection) !== String(classRecord.section._id)) {
        return res.status(400).json({ success: false, message: "The section does not belong to this class" });
      }
      const sectionRecord = requestedSection
        ? await Section.findOne({ _id: requestedSection, school }).select("name").lean()
        : null;
      if (requestedSection && !sectionRecord) {
        return res.status(404).json({ success: false, message: "Section was not found" });
      }

      const [periods, days, slots] = await Promise.all([
        Period.find({ school, status: "Active" }).sort({ createdAt: 1 }).lean(),
        getWorkingDays(school),
        populateSlot(StudentTimetable.find({
          school,
          class: classRecord._id,
          section: requestedSection,
        })).lean(),
      ]);
      return res.json({
        success: true,
        data: {
          class: {
            _id: classRecord._id,
            class_text: classRecord.class_text,
            label: classSectionLabel(classRecord.class_text, sectionRecord?.name),
          },
          section: sectionRecord,
          periods,
          days,
          slots,
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load student timetable", error: error.message });
    }
  },

  getTeacherSchedule: async (req, res) => {
    try {
      const school = schoolId(req);
      const teacher = await Teacher.findOne({ _id: req.params.teacherId, school })
        .select("name")
        .lean();
      if (!teacher) return res.status(404).json({ success: false, message: "Teacher was not found" });

      const [periods, days, savedSlots, generatedTimetable] = await Promise.all([
        Period.find({ school, status: "Active" }).sort({ createdAt: 1 }).lean(),
        getWorkingDays(school),
        StudentTimetable.find({ school, teacher: teacher._id })
          .populate("period", "period startTime endTime")
          .populate("subject", "subject_name")
          .populate("class", "class_text")
          .populate("section", "name")
          .sort({ day: 1 })
          .lean(),
        TimetableResource.findOne({ school, resource: "generate", status: "Active" })
          .sort({ createdAt: -1 })
          .lean(),
      ]);
      const teacherNameKey = String(teacher.name || "").trim().toLowerCase();
      const generatedSlots = (generatedTimetable?.data?.schedule || []).flatMap((classSchedule) =>
        (classSchedule.slots || [])
          .filter((slot) => String(slot.teacherName || "").trim().toLowerCase() === teacherNameKey)
          .map((slot) => {
            const period = periods[Number(slot.period) - 1];
            if (!period) return null;
            return {
              _id: `${classSchedule.classId}-${slot.day}-${slot.period}`,
              day: slot.day,
              period,
              subject: { subject_name: slot.subjectName || "-" },
              class: { class_text: slot.className || classSchedule.className || "" },
              section: null,
            };
          })
          .filter(Boolean)
      );
      const savedCells = new Set(savedSlots.map((slot) => `${String(slot.period?._id || slot.period)}-${String(slot.day).toLowerCase()}`));
      const slots = [
        ...savedSlots,
        ...generatedSlots.filter((slot) => !savedCells.has(`${String(slot.period._id)}-${String(slot.day).toLowerCase()}`)),
      ];
      return res.json({
        success: true,
        data: { teacher, periods, days, slots },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load teacher timetable", error: error.message });
    }
  },

  createSlot: async (req, res) => {
    try {
      const school = schoolId(req);
      const { classId, sectionId, periodId, day, subjectId, teacherId } = req.body;
      if (![classId, periodId, day, subjectId, teacherId].every(Boolean)) {
        return res.status(400).json({ success: false, message: "Class, period, day, subject, and teacher are required" });
      }
      const references = await validateReferences({ school, classId, sectionId, periodId, subjectId, teacherId });
      if (typeof references === "string") return res.status(400).json({ success: false, message: references });

      const days = await getWorkingDays(school);
      const selectedDay = days.find((item) => item.toLowerCase() === String(day).toLowerCase());
      if (!selectedDay) return res.status(400).json({ success: false, message: "Select a valid school day" });

      const slot = await populateSlot(StudentTimetable.findOneAndUpdate(
        { school, class: classId, section: references.sectionId, period: periodId, day: selectedDay },
        { $set: { subject: subjectId, teacher: teacherId, section: references.sectionId } },
        { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
      ));
      return res.status(201).json({ success: true, data: slot, message: "Timetable entry saved" });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to save timetable entry", error: error.message });
    }
  },

  updateSlot: async (req, res) => {
    try {
      const school = schoolId(req);
      const existing = await StudentTimetable.findOne({ _id: req.params.id, school }).lean();
      if (!existing) return res.status(404).json({ success: false, message: "Timetable entry not found" });

      const { subjectId, teacherId } = req.body;
      if (!subjectId || !teacherId) {
        return res.status(400).json({ success: false, message: "Subject and teacher are required" });
      }
      const references = await validateReferences({
        school,
        classId: existing.class,
        sectionId: existing.section,
        periodId: existing.period,
        subjectId,
        teacherId,
      });
      if (typeof references === "string") return res.status(400).json({ success: false, message: references });

      const slot = await populateSlot(StudentTimetable.findOneAndUpdate(
        { _id: existing._id, school },
        { $set: { subject: subjectId, teacher: teacherId } },
        { new: true, runValidators: true }
      ));
      return res.json({ success: true, data: slot, message: "Timetable entry updated" });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update timetable entry", error: error.message });
    }
  },

  deleteSlot: async (req, res) => {
    try {
      const slot = await StudentTimetable.findOneAndDelete({
        _id: req.params.id,
        school: schoolId(req),
      });
      if (!slot) return res.status(404).json({ success: false, message: "Timetable entry not found" });
      return res.json({ success: true, message: "Timetable entry removed" });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to remove timetable entry", error: error.message });
    }
  },

  getMyTimetable: async (req, res) => {
    try {
      const school = schoolId(req);
      if (!school) {
        return res.status(401).json({ success: false, message: "School context missing" });
      }
      const isValidId = (val) => mongoose.Types.ObjectId.isValid(String(val || ""));
      const roleUpper = String(req.user?.portalRole || req.user?.role || "").trim().toUpperCase();
      const isParent = roleUpper === "PARENT";

      const candidateIds = new Set();
      [
        req.user?.studentId,
        req.user?.id,
        req.user?._id,
        ...(Array.isArray(req.rbac?.scope?.studentIds) ? req.rbac.scope.studentIds : []),
      ].forEach((val) => {
        if (isValidId(val)) candidateIds.add(String(val));
      });
      const oidList = [...candidateIds].map((id) => new mongoose.Types.ObjectId(id));
      const userAdmissionNo = String(req.user?.admissionNo || "").trim();
      const userEmail = String(req.user?.email || "").trim().toLowerCase();
      const escapedEmail = userEmail ? userEmail.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : "";

      const admissionOr = [];
      if (isParent && isValidId(req.user?.id)) admissionOr.push({ parentUser: req.user.id });
      if (!isParent && isValidId(req.user?.id)) admissionOr.push({ studentUser: req.user.id });
      if (oidList.length > 0) admissionOr.push({ _id: { $in: oidList } });
      if (userAdmissionNo) admissionOr.push({ admissionNo: userAdmissionNo });
      if (escapedEmail) admissionOr.push({ email: new RegExp(`^${escapedEmail}$`, "i") });

      const studentOr = [];
      if (!isParent && oidList.length > 0) studentOr.push({ _id: { $in: oidList } });
      if (!isParent && escapedEmail) studentOr.push({ email: new RegExp(`^${escapedEmail}$`, "i") });

      const [initialAdmission, studentDoc] = await Promise.all([
        admissionOr.length > 0
          ? StudentAdmission.findOne({ school, $or: admissionOr })
              .populate("class", "class_text class_num")
              .lean()
          : Promise.resolve(null),
        studentOr.length > 0
          ? Student.findOne({ school, $or: studentOr })
              .populate("student_class", "class_text class_num")
              .lean()
          : Promise.resolve(null),
      ]);

      let admissionDoc = initialAdmission;
      if (!admissionDoc && studentDoc) {
        const fallbackOr = [];
        if (studentDoc.email) {
          const esc = String(studentDoc.email).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          fallbackOr.push({ email: new RegExp(`^${esc}$`, "i") });
        }
        if (studentDoc.roll_number) {
          fallbackOr.push({ rollNumber: String(studentDoc.roll_number).trim() });
        }
        if (fallbackOr.length > 0) {
          admissionDoc = await StudentAdmission.findOne({ school, $or: fallbackOr })
            .populate("class", "class_text class_num")
            .lean();
        }
      }

      const classId =
        admissionDoc?.class?._id ||
        admissionDoc?.class ||
        studentDoc?.student_class?._id ||
        studentDoc?.student_class ||
        null;
      const className = String(
        admissionDoc?.class?.class_text ||
        studentDoc?.student_class?.class_text ||
        ""
      ).trim();

      let sectionId = isValidId(admissionDoc?.section) ? String(admissionDoc.section) : null;
      let sectionName = "";
      if (!sectionId && admissionDoc?.section) {
        const rawSec = String(admissionDoc.section).trim();
        sectionName = rawSec;
        if (rawSec) {
          const esc = rawSec.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          const secDoc = await Section.findOne({ school, name: new RegExp(`^${esc}$`, "i") })
            .select("_id name")
            .lean();
          if (secDoc?._id) {
            sectionId = String(secDoc._id);
            sectionName = secDoc.name || rawSec;
          }
        }
      } else if (sectionId) {
        const secDoc = await Section.findOne({ _id: sectionId, school }).select("name").lean();
        if (secDoc?.name) sectionName = secDoc.name;
      }

      const studentProfile = {
        id: String(admissionDoc?._id || studentDoc?._id || ""),
        name: admissionDoc
          ? [admissionDoc.firstName, admissionDoc.lastName].filter(Boolean).join(" ").trim()
          : String(studentDoc?.name || req.user?.name || req.user?.owner_name || "Student").trim(),
        admissionNo: String(admissionDoc?.admissionNo || "").trim(),
        rollNumber: String(admissionDoc?.rollNumber || studentDoc?.roll_number || "").trim(),
        className,
        section: sectionName || String(admissionDoc?.section || "").trim(),
        photo: admissionDoc?.photo || admissionDoc?.studentImage || studentDoc?.student_image || "",
      };

      const todayDayName = new Date().toLocaleDateString("en-US", { weekday: "long" });

      if (!classId) {
        return res.json({
          success: true,
          data: {
            student: studentProfile,
            classTeacher: "",
            configName: "",
            workingDays: DEFAULT_WORKING_DAYS,
            periods: [],
            slots: [],
            subjects: [],
            summary: {
              totalWeeklyPeriods: 0,
              todayDayName,
              todayPeriods: 0,
              uniqueSubjects: 0,
              workingDaysCount: 0,
            },
          },
        });
      }

      const manualQuery = { school, class: classId };
      if (sectionId) {
        manualQuery.$or = [{ section: sectionId }, { section: null }, { section: { $exists: false } }];
      }

      const ctQuery = { school, class: classId, status: { $ne: "Inactive" } };
      if (sectionId) {
        ctQuery.$or = [{ sections: sectionId }, { sections: { $size: 0 } }, { sections: { $exists: false } }];
      }

      const [periodDocs, resources, manualSlots, classTeacherDoc] = await Promise.all([
        Period.find({ school, status: "Active" }).sort({ createdAt: 1 }).lean(),
        TimetableResource.find({
          school,
          resource: { $in: ["configurations", "generate", "view-active-timetable"] },
          status: "Active",
        })
          .sort({ createdAt: -1 })
          .lean(),
        populateSlot(StudentTimetable.find(manualQuery)).lean(),
        ClassTeacher.findOne(ctQuery).populate("teacher", "name").lean(),
      ]);

      const configs = resources.filter((r) => r.resource === "configurations");
      const generatedList = resources.filter((r) => r.resource === "generate");
      const manualActiveList = resources.filter((r) => r.resource === "view-active-timetable");

      const matchingConfig = configs.find((cfg) => {
        const cfgClasses = cfg.data?.classes;
        if (!Array.isArray(cfgClasses) || cfgClasses.length === 0) return true;
        return cfgClasses.some((c) => String(c) === String(classId));
      }) || configs[0] || null;

      const workingDays =
        Array.isArray(matchingConfig?.data?.workingDays) && matchingConfig.data.workingDays.length > 0
          ? matchingConfig.data.workingDays
          : DEFAULT_WORKING_DAYS;
      const configName = String(matchingConfig?.data?.name || "").trim();

      // Build canonical periods array
      const canonicalPeriods = [];
      const periodIndexById = new Map();

      if (periodDocs.length > 0) {
        periodDocs.forEach((p, idx) => {
          const order = idx + 1;
          const label = String(p.period || `Period ${order}`).trim();
          const isBreak = /break|recess|lunch|assembly/i.test(label);
          periodIndexById.set(String(p._id), order);
          canonicalPeriods.push({
            id: String(p._id),
            order,
            label,
            startTime: String(p.startTime || "").trim(),
            endTime: String(p.endTime || "").trim(),
            isBreak,
          });
        });
      } else if (Array.isArray(matchingConfig?.data?.periods) && matchingConfig.data.periods.length > 0) {
        matchingConfig.data.periods.forEach((p, idx) => {
          const order = Number(p.order || p.periodNumber) || idx + 1;
          const label = String(p.label || p.name || p.period || `Period ${order}`).trim();
          const isBreak = Boolean(p.isBreak) || /break|recess|lunch|assembly/i.test(label);
          canonicalPeriods.push({
            id: String(p._id || `p-${order}`),
            order,
            label,
            startTime: String(p.startTime || "").trim(),
            endTime: String(p.endTime || "").trim(),
            isBreak,
          });
        });
      }

      const periodByOrder = new Map(canonicalPeriods.map((p) => [p.order, p]));
      const occupiedCells = new Set();
      const normalizedSlots = [];

      const canonicalDay = (rawDay) => {
        const lower = String(rawDay || "").trim().toLowerCase();
        const found = workingDays.find(
          (d) => d.toLowerCase() === lower || d.toLowerCase().slice(0, 3) === lower.slice(0, 3)
        );
        return found || String(rawDay || "").trim();
      };

      const pushSlot = (slotObj) => {
        const dayKey = String(slotObj.day || "").trim().toLowerCase();
        const cellKey = `${dayKey}||${slotObj.periodNumber}`;
        if (!dayKey || !slotObj.periodNumber || occupiedCells.has(cellKey)) return;
        occupiedCells.add(cellKey);
        normalizedSlots.push(slotObj);
      };

      // 1. Primary source: StudentTimetable manual entries
      manualSlots.forEach((s) => {
        const pId = String(s.period?._id || s.period || "");
        const order = periodIndexById.get(pId) || normalizedSlots.length + 1;
        const day = canonicalDay(s.day);
        pushSlot({
          id: String(s._id),
          day,
          periodId: pId,
          periodNumber: order,
          periodLabel: String(s.period?.period || `Period ${order}`).trim(),
          startTime: String(s.period?.startTime || "").trim(),
          endTime: String(s.period?.endTime || "").trim(),
          subject: String(s.subject?.subject_name || "Subject").trim(),
          teacher: String(s.teacher?.name || "").trim(),
          room: "",
          type: "class",
          source: "manual",
        });
      });

      // 2. Secondary source: Generated TimetableResource
      const matchingGenerated =
        (matchingConfig && generatedList.find((g) => String(g.data?.configId || "") === String(matchingConfig._id))) ||
        generatedList[0] ||
        null;

      if (Array.isArray(matchingGenerated?.data?.schedule)) {
        const classSchedule = matchingGenerated.data.schedule.find(
          (item) =>
            String(item.classId || "") === String(classId) ||
            (className && String(item.className || "").trim().toLowerCase() === className.toLowerCase())
        );
        (classSchedule?.slots || []).forEach((s, idx) => {
          const pNum = Number(s.period || s.periodNumber) || 0;
          if (!pNum) return;
          const pMeta = periodByOrder.get(pNum);
          const day = canonicalDay(s.day);
          pushSlot({
            id: `gen-${day}-${pNum}-${idx}`,
            day,
            periodId: pMeta?.id || `p-${pNum}`,
            periodNumber: pNum,
            periodLabel: pMeta?.label || `Period ${pNum}`,
            startTime: String(s.startTime || pMeta?.startTime || "").trim(),
            endTime: String(s.endTime || pMeta?.endTime || "").trim(),
            subject: String(s.subjectName || s.subject || "Subject").trim(),
            teacher: String(s.teacherName || s.teacher || "").trim(),
            room: String(s.room || s.roomNo || "").trim(),
            type: String(s.type || s.subjectType || "class").trim(),
            source: "generated",
          });
        });
      }

      // 3. Tertiary source: view-active-timetable entries
      manualActiveList.forEach((rec, idx) => {
        const d = rec.data || {};
        const classMatch =
          (!d.classId && !d.className) ||
          String(d.classId || "") === String(classId) ||
          (className && String(d.className || "").trim().toLowerCase() === className.toLowerCase());
        const sectionMatch =
          !sectionId ||
          !d.sectionId ||
          String(d.sectionId) === String(sectionId);
        if (!classMatch || !sectionMatch) return;

        const pNum = Number(d.period || d.periodNumber) || 0;
        if (!pNum) return;
        const pMeta = periodByOrder.get(pNum);
        const day = canonicalDay(d.day);
        pushSlot({
          id: `act-${rec._id || idx}`,
          day,
          periodId: pMeta?.id || `p-${pNum}`,
          periodNumber: pNum,
          periodLabel: pMeta?.label || `Period ${pNum}`,
          startTime: String(d.startTime || pMeta?.startTime || "").trim(),
          endTime: String(d.endTime || pMeta?.endTime || "").trim(),
          subject: String(d.subjectName || d.subject || "Subject").trim(),
          teacher: String(d.teacherName || d.teacher || "").trim(),
          room: String(d.room || d.roomNo || "").trim(),
          type: String(d.type || "class").trim(),
          source: "active",
        });
      });

      // Ensure periods covers highest periodNumber seen in slots
      const maxSlotPeriod = normalizedSlots.reduce((m, s) => Math.max(m, s.periodNumber || 0), 0);
      for (let num = canonicalPeriods.length + 1; num <= maxSlotPeriod; num += 1) {
        canonicalPeriods.push({
          id: `p-${num}`,
          order: num,
          label: `Period ${num}`,
          startTime: "",
          endTime: "",
          isBreak: false,
        });
      }

      // If there are slots on days not listed in workingDays, append them cleanly
      const finalDays = [...workingDays];
      normalizedSlots.forEach((s) => {
        if (s.day && !finalDays.some((d) => d.toLowerCase() === s.day.toLowerCase())) {
          finalDays.push(s.day);
        }
      });

      const subjects = Array.from(new Set(normalizedSlots.map((s) => s.subject).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b)
      );

      const todayPeriods = normalizedSlots.filter(
        (s) => s.day.toLowerCase() === todayDayName.toLowerCase()
      ).length;

      const classTeacher = String(classTeacherDoc?.teacher?.name || "").trim();

      return res.json({
        success: true,
        data: {
          student: studentProfile,
          classTeacher,
          configName,
          workingDays: finalDays,
          periods: normalizedSlots.length > 0 ? canonicalPeriods : [],
          slots: normalizedSlots,
          subjects,
          summary: {
            totalWeeklyPeriods: normalizedSlots.length,
            todayDayName,
            todayPeriods,
            uniqueSubjects: subjects.length,
            workingDaysCount: finalDays.length,
          },
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load your class timetable",
        error: error.message,
      });
    }
  },
};
