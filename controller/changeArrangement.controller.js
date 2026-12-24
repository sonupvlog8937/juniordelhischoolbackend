const mongoose = require("mongoose");
const ChangeArrangement = require("../model/changeArrangement.model");
const Class = require("../model/class.model");
const Section = require("../model/section.model");
const Teacher = require("../model/role/teacher.model");

const populateArrangement = (query) =>
  query
    .populate("class")
    .populate("sections")
    .populate("absentTeacher")
    .populate("assignTeacher");

const validateArrangement = async (schoolId, values) => {
  const { class: classId, sections, absentTeacher, assignTeacher, date } = values;
  const sectionIds = Array.isArray(sections) ? [...new Set(sections.map(String))] : [];

  if (!classId || !absentTeacher || !assignTeacher || !date || sectionIds.length === 0) {
    return { error: "Class, section, both teachers, and date are required" };
  }
  if (
    !mongoose.Types.ObjectId.isValid(classId) ||
    !mongoose.Types.ObjectId.isValid(absentTeacher) ||
    !mongoose.Types.ObjectId.isValid(assignTeacher) ||
    sectionIds.some((id) => !mongoose.Types.ObjectId.isValid(id))
  ) {
    return { error: "One or more selected values are invalid" };
  }
  if (String(absentTeacher) === String(assignTeacher)) {
    return { error: "Absent teacher and assigned teacher must be different" };
  }
  const parsedDate = typeof date === "string" ? new Date(`${date}T00:00:00.000Z`) : null;
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date || "") ||
    !parsedDate ||
    Number.isNaN(parsedDate.getTime()) ||
    parsedDate.toISOString().slice(0, 10) !== date
  ) {
    return { error: "Please provide a valid date" };
  }
  if (!["Active", "Inactive"].includes(values.status || "Active")) {
    return { error: "Status must be Active or Inactive" };
  }

  const [classRecord, sectionRecords, absentTeacherRecord, assignedTeacherRecord] =
    await Promise.all([
      Class.findOne({ _id: classId, school: schoolId }),
      Section.find({ _id: { $in: sectionIds }, school: schoolId }),
      Teacher.findOne({ _id: absentTeacher, school: schoolId }),
      Teacher.findOne({ _id: assignTeacher, school: schoolId }),
    ]);

  if (!classRecord) return { error: "Selected class was not found" };
  if (sectionRecords.length !== sectionIds.length) {
    return { error: "One or more selected sections were not found" };
  }
  if (!absentTeacherRecord || !assignedTeacherRecord) {
    return { error: "One or more selected teachers were not found" };
  }
  if (
    classRecord.section &&
    (sectionIds.length !== 1 || sectionIds[0] !== String(classRecord.section))
  ) {
    return { error: "Selected section does not belong to this class" };
  }

  return {
    value: {
      class: classId,
      sections: sectionIds,
      absentTeacher,
      assignTeacher,
      date,
      status: values.status || "Active",
    },
  };
};

module.exports = {
  createChangeArrangement: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const validation = await validateArrangement(schoolId, req.body);
      if (validation.error) {
        return res.status(400).json({ success: false, message: validation.error });
      }

      const arrangement = await ChangeArrangement.create({
        ...validation.value,
        school: schoolId,
      });
      const data = await populateArrangement(
        ChangeArrangement.findOne({ _id: arrangement._id, school: schoolId })
      );
      return res.status(201).json({ success: true, data });
    } catch (error) {
      console.error("Error creating change arrangement:", error);
      return res.status(500).json({ success: false, message: "Unable to create arrangement" });
    }
  },

  getAllChangeArrangements: async (req, res) => {
    try {
      const data = await populateArrangement(
        ChangeArrangement.find({ school: req.user.schoolId }).sort({ createdAt: -1 })
      );
      return res.status(200).json({ success: true, data });
    } catch (error) {
      console.error("Error fetching change arrangements:", error);
      return res.status(500).json({ success: false, message: "Unable to fetch arrangements" });
    }
  },

  updateChangeArrangement: async (req, res) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid arrangement id" });
      }
      const schoolId = req.user.schoolId;
      const existing = await ChangeArrangement.findOne({ _id: req.params.id, school: schoolId });
      if (!existing) {
        return res.status(404).json({ success: false, message: "Arrangement not found" });
      }

      const validation = await validateArrangement(schoolId, {
        ...existing.toObject(),
        ...req.body,
      });
      if (validation.error) {
        return res.status(400).json({ success: false, message: validation.error });
      }

      const data = await populateArrangement(
        ChangeArrangement.findOneAndUpdate(
          { _id: existing._id, school: schoolId },
          validation.value,
          { new: true, runValidators: true }
        )
      );
      return res.status(200).json({ success: true, data });
    } catch (error) {
      console.error("Error updating change arrangement:", error);
      return res.status(500).json({ success: false, message: "Unable to update arrangement" });
    }
  },

  deleteChangeArrangement: async (req, res) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid arrangement id" });
      }
      const deleted = await ChangeArrangement.findOneAndDelete({
        _id: req.params.id,
        school: req.user.schoolId,
      });
      if (!deleted) {
        return res.status(404).json({ success: false, message: "Arrangement not found" });
      }
      return res.status(200).json({ success: true, message: "Arrangement deleted successfully" });
    } catch (error) {
      console.error("Error deleting change arrangement:", error);
      return res.status(500).json({ success: false, message: "Unable to delete arrangement" });
    }
  },
};
