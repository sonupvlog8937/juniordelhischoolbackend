const WebsiteConfigurationResource = require("../model/websiteConfigurationResource.model");

const resources = new Set(["gallery", "bulletin-board", "public-disclosure"]);

const schoolId = (req) => req.user?.schoolId || req.user?.school || null;
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const normalizeGalleryCategoryPayload = (body = {}, existingData = {}) => {
  const title = typeof body.title === "string"
    ? body.title.trim()
    : typeof body.categoryName === "string"
      ? body.categoryName.trim()
      : existingData.title || "";
  const images = Array.isArray(body.images) ? body.images : existingData.images || [];

  return {
    title,
    images,
  };
};

const BULLETIN_CATEGORIES = new Set([
  "Newsletters",
  "Circulars",
  "Time Table",
  "Syllabus",
  "Annual Pedagogical Plan",
  "Transfer Certificates",
]);

const normalizeBulletinPayload = (body = {}, existingData = {}) => {
  const title = typeof body.title === "string" ? body.title.trim() : existingData.title || "";
  const category = BULLETIN_CATEGORIES.has(body.category)
    ? body.category
    : existingData.category || "Newsletters";
  const documentType = typeof body.documentType === "string" ? body.documentType.trim() : existingData.documentType || "PDF";
  const fileName = typeof body.fileName === "string" ? body.fileName.trim() : existingData.fileName || "";
  const fileUrl = typeof body.fileUrl === "string" ? body.fileUrl : existingData.fileUrl || "";

  return {
    title,
    category,
    documentType,
    fileName,
    fileUrl,
  };
};

const PUBLIC_DISCLOSURE_SECTIONS = new Set([
  "General Information",
  "Staff Information",
  "Infrastructure Details",
  "Documents and Certificates",
  "Academic Information",
  "Board Examination Results",
]);

const normalizePublicDisclosurePayload = (body = {}, existingData = {}) => {
  const section = PUBLIC_DISCLOSURE_SECTIONS.has(body.section)
    ? body.section
    : existingData.section || "General Information";
  const label = typeof body.label === "string" ? body.label.trim() : existingData.label || "";
  const value = typeof body.value === "string" ? body.value.trim() : existingData.value || "";
  const year = typeof body.year === "string"
    ? body.year.trim()
    : body.year !== undefined && body.year !== null
      ? String(body.year).trim()
      : existingData.year || "";
  const parsedOrder = Number(
    body.displayOrder !== undefined ? body.displayOrder : existingData.displayOrder ?? 1
  );
  const displayOrder = Number.isFinite(parsedOrder) && parsedOrder >= 0 ? Math.floor(parsedOrder) : 1;
  const documentName = typeof body.documentName === "string"
    ? body.documentName.trim()
    : existingData.documentName || "";
  const documentUrl = typeof body.documentUrl === "string"
    ? body.documentUrl
    : existingData.documentUrl || "";
  const visible = typeof body.visible === "boolean"
    ? body.visible
    : existingData.visible !== undefined
      ? Boolean(existingData.visible)
      : true;

  return {
    section,
    label,
    value,
    year,
    displayOrder,
    documentName,
    documentUrl,
    visible,
  };
};

module.exports = {
  list: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid website configuration resource" });
      }

      const query = { school: schoolId(req), resource };
      const sortOption = resource === "public-disclosure"
        ? { "data.displayOrder": 1, createdAt: 1 }
        : { createdAt: -1 };
      let records = await WebsiteConfigurationResource.find(query).sort(sortOption).lean();

      if (resource === "gallery" && req.query.search && String(req.query.search).trim()) {
        const needle = String(req.query.search).trim().toLowerCase();
        records = records.filter((item) =>
          String(item.data?.title || "").toLowerCase().includes(needle)
        );
      }

      if (resource === "bulletin-board") {
        if (req.query.category && req.query.category !== "All Categories") {
          records = records.filter((item) => item.data?.category === req.query.category);
        }
        if (req.query.search && String(req.query.search).trim()) {
          const needle = String(req.query.search).trim().toLowerCase();
          records = records.filter((item) =>
            String(item.data?.title || "").toLowerCase().includes(needle)
          );
        }
      }

      if (resource === "public-disclosure") {
        if (req.query.section && PUBLIC_DISCLOSURE_SECTIONS.has(req.query.section)) {
          records = records.filter((item) => item.data?.section === req.query.section);
        }
        if (req.query.visibleOnly === "true") {
          records = records.filter((item) => item.data?.visible !== false);
        }
      }

      const summary = { totalRecords: records.length };
      return res.json({ success: true, data: records, summary });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load website configuration records", error: error.message });
    }
  },

  create: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid website configuration resource" });
      }

      if (!req.body || typeof req.body !== "object") {
        return res.status(400).json({ success: false, message: "Website configuration data is required" });
      }

      let payloadData = req.body;
      let status = req.body.status || "Active";

      if (resource === "gallery") {
        const normalized = normalizeGalleryCategoryPayload(req.body);
        if (!normalized.title) {
          return res.status(400).json({ success: false, message: "Category Name is required" });
        }

        const duplicate = await WebsiteConfigurationResource.findOne({
          school: schoolId(req),
          resource: "gallery",
          "data.title": { $regex: `^${escapeRegex(normalized.title)}$`, $options: "i" },
        }).lean();

        if (duplicate) {
          return res.status(409).json({ success: false, message: "A category with this name already exists" });
        }

        payloadData = normalized;
      } else if (resource === "bulletin-board") {
        const normalized = normalizeBulletinPayload(req.body);
        if (!normalized.title) {
          return res.status(400).json({ success: false, message: "Title is required" });
        }
        if (!normalized.fileUrl && !normalized.fileName) {
          return res.status(400).json({ success: false, message: "PDF file is required" });
        }
        payloadData = normalized;
      } else if (resource === "public-disclosure") {
        const normalized = normalizePublicDisclosurePayload(req.body);
        if (!normalized.label) {
          return res.status(400).json({ success: false, message: "Label is required" });
        }
        if (!Number.isFinite(normalized.displayOrder) || normalized.displayOrder < 0) {
          return res.status(400).json({ success: false, message: "Display Order must be a valid number" });
        }
        payloadData = normalized;
      }

      const record = await WebsiteConfigurationResource.create({
        school: schoolId(req),
        resource,
        data: payloadData,
        status,
        createdBy: req.user?.id || req.user?._id || null,
      });

      const messageByResource = {
        gallery: "Category created successfully",
        "bulletin-board": "Bulletin item created successfully",
        "public-disclosure": "Disclosure created successfully",
      };

      return res.status(201).json({
        success: true,
        data: record,
        message: messageByResource[resource] || "Saved successfully",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to save website configuration record", error: error.message });
    }
  },

  update: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid website configuration resource" });
      }

      let updateFields = { data: req.body };
      if (req.body.status !== undefined) {
        updateFields.status = req.body.status;
      }

      if (resource === "gallery") {
        const existingRecord = await WebsiteConfigurationResource.findOne({
          _id: id,
          school: schoolId(req),
          resource: "gallery",
        }).lean();

        if (!existingRecord) {
          return res.status(404).json({ success: false, message: "Category not found" });
        }

        const merged = { ...(existingRecord.data || {}), ...req.body };
        const normalized = normalizeGalleryCategoryPayload(merged, existingRecord.data || {});
        if (!normalized.title) {
          return res.status(400).json({ success: false, message: "Category Name is required" });
        }

        const duplicate = await WebsiteConfigurationResource.findOne({
          _id: { $ne: id },
          school: schoolId(req),
          resource: "gallery",
          "data.title": { $regex: `^${escapeRegex(normalized.title)}$`, $options: "i" },
        }).lean();

        if (duplicate) {
          return res.status(409).json({ success: false, message: "A category with this name already exists" });
        }

        updateFields = { data: normalized };
      } else if (resource === "bulletin-board") {
        const existingRecord = await WebsiteConfigurationResource.findOne({
          _id: id,
          school: schoolId(req),
          resource: "bulletin-board",
        }).lean();

        if (!existingRecord) {
          return res.status(404).json({ success: false, message: "Bulletin item not found" });
        }

        const merged = { ...(existingRecord.data || {}), ...req.body };
        const normalized = normalizeBulletinPayload(merged, existingRecord.data || {});
        if (!normalized.title) {
          return res.status(400).json({ success: false, message: "Title is required" });
        }

        updateFields = { data: normalized };
      } else if (resource === "public-disclosure") {
        const existingRecord = await WebsiteConfigurationResource.findOne({
          _id: id,
          school: schoolId(req),
          resource: "public-disclosure",
        }).lean();

        if (!existingRecord) {
          return res.status(404).json({ success: false, message: "Disclosure not found" });
        }

        const merged = { ...(existingRecord.data || {}), ...req.body };
        const normalized = normalizePublicDisclosurePayload(merged, existingRecord.data || {});
        if (!normalized.label) {
          return res.status(400).json({ success: false, message: "Label is required" });
        }

        updateFields = { data: normalized };
      }

      const record = await WebsiteConfigurationResource.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource },
        updateFields,
        { new: true }
      );

      if (!record) {
        return res.status(404).json({ success: false, message: "Record not found" });
      }

      const messageByResource = {
        gallery: "Gallery updated successfully",
        "bulletin-board": "Bulletin item updated successfully",
        "public-disclosure": "Disclosure updated successfully",
      };

      return res.json({
        success: true,
        data: record,
        message: messageByResource[resource] || "Updated successfully",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update website configuration record", error: error.message });
    }
  },

  remove: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid website configuration resource" });
      }

      const deleted = await WebsiteConfigurationResource.findOneAndDelete({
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
        message: resource === "gallery" ? "Category deleted successfully" : "Deleted successfully",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to delete website configuration record", error: error.message });
    }
  },
};
