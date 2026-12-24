const AcademicContentResource = require("../model/academicContentResource.model");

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
};
