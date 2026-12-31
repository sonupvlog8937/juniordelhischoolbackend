const mongoose = require("mongoose");
const AcademicContentResource = require("../model/academicContentResource.model");
const StudyMaterial = require("../model/studyMaterial.model");
const CurriculumPlanning = require("../model/curriculumPlanning.model");
const Student = require("../model/role/student.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const Section = require("../model/section.model");

const resources = new Set(["content-types", "upload-content"]);

const schoolId = (req) => req.user?.schoolId || req.user?.school || null;
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const normalizeContentTypePayload = (body = {}, existingData = {}) => {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const status =
    body.status === "Inactive" || body.status === "Active"
      ? body.status
      : existingData.status || "Active";

  return {
    name,
    status,
  };
};

const normalizeUploadContentPayload = (body = {}, existingData = {}) => {
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const contentTypeId = body.contentTypeId ?? existingData.contentTypeId ?? "";
  const contentTypeName = typeof body.contentTypeName === "string" ? body.contentTypeName.trim() : existingData.contentTypeName || "";
  const availableFor = Array.isArray(body.availableFor) ? body.availableFor : existingData.availableFor || [];
  const classIds = Array.isArray(body.classIds) ? body.classIds : existingData.classIds || [];
  const classNames = Array.isArray(body.classNames) ? body.classNames : existingData.classNames || [];
  const sectionIds = Array.isArray(body.sectionIds) ? body.sectionIds : existingData.sectionIds || [];
  const sectionNames = Array.isArray(body.sectionNames) ? body.sectionNames : existingData.sectionNames || [];
  const description = typeof body.description === "string" ? body.description.trim() : existingData.description || "";
  const files = Array.isArray(body.files) ? body.files : existingData.files || [];
  const status =
    body.status === "Inactive" || body.status === "Active"
      ? body.status
      : existingData.status || "Active";

  return {
    title,
    contentTypeId,
    contentTypeName,
    availableFor,
    classIds,
    classNames,
    sectionIds,
    sectionNames,
    description,
    files,
    status,
  };
};

module.exports = {
  list: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid academic content resource" });
      }

      const query = { school: schoolId(req), resource };
      if ((resource === "content-types" || resource === "upload-content") && (req.query.status === "Active" || req.query.status === "Inactive")) {
        query.status = req.query.status;
      }

      const records = await AcademicContentResource.find(query).sort({ createdAt: -1 }).lean();
      const summary = {
        totalRecords: records.length,
        active: records.filter((item) => (item.status || item.data?.status || "Active") === "Active").length,
        inactive: records.filter((item) => (item.status || item.data?.status) === "Inactive").length,
      };

      return res.json({ success: true, data: records, summary });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load academic content records", error: error.message });
    }
  },

  create: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid academic content resource" });
      }

      if (!req.body || typeof req.body !== "object") {
        return res.status(400).json({ success: false, message: "Academic content data is required" });
      }

      let payloadData = req.body;
      let status = req.body.status || "Active";

      if (resource === "content-types") {
        const normalized = normalizeContentTypePayload(req.body);
        if (!normalized.name) {
          return res.status(400).json({ success: false, message: "Content type name is required" });
        }

        const duplicate = await AcademicContentResource.findOne({
          school: schoolId(req),
          resource: "content-types",
          "data.name": { $regex: `^${escapeRegex(normalized.name)}$`, $options: "i" },
        }).lean();

        if (duplicate) {
          return res.status(409).json({ success: false, message: "This content type already exists" });
        }

        payloadData = normalized;
        status = normalized.status;
      } else if (resource === "upload-content") {
        const normalized = normalizeUploadContentPayload(req.body);
        if (!normalized.title) {
          return res.status(400).json({ success: false, message: "Content title is required" });
        }
        if (!normalized.availableFor.length) {
          return res.status(400).json({ success: false, message: "Please select at least one role in Available For" });
        }
        if (!normalized.classIds.length) {
          return res.status(400).json({ success: false, message: "Please select at least one class" });
        }
        if (!normalized.sectionIds.length) {
          return res.status(400).json({ success: false, message: "Please select at least one section" });
        }

        payloadData = normalized;
        status = normalized.status;
      }

      const record = await AcademicContentResource.create({
        school: schoolId(req),
        resource,
        data: payloadData,
        status,
        createdBy: req.user?.id || req.user?._id || null,
      });

      return res.status(201).json({
        success: true,
        data: record,
        message: resource === "content-types" ? "Content type created successfully" : "Content saved successfully",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to save academic content record", error: error.message });
    }
  },

  update: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid academic content resource" });
      }

      let updateFields = { data: req.body };
      if (req.body.status !== undefined) {
        updateFields.status = req.body.status;
      }

      if (resource === "content-types") {
        const existingRecord = await AcademicContentResource.findOne({
          _id: id,
          school: schoolId(req),
          resource: "content-types",
        }).lean();

        if (!existingRecord) {
          return res.status(404).json({ success: false, message: "Content type not found" });
        }

        const merged = { ...(existingRecord.data || {}), ...req.body };
        const normalized = normalizeContentTypePayload(merged, existingRecord.data || {});
        if (!normalized.name) {
          return res.status(400).json({ success: false, message: "Content type name is required" });
        }

        const duplicate = await AcademicContentResource.findOne({
          _id: { $ne: id },
          school: schoolId(req),
          resource: "content-types",
          "data.name": { $regex: `^${escapeRegex(normalized.name)}$`, $options: "i" },
        }).lean();

        if (duplicate) {
          return res.status(409).json({ success: false, message: "This content type already exists" });
        }

        updateFields = {
          data: normalized,
          status: normalized.status,
        };
      } else if (resource === "upload-content") {
        const existingRecord = await AcademicContentResource.findOne({
          _id: id,
          school: schoolId(req),
          resource: "upload-content",
        }).lean();

        if (!existingRecord) {
          return res.status(404).json({ success: false, message: "Content record not found" });
        }

        const merged = { ...(existingRecord.data || {}), ...req.body };
        const normalized = normalizeUploadContentPayload(merged, existingRecord.data || {});
        if (!normalized.title) {
          return res.status(400).json({ success: false, message: "Content title is required" });
        }

        updateFields = {
          data: normalized,
          status: normalized.status,
        };
      }

      const record = await AcademicContentResource.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource },
        updateFields,
        { new: true }
      );

      if (!record) {
        return res.status(404).json({ success: false, message: "Record not found" });
      }

      return res.json({
        success: true,
        data: record,
        message: resource === "content-types" ? "Content type updated successfully" : "Updated successfully",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update academic content record", error: error.message });
    }
  },

  remove: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid academic content resource" });
      }

      const deleted = await AcademicContentResource.findOneAndDelete({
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
        message: resource === "content-types" ? "Content type deleted successfully" : "Deleted successfully",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to delete academic content record", error: error.message });
    }
  },

  mySyllabus: async (req, res) => {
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
      const classIdStr = classId ? String(classId) : "";
      const className = String(
        admissionDoc?.class?.class_text ||
        studentDoc?.student_class?.class_text ||
        ""
      ).trim();

      let sectionIdStr = isValidId(admissionDoc?.section) ? String(admissionDoc.section) : "";
      let sectionName = sectionIdStr ? "" : String(admissionDoc?.section || "").trim();
      if (!sectionIdStr && sectionName) {
        const esc = sectionName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const secDoc = await Section.findOne({ school, name: new RegExp(`^${esc}$`, "i") }).select("_id name").lean();
        if (secDoc?._id) {
          sectionIdStr = String(secDoc._id);
          sectionName = secDoc.name || sectionName;
        }
      } else if (sectionIdStr) {
        const secDoc = await Section.findOne({ _id: sectionIdStr, school }).select("name").lean();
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
        section: sectionName,
        photo: admissionDoc?.photo || admissionDoc?.studentImage || studentDoc?.student_image || "",
      };

      const [contentDocs, studyDocs, curriculumDocs] = await Promise.all([
        AcademicContentResource.find({ school, resource: "upload-content", status: { $ne: "Inactive" } })
          .sort({ createdAt: -1 })
          .lean(),
        classId
          ? StudyMaterial.find({ school, class: classId, status: { $ne: "Inactive" } })
              .populate("subject", "subject_name")
              .populate("teacher", "name")
              .sort({ upload_date: -1, createdAt: -1 })
              .lean()
          : Promise.resolve([]),
        CurriculumPlanning.find({
          school,
          resource: { $in: ["curriculum-maps", "resource-library"] },
          status: { $nin: ["Inactive", "Archived", "Draft"] },
        })
          .sort({ createdAt: -1 })
          .lean(),
      ]);

      const matchesClassList = (ids = [], names = []) => {
        const cleanIds = (Array.isArray(ids) ? ids : [ids]).map((v) => String(v || "").trim()).filter(Boolean);
        const cleanNames = (Array.isArray(names) ? names : [names]).map((v) => String(v || "").trim().toLowerCase()).filter(Boolean);
        if (cleanIds.length === 0 && cleanNames.length === 0) return true;
        if (classIdStr && cleanIds.includes(classIdStr)) return true;
        if (className && cleanNames.includes(className.toLowerCase())) return true;
        if (classIdStr && cleanNames.includes(classIdStr.toLowerCase())) return true;
        return false;
      };

      const matchesSectionList = (ids = [], names = []) => {
        const cleanIds = (Array.isArray(ids) ? ids : [ids]).map((v) => String(v || "").trim()).filter(Boolean);
        const cleanNames = (Array.isArray(names) ? names : [names]).map((v) => String(v || "").trim().toLowerCase()).filter(Boolean);
        if (cleanIds.length === 0 && cleanNames.length === 0) return true;
        if (!sectionIdStr && !sectionName) return true;
        if (sectionIdStr && cleanIds.includes(sectionIdStr)) return true;
        if (sectionName && cleanNames.includes(sectionName.toLowerCase())) return true;
        return false;
      };

      const items = [];

      // 1. Academic Content Upload (Syllabus / Study Materials)
      contentDocs.forEach((doc) => {
        const d = doc.data || {};
        if (d.status === "Inactive") return;
        const roles = Array.isArray(d.availableFor) ? d.availableFor.map((r) => String(r || "").toLowerCase()) : [];
        const roleOk =
          roles.length === 0 ||
          roles.some((r) => r.includes("student") || r.includes("parent") || r === "all");
        if (!roleOk) return;
        if (!matchesClassList(d.classIds || d.classId, d.classNames || d.className)) return;
        if (!matchesSectionList(d.sectionIds || d.sectionId, d.sectionNames || d.sectionName)) return;

        const cTypeName = String(d.contentTypeName || "Syllabus").trim();
        const isSyllabus = /syllabus|curriculum|portion|blueprint/i.test(`${cTypeName} ${d.title || ""}`);
        const files = (Array.isArray(d.files) ? d.files : [])
          .map((f, idx) => {
            if (typeof f === "string") return { name: `Attachment ${idx + 1}`, url: f, type: "", size: 0 };
            return {
              name: String(f?.name || f?.originalName || f?.fileName || `Attachment ${idx + 1}`).trim(),
              url: String(f?.url || f?.fileUrl || f?.path || f?.dataUrl || "").trim(),
              type: String(f?.type || f?.mimeType || "").trim(),
              size: Number(f?.size) || 0,
            };
          })
          .filter((f) => Boolean(f.url));

        items.push({
          id: `ac-${doc._id}`,
          source: "Academic Content",
          category: isSyllabus ? "Syllabus" : "Study Material",
          contentType: cTypeName,
          title: String(d.title || "Untitled").trim(),
          subject: String(d.subjectName || d.subject || "General").trim(),
          description: String(d.description || "").trim(),
          teacherName: String(d.uploadedByName || "").trim(),
          goals: "",
          scopeAndSequence: "",
          files,
          uploadedAt: doc.updatedAt || doc.createdAt || null,
        });
      });

      // 2. StudyMaterial docs
      studyDocs.forEach((doc) => {
        const isSyllabus = /syllabus|curriculum|portion|blueprint/i.test(`${doc.title || ""} ${doc.description || ""}`);
        items.push({
          id: `sm-${doc._id}`,
          source: "Study Material",
          category: isSyllabus ? "Syllabus" : "Study Material",
          contentType: String(doc.content_type || "PDF"),
          title: String(doc.title || "Untitled").trim(),
          subject: String(doc.subject?.subject_name || "General").trim(),
          description: String(doc.description || "").trim(),
          teacherName: String(doc.teacher?.name || "").trim(),
          goals: "",
          scopeAndSequence: "",
          files: doc.file_url
            ? [{ name: doc.title || "Download", url: String(doc.file_url).trim(), type: String(doc.content_type || ""), size: Number(doc.file_size) || 0 }]
            : [],
          uploadedAt: doc.upload_date || doc.createdAt || null,
        });
      });

      // 3. CurriculumPlanning (curriculum-maps & resource-library)
      curriculumDocs.forEach((doc) => {
        const d = doc.data || {};
        if (!matchesClassList(d.classIds || d.classId, d.classNames || d.className)) return;
        if (!matchesSectionList(d.sectionIds || d.sectionId, d.sectionNames || d.sectionName)) return;

        if (doc.resource === "curriculum-maps") {
          const mapFiles = (Array.isArray(d.attachments) ? d.attachments : Array.isArray(d.files) ? d.files : [])
            .map((f, idx) => (typeof f === "string"
              ? { name: `Map File ${idx + 1}`, url: f, type: "", size: 0 }
              : { name: String(f?.name || f?.fileName || `Map File ${idx + 1}`), url: String(f?.url || f?.fileUrl || ""), type: String(f?.type || ""), size: Number(f?.size) || 0 }))
            .filter((f) => Boolean(f.url));
          items.push({
            id: `cm-${doc._id}`,
            source: "Curriculum Map",
            category: "Syllabus",
            contentType: String(d.frameworkName || "Curriculum Map").trim(),
            title: String(d.title || "Curriculum Map").trim(),
            subject: String(d.subjectName || d.subject || "General").trim(),
            description: String(d.description || "").trim(),
            teacherName: String(d.createdByName || "").trim(),
            goals: String(d.goals || "").trim(),
            scopeAndSequence: String(d.scopeAndSequence || "").trim(),
            files: mapFiles,
            uploadedAt: doc.updatedAt || doc.createdAt || null,
          });
        } else {
          const url = String(d.url || d.fileUrl || d.link || "").trim();
          items.push({
            id: `rl-${doc._id}`,
            source: "Resource Library",
            category: /syllabus|curriculum/i.test(`${d.title || ""} ${d.type || ""}`) ? "Syllabus" : "Resource",
            contentType: String(d.type || d.resourceType || "Resource").trim(),
            title: String(d.title || d.name || "Learning Resource").trim(),
            subject: String(d.subjectName || d.subject || "General").trim(),
            description: String(d.description || "").trim(),
            teacherName: "",
            goals: "",
            scopeAndSequence: "",
            files: url ? [{ name: String(d.title || d.fileName || "Open Resource"), url, type: String(d.type || ""), size: 0 }] : [],
            uploadedAt: doc.updatedAt || doc.createdAt || null,
          });
        }
      });

      items.sort((a, b) => {
        const da = a.uploadedAt ? new Date(a.uploadedAt).getTime() : 0;
        const db = b.uploadedAt ? new Date(b.uploadedAt).getTime() : 0;
        return db - da;
      });

      const subjects = Array.from(new Set(items.map((i) => i.subject).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b)
      );

      return res.json({
        success: true,
        data: {
          student: studentProfile,
          summary: {
            total: items.length,
            syllabusCount: items.filter((i) => i.category === "Syllabus").length,
            materialsCount: items.filter((i) => i.category === "Study Material").length,
            resourcesCount: items.filter((i) => i.category === "Resource").length,
            subjectsCount: subjects.length,
            totalFiles: items.reduce((sum, i) => sum + (i.files?.length || 0), 0),
          },
          subjects,
          items,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load your syllabus",
        error: error.message,
      });
    }
  },
};
