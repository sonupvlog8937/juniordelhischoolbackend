const Homework = require("../model/homework.model");
const HomeworkSubmission = require("../model/homeworkSubmission.model");
const mongoose = require("mongoose");
const Class = require("../model/class.model");
const Section = require("../model/section.model");
const Subject = require("../model/subject.model");
const Teacher = require("../model/role/teacher.model");
const HumanResource = require("../model/humanResource.model");
const formidable = require("formidable");
const fs = require("fs/promises");
const path = require("path");
const { uploadToCloudinary } = require("../utils/cloudinaryUpload");
const { canonicalRbacRoleName } = require("../utils/rbacRoleNames");
const Student = require("../model/role/student.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");

const getStudentHomeworkScope = async (req) => {
  const schoolId = getSchoolId(req);
  const roleUpper = String(req.user?.portalRole || req.user?.role || "").trim().toUpperCase();
  const admissionQuery =
    roleUpper === "PARENT"
      ? { school: schoolId, parentUser: req.user.id }
      : { school: schoolId, studentUser: req.user.id };

  const [student, admission] = await Promise.all([
    roleUpper === "PARENT"
      ? Promise.resolve(null)
      : Student.findOne({ _id: req.user.id, school: schoolId }).select("student_class").lean(),
    StudentAdmission.findOne(admissionQuery).select("class section").lean(),
  ]);
  const classId = admission?.class || student?.student_class;
  if (!classId) return null;

  const filter = { school: schoolId, class: classId };
  let sectionId = isValidObjectId(admission?.section) ? admission.section : null;
  if (!sectionId && admission?.section) {
    const secName = String(admission.section).trim();
    if (secName) {
      const escaped = secName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const secDoc = await Section.findOne({
        school: schoolId,
        name: new RegExp(`^${escaped}$`, "i"),
      })
        .select("_id")
        .lean();
      if (secDoc?._id) sectionId = secDoc._id;
    }
  }
  if (sectionId) {
    filter.$or = [{ section: sectionId }, { section: null }, { section: { $exists: false } }];
  }
  return filter;
};

const COMMUNICATE_HOMEWORK_MAX_FILE_SIZE = 5 * 1024 * 1024;
const COMMUNICATE_HOMEWORK_FILE_EXTENSIONS = new Set([
  ".csv", ".doc", ".docx", ".jpeg", ".jpg", ".pdf", ".png", ".ppt", ".pptx",
  ".txt", ".xls", ".xlsx", ".zip",
]);

const getSchoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;
const isValidObjectId = (value) => mongoose.Types.ObjectId.isValid(String(value || ""));
const homeworkPopulate = (query) => query
  .populate("class", "class_text class_num")
  .populate("section", "name")
  .populate("subject", "subject_name")
  .populate("teacher", "name email");

const parseCommunicateHomeworkRequest = (req) => {
  if (!req.is("multipart/form-data")) {
    return Promise.resolve({ fields: req.body || {}, file: null });
  }

  return new Promise((resolve, reject) => {
    const form = new formidable.IncomingForm({
      multiples: false,
      keepExtensions: true,
      maxFiles: 1,
      maxFileSize: COMMUNICATE_HOMEWORK_MAX_FILE_SIZE,
      maxTotalFileSize: COMMUNICATE_HOMEWORK_MAX_FILE_SIZE,
    });
    form.parse(req, (error, fields, files) => {
      if (error) {
        error.uploadedFiles = Object.values(files || {}).flatMap((value) => Array.isArray(value) ? value : [value]).filter(Boolean);
        reject(error);
        return;
      }

      const normalizedFields = Object.fromEntries(
        Object.entries(fields || {}).map(([key, value]) => [key, Array.isArray(value) ? value[0] : value])
      );
      const uploaded = files?.attachmentFile;
      resolve({
        fields: normalizedFields,
        file: Array.isArray(uploaded) ? uploaded[0] || null : uploaded || null,
      });
    });
  });
};

const removeHomeworkTempFiles = async (files) => {
  for (const file of files) {
    if (!file?.filepath) continue;
    try {
      await fs.unlink(file.filepath);
    } catch (error) {
      if (error.code !== "ENOENT") console.error("Unable to remove temporary homework file:", error);
    }
  }
};

const validateHomeworkAttachment = (file) => {
  if (!file) return;
  const extension = path.extname(file.originalFilename || "").toLowerCase();
  if (!COMMUNICATE_HOMEWORK_FILE_EXTENSIONS.has(extension)) {
    const error = new Error("Upload a PDF, document, spreadsheet, presentation, image, text, CSV, or ZIP file.");
    error.statusCode = 400;
    throw error;
  }
};

const respondWithHomeworkError = (res, error, action) => {
  console.error(`${action}:`, error);
  const statusCode = error.statusCode || error.httpCode || 500;
  return res.status(statusCode).json({
    success: false,
    message: statusCode === 413 ? "Attachment must be 5 MB or smaller." : error.message || `${action} failed.`,
  });
};

const resolveCommunicateHomeworkInput = async (fields, schoolId, user) => {
  const { classId, sectionId, subjectId } = fields;
  const title = String(fields.title || "").trim();
  const description = String(fields.description || "").trim();
  const homeworkDate = new Date(fields.homework_date);
  const submissionDate = new Date(fields.submission_date);
  const marks = fields.marks === "" || fields.marks == null ? 0 : Number(fields.marks);

  if (!classId || !sectionId || !subjectId || !title || !description || !fields.homework_date || !fields.submission_date) {
    throw Object.assign(new Error("Class, section, subject, title, description, and both dates are required."), { statusCode: 400 });
  }
  if (![classId, sectionId, subjectId].every(isValidObjectId)) {
    throw Object.assign(new Error("Select a valid class, section, and subject."), { statusCode: 400 });
  }
  if (title.length > 200 || description.length > 5000) {
    throw Object.assign(new Error("Title must be at most 200 characters and description at most 5,000 characters."), { statusCode: 400 });
  }
  if (Number.isNaN(homeworkDate.getTime()) || Number.isNaN(submissionDate.getTime())) {
    throw Object.assign(new Error("Enter valid homework and submission dates."), { statusCode: 400 });
  }
  if (submissionDate < homeworkDate) {
    throw Object.assign(new Error("Submission date cannot be before homework date."), { statusCode: 400 });
  }
  if (!Number.isFinite(marks) || marks < 0) {
    throw Object.assign(new Error("Marks must be a non-negative number."), { statusCode: 400 });
  }

  const [classRecord, section, subject] = await Promise.all([
    Class.findOne({ _id: classId, school: schoolId, active: { $ne: false } }),
    Section.findOne({ _id: sectionId, school: schoolId, active: { $ne: false } }),
    Subject.findOne({ _id: subjectId, school: schoolId, active: { $ne: false } }),
  ]);
  if (!classRecord || !section || !subject) {
    throw Object.assign(new Error("The selected class, section, or subject is not available for this school."), { statusCode: 400 });
  }
  if (classRecord.section && String(classRecord.section) !== String(section._id)) {
    throw Object.assign(new Error("The selected section does not belong to this class."), { statusCode: 400 });
  }

  const assignedSubjectIds = [
    ...(classRecord.asignSubTeach || []).map((assignment) => String(assignment.subject)),
    ...(classRecord.additionalSubjects || []).map(String),
  ];
  if (assignedSubjectIds.length && !assignedSubjectIds.includes(String(subject._id))) {
    throw Object.assign(new Error("The selected subject is not assigned to this class."), { statusCode: 400 });
  }

  let teacher = null;
  if (user?.role === "TEACHER") {
    if (!isValidObjectId(user.id)) {
      throw Object.assign(new Error("Teacher account is invalid."), { statusCode: 403 });
    }
    teacher = await Teacher.findOne({ _id: user.id, school: schoolId }).select("_id name");
    if (!teacher) throw Object.assign(new Error("Teacher account is not part of this school."), { statusCode: 403 });
  } else {
    const assignment = (classRecord.asignSubTeach || []).find(
      (item) => String(item.subject) === String(subject._id) && item.teacher
    );
    const assignedTeacherId = assignment?.teacher || classRecord.attendee;
    if (assignedTeacherId) {
      teacher = await Teacher.findOne({ _id: assignedTeacherId, school: schoolId }).select("_id name");
    }
  }

  return {
    class: classRecord._id,
    section: section._id,
    subject: subject._id,
    teacher: teacher?._id || null,
    assignedByName: user?.name || teacher?.name || user?.username || user?.role || "",
    title,
    description,
    homework_date: homeworkDate,
    submission_date: submissionDate,
    marks,
  };
};

module.exports = {
  getCommunicateHomeworkOptions: async (req, res) => {
    try {
      const schoolId = getSchoolId(req);
      if (!schoolId) return res.status(403).json({ success: false, message: "School context is required." });

      const [classRecords, sections, subjects, teachers, staffRecords] = await Promise.all([
        Class.find({ school: schoolId, active: { $ne: false } })
          .select("_id class_text class_num section asignSubTeach additionalSubjects")
          .populate("section", "_id name")
          .populate("asignSubTeach.subject", "_id subject_name")
          .populate("additionalSubjects", "_id subject_name")
          .sort({ class_num: 1, class_text: 1 }),
        Section.find({ school: schoolId, active: { $ne: false } }).select("_id name").sort({ position: 1, name: 1 }),
        Subject.find({ school: schoolId, active: { $ne: false } }).select("_id subject_name").sort({ subject_name: 1 }),
        Teacher.find({ school: schoolId }).select("_id name email").sort({ name: 1 }).lean(),
        HumanResource.find({
          school: schoolId,
          resource: { $in: ["add-staff", "manage-staff"] },
          status: { $ne: "Inactive" },
        }).select("_id data").lean(),
      ]);
      const teacherOptions = teachers.map((teacher) => ({
        _id: teacher._id,
        name: teacher.name,
        email: teacher.email,
      }));
      const teacherEmails = new Set(
        teachers.map((teacher) => String(teacher.email || "").trim().toLowerCase()).filter(Boolean)
      );
      for (const record of staffRecords) {
        const data = record.data || {};
        const staffRole = canonicalRbacRoleName(data.staffRole).toLowerCase();
        if (!staffRole.includes("teacher")) continue;
        const name = String(data.name || `${data.firstName || ""} ${data.lastName || ""}`).trim();
        if (!name) continue;
        const email = String(data.email || "").trim().toLowerCase();
        if (email && teacherEmails.has(email)) continue;
        if (email) teacherEmails.add(email);
        teacherOptions.push({ _id: record._id, name, email: data.email || "" });
      }

      const classes = classRecords.map((record) => {
        const subjectIds = [
          ...(record.asignSubTeach || []).map((assignment) => assignment.subject?._id || assignment.subject),
          ...(record.additionalSubjects || []).map((subject) => subject?._id || subject),
        ].filter(Boolean);
        return {
          _id: record._id,
          class_text: record.class_text,
          class_num: record.class_num,
          sectionId: record.section?._id || record.section || "",
          subjectIds: [...new Set(subjectIds.map(String))],
        };
      });

      res.status(200).json({ success: true, data: { classes, sections, subjects, teachers: teacherOptions } });
    } catch (error) {
      respondWithHomeworkError(res, error, "Unable to load homework options");
    }
  },

  getCommunicateHomeworks: async (req, res) => {
    try {
      const schoolId = getSchoolId(req);
      if (!schoolId) return res.status(403).json({ success: false, message: "School context is required." });

      const filter = { school: schoolId };
      for (const [queryKey, field] of [["classId", "class"], ["sectionId", "section"], ["teacherId", "teacher"]]) {
        const value = req.query[queryKey];
        if (value) {
          if (!isValidObjectId(value)) return res.status(400).json({ success: false, message: `Invalid ${queryKey}.` });
          filter[field] = value;
        }
      }
      if (req.query.date) {
        const date = new Date(`${req.query.date}T00:00:00.000Z`);
        if (Number.isNaN(date.getTime())) return res.status(400).json({ success: false, message: "Invalid homework date." });
        filter.homework_date = { $gte: date, $lt: new Date(date.getTime() + 24 * 60 * 60 * 1000) };
      }

      const records = await homeworkPopulate(
        Homework.find(filter).sort({ homework_date: -1, createdAt: -1 })
      );
      res.status(200).json({ success: true, data: records });
    } catch (error) {
      respondWithHomeworkError(res, error, "Unable to load homework");
    }
  },

  getCommunicateHomeworkById: async (req, res) => {
    try {
      const schoolId = getSchoolId(req);
      if (!schoolId) return res.status(403).json({ success: false, message: "School context is required." });
      if (!isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid homework ID." });

      const record = await homeworkPopulate(Homework.findOne({ _id: req.params.id, school: schoolId }));
      if (!record) return res.status(404).json({ success: false, message: "Homework not found." });
      res.status(200).json({ success: true, data: record });
    } catch (error) {
      respondWithHomeworkError(res, error, "Unable to load homework");
    }
  },

  createCommunicateHomework: async (req, res) => {
    let file = null;
    let parsedFiles = [];
    try {
      const schoolId = getSchoolId(req);
      if (!schoolId) return res.status(403).json({ success: false, message: "School context is required." });
      const parsed = await parseCommunicateHomeworkRequest(req);
      file = parsed.file;
      parsedFiles = file ? [file] : [];
      validateHomeworkAttachment(file);
      const homeworkData = await resolveCommunicateHomeworkInput(parsed.fields, schoolId, req.user);
      const attachment = file
        ? await uploadToCloudinary(file.filepath, "homework", file.mimetype?.startsWith("image/") ? "image" : "raw")
        : "";
      const record = await Homework.create({
        ...homeworkData,
        school: schoolId,
        attachment,
        attachmentName: file?.originalFilename || "",
        status: "Active",
      });
      res.status(201).json({ success: true, message: "Homework created successfully.", data: record });
    } catch (error) {
      parsedFiles = [...parsedFiles, ...(error.uploadedFiles || [])];
      respondWithHomeworkError(res, error, "Unable to create homework");
    } finally {
      await removeHomeworkTempFiles(parsedFiles);
    }
  },

  updateCommunicateHomework: async (req, res) => {
    let file = null;
    let parsedFiles = [];
    try {
      const schoolId = getSchoolId(req);
      if (!schoolId) return res.status(403).json({ success: false, message: "School context is required." });
      if (!isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid homework ID." });

      const existing = await Homework.findOne({ _id: req.params.id, school: schoolId });
      if (!existing) return res.status(404).json({ success: false, message: "Homework not found." });
      if (req.user?.role === "TEACHER" && String(existing.teacher || "") !== String(req.user.id)) {
        return res.status(403).json({ success: false, message: "You can only edit homework assigned to you." });
      }

      const parsed = await parseCommunicateHomeworkRequest(req);
      file = parsed.file;
      parsedFiles = file ? [file] : [];
      validateHomeworkAttachment(file);
      const homeworkData = await resolveCommunicateHomeworkInput(parsed.fields, schoolId, req.user);
      let attachment = existing.attachment || "";
      let attachmentName = existing.attachmentName || "";
      if (file) {
        attachment = await uploadToCloudinary(file.filepath, "homework", file.mimetype?.startsWith("image/") ? "image" : "raw");
        attachmentName = file.originalFilename || "";
      } else if (String(parsed.fields.removeAttachment) === "true") {
        attachment = "";
        attachmentName = "";
      }

      const record = await Homework.findOneAndUpdate(
        { _id: req.params.id, school: schoolId },
        { ...homeworkData, attachment, attachmentName },
        { new: true, runValidators: true }
      );
      res.status(200).json({ success: true, message: "Homework updated successfully.", data: record });
    } catch (error) {
      parsedFiles = [...parsedFiles, ...(error.uploadedFiles || [])];
      respondWithHomeworkError(res, error, "Unable to update homework");
    } finally {
      await removeHomeworkTempFiles(parsedFiles);
    }
  },

  deleteCommunicateHomework: async (req, res) => {
    try {
      const schoolId = getSchoolId(req);
      if (!schoolId) return res.status(403).json({ success: false, message: "School context is required." });
      if (!isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid homework ID." });

      const record = await Homework.findOne({ _id: req.params.id, school: schoolId });
      if (!record) return res.status(404).json({ success: false, message: "Homework not found." });
      if (req.user?.role === "TEACHER" && String(record.teacher || "") !== String(req.user.id)) {
        return res.status(403).json({ success: false, message: "You can only delete homework assigned to you." });
      }
      await Homework.deleteOne({ _id: record._id, school: schoolId });
      await HomeworkSubmission.deleteMany({ homework: record._id });
      res.status(200).json({ success: true, message: "Homework deleted successfully." });
    } catch (error) {
      respondWithHomeworkError(res, error, "Unable to delete homework");
    }
  },

  // Create homework
  createHomework: async (req, res) => {
    try {
      const { classId, subjectId, title, description, homework_date, submission_date, attachment } = req.body;
      const schoolId = req.user.schoolId;
      const teacherId = req.user.id;

      const homework = new Homework({
        school: schoolId,
        class: classId,
        subject: subjectId,
        teacher: teacherId,
        title,
        description,
        homework_date,
        submission_date,
        attachment: attachment || "",
      });

      await homework.save();
      res.status(201).json({ success: true, message: "Homework created successfully", data: homework });
    } catch (error) {
      console.error("Error creating homework:", error);
      res.status(500).json({ success: false, message: "Error creating homework", error: error.message });
    }
  },

  // Get all homework
  getAllHomework: async (req, res) => {
    try {
      const schoolId = req.user.schoolId;
      const { classId, subjectId, status } = req.query;

      let filter = { school: schoolId };
      const roleUpper = String(req.user?.portalRole || req.user?.role || "").trim().toUpperCase();
      const isStudentOrParent = roleUpper === "STUDENT" || roleUpper === "PARENT";
      if (isStudentOrParent) {
        filter = await getStudentHomeworkScope(req);
        if (!filter) return res.status(403).json({ success: false, message: "Student class is not assigned." });
      } else if (classId) {
        filter.class = classId;
      }
      if (subjectId) filter.subject = subjectId;
      if (status) filter.status = status;

      const homework = await Homework.find(filter)
        .populate("class", "class_text class_num")
        .populate("subject", "subject_name")
        .populate("teacher", isStudentOrParent ? "name" : "name email")
        .sort({ homework_date: -1 });

      if (roleUpper === "STUDENT" && homework.length > 0) {
        const submissions = await HomeworkSubmission.find({
          homework: { $in: homework.map((item) => item._id) },
          student: req.user.id,
        }).select("homework submission_text attachment submitted_date marks max_marks remarks status").lean();
        const submissionByHomework = new Map(
          submissions.map((submission) => [String(submission.homework), submission])
        );
        return res.status(200).json({
          success: true,
          data: homework.map((item) => ({
            ...item.toObject(),
            studentSubmission: submissionByHomework.get(String(item._id)) || null,
          })),
        });
      }

      res.status(200).json({ success: true, data: homework });
    } catch (error) {
      console.error("Error fetching homework:", error);
      res.status(500).json({ success: false, message: "Error fetching homework", error: error.message });
    }
  },

  // Get homework by ID
  getHomeworkById: async (req, res) => {
    try {
      const { id } = req.params;
      const filter = { _id: id };
      if (req.user.role === "STUDENT") {
        const scope = await getStudentHomeworkScope(req);
        if (!scope) return res.status(403).json({ success: false, message: "Student class is not assigned." });
        Object.assign(filter, scope);
      }
      const homework = await Homework.findOne(filter)
        .populate("class", "class_text class_num")
        .populate("subject", "subject_name")
        .populate("teacher", req.user.role === "STUDENT" ? "name" : "name email");

      if (!homework) {
        return res.status(404).json({ success: false, message: "Homework not found" });
      }

      res.status(200).json({ success: true, data: homework });
    } catch (error) {
      console.error("Error fetching homework:", error);
      res.status(500).json({ success: false, message: "Error fetching homework", error: error.message });
    }
  },

  // Update homework
  updateHomework: async (req, res) => {
    try {
      const { id } = req.params;
      const updates = req.body;

      const homework = await Homework.findByIdAndUpdate(id, updates, { new: true });

      if (!homework) {
        return res.status(404).json({ success: false, message: "Homework not found" });
      }

      res.status(200).json({ success: true, message: "Homework updated successfully", data: homework });
    } catch (error) {
      console.error("Error updating homework:", error);
      res.status(500).json({ success: false, message: "Error updating homework", error: error.message });
    }
  },

  // Delete homework
  deleteHomework: async (req, res) => {
    try {
      const { id } = req.params;
      const homework = await Homework.findByIdAndDelete(id);

      if (!homework) {
        return res.status(404).json({ success: false, message: "Homework not found" });
      }

      // Delete all submissions for this homework
      await HomeworkSubmission.deleteMany({ homework: id });

      res.status(200).json({ success: true, message: "Homework deleted successfully" });
    } catch (error) {
      console.error("Error deleting homework:", error);
      res.status(500).json({ success: false, message: "Error deleting homework", error: error.message });
    }
  },

  // Submit homework (Student)
  submitHomework: async (req, res) => {
    try {
      const { homeworkId, submission_text, attachment } = req.body;
      const studentId = req.user.id;
      const scope = await getStudentHomeworkScope(req);
      if (!scope) return res.status(403).json({ success: false, message: "Student class is not assigned." });
      if (attachment && !/^https?:\/\//i.test(String(attachment))) {
        return res.status(400).json({ success: false, message: "Attachment must be a valid HTTP or HTTPS URL." });
      }
      const homework = await Homework.findOne({ _id: homeworkId, ...scope }).select("_id");
      if (!homework) {
        return res.status(404).json({ success: false, message: "Homework not found for your class." });
      }

      // Check if already submitted
      const existing = await HomeworkSubmission.findOne({ homework: homework._id, student: studentId });
      if (existing) {
        return res.status(400).json({ success: false, message: "Homework already submitted" });
      }

      const submission = new HomeworkSubmission({
        homework: homework._id,
        student: studentId,
        submission_text,
        attachment: attachment || "",
        status: "Submitted",
      });

      await submission.save();
      res.status(201).json({ success: true, message: "Homework submitted successfully", data: submission });
    } catch (error) {
      console.error("Error submitting homework:", error);
      res.status(500).json({ success: false, message: "Error submitting homework", error: error.message });
    }
  },

  // Get submissions for homework
  getHomeworkSubmissions: async (req, res) => {
    try {
      const { homeworkId } = req.params;

      const submissions = await HomeworkSubmission.find({ homework: homeworkId })
        .populate("student", "name roll_number email")
        .populate("evaluated_by", "name")
        .sort({ submitted_date: -1 });

      res.status(200).json({ success: true, data: submissions });
    } catch (error) {
      console.error("Error fetching submissions:", error);
      res.status(500).json({ success: false, message: "Error fetching submissions", error: error.message });
    }
  },

  // Evaluate homework submission
  evaluateHomework: async (req, res) => {
    try {
      const { submissionId } = req.params;
      const { marks, max_marks, remarks } = req.body;
      const teacherId = req.user.id;

      const submission = await HomeworkSubmission.findByIdAndUpdate(
        submissionId,
        {
          marks,
          max_marks,
          remarks,
          status: "Evaluated",
          evaluated_by: teacherId,
          evaluated_date: new Date(),
        },
        { new: true }
      );

      if (!submission) {
        return res.status(404).json({ success: false, message: "Submission not found" });
      }

      res.status(200).json({ success: true, message: "Homework evaluated successfully", data: submission });
    } catch (error) {
      console.error("Error evaluating homework:", error);
      res.status(500).json({ success: false, message: "Error evaluating homework", error: error.message });
    }
  },
};
