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
const { sortByRollAsc } = require("../utils/studentRollSort");
const { canonicalRbacRoleName } = require("../utils/rbacRoleNames");
const Student = require("../model/role/student.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");

const getSchoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;
const isValidObjectId = (value) => mongoose.Types.ObjectId.isValid(String(value || ""));

const resolveStudentHomeworkContext = async (req) => {
  const schoolId = getSchoolId(req);
  const roleUpper = String(req.user?.portalRole || req.user?.role || "").trim().toUpperCase();
  const isParent = roleUpper === "PARENT";
  const candidateIds = new Set();
  [
    req.user?.studentId,
    req.user?.id,
    req.user?._id,
    ...(Array.isArray(req.rbac?.scope?.studentIds) ? req.rbac.scope.studentIds : []),
  ].forEach((val) => {
    if (isValidObjectId(val)) candidateIds.add(String(val));
  });
  const oidList = [...candidateIds].map((id) => new mongoose.Types.ObjectId(id));
  const userAdmissionNo = String(req.user?.admissionNo || "").trim();
  const userEmail = String(req.user?.email || "").trim().toLowerCase();
  const escapedEmail = userEmail ? userEmail.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : "";

  const admissionOr = [];
  if (isParent && req.user?.id && isValidObjectId(req.user.id)) {
    admissionOr.push({ parentUser: req.user.id });
  }
  if (!isParent && req.user?.id && isValidObjectId(req.user.id)) {
    admissionOr.push({ studentUser: req.user.id });
  }
  if (oidList.length > 0) admissionOr.push({ _id: { $in: oidList } });
  if (userAdmissionNo) admissionOr.push({ admissionNo: userAdmissionNo });
  if (escapedEmail) admissionOr.push({ email: new RegExp(`^${escapedEmail}$`, "i") });

  const studentOr = [];
  if (!isParent && oidList.length > 0) studentOr.push({ _id: { $in: oidList } });
  if (!isParent && escapedEmail) studentOr.push({ email: new RegExp(`^${escapedEmail}$`, "i") });

  const [admissionDocInitial, studentDoc] = await Promise.all([
    admissionOr.length > 0
      ? StudentAdmission.findOne({ school: schoolId, $or: admissionOr })
          .populate("class", "class_text class_num")
          .lean()
      : Promise.resolve(null),
    studentOr.length > 0
      ? Student.findOne({ school: schoolId, $or: studentOr })
          .populate("student_class", "class_text class_num")
          .lean()
      : Promise.resolve(null),
  ]);

  let admissionDoc = admissionDocInitial;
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
      admissionDoc = await StudentAdmission.findOne({ school: schoolId, $or: fallbackOr })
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

  let sectionId = isValidObjectId(admissionDoc?.section) ? admissionDoc.section : null;
  let sectionName = "";
  if (!sectionId && admissionDoc?.section) {
    const secName = String(admissionDoc.section).trim();
    sectionName = secName;
    if (secName) {
      const escaped = secName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const secDoc = await Section.findOne({
        school: schoolId,
        name: new RegExp(`^${escaped}$`, "i"),
      })
        .select("_id name")
        .lean();
      if (secDoc?._id) {
        sectionId = secDoc._id;
        sectionName = secDoc.name || secName;
      }
    }
  } else if (sectionId) {
    const secDoc = await Section.findOne({ _id: sectionId, school: schoolId }).select("name").lean();
    if (secDoc?.name) sectionName = secDoc.name;
  }

  const studentIdSet = new Set();
  if (studentDoc?._id) studentIdSet.add(String(studentDoc._id));
  if (admissionDoc?._id) studentIdSet.add(String(admissionDoc._id));
  if (admissionDoc?.studentUser && isValidObjectId(admissionDoc.studentUser)) {
    studentIdSet.add(String(admissionDoc.studentUser));
  }
  if (!isParent && isValidObjectId(req.user?.id)) studentIdSet.add(String(req.user.id));

  const studentObjectIds = [...studentIdSet]
    .filter((id) => isValidObjectId(id))
    .map((id) => new mongoose.Types.ObjectId(id));

  const primaryStudentId =
    studentDoc?._id ||
    (admissionDoc?.studentUser && isValidObjectId(admissionDoc.studentUser) ? admissionDoc.studentUser : null) ||
    admissionDoc?._id ||
    (isValidObjectId(req.user?.id) ? req.user.id : null);

  const studentProfile = {
    id: String(admissionDoc?._id || studentDoc?._id || ""),
    name: admissionDoc
      ? [admissionDoc.firstName, admissionDoc.lastName].filter(Boolean).join(" ").trim()
      : String(studentDoc?.name || req.user?.name || req.user?.owner_name || "Student").trim(),
    admissionNo: String(admissionDoc?.admissionNo || "").trim(),
    rollNumber: String(admissionDoc?.rollNumber || studentDoc?.roll_number || "").trim(),
    className: String(admissionDoc?.class?.class_text || studentDoc?.student_class?.class_text || "").trim(),
    section: sectionName || String(admissionDoc?.section || "").trim(),
    photo: admissionDoc?.photo || admissionDoc?.studentImage || studentDoc?.student_image || "",
  };

  return {
    schoolId,
    studentProfile,
    classId,
    sectionId,
    studentObjectIds,
    primaryStudentId,
  };
};

const getStudentHomeworkScope = async (req) => {
  const ctx = await resolveStudentHomeworkContext(req);
  if (!ctx.classId) return null;

  const filter = { school: ctx.schoolId, class: ctx.classId };
  if (ctx.sectionId) {
    filter.$or = [{ section: ctx.sectionId }, { section: null }, { section: { $exists: false } }];
  }
  return filter;
};

const COMMUNICATE_HOMEWORK_MAX_FILE_SIZE = 5 * 1024 * 1024;
const COMMUNICATE_HOMEWORK_FILE_EXTENSIONS = new Set([
  ".csv", ".doc", ".docx", ".jpeg", ".jpg", ".pdf", ".png", ".ppt", ".pptx",
  ".txt", ".xls", ".xlsx", ".zip",
]);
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
        .lean();

      res.status(200).json({ success: true, data: sortByRollAsc(submissions) });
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

  // Dynamic student/parent homework dashboard & assignments list
  getMyHomework: async (req, res) => {
    try {
      const ctx = await resolveStudentHomeworkContext(req);
      const { date: dateFilter = "", subject: subjectFilter = "", status: statusFilter = "" } = req.query || {};

      if (!ctx.classId) {
        return res.status(200).json({
          success: true,
          data: {
            student: ctx.studentProfile,
            summary: { total: 0, pending: 0, dueToday: 0, upcoming: 0, overdue: 0, submitted: 0, evaluated: 0 },
            subjects: [],
            assignments: [],
          },
        });
      }

      const filter = { school: ctx.schoolId, class: ctx.classId };
      if (ctx.sectionId) {
        filter.$or = [{ section: ctx.sectionId }, { section: null }, { section: { $exists: false } }];
      }

      const homeworks = await Homework.find(filter)
        .populate("class", "class_text class_num")
        .populate("section", "name")
        .populate("subject", "subject_name")
        .populate("teacher", "name")
        .sort({ homework_date: -1, createdAt: -1 })
        .lean();

      const hwIds = homeworks.map((h) => h._id);
      const submissions =
        hwIds.length > 0 && ctx.studentObjectIds.length > 0
          ? await HomeworkSubmission.find({
              homework: { $in: hwIds },
              student: { $in: ctx.studentObjectIds },
            })
              .populate("evaluated_by", "name")
              .sort({ submitted_date: -1 })
              .lean()
          : [];

      const submissionByHw = new Map();
      submissions.forEach((sub) => {
        const key = String(sub.homework);
        if (!submissionByHw.has(key)) submissionByHw.set(key, sub);
      });

      const toYmd = (val) => {
        if (!val) return "";
        const dt = new Date(val);
        if (Number.isNaN(dt.getTime())) return "";
        const y = dt.getFullYear();
        const m = String(dt.getMonth() + 1).padStart(2, "0");
        const d = String(dt.getDate()).padStart(2, "0");
        return `${y}-${m}-${d}`;
      };

      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const allAssignments = homeworks.map((hw) => {
        const sub = submissionByHw.get(String(hw._id)) || null;
        const dueDateObj = hw.submission_date ? new Date(hw.submission_date) : null;
        if (dueDateObj && !Number.isNaN(dueDateObj.getTime())) {
          dueDateObj.setHours(0, 0, 0, 0);
        }
        const daysRemaining =
          dueDateObj && !Number.isNaN(dueDateObj.getTime())
            ? Math.round((dueDateObj.getTime() - today.getTime()) / 86400000)
            : null;

        let submissionStatus = "Pending";
        if (sub?.status === "Evaluated") {
          submissionStatus = "Evaluated";
        } else if (sub?.status === "Submitted") {
          submissionStatus = "Submitted";
        } else if (daysRemaining !== null && daysRemaining < 0) {
          submissionStatus = "Overdue";
        } else if (daysRemaining === 0) {
          submissionStatus = "Due Today";
        } else {
          submissionStatus = "Pending";
        }

        return {
          id: String(hw._id),
          title: String(hw.title || "").trim(),
          description: String(hw.description || "").trim(),
          homeworkDate: hw.homework_date || null,
          homeworkDateYmd: toYmd(hw.homework_date),
          submissionDate: hw.submission_date || null,
          submissionDateYmd: toYmd(hw.submission_date),
          subject: {
            id: hw.subject?._id ? String(hw.subject._id) : "",
            name: String(hw.subject?.subject_name || "General").trim(),
          },
          className: String(hw.class?.class_text || ctx.studentProfile.className || "").trim(),
          sectionName: String(hw.section?.name || "All Sections").trim(),
          teacherName: String(hw.teacher?.name || hw.assignedByName || "Teacher").trim(),
          marks: Number(hw.marks) || 0,
          attachment: String(hw.attachment || "").trim(),
          attachmentName: String(hw.attachmentName || "").trim(),
          status: String(hw.status || "Active"),
          submissionStatus,
          daysRemaining,
          studentSubmission: sub
            ? {
                id: String(sub._id),
                submissionText: String(sub.submission_text || ""),
                attachment: String(sub.attachment || ""),
                submittedDate: sub.submitted_date || null,
                marks: Number(sub.marks) || 0,
                maxMarks: Number(sub.max_marks) || Number(hw.marks) || 100,
                remarks: String(sub.remarks || ""),
                status: sub.status,
                evaluatedBy: String(sub.evaluated_by?.name || ""),
                evaluatedDate: sub.evaluated_date || null,
              }
            : null,
        };
      });

      const subjectMap = new Map();
      allAssignments.forEach((a) => {
        if (a.subject?.name) {
          const key = a.subject.id || a.subject.name.toLowerCase();
          if (!subjectMap.has(key)) subjectMap.set(key, a.subject);
        }
      });
      const subjects = [...subjectMap.values()].sort((a, b) => a.name.localeCompare(b.name));

      const summary = {
        total: allAssignments.length,
        pending: allAssignments.filter((a) => a.submissionStatus === "Pending").length,
        dueToday: allAssignments.filter((a) => a.submissionStatus === "Due Today").length,
        upcoming: allAssignments.filter(
          (a) => a.submissionStatus === "Pending" && a.daysRemaining !== null && a.daysRemaining > 0
        ).length,
        overdue: allAssignments.filter((a) => a.submissionStatus === "Overdue").length,
        submitted: allAssignments.filter((a) => a.submissionStatus === "Submitted").length,
        evaluated: allAssignments.filter((a) => a.submissionStatus === "Evaluated").length,
      };

      const normDate = String(dateFilter || "").trim().slice(0, 10);
      const normSubject = String(subjectFilter || "").trim().toLowerCase();
      const normStatus = String(statusFilter || "").trim().toLowerCase();

      const assignments = allAssignments.filter((a) => {
        if (normDate && a.homeworkDateYmd !== normDate && a.submissionDateYmd !== normDate) {
          return false;
        }
        if (normSubject && normSubject !== "all") {
          const matchId = a.subject.id.toLowerCase() === normSubject;
          const matchName = a.subject.name.toLowerCase() === normSubject;
          if (!matchId && !matchName) return false;
        }
        if (normStatus && normStatus !== "all") {
          if (a.submissionStatus.toLowerCase() !== normStatus) return false;
        }
        return true;
      });

      return res.status(200).json({
        success: true,
        data: {
          student: ctx.studentProfile,
          summary,
          subjects,
          assignments,
        },
      });
    } catch (error) {
      console.error("Error fetching student homework:", error);
      return res.status(500).json({
        success: false,
        message: "Unable to load your homework.",
        error: error.message,
      });
    }
  },

  // Submit or update student's homework (supports JSON and multipart/form-data file upload)
  submitMyHomework: async (req, res) => {
    let uploadedFile = null;
    try {
      const parsed = await parseCommunicateHomeworkRequest(req);
      const fields = parsed.fields || {};
      uploadedFile = parsed.file || null;

      const homeworkId = String(fields.homeworkId || "").trim();
      const submissionText = String(fields.submission_text || fields.submissionText || "").trim();
      let attachmentUrl = String(fields.attachment || "").trim();

      if (!isValidObjectId(homeworkId)) {
        return res.status(400).json({ success: false, message: "Invalid homework ID." });
      }

      const ctx = await resolveStudentHomeworkContext(req);
      if (!ctx.classId || !ctx.primaryStudentId) {
        return res.status(403).json({ success: false, message: "Student class is not assigned." });
      }

      const scope = { school: ctx.schoolId, class: ctx.classId };
      if (ctx.sectionId) {
        scope.$or = [{ section: ctx.sectionId }, { section: null }, { section: { $exists: false } }];
      }

      const homework = await Homework.findOne({ _id: homeworkId, ...scope }).select("_id marks").lean();
      if (!homework) {
        return res.status(404).json({ success: false, message: "Homework not found for your class." });
      }

      if (uploadedFile) {
        validateHomeworkAttachment(uploadedFile);
        attachmentUrl = await uploadToCloudinary(uploadedFile.filepath, "homework-submissions");
      } else if (attachmentUrl && !/^https?:\/\//i.test(attachmentUrl)) {
        return res.status(400).json({ success: false, message: "Attachment must be a valid HTTP or HTTPS URL." });
      }

      if (!submissionText && !attachmentUrl) {
        return res.status(400).json({ success: false, message: "Please enter your answer or attach a file/link." });
      }

      const existing = await HomeworkSubmission.findOne({
        homework: homework._id,
        student: { $in: ctx.studentObjectIds },
      });

      if (existing) {
        if (existing.status === "Evaluated") {
          return res.status(400).json({
            success: false,
            message: "This homework has already been evaluated by your teacher.",
          });
        }
        existing.submission_text = submissionText;
        if (attachmentUrl) existing.attachment = attachmentUrl;
        existing.submitted_date = new Date();
        existing.status = "Submitted";
        await existing.save();

        return res.status(200).json({
          success: true,
          message: "Homework submission updated successfully.",
          data: {
            id: String(existing._id),
            submissionText: existing.submission_text,
            attachment: existing.attachment,
            submittedDate: existing.submitted_date,
            marks: Number(existing.marks) || 0,
            maxMarks: Number(existing.max_marks) || Number(homework.marks) || 100,
            remarks: existing.remarks || "",
            status: existing.status,
          },
        });
      }

      const submission = await HomeworkSubmission.create({
        homework: homework._id,
        student: ctx.primaryStudentId,
        submission_text: submissionText,
        attachment: attachmentUrl || "",
        max_marks: Number(homework.marks) || 100,
        submitted_date: new Date(),
        status: "Submitted",
      });

      return res.status(201).json({
        success: true,
        message: "Homework submitted successfully.",
        data: {
          id: String(submission._id),
          submissionText: submission.submission_text,
          attachment: submission.attachment,
          submittedDate: submission.submitted_date,
          marks: 0,
          maxMarks: Number(submission.max_marks) || Number(homework.marks) || 100,
          remarks: "",
          status: submission.status,
        },
      });
    } catch (error) {
      if (error.statusCode === 400) {
        return res.status(400).json({ success: false, message: error.message });
      }
      if (error.httpCode === 413 || error.code === 1009) {
        return res.status(413).json({ success: false, message: "Attachment file must be 5 MB or smaller." });
      }
      console.error("Error submitting student homework:", error);
      return res.status(500).json({
        success: false,
        message: "Unable to submit your homework.",
        error: error.message,
      });
    } finally {
      const filesToClean = [uploadedFile, ...(uploadedFile?.uploadedFiles || [])].filter(Boolean);
      if (filesToClean.length > 0) await removeHomeworkTempFiles(filesToClean);
    }
  },
};
