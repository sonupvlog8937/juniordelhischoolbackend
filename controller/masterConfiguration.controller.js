const MasterConfiguration = require("../model/masterConfiguration.model");
const School = require("../model/role/school.model");
const Class = require("../model/class.model");
const Section = require("../model/section.model");
const Subject = require("../model/subject.model");
const HumanResource = require("../model/humanResource.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const formidable = require("formidable");
const { uploadToCloudinary } = require("../utils/cloudinaryUpload");
const nodemailer = require("nodemailer");
const { SYSTEM_SMS_TEMPLATES, mergeSmsTemplateRecords } = require("../config/systemSmsTemplates");
const { sortByRollAsc } = require("../utils/studentRollSort");

const MODULES = [
  "session", "school-info", "rooms-assign", "app-version", "house-name", "hobby-group", "religion", "caste", "disabilities", "designation", "department", "library-setting", "general-settings", "online-payment", "payment-method", "sms-settings", "sms-template", "mail-settings", "biometric-device", "school-shifts", "working-days-template", "school-config", "boards", "enquiry-statuses", "enquiry-sources", "school-group", "user-status", "certificate-settings", "id-card-settings", "class-subject", "student-subject",
];

const validModule = (module) => MODULES.includes(module);
const schoolId = (req) => req.user.schoolId || req.user.id;

const getSmsTemplateWorkspace = async (req, res) => {
  try {
    const records = await MasterConfiguration.find({
      school: schoolId(req),
      module: "sms-template",
    }).select("_id name active data").sort({ createdAt: -1 }).lean();
    return res.json({ success: true, data: mergeSmsTemplateRecords(records) });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Unable to load SMS templates", error: error.message });
  }
};

const updateSystemSmsTemplate = async (req, res) => {
  try {
    const template = SYSTEM_SMS_TEMPLATES.find((item) => item.key === req.params.key);
    if (!template) return res.status(404).json({ success: false, message: "System SMS template not found" });

    const smsContent = String(req.body?.smsContent || "").trim();
    const dltTemplateId = String(req.body?.dltTemplateId || "").trim();
    if (!smsContent) return res.status(400).json({ success: false, message: "SMS content is required" });
    if (dltTemplateId.length > 100) {
      return res.status(400).json({ success: false, message: "DLT Template ID cannot exceed 100 characters" });
    }

    const record = await MasterConfiguration.findOneAndUpdate(
      {
        school: schoolId(req),
        module: "sms-template",
        "data.templateType": "system",
        "data.templateKey": template.key,
      },
      {
        $set: {
          name: template.name,
          active: true,
          data: {
            templateType: "system",
            templateKey: template.key,
            category: template.category,
            smsName: template.name,
            smsContent,
            dltTemplateId,
          },
        },
      },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    ).lean();

    return res.json({
      success: true,
      data: {
        _id: record._id,
        key: template.key,
        name: template.name,
        category: template.category,
        content: record.data.smsContent,
        dltTemplateId: record.data.dltTemplateId || "",
      },
      message: "System SMS template updated",
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Unable to update system SMS template", error: error.message });
  }
};

const sanitizeMasterRecord = (record) => {
  if (!record) return record;
  const copy = typeof record.toObject === "function" ? record.toObject() : { ...record };
  if (copy.module === "mail-settings" && copy.data) {
    copy.data = { ...copy.data, password: copy.data.password ? "********" : "" };
  }
  return copy;
};

const normalizeFields = (fields) =>
  Object.fromEntries(Object.entries(fields || {}).map(([key, value]) => [key, Array.isArray(value) ? value[0] : value]));

const parseMasterRequest = async (req) => {
  if (!String(req.headers["content-type"] || "").includes("multipart/form-data")) {
    return { ...req.body, files: {} };
  }
  const parsed = await new Promise((resolve, reject) => {
    const form = new formidable.IncomingForm({ multiples: false, keepExtensions: true, maxFileSize: 5 * 1024 * 1024 });
    form.parse(req, (error, fields, files) => error ? reject(error) : resolve({ fields: normalizeFields(fields), files }));
  });
  let data = {};
  if (parsed.fields.data) {
    try { data = JSON.parse(parsed.fields.data); } catch { data = {}; }
  }
  return {
    name: parsed.fields.name || "",
    active: parsed.fields.active === true || parsed.fields.active === "true",
    data: { ...data },
    files: parsed.files,
  };
};

const getModule = async (req, res) => {
  try {
    if (!validModule(req.params.module)) return res.status(400).json({ success: false, message: "Invalid master module" });
    const data = await MasterConfiguration.find({ school: schoolId(req), module: req.params.module }).sort({ createdAt: -1 }).lean();
    return res.json({ success: true, data: data.map(sanitizeMasterRecord) });
  } catch (error) { return res.status(500).json({ success: false, message: "Unable to fetch master configuration", error: error.message }); }
};

const createModuleRecord = async (req, res) => {
  try {
    if (!validModule(req.params.module)) return res.status(400).json({ success: false, message: "Invalid master module" });
    const parsedRequest = await parseMasterRequest(req);
    const { name = "", data = {}, active = true, files = {} } = parsedRequest;
    const module = req.params.module;
    const cleanName = String(name).trim();
    if (!cleanName) return res.status(400).json({ success: false, message: "Name is required" });

    if (module === "rooms-assign") {
      if (!data.classId || !data.sectionId || !String(data.roomNo || "").trim()) {
        return res.status(400).json({ success: false, message: "Class, section and room number are required" });
      }
      data.roomNo = String(data.roomNo).trim();
      const duplicate = await MasterConfiguration.findOne({
        school: schoolId(req),
        module,
        "data.classId": data.classId,
        "data.sectionId": data.sectionId,
        "data.roomNo": data.roomNo,
        active: { $ne: false },
      });
      if (duplicate) return res.status(409).json({ success: false, message: "This room is already assigned to the selected class and section" });
    }

    if (module === "app-version") {
      const platform = String(data.platform || name || "").trim();
      if (!platform || !String(data.minSupported || "").trim() || !String(data.latest || "").trim()) {
        return res.status(400).json({ success: false, message: "Platform, minimum supported version and latest version are required" });
      }
      data.platform = platform;
      data.forceUpdate = Boolean(data.forceUpdate);
      const duplicate = await MasterConfiguration.findOne({
        school: schoolId(req),
        module,
        "data.platform": { $regex: `^${platform.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
      });
      if (duplicate) return res.status(409).json({ success: false, message: "An app version record already exists for this platform" });
    }

    if (module === "house-name") {
      const houseName = String(data.name || name || "").trim();
      if (!houseName) return res.status(400).json({ success: false, message: "House name is required" });
      data.name = houseName;
      const duplicate = await MasterConfiguration.findOne({
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${houseName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${houseName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A house with this name already exists" });
    }

    if (module === "religion") {
      const religionName = String(data.name || name || "").trim();
      if (!religionName) return res.status(400).json({ success: false, message: "Religion name is required" });
      data.name = religionName;
      const duplicate = await MasterConfiguration.findOne({
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${religionName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${religionName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A religion with this name already exists" });
    }

    if (module === "disabilities") {
      const disabilityName = String(data.name || name || "").trim();
      if (!disabilityName) return res.status(400).json({ success: false, message: "Disability name is required" });
      data.name = disabilityName;
      const duplicate = await MasterConfiguration.findOne({
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${disabilityName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${disabilityName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A disability with this name already exists" });
    }

    if (module === "designation") {
      const designationName = String(data.name || name || "").trim();
      if (!designationName) return res.status(400).json({ success: false, message: "Designation name is required" });
      data.name = designationName;
      const duplicate = await MasterConfiguration.findOne({
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${designationName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${designationName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A designation with this name already exists" });
    }

    if (module === "department") {
      const departmentName = String(data.name || name || "").trim();
      if (!departmentName) return res.status(400).json({ success: false, message: "Department name is required" });
      data.name = departmentName;
      const duplicate = await MasterConfiguration.findOne({
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${departmentName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${departmentName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A department with this name already exists" });
    }

    if (module === "online-payment") {
      const requiredText = [
        ["upiId", "UPI Id"],
        ["upiHolderName", "UPI Holder Name"],
        ["accountNo", "Account No."],
      ];
      for (const [key, label] of requiredText) {
        if (!String(data[key] || "").trim()) return res.status(400).json({ success: false, message: `${label} is required` });
      }
      for (const key of ["qrCode", "promoImage", "welcomeCard"]) {
        const file = Array.isArray(files[key]) ? files[key][0] : files[key];
        if (file) {
          if (!String(file.mimetype || "").startsWith("image/")) {
            return res.status(400).json({ success: false, message: `${key} must be an image file` });
          }
          data[key] = await uploadToCloudinary(file.filepath || file.path, "online-payment");
        }
      }
      const existingSetting = await MasterConfiguration.findOne({ school: schoolId(req), module });
      if (existingSetting) return res.status(409).json({ success: false, message: "Online payment settings already exist. Update the existing settings instead." });
    }

    if (module === "payment-method") {
      const methodName = String(data.name || name || "").trim();
      if (!methodName) return res.status(400).json({ success: false, message: "Payment method name is required" });
      data.name = methodName;
      const duplicate = await MasterConfiguration.findOne({
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${methodName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${methodName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A payment method with this name already exists" });
    }

    if (module === "sms-settings") {
      const booleanKeys = [
        "feeSms", "birthdaySms", "admissionSms", "registrationSms", "visitorSms",
        "admissionQuerySms", "biometricCheckinStudents", "biometricCheckoutStudents",
        "biometricCheckinStaff", "biometricCheckoutStaff", "sendAllStaffAttendanceSms",
      ];
      for (const key of booleanKeys) {
        data[key] = data[key] === true || data[key] === "true" || data[key] === "on";
      }
      data.administrationNumbers = String(data.administrationNumbers || "").trim();
      const existingSetting = await MasterConfiguration.findOne({ school: schoolId(req), module });
      if (existingSetting) return res.status(409).json({ success: false, message: "SMS settings already exist. Update the existing settings instead." });
    }

    if (module === "sms-template") {
      const smsName = String(data.smsName || name || "").trim();
      const smsContent = String(data.smsContent || "").trim();
      if (!smsName) return res.status(400).json({ success: false, message: "SMS name is required" });
      if (!smsContent) return res.status(400).json({ success: false, message: "SMS content is required" });
      if (SYSTEM_SMS_TEMPLATES.some((template) => template.name.toLowerCase() === smsName.toLowerCase())) {
        return res.status(409).json({ success: false, message: "This name is reserved for a system SMS template" });
      }
      data.smsName = smsName;
      data.smsContent = smsContent;
      const duplicate = await MasterConfiguration.findOne({
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${smsName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.smsName": { $regex: `^${smsName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "An SMS template with this name already exists" });
    }

    if (module === "biometric-device") {
      const sn = String(data.sn || "").trim();
      const ip = String(data.ip || "").trim();
      if (!sn) return res.status(400).json({ success: false, message: "Serial number (SN) is required" });
      if (!ip) return res.status(400).json({ success: false, message: "IP address is required" });
      data.sn = sn;
      data.ip = ip;
      data.description = String(data.description || "").trim();
      const duplicate = await MasterConfiguration.findOne({
        school: schoolId(req),
        module,
        $or: [
          { "data.sn": { $regex: `^${sn.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.ip": ip },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A biometric device with this SN or IP already exists" });
    }

    if (module === "school-shifts") {
      const shiftName = String(data.shiftName || name || "").trim();
      const timeKeys = ["checkinStart", "checkinEnd", "checkinTime", "checkoutStart", "checkoutEnd", "checkoutTime"];
      if (!shiftName) return res.status(400).json({ success: false, message: "Shift name is required" });
      for (const key of timeKeys) {
        if (!String(data[key] || "").trim()) return res.status(400).json({ success: false, message: "All shift time fields are required" });
      }
      if (data.timeDuration === "" || data.timeDuration == null || !Number.isFinite(Number(data.timeDuration)) || Number(data.timeDuration) < 0) {
        return res.status(400).json({ success: false, message: "Time duration must be a valid non-negative number" });
      }
      data.shiftName = shiftName;
      data.timeDuration = Number(data.timeDuration);
      const duplicate = await MasterConfiguration.findOne({
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${shiftName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.shiftName": { $regex: `^${shiftName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A school shift with this name already exists" });
      if (data.isDefault) {
        await MasterConfiguration.updateMany(
          { school: schoolId(req), module, "data.isDefault": true },
          { $set: { "data.isDefault": false } }
        );
      }
    }

    if (module === "working-days-template") {
      const templateName = String(data.name || name || "").trim();
      const className = String(data.className || "").trim();
      if (!templateName) return res.status(400).json({ success: false, message: "Template name is required" });
      if (!className) return res.status(400).json({ success: false, message: "Class is required" });
      data.name = templateName;
      data.className = className;
      const duplicate = await MasterConfiguration.findOne({
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${templateName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${templateName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A working days template with this name already exists" });
    }

    if (module === "mail-settings") {
      const configName = String(data.name || name || "").trim();
      const host = String(data.host || "").trim();
      const username = String(data.username || "").trim();
      const fromEmail = String(data.fromEmail || "").trim();
      if (!configName) return res.status(400).json({ success: false, message: "Mail configuration name is required" });
      if (!host) return res.status(400).json({ success: false, message: "SMTP host is required" });
      if (!username) return res.status(400).json({ success: false, message: "SMTP username is required" });
      if (!String(data.password || "").trim()) return res.status(400).json({ success: false, message: "SMTP password is required" });
      if (fromEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fromEmail)) {
        return res.status(400).json({ success: false, message: "From email is invalid" });
      }
      if (nextData.replyToEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(nextData.replyToEmail))) {
        return res.status(400).json({ success: false, message: "Reply-to email is invalid" });
      }
      if (data.replyToEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(data.replyToEmail))) {
        return res.status(400).json({ success: false, message: "Reply-to email is invalid" });
      }
      data.name = configName;
      data.host = host;
      data.username = username;
      data.replyToEmail = String(data.replyToEmail || "").trim();
      data.testEmail = String(data.testEmail || fromEmail || "").trim();
      data.timeoutSeconds = data.timeoutSeconds === "" || data.timeoutSeconds == null ? 10 : Number(data.timeoutSeconds);
      if (!Number.isInteger(data.timeoutSeconds) || data.timeoutSeconds < 5 || data.timeoutSeconds > 60) {
        return res.status(400).json({ success: false, message: "Connection timeout must be between 5 and 60 seconds" });
      }
      data.port = data.port === "" || data.port == null ? 587 : Number(data.port);
      if (!Number.isInteger(data.port) || data.port < 1 || data.port > 65535) {
        return res.status(400).json({ success: false, message: "SMTP port must be between 1 and 65535" });
      }
      data.secure = data.secure === true || data.secure === "true" || data.secure === "on";
      const duplicate = await MasterConfiguration.findOne({
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${configName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${configName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A mail configuration with this name already exists" });
      if (data.isDefault) {
        await MasterConfiguration.updateMany(
          { school: schoolId(req), module, "data.isDefault": true },
          { $set: { "data.isDefault": false } }
        );
      }
    }

    if (module === "school-config") {
      const key = String(data.key || name || "").trim();
      if (!key) return res.status(400).json({ success: false, message: "Configuration key is required" });
      if (data.value === undefined || data.value === null) {
        return res.status(400).json({ success: false, message: "Configuration value is required" });
      }
      data.key = key;
      data.value = typeof data.value === "string" ? data.value : JSON.stringify(data.value);
      const duplicate = await MasterConfiguration.findOne({
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.key": { $regex: `^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A configuration with this key already exists" });
    }

    if (module === "boards") {
      const boardName = String(data.name || name || "").trim();
      const shortCode = String(data.shortCode || "").trim();
      if (!shortCode) return res.status(400).json({ success: false, message: "Board short code is required" });
      if (!boardName) return res.status(400).json({ success: false, message: "Board name is required" });
      data.shortCode = shortCode;
      data.name = boardName;
      data.description = String(data.description || "").trim();
      const duplicate = await MasterConfiguration.findOne({
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${boardName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.shortCode": { $regex: `^${shortCode.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A board with this name or short code already exists" });
      if (data.isDefault) {
        await MasterConfiguration.updateMany(
          { school: schoolId(req), module, "data.isDefault": true },
          { $set: { "data.isDefault": false } }
        );
      }
    }

    if (module === "enquiry-statuses") {
      const statusName = String(data.name || name || "").trim();
      if (!statusName) return res.status(400).json({ success: false, message: "Enquiry status name is required" });
      data.name = statusName;
      data.order = data.order === "" || data.order == null ? 0 : Number(data.order);
      data.colour = String(data.colour || "").trim();
      if (!Number.isFinite(data.order) || data.order < 0) {
        return res.status(400).json({ success: false, message: "Status order must be a non-negative number" });
      }
      const duplicate = await MasterConfiguration.findOne({
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${statusName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${statusName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "An enquiry status with this name already exists" });
      if (data.isDefault) {
        await MasterConfiguration.updateMany(
          { school: schoolId(req), module, "data.isDefault": true },
          { $set: { "data.isDefault": false } }
        );
      }
    }

    if (module === "enquiry-sources") {
      const sourceName = String(data.name || name || "").trim();
      if (!sourceName) return res.status(400).json({ success: false, message: "Enquiry source name is required" });
      data.name = sourceName;
      data.order = data.order === "" || data.order == null ? 0 : Number(data.order);
      if (!Number.isFinite(data.order) || data.order < 0) {
        return res.status(400).json({ success: false, message: "Source order must be a non-negative number" });
      }
      const duplicate = await MasterConfiguration.findOne({
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${sourceName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${sourceName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "An enquiry source with this name already exists" });
      if (data.isDefault) {
        await MasterConfiguration.updateMany(
          { school: schoolId(req), module, "data.isDefault": true },
          { $set: { "data.isDefault": false } }
        );
      }
    }

    if (module === "user-status") {
      const statusName = String(data.name || name || "").trim();
      if (!statusName) return res.status(400).json({ success: false, message: "User status name is required" });
      data.name = statusName;
      data.statusLabel = String(data.statusLabel || statusName).trim();
      data.icon = String(data.icon || "").trim();
      data.order = data.order === "" || data.order == null ? 0 : Number(data.order);
      if (!Number.isFinite(data.order) || data.order < 0) {
        return res.status(400).json({ success: false, message: "Status order must be a non-negative number" });
      }
      data.color = String(data.color || "").trim();
      if (data.color && !/^#[0-9a-f]{6}$/i.test(data.color)) {
        return res.status(400).json({ success: false, message: "Color must be a valid hex value" });
      }
      data.countAsPresent = data.countAsPresent === true || data.countAsPresent === "true" || data.countAsPresent === "on";
      const duplicate = await MasterConfiguration.findOne({
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${statusName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${statusName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A user status with this name already exists" });
      if (data.isDefault) {
        await MasterConfiguration.updateMany(
          { school: schoolId(req), module, "data.isDefault": true },
          { $set: { "data.isDefault": false } }
        );
      }
    }

    if (module === "user-status") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const statusName = String(req.body.name || nextData.name || existing.name || "").trim();
      if (!statusName) return res.status(400).json({ success: false, message: "User status name is required" });
      const order = nextData.order === "" || nextData.order == null ? 0 : Number(nextData.order);
      if (!Number.isFinite(order) || order < 0) {
        return res.status(400).json({ success: false, message: "Status order must be a non-negative number" });
      }
      if (nextData.color && !/^#[0-9a-f]{6}$/i.test(String(nextData.color))) {
        return res.status(400).json({ success: false, message: "Color must be a valid hex value" });
      }
      const duplicate = await MasterConfiguration.findOne({
        _id: { $ne: existing._id },
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${statusName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${statusName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A user status with this name already exists" });
      if (nextData.isDefault) {
        await MasterConfiguration.updateMany(
          { school: schoolId(req), module, "data.isDefault": true, _id: { $ne: existing._id } },
          { $set: { "data.isDefault": false } }
        );
      }
    }

    if (module === "certificate-settings") {
      const certificateName = String(data.name || name || "").trim();
      const certificateType = String(data.certificateType || "").trim();
      if (!certificateName) return res.status(400).json({ success: false, message: "Certificate name is required" });
      if (!certificateType) return res.status(400).json({ success: false, message: "Certificate type is required" });
      data.name = certificateName;
      data.certificateType = certificateType;
      data.headerText = String(data.headerText || "").trim();
      data.bodyTemplate = String(data.bodyTemplate || "").trim();
      data.footerText = String(data.footerText || "").trim();
      data.signatoryName = String(data.signatoryName || "").trim();
      data.signatoryDesignation = String(data.signatoryDesignation || "").trim();
      data.paperSize = ["A4", "Letter"].includes(String(data.paperSize || "")) ? data.paperSize : "A4";
      data.orientation = ["Portrait", "Landscape"].includes(String(data.orientation || "")) ? data.orientation : "Portrait";
      data.placeholders = String(data.placeholders || "{{studentName}}, {{fatherName}}, {{motherName}}, {{admissionNo}}, {{certificateNo}}, {{className}}, {{section}}, {{dateOfBirth}}, {{dateOfIssue}}, {{schoolName}}, {{session}}").trim();
      data.showLogo = data.showLogo === true || data.showLogo === "true" || data.showLogo === "on";
      data.showQr = data.showQr === true || data.showQr === "true" || data.showQr === "on";
      const duplicate = await MasterConfiguration.findOne({
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${certificateName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${certificateName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A certificate template with this name already exists" });
      if (data.isDefault) {
        await MasterConfiguration.updateMany(
          { school: schoolId(req), module, "data.isDefault": true },
          { $set: { "data.isDefault": false } }
        );
      }
    }

    if (module === "id-card-settings") {
      const templateName = String(data.name || name || "").trim();
      if (!templateName) return res.status(400).json({ success: false, message: "ID card template name is required" });
      data.name = templateName;
      data.primaryColor = String(data.primaryColor || "").trim();
      data.secondaryColor = String(data.secondaryColor || "").trim();
      const hex = /^#[0-9a-f]{6}$/i;
      if (data.primaryColor && !hex.test(data.primaryColor)) {
        return res.status(400).json({ success: false, message: "Primary color must be a valid hex color" });
      }
      if (data.secondaryColor && !hex.test(data.secondaryColor)) {
        return res.status(400).json({ success: false, message: "Secondary color must be a valid hex color" });
      }
      data.showPhoto = data.showPhoto === true || data.showPhoto === "true" || data.showPhoto === "on";
      data.showQr = data.showQr === true || data.showQr === "true" || data.showQr === "on";
      data.background = String(data.background || "none").trim();
      data.layout = ["Standard", "Compact", "Modern"].includes(String(data.layout || "")) ? data.layout : "Standard";
      for (const [key, fallback] of [["photoWidth", 100], ["photoHeight", 120], ["detailFontSize", 12], ["nameSize", 16]]) {
        const value = Number(data[key] ?? fallback);
        data[key] = Number.isFinite(value) && value > 0 ? value : fallback;
      }
      data.fieldsToShow = String(data.fieldsToShow || "").split(/\r?\n|,/).map((v) => v.trim()).filter(Boolean);
      const duplicate = await MasterConfiguration.findOne({
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${templateName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${templateName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "An ID card template with this name already exists" });
      if (data.isDefault) {
        await MasterConfiguration.updateMany(
          { school: schoolId(req), module, "data.isDefault": true },
          { $set: { "data.isDefault": false } }
        );
      }
    }

    if (module === "class-subject") {
      const className = String(data.className || "").trim();
      const subjectName = String(data.subjectName || "").trim();
      const academicSession = String(data.academicSession || "").trim();
      const subjectType = String(data.subjectType || "").trim();
      if (!className) return res.status(400).json({ success: false, message: "Class is required" });
      if (!subjectName) return res.status(400).json({ success: false, message: "Subject is required" });
      if (!academicSession) return res.status(400).json({ success: false, message: "Academic session is required" });
      if (!["Core", "Elective", "Additional", "Optional"].includes(subjectType)) {
        return res.status(400).json({ success: false, message: "Invalid subject type" });
      }
      const weeklyPeriods = Number(data.weeklyPeriods);
      const maxMarks = data.maxMarks === "" || data.maxMarks == null ? null : Number(data.maxMarks);
      const passMarks = data.passMarks === "" || data.passMarks == null ? null : Number(data.passMarks);
      if (!Number.isFinite(weeklyPeriods) || weeklyPeriods < 1) {
        return res.status(400).json({ success: false, message: "Weekly periods must be at least 1" });
      }
      if (maxMarks !== null && (!Number.isFinite(maxMarks) || maxMarks < 0)) {
        return res.status(400).json({ success: false, message: "Max marks must be a non-negative number" });
      }
      if (passMarks !== null && (!Number.isFinite(passMarks) || passMarks < 0)) {
        return res.status(400).json({ success: false, message: "Pass marks must be a non-negative number" });
      }
      if (maxMarks !== null && passMarks !== null && passMarks > maxMarks) {
        return res.status(400).json({ success: false, message: "Pass marks cannot exceed max marks" });
      }
      const theoryPeriods = data.theoryPeriods === "" || data.theoryPeriods == null ? 0 : Number(data.theoryPeriods);
      const practicalPeriods = data.practicalPeriods === "" || data.practicalPeriods == null ? 0 : Number(data.practicalPeriods);
      if (!Number.isFinite(theoryPeriods) || theoryPeriods < 0 || !Number.isFinite(practicalPeriods) || practicalPeriods < 0) {
        return res.status(400).json({ success: false, message: "Theory and practical periods must be non-negative numbers" });
      }
      if (theoryPeriods + practicalPeriods > weeklyPeriods) {
        return res.status(400).json({ success: false, message: "Theory and practical periods cannot exceed weekly periods" });
      }
      if (data.effectiveFrom && data.effectiveTo && new Date(data.effectiveTo) < new Date(data.effectiveFrom)) {
        return res.status(400).json({ success: false, message: "Effective To cannot be before Effective From" });
      }
      data.weeklyPeriods = weeklyPeriods;
      data.maxMarks = maxMarks;
      data.passMarks = passMarks;
      data.academicSession = academicSession;
      data.subjectType = subjectType;
      data.subjectCode = String(data.subjectCode || "").trim();
      data.displayOrder = data.displayOrder === "" || data.displayOrder == null ? 0 : Number(data.displayOrder);
      data.theoryPeriods = theoryPeriods;
      data.practicalPeriods = practicalPeriods;
      data.isElective = data.isElective === true || data.isElective === "true";
      data.isPractical = data.isPractical === true || data.isPractical === "true";
      const duplicate = await MasterConfiguration.findOne({
        school: schoolId(req),
        module,
        "data.className": className,
        "data.section": String(data.section || "").trim(),
        "data.subjectName": subjectName,
        "data.academicSession": academicSession,
      });
      if (duplicate) return res.status(409).json({ success: false, message: "This class-subject mapping already exists" });
      data.name = `${className}${data.section ? ` - ${data.section}` : ""} - ${subjectName}`;
    }

    if (module === "student-subject") {
      const studentName = String(data.studentName || "").trim();
      const className = String(data.className || "").trim();
      const subjectName = String(data.subjectName || "").trim();
      const subjectType = String(data.subjectType || "").trim();
      const academicSession = String(data.academicSession || "").trim();
      if (!studentName) return res.status(400).json({ success: false, message: "Student is required" });
      if (!className) return res.status(400).json({ success: false, message: "Class is required" });
      if (!subjectName) return res.status(400).json({ success: false, message: "Subject is required" });
      if (!subjectType) return res.status(400).json({ success: false, message: "Subject type is required" });
      if (!academicSession) return res.status(400).json({ success: false, message: "Academic session is required" });
      if (!["Compulsory", "Elective", "Additional", "Optional"].includes(subjectType)) {
        return res.status(400).json({ success: false, message: "Invalid subject type" });
      }
      if (data.effectiveFrom && data.effectiveTo && new Date(data.effectiveTo) < new Date(data.effectiveFrom)) {
        return res.status(400).json({ success: false, message: "Effective To cannot be before Effective From" });
      }
      data.subjectCode = String(data.subjectCode || "").trim();
      data.subjectType = subjectType;
      data.academicSession = academicSession;
      data.isMandatory = data.isMandatory === true || data.isMandatory === "true" || data.isMandatory === "on";
      data.remarks = String(data.remarks || "").trim();
      const duplicate = await MasterConfiguration.findOne({
        school: schoolId(req),
        module,
        "data.studentName": studentName,
        "data.className": className,
        "data.section": String(data.section || "").trim(),
        "data.subjectName": subjectName,
        "data.academicSession": academicSession,
      });
      if (duplicate) return res.status(409).json({ success: false, message: "This student-subject mapping already exists" });
      data.name = `${studentName} - ${subjectName}`;
    }

    if (module === "library-setting") {
      const returnWithDays = Number(data.returnWithDays);
      const noOfDays = Number(data.noOfDays);
      const amountCharged = Number(data.amountCharged);
      if (
        data.returnWithDays === "" || data.returnWithDays == null ||
        data.noOfDays === "" || data.noOfDays == null ||
        data.amountCharged === "" || data.amountCharged == null ||
        !Number.isFinite(returnWithDays) || !Number.isFinite(noOfDays) || !Number.isFinite(amountCharged) ||
        returnWithDays < 0 || noOfDays < 0 || amountCharged < 0
      ) {
        return res.status(400).json({ success: false, message: "Return days, number of days and amount charged must be valid non-negative numbers" });
      }
      data.returnWithDays = returnWithDays;
      data.noOfDays = noOfDays;
      data.amountCharged = amountCharged;
      const existingSetting = await MasterConfiguration.findOne({ school: schoolId(req), module });
      if (existingSetting) return res.status(409).json({ success: false, message: "Library setting already exists. Update the existing setting instead." });
    }

    if (module === "general-settings") {
      const nextData = { ...(data || {}) };
      const booleanKeys = [
        "printReceipt", "showPreviousTermBalance", "showFeeGroupRemoveButton",
        "applyFine", "showFeeAdjustment", "showInventoryDuringPayment",
        "showFullDashboardToAccountant", "showDropoutPassout", "showDiscount",
        "showPartiallyLateFee", "additionalPaymentDetailsRequired",
        "showPurgeTransportHostelIncharge", "allowAccountantEditPayments",
      ];
      for (const key of booleanKeys) {
        nextData[key] = nextData[key] === true || nextData[key] === "true" || nextData[key] === "on";
      }
      if (nextData.noOfDays !== "" && nextData.noOfDays != null) {
        nextData.noOfDays = Number(nextData.noOfDays);
        if (!Number.isFinite(nextData.noOfDays) || nextData.noOfDays < 0) {
          return res.status(400).json({ success: false, message: "No. of Days must be a valid non-negative number" });
        }
      }
      if (nextData.amountCharged !== "" && nextData.amountCharged != null) {
        nextData.amountCharged = Number(nextData.amountCharged);
        if (!Number.isFinite(nextData.amountCharged) || nextData.amountCharged < 0) {
          return res.status(400).json({ success: false, message: "Amount Charged must be a valid non-negative number" });
        }
      }
      Object.assign(data, nextData);
      const existingSetting = await MasterConfiguration.findOne({ school: schoolId(req), module });
      if (existingSetting) return res.status(409).json({ success: false, message: "General settings already exist. Update the existing settings instead." });
    }

    if (module === "hobby-group" || module === "school-group") {
      const groupName = String(data.name || name || "").trim();
      if (!groupName) return res.status(400).json({ success: false, message: "Group name is required" });
      data.name = groupName;
      const duplicate = await MasterConfiguration.findOne({
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${groupName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${groupName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A group with this name already exists" });
    }

    if (module === "session") {
      const startDate = data.startDate;
      const endDate = data.endDate;
      if (!startDate || !endDate) {
        return res.status(400).json({ success: false, message: "Start date and end date are required" });
      }
      if (new Date(endDate) < new Date(startDate)) {
        return res.status(400).json({ success: false, message: "End date cannot be before start date" });
      }
      const duplicate = await MasterConfiguration.findOne({ school: schoolId(req), module, name: { $regex: `^${cleanName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } });
      if (duplicate) return res.status(409).json({ success: false, message: "A session with this name already exists" });
    }

    const record = await MasterConfiguration.create({ school: schoolId(req), module, name: cleanName, data, active });
    if (module === "session" && data.isCurrentSession) {
      await MasterConfiguration.updateMany(
        { school: schoolId(req), module, "data.isCurrentSession": true, _id: { $ne: record._id } },
        { $set: { "data.isCurrentSession": false } }
      );
    }
    return res.status(201).json({ success: true, message: "Configuration saved", data: sanitizeMasterRecord(record) });
  } catch (error) { return res.status(500).json({ success: false, message: "Unable to save master configuration", error: error.message }); }
};

const updateModuleRecord = async (req, res) => {
  try {
    const module = req.params.module;
    const parsedRequest = await parseMasterRequest(req);
    if (Object.keys(parsedRequest.files || {}).length > 0 || parsedRequest.data) {
      req.body = {
        ...req.body,
        name: parsedRequest.name || req.body.name,
        active: parsedRequest.active ?? req.body.active,
        data: parsedRequest.data,
      };
    }
    const existing = await MasterConfiguration.findOne({ _id: req.params.id, school: schoolId(req), module });
    if (!existing) return res.status(404).json({ success: false, message: "Configuration not found" });

    if (module === "rooms-assign") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      if (!nextData.classId || !nextData.sectionId || !String(nextData.roomNo || "").trim()) {
        return res.status(400).json({ success: false, message: "Class, section and room number are required" });
      }
      nextData.roomNo = String(nextData.roomNo).trim();
      const duplicate = await MasterConfiguration.findOne({
        _id: { $ne: existing._id },
        school: schoolId(req),
        module,
        "data.classId": nextData.classId,
        "data.sectionId": nextData.sectionId,
        "data.roomNo": nextData.roomNo,
        active: { $ne: false },
      });
      if (duplicate) return res.status(409).json({ success: false, message: "This room is already assigned to the selected class and section" });
    }

    if (module === "app-version") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const platform = String(nextData.platform || req.body.name || existing.name || "").trim();
      if (!platform || !String(nextData.minSupported || "").trim() || !String(nextData.latest || "").trim()) {
        return res.status(400).json({ success: false, message: "Platform, minimum supported version and latest version are required" });
      }
      const duplicate = await MasterConfiguration.findOne({
        _id: { $ne: existing._id },
        school: schoolId(req),
        module,
        "data.platform": { $regex: `^${platform.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
      });
      if (duplicate) return res.status(409).json({ success: false, message: "An app version record already exists for this platform" });
    }

    if (module === "house-name") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const houseName = String(req.body.name || nextData.name || existing.name || "").trim();
      if (!houseName) return res.status(400).json({ success: false, message: "House name is required" });
      const duplicate = await MasterConfiguration.findOne({
        _id: { $ne: existing._id },
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${houseName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${houseName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A house with this name already exists" });
    }

    if (module === "religion") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const religionName = String(req.body.name || nextData.name || existing.name || "").trim();
      if (!religionName) return res.status(400).json({ success: false, message: "Religion name is required" });
      const duplicate = await MasterConfiguration.findOne({
        _id: { $ne: existing._id },
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${religionName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${religionName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A religion with this name already exists" });
    }

    if (module === "disabilities") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const disabilityName = String(req.body.name || nextData.name || existing.name || "").trim();
      if (!disabilityName) return res.status(400).json({ success: false, message: "Disability name is required" });
      const duplicate = await MasterConfiguration.findOne({
        _id: { $ne: existing._id },
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${disabilityName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${disabilityName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A disability with this name already exists" });
    }

    if (module === "designation") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const designationName = String(req.body.name || nextData.name || existing.name || "").trim();
      if (!designationName) return res.status(400).json({ success: false, message: "Designation name is required" });
      const duplicate = await MasterConfiguration.findOne({
        _id: { $ne: existing._id },
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${designationName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${designationName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A designation with this name already exists" });
    }

    if (module === "department") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const departmentName = String(req.body.name || nextData.name || existing.name || "").trim();
      if (!departmentName) return res.status(400).json({ success: false, message: "Department name is required" });
      const duplicate = await MasterConfiguration.findOne({
        _id: { $ne: existing._id },
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${departmentName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${departmentName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A department with this name already exists" });
    }

    if (module === "library-setting") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const values = [nextData.returnWithDays, nextData.noOfDays, nextData.amountCharged];
      const parsed = values.map(Number);
      if (
        values.some((value) => value === "" || value == null) ||
        parsed.some((value) => !Number.isFinite(value) || value < 0)
      ) {
        return res.status(400).json({ success: false, message: "Return days, number of days and amount charged must be valid non-negative numbers" });
      }
    }

    if (module === "online-payment") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      for (const [key, label] of [["upiId", "UPI Id"], ["upiHolderName", "UPI Holder Name"], ["accountNo", "Account No."]]) {
        if (!String(nextData[key] || "").trim()) return res.status(400).json({ success: false, message: `${label} is required` });
      }
      for (const key of ["qrCode", "promoImage", "welcomeCard"]) {
        const file = Array.isArray(parsedRequest.files?.[key]) ? parsedRequest.files[key][0] : parsedRequest.files?.[key];
        if (file) {
          if (!String(file.mimetype || "").startsWith("image/")) {
            return res.status(400).json({ success: false, message: `${key} must be an image file` });
          }
          nextData[key] = await uploadToCloudinary(file.filepath || file.path, "online-payment");
        }
      }
      req.body.data = nextData;
    }

    if (module === "payment-method") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const methodName = String(req.body.name || nextData.name || existing.name || "").trim();
      if (!methodName) return res.status(400).json({ success: false, message: "Payment method name is required" });
      const duplicate = await MasterConfiguration.findOne({
        _id: { $ne: existing._id },
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${methodName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${methodName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A payment method with this name already exists" });
    }

    if (module === "sms-settings") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const booleanKeys = [
        "feeSms", "birthdaySms", "admissionSms", "registrationSms", "visitorSms",
        "admissionQuerySms", "biometricCheckinStudents", "biometricCheckoutStudents",
        "biometricCheckinStaff", "biometricCheckoutStaff", "sendAllStaffAttendanceSms",
      ];
      for (const key of booleanKeys) {
        nextData[key] = nextData[key] === true || nextData[key] === "true" || nextData[key] === "on";
      }
      nextData.administrationNumbers = String(nextData.administrationNumbers || "").trim();
    }

    if (module === "sms-template") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const smsName = String(req.body.name || nextData.smsName || existing.name || "").trim();
      const smsContent = String(nextData.smsContent || "").trim();
      if (!smsName) return res.status(400).json({ success: false, message: "SMS name is required" });
      if (!smsContent) return res.status(400).json({ success: false, message: "SMS content is required" });
      if (SYSTEM_SMS_TEMPLATES.some((template) => template.name.toLowerCase() === smsName.toLowerCase())) {
        return res.status(409).json({ success: false, message: "This name is reserved for a system SMS template" });
      }
      const duplicate = await MasterConfiguration.findOne({
        _id: { $ne: existing._id },
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${smsName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.smsName": { $regex: `^${smsName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "An SMS template with this name already exists" });
    }

    if (module === "biometric-device") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const sn = String(nextData.sn || "").trim();
      const ip = String(nextData.ip || "").trim();
      if (!sn) return res.status(400).json({ success: false, message: "Serial number (SN) is required" });
      if (!ip) return res.status(400).json({ success: false, message: "IP address is required" });
      const duplicate = await MasterConfiguration.findOne({
        _id: { $ne: existing._id },
        school: schoolId(req),
        module,
        $or: [
          { "data.sn": { $regex: `^${sn.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.ip": ip },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A biometric device with this SN or IP already exists" });
    }

    if (module === "school-shifts") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const shiftName = String(req.body.name || nextData.shiftName || existing.name || "").trim();
      const timeKeys = ["checkinStart", "checkinEnd", "checkinTime", "checkoutStart", "checkoutEnd", "checkoutTime"];
      if (!shiftName) return res.status(400).json({ success: false, message: "Shift name is required" });
      for (const key of timeKeys) {
        if (!String(nextData[key] || "").trim()) return res.status(400).json({ success: false, message: "All shift time fields are required" });
      }
      if (nextData.timeDuration === "" || nextData.timeDuration == null || !Number.isFinite(Number(nextData.timeDuration)) || Number(nextData.timeDuration) < 0) {
        return res.status(400).json({ success: false, message: "Time duration must be a valid non-negative number" });
      }
      const duplicate = await MasterConfiguration.findOne({
        _id: { $ne: existing._id },
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${shiftName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.shiftName": { $regex: `^${shiftName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A school shift with this name already exists" });
      if (nextData.isDefault) {
        await MasterConfiguration.updateMany(
          { school: schoolId(req), module, "data.isDefault": true, _id: { $ne: existing._id } },
          { $set: { "data.isDefault": false } }
        );
      }
    }

    if (module === "working-days-template") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const templateName = String(req.body.name || nextData.name || existing.name || "").trim();
      const className = String(nextData.className || "").trim();
      if (!templateName) return res.status(400).json({ success: false, message: "Template name is required" });
      if (!className) return res.status(400).json({ success: false, message: "Class is required" });
      const duplicate = await MasterConfiguration.findOne({
        _id: { $ne: existing._id },
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${templateName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${templateName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A working days template with this name already exists" });
    }

    if (module === "mail-settings") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const configName = String(req.body.name || nextData.name || existing.name || "").trim();
      const host = String(nextData.host || "").trim();
      const username = String(nextData.username || "").trim();
      const fromEmail = String(nextData.fromEmail || "").trim();
      if (!configName) return res.status(400).json({ success: false, message: "Mail configuration name is required" });
      if (!host) return res.status(400).json({ success: false, message: "SMTP host is required" });
      if (!username) return res.status(400).json({ success: false, message: "SMTP username is required" });
      if (fromEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fromEmail)) {
        return res.status(400).json({ success: false, message: "From email is invalid" });
      }
      if (nextData.password === "********" || !String(nextData.password || "").trim()) {
        nextData.password = existing.data?.password || "";
      }
      if (!String(nextData.password || "").trim()) {
        return res.status(400).json({ success: false, message: "SMTP password is required" });
      }
      const port = nextData.port === "" || nextData.port == null ? 587 : Number(nextData.port);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        return res.status(400).json({ success: false, message: "SMTP port must be between 1 and 65535" });
      }
      const duplicate = await MasterConfiguration.findOne({
        _id: { $ne: existing._id },
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${configName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${configName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A mail configuration with this name already exists" });
      const timeoutSeconds = nextData.timeoutSeconds === "" || nextData.timeoutSeconds == null ? 10 : Number(nextData.timeoutSeconds);
      if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 5 || timeoutSeconds > 60) {
        return res.status(400).json({ success: false, message: "Connection timeout must be between 5 and 60 seconds" });
      }
      req.body.data = {
        ...nextData,
        name: configName,
        port,
        replyToEmail: String(nextData.replyToEmail || "").trim(),
        testEmail: String(nextData.testEmail || fromEmail || "").trim(),
        timeoutSeconds,
        secure: nextData.secure === true || nextData.secure === "true" || nextData.secure === "on",
      };
      if (nextData.isDefault) {
        await MasterConfiguration.updateMany(
          { school: schoolId(req), module, "data.isDefault": true, _id: { $ne: existing._id } },
          { $set: { "data.isDefault": false } }
        );
      }
    }

    if (module === "school-config") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const key = String(req.body.name || nextData.key || existing.name || "").trim();
      if (!key) return res.status(400).json({ success: false, message: "Configuration key is required" });
      if (nextData.value === undefined || nextData.value === null) {
        return res.status(400).json({ success: false, message: "Configuration value is required" });
      }
      const duplicate = await MasterConfiguration.findOne({
        _id: { $ne: existing._id },
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.key": { $regex: `^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A configuration with this key already exists" });
    }

    if (module === "boards") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const boardName = String(req.body.name || nextData.name || existing.name || "").trim();
      const shortCode = String(nextData.shortCode || "").trim();
      if (!shortCode) return res.status(400).json({ success: false, message: "Board short code is required" });
      if (!boardName) return res.status(400).json({ success: false, message: "Board name is required" });
      const duplicate = await MasterConfiguration.findOne({
        _id: { $ne: existing._id },
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${boardName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.shortCode": { $regex: `^${shortCode.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A board with this name or short code already exists" });
      if (nextData.isDefault) {
        await MasterConfiguration.updateMany(
          { school: schoolId(req), module, "data.isDefault": true, _id: { $ne: existing._id } },
          { $set: { "data.isDefault": false } }
        );
      }
    }

    if (module === "enquiry-statuses") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const statusName = String(req.body.name || nextData.name || existing.name || "").trim();
      if (!statusName) return res.status(400).json({ success: false, message: "Enquiry status name is required" });
      const order = nextData.order === "" || nextData.order == null ? 0 : Number(nextData.order);
      if (!Number.isFinite(order) || order < 0) {
        return res.status(400).json({ success: false, message: "Status order must be a non-negative number" });
      }
      const duplicate = await MasterConfiguration.findOne({
        _id: { $ne: existing._id },
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${statusName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${statusName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "An enquiry status with this name already exists" });
      if (nextData.isDefault) {
        await MasterConfiguration.updateMany(
          { school: schoolId(req), module, "data.isDefault": true, _id: { $ne: existing._id } },
          { $set: { "data.isDefault": false } }
        );
      }
    }

    if (module === "enquiry-sources") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const sourceName = String(req.body.name || nextData.name || existing.name || "").trim();
      if (!sourceName) return res.status(400).json({ success: false, message: "Enquiry source name is required" });
      const order = nextData.order === "" || nextData.order == null ? 0 : Number(nextData.order);
      if (!Number.isFinite(order) || order < 0) {
        return res.status(400).json({ success: false, message: "Source order must be a non-negative number" });
      }
      const duplicate = await MasterConfiguration.findOne({
        _id: { $ne: existing._id },
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${sourceName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${sourceName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "An enquiry source with this name already exists" });
      if (nextData.isDefault) {
        await MasterConfiguration.updateMany(
          { school: schoolId(req), module, "data.isDefault": true, _id: { $ne: existing._id } },
          { $set: { "data.isDefault": false } }
        );
      }
    }

    if (module === "certificate-settings") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const certificateName = String(req.body.name || nextData.name || existing.name || "").trim();
      const certificateType = String(nextData.certificateType || "").trim();
      if (!certificateName) return res.status(400).json({ success: false, message: "Certificate name is required" });
      if (!certificateType) return res.status(400).json({ success: false, message: "Certificate type is required" });
      const duplicate = await MasterConfiguration.findOne({
        _id: { $ne: existing._id },
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${certificateName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${certificateName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A certificate template with this name already exists" });
      if (nextData.isDefault) {
        await MasterConfiguration.updateMany(
          { school: schoolId(req), module, "data.isDefault": true, _id: { $ne: existing._id } },
          { $set: { "data.isDefault": false } }
        );
      }
    }

    if (module === "id-card-settings") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const templateName = String(req.body.name || nextData.name || existing.name || "").trim();
      if (!templateName) return res.status(400).json({ success: false, message: "ID card template name is required" });
      const hex = /^#[0-9a-f]{6}$/i;
      if (nextData.primaryColor && !hex.test(String(nextData.primaryColor))) {
        return res.status(400).json({ success: false, message: "Primary color must be a valid hex color" });
      }
      if (nextData.secondaryColor && !hex.test(String(nextData.secondaryColor))) {
        return res.status(400).json({ success: false, message: "Secondary color must be a valid hex color" });
      }
      const duplicate = await MasterConfiguration.findOne({
        _id: { $ne: existing._id },
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${templateName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${templateName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "An ID card template with this name already exists" });
      if (nextData.isDefault) {
        await MasterConfiguration.updateMany(
          { school: schoolId(req), module, "data.isDefault": true, _id: { $ne: existing._id } },
          { $set: { "data.isDefault": false } }
        );
      }
    }

    if (module === "class-subject") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const className = String(nextData.className || "").trim();
      const subjectName = String(nextData.subjectName || "").trim();
      const academicSession = String(nextData.academicSession || "").trim();
      const subjectType = String(nextData.subjectType || "").trim();
      if (!className) return res.status(400).json({ success: false, message: "Class is required" });
      if (!subjectName) return res.status(400).json({ success: false, message: "Subject is required" });
      if (!academicSession) return res.status(400).json({ success: false, message: "Academic session is required" });
      if (!["Core", "Elective", "Additional", "Optional"].includes(subjectType)) {
        return res.status(400).json({ success: false, message: "Invalid subject type" });
      }
      const weeklyPeriods = Number(nextData.weeklyPeriods);
      const maxMarks = nextData.maxMarks === "" || nextData.maxMarks == null ? null : Number(nextData.maxMarks);
      const passMarks = nextData.passMarks === "" || nextData.passMarks == null ? null : Number(nextData.passMarks);
      if (!Number.isFinite(weeklyPeriods) || weeklyPeriods < 1) {
        return res.status(400).json({ success: false, message: "Weekly periods must be at least 1" });
      }
      if (maxMarks !== null && (!Number.isFinite(maxMarks) || maxMarks < 0)) {
        return res.status(400).json({ success: false, message: "Max marks must be a non-negative number" });
      }
      if (passMarks !== null && (!Number.isFinite(passMarks) || passMarks < 0)) {
        return res.status(400).json({ success: false, message: "Pass marks must be a non-negative number" });
      }
      if (maxMarks !== null && passMarks !== null && passMarks > maxMarks) {
        return res.status(400).json({ success: false, message: "Pass marks cannot exceed max marks" });
      }
      const theoryPeriods = nextData.theoryPeriods === "" || nextData.theoryPeriods == null ? 0 : Number(nextData.theoryPeriods);
      const practicalPeriods = nextData.practicalPeriods === "" || nextData.practicalPeriods == null ? 0 : Number(nextData.practicalPeriods);
      if (!Number.isFinite(theoryPeriods) || theoryPeriods < 0 || !Number.isFinite(practicalPeriods) || practicalPeriods < 0) {
        return res.status(400).json({ success: false, message: "Theory and practical periods must be non-negative numbers" });
      }
      if (theoryPeriods + practicalPeriods > weeklyPeriods) {
        return res.status(400).json({ success: false, message: "Theory and practical periods cannot exceed weekly periods" });
      }
      if (nextData.effectiveFrom && nextData.effectiveTo && new Date(nextData.effectiveTo) < new Date(nextData.effectiveFrom)) {
        return res.status(400).json({ success: false, message: "Effective To cannot be before Effective From" });
      }
      const duplicate = await MasterConfiguration.findOne({
        _id: { $ne: existing._id },
        school: schoolId(req),
        module,
        "data.className": className,
        "data.section": String(nextData.section || "").trim(),
        "data.subjectName": subjectName,
        "data.academicSession": academicSession,
      });
      if (duplicate) return res.status(409).json({ success: false, message: "This class-subject mapping already exists" });
    }

    if (module === "student-subject") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const studentName = String(nextData.studentName || "").trim();
      const className = String(nextData.className || "").trim();
      const subjectName = String(nextData.subjectName || "").trim();
      const subjectType = String(nextData.subjectType || "").trim();
      const academicSession = String(nextData.academicSession || "").trim();
      if (!studentName) return res.status(400).json({ success: false, message: "Student is required" });
      if (!className) return res.status(400).json({ success: false, message: "Class is required" });
      if (!subjectName) return res.status(400).json({ success: false, message: "Subject is required" });
      if (!subjectType) return res.status(400).json({ success: false, message: "Subject type is required" });
      if (!academicSession) return res.status(400).json({ success: false, message: "Academic session is required" });
      if (!["Compulsory", "Elective", "Additional", "Optional"].includes(subjectType)) {
        return res.status(400).json({ success: false, message: "Invalid subject type" });
      }
      if (nextData.effectiveFrom && nextData.effectiveTo && new Date(nextData.effectiveTo) < new Date(nextData.effectiveFrom)) {
        return res.status(400).json({ success: false, message: "Effective To cannot be before Effective From" });
      }
      const duplicate = await MasterConfiguration.findOne({
        _id: { $ne: existing._id },
        school: schoolId(req),
        module,
        "data.studentName": studentName,
        "data.className": className,
        "data.section": String(nextData.section || "").trim(),
        "data.subjectName": subjectName,
        "data.academicSession": academicSession,
      });
      if (duplicate) return res.status(409).json({ success: false, message: "This student-subject mapping already exists" });
    }

    if (module === "general-settings") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const booleanKeys = [
        "printReceipt", "showPreviousTermBalance", "showFeeGroupRemoveButton",
        "applyFine", "showFeeAdjustment", "showInventoryDuringPayment",
        "showFullDashboardToAccountant", "showDropoutPassout", "showDiscount",
        "showPartiallyLateFee", "additionalPaymentDetailsRequired",
        "showPurgeTransportHostelIncharge", "allowAccountantEditPayments",
      ];
      for (const key of booleanKeys) {
        nextData[key] = nextData[key] === true || nextData[key] === "true" || nextData[key] === "on";
      }
      if (nextData.noOfDays !== "" && nextData.noOfDays != null) {
        nextData.noOfDays = Number(nextData.noOfDays);
        if (!Number.isFinite(nextData.noOfDays) || nextData.noOfDays < 0) {
          return res.status(400).json({ success: false, message: "No. of Days must be a valid non-negative number" });
        }
      }
      if (nextData.amountCharged !== "" && nextData.amountCharged != null) {
        nextData.amountCharged = Number(nextData.amountCharged);
        if (!Number.isFinite(nextData.amountCharged) || nextData.amountCharged < 0) {
          return res.status(400).json({ success: false, message: "Amount Charged must be a valid non-negative number" });
        }
      }
    }

    if (module === "hobby-group" || module === "school-group") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const groupName = String(req.body.name || nextData.name || existing.name || "").trim();
      if (!groupName) return res.status(400).json({ success: false, message: "Group name is required" });
      const duplicate = await MasterConfiguration.findOne({
        _id: { $ne: existing._id },
        school: schoolId(req),
        module,
        $or: [
          { name: { $regex: `^${groupName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
          { "data.name": { $regex: `^${groupName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } },
        ],
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A group with this name already exists" });
    }

    if (module === "session") {
      const nextData = { ...(existing.data || {}), ...(req.body.data || {}) };
      const nextName = String(req.body.name ?? existing.name).trim();
      if (!nextName) return res.status(400).json({ success: false, message: "Name is required" });
      if (req.body.data?.startDate && req.body.data?.endDate && new Date(req.body.data.endDate) < new Date(req.body.data.startDate)) {
        return res.status(400).json({ success: false, message: "End date cannot be before start date" });
      }
      if (!nextData.startDate || !nextData.endDate) {
        return res.status(400).json({ success: false, message: "Start date and end date are required" });
      }
      const duplicate = await MasterConfiguration.findOne({
        _id: { $ne: existing._id },
        school: schoolId(req),
        module,
        name: { $regex: `^${nextName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
      });
      if (duplicate) return res.status(409).json({ success: false, message: "A session with this name already exists" });
    }

    const updateBody = { ...req.body };
    if (module === "rooms-assign" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      updateBody.data.roomNo = String(updateBody.data.roomNo || "").trim();
    }
    if (module === "app-version" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
    }
    if (module === "house-name" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      if (updateBody.name) updateBody.data.name = String(updateBody.name).trim();
    }
    if (module === "religion" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      if (updateBody.name) updateBody.data.name = String(updateBody.name).trim();
    }
    if (module === "disabilities" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      if (updateBody.name) updateBody.data.name = String(updateBody.name).trim();
    }
    if (module === "designation" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      if (updateBody.name) updateBody.data.name = String(updateBody.name).trim();
    }
    if (module === "department" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      if (updateBody.name) updateBody.data.name = String(updateBody.name).trim();
    }
    if (module === "library-setting" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      updateBody.data.returnWithDays = Number(updateBody.data.returnWithDays);
      updateBody.data.noOfDays = Number(updateBody.data.noOfDays);
      updateBody.data.amountCharged = Number(updateBody.data.amountCharged);
    }
    if (module === "online-payment" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      if (updateBody.name) updateBody.name = String(updateBody.name).trim();
    }
    if (module === "payment-method" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      if (updateBody.name) updateBody.data.name = String(updateBody.name).trim();
    }
    if (module === "sms-settings" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      const booleanKeys = [
        "feeSms", "birthdaySms", "admissionSms", "registrationSms", "visitorSms",
        "admissionQuerySms", "biometricCheckinStudents", "biometricCheckoutStudents",
        "biometricCheckinStaff", "biometricCheckoutStaff", "sendAllStaffAttendanceSms",
      ];
      for (const key of booleanKeys) {
        updateBody.data[key] = updateBody.data[key] === true || updateBody.data[key] === "true" || updateBody.data[key] === "on";
      }
    }
    if (module === "sms-template" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      if (updateBody.name) updateBody.data.smsName = String(updateBody.name).trim();
    }
    if (module === "biometric-device" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      updateBody.data.sn = String(updateBody.data.sn || "").trim();
      updateBody.data.ip = String(updateBody.data.ip || "").trim();
      updateBody.data.description = String(updateBody.data.description || "").trim();
    }
    if (module === "school-shifts" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      updateBody.data.shiftName = String(updateBody.data.shiftName || updateBody.name || existing.name || "").trim();
      if (updateBody.data.timeDuration !== undefined) updateBody.data.timeDuration = Number(updateBody.data.timeDuration);
    }
    if (module === "working-days-template" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      updateBody.data.name = String(updateBody.name || updateBody.data.name || existing.name || "").trim();
      updateBody.data.className = String(updateBody.data.className || "").trim();
    }
    if (module === "mail-settings" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      updateBody.data.name = String(updateBody.data.name || updateBody.name || existing.name || "").trim();
    }
    if (module === "school-config" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      updateBody.data.key = String(updateBody.data.key || updateBody.name || existing.name || "").trim();
      if (typeof updateBody.data.value !== "string") {
        updateBody.data.value = JSON.stringify(updateBody.data.value);
      }
    }
    if (module === "boards" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      updateBody.data.name = String(updateBody.data.name || updateBody.name || existing.name || "").trim();
      updateBody.data.shortCode = String(updateBody.data.shortCode || "").trim();
      updateBody.data.description = String(updateBody.data.description || "").trim();
    }
    if (module === "enquiry-statuses" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      updateBody.data.name = String(updateBody.data.name || updateBody.name || existing.name || "").trim();
      updateBody.data.order = updateBody.data.order === "" || updateBody.data.order == null ? 0 : Number(updateBody.data.order);
      updateBody.data.colour = String(updateBody.data.colour || "").trim();
    }
    if (module === "enquiry-sources" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      updateBody.data.name = String(updateBody.data.name || updateBody.name || existing.name || "").trim();
      updateBody.data.order = updateBody.data.order === "" || updateBody.data.order == null ? 0 : Number(updateBody.data.order);
    }
    if (module === "user-status" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      updateBody.data.name = String(updateBody.data.name || updateBody.name || existing.name || "").trim();
      updateBody.data.statusLabel = String(updateBody.data.statusLabel || updateBody.data.name).trim();
      updateBody.data.order = updateBody.data.order === "" || updateBody.data.order == null ? 0 : Number(updateBody.data.order);
      updateBody.data.countAsPresent = updateBody.data.countAsPresent === true || updateBody.data.countAsPresent === "true" || updateBody.data.countAsPresent === "on";
    }
    if (module === "certificate-settings" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      updateBody.data.name = String(updateBody.data.name || updateBody.name || existing.name || "").trim();
      updateBody.data.certificateType = String(updateBody.data.certificateType || "").trim();
      updateBody.data.headerText = String(updateBody.data.headerText || "").trim();
      updateBody.data.bodyTemplate = String(updateBody.data.bodyTemplate || "").trim();
      updateBody.data.footerText = String(updateBody.data.footerText || "").trim();
      updateBody.data.signatoryName = String(updateBody.data.signatoryName || "").trim();
      updateBody.data.signatoryDesignation = String(updateBody.data.signatoryDesignation || "").trim();
      updateBody.data.paperSize = ["A4", "Letter"].includes(String(updateBody.data.paperSize || "")) ? updateBody.data.paperSize : "A4";
      updateBody.data.orientation = ["Portrait", "Landscape"].includes(String(updateBody.data.orientation || "")) ? updateBody.data.orientation : "Portrait";
      updateBody.data.placeholders = String(updateBody.data.placeholders || "{{studentName}}, {{fatherName}}, {{motherName}}, {{admissionNo}}, {{certificateNo}}, {{className}}, {{section}}, {{dateOfBirth}}, {{dateOfIssue}}, {{schoolName}}, {{session}}").trim();
      updateBody.data.showLogo = updateBody.data.showLogo === true || updateBody.data.showLogo === "true" || updateBody.data.showLogo === "on";
      updateBody.data.showQr = updateBody.data.showQr === true || updateBody.data.showQr === "true" || updateBody.data.showQr === "on";
    }
    if (module === "id-card-settings" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      updateBody.data.name = String(updateBody.data.name || updateBody.name || existing.name || "").trim();
      updateBody.data.primaryColor = String(updateBody.data.primaryColor || "").trim();
      updateBody.data.secondaryColor = String(updateBody.data.secondaryColor || "").trim();
      updateBody.data.showPhoto = updateBody.data.showPhoto === true || updateBody.data.showPhoto === "true" || updateBody.data.showPhoto === "on";
      updateBody.data.showQr = updateBody.data.showQr === true || updateBody.data.showQr === "true" || updateBody.data.showQr === "on";
      updateBody.data.background = String(updateBody.data.background || "none").trim();
      updateBody.data.layout = ["Standard", "Compact", "Modern"].includes(String(updateBody.data.layout || "")) ? updateBody.data.layout : "Standard";
      for (const [key, fallback] of [["photoWidth", 100], ["photoHeight", 120], ["detailFontSize", 12], ["nameSize", 16]]) {
        const value = Number(updateBody.data[key] ?? fallback);
        updateBody.data[key] = Number.isFinite(value) && value > 0 ? value : fallback;
      }
      if (typeof updateBody.data.fieldsToShow === "string") {
        updateBody.data.fieldsToShow = updateBody.data.fieldsToShow.split(/\r?\n|,/).map((v) => v.trim()).filter(Boolean);
      }
    }
    if (module === "class-subject" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      updateBody.data.weeklyPeriods = Number(updateBody.data.weeklyPeriods);
      updateBody.data.maxMarks = updateBody.data.maxMarks === "" || updateBody.data.maxMarks == null ? null : Number(updateBody.data.maxMarks);
      updateBody.data.passMarks = updateBody.data.passMarks === "" || updateBody.data.passMarks == null ? null : Number(updateBody.data.passMarks);
      updateBody.data.theoryPeriods = updateBody.data.theoryPeriods === "" || updateBody.data.theoryPeriods == null ? 0 : Number(updateBody.data.theoryPeriods);
      updateBody.data.practicalPeriods = updateBody.data.practicalPeriods === "" || updateBody.data.practicalPeriods == null ? 0 : Number(updateBody.data.practicalPeriods);
      updateBody.data.displayOrder = updateBody.data.displayOrder === "" || updateBody.data.displayOrder == null ? 0 : Number(updateBody.data.displayOrder);
      updateBody.data.academicSession = String(updateBody.data.academicSession || "").trim();
      updateBody.data.subjectType = String(updateBody.data.subjectType || "").trim();
      updateBody.data.subjectCode = String(updateBody.data.subjectCode || "").trim();
      updateBody.data.isElective = updateBody.data.isElective === true || updateBody.data.isElective === "true";
      updateBody.data.isPractical = updateBody.data.isPractical === true || updateBody.data.isPractical === "true";
      updateBody.data.name = `${String(updateBody.data.className || "").trim()}${updateBody.data.section ? ` - ${updateBody.data.section}` : ""} - ${String(updateBody.data.subjectName || "").trim()}`;
    }
    if (module === "student-subject" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      updateBody.data.name = `${String(updateBody.data.studentName || "").trim()} - ${String(updateBody.data.subjectName || "").trim()}`;
      updateBody.data.subjectCode = String(updateBody.data.subjectCode || "").trim();
      updateBody.data.subjectType = String(updateBody.data.subjectType || "").trim();
      updateBody.data.academicSession = String(updateBody.data.academicSession || "").trim();
      updateBody.data.isMandatory = updateBody.data.isMandatory === true || updateBody.data.isMandatory === "true" || updateBody.data.isMandatory === "on";
      updateBody.data.remarks = String(updateBody.data.remarks || "").trim();
    }
    if (module === "general-settings" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
      const booleanKeys = [
        "printReceipt", "showPreviousTermBalance", "showFeeGroupRemoveButton",
        "applyFine", "showFeeAdjustment", "showInventoryDuringPayment",
        "showFullDashboardToAccountant", "showDropoutPassout", "showDiscount",
        "showPartiallyLateFee", "additionalPaymentDetailsRequired",
        "showPurgeTransportHostelIncharge", "allowAccountantEditPayments",
      ];
      for (const key of booleanKeys) {
        updateBody.data[key] = updateBody.data[key] === true || updateBody.data[key] === "true" || updateBody.data[key] === "on";
      }
      if (updateBody.data.noOfDays !== "" && updateBody.data.noOfDays != null) updateBody.data.noOfDays = Number(updateBody.data.noOfDays);
      if (updateBody.data.amountCharged !== "" && updateBody.data.amountCharged != null) updateBody.data.amountCharged = Number(updateBody.data.amountCharged);
    }
    if ((module === "hobby-group" || module === "school-group") && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
    }
    if (module === "session" && req.body.data) {
      updateBody.data = { ...(existing.data || {}), ...req.body.data };
    }
    if (module === "session" && updateBody.name) {
      updateBody.name = String(updateBody.name).trim();
    }
    const record = await MasterConfiguration.findOneAndUpdate(
      { _id: req.params.id, school: schoolId(req), module },
      updateBody,
      { new: true, runValidators: true }
    );
    if (!record) return res.status(404).json({ success: false, message: "Configuration not found" });
    if (module === "session" && req.body.data?.isCurrentSession) {
      await MasterConfiguration.updateMany(
        { school: schoolId(req), module, "data.isCurrentSession": true, _id: { $ne: record._id } },
        { $set: { "data.isCurrentSession": false } }
      );
    }
    return res.json({ success: true, message: "Configuration updated", data: sanitizeMasterRecord(record) });
  } catch (error) { return res.status(500).json({ success: false, message: "Unable to update master configuration", error: error.message }); }
};

const testMailConfiguration = async (req, res) => {
  try {
    const { id, recipient } = req.body || {};
    let mail = null;
    if (id) {
      mail = await MasterConfiguration.findOne({
        _id: id,
        school: schoolId(req),
        module: "mail-settings",
      }).lean();
    }
    if (!mail) {
      mail = await MasterConfiguration.findOne({
        school: schoolId(req),
        module: "mail-settings",
        active: { $ne: false },
        "data.isDefault": true,
      }).lean();
    }
    if (!mail) {
      mail = await MasterConfiguration.findOne({
        school: schoolId(req),
        module: "mail-settings",
        active: { $ne: false },
      }).lean();
    }
    if (!mail) return res.status(404).json({ success: false, message: "No active mail configuration found" });

    const testRecipient = String(recipient || mail.data?.fromEmail || "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(testRecipient)) {
      return res.status(400).json({ success: false, message: "Valid test recipient email is required" });
    }
    const data = mail.data || {};
    const transporter = nodemailer.createTransport({
      host: data.host,
      port: Number(data.port || 587),
      secure: data.secure === true || Number(data.port) === 465,
      auth: { user: data.username, pass: data.password },
      connectionTimeout: Number(data.timeoutSeconds || 10) * 1000,
    });
    await transporter.verify();
    await transporter.sendMail({
      from: `"${data.fromName || "School Mail"}" <${data.fromEmail || data.username}>`,
      to: testRecipient,
      replyTo: data.replyToEmail || undefined,
      subject: "SMTP configuration test",
      text: "This email confirms that your school mail configuration is working.",
    });
    return res.json({ success: true, message: "Test email sent successfully" });
  } catch (error) {
    return res.status(400).json({ success: false, message: error.message || "Unable to connect to mail server" });
  }
};

const deleteModuleRecord = async (req, res) => {
  try {
    const record = await MasterConfiguration.findOneAndDelete({ _id: req.params.id, school: schoolId(req), module: req.params.module });
    if (!record) return res.status(404).json({ success: false, message: "Configuration not found" });
    return res.json({ success: true, message: "Configuration removed" });
  } catch (error) { return res.status(500).json({ success: false, message: "Unable to delete master configuration", error: error.message }); }
};

const setDefaultRecord = async (req, res) => {
  try {
    const { key = "isDefault" } = req.body || {};
    if (!validModule(req.params.module)) return res.status(400).json({ success: false, message: "Invalid master module" });
    if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key)) return res.status(400).json({ success: false, message: "Invalid default key" });
    const school = schoolId(req);
    const module = req.params.module;
    const target = await MasterConfiguration.findOne({ _id: req.params.id, school, module });
    if (!target) return res.status(404).json({ success: false, message: "Configuration not found" });
    await MasterConfiguration.updateMany(
      { school, module, [`data.${key}`]: true, _id: { $ne: target._id } },
      { $set: { [`data.${key}`]: false } }
    );
    target.data = { ...(target.data || {}), [key]: true };
    await target.save();
    return res.json({ success: true, message: "Default configuration updated", data: sanitizeMasterRecord(target) });
  } catch (error) { return res.status(500).json({ success: false, message: "Unable to set default configuration", error: error.message }); }
};

const getAllSettings = async (req, res) => {
  try {
    const school = schoolId(req);
    if (!school) {
      return res.status(401).json({ success: false, message: "Unauthorized: School ID missing" });
    }

    const [schoolInfo, masterRecords, classDocs, sectionDocs, subjectDocs, staffDocs, studentDocs] =
      await Promise.all([
        School.findById(school).select("-password").lean(),
        MasterConfiguration.find({ school, active: { $ne: false } }).sort({ createdAt: -1 }).lean(),
        Class.find({ school }).select("class_text className name").sort({ class_text: 1 }).lean(),
        Section.find({ school }).select("section_name name").sort({ section_name: 1 }).lean(),
        Subject.find({ school }).select("subject_name subjectName name subject_code").sort({ subject_name: 1 }).lean(),
        HumanResource.find({ school, resource: { $in: ["add-staff", "manage-staff"] }, status: { $ne: "Inactive" } })
          .select("data.name data.username data.staffRole")
          .lean(),
        StudentAdmission.find({ school, status: { $ne: "Inactive" } })
          .select("firstName lastName admissionNo rollNumber")
          .limit(500)
          .lean(),
      ]);

    const modules = {};
    for (const rec of masterRecords) {
      if (!modules[rec.module]) modules[rec.module] = [];
      modules[rec.module].push(sanitizeMasterRecord(rec));
    }

    const sessions = modules.session || [];
    const defaultSession =
      sessions.find((s) => Boolean(s.data?.isCurrentSession || s.data?.isDefault || s.data?.current || s.data?.default)) ||
      sessions[0] ||
      null;

    const unique = (arr) => Array.from(new Set(arr.map((v) => String(v || "").trim()).filter(Boolean)));

    const dynamicOptions = {
      classes: unique(classDocs.map((c) => c.class_text || c.className || c.name)),
      sections: unique(sectionDocs.map((s) => s.section_name || s.name)),
      subjects: unique(subjectDocs.map((s) => s.subject_name || s.subjectName || s.name)),
      teachers: unique(staffDocs.map((st) => st.data?.name || st.data?.username)),
      students: unique(
        sortByRollAsc(studentDocs).map((st) => {
          const full = `${st.firstName || ""} ${st.lastName || ""}`.trim();
          return st.admissionNo ? `${full} (${st.admissionNo})` : full;
        })
      ),
      boards: unique((modules.boards || []).map((b) => b.name || b.data?.name || b.data?.boardName)),
      departments: unique((modules.department || []).map((d) => d.name || d.data?.name)),
      designations: unique((modules.designation || []).map((d) => d.name || d.data?.name)),
      sessions: unique(sessions.map((s) => s.name || s.data?.session || s.data?.name)),
      shifts: unique(
        (modules["school-shifts"] || []).map((s) => s.data?.shiftName || s.name || s.data?.name)
      ),
      userStatuses: unique(
        (modules["user-status"] || [])
          .filter((s) => s.active !== false)
          .sort((a, b) => Number(a.data?.order || 0) - Number(b.data?.order || 0))
          .map((s) => s.data?.statusLabel || s.data?.name || s.name)
      ),
    };

    return res.json({
      success: true,
      data: {
        schoolInfo: schoolInfo || null,
        modules,
        defaultSession,
        dynamicOptions,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Unable to load global school setup settings",
      error: error.message,
    });
  }
};

module.exports = {
  MODULES,
  getAllSettings,
  getModule,
  createModuleRecord,
  updateModuleRecord,
  deleteModuleRecord,
  setDefaultRecord,
  testMailConfiguration,
  getSmsTemplateWorkspace,
  updateSystemSmsTemplate,
};
