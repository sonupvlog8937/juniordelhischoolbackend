const mongoose = require("mongoose");
const Communication = require("../model/communication.model");
const CommunicationSmsTemplate = require("../model/communicationSmsTemplate.model");
const Notice = require("../model/notice.model");
const ChatTicket = require("../model/chatTicket.model");
const WebsiteConfigurationResource = require("../model/websiteConfigurationResource.model");
const SchoolEvent = require("../model/event.model");
const { ExamSchedule } = require("../model/exam/exam.models");
const MasterConfiguration = require("../model/masterConfiguration.model");
const Class = require("../model/class.model");
const Section = require("../model/section.model");
const RbacRole = require("../model/rbac/Role.model");
const School = require("../model/role/school.model");
const Student = require("../model/role/student.model");
const Teacher = require("../model/role/teacher.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const Parent = require("../model/role/parent.model");
const Accountant = require("../model/role/accountant.model");
const Librarian = require("../model/role/librarian.model");
const Receptionist = require("../model/role/receptionist.model");
const ViceAdmin = require("../model/role/viceAdmin.model");
const HumanResource = require("../model/humanResource.model");
const nodemailer = require("nodemailer");
const formidable = require("formidable");
const fs = require("fs/promises");
const { SYSTEM_SMS_TEMPLATES } = require("../config/systemSmsTemplates");
const { uploadToCloudinary, deleteFromCloudinary } = require("../utils/cloudinaryUpload");
const {
  normalizeRbacRoleKey,
  canonicalRbacRoleName,
  isDuplicateTeacherRole,
} = require("../utils/rbacRoleNames");

const EMAIL_MAX_FILES = 5;
const EMAIL_MAX_TOTAL_BYTES = 7 * 1024 * 1024;
const EVENT_MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const CHAT_SUPPORT_CATEGORIES = ["General", "Academic", "Fee", "Technical", "Other"];

const resolveStudentChatContext = async (req) => {
  const school = getSchoolId(req);
  const userId = req.user?.id || req.user?._id;
  const roleUpper = String(req.user?.portalRole || req.user?.role || "").trim().toUpperCase();
  const admissionFilter =
    roleUpper === "PARENT"
      ? { school, parentUser: userId }
      : { school, studentUser: userId };

  let admission = school && userId
    ? await StudentAdmission.findOne(admissionFilter).populate("class", "class_text class_num").lean().catch(() => null)
    : null;

  let studentDoc = null;
  if (!admission && roleUpper !== "PARENT" && userId && mongoose.Types.ObjectId.isValid(userId)) {
    studentDoc = await Student.findById(userId)
      .select("name email roll_number student_class")
      .populate("student_class", "class_text class_num")
      .lean()
      .catch(() => null);
    if (studentDoc && school) {
      const fallbackOr = [];
      if (studentDoc.email) fallbackOr.push({ email: studentDoc.email });
      if (studentDoc.roll_number) fallbackOr.push({ rollNumber: studentDoc.roll_number });
      if (fallbackOr.length > 0) {
        admission = await StudentAdmission.findOne({ school, $or: fallbackOr })
          .populate("class", "class_text class_num")
          .lean()
          .catch(() => null);
      }
    }
  }

  const studentIds = [...new Set([userId, admission?._id, admission?.studentUser, studentDoc?._id].filter(Boolean).map(String))]
    .filter((id) => mongoose.Types.ObjectId.isValid(id))
    .map((id) => new mongoose.Types.ObjectId(id));

  const studentName = admission
    ? `${admission.firstName || ""} ${admission.lastName || ""}`.trim()
    : studentDoc?.name || req.user?.name || req.user?.username || "Student";

  return {
    school,
    userId,
    roleUpper,
    studentIds,
    primaryStudentId: admission?._id || studentDoc?._id || (mongoose.Types.ObjectId.isValid(userId) ? userId : null),
    studentName,
    className: String(admission?.class?.class_text || studentDoc?.student_class?.class_text || "").trim(),
    section: String(admission?.section || "").trim(),
    admissionNo: String(admission?.admissionNo || "").trim(),
  };
};

const buildChatTicketNumber = () => {
  const now = new Date();
  const y = String(now.getFullYear()).slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `CHAT-${y}${m}${d}-${rand}`;
};

const buildStudentTicketScopeFilter = (ctx) => {
  const filter = { school: ctx.school };
  if (ctx.roleUpper === "STUDENT" || ctx.roleUpper === "PARENT") {
    const or = [];
    if (ctx.userId && mongoose.Types.ObjectId.isValid(ctx.userId)) {
      or.push({ createdBy: new mongoose.Types.ObjectId(ctx.userId) });
    }
    if (ctx.studentIds.length > 0) {
      or.push({ studentId: { $in: ctx.studentIds } });
    }
    if (ctx.admissionNo) {
      or.push({ admissionNo: ctx.admissionNo });
    }
    filter.$or = or.length > 0 ? or : [{ _id: null }];
  }
  return filter;
};
const HOME_CONTENT_OPTIONS = {
  contentTypes: ["Image", "Video"],
  placements: ["Slider", "Banner", "Featured"],
  targets: ["All", "Student", "Parent", "Staff"],
};

const resources = new Set([
  "group-message", "particular-student", "particular-staff", "particular-number-sms",
  "particular-email", "holidays", "events", "academic-calendar", "birthday", "gallery",
  "hobby-group-members", "circular", "popups", "home-content", "sms-student-username",
  "sms-staff-username", "homework",
]);

const isValidResource = (resource) => resources.has(resource);
const getSchoolId = (req) => req.user?.schoolId || req.user?.school || req.user?.id;

const loadSchoolSmsTemplateOptions = async (school) => {
  const records = await CommunicationSmsTemplate.find({ school }).sort({ createdAt: -1 }).lean();
  const systemOverrides = new Map(
    records.filter((record) => record.templateType === "system").map((record) => [record.key, record])
  );
  const systemOptions = SYSTEM_SMS_TEMPLATES.map((template) => {
    const override = systemOverrides.get(template.key);
    return {
      _id: override?._id || template.key,
      name: template.name,
      content: override?.content || template.content,
      active: override?.active !== false,
    };
  });
  const customOptions = records
    .filter((record) => record.templateType === "custom")
    .map((record) => ({
      _id: record._id,
      name: record.name,
      content: record.content,
      active: record.active,
    }));
  return [...systemOptions, ...customOptions].filter((template) => template.active !== false && template.name && template.content);
};

const communicationSmsTemplateWorkspace = (records) => {
  const systemOverrides = new Map(
    records.filter((record) => record.templateType === "system").map((record) => [record.key, record])
  );
  return {
    systemMessages: SYSTEM_SMS_TEMPLATES.map((template) => {
      const override = systemOverrides.get(template.key);
      return {
        _id: override?._id || template.key,
        key: template.key,
        name: template.name,
        category: template.category,
        content: override?.content || template.content,
        dltTemplateId: override?.dltTemplateId || "",
      };
    }),
    myTemplates: records.filter((record) => record.templateType === "custom").map((record) => ({
      _id: record._id,
      name: record.name,
      category: record.category || "",
      content: record.content,
      dltTemplateId: record.dltTemplateId || "",
      active: record.active !== false,
    })),
  };
};

const validateCommunicationSmsTemplate = (name, content, dltTemplateId) => {
  if (!name || !content) return "Template name and message text are required.";
  if (name.length > 100) return "Template name cannot exceed 100 characters.";
  if (content.length > 2000) return "Message text cannot exceed 2,000 characters.";
  if (dltTemplateId.length > 100) return "DLT Template ID cannot exceed 100 characters.";
  return "";
};

const isReservedSmsTemplateName = (name) =>
  SYSTEM_SMS_TEMPLATES.some((template) => template.name.toLowerCase() === name.toLowerCase());

const findCommunicationSmsTemplateName = (school, name, excludeId) => {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return CommunicationSmsTemplate.findOne({
    school,
    templateType: "custom",
    name: { $regex: `^${escapedName}$`, $options: "i" },
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  });
};

const groupRoleModels = [
  { key: "admin", label: "Admin", model: School, filter: (school) => ({ _id: school }), activeFilter: { status: "active" }, phoneField: "phone" },
  { key: "teacher", label: "Teacher", model: Teacher, phoneField: "phone" },
  { key: "librarian", label: "Librarian", model: Librarian, phoneField: "phone" },
  { key: "accountant", label: "Accountant", model: Accountant, phoneField: "phone" },
  { key: "receptionist", label: "Receptionist", model: Receptionist, phoneField: "phone" },
  { key: "vice_admin", label: "Vice Admin", model: ViceAdmin, phoneField: "phone" },
  { key: "parent", label: "Parent", model: Parent, phoneField: "phone" },
  { key: "student", label: "Student", model: Student, phoneField: "guardian_phone" },
];
const particularStaffModels = groupRoleModels.filter((group) =>
  ["teacher", "librarian", "accountant", "receptionist", "vice_admin"].includes(group.key)
);

const roleModelFilter = (group, school) => ({
  ...(group.filter ? group.filter(school) : { school }),
  ...(group.activeFilter || { status: { $ne: "Inactive" } }),
});

const asUniqueStrings = (value) => [...new Set(
  (Array.isArray(value) ? value : []).map((item) => String(item || "").trim()).filter(Boolean)
)];

const parseParticularEmailForm = (req) => new Promise((resolve, reject) => {
  const form = new formidable.IncomingForm({
    multiples: true,
    keepExtensions: true,
    maxFiles: EMAIL_MAX_FILES,
    maxFileSize: EMAIL_MAX_TOTAL_BYTES,
    maxTotalFileSize: EMAIL_MAX_TOTAL_BYTES,
  });
  form.parse(req, (error, fields, files) => {
    if (error) {
      error.uploadedFiles = Object.values(files || {}).flatMap((value) => Array.isArray(value) ? value : [value]).filter(Boolean);
      reject(error);
      return;
    }
    resolve({
      fields: Object.fromEntries(Object.entries(fields || {}).map(([key, value]) => [key, Array.isArray(value) ? value[0] : value])),
      files: files || {},
    });
  });
});

const getUploadedFiles = (files) =>
  Object.values(files || {}).flatMap((value) => Array.isArray(value) ? value : [value]).filter(Boolean);

const normalizeEmail = (value) => {
  const email = String(value || "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "";
};

const normalizePhone = (value) => {
  const phone = String(value || "").trim().replace(/[^\d+]/g, "");
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15 ? phone : "";
};

const getActiveStaff = async (school) => {
  const records = await HumanResource.find({
    school,
    resource: { $in: ["add-staff", "manage-staff"] },
    status: { $ne: "Inactive" },
  }).select("_id resource status data").lean();
  const seen = new Set();
  return records.filter((record) => {
    const data = record.data || {};
    const identity = String(data.username || data.email || data.contactNumber || record._id).trim().toLowerCase();
    if (seen.has(identity)) return false;
    seen.add(identity);
    return true;
  });
};

const getGroupMessageRoles = async (school) => {
  const [baseGroups, staff, roleRecords] = await Promise.all([
    Promise.all(groupRoleModels.map(async (group) => ({
      key: group.key,
      label: group.label,
      count: await group.model.countDocuments(roleModelFilter(group, school)),
    }))),
    getActiveStaff(school),
    RbacRole.find({ school, active: { $ne: false }, isSuperAdmin: { $ne: true } })
      .select("key name")
      .sort({ name: 1 })
      .lean(),
  ]);
  const rbacRoles = roleRecords.filter((role) => !isDuplicateTeacherRole(role));
  const baseGroupsByLabel = new Map(
    baseGroups.map((group) => [normalizeRbacRoleKey(group.label), group])
  );
  const staffRoleGroups = new Map();
  const designations = new Map();
  for (const record of staff) {
    const staffRole = canonicalRbacRoleName(record.data?.staffRole);
    if (staffRole) {
      const baseGroup = baseGroupsByLabel.get(normalizeRbacRoleKey(staffRole));
      if (baseGroup) {
        baseGroup.count += 1;
      } else {
        const roleKey = normalizeRbacRoleKey(record.data?.rbacRoleKey || staffRole);
        const key = `staff-role:${roleKey}`;
        const existing = staffRoleGroups.get(key);
        staffRoleGroups.set(key, {
          key,
          label: staffRole,
          count: (existing?.count || 0) + 1,
        });
      }
    }

    const designation = String(record.data?.designation || "").trim();
    if (!designation) continue;
    const key = `designation:${designation.toLowerCase()}`;
    designations.set(key, {
      key,
      label: designation,
      count: (designations.get(key)?.count || 0) + 1,
    });
  }
  const groups = baseGroups.filter((group) => group.count > 0);
  const groupKeys = new Set(groups.map((group) => group.key));
  for (const role of rbacRoles) {
    const roleName = canonicalRbacRoleName(role.name);
    const baseGroup = baseGroupsByLabel.get(normalizeRbacRoleKey(roleName));
    if (baseGroup) {
      if (!groupKeys.has(baseGroup.key)) {
        groups.push(baseGroup);
        groupKeys.add(baseGroup.key);
      }
      continue;
    }

    const key = `staff-role:${role.key}`;
    const staffRoleGroup = staffRoleGroups.get(key);
    groups.push(staffRoleGroup || { key, label: roleName, count: 0 });
    groupKeys.add(key);
  }
  for (const group of staffRoleGroups.values()) {
    if (!groupKeys.has(group.key)) {
      groups.push(group);
      groupKeys.add(group.key);
    }
  }
  if (staff.length) groups.push({ key: "employee", label: "Employee", count: staff.length });
  groups.push(...designations.values());
  return groups.filter((group) => !isDuplicateTeacherRole({ key: group.key, name: group.label }));
};

const recipientFromRecord = (record, phoneField = "phone") => {
  const data = record.data || {};
  const email = normalizeEmail(record.email || data.email || data.username);
  const phone = normalizePhone(record[phoneField] || data.contactNumber || data.whatsappNumber || data.phone);
  return {
    id: String(record._id),
    name: String(record.name || record.owner_name || data.name || data.fullName || data.username || ""),
    email,
    phone,
  };
};

const studentAdmissionRecipient = (student) => {
  const parent = student.parentUser?.status === "Inactive" ? null : student.parentUser;
  return {
    id: String(student._id),
    name: `${student.firstName || ""} ${student.lastName || ""}`.trim() || student.username || student.admissionNo || "",
    email: normalizeEmail(parent?.email || student.email),
    phone: normalizePhone(
      parent?.phone ||
        student.whatsappNumber ||
        student.mobileNumber ||
        student.smsNumber ||
        student.alternateMobileNumber
    ),
  };
};

const getSchoolMailConfig = async (school) => {
  const record = await MasterConfiguration.findOne({
    school,
    module: "mail-settings",
    active: { $ne: false },
    "data.isDefault": true,
  }).lean() || await MasterConfiguration.findOne({
    school,
    module: "mail-settings",
    active: { $ne: false },
  }).sort({ createdAt: -1 }).lean();
  const data = record?.data || {};
  if (!data.host || !data.username || !data.password || !normalizeEmail(data.fromEmail || data.username)) {
    const error = new Error("Configure valid school email settings before sending email");
    error.statusCode = 400;
    throw error;
  }
  return data;
};

const deliverSchoolEmail = (settings, { emails, subject, message, attachments = [] }) => {
  const transporter = nodemailer.createTransport({
    host: settings.host,
    port: Number(settings.port || 587),
    secure: settings.secure === true || Number(settings.port) === 465,
    auth: { user: settings.username, pass: settings.password },
    connectionTimeout: Number(settings.timeoutSeconds || 10) * 1000,
  });
  return transporter.sendMail({
    from: `"${settings.fromName || "School"}" <${settings.fromEmail || settings.username}>`,
    replyTo: settings.replyToEmail || undefined,
    bcc: emails.join(","),
    subject,
    text: message,
    ...(attachments.length ? { attachments } : {}),
  });
};

const normalizeStaffRecord = (record, type, role, phoneField) => {
  const person = recipientFromRecord(record, phoneField);
  return {
    id: `${type}:${person.id}`,
    name: person.name,
    role,
    designation: String(record.data?.designation || ""),
    hasEmail: Boolean(person.email),
    hasPhone: Boolean(person.phone),
  };
};

const searchParticularStaffRecords = async (school, query) => {
  const matcher = query ? new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") : null;
  const modelResults = await Promise.all(particularStaffModels.map(async (group) => {
    const filter = roleModelFilter(group, school);
    if (matcher && !matcher.test(group.label)) filter.$or = [{ name: matcher }, { email: matcher }];
    const records = await group.model.find(filter)
      .select("_id name email phone")
      .sort({ firstName: 1, lastName: 1 })
      .limit(50)
      .lean();
    return records.map((record) => normalizeStaffRecord(record, group.key, group.label, group.phoneField));
  }));
  const staffRecords = await getActiveStaff(school);
  const matchingStaff = staffRecords.filter((record) => {
    if (!matcher) return true;
    const data = record.data || {};
    return [data.name, data.staffRole, data.designation, data.username, data.email, data.contactNumber]
      .some((value) => matcher.test(String(value || "")));
  }).map((record) => normalizeStaffRecord(
    record,
    "employee",
    record.data?.staffRole || "Employee",
    "phone"
  ));
  return [...modelResults.flat(), ...matchingStaff]
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 50);
};

const normalizeRecord = (record) => {
  const base = record && typeof record.toObject === "function" ? record.toObject() : record || {};
  const payload = base.data || {};

  return {
    ...payload,
    _id: base._id,
    school: base.school,
    resource: base.resource,
    status: payload.status || base.status || "Sent",
    createdAt: payload.createdAt || base.createdAt,
    updatedAt: payload.updatedAt || base.updatedAt,
    createdBy: base.createdBy,
    recipientCount: payload.recipientCount ?? (Array.isArray(payload.recipients) ? payload.recipients.length : 0),
  };
};

const parseHolidayDate = (value, label) => {
  const dateText = String(value || "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText)) {
    throw Object.assign(new Error(`${label} is required and must be a valid date.`), { statusCode: 400 });
  }
  const date = new Date(`${dateText}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== dateText) {
    throw Object.assign(new Error(`${label} must be a valid date.`), { statusCode: 400 });
  }
  return dateText;
};

const validateHolidayData = (input, fallbackStatus = "Active") => {
  const holidayName = String(input?.holidayName || "").trim();
  const description = String(input?.description || "").trim();
  const fromDate = parseHolidayDate(input?.fromDate, "From Date");
  const toDate = parseHolidayDate(input?.toDate, "To Date");
  const status = String(input?.status || fallbackStatus);
  if (!holidayName) throw Object.assign(new Error("Holiday Name is required."), { statusCode: 400 });
  if (holidayName.length > 150) throw Object.assign(new Error("Holiday Name cannot exceed 150 characters."), { statusCode: 400 });
  if (description.length > 2000) throw Object.assign(new Error("Description cannot exceed 2,000 characters."), { statusCode: 400 });
  if (toDate < fromDate) throw Object.assign(new Error("To Date cannot be before From Date."), { statusCode: 400 });
  if (!["Active", "Inactive"].includes(status)) {
    throw Object.assign(new Error("Status must be Active or Inactive."), { statusCode: 400 });
  }
  const fromTimestamp = Date.parse(`${fromDate}T00:00:00.000Z`);
  const toTimestamp = Date.parse(`${toDate}T00:00:00.000Z`);
  return {
    holidayName,
    fromDate,
    toDate,
    noOfDays: Math.floor((toTimestamp - fromTimestamp) / 86400000) + 1,
    description,
    status,
  };
};

const parseEventRequest = (req) => new Promise((resolve, reject) => {
  if (!String(req.headers["content-type"] || "").includes("multipart/form-data")) {
    resolve({ data: req.body || {}, file: null });
    return;
  }
  const form = new formidable.IncomingForm({
    multiples: false,
    keepExtensions: true,
    maxFileSize: EVENT_MAX_IMAGE_BYTES,
  });
  form.parse(req, (error, fields, files) => {
    if (error) {
      error.statusCode = error.statusCode || 400;
      reject(error);
      return;
    }
    let data = {};
    try {
      data = JSON.parse(Array.isArray(fields.data) ? fields.data[0] : fields.data || "{}");
    } catch {
      reject(Object.assign(new Error("Invalid event form data."), { statusCode: 400 }));
      return;
    }
    const uploaded = Array.isArray(files.eventImage) ? files.eventImage[0] : files.eventImage;
    resolve({ data, file: uploaded || null });
  });
});

const parseGalleryUpload = (req) => new Promise((resolve, reject) => {
  if (!String(req.headers["content-type"] || "").includes("multipart/form-data")) {
    reject(Object.assign(new Error("Choose an image to upload."), { statusCode: 400 }));
    return;
  }
  const form = new formidable.IncomingForm({
    multiples: false,
    keepExtensions: true,
    maxFileSize: 5 * 1024 * 1024,
    maxTotalFileSize: 5 * 1024 * 1024,
  });
  form.parse(req, (error, fields, files) => {
    const file = Array.isArray(files?.image) ? files.image[0] : files?.image;
    if (error) {
      error.statusCode = error.statusCode || (error.httpCode === 413 || error.code === 1009 ? 413 : 400);
      error.uploadedFile = file;
      reject(error);
      return;
    }
    resolve(file || null);
  });
});

const validateEventData = (input, fallback = {}) => {
  const eventName = String(input?.eventName || "").trim();
  const description = String(input?.description || "").trim();
  const fromDate = parseHolidayDate(input?.fromDate, "From Date");
  const toDate = parseHolidayDate(input?.toDate, "To Date");
  const status = String(input?.status || fallback.status || "Active");
  const eventImage = String(input?.eventImage || fallback.eventImage || input?.imageUrl || "").trim();
  if (!eventName) throw Object.assign(new Error("Event Name is required."), { statusCode: 400 });
  if (eventName.length > 150) throw Object.assign(new Error("Event Name cannot exceed 150 characters."), { statusCode: 400 });
  if (description.length > 2000) throw Object.assign(new Error("Description cannot exceed 2,000 characters."), { statusCode: 400 });
  if (toDate < fromDate) throw Object.assign(new Error("To Date cannot be before From Date."), { statusCode: 400 });
  if (eventImage.length > 2048) throw Object.assign(new Error("Event Image URL is too long."), { statusCode: 400 });
  if (!["Active", "Inactive"].includes(status)) {
    throw Object.assign(new Error("Status must be Active or Inactive."), { statusCode: 400 });
  }
  const fromTimestamp = Date.parse(`${fromDate}T00:00:00.000Z`);
  const toTimestamp = Date.parse(`${toDate}T00:00:00.000Z`);
  return {
    eventName,
    eventImage,
    fromDate,
    toDate,
    noOfDays: Math.floor((toTimestamp - fromTimestamp) / 86400000) + 1,
    description,
    status,
  };
};

const normalizeEventRecord = (record) => {
  const normalized = normalizeRecord(record);
  return {
    ...normalized,
    eventImage: normalized.eventImage || normalized.imageUrl || "",
  };
};

const calendarDate = (value) => {
  if (!value) return "";
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString().slice(0, 10);
  const dateText = String(value).trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(dateText) ? dateText : "";
};

const validatePopupData = (input) => {
  const title = String(input?.title || "").trim();
  const message = String(input?.message || "").trim();
  const fromDate = input?.fromDate ? parseHolidayDate(input.fromDate, "From Date") : "";
  const toDate = input?.toDate ? parseHolidayDate(input.toDate, "To Date") : "";
  const rawPopup = input?.isAppPopup;
  if (!title) throw Object.assign(new Error("Title is required."), { statusCode: 400 });
  if (!message) throw Object.assign(new Error("Message is required."), { statusCode: 400 });
  if (title.length > 150) throw Object.assign(new Error("Title cannot exceed 150 characters."), { statusCode: 400 });
  if (message.length > 10000) throw Object.assign(new Error("Message cannot exceed 10,000 characters."), { statusCode: 400 });
  if (fromDate && toDate && toDate < fromDate) {
    throw Object.assign(new Error("To Date cannot be before From Date."), { statusCode: 400 });
  }
  if (rawPopup !== undefined && rawPopup !== null && typeof rawPopup !== "boolean" && rawPopup !== "true" && rawPopup !== "false") {
    throw Object.assign(new Error("Is App Popup must be a boolean value."), { statusCode: 400 });
  }
  return {
    title,
    message,
    fromDate,
    toDate,
    isAppPopup: rawPopup === true || rawPopup === "true",
  };
};

const validateHomeContentData = (input) => {
  const title = String(input?.title || "").trim();
  const description = String(input?.description || "").trim();
  const type = String(input?.type || "").trim();
  const placement = String(input?.placement || "").trim();
  const target = String(input?.target || "").trim();
  const linkUrl = String(input?.linkUrl || "").trim();
  const startDate = input?.startDate ? parseHolidayDate(input.startDate, "Start Date") : "";
  const endDate = input?.endDate ? parseHolidayDate(input.endDate, "End Date") : "";
  const positionText = String(input?.position ?? "").trim();
  const rawActive = input?.active;
  const active = rawActive === undefined || rawActive === null
    ? true
    : rawActive === true || rawActive === "true";

  if (!title) throw Object.assign(new Error("Title is required."), { statusCode: 400 });
  if (title.length > 150) throw Object.assign(new Error("Title cannot exceed 150 characters."), { statusCode: 400 });
  if (description.length > 5000) throw Object.assign(new Error("Description cannot exceed 5,000 characters."), { statusCode: 400 });
  if (!HOME_CONTENT_OPTIONS.contentTypes.includes(type)) {
    throw Object.assign(new Error("Select Image or Video as the content type."), { statusCode: 400 });
  }
  if (!HOME_CONTENT_OPTIONS.placements.includes(placement)) {
    throw Object.assign(new Error("Select a valid content placement."), { statusCode: 400 });
  }
  if (!HOME_CONTENT_OPTIONS.targets.includes(target)) {
    throw Object.assign(new Error("Select a valid content target."), { statusCode: 400 });
  }
  if (startDate && endDate && endDate < startDate) {
    throw Object.assign(new Error("End Date cannot be before Start Date."), { statusCode: 400 });
  }
  if (positionText) {
    const positionNumber = Number(positionText);
    if (!Number.isInteger(positionNumber) || positionNumber < 0) {
      throw Object.assign(new Error("Position must be a non-negative whole number."), { statusCode: 400 });
    }
  }
  if (linkUrl) {
    if (linkUrl.length > 2048) throw Object.assign(new Error("Link URL cannot exceed 2,048 characters."), { statusCode: 400 });
    try {
      const parsed = new URL(linkUrl);
      if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("Invalid URL protocol.");
    } catch {
      throw Object.assign(new Error("Enter a valid http or https Link URL."), { statusCode: 400 });
    }
  }
  if (rawActive !== undefined && rawActive !== null && typeof rawActive !== "boolean" && rawActive !== "true" && rawActive !== "false") {
    throw Object.assign(new Error("Active must be a boolean value."), { statusCode: 400 });
  }
  return {
    title,
    description,
    type,
    placement,
    target,
    position: positionText ? Number(positionText) : "",
    linkUrl,
    startDate,
    endDate,
    active,
  };
};

const normalizeHomeContentRecord = (record) => {
  const entry = record.data || {};
  return {
    ...normalizeRecord(record),
    title: String(entry.title || ""),
    description: String(entry.description || ""),
    type: String(entry.type || ""),
    placement: String(entry.placement || ""),
    target: String(entry.target || ""),
    position: entry.position ?? "",
    linkUrl: String(entry.linkUrl || ""),
    startDate: calendarDate(entry.startDate),
    endDate: calendarDate(entry.endDate),
    active: entry.active !== false && entry.status !== "Inactive" && record.status !== "Inactive",
  };
};

const normalizeSmsStudentUsernameRecord = (student) => {
  const admissionNo = String(student.admissionNo || "");
  const emailPrefix = student.studentUser?.email ? String(student.studentUser.email).split("@")[0] : "";
  const username = String(student.username || emailPrefix || (admissionNo ? `std${admissionNo}` : ""));
  const name = [student.firstName, student.lastName].filter(Boolean).join(" ");
  const contact = [
    student.smsNumber,
    student.mobileNumber,
    student.whatsappNumber,
    student.alternateMobileNumber,
    student.studentUser?.guardian_phone,
  ].map(normalizePhone).find(Boolean) || "";
  return {
    _id: String(student._id),
    username,
    classId: String(student.class?._id || student.class || ""),
    className: String(student.class?.class_text || ""),
    section: String(student.section || student.class?.section?.name || ""),
    rollNumber: String(student.rollNumber || ""),
    name,
    fatherName: String(student.fatherName || ""),
    contact,
    admissionNo,
    biometricId: String(student.biometricId || ""),
    canSend: Boolean(username && contact),
  };
};

const normalizeSmsStaffUsernameRecord = (record) => {
  const data = record.data || {};
  const email = String(data.email || "").trim();
  const username = String(data.username || (email.includes("@") ? email.split("@")[0] : "") || data.employeeNo || "");
  const contact = [data.contactNumber, data.phone].map(normalizePhone).find(Boolean) || "";
  const whatsappNumber = normalizePhone(data.whatsappNumber);
  const status = String(record.status || "Active");
  return {
    _id: String(record._id),
    username,
    name: String(data.name || data.fullName || ""),
    gender: String(data.gender || ""),
    role: String(data.staffRole || data.role || "Employee"),
    contact,
    whatsappNumber,
    department: String(data.department || ""),
    designation: String(data.designation || ""),
    status,
    canSend: status === "Active" && Boolean(username && contact),
  };
};

const normalizeCalendarRecord = (record) => {
  const data = record.data || {};
  const resource = record.resource;
  const typeValue = String(data.type || "").toLowerCase();
  const type = resource === "holidays" || typeValue === "holiday"
    ? "Holiday"
    : typeValue === "exam" ? "Exam" : "Event";
  const fromDate = calendarDate(data.fromDate || data.date);
  if (!fromDate) return null;
  return {
    id: String(record._id),
    title: String(data.holidayName || data.eventName || data.title || "Event"),
    type,
    fromDate,
    toDate: calendarDate(data.toDate) || fromDate,
    description: String(data.description || ""),
    startTime: String(data.startTime || ""),
    endTime: String(data.endTime || ""),
    status: data.status || record.status || "Active",
  };
};

const normalizeSchoolEvent = (record) => {
  const fromDate = calendarDate(record.date);
  if (!fromDate) return null;
  const isHoliday = String(record.category || "").toLowerCase() === "holiday";
  return {
    id: String(record._id),
    title: String(record.title || (isHoliday ? "Holiday" : "Event")),
    type: isHoliday ? "Holiday" : "Event",
    fromDate,
    toDate: calendarDate(record.endDate) || fromDate,
    description: String(record.description || record.location || ""),
    startTime: String(record.time || ""),
    endTime: "",
    status: record.status || "Active",
  };
};

const normalizeExamSchedule = (schedule) => {
  const description = [
    schedule.className,
    schedule.section,
    schedule.session,
  ].filter(Boolean).join(" · ");
  const subjects = Array.isArray(schedule.subjects) ? schedule.subjects : [];
  const entries = subjects.flatMap((subject, index) => {
    const date = calendarDate(subject.date || schedule.startDate);
    if (!date) return [];
    return [{
      id: `${schedule._id}:${subject._id || index}`,
      title: [schedule.examName, subject.subjectName].filter(Boolean).join(" - "),
      type: "Exam",
      fromDate: date,
      toDate: date,
      description,
      startTime: String(subject.startTime || ""),
      endTime: String(subject.endTime || ""),
      status: schedule.status || "Active",
    }];
  });
  if (!subjects.length) {
    const date = calendarDate(schedule.startDate);
    if (date) {
      entries.push({
        id: String(schedule._id),
        title: String(schedule.examName || "Exam"),
        type: "Exam",
        fromDate: date,
        toDate: calendarDate(schedule.endDate) || date,
        description,
        startTime: "",
        endTime: "",
        status: schedule.status || "Active",
      });
    }
  }
  return entries;
};

module.exports = {
  smsStaffUsernameOptions: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      const staff = await getActiveStaff(school);
      const roles = [...new Set(staff
        .map((record) => String(record.data?.staffRole || record.data?.role || "Employee").trim())
        .filter(Boolean))].sort((a, b) => a.localeCompare(b));
      return res.json({ success: true, data: { roles } });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load staff username filters", error: error.message });
    }
  },

  searchSmsStaffUsernames: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      const role = String(req.query.role || "").trim().slice(0, 100).toLowerCase();
      const username = String(req.query.username || "").trim().slice(0, 100).toLowerCase();
      const query = String(req.query.q || "").trim().slice(0, 100).toLowerCase();
      const phoneQuery = query.replace(/\D/g, "");
      const records = (await getActiveStaff(school))
        .map(normalizeSmsStaffUsernameRecord)
        .filter((record) => {
          if (role && record.role.toLowerCase() !== role) return false;
          if (username && !record.username.toLowerCase().includes(username)) return false;
          if (query) {
            const textMatches = [record.name, record.contact, record.designation]
              .some((value) => value.toLowerCase().includes(query));
            const phoneMatches = phoneQuery
              && record.contact.replace(/\D/g, "").includes(phoneQuery);
            if (!textMatches && !phoneMatches) return false;
          }
          return true;
        })
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
      return res.json({ success: true, data: records });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to search staff usernames", error: error.message });
    }
  },

  sendSmsStaffUsernames: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const staffIds = asUniqueStrings(req.body?.staffIds);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!staffIds.length) return res.status(400).json({ success: false, message: "Select at least one staff member." });
      if (staffIds.length > 100) return res.status(400).json({ success: false, message: "You can select a maximum of 100 staff members per SMS batch." });
      if (!staffIds.every((id) => mongoose.Types.ObjectId.isValid(id))) {
        return res.status(400).json({ success: false, message: "One or more selected staff members are invalid." });
      }

      const activeStaff = await getActiveStaff(school);
      const selectedStaff = activeStaff
        .filter((record) => staffIds.includes(String(record._id)))
        .map((record) => ({ record, person: normalizeSmsStaffUsernameRecord(record) }));
      if (selectedStaff.length !== staffIds.length) {
        return res.status(400).json({ success: false, message: "One or more selected staff members are no longer available." });
      }
      if (selectedStaff.some(({ person }) => person.status !== "Active")) {
        return res.status(400).json({ success: false, message: "Only active staff can receive username SMS." });
      }
      if (selectedStaff.some(({ person }) => !person.username)) {
        return res.status(400).json({ success: false, message: "Every selected staff member must have a username." });
      }
      if (selectedStaff.some(({ person }) => !person.contact)) {
        return res.status(400).json({ success: false, message: "Every selected staff member must have a valid contact number." });
      }

      const template = (await loadSchoolSmsTemplateOptions(school))
        .find((item) => String(item.name || "").toLowerCase() === "staff username");
      if (!template) return res.status(400).json({ success: false, message: "The active Staff username SMS template is unavailable." });
      const schoolRecord = await School.findById(school).select("school_name owner_name").lean();
      const schoolName = schoolRecord?.school_name || schoolRecord?.owner_name || "";
      const recipients = selectedStaff.map(({ person }) => {
        const message = template.content.replace(/\{([^}]+)\}/g, (match, token) => ({
          staff_name: person.name,
          username: person.username,
          school_name: schoolName,
          regards: schoolName,
        })[token.toLowerCase()] ?? match);
        return {
          id: person._id,
          name: person.name,
          username: person.username,
          phone: person.contact,
          address: person.contact,
          message,
        };
      });
      if (recipients.some((recipient) => recipient.message.length > 160)) {
        return res.status(400).json({ success: false, message: "The Staff username SMS template exceeds 160 characters for a selected staff member." });
      }

      const record = await Communication.create({
        school,
        resource: "sms-staff-username",
        data: {
          channel: "sms",
          messageType: "staff-username",
          templateKey: "staff-username",
          recipientCount: recipients.length,
          recipients,
          status: "Pending",
          queuedAt: new Date().toISOString(),
        },
        createdBy: req.user.id,
      });
      return res.status(201).json({
        success: true,
        data: { _id: String(record._id), recipientCount: recipients.length, status: "Pending" },
        message: `Username SMS queued for ${recipients.length} staff member(s); an SMS gateway is required for delivery.`,
      });
    } catch (error) {
      return res.status(error.statusCode || 500).json({ success: false, message: error.message || "Unable to queue staff username SMS" });
    }
  },

  smsStudentUsernameOptions: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      const activeStudents = { school, status: "Active", isDisabled: { $ne: true } };
      const [classes, studentTypes, genders] = await Promise.all([
        Class.find({ school, active: { $ne: false } })
          .select("_id class_text class_num section")
          .populate("section", "_id name")
          .sort({ class_num: 1, class_text: 1 })
          .lean(),
        StudentAdmission.distinct("studentType", activeStudents),
        StudentAdmission.distinct("gender", activeStudents),
      ]);
      const sections = new Map();
      const classOptions = classes.map((classRecord) => {
        const section = classRecord.section?._id
          ? { _id: String(classRecord.section._id), name: String(classRecord.section.name || "") }
          : null;
        if (section) sections.set(section._id, section);
        return {
          _id: String(classRecord._id),
          name: String(classRecord.class_text || ""),
          sections: section ? [section] : [],
        };
      });
      return res.json({
        success: true,
        data: {
          classes: classOptions,
          sections: [...sections.values()].sort((a, b) => a.name.localeCompare(b.name)),
          studentTypes: [...new Set(studentTypes.map((value) => String(value || "").trim()).filter(Boolean))].sort(),
          genders: [...new Set(genders.map((value) => String(value || "").trim()).filter(Boolean))].sort(),
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load student username filters", error: error.message });
    }
  },

  searchSmsStudentUsernames: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      const textFilters = ["username", "studentType", "gender", "rollNumber", "admissionNo", "q"];
      const values = Object.fromEntries(textFilters.map((field) => [field, String(req.query[field] || "").trim().slice(0, 100)]));
      const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const toMatcher = (value) => new RegExp(escapeRegex(value), "i");
      const filter = { school, status: "Active", isDisabled: { $ne: true } };
      const conditions = [];

      let classRecord = null;
      if (req.query.classId) {
        if (!mongoose.Types.ObjectId.isValid(req.query.classId)) {
          return res.status(400).json({ success: false, message: "Invalid class." });
        }
        classRecord = await Class.findOne({
          _id: req.query.classId,
          school,
          active: { $ne: false },
        }).select("_id class_text section").lean();
        if (!classRecord) return res.status(404).json({ success: false, message: "Class not found." });
        filter.class = classRecord._id;
      }

      if (req.query.sectionId) {
        if (!mongoose.Types.ObjectId.isValid(req.query.sectionId)) {
          return res.status(400).json({ success: false, message: "Invalid section." });
        }
        const sectionRecord = await Section.findOne({
          _id: req.query.sectionId,
          school,
          active: { $ne: false },
        }).select("_id name").lean();
        if (!sectionRecord) return res.status(404).json({ success: false, message: "Section not found." });
        if (classRecord && String(classRecord.section || "") !== String(sectionRecord._id)) {
          return res.status(400).json({ success: false, message: "Section must belong to the selected class." });
        }
        const sectionClasses = await Class.find({
          school,
          active: { $ne: false },
          section: sectionRecord._id,
        }).select("_id").lean();
        conditions.push({
          $or: [
            { section: sectionRecord.name },
            { class: { $in: sectionClasses.map((item) => item._id) } },
          ],
        });
      }

      if (values.studentType) filter.studentType = toMatcher(values.studentType);
      if (values.gender) filter.gender = toMatcher(values.gender);
      if (values.rollNumber) filter.rollNumber = toMatcher(values.rollNumber);
      if (values.admissionNo) filter.admissionNo = toMatcher(values.admissionNo);

      const usernameMatcher = values.username ? toMatcher(values.username) : null;
      const queryMatcher = values.q ? toMatcher(values.q) : null;
      const accountOr = [];
      if (usernameMatcher) accountOr.push({ email: usernameMatcher });
      if (queryMatcher) accountOr.push({ email: queryMatcher }, { name: queryMatcher }, { guardian_phone: queryMatcher });
      const accounts = accountOr.length
        ? await Student.find({ school, $or: accountOr }).select("_id").lean()
        : [];
      const accountIds = accounts.map((account) => account._id);

      if (usernameMatcher) {
        const usernameAdmissionMatcher = values.username.toLowerCase().startsWith("std") && values.username.length > 3
          ? toMatcher(values.username.slice(3))
          : usernameMatcher;
        conditions.push({
          $or: [
            { username: usernameMatcher },
            { admissionNo: usernameAdmissionMatcher },
            { rollNumber: usernameMatcher },
            ...(accountIds.length ? [{ studentUser: { $in: accountIds } }] : []),
          ],
        });
      }
      if (queryMatcher) {
        const queryAdmissionMatcher = values.q.toLowerCase().startsWith("std") && values.q.length > 3
          ? toMatcher(values.q.slice(3))
          : queryMatcher;
        const matchingClasses = await Class.find({ school, class_text: queryMatcher }).select("_id").lean();
        conditions.push({
          $or: [
            { username: queryMatcher },
            { firstName: queryMatcher },
            { lastName: queryMatcher },
            { fatherName: queryMatcher },
            { admissionNo: queryAdmissionMatcher },
            { rollNumber: queryMatcher },
            { biometricId: queryMatcher },
            { mobileNumber: queryMatcher },
            { smsNumber: queryMatcher },
            { whatsappNumber: queryMatcher },
            ...(accountIds.length ? [{ studentUser: { $in: accountIds } }] : []),
            ...(matchingClasses.length ? [{ class: { $in: matchingClasses.map((item) => item._id) } }] : []),
          ],
        });
      }
      if (conditions.length) filter.$and = conditions;

      const students = await StudentAdmission.find(filter)
        .select("_id username admissionNo rollNumber firstName lastName fatherName class section studentType gender biometricId mobileNumber smsNumber whatsappNumber alternateMobileNumber studentUser")
        .populate({
          path: "class",
          select: "class_text section",
          populate: { path: "section", select: "_id name" },
        })
        .populate("studentUser", "email guardian_phone")
        .sort({ firstName: 1, lastName: 1, rollNumber: 1, admissionNo: 1 })
        .lean();
      const data = students
        .map(normalizeSmsStudentUsernameRecord)
        .filter((student) => !usernameMatcher || toMatcher(values.username).test(student.username));
      return res.json({ success: true, data });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to search student usernames", error: error.message });
    }
  },

  sendSmsStudentUsernames: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const studentIds = asUniqueStrings(req.body?.studentIds);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!studentIds.length) return res.status(400).json({ success: false, message: "Select at least one student." });
      if (studentIds.length > 100) return res.status(400).json({ success: false, message: "You can select a maximum of 100 students per SMS batch." });
      if (!studentIds.every((id) => mongoose.Types.ObjectId.isValid(id))) {
        return res.status(400).json({ success: false, message: "One or more selected students are invalid." });
      }

      const students = await StudentAdmission.find({
        _id: { $in: studentIds },
        school,
        status: "Active",
        isDisabled: { $ne: true },
      })
        .select("_id username admissionNo rollNumber firstName lastName fatherName mobileNumber smsNumber whatsappNumber alternateMobileNumber studentUser")
        .populate("studentUser", "email guardian_phone")
        .lean();
      if (students.length !== studentIds.length) {
        return res.status(400).json({ success: false, message: "One or more selected students are no longer active." });
      }

      const template = (await loadSchoolSmsTemplateOptions(school))
        .find((item) => String(item.name || "").toLowerCase() === "student username");
      if (!template) return res.status(400).json({ success: false, message: "The active Student username SMS template is unavailable." });
      const schoolRecord = await School.findById(school).select("school_name owner_name").lean();
      const schoolName = schoolRecord?.school_name || schoolRecord?.owner_name || "";
      const recipients = students.map((student) => {
        const row = normalizeSmsStudentUsernameRecord(student);
        const message = template.content.replace(/\{([^}]+)\}/g, (match, token) => ({
          student_name: row.name,
          username: row.username,
          father_name: row.fatherName,
          school_name: schoolName,
          regards: schoolName,
        })[token.toLowerCase()] ?? match);
        return {
          id: row._id,
          name: row.name,
          username: row.username,
          phone: row.contact,
          address: row.contact,
          message,
        };
      });
      if (recipients.some((recipient) => !recipient.username)) {
        return res.status(400).json({ success: false, message: "Every selected student must have a username." });
      }
      if (recipients.some((recipient) => !recipient.phone)) {
        return res.status(400).json({ success: false, message: "Every selected student must have a valid contact number." });
      }
      if (recipients.some((recipient) => recipient.message.length > 160)) {
        return res.status(400).json({ success: false, message: "The Student username SMS template exceeds 160 characters for a selected student." });
      }

      const record = await Communication.create({
        school,
        resource: "sms-student-username",
        data: {
          channel: "sms",
          messageType: "student-username",
          templateKey: "student-username",
          recipientCount: recipients.length,
          recipients,
          status: "Pending",
          queuedAt: new Date().toISOString(),
        },
        createdBy: req.user.id,
      });
      return res.status(201).json({
        success: true,
        data: { _id: String(record._id), recipientCount: recipients.length, status: "Pending" },
        message: `Username SMS queued for ${recipients.length} student(s); an SMS gateway is required for delivery.`,
      });
    } catch (error) {
      return res.status(error.statusCode || 500).json({ success: false, message: error.message || "Unable to queue student username SMS" });
    }
  },

  homeContentOptions: async (req, res) => {
    try {
      if (!getSchoolId(req)) return res.status(403).json({ success: false, message: "School context is required." });
      return res.json({ success: true, data: HOME_CONTENT_OPTIONS });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load home content options", error: error.message });
    }
  },

  listHomeContent: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      const filters = ["placement", "target", "type"];
      for (const field of filters) {
        const value = String(req.query[field] || "");
        if (value && !HOME_CONTENT_OPTIONS[
          field === "type" ? "contentTypes" : field === "placement" ? "placements" : "targets"
        ].includes(value)) {
          return res.status(400).json({ success: false, message: `Invalid ${field} filter.` });
        }
      }
      const records = await Communication.find({ school, resource: "home-content" })
        .sort({ "data.position": 1, createdAt: -1 })
        .lean();
      const data = records
        .filter((record) => {
          const entry = record.data || {};
          return filters.every((field) => !req.query[field] || String(entry[field] || "") === String(req.query[field]));
        })
        .map(normalizeHomeContentRecord);
      return res.json({ success: true, data });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load home content", error: error.message });
    }
  },

  createHomeContent: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      const data = validateHomeContentData(req.body);
      const record = await Communication.create({
        school,
        resource: "home-content",
        data,
        status: data.active ? "Active" : "Inactive",
        createdBy: req.user.id,
      });
      return res.status(201).json({
        success: true,
        data: normalizeHomeContentRecord(record),
        message: "Home content created successfully.",
      });
    } catch (error) {
      return res.status(error.statusCode || 500).json({ success: false, message: error.message || "Unable to create home content" });
    }
  },

  updateHomeContent: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid home content ID." });
      }
      const data = validateHomeContentData(req.body);
      const record = await Communication.findOneAndUpdate(
        { _id: req.params.id, school, resource: "home-content" },
        { $set: { data, status: data.active ? "Active" : "Inactive" } },
        { new: true, runValidators: true }
      );
      if (!record) return res.status(404).json({ success: false, message: "Home content not found." });
      return res.json({
        success: true,
        data: normalizeHomeContentRecord(record),
        message: "Home content updated successfully.",
      });
    } catch (error) {
      return res.status(error.statusCode || 500).json({ success: false, message: error.message || "Unable to update home content" });
    }
  },

  updateHomeContentActive: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const { active } = req.body || {};
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid home content ID." });
      }
      if (typeof active !== "boolean") {
        return res.status(400).json({ success: false, message: "Active must be a boolean value." });
      }
      const record = await Communication.findOneAndUpdate(
        { _id: req.params.id, school, resource: "home-content" },
        { $set: { "data.active": active, status: active ? "Active" : "Inactive" } },
        { new: true }
      );
      if (!record) return res.status(404).json({ success: false, message: "Home content not found." });
      return res.json({
        success: true,
        data: normalizeHomeContentRecord(record),
        message: `Home content ${active ? "activated" : "deactivated"}.`,
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to change home content status", error: error.message });
    }
  },

  deleteHomeContent: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid home content ID." });
      }
      const record = await Communication.findOneAndDelete({
        _id: req.params.id,
        school,
        resource: "home-content",
      });
      if (!record) return res.status(404).json({ success: false, message: "Home content not found." });
      return res.json({ success: true, data: { id: String(record._id) }, message: "Home content deleted successfully." });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to delete home content", error: error.message });
    }
  },

  listPopups: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const titleQuery = String(req.query.title || "").trim().toLowerCase();
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (titleQuery.length > 150) return res.status(400).json({ success: false, message: "Title search cannot exceed 150 characters." });

      const fromDate = req.query.fromDate ? parseHolidayDate(req.query.fromDate, "Start date") : "";
      const toDate = req.query.toDate ? parseHolidayDate(req.query.toDate, "End date") : "";
      if (fromDate && toDate && toDate < fromDate) {
        return res.status(400).json({ success: false, message: "End date cannot be before start date." });
      }

      const records = await Communication.find({ school, resource: "popups" }).sort({ createdAt: -1 }).lean();
      const data = records.filter((record) => {
        const popup = record.data || {};
        if (titleQuery && !String(popup.title || "").toLowerCase().includes(titleQuery)) return false;
        const entryFrom = calendarDate(popup.fromDate) || calendarDate(popup.toDate);
        const entryTo = calendarDate(popup.toDate) || entryFrom;
        if (fromDate && (!entryTo || entryTo < fromDate)) return false;
        if (toDate && (!entryFrom || entryFrom > toDate)) return false;
        return true;
      }).map((record) => ({
        ...normalizeRecord(record),
        isAppPopup: record.data?.isAppPopup === true || record.data?.isAppPopup === "true",
      }));
      return res.json({ success: true, data });
    } catch (error) {
      return res.status(error.statusCode || 500).json({ success: false, message: error.message || "Unable to search popups" });
    }
  },

  createPopup: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      const data = validatePopupData(req.body);
      const record = await Communication.create({
        school,
        resource: "popups",
        data,
        status: "Active",
        createdBy: req.user.id,
      });
      return res.status(201).json({
        success: true,
        data: { ...normalizeRecord(record), isAppPopup: data.isAppPopup },
        message: "Popup created successfully.",
      });
    } catch (error) {
      return res.status(error.statusCode || 500).json({ success: false, message: error.message || "Unable to create popup" });
    }
  },

  updatePopup: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid popup ID." });
      }
      const data = validatePopupData(req.body);
      const record = await Communication.findOneAndUpdate(
        { _id: req.params.id, school, resource: "popups" },
        { $set: { data } },
        { new: true, runValidators: true }
      );
      if (!record) return res.status(404).json({ success: false, message: "Popup not found." });
      return res.json({
        success: true,
        data: { ...normalizeRecord(record), isAppPopup: data.isAppPopup },
        message: "Popup updated successfully.",
      });
    } catch (error) {
      return res.status(error.statusCode || 500).json({ success: false, message: error.message || "Unable to update popup" });
    }
  },

  deletePopup: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid popup ID." });
      }
      const record = await Communication.findOneAndDelete({
        _id: req.params.id,
        school,
        resource: "popups",
      });
      if (!record) return res.status(404).json({ success: false, message: "Popup not found." });
      return res.json({ success: true, data: { id: String(record._id) }, message: "Popup deleted successfully." });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to delete popup", error: error.message });
    }
  },

  circularOptions: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      const [classes, sections] = await Promise.all([
        Class.find({ school, active: { $ne: false } })
        .select("_id class_text class_num section")
        .sort({ class_num: 1, class_text: 1 })
        .lean(),
        Section.find({ school, active: { $ne: false } })
          .select("_id name")
          .sort({ position: 1, name: 1 })
          .lean(),
      ]);
      const sectionOptions = sections.map((section) => ({ _id: String(section._id), name: section.name || "" }));
      return res.json({
        success: true,
        data: {
          classes: classes.map((classRecord) => ({
            _id: String(classRecord._id),
            name: classRecord.class_text || "",
            sections: sectionOptions,
          })),
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load circular options", error: error.message });
    }
  },

  listCirculars: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const audience = String(req.query.audience || "");
      const status = String(req.query.status || "Active");
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!["student", "staff"].includes(audience)) {
        return res.status(400).json({ success: false, message: "Audience must be student or staff." });
      }
      if (!["Active", "Inactive"].includes(status)) {
        return res.status(400).json({ success: false, message: "Status must be Active or Inactive." });
      }

      const fromDate = req.query.fromDate ? parseHolidayDate(req.query.fromDate, "Start date") : "";
      const toDate = req.query.toDate ? parseHolidayDate(req.query.toDate, "End date") : "";
      if (fromDate && toDate && toDate < fromDate) {
        return res.status(400).json({ success: false, message: "End date cannot be before start date." });
      }

      let className = "";
      if (req.query.classId) {
        if (!mongoose.Types.ObjectId.isValid(req.query.classId)) {
          return res.status(400).json({ success: false, message: "Invalid class." });
        }
        const classRecord = await Class.findOne({ _id: req.query.classId, school, active: { $ne: false } })
          .select("class_text")
          .lean();
        if (!classRecord) return res.status(404).json({ success: false, message: "Class not found." });
        className = classRecord.class_text || "";
      }
      let sectionName = "";
      if (req.query.sectionId) {
        if (!mongoose.Types.ObjectId.isValid(req.query.sectionId)) {
          return res.status(400).json({ success: false, message: "Invalid section." });
        }
        const sectionRecord = await Section.findOne({ _id: req.query.sectionId, school, active: { $ne: false } })
          .select("name")
          .lean();
        if (!sectionRecord) return res.status(404).json({ success: false, message: "Section not found." });
        sectionName = sectionRecord.name || "";
      }

      const records = await Communication.find({ school, resource: "circular" }).sort({ createdAt: -1 }).lean();
      const data = records.filter((record) => {
        const entry = record.data || {};
        const recordAudience = entry.audience || "student";
        const recordStatus = entry.status || record.status || "Active";
        if (recordAudience !== audience || recordStatus !== status) return false;
        if (className) {
          const classIds = Array.isArray(entry.classIds) ? entry.classIds : (entry.classId ? [entry.classId] : []);
          const classNames = Array.isArray(entry.classNames) ? entry.classNames : (entry.className ? [entry.className] : []);
          if (!classIds.includes(String(req.query.classId)) && !classNames.includes(className)) return false;
        }
        if (sectionName) {
          const sectionIds = Array.isArray(entry.sectionIds) ? entry.sectionIds : (entry.sectionId ? [entry.sectionId] : []);
          const sectionNames = Array.isArray(entry.sectionNames) ? entry.sectionNames : (entry.section ? [entry.section] : []);
          if (!sectionIds.includes(String(req.query.sectionId)) && !sectionNames.includes(sectionName)) return false;
        }
        const entryFrom = calendarDate(entry.fromDate);
        const entryTo = calendarDate(entry.toDate) || entryFrom;
        if (fromDate && (!entryTo || entryTo < fromDate)) return false;
        if (toDate && (!entryFrom || entryFrom > toDate)) return false;
        return true;
      }).map(normalizeRecord);
      return res.json({ success: true, data });
    } catch (error) {
      return res.status(error.statusCode || 500).json({ success: false, message: error.message || "Unable to search circulars" });
    }
  },

  myNotifications: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const userId = req.user?.id || req.user?._id;
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });

      const roleUpper = String(req.user?.portalRole || req.user?.role || "").trim().toUpperCase();
      const admissionFilter =
        roleUpper === "PARENT"
          ? { school, parentUser: userId }
          : { school, studentUser: userId };

      let admission = userId
        ? await StudentAdmission.findOne(admissionFilter).populate("class", "class_text class_num").lean().catch(() => null)
        : null;

      let studentDoc = null;
      if (!admission && roleUpper !== "PARENT" && userId && mongoose.Types.ObjectId.isValid(userId)) {
        studentDoc = await Student.findById(userId)
          .select("name email roll_number student_class")
          .populate("student_class", "class_text class_num")
          .lean()
          .catch(() => null);
        if (studentDoc) {
          const fallbackOr = [];
          if (studentDoc.email) fallbackOr.push({ email: studentDoc.email });
          if (studentDoc.roll_number) fallbackOr.push({ rollNumber: studentDoc.roll_number });
          if (fallbackOr.length > 0) {
            admission = await StudentAdmission.findOne({ school, $or: fallbackOr })
              .populate("class", "class_text class_num")
              .lean()
              .catch(() => null);
          }
        }
      }

      const studentIds = new Set(
        [userId, admission?._id, admission?.studentUser, studentDoc?._id]
          .filter(Boolean)
          .map(String)
      );
      const classId = admission?.class?._id ? String(admission.class._id) : studentDoc?.student_class?._id ? String(studentDoc.student_class._id) : "";
      const className = String(admission?.class?.class_text || studentDoc?.student_class?.class_text || "").trim();
      const classNameLower = className.toLowerCase();
      const section = String(admission?.section || "").trim();
      const sectionLower = section.toLowerCase();
      const admissionNo = String(admission?.admissionNo || "").trim();
      const admissionNoLower = admissionNo.toLowerCase();
      const studentName = admission
        ? `${admission.firstName || ""} ${admission.lastName || ""}`.trim()
        : studentDoc?.name || req.user?.name || req.user?.username || "Student";

      const [circularDocs, noticeDocs, directDocs, groupDocs, popupDocs] = await Promise.all([
        Communication.find({ school, resource: "circular", status: { $ne: "Inactive" } }).sort({ createdAt: -1 }).limit(200).lean().catch(() => []),
        Notice.find({ school, audience: "student" }).sort({ date: -1, _id: -1 }).limit(200).lean().catch(() => []),
        Communication.find({ school, resource: "particular-student", status: { $ne: "Inactive" } }).sort({ createdAt: -1 }).limit(100).lean().catch(() => []),
        Communication.find({ school, resource: "group-message", status: { $ne: "Inactive" } }).sort({ createdAt: -1 }).limit(100).lean().catch(() => []),
        Communication.find({ school, resource: "popups", status: { $ne: "Inactive" } }).sort({ createdAt: -1 }).limit(50).lean().catch(() => []),
      ]);

      const cleanList = (arr) =>
        (Array.isArray(arr) ? arr : [])
          .map((v) => String(v || "").trim())
          .filter((v) => v && v.toLowerCase() !== "all");

      const matchesClassSection = (entryClassIds, entryClassNames, entrySectionNames) => {
        const cIds = cleanList(entryClassIds);
        const cNames = cleanList(entryClassNames);
        const sNames = cleanList(entrySectionNames);

        if (cIds.length > 0 || cNames.length > 0) {
          if (classId || classNameLower) {
            const matchedClass =
              (classId && cIds.includes(classId)) ||
              (classNameLower && cNames.some((n) => n.toLowerCase() === classNameLower));
            if (!matchedClass) return false;
          }
        }
        if (sNames.length > 0 && sectionLower) {
          const matchedSection = sNames.some((n) => n.toLowerCase() === sectionLower);
          if (!matchedSection) return false;
        }
        return true;
      };

      const items = [];

      // 1. Circulars
      circularDocs.forEach((record) => {
        const d = record.data || {};
        const aud = String(d.audience || "student").toLowerCase();
        const st = String(d.status || record.status || "Active");
        if (aud === "staff" || st !== "Active") return;
        const cIds = Array.isArray(d.classIds) ? d.classIds : d.classId ? [d.classId] : [];
        const cNames = Array.isArray(d.classNames) ? d.classNames : d.className ? [d.className] : [];
        const sNames = Array.isArray(d.sectionNames) ? d.sectionNames : d.section ? [d.section] : [];
        if (!matchesClassSection(cIds, cNames, sNames)) return;

        items.push({
          _id: `circular-${record._id}`,
          sourceId: String(record._id),
          category: "circular",
          categoryLabel: "Circular",
          title: String(d.title || d.subject || "School Circular").trim(),
          message: String(d.message || d.description || "").trim(),
          fromDate: d.fromDate || "",
          toDate: d.toDate || "",
          attachmentUrl: String(d.attachmentUrl || "").trim(),
          classNames: cleanList(cNames),
          sectionNames: cleanList(sNames),
          date: d.fromDate || record.createdAt,
          createdAt: record.createdAt,
        });
      });

      // 2. Notices
      noticeDocs.forEach((n) => {
        const cIds = Array.isArray(n.classIds) ? n.classIds.map(String) : [];
        const cNames = Array.isArray(n.classNames) ? n.classNames : [];
        const sNames = Array.isArray(n.sectionNames) ? n.sectionNames : [];
        if (!matchesClassSection(cIds, cNames, sNames)) return;

        items.push({
          _id: `notice-${n._id}`,
          sourceId: String(n._id),
          category: "notice",
          categoryLabel: "Notice",
          title: String(n.title || "School Notice").trim(),
          message: String(n.message || "").trim(),
          fromDate: n.date || "",
          toDate: "",
          attachmentUrl: "",
          classNames: cleanList(cNames),
          sectionNames: cleanList(sNames),
          date: n.date || new Date(),
          createdAt: n.date || new Date(),
        });
      });

      // 3. Direct Messages (particular-student)
      directDocs.forEach((record) => {
        const d = record.data || {};
        const matchTokens = new Set();
        if (d.studentId) matchTokens.add(String(d.studentId));
        if (Array.isArray(d.studentIds)) d.studentIds.forEach((id) => matchTokens.add(String(id)));
        if (Array.isArray(d.students)) {
          d.students.forEach((s) => {
            if (typeof s === "string") matchTokens.add(s);
            else if (s && typeof s === "object") {
              if (s._id) matchTokens.add(String(s._id));
              if (s.id) matchTokens.add(String(s.id));
              if (s.studentId) matchTokens.add(String(s.studentId));
              if (s.admissionNo) matchTokens.add(String(s.admissionNo).toLowerCase());
            }
          });
        }
        if (Array.isArray(d.recipients)) {
          d.recipients.forEach((r) => {
            if (typeof r === "string") matchTokens.add(r);
            else if (r && typeof r === "object") {
              if (r._id) matchTokens.add(String(r._id));
              if (r.id) matchTokens.add(String(r.id));
              if (r.studentId) matchTokens.add(String(r.studentId));
              if (r.admissionNo) matchTokens.add(String(r.admissionNo).toLowerCase());
            }
          });
        }
        const matched =
          [...studentIds].some((id) => matchTokens.has(id)) ||
          (admissionNoLower && matchTokens.has(admissionNoLower));
        if (!matched) return;

        items.push({
          _id: `direct-${record._id}`,
          sourceId: String(record._id),
          category: "direct",
          categoryLabel: "Direct Message",
          title: String(d.title || d.subject || "Personal Notification").trim(),
          message: String(d.message || d.text || "").trim(),
          fromDate: "",
          toDate: "",
          attachmentUrl: String(d.attachmentUrl || "").trim(),
          classNames: [],
          sectionNames: [],
          date: record.createdAt,
          createdAt: record.createdAt,
        });
      });

      // 4. Group Messages
      groupDocs.forEach((record) => {
        const d = record.data || {};
        const roleTokens = [
          ...(Array.isArray(d.roles) ? d.roles : []),
          ...(Array.isArray(d.roleKeys) ? d.roleKeys : []),
          ...(Array.isArray(d.audience) ? d.audience : d.audience ? [d.audience] : []),
          ...(d.role ? [d.role] : []),
        ].map((r) => String(r || "").toLowerCase().trim()).filter(Boolean);

        const isForStudentOrParent =
          roleTokens.length === 0 ||
          roleTokens.some((r) => ["student", "students", "parent", "parents", "all"].includes(r));
        if (!isForStudentOrParent) return;

        const cIds = Array.isArray(d.classIds) ? d.classIds : d.classId ? [d.classId] : [];
        const cNames = Array.isArray(d.classNames) ? d.classNames : d.className ? [d.className] : [];
        const sNames = Array.isArray(d.sectionNames) ? d.sectionNames : d.section ? [d.section] : [];
        if (!matchesClassSection(cIds, cNames, sNames)) return;

        items.push({
          _id: `group-${record._id}`,
          sourceId: String(record._id),
          category: "group",
          categoryLabel: "Group Message",
          title: String(d.title || d.subject || "School Broadcast").trim(),
          message: String(d.message || d.text || "").trim(),
          fromDate: "",
          toDate: "",
          attachmentUrl: String(d.attachmentUrl || "").trim(),
          classNames: cleanList(cNames),
          sectionNames: cleanList(sNames),
          date: record.createdAt,
          createdAt: record.createdAt,
        });
      });

      // 5. Announcements / Popups
      popupDocs.forEach((record) => {
        const d = record.data || {};
        const target = String(d.target || d.audience || "All").toLowerCase();
        if (!["all", "student", "students", "parent", "parents"].includes(target)) return;

        items.push({
          _id: `announcement-${record._id}`,
          sourceId: String(record._id),
          category: "announcement",
          categoryLabel: "Announcement",
          title: String(d.title || d.heading || "School Announcement").trim(),
          message: String(d.description || d.message || d.content || "").trim(),
          fromDate: d.fromDate || d.startDate || "",
          toDate: d.toDate || d.endDate || "",
          attachmentUrl: String(d.imageUrl || d.attachmentUrl || d.link || "").trim(),
          classNames: [],
          sectionNames: [],
          date: d.fromDate || d.startDate || record.createdAt,
          createdAt: record.createdAt,
        });
      });

      items.sort((a, b) => new Date(b.createdAt || b.date || 0) - new Date(a.createdAt || a.date || 0));

      const summary = {
        total: items.length,
        circulars: items.filter((i) => i.category === "circular").length,
        notices: items.filter((i) => i.category === "notice" || i.category === "direct" || i.category === "group").length,
        direct: items.filter((i) => i.category === "direct").length,
        group: items.filter((i) => i.category === "group").length,
        announcements: items.filter((i) => i.category === "announcement").length,
        withAttachments: items.filter((i) => Boolean(i.attachmentUrl)).length,
      };

      return res.json({
        success: true,
        data: {
          student: {
            name: studentName,
            className,
            section,
            admissionNo,
          },
          summary,
          items,
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load notifications", error: error.message });
    }
  },

  listMyChatTickets: async (req, res) => {
    try {
      const ctx = await resolveStudentChatContext(req);
      if (!ctx.school) return res.status(403).json({ success: false, message: "School context is required." });

      const filter = buildStudentTicketScopeFilter(ctx);
      const tickets = await ChatTicket.find(filter).sort({ updatedAt: -1, createdAt: -1 }).limit(200).lean();

      const summary = {
        total: tickets.length,
        open: tickets.filter((t) => t.status === "Open" && !t.assignedTo).length,
        assigned: tickets.filter((t) => t.status === "In Progress" || (t.status === "Open" && Boolean(t.assignedTo))).length,
        closed: tickets.filter((t) => t.status === "Resolved" || t.status === "Closed").length,
      };

      return res.json({
        success: true,
        data: {
          student: {
            name: ctx.studentName,
            className: ctx.className,
            section: ctx.section,
            admissionNo: ctx.admissionNo,
          },
          categories: CHAT_SUPPORT_CATEGORIES,
          summary,
          tickets,
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load chat support tickets", error: error.message });
    }
  },

  createMyChatTicket: async (req, res) => {
    try {
      const ctx = await resolveStudentChatContext(req);
      if (!ctx.school) return res.status(403).json({ success: false, message: "School context is required." });

      const subject = String(req.body?.subject || "").trim();
      if (!subject) return res.status(400).json({ success: false, message: "Subject is required." });
      if (subject.length > 200) return res.status(400).json({ success: false, message: "Subject cannot exceed 200 characters." });

      const rawCat = String(req.body?.category || "General").trim();
      const matchedCat = CHAT_SUPPORT_CATEGORIES.find((c) => c.toLowerCase() === rawCat.toLowerCase()) || "General";
      const initialMsg = String(req.body?.message || "").trim();

      const messages = initialMsg
        ? [
            {
              senderId: ctx.userId && mongoose.Types.ObjectId.isValid(ctx.userId) ? ctx.userId : undefined,
              senderName: ctx.studentName,
              senderRole: ctx.roleUpper || "STUDENT",
              text: initialMsg.slice(0, 2000),
              createdAt: new Date(),
            },
          ]
        : [];

      const ticket = await ChatTicket.create({
        school: ctx.school,
        ticketNumber: buildChatTicketNumber(),
        subject,
        category: matchedCat,
        student: ctx.studentName,
        studentId: ctx.primaryStudentId,
        createdBy: ctx.userId && mongoose.Types.ObjectId.isValid(ctx.userId) ? ctx.userId : undefined,
        admissionNo: ctx.admissionNo,
        grade: ctx.className,
        section: ctx.section,
        assignedTo: "",
        status: "Open",
        messages,
      });

      return res.status(201).json({
        success: true,
        data: ticket,
        message: "Chat created successfully.",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to create chat", error: error.message });
    }
  },

  getMyChatTicket: async (req, res) => {
    try {
      const ctx = await resolveStudentChatContext(req);
      if (!ctx.school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid chat ticket id." });
      }

      const scope = buildStudentTicketScopeFilter(ctx);
      const ticket = await ChatTicket.findOne({ _id: req.params.id, ...scope }).lean();
      if (!ticket) return res.status(404).json({ success: false, message: "Chat ticket not found." });

      return res.json({ success: true, data: ticket });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load chat ticket", error: error.message });
    }
  },

  sendMyChatMessage: async (req, res) => {
    try {
      const ctx = await resolveStudentChatContext(req);
      if (!ctx.school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid chat ticket id." });
      }

      const text = String(req.body?.text || req.body?.message || "").trim();
      if (!text) return res.status(400).json({ success: false, message: "Message text is required." });
      if (text.length > 2000) return res.status(400).json({ success: false, message: "Message cannot exceed 2,000 characters." });

      const scope = buildStudentTicketScopeFilter(ctx);
      const ticket = await ChatTicket.findOne({ _id: req.params.id, ...scope });
      if (!ticket) return res.status(404).json({ success: false, message: "Chat ticket not found." });

      const senderName =
        ctx.roleUpper === "STUDENT" || ctx.roleUpper === "PARENT"
          ? ctx.studentName
          : req.user?.name || req.user?.owner_name || "Support Staff";

      ticket.messages.push({
        senderId: ctx.userId && mongoose.Types.ObjectId.isValid(ctx.userId) ? ctx.userId : undefined,
        senderName,
        senderRole: ctx.roleUpper || "STUDENT",
        text,
        createdAt: new Date(),
      });

      if (ticket.status === "Closed" || ticket.status === "Resolved") {
        ticket.status = "Open";
        ticket.reopened = true;
      }

      await ticket.save();
      return res.json({ success: true, data: ticket, message: "Message sent." });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to send message", error: error.message });
    }
  },

  updateMyChatTicketStatus: async (req, res) => {
    try {
      const ctx = await resolveStudentChatContext(req);
      if (!ctx.school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid chat ticket id." });
      }

      const scope = buildStudentTicketScopeFilter(ctx);
      const ticket = await ChatTicket.findOne({ _id: req.params.id, ...scope });
      if (!ticket) return res.status(404).json({ success: false, message: "Chat ticket not found." });

      const requestedStatus = req.body?.status ? String(req.body.status).trim() : "";
      if (requestedStatus) {
        if (!["Open", "Closed"].includes(requestedStatus)) {
          return res.status(400).json({ success: false, message: "Status must be Open or Closed." });
        }
        if (requestedStatus === "Open" && (ticket.status === "Closed" || ticket.status === "Resolved")) {
          ticket.reopened = true;
        }
        ticket.status = requestedStatus;
      }

      if (req.body?.rating !== undefined && req.body?.rating !== null && req.body?.rating !== "") {
        const rating = Number(req.body.rating);
        if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
          return res.status(400).json({ success: false, message: "Rating must be between 1 and 5." });
        }
        ticket.rating = Math.round(rating);
      }

      await ticket.save();
      return res.json({ success: true, data: ticket, message: "Chat updated." });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update chat status", error: error.message });
    }
  },

  myEvents: async (req, res) => {
    try {
      const ctx = await resolveStudentChatContext(req);
      if (!ctx.school) return res.status(403).json({ success: false, message: "School context is required." });

      const [commEvents, schoolEvents] = await Promise.all([
        Communication.find({ school: ctx.school, resource: "events", status: { $ne: "Inactive" } })
          .sort({ "data.fromDate": 1, createdAt: -1 })
          .limit(200)
          .lean()
          .catch(() => []),
        SchoolEvent.find({ school: ctx.school, status: { $ne: "cancelled" }, isPublic: { $ne: false } })
          .sort({ date: 1, createdAt: -1 })
          .limit(200)
          .lean()
          .catch(() => []),
      ]);

      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const parseMidnight = (val) => {
        if (!val) return null;
        if (val instanceof Date && !Number.isNaN(val.getTime())) {
          const d = new Date(val);
          d.setHours(0, 0, 0, 0);
          return d;
        }
        const s = String(val).trim().slice(0, 10);
        const parts = s.split("-").map(Number);
        if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
          return new Date(parts[0], parts[1] - 1, parts[2]);
        }
        const dt = new Date(val);
        if (Number.isNaN(dt.getTime())) return null;
        dt.setHours(0, 0, 0, 0);
        return dt;
      };

      const computePhase = (fromVal, toVal) => {
        const from = parseMidnight(fromVal);
        const to = parseMidnight(toVal) || from;
        if (!from) return { phase: "upcoming", daysUntil: null, noOfDays: 1 };
        const noOfDays = to && to >= from ? Math.floor((to - from) / 86400000) + 1 : 1;
        if (today < from) {
          return { phase: "upcoming", daysUntil: Math.round((from - today) / 86400000), noOfDays };
        }
        if (to && today > to) {
          return { phase: "past", daysUntil: -Math.round((today - to) / 86400000), noOfDays };
        }
        return { phase: "ongoing", daysUntil: 0, noOfDays };
      };

      const ownIdStrings = new Set([ctx.userId, ...ctx.studentIds].filter(Boolean).map(String));
      const extractRsvp = (attendees) => {
        const list = Array.isArray(attendees) ? attendees : [];
        const mine = list.find((a) => a && a.userId && ownIdStrings.has(String(a.userId)));
        const count = list.filter((a) => a && ["going", "interested"].includes(String(a.rsvpStatus || "").toLowerCase())).length;
        return { myRsvp: mine ? String(mine.rsvpStatus || "").toLowerCase() : "", attendeeCount: count };
      };

      const items = [];

      commEvents.forEach((rec) => {
        const d = rec.data || {};
        const st = String(d.status || rec.status || "Active");
        if (st === "Inactive") return;
        const fromDate = d.fromDate || d.date || rec.createdAt;
        const toDate = d.toDate || d.endDate || fromDate;
        const { phase, daysUntil, noOfDays } = computePhase(fromDate, toDate);
        const { myRsvp, attendeeCount } = extractRsvp(d.attendees);
        items.push({
          _id: `communication-${rec._id}`,
          source: "communication",
          sourceId: String(rec._id),
          title: String(d.eventName || d.title || "School Event").trim(),
          description: String(d.description || d.details || d.message || "").trim(),
          category: String(d.category || "school").trim().toLowerCase(),
          location: String(d.location || d.venue || "").trim(),
          time: String(d.time || d.eventTime || "").trim(),
          organizer: String(d.organizer || d.organizedBy || "").trim(),
          fromDate,
          toDate,
          noOfDays: Number(d.noOfDays) || noOfDays,
          image: String(d.eventImage || d.imageUrl || d.image || "").trim(),
          phase,
          daysUntil,
          myRsvp,
          attendeeCount,
          createdAt: rec.createdAt,
        });
      });

      schoolEvents.forEach((ev) => {
        const fromDate = ev.date || ev.createdAt;
        const toDate = ev.endDate || fromDate;
        const { phase, daysUntil, noOfDays } = computePhase(fromDate, toDate);
        const { myRsvp, attendeeCount } = extractRsvp(ev.attendees);
        items.push({
          _id: `event-${ev._id}`,
          source: "event",
          sourceId: String(ev._id),
          title: String(ev.title || "School Event").trim(),
          description: String(ev.description || "").trim(),
          category: String(ev.category || "other").trim().toLowerCase(),
          location: String(ev.location || "").trim(),
          time: String(ev.time || "").trim(),
          organizer: String(ev.organizer?.name || "").trim(),
          fromDate,
          toDate,
          noOfDays,
          image: String(ev.image || "").trim(),
          phase,
          daysUntil,
          myRsvp,
          attendeeCount,
          createdAt: ev.createdAt,
        });
      });

      const phaseOrder = { ongoing: 0, upcoming: 1, past: 2 };
      items.sort((a, b) => {
        const pa = phaseOrder[a.phase] ?? 3;
        const pb = phaseOrder[b.phase] ?? 3;
        if (pa !== pb) return pa - pb;
        const ta = new Date(a.fromDate || 0).getTime();
        const tb = new Date(b.fromDate || 0).getTime();
        return a.phase === "past" ? tb - ta : ta - tb;
      });

      const categories = [...new Set(items.map((i) => i.category).filter(Boolean))];
      const summary = {
        total: items.length,
        ongoing: items.filter((i) => i.phase === "ongoing").length,
        upcoming: items.filter((i) => i.phase === "upcoming").length,
        past: items.filter((i) => i.phase === "past").length,
        going: items.filter((i) => i.myRsvp === "going" || i.myRsvp === "interested").length,
      };

      return res.json({
        success: true,
        data: {
          student: {
            name: ctx.studentName,
            className: ctx.className,
            section: ctx.section,
            admissionNo: ctx.admissionNo,
          },
          summary,
          categories,
          events: items,
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load school events", error: error.message });
    }
  },

  rsvpMyEvent: async (req, res) => {
    try {
      const ctx = await resolveStudentChatContext(req);
      if (!ctx.school) return res.status(403).json({ success: false, message: "School context is required." });

      const source = String(req.params.source || "").toLowerCase();
      const id = req.params.id;
      const rsvpStatus = String(req.body?.rsvpStatus || "").toLowerCase();

      if (!["event", "communication"].includes(source)) {
        return res.status(400).json({ success: false, message: "Invalid event source." });
      }
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({ success: false, message: "Invalid event ID." });
      }
      if (!["going", "interested", "not_going"].includes(rsvpStatus)) {
        return res.status(400).json({ success: false, message: "Invalid RSVP status." });
      }

      const uid = String(ctx.userId || ctx.primaryStudentId || "");
      const upsertAttendee = (list = []) => {
        const next = Array.isArray(list) ? [...list] : [];
        const idx = next.findIndex((a) => a && String(a.userId || "") === uid);
        const entry = {
          userId: mongoose.Types.ObjectId.isValid(uid) ? new mongoose.Types.ObjectId(uid) : undefined,
          name: ctx.studentName,
          rsvpStatus,
          respondedAt: new Date(),
        };
        if (idx >= 0) next[idx] = { ...next[idx], ...entry };
        else next.push(entry);
        return next;
      };

      if (source === "event") {
        const ev = await SchoolEvent.findOne({ _id: id, school: ctx.school });
        if (!ev) return res.status(404).json({ success: false, message: "Event not found." });
        ev.attendees = upsertAttendee(ev.attendees);
        await ev.save();
        const attendeeCount = ev.attendees.filter((a) => ["going", "interested"].includes(String(a.rsvpStatus || "").toLowerCase())).length;
        return res.json({ success: true, data: { myRsvp: rsvpStatus, attendeeCount }, message: "RSVP updated successfully." });
      }

      const record = await Communication.findOne({ _id: id, school: ctx.school, resource: "events" });
      if (!record) return res.status(404).json({ success: false, message: "Event not found." });
      const data = record.data || {};
      const nextAttendees = upsertAttendee(data.attendees);
      record.data = { ...data, attendees: nextAttendees };
      record.markModified("data");
      await record.save();
      const attendeeCount = nextAttendees.filter((a) => ["going", "interested"].includes(String(a.rsvpStatus || "").toLowerCase())).length;
      return res.json({ success: true, data: { myRsvp: rsvpStatus, attendeeCount }, message: "RSVP updated successfully." });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update RSVP", error: error.message });
    }
  },

  myHolidays: async (req, res) => {
    try {
      const ctx = await resolveStudentChatContext(req);
      if (!ctx.school) return res.status(403).json({ success: false, message: "School context is required." });

      const [commHolidays, eventHolidays] = await Promise.all([
        Communication.find({ school: ctx.school, resource: "holidays", status: { $ne: "Inactive" } })
          .sort({ "data.fromDate": 1, createdAt: -1 })
          .limit(200)
          .lean()
          .catch(() => []),
        SchoolEvent.find({ school: ctx.school, category: "holiday", status: { $ne: "cancelled" }, isPublic: { $ne: false } })
          .sort({ date: 1, createdAt: -1 })
          .limit(100)
          .lean()
          .catch(() => []),
      ]);

      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const parseMidnight = (val) => {
        if (!val) return null;
        if (val instanceof Date && !Number.isNaN(val.getTime())) {
          const d = new Date(val);
          d.setHours(0, 0, 0, 0);
          return d;
        }
        const s = String(val).trim().slice(0, 10);
        const parts = s.split("-").map(Number);
        if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
          return new Date(parts[0], parts[1] - 1, parts[2]);
        }
        const dt = new Date(val);
        if (Number.isNaN(dt.getTime())) return null;
        dt.setHours(0, 0, 0, 0);
        return dt;
      };

      const buildItem = ({ _id, source, title, description, fromVal, toVal, explicitDays }) => {
        const from = parseMidnight(fromVal);
        const to = parseMidnight(toVal) || from;
        if (!from) return null;
        const computedDays = to && to >= from ? Math.floor((to - from) / 86400000) + 1 : 1;
        const noOfDays = Number(explicitDays) > 0 ? Number(explicitDays) : computedDays;

        let phase = "upcoming";
        let daysUntil = Math.round((from - today) / 86400000);
        if (today < from) {
          phase = "upcoming";
        } else if (to && today > to) {
          phase = "past";
          daysUntil = -Math.round((today - to) / 86400000);
        } else {
          phase = "ongoing";
          daysUntil = 0;
        }

        const monthKey = `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, "0")}`;
        const monthLabel = from.toLocaleDateString("en-IN", { month: "long", year: "numeric" });

        return {
          _id,
          source,
          title: String(title || "School Holiday").trim(),
          description: String(description || "").trim(),
          fromDate: from.toISOString(),
          toDate: (to || from).toISOString(),
          noOfDays,
          phase,
          daysUntil,
          monthKey,
          monthLabel,
        };
      };

      const holidays = [];

      commHolidays.forEach((rec) => {
        const d = rec.data || {};
        const st = String(d.status || rec.status || "Active");
        if (st === "Inactive") return;
        const item = buildItem({
          _id: `holiday-${rec._id}`,
          source: "communication",
          title: d.holidayName || d.title || d.name || "School Holiday",
          description: d.description || "",
          fromVal: d.fromDate || d.date,
          toVal: d.toDate || d.fromDate || d.date,
          explicitDays: d.noOfDays,
        });
        if (item) holidays.push(item);
      });

      eventHolidays.forEach((ev) => {
        const item = buildItem({
          _id: `event-${ev._id}`,
          source: "event",
          title: ev.title || "Holiday",
          description: ev.description || "",
          fromVal: ev.date,
          toVal: ev.endDate || ev.date,
          explicitDays: 0,
        });
        if (item) holidays.push(item);
      });

      holidays.sort((a, b) => new Date(a.fromDate).getTime() - new Date(b.fromDate).getTime());

      const monthMap = new Map();
      holidays.forEach((h) => {
        if (!monthMap.has(h.monthKey)) {
          monthMap.set(h.monthKey, { key: h.monthKey, label: h.monthLabel });
        }
      });
      const months = Array.from(monthMap.values());

      const nextHoliday = holidays.find((h) => h.phase === "ongoing" || h.phase === "upcoming") || null;
      const summary = {
        total: holidays.length,
        upcoming: holidays.filter((h) => h.phase === "upcoming").length,
        ongoing: holidays.filter((h) => h.phase === "ongoing").length,
        past: holidays.filter((h) => h.phase === "past").length,
        totalDays: holidays.reduce((sum, h) => sum + (Number(h.noOfDays) || 1), 0),
        nextHoliday,
      };

      return res.json({
        success: true,
        data: {
          student: {
            name: ctx.studentName,
            className: ctx.className,
            section: ctx.section,
            admissionNo: ctx.admissionNo,
          },
          summary,
          months,
          holidays,
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load holidays", error: error.message });
    }
  },

  myGallery: async (req, res) => {
    try {
      const ctx = await resolveStudentChatContext(req);
      if (!ctx.school) return res.status(403).json({ success: false, message: "School context is required." });

      const [commDocs, webDocs] = await Promise.all([
        Communication.find({ school: ctx.school, resource: "gallery", status: { $ne: "Inactive" } })
          .sort({ createdAt: -1 })
          .limit(300)
          .lean()
          .catch(() => []),
        WebsiteConfigurationResource.find({ school: ctx.school, resource: "gallery", status: { $ne: "Inactive" } })
          .sort({ createdAt: -1 })
          .limit(300)
          .lean()
          .catch(() => []),
      ]);

      const seenUrls = new Set();
      const photos = [];

      const pushPhoto = ({ id, source, url, title, fileName, album, description, createdAt }) => {
        const cleanUrl = String(url || "").trim();
        if (!cleanUrl || seenUrls.has(cleanUrl)) return;
        seenUrls.add(cleanUrl);
        photos.push({
          _id: id,
          source,
          imageUrl: cleanUrl,
          title: String(title || fileName || "School Photo").trim(),
          fileName: String(fileName || "").trim(),
          album: String(album || "General").trim() || "General",
          description: String(description || "").trim(),
          createdAt: createdAt || new Date(),
        });
      };

      const expandDoc = (doc, source) => {
        const d = doc.data || {};
        const st = String(d.status || doc.status || "Active");
        if (st === "Inactive") return;
        const baseAlbum = d.album || d.category || d.folder || d.eventName || "General";
        const baseTitle = d.title || d.caption || d.name || d.fileName || "School Photo";
        const baseDesc = d.description || "";
        const singleUrl = d.imageUrl || d.image || d.url || d.photoUrl || "";
        if (singleUrl) {
          pushPhoto({
            id: `${source}-${doc._id}`,
            source,
            url: singleUrl,
            title: baseTitle,
            fileName: d.fileName || "",
            album: baseAlbum,
            description: baseDesc,
            createdAt: doc.createdAt,
          });
        }
        if (Array.isArray(d.images)) {
          d.images.forEach((img, idx) => {
            const imgUrl = typeof img === "string" ? img : img?.url || img?.imageUrl || img?.image || "";
            if (!imgUrl) return;
            pushPhoto({
              id: `${source}-${doc._id}-${idx}`,
              source,
              url: imgUrl,
              title: (typeof img === "object" && (img.title || img.caption || img.fileName)) || baseTitle,
              fileName: (typeof img === "object" && img.fileName) || d.fileName || "",
              album: baseAlbum,
              description: baseDesc,
              createdAt: doc.createdAt,
            });
          });
        }
      };

      commDocs.forEach((doc) => expandDoc(doc, "communication"));
      webDocs.forEach((doc) => expandDoc(doc, "website"));

      photos.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

      const now = new Date();
      const thisMonthCount = photos.filter((p) => {
        const dt = new Date(p.createdAt);
        return !Number.isNaN(dt.getTime()) && dt.getMonth() === now.getMonth() && dt.getFullYear() === now.getFullYear();
      }).length;
      const albums = [...new Set(photos.map((p) => p.album).filter(Boolean))];

      return res.json({
        success: true,
        data: {
          student: {
            name: ctx.studentName,
            className: ctx.className,
            section: ctx.section,
            admissionNo: ctx.admissionNo,
          },
          summary: {
            total: photos.length,
            albumsCount: albums.length,
            thisMonthCount,
            latestUploadAt: photos[0]?.createdAt || null,
          },
          albums,
          photos,
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load school gallery", error: error.message });
    }
  },

  myAcademicCalendar: async (req, res) => {
    try {
      const ctx = await resolveStudentChatContext(req);
      if (!ctx.school) return res.status(403).json({ success: false, message: "School context is required." });

      const activeCommFilter = {
        school: ctx.school,
        resource: { $in: ["academic-calendar", "events", "holidays"] },
        $or: [
          { "data.status": "Active" },
          { status: "Active", "data.status": { $in: [null, ""] } },
        ],
      };

      const [calendarRecords, schoolEvents, examSchedules] = await Promise.all([
        Communication.find(activeCommFilter).select("_id resource data status").lean().catch(() => []),
        SchoolEvent.find({ school: ctx.school, status: { $ne: "cancelled" }, isPublic: { $ne: false } })
          .select("_id title description date endDate time location category status")
          .lean()
          .catch(() => []),
        ExamSchedule.find({ school: ctx.school, status: { $ne: "Inactive" } })
          .select("_id examName className section session startDate endDate subjects status")
          .lean()
          .catch(() => []),
      ]);

      const classLower = String(ctx.className || "").trim().toLowerCase();
      const classMatches = (targetClass = "") => {
        if (!classLower || !targetClass) return true;
        const t = String(targetClass).trim().toLowerCase();
        if (t === "all" || t === classLower) return true;
        if (t.includes(classLower)) return true;
        return false;
      };

      const commItems = calendarRecords
        .map(normalizeCalendarRecord)
        .filter(Boolean)
        .map((item) => ({ ...item, matchesMyClass: true }));

      const eventItems = schoolEvents
        .map((ev) => {
          const base = normalizeSchoolEvent(ev);
          if (!base) return null;
          const cat = String(ev.category || "").toLowerCase();
          const type = cat === "holiday" ? "Holiday" : cat === "exam" ? "Exam" : "Event";
          return {
            ...base,
            type,
            location: String(ev.location || "").trim(),
            matchesMyClass: true,
          };
        })
        .filter(Boolean);

      const examItems = examSchedules.flatMap((schedule) => {
        const isMine = classMatches(schedule.className);
        return normalizeExamSchedule(schedule).map((item) => ({
          ...item,
          className: schedule.className || "",
          section: schedule.section || "",
          matchesMyClass: isMine,
        }));
      });

      const entries = [...commItems, ...eventItems, ...examItems];
      entries.sort(
        (a, b) =>
          a.fromDate.localeCompare(b.fromDate) ||
          String(a.startTime || "").localeCompare(String(b.startTime || "")) ||
          a.title.localeCompare(b.title)
      );

      const summary = {
        total: entries.length,
        holidays: entries.filter((e) => e.type === "Holiday").length,
        events: entries.filter((e) => e.type === "Event").length,
        exams: entries.filter((e) => e.type === "Exam").length,
      };

      return res.json({
        success: true,
        data: {
          student: {
            name: ctx.studentName,
            className: ctx.className,
            section: ctx.section,
            admissionNo: ctx.admissionNo,
          },
          summary,
          entries,
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load academic calendar", error: error.message });
    }
  },

  createCircular: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const audience = String(req.body?.audience || "");
      const message = String(req.body?.message || "").trim();
      const fromDate = req.body?.fromDate ? parseHolidayDate(req.body.fromDate, "From Date") : "";
      const toDate = req.body?.toDate ? parseHolidayDate(req.body.toDate, "To Date") : "";
      const attachmentUrl = String(req.body?.attachmentUrl || "").trim();
      const classIds = [...new Set(
        (Array.isArray(req.body?.classIds) ? req.body.classIds : (req.body?.classId ? [req.body.classId] : []))
          .map((item) => String(item || "").trim())
          .filter(Boolean)
      )];
      const sectionIds = [...new Set(
        (Array.isArray(req.body?.sectionIds) ? req.body.sectionIds : (req.body?.sectionId ? [req.body.sectionId] : []))
          .map((item) => String(item || "").trim())
          .filter(Boolean)
      )];
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!["student", "staff"].includes(audience)) {
        return res.status(400).json({ success: false, message: "Audience must be student or staff." });
      }
      if (!message) return res.status(400).json({ success: false, message: "Message is required." });
      if (message.length > 10000) return res.status(400).json({ success: false, message: "Message cannot exceed 10,000 characters." });
      if (fromDate && toDate && toDate < fromDate) {
        return res.status(400).json({ success: false, message: "To Date cannot be before From Date." });
      }
      if (attachmentUrl) {
        try {
          const parsed = new URL(attachmentUrl);
          if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("Invalid URL protocol.");
        } catch {
          return res.status(400).json({ success: false, message: "Enter a valid http or https link." });
        }
        if (attachmentUrl.length > 2048) return res.status(400).json({ success: false, message: "Link cannot exceed 2,048 characters." });
      }

      let classRecords = [];
      let sectionRecords = [];
      if (audience === "student" && classIds.length) {
        if (classIds.some((id) => !mongoose.Types.ObjectId.isValid(id))) {
          return res.status(400).json({ success: false, message: "Invalid class." });
        }
        classRecords = await Class.find({ _id: { $in: classIds }, school, active: { $ne: false } })
          .select("_id class_text")
          .lean();
        if (classRecords.length !== classIds.length) {
          return res.status(404).json({ success: false, message: "One or more selected classes were not found." });
        }
      }
      if (audience === "student" && sectionIds.length) {
        if (sectionIds.some((id) => !mongoose.Types.ObjectId.isValid(id))) {
          return res.status(400).json({ success: false, message: "Invalid section." });
        }
        sectionRecords = await Section.find({ _id: { $in: sectionIds }, school, active: { $ne: false } })
          .select("_id name")
          .lean();
        if (sectionRecords.length !== sectionIds.length) {
          return res.status(404).json({ success: false, message: "One or more selected sections were not found." });
        }
      }
      if (audience === "student" && sectionIds.length && !classIds.length) {
        return res.status(400).json({ success: false, message: "Select at least one class before selecting sections." });
      }

      const data = {
        audience,
        message,
        fromDate,
        toDate,
        attachmentUrl,
        classIds: audience === "student" ? classIds : [],
        classNames: audience === "student" ? classRecords.map((item) => item.class_text) : [],
        classId: audience === "student" ? (classIds[0] || "") : "",
        className: audience === "student" ? (classRecords[0]?.class_text || "All") : "",
        sectionIds: audience === "student" ? sectionIds : [],
        sectionNames: audience === "student" ? sectionRecords.map((item) => item.name) : [],
        sectionId: audience === "student" ? (sectionIds[0] || "") : "",
        section: audience === "student" ? (sectionRecords[0]?.name || "All") : "",
        status: "Active",
      };
      const record = await Communication.create({
        school,
        resource: "circular",
        data,
        status: "Active",
        createdBy: req.user.id,
      });
      return res.status(201).json({
        success: true,
        data: normalizeRecord(record),
        message: `${audience === "student" ? "Student" : "Staff"} circular created successfully.`,
      });
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        success: false,
        message: error.message || "Unable to create circular",
      });
    }
  },

  updateCircularStatus: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const status = String(req.body?.status || "");
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid circular ID." });
      }
      if (!["Active", "Inactive"].includes(status)) {
        return res.status(400).json({ success: false, message: "Status must be Active or Inactive." });
      }
      const record = await Communication.findOneAndUpdate(
        { _id: req.params.id, school, resource: "circular" },
        { $set: { status, "data.status": status } },
        { new: true }
      );
      if (!record) return res.status(404).json({ success: false, message: "Circular not found." });
      return res.json({ success: true, data: normalizeRecord(record), message: `Circular ${status.toLowerCase()}.` });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update circular status", error: error.message });
    }
  },

  deleteCircular: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid circular ID." });
      }
      const record = await Communication.findOneAndDelete({
        _id: req.params.id,
        school,
        resource: "circular",
      });
      if (!record) return res.status(404).json({ success: false, message: "Circular not found." });
      return res.json({ success: true, data: { id: String(record._id) }, message: "Circular deleted successfully." });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to delete circular", error: error.message });
    }
  },

  hobbyGroupOptions: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      const records = await MasterConfiguration.find({
        school,
        module: "hobby-group",
        active: { $ne: false },
      }).select("_id name data active").sort({ name: 1 }).lean();
      const groups = records
        .filter((record) => record.data?.active !== false)
        .map((record) => ({
          _id: String(record._id),
          name: String(record.data?.name || record.name || "").trim(),
        }))
        .filter((group) => group.name);
      return res.json({ success: true, data: { groups } });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load hobby groups", error: error.message });
    }
  },

  searchHobbyGroupStudents: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const query = String(req.query?.q || "").trim().slice(0, 100);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      const filter = { school, status: "Active", isDisabled: { $ne: true } };
      if (query) {
        const matcher = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
        filter.$or = [
          { firstName: matcher },
          { lastName: matcher },
          { username: matcher },
          { admissionNo: matcher },
          { rollNumber: matcher },
        ];
      }
      const students = await StudentAdmission.find(filter)
        .select("_id username firstName lastName admissionNo rollNumber studentUser")
        .populate("studentUser", "username email")
        .sort({ firstName: 1, lastName: 1 })
        .limit(query ? 50 : 25)
        .lean();
      return res.json({
        success: true,
        data: students.map((student) => ({
          _id: String(student._id),
          username: student.username || student.studentUser?.username || student.studentUser?.email || student.admissionNo || "",
          name: [student.firstName, student.lastName].filter(Boolean).join(" "),
          admissionNo: student.admissionNo || "",
          rollNumber: student.rollNumber || "",
        })),
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to search students", error: error.message });
    }
  },

  listHobbyGroupMembers: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const status = String(req.query.status || "Active");
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!["Active", "Inactive"].includes(status)) {
        return res.status(400).json({ success: false, message: "Status must be Active or Inactive." });
      }
      const records = await Communication.find({
        school,
        resource: "hobby-group-members",
        $or: [
          { "data.status": status },
          { status, "data.status": { $in: [null, ""] } },
        ],
      }).sort({ createdAt: -1 }).lean();
      return res.json({ success: true, data: records.map(normalizeRecord) });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load hobby group members", error: error.message });
    }
  },

  createHobbyGroupMember: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const studentId = String(req.body?.studentId || "");
      const groupId = String(req.body?.groupId || "");
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!mongoose.Types.ObjectId.isValid(studentId) || !mongoose.Types.ObjectId.isValid(groupId)) {
        return res.status(400).json({ success: false, message: "Select a valid student and hobby group." });
      }

      const [student, group] = await Promise.all([
        StudentAdmission.findOne({
          _id: studentId,
          school,
          status: "Active",
          isDisabled: { $ne: true },
        }).select("_id username firstName lastName admissionNo studentUser").populate("studentUser", "username email").lean(),
        MasterConfiguration.findOne({
          _id: groupId,
          school,
          module: "hobby-group",
          active: { $ne: false },
        }).select("_id name data active").lean(),
      ]);
      if (!student) return res.status(404).json({ success: false, message: "Student not found or inactive." });
      const groupName = String(group?.data?.name || group?.name || "").trim();
      if (!group || group.data?.active === false || !groupName) {
        return res.status(404).json({ success: false, message: "Hobby group not found or inactive." });
      }

      const studentName = [student.firstName, student.lastName].filter(Boolean).join(" ");
      const username = student.username || student.studentUser?.username || student.studentUser?.email || student.admissionNo || "";
      const assignmentData = {
        studentId: String(student._id),
        username,
        studentName,
        groupId: String(group._id),
        groupName,
        status: "Active",
      };
      const existing = await Communication.findOne({
        school,
        resource: "hobby-group-members",
        "data.studentId": { $in: [String(student._id), student._id] },
        $or: [
          { "data.groupId": String(group._id) },
          { "data.groupName": groupName },
        ],
      });
      if (existing && (existing.data?.status || existing.status) === "Active") {
        return res.status(409).json({ success: false, message: "This student is already assigned to that hobby group." });
      }
      if (existing) {
        existing.data = { ...(existing.data || {}), ...assignmentData };
        existing.status = "Active";
        existing.markModified("data");
        await existing.save();
        return res.json({ success: true, data: normalizeRecord(existing), message: "Student added to hobby group." });
      }

      const record = await Communication.create({
        school,
        resource: "hobby-group-members",
        data: assignmentData,
        status: "Active",
        createdBy: req.user.id,
      });
      return res.status(201).json({ success: true, data: normalizeRecord(record), message: "Student added to hobby group." });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to assign student to hobby group", error: error.message });
    }
  },

  updateHobbyGroupMemberStatus: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const status = String(req.body?.status || "");
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid hobby group assignment ID." });
      }
      if (!["Active", "Inactive"].includes(status)) {
        return res.status(400).json({ success: false, message: "Status must be Active or Inactive." });
      }
      const record = await Communication.findOneAndUpdate(
        { _id: req.params.id, school, resource: "hobby-group-members" },
        { $set: { status, "data.status": status } },
        { new: true }
      );
      if (!record) return res.status(404).json({ success: false, message: "Hobby group assignment not found." });
      return res.json({
        success: true,
        data: normalizeRecord(record),
        message: `Student ${status === "Active" ? "activated" : "deactivated"} in hobby group.`,
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update hobby group status", error: error.message });
    }
  },

  deleteHobbyGroupMember: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid hobby group assignment ID." });
      }
      const record = await Communication.findOneAndDelete({
        _id: req.params.id,
        school,
        resource: "hobby-group-members",
      });
      if (!record) return res.status(404).json({ success: false, message: "Hobby group assignment not found." });
      return res.json({ success: true, data: { id: String(record._id) }, message: "Hobby group assignment removed." });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to delete hobby group assignment", error: error.message });
    }
  },

  listGalleryImages: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      const records = await Communication.find({ school, resource: "gallery" })
        .sort({ createdAt: -1 })
        .lean();
      return res.json({ success: true, data: records.map(normalizeRecord) });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load gallery images", error: error.message });
    }
  },

  uploadGalleryImage: async (req, res) => {
    let file;
    let imageUrl = "";
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      file = await parseGalleryUpload(req);
      if (!file?.filepath) return res.status(400).json({ success: false, message: "Choose an image to upload." });
      if (!String(file.mimetype || "").startsWith("image/")) {
        return res.status(400).json({ success: false, message: "Only image files can be uploaded." });
      }
      if (file.size > 5 * 1024 * 1024) {
        return res.status(413).json({ success: false, message: "Image must be 5 MB or smaller." });
      }

      const fileName = String(file.originalFilename || "");
      const mimeType = String(file.mimetype || "");
      imageUrl = await uploadToCloudinary(file.filepath, "communication-gallery");
      file = null;
      const record = await Communication.create({
        school,
        resource: "gallery",
        data: {
          imageUrl,
          fileName,
          mimeType,
          status: "Active",
        },
        status: "Active",
        createdBy: req.user.id,
      });
      return res.status(201).json({
        success: true,
        data: normalizeRecord(record),
        message: "Image uploaded successfully.",
      });
    } catch (error) {
      if (error.uploadedFile) file = error.uploadedFile;
      if (imageUrl) await deleteFromCloudinary(imageUrl);
      const status = error.statusCode || error.httpCode || 500;
      const message = status === 413 ? "Image must be 5 MB or smaller." : error.message || "Unable to upload image";
      return res.status(status).json({ success: false, message });
    } finally {
      if (file?.filepath) {
        try {
          await fs.unlink(file.filepath);
        } catch (error) {
          if (error.code !== "ENOENT") console.error("Unable to remove temporary gallery image", error);
        }
      }
    }
  },

  deleteGalleryImage: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid gallery image ID." });
      }
      const record = await Communication.findOneAndDelete({
        _id: req.params.id,
        school,
        resource: "gallery",
      });
      if (!record) return res.status(404).json({ success: false, message: "Gallery image not found." });
      if (record.data?.imageUrl && String(record.data.imageUrl).includes("res.cloudinary.com")) {
        await deleteFromCloudinary(record.data.imageUrl);
      }
      return res.json({ success: true, data: { id: String(record._id) }, message: "Image deleted successfully." });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to delete gallery image", error: error.message });
    }
  },

  listBirthdayStudents: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      const now = new Date();
      const month = Number(req.query.month || now.getMonth() + 1);
      const day = Number(req.query.day || now.getDate());
      if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(day) || day < 1 || day > 31) {
        return res.status(400).json({ success: false, message: "A valid birthday month and day are required." });
      }

      const students = await StudentAdmission.find({
        school,
        status: "Active",
        isDisabled: { $ne: true },
        dateOfBirth: { $type: "date" },
        $expr: {
          $and: [
            { $eq: [{ $month: "$dateOfBirth" }, month] },
            { $eq: [{ $dayOfMonth: "$dateOfBirth" }, day] },
          ],
        },
      })
        .select("_id username firstName lastName admissionNo class section rollNumber dateOfBirth mobileNumber whatsappNumber smsNumber alternateMobileNumber studentUser")
        .populate("class", "class_text class_num")
        .populate("studentUser", "email guardian_phone")
        .sort({ firstName: 1, lastName: 1 })
        .lean();

      const data = students.map((student) => ({
        _id: student._id,
        username: student.username || student.studentUser?.email || "",
        name: [student.firstName, student.lastName].filter(Boolean).join(" "),
        admissionNo: student.admissionNo || "",
        className: student.class?.class_text || "",
        section: student.section || "",
        rollNumber: student.rollNumber || "",
        dateOfBirth: student.dateOfBirth,
        contact: normalizePhone(
          student.mobileNumber ||
          student.whatsappNumber ||
          student.smsNumber ||
          student.alternateMobileNumber ||
          student.studentUser?.guardian_phone
        ),
      }));
      return res.json({ success: true, data });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load student birthdays", error: error.message });
    }
  },

  sendBirthdayMessage: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const studentIds = asUniqueStrings(req.body?.studentIds);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!studentIds.length) return res.status(400).json({ success: false, message: "Select at least one student." });
      if (studentIds.length > 50) return res.status(400).json({ success: false, message: "You can select a maximum of 50 students." });
      if (!studentIds.every((id) => mongoose.Types.ObjectId.isValid(id))) {
        return res.status(400).json({ success: false, message: "One or more selected students are invalid." });
      }

      const now = new Date();
      const students = await StudentAdmission.find({
        _id: { $in: studentIds },
        school,
        status: "Active",
        isDisabled: { $ne: true },
        dateOfBirth: { $type: "date" },
        $expr: {
          $and: [
            { $eq: [{ $month: "$dateOfBirth" }, now.getMonth() + 1] },
            { $eq: [{ $dayOfMonth: "$dateOfBirth" }, now.getDate()] },
          ],
        },
      })
        .select("_id firstName lastName mobileNumber whatsappNumber smsNumber alternateMobileNumber studentUser")
        .populate("studentUser", "guardian_phone")
        .lean();
      if (students.length !== studentIds.length) {
        return res.status(400).json({ success: false, message: "One or more selected students are no longer eligible for today's birthday message." });
      }

      const template = (await loadSchoolSmsTemplateOptions(school))
        .find((item) => item._id === "student-birthday-wish" || item.name === "Student birthday wish");
      if (!template) return res.status(400).json({ success: false, message: "The active student birthday SMS template is unavailable." });
      const schoolRecord = await School.findById(school).select("school_name owner_name").lean();
      const schoolName = schoolRecord?.school_name || schoolRecord?.owner_name || "";
      const recipients = students.map((student) => {
        const phone = normalizePhone(
          student.mobileNumber ||
          student.whatsappNumber ||
          student.smsNumber ||
          student.alternateMobileNumber ||
          student.studentUser?.guardian_phone
        );
        const name = [student.firstName, student.lastName].filter(Boolean).join(" ");
        return {
          id: String(student._id),
          name,
          phone,
          address: phone,
          message: template.content.replace(/\{([^}]+)\}/g, (match, token) => ({
            student_name: name,
            school_name: schoolName,
            regards: schoolName,
          })[token.toLowerCase()] ?? match),
        };
      });
      if (recipients.some((recipient) => !recipient.phone)) {
        return res.status(400).json({ success: false, message: "Every selected student must have a valid contact number." });
      }
      if (recipients.some((recipient) => recipient.message.length > 160)) {
        return res.status(400).json({ success: false, message: "The configured birthday SMS exceeds 160 characters for a selected student." });
      }

      const record = await Communication.create({
        school,
        resource: "birthday",
        data: {
          channel: "sms",
          messageType: "birthday",
          templateKey: "student-birthday-wish",
          recipientCount: recipients.length,
          recipients,
          status: "Pending",
          queuedAt: new Date().toISOString(),
        },
        createdBy: req.user.id,
      });
      return res.status(201).json({
        success: true,
        data: { _id: record._id, recipientCount: recipients.length, status: "Pending" },
        message: `Birthday SMS queued for ${recipients.length} student(s); an SMS gateway is required for delivery.`,
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to queue birthday messages", error: error.message });
    }
  },

  listAcademicCalendar: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      const activeCommunicationRecords = {
        school,
        resource: { $in: ["academic-calendar", "events", "holidays"] },
        $or: [
          { "data.status": "Active" },
          { status: "Active", "data.status": { $in: [null, ""] } },
        ],
      };
      const [calendarRecords, schoolEvents, examSchedules] = await Promise.all([
        Communication.find(activeCommunicationRecords).select("_id resource data status").lean(),
        SchoolEvent.find({ school, status: { $ne: "cancelled" } }).select("_id title description date endDate time category status").lean(),
        ExamSchedule.find({ school, status: { $ne: "Inactive" } }).select("_id examName className section session startDate endDate subjects status").lean(),
      ]);
      const data = [
        ...calendarRecords.map(normalizeCalendarRecord).filter(Boolean),
        ...schoolEvents.map(normalizeSchoolEvent).filter(Boolean),
        ...examSchedules.flatMap(normalizeExamSchedule),
      ];
      data.sort((a, b) => a.fromDate.localeCompare(b.fromDate) || a.startTime.localeCompare(b.startTime) || a.title.localeCompare(b.title));
      return res.json({ success: true, data });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load academic calendar", error: error.message });
    }
  },

  listEvents: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const status = String(req.query.status || "Active");
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!["Active", "Inactive", "all"].includes(status)) {
        return res.status(400).json({ success: false, message: "Status must be Active, Inactive, or all." });
      }
      const query = { school, resource: "events" };
      if (status !== "all") {
        query.$or = [
          { "data.status": status },
          { status, "data.status": { $in: [null, ""] } },
        ];
      }
      const records = await Communication.find(query).sort({ "data.fromDate": 1, createdAt: -1 });
      return res.json({ success: true, data: records.map(normalizeEventRecord) });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load events", error: error.message });
    }
  },

  getEvent: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid event ID." });
      }
      const record = await Communication.findOne({ _id: req.params.id, school, resource: "events" });
      if (!record) return res.status(404).json({ success: false, message: "Event not found." });
      return res.json({ success: true, data: normalizeEventRecord(record) });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load event", error: error.message });
    }
  },

  createEvent: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      const { data: input, file } = await parseEventRequest(req);
      let data = validateEventData(input);
      if (file) {
        if (!String(file.mimetype || "").startsWith("image/")) {
          return res.status(400).json({ success: false, message: "Event Image must be an image file." });
        }
        data.eventImage = await uploadToCloudinary(file.filepath || file.path, "communication-events");
      }
      const record = await Communication.create({
        school,
        resource: "events",
        data,
        status: data.status,
        createdBy: req.user.id,
      });
      return res.status(201).json({
        success: true,
        data: normalizeEventRecord(record),
        message: "Event created successfully.",
      });
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        success: false,
        message: error.message || "Unable to create event",
      });
    }
  },

  updateEvent: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid event ID." });
      }
      const record = await Communication.findOne({ _id: req.params.id, school, resource: "events" });
      if (!record) return res.status(404).json({ success: false, message: "Event not found." });

      const { data: input, file } = await parseEventRequest(req);
      const currentData = record.data || {};
      const previousImage = currentData.eventImage || currentData.imageUrl || "";
      let data = validateEventData(input, {
        status: currentData.status || record.status,
        eventImage: previousImage,
      });
      if (file) {
        if (!String(file.mimetype || "").startsWith("image/")) {
          return res.status(400).json({ success: false, message: "Event Image must be an image file." });
        }
        data.eventImage = await uploadToCloudinary(file.filepath || file.path, "communication-events");
      }
      record.data = { ...currentData, ...data };
      record.status = data.status;
      record.markModified("data");
      await record.save();
      if (file && typeof previousImage === "string" && previousImage !== data.eventImage && previousImage.includes("res.cloudinary.com")) {
        await deleteFromCloudinary(previousImage);
      }
      return res.json({ success: true, data: normalizeEventRecord(record), message: "Event updated successfully." });
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        success: false,
        message: error.message || "Unable to update event",
      });
    }
  },

  updateEventStatus: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const status = String(req.body?.status || "");
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid event ID." });
      }
      if (!["Active", "Inactive"].includes(status)) {
        return res.status(400).json({ success: false, message: "Status must be Active or Inactive." });
      }
      const record = await Communication.findOneAndUpdate(
        { _id: req.params.id, school, resource: "events" },
        { $set: { status, "data.status": status } },
        { new: true }
      );
      if (!record) return res.status(404).json({ success: false, message: "Event not found." });
      return res.json({ success: true, data: normalizeEventRecord(record), message: `Event ${status.toLowerCase()}.` });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update event status", error: error.message });
    }
  },

  deleteEvent: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid event ID." });
      }
      const record = await Communication.findOneAndDelete({ _id: req.params.id, school, resource: "events" });
      if (!record) return res.status(404).json({ success: false, message: "Event not found." });
      const imageUrl = record.data?.eventImage || record.data?.imageUrl;
      if (imageUrl && String(imageUrl).includes("res.cloudinary.com")) {
        await deleteFromCloudinary(imageUrl);
      }
      return res.json({ success: true, message: "Event deleted successfully." });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to delete event", error: error.message });
    }
  },

  listHolidays: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const status = String(req.query.status || "Active");
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!["Active", "Inactive"].includes(status)) {
        return res.status(400).json({ success: false, message: "Status must be Active or Inactive." });
      }

      const records = await Communication.find({
        school,
        resource: "holidays",
        $or: [
          { "data.status": status },
          { status, "data.status": { $in: [null, ""] } },
        ],
      }).sort({ "data.fromDate": 1, createdAt: -1 });
      return res.json({ success: true, data: records.map(normalizeRecord) });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load holidays", error: error.message });
    }
  },

  createHoliday: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      const data = validateHolidayData(req.body);
      const record = await Communication.create({
        school,
        resource: "holidays",
        data,
        status: data.status,
        createdBy: req.user.id,
      });
      return res.status(201).json({
        success: true,
        data: normalizeRecord(record),
        message: "Holiday created successfully.",
      });
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        success: false,
        message: error.message || "Unable to create holiday",
      });
    }
  },

  updateHoliday: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid holiday ID." });
      }
      const record = await Communication.findOne({
        _id: req.params.id,
        school,
        resource: "holidays",
      });
      if (!record) return res.status(404).json({ success: false, message: "Holiday not found." });

      const currentStatus = record.data?.status || record.status || "Active";
      const data = validateHolidayData(req.body, currentStatus);
      record.data = { ...(record.data || {}), ...data };
      record.status = data.status;
      record.markModified("data");
      await record.save();
      return res.json({ success: true, data: normalizeRecord(record), message: "Holiday updated successfully." });
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        success: false,
        message: error.message || "Unable to update holiday",
      });
    }
  },

  updateHolidayStatus: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const status = String(req.body?.status || "");
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid holiday ID." });
      }
      if (!["Active", "Inactive"].includes(status)) {
        return res.status(400).json({ success: false, message: "Status must be Active or Inactive." });
      }
      const record = await Communication.findOneAndUpdate(
        { _id: req.params.id, school, resource: "holidays" },
        { $set: { status, "data.status": status } },
        { new: true }
      );
      if (!record) return res.status(404).json({ success: false, message: "Holiday not found." });
      return res.json({ success: true, data: normalizeRecord(record), message: `Holiday ${status.toLowerCase()}.` });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update holiday status", error: error.message });
    }
  },

  deleteHoliday: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid holiday ID." });
      }
      const record = await Communication.findOneAndDelete({
        _id: req.params.id,
        school,
        resource: "holidays",
      });
      if (!record) return res.status(404).json({ success: false, message: "Holiday not found." });
      return res.json({ success: true, message: "Holiday deleted successfully." });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to delete holiday", error: error.message });
    }
  },

  getSmsTemplateWorkspace: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      const records = await CommunicationSmsTemplate.find({ school }).sort({ createdAt: -1 }).lean();
      return res.json({ success: true, data: communicationSmsTemplateWorkspace(records) });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load Communication SMS templates", error: error.message });
    }
  },

  updateSystemSmsTemplate: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const template = SYSTEM_SMS_TEMPLATES.find((item) => item.key === req.params.key);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!template) return res.status(404).json({ success: false, message: "System SMS template not found." });

      const content = String(req.body?.smsContent || "").trim();
      const dltTemplateId = String(req.body?.dltTemplateId || "").trim();
      const validationError = validateCommunicationSmsTemplate(template.name, content, dltTemplateId);
      if (validationError) return res.status(400).json({ success: false, message: validationError });

      const record = await CommunicationSmsTemplate.findOneAndUpdate(
        { school, templateType: "system", key: template.key },
        {
          $set: {
            name: template.name,
            category: template.category,
            content,
            dltTemplateId,
            active: true,
          },
        },
        { new: true, upsert: true, setDefaultsOnInsert: true, runValidators: true }
      ).lean();
      return res.json({
        success: true,
        data: {
          _id: record._id,
          key: template.key,
          name: template.name,
          category: template.category,
          content: record.content,
          dltTemplateId: record.dltTemplateId || "",
        },
        message: "Communication system SMS template updated.",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update Communication system SMS template", error: error.message });
    }
  },

  createSmsTemplate: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const name = String(req.body?.name || "").trim();
      const content = String(req.body?.content || "").trim();
      const category = String(req.body?.category || "").trim();
      const dltTemplateId = String(req.body?.dltTemplateId || "").trim();
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      const validationError = validateCommunicationSmsTemplate(name, content, dltTemplateId);
      if (validationError) return res.status(400).json({ success: false, message: validationError });
      if (isReservedSmsTemplateName(name)) {
        return res.status(409).json({ success: false, message: "Choose a name that is not already used by a system template." });
      }
      if (await findCommunicationSmsTemplateName(school, name)) {
        return res.status(409).json({ success: false, message: "A Communication SMS template with this name already exists." });
      }

      const record = await CommunicationSmsTemplate.create({
        school,
        templateType: "custom",
        name,
        category,
        content,
        dltTemplateId,
        active: true,
      });
      return res.status(201).json({ success: true, data: record, message: "Communication SMS template saved." });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to save Communication SMS template", error: error.message });
    }
  },

  updateSmsTemplate: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid Communication SMS template ID." });
      }
      const record = await CommunicationSmsTemplate.findOne({
        _id: req.params.id,
        school,
        templateType: "custom",
      });
      if (!record) return res.status(404).json({ success: false, message: "Communication SMS template not found." });

      const name = String(req.body?.name || "").trim();
      const content = String(req.body?.content || "").trim();
      const category = String(req.body?.category || "").trim();
      const dltTemplateId = String(req.body?.dltTemplateId || "").trim();
      const validationError = validateCommunicationSmsTemplate(name, content, dltTemplateId);
      if (validationError) return res.status(400).json({ success: false, message: validationError });
      if (isReservedSmsTemplateName(name)) {
        return res.status(409).json({ success: false, message: "Choose a name that is not already used by a system template." });
      }
      if (await findCommunicationSmsTemplateName(school, name, record._id)) {
        return res.status(409).json({ success: false, message: "A Communication SMS template with this name already exists." });
      }

      record.name = name;
      record.category = category;
      record.content = content;
      record.dltTemplateId = dltTemplateId;
      await record.save();
      return res.json({ success: true, data: record, message: "Communication SMS template updated." });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update Communication SMS template", error: error.message });
    }
  },

  deleteSmsTemplate: async (req, res) => {
    try {
      const school = getSchoolId(req);
      if (!school) return res.status(403).json({ success: false, message: "School context is required." });
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ success: false, message: "Invalid Communication SMS template ID." });
      }
      const record = await CommunicationSmsTemplate.findOneAndDelete({
        _id: req.params.id,
        school,
        templateType: "custom",
      });
      if (!record) return res.status(404).json({ success: false, message: "Communication SMS template not found." });
      return res.json({ success: true, message: "Communication SMS template deleted." });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to delete Communication SMS template", error: error.message });
    }
  },

  list: async (req, res) => {
    try {
      const { resource } = req.params;
      const school = getSchoolId(req);
      if (!isValidResource(resource)) return res.status(400).json({ success: false, message: "Invalid communication resource" });

      const page = Number.parseInt(req.query.page, 10) || 1;
      const limit = Math.min(Number.parseInt(req.query.limit, 10) || 200, 500);
      const skip = (page - 1) * limit;

      const filter = { school, resource };
      if (req.query.status) filter["data.status"] = req.query.status;
      if (req.query.className) filter["data.className"] = req.query.className;
      if (req.query.section) filter["data.section"] = req.query.section;
      if (req.query.type) filter["data.type"] = req.query.type;
      if (req.query.q) {
        const rx = new RegExp(String(req.query.q).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
        filter.$or = ["title", "message", "name", "smsName", "eventName", "holidayName", "studentName", "groupName"].map((key) => ({ [`data.${key}`]: rx }));
      }
      if (req.query.from || req.query.to) {
        const range = {};
        if (req.query.from) range.$gte = new Date(req.query.from);
        if (req.query.to) { const end = new Date(req.query.to); end.setHours(23, 59, 59, 999); range.$lte = end; }
        filter.$or = [{ "data.fromDate": range }, { "data.startDate": range }, { "data.date": range }];
        if (req.query.q) {
          const rx = new RegExp(String(req.query.q).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
          filter.$and = [{ $or: ["title", "message", "name", "smsName", "eventName", "holidayName", "studentName", "groupName"].map((key) => ({ [`data.${key}`]: rx })) }];
          delete filter.$or;
        }
      }

      const [total, records] = await Promise.all([
        Communication.countDocuments(filter),
        Communication.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      ]);

      const totalPages = Math.ceil(total / limit) || 1;

      res.json({
        success: true,
        data: records.map(normalizeRecord),
        pagination: { page, limit, total, totalPages },
      });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to load communication records", error: error.message });
    }
  },

  create: async (req, res) => {
    try {
      const { resource } = req.params;
      const school = getSchoolId(req);
      if (!isValidResource(resource)) return res.status(400).json({ success: false, message: "Invalid communication resource" });
      if (!req.body || typeof req.body !== "object") return res.status(400).json({ success: false, message: "Record data is required" });

      const record = await Communication.create({ school, resource, data: req.body, createdBy: req.user.id });
      res.status(201).json({ success: true, data: normalizeRecord(record), message: "Communication record created" });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to create communication record", error: error.message });
    }
  },

  update: async (req, res) => {
    try {
      const record = await Communication.findOneAndUpdate(
        { _id: req.params.id, school: getSchoolId(req), resource: req.params.resource },
        { data: req.body },
        { new: true, runValidators: true }
      );
      if (!record) return res.status(404).json({ success: false, message: "Communication record not found" });
      res.json({ success: true, data: normalizeRecord(record), message: "Communication record updated" });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to update communication record", error: error.message });
    }
  },

  remove: async (req, res) => {
    try {
      const record = await Communication.findOneAndDelete({ _id: req.params.id, school: getSchoolId(req), resource: req.params.resource });
      if (!record) return res.status(404).json({ success: false, message: "Communication record not found" });
      res.json({ success: true, data: record._id, message: "Communication record removed" });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to remove communication record", error: error.message });
    }
  },

  // Stats across all communication resources (grs communicate overview)
  stats: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const [byResource, scheduledPending, sentToday, failed] = await Promise.all([
        Communication.aggregate([
          { $match: { school } },
          { $group: { _id: "$resource", total: { $sum: 1 }, recipients: { $sum: { $ifNull: ["$data.recipientCount", 0] } } } },
        ]),
        Communication.countDocuments({ school, "data.scheduleType": "scheduled", "data.status": "Scheduled", "data.scheduledDate": { $lte: new Date() } }),
        Communication.countDocuments({ school, createdAt: { $gte: today }, "data.status": "Sent" }),
        Communication.countDocuments({ school, "data.status": "Failed" }),
      ]);
      res.json({
        success: true,
        data: {
          byResource: byResource.map((r) => ({ resource: r._id, total: r.total, recipients: r.recipients })),
          scheduledPending,
          sentToday,
          failed,
        },
      });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to load communication stats", error: error.message });
    }
  },

  // Process due scheduled messages -> mark Sent (grs scheduler)
  processScheduled: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const now = new Date();
      const result = await Communication.updateMany(
        { school, "data.scheduleType": "scheduled", "data.status": "Scheduled", $or: [{ "data.scheduledDate": { $lte: now } }, { "data.scheduledDate": null, "data.scheduledTime": { $lte: now.toTimeString().slice(0, 5) } }] },
        { $set: { "data.status": "Sent", "data.sentAt": now.toISOString() } }
      );
      res.json({ success: true, data: { processed: result.modifiedCount }, message: `${result.modifiedCount} scheduled message(s) sent` });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to process scheduled messages", error: error.message });
    }
  },

  // Update delivery status (Sent/Delivered/Failed) — grs delivery tracking
  updateStatus: async (req, res) => {
    try {
      const valid = ["Sent", "Delivered", "Failed", "Scheduled"];
      const status = String(req.body?.status || "");
      if (!valid.includes(status)) return res.status(400).json({ success: false, message: "Invalid status" });
      const record = await Communication.findOneAndUpdate(
        { _id: req.params.id, school: getSchoolId(req), resource: req.params.resource },
        { $set: { "data.status": status, ...(status === "Delivered" || status === "Failed" ? { "data.deliveredAt": new Date().toISOString() } : {}) } },
        { new: true }
      );
      if (!record) return res.status(404).json({ success: false, message: "Communication record not found" });
      res.json({ success: true, data: normalizeRecord(record), message: `Status updated to ${status}` });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to update status", error: error.message });
    }
  },

  sendMessage: async (req, res) => {
    try {
      const {
        resource = "group-message",
        channel = "sms",
        recipients,
        subject = "",
        message,
        title = "",
        messageType = "group",
        priority = "normal",
        scheduleType = "now",
        scheduledDate = null,
        scheduledTime = null,
        includeAbsentees = false,
      } = req.body || {};

      if (!message || !message.trim()) {
        return res.status(400).json({ success: false, message: "Message text is required" });
      }

      const normalizedRecipients = Array.isArray(recipients)
        ? recipients
        : typeof recipients === "string"
          ? recipients.split(",").map((item) => item.trim()).filter(Boolean)
          : [];

      const payload = {
        resource,
        channel,
        messageType,
        title,
        subject,
        message,
        recipients: normalizedRecipients,
        priority,
        scheduleType,
        scheduledDate,
        scheduledTime,
        includeAbsentees,
        status: scheduleType === "scheduled" ? "Scheduled" : "Sent",
        sentAt: new Date().toISOString(),
        recipientCount: normalizedRecipients.length,
      };

      const record = await Communication.create({
        school: getSchoolId(req),
        resource,
        data: payload,
        createdBy: req.user.id,
      });

      res.status(201).json({ success: true, data: normalizeRecord(record), message: `${resource} queued successfully` });
    } catch (error) {
      res.status(500).json({ success: false, message: "Unable to send message", error: error.message });
    }
  },

  particularStudentOptions: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const templates = await loadSchoolSmsTemplateOptions(school);
      return res.json({
        success: true,
        data: { templates },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load student message options", error: error.message });
    }
  },

  searchParticularStudents: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const query = String(req.query?.q || "").trim().slice(0, 100);
      const filter = { school };
      if (query) {
        const escapedQuery = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const matcher = new RegExp(escapedQuery, "i");
        const matchingClasses = await Class.find({ school, class_text: matcher }).select("_id").lean();
        const searchTerms = [
          { firstName: matcher },
          { lastName: matcher },
          { username: matcher },
          { email: matcher },
          { admissionNo: matcher },
          { rollNumber: matcher },
        ];
        if (matchingClasses.length) {
          searchTerms.push({ class: { $in: matchingClasses.map((item) => item._id) } });
        }
        filter.$or = searchTerms;
      }

      const students = await StudentAdmission.find({
        ...filter,
        status: "Active",
        isDisabled: { $ne: true },
      })
        .select("_id firstName lastName username admissionNo rollNumber email whatsappNumber mobileNumber smsNumber alternateMobileNumber class section parentUser")
        .populate({
          path: "class",
          select: "class_text section",
        })
        .populate("parentUser", "name email phone status")
        .sort({ firstName: 1, lastName: 1 })
        .limit(50)
        .lean();

      return res.json({
        success: true,
        data: students.map((student) => ({
          _id: student._id,
          name: `${student.firstName || ""} ${student.lastName || ""}`.trim() || student.username || student.admissionNo || "",
          hasEmail: Boolean(studentAdmissionRecipient(student).email),
          hasPhone: Boolean(studentAdmissionRecipient(student).phone),
          rollNumber: student.rollNumber || "",
          className: student.class?.class_text || "",
          section: student.section || "",
        })),
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to search students", error: error.message });
    }
  },

  sendParticularStudentMessage: async (req, res) => {
    let messageRecord;
    try {
      const school = getSchoolId(req);
      const channel = String(req.body?.channel || "").toLowerCase();
      const subject = String(req.body?.subject || "").trim();
      const message = String(req.body?.message || "").trim();
      const studentIds = asUniqueStrings(req.body?.studentIds);
      if (!["sms", "email"].includes(channel)) {
        return res.status(400).json({ success: false, message: "Choose SMS or Email" });
      }
      if (!message) return res.status(400).json({ success: false, message: "Message is required" });
      if (channel === "sms" && message.length > 160) {
        return res.status(400).json({ success: false, message: "SMS message cannot exceed 160 characters" });
      }
      if (channel === "email" && !subject) {
        return res.status(400).json({ success: false, message: "Email subject is required" });
      }
      if (!studentIds.length) return res.status(400).json({ success: false, message: "Select at least one student" });
      if (studentIds.length > 50) return res.status(400).json({ success: false, message: "You can select a maximum of 50 students" });
      if (!studentIds.every((id) => mongoose.Types.ObjectId.isValid(id))) {
        return res.status(400).json({ success: false, message: "One or more selected students are invalid" });
      }

      const students = await StudentAdmission.find({
        _id: { $in: studentIds },
        school,
        status: "Active",
        isDisabled: { $ne: true },
      })
        .select("_id firstName lastName username admissionNo email whatsappNumber mobileNumber smsNumber alternateMobileNumber parentUser")
        .populate("parentUser", "name email phone status")
        .lean();
      if (students.length !== studentIds.length) {
        return res.status(400).json({ success: false, message: "One or more selected students are no longer available" });
      }

      const recipientRecords = students.map(studentAdmissionRecipient);
      const contactField = channel === "email" ? "email" : "phone";
      if (recipientRecords.some((recipient) => !recipient[contactField])) {
        return res.status(400).json({
          success: false,
          message: `Every selected student must have a valid ${channel === "email" ? "email address" : "guardian phone number"}`,
        });
      }
      const recipientsByAddress = new Map();
      for (const recipient of recipientRecords) {
        recipientsByAddress.set(recipient[contactField], { ...recipient, address: recipient[contactField] });
      }
      const recipients = [...recipientsByAddress.values()];

      let mailSettings;
      if (channel === "email") mailSettings = await getSchoolMailConfig(school);

      const data = {
        channel,
        messageType: "individual-student",
        subject,
        message,
        studentIds,
        recipientCount: recipients.length,
        recipients,
        status: "Pending",
        queuedAt: new Date().toISOString(),
      };
      messageRecord = await Communication.create({
        school,
        resource: "particular-student",
        data,
        createdBy: req.user.id,
      });

      if (channel === "email") {
        try {
          await deliverSchoolEmail(mailSettings, {
            emails: recipients.map((recipient) => recipient.email),
            subject,
            message,
          });
          data.status = "Sent";
          await Communication.findByIdAndUpdate(messageRecord._id, {
            $set: { "data.status": "Sent", "data.sentAt": new Date().toISOString() },
          });
        } catch (deliveryError) {
          await Communication.findByIdAndUpdate(messageRecord._id, {
            $set: { "data.status": "Failed", "data.deliveryError": deliveryError.message },
          });
          return res.status(502).json({ success: false, message: "Email delivery failed", error: deliveryError.message });
        }
      }

      return res.status(201).json({
        success: true,
        data: { _id: messageRecord._id, channel, recipientCount: recipients.length, status: data.status },
        message: channel === "email"
          ? `Email sent to ${recipients.length} student(s)`
          : `SMS queued for ${recipients.length} student(s); an SMS gateway is required for delivery`,
      });
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        success: false,
        message: "Unable to send student message",
        error: error.message,
      });
    }
  },

  particularStaffOptions: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const templates = await loadSchoolSmsTemplateOptions(school);
      return res.json({
        success: true,
        data: { templates },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load staff message options", error: error.message });
    }
  },

  searchParticularStaff: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const query = String(req.query?.q || "").trim().slice(0, 100);
      const staff = await searchParticularStaffRecords(school, query);
      return res.json({ success: true, data: staff });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to search staff", error: error.message });
    }
  },

  sendParticularStaffMessage: async (req, res) => {
    let messageRecord;
    try {
      const school = getSchoolId(req);
      const channel = String(req.body?.channel || "").toLowerCase();
      const subject = String(req.body?.subject || "").trim();
      const message = String(req.body?.message || "").trim();
      const staffIds = asUniqueStrings(req.body?.staffIds);
      if (!["sms", "email"].includes(channel)) {
        return res.status(400).json({ success: false, message: "Choose SMS or Email" });
      }
      if (!message) return res.status(400).json({ success: false, message: "Message is required" });
      if (channel === "sms" && message.length > 160) {
        return res.status(400).json({ success: false, message: "SMS message cannot exceed 160 characters" });
      }
      if (channel === "email" && !subject) {
        return res.status(400).json({ success: false, message: "Email subject is required" });
      }
      if (!staffIds.length) return res.status(400).json({ success: false, message: "Select at least one staff member" });
      if (staffIds.length > 50) return res.status(400).json({ success: false, message: "You can select a maximum of 50 staff members" });

      const parsedIds = staffIds.map((value) => {
        const separator = value.indexOf(":");
        return { type: value.slice(0, separator), id: value.slice(separator + 1) };
      });
      const validTypes = new Set([...particularStaffModels.map((group) => group.key), "employee"]);
      if (parsedIds.some((item) => !validTypes.has(item.type) || !mongoose.Types.ObjectId.isValid(item.id))) {
        return res.status(400).json({ success: false, message: "One or more selected staff members are invalid" });
      }

      let recipientRecords = [];
      for (const group of particularStaffModels) {
        const ids = parsedIds.filter((item) => item.type === group.key).map((item) => item.id);
        if (!ids.length) continue;
        const records = await group.model.find({
          ...roleModelFilter(group, school),
          _id: { $in: ids },
        }).select("_id name email phone").lean();
        if (records.length !== ids.length) {
          return res.status(400).json({ success: false, message: "One or more selected staff members are no longer available" });
        }
        recipientRecords.push(...records.map((record) => ({
          ...recipientFromRecord(record, group.phoneField),
          role: group.label,
          designation: "",
        })));
      }

      const employeeIds = parsedIds.filter((item) => item.type === "employee").map((item) => item.id);
      if (employeeIds.length) {
        const records = await HumanResource.find({
          _id: { $in: employeeIds },
          school,
          resource: { $in: ["add-staff", "manage-staff"] },
          status: { $ne: "Inactive" },
        }).select("_id data").lean();
        if (records.length !== employeeIds.length) {
          return res.status(400).json({ success: false, message: "One or more selected staff members are no longer available" });
        }
        recipientRecords.push(...records.map((record) => ({
          ...recipientFromRecord(record),
          role: record.data?.staffRole || "Employee",
          designation: String(record.data?.designation || ""),
        })));
      }

      const contactField = channel === "email" ? "email" : "phone";
      if (recipientRecords.some((recipient) => !recipient[contactField])) {
        return res.status(400).json({
          success: false,
          message: `Every selected staff member must have a valid ${channel === "email" ? "email address" : "phone number"}`,
        });
      }
      const recipientsByAddress = new Map();
      for (const recipient of recipientRecords) {
        recipientsByAddress.set(recipient[contactField], { ...recipient, address: recipient[contactField] });
      }
      const recipients = [...recipientsByAddress.values()];
      const mailSettings = channel === "email" ? await getSchoolMailConfig(school) : null;
      const data = {
        channel,
        messageType: "individual-staff",
        subject,
        message,
        staffIds,
        recipientCount: recipients.length,
        recipients,
        status: "Pending",
        queuedAt: new Date().toISOString(),
      };
      messageRecord = await Communication.create({
        school,
        resource: "particular-staff",
        data,
        createdBy: req.user.id,
      });

      if (channel === "email") {
        try {
          await deliverSchoolEmail(mailSettings, {
            emails: recipients.map((recipient) => recipient.email),
            subject,
            message,
          });
          data.status = "Sent";
          await Communication.findByIdAndUpdate(messageRecord._id, {
            $set: { "data.status": "Sent", "data.sentAt": new Date().toISOString() },
          });
        } catch (deliveryError) {
          await Communication.findByIdAndUpdate(messageRecord._id, {
            $set: { "data.status": "Failed", "data.deliveryError": deliveryError.message },
          });
          return res.status(502).json({ success: false, message: "Email delivery failed", error: deliveryError.message });
        }
      }

      return res.status(201).json({
        success: true,
        data: { _id: messageRecord._id, channel, recipientCount: recipients.length, status: data.status },
        message: channel === "email"
          ? `Email sent to ${recipients.length} staff member(s)`
          : `SMS queued for ${recipients.length} staff member(s); an SMS gateway is required for delivery`,
      });
    } catch (error) {
      return res.status(error.statusCode || 500).json({
        success: false,
        message: "Unable to send staff message",
        error: error.message,
      });
    }
  },

  particularNumberSmsOptions: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const templates = await loadSchoolSmsTemplateOptions(school);
      return res.json({
        success: true,
        data: { templates },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load SMS templates", error: error.message });
    }
  },

  sendParticularNumberSms: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const message = String(req.body?.message || "").trim();
      const inputNumbers = req.body?.numbers;
      const suppliedNumbers = Array.isArray(inputNumbers)
        ? inputNumbers
        : typeof inputNumbers === "string"
          ? inputNumbers.split(/[,\n]/)
          : [];

      if (!message) return res.status(400).json({ success: false, message: "Message text is required" });
      if (message.length > 160) return res.status(400).json({ success: false, message: "SMS message cannot exceed 160 characters" });
      if (!suppliedNumbers.length) return res.status(400).json({ success: false, message: "Enter at least one phone number" });

      const normalizedNumbers = suppliedNumbers.map((value) => normalizePhone(value));
      if (normalizedNumbers.some((value) => !value || !/^\+?\d{7,15}$/.test(value))) {
        return res.status(400).json({ success: false, message: "Enter valid phone numbers (7 to 15 digits)" });
      }
      const numbers = [...new Set(normalizedNumbers)];
      if (numbers.length > 100) {
        return res.status(400).json({ success: false, message: "You can send SMS to a maximum of 100 numbers" });
      }

      const queuedAt = new Date().toISOString();
      const record = await Communication.create({
        school,
        resource: "particular-number-sms",
        data: {
          channel: "sms",
          messageType: "individual-number",
          numbers,
          message,
          recipientCount: numbers.length,
          status: "Pending",
          queuedAt,
        },
        createdBy: req.user.id,
      });

      return res.status(201).json({
        success: true,
        data: { _id: record._id, recipientCount: numbers.length, status: "Pending" },
        message: `SMS queued for ${numbers.length} number(s); an SMS gateway is required for delivery`,
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to queue SMS",
        error: error.message,
      });
    }
  },

  particularEmailLogs: async (req, res) => {
    try {
      const records = await Communication.find({
        school: getSchoolId(req),
        resource: "particular-email",
      })
        .sort({ createdAt: -1 })
        .limit(50)
        .select("_id createdAt data.subject data.recipients data.recipientCount data.status data.attachments")
        .lean();
      return res.json({
        success: true,
        data: records.map((record) => ({
          _id: record._id,
          createdAt: record.createdAt,
          subject: record.data?.subject || "",
          recipients: record.data?.recipients || [],
          recipientCount: record.data?.recipientCount || record.data?.recipients?.length || 0,
          status: record.data?.status || "Pending",
          attachments: record.data?.attachments || [],
        })),
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load sent email log", error: error.message });
    }
  },

  sendParticularEmail: async (req, res) => {
    let uploadedFiles = [];
    let emailRecord;
    try {
      const { fields, files } = await parseParticularEmailForm(req);
      uploadedFiles = getUploadedFiles(files);
      const unexpectedFileFields = Object.keys(files).filter((key) => key !== "attachments");
      if (unexpectedFileFields.length) {
        return res.status(400).json({ success: false, message: "Unsupported attachment field" });
      }

      const recipientEntries = String(fields.recipients || "")
        .split(/[,\n;]/)
        .map((email) => email.trim())
        .filter(Boolean);
      const normalizedEmails = recipientEntries.map(normalizeEmail);
      if (!normalizedEmails.length) {
        return res.status(400).json({ success: false, message: "Enter at least one recipient email address" });
      }
      if (normalizedEmails.some((email) => !email)) {
        return res.status(400).json({ success: false, message: "Enter valid email addresses" });
      }
      const emails = [...new Set(normalizedEmails)];
      if (emails.length > 50) {
        return res.status(400).json({ success: false, message: "You can send email to a maximum of 50 recipients" });
      }

      const subject = String(fields.subject || "").trim();
      const message = String(fields.message || "").trim();
      if (!subject) return res.status(400).json({ success: false, message: "Email subject is required" });
      if (subject.length > 200) return res.status(400).json({ success: false, message: "Email subject cannot exceed 200 characters" });
      if (!message) return res.status(400).json({ success: false, message: "Email message is required" });
      if (uploadedFiles.length > EMAIL_MAX_FILES) {
        return res.status(400).json({ success: false, message: `You can attach a maximum of ${EMAIL_MAX_FILES} files` });
      }
      const totalAttachmentBytes = uploadedFiles.reduce((total, file) => total + Number(file.size || 0), 0);
      if (totalAttachmentBytes > EMAIL_MAX_TOTAL_BYTES) {
        return res.status(400).json({ success: false, message: "Attachments cannot exceed 7 MB in total" });
      }

      const school = getSchoolId(req);
      const mailSettings = await getSchoolMailConfig(school);
      const attachmentMetadata = uploadedFiles.map((file) => ({
        name: String(file.originalFilename || "attachment").replace(/[\\/]/g, "_"),
        size: Number(file.size || 0),
        contentType: file.mimetype || "",
      }));
      const queuedAt = new Date().toISOString();
      emailRecord = await Communication.create({
        school,
        resource: "particular-email",
        data: {
          channel: "email",
          messageType: "individual-email",
          recipients: emails,
          recipientCount: emails.length,
          subject,
          message,
          attachments: attachmentMetadata,
          status: "Pending",
          queuedAt,
        },
        createdBy: req.user.id,
      });

      try {
        await deliverSchoolEmail(mailSettings, {
          emails,
          subject,
          message,
          attachments: uploadedFiles.map((file, index) => ({
            filename: attachmentMetadata[index].name,
            path: file.filepath,
            contentType: file.mimetype || undefined,
          })),
        });
        await Communication.findByIdAndUpdate(emailRecord._id, {
          $set: { "data.status": "Sent", "data.sentAt": new Date().toISOString() },
        });
      } catch (deliveryError) {
        await Communication.findByIdAndUpdate(emailRecord._id, {
          $set: { "data.status": "Failed", "data.deliveryError": deliveryError.message },
        });
        return res.status(502).json({ success: false, message: "Email delivery failed", error: deliveryError.message });
      }

      return res.status(201).json({
        success: true,
        data: { _id: emailRecord._id, recipientCount: emails.length, attachmentCount: uploadedFiles.length, status: "Sent" },
        message: `Email sent to ${emails.length} recipient(s)`,
      });
    } catch (error) {
      if (!uploadedFiles.length && Array.isArray(error.uploadedFiles)) {
        uploadedFiles = error.uploadedFiles;
      }
      const status = error.statusCode || error.httpCode || 500;
      const message = error.code === 1015
        ? `You can attach a maximum of ${EMAIL_MAX_FILES} files`
        : status === 413
          ? "Attachments exceed the 7 MB total size limit"
          : "Unable to send email";
      return res.status(status).json({ success: false, message, error: error.message });
    } finally {
      await Promise.all(uploadedFiles.map(async (file) => {
        if (!file.filepath) return;
        try {
          await fs.unlink(file.filepath);
        } catch (error) {
          if (error.code !== "ENOENT") console.error("Unable to remove temporary email attachment", error);
        }
      }));
    }
  },

  groupMessageOptions: async (req, res) => {
    try {
      const school = getSchoolId(req);
      const [roles, classes, sections, templates] = await Promise.all([
        getGroupMessageRoles(school),
        Class.find({ school, active: { $ne: false } })
          .select("_id class_text section")
          .populate("section", "_id name")
          .sort({ class_num: 1, class_text: 1 })
          .lean(),
        Section.find({ school, active: { $ne: false } }).select("_id name").sort({ position: 1, name: 1 }).lean(),
        loadSchoolSmsTemplateOptions(school),
      ]);

      return res.json({
        success: true,
        data: {
          roles,
          classes,
          sections,
          templates,
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load group message options", error: error.message });
    }
  },

  sendGroupMessage: async (req, res) => {
    let messageRecord;
    try {
      const school = getSchoolId(req);
      const channel = String(req.body?.channel || "").toLowerCase();
      const messageType = String(req.body?.messageType || "").toLowerCase();
      const subject = String(req.body?.subject || "").trim();
      const message = String(req.body?.message || "").trim();
      if (!["sms", "email"].includes(channel)) {
        return res.status(400).json({ success: false, message: "Choose SMS or Email" });
      }
      if (!["group", "class"].includes(messageType)) {
        return res.status(400).json({ success: false, message: "Choose a valid recipient type" });
      }
      if (!message) return res.status(400).json({ success: false, message: "Message is required" });
      if (channel === "sms" && message.length > 160) {
        return res.status(400).json({ success: false, message: "SMS message cannot exceed 160 characters" });
      }
      if (channel === "email" && !subject) {
        return res.status(400).json({ success: false, message: "Email subject is required" });
      }

      let recipientRecords = [];
      let targetLabels = [];
      let selectedClassIds = [];
      let selectedSectionIds = [];

      if (messageType === "group") {
        const roleKeys = asUniqueStrings(req.body?.roleKeys);
        if (!roleKeys.length) return res.status(400).json({ success: false, message: "Select at least one recipient group" });

        const availableGroups = await getGroupMessageRoles(school);
        const groupsByKey = new Map(availableGroups.map((group) => [group.key, group]));
        const invalidKeys = roleKeys.filter((key) => !groupsByKey.has(key));
        if (invalidKeys.length) return res.status(400).json({ success: false, message: "One or more selected recipient groups are no longer available" });
        targetLabels = roleKeys.map((key) => groupsByKey.get(key).label);

        const selectedModelGroups = groupRoleModels.filter((group) => roleKeys.includes(group.key));
        const modelRecords = await Promise.all(selectedModelGroups.map((group) => group.model.find(
          roleModelFilter(group, school)
        ).select("_id name owner_name email phone guardian_phone").lean()));
        for (let index = 0; index < selectedModelGroups.length; index += 1) {
          const group = selectedModelGroups[index];
          recipientRecords.push(...modelRecords[index].map((record) => recipientFromRecord(record, group.phoneField)));
        }

        if (roleKeys.includes("employee") || roleKeys.some((key) => key !== "employee")) {
          const staff = await getActiveStaff(school);
          const selectedDesignations = new Set(
            roleKeys.filter((key) => key.startsWith("designation:")).map((key) => key.slice("designation:".length))
          );
          const selectedStaffRoles = new Set(
            roleKeys
              .filter((key) => key !== "employee" && !key.startsWith("designation:"))
              .map((key) => normalizeRbacRoleKey(groupsByKey.get(key)?.label))
              .filter(Boolean)
          );
          const matchingStaff = staff.filter((record) =>
            roleKeys.includes("employee") ||
            selectedDesignations.has(String(record.data?.designation || "").trim().toLowerCase()) ||
            selectedStaffRoles.has(normalizeRbacRoleKey(record.data?.staffRole))
          );
          recipientRecords.push(...matchingStaff.map((record) => recipientFromRecord(record)));
        }
      } else {
        selectedClassIds = asUniqueStrings(req.body?.classIds);
        selectedSectionIds = asUniqueStrings(req.body?.sectionIds);
        if (!selectedClassIds.length) return res.status(400).json({ success: false, message: "Select at least one class" });
        if (![...selectedClassIds, ...selectedSectionIds].every((id) => mongoose.Types.ObjectId.isValid(id))) {
          return res.status(400).json({ success: false, message: "One or more selected classes or sections are invalid" });
        }

        const [selectedClasses, selectedSections] = await Promise.all([
          Class.find({
            _id: { $in: selectedClassIds },
            school,
            active: { $ne: false },
          }).select("_id class_text").lean(),
          selectedSectionIds.length
            ? Section.find({
                _id: { $in: selectedSectionIds },
                school,
                active: { $ne: false },
              }).select("_id name").lean()
            : [],
        ]);
        if (selectedClasses.length !== selectedClassIds.length) {
          return res.status(400).json({ success: false, message: "One or more selected classes are invalid" });
        }
        if (selectedSections.length !== selectedSectionIds.length) {
          return res.status(400).json({ success: false, message: "One or more selected sections are invalid" });
        }

        const studentFilter = {
          school,
          class: { $in: selectedClassIds },
          status: "Active",
          isDisabled: { $ne: true },
        };
        if (selectedSections.length) {
          studentFilter.section = { $in: selectedSections.map((section) => section.name) };
        }
        const students = await StudentAdmission.find(studentFilter)
          .select("_id firstName lastName username admissionNo email whatsappNumber mobileNumber smsNumber alternateMobileNumber parentUser")
          .populate("parentUser", "name email phone status")
          .lean();
        recipientRecords.push(...students.map(studentAdmissionRecipient));
        recipientRecords.push(
          ...students
            .map((student) => student.parentUser)
            .filter((parent) => parent && parent.status !== "Inactive")
            .map((parent) => recipientFromRecord(parent))
        );
        targetLabels = selectedClasses.map((item) => item.class_text);
        targetLabels.push(...selectedSections.map((section) => section.name));
      }

      const addressField = channel === "email" ? "email" : "phone";
      const recipientsByAddress = new Map();
      for (const recipient of recipientRecords) {
        const address = recipient[addressField];
        if (address && !recipientsByAddress.has(address)) {
          recipientsByAddress.set(address, { ...recipient, address });
        }
      }
      const recipients = [...recipientsByAddress.values()];
      if (!recipients.length) {
        return res.status(400).json({
          success: false,
          message: `No recipients with a valid ${channel === "email" ? "email address" : "phone number"} were found`,
        });
      }

      const data = {
        channel,
        messageType,
        subject,
        message,
        targetGroups: messageType === "group" ? targetLabels : [],
        classIds: selectedClassIds,
        sectionIds: selectedSectionIds,
        recipientCount: recipients.length,
        recipients,
        status: "Pending",
        queuedAt: new Date().toISOString(),
      };

      let mailConfig;
      if (channel === "email") {
        mailConfig = await getSchoolMailConfig(school);
      }

      messageRecord = await Communication.create({
        school,
        resource: "group-message",
        data,
        createdBy: req.user.id,
      });

      if (channel === "email") {
        try {
          await deliverSchoolEmail(mailConfig, {
            emails: recipients.map((recipient) => recipient.email),
            subject,
            message,
          });
          await Communication.findByIdAndUpdate(messageRecord._id, {
            $set: { "data.status": "Sent", "data.sentAt": new Date().toISOString() },
          });
          data.status = "Sent";
        } catch (deliveryError) {
          await Communication.findByIdAndUpdate(messageRecord._id, {
            $set: { "data.status": "Failed", "data.deliveryError": deliveryError.message },
          });
          return res.status(502).json({ success: false, message: "Email delivery failed", error: deliveryError.message });
        }
      }

      return res.status(201).json({
        success: true,
        data: {
          _id: messageRecord._id,
          channel,
          recipientCount: recipients.length,
          status: data.status,
        },
        message: channel === "email"
          ? `Email sent to ${recipients.length} recipient(s)`
          : `SMS queued for ${recipients.length} recipient(s); an SMS gateway is required for delivery`,
      });
    } catch (error) {
      return res.status(error.statusCode || 500).json({ success: false, message: "Unable to send group message", error: error.message });
    }
  },
};