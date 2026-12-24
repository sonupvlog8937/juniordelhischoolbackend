const Class = require("../model/class.model");
const Period = require("../model/period.model");
const Section = require("../model/section.model");
const Subject = require("../model/subject.model");
const Teacher = require("../model/role/teacher.model");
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
};
