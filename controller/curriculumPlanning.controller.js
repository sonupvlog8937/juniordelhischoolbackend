const CurriculumPlanning = require("../model/curriculumPlanning.model");
const Class = require("../model/class.model");
const Section = require("../model/section.model");
const Subject = require("../model/subject.model");

const resources = new Set(["frameworks", "curriculum-maps", "resource-library", "review-dashboard"]);

const schoolId = (req) => req.user?.schoolId || req.user?.school;

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const normalizeFrameworkPayload = (body = {}) => {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const description = typeof body.description === "string" ? body.description.trim() : "";
  const isCustom =
    typeof body.isCustom === "boolean"
      ? body.isCustom
      : body.type
        ? String(body.type).toLowerCase() === "custom"
        : true;

  return {
    name,
    description,
    isCustom,
    type: isCustom ? "Custom" : "Standard",
    status: body.status || "Active",
  };
};

const VALID_MAP_STATUSES = new Set(["Draft", "Published", "Archived"]);

const normalizeCurriculumMapPayload = (body = {}, user = {}, existingData = {}) => {
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const classIds = Array.isArray(body.classIds)
    ? [...new Set(body.classIds.map((item) => String(item || "")).filter(Boolean))]
    : body.classId
      ? [String(body.classId)]
      : [];
  const classNames = Array.isArray(body.classNames)
    ? [...new Set(body.classNames.map((item) => String(item || "").trim()).filter(Boolean))]
    : typeof body.className === "string" && body.className.trim()
      ? [body.className.trim()]
      : [];
  const classId = classIds[0] || "";
  const className = classNames[0] || "";
  const subjectId = body.subjectId || "";
  const subjectName = typeof body.subjectName === "string" ? body.subjectName.trim() : "";
  const frameworkId = body.frameworkId || "";
  const frameworkName = typeof body.frameworkName === "string" ? body.frameworkName.trim() : "";
  const sectionIds = Array.isArray(body.sectionIds) ? body.sectionIds : [];
  const sectionNames = Array.isArray(body.sectionNames) ? body.sectionNames : [];
  const description = typeof body.description === "string" ? body.description.trim() : "";
  const goals = typeof body.goals === "string" ? body.goals.trim() : "";
  const scopeAndSequence = typeof body.scopeAndSequence === "string" ? body.scopeAndSequence.trim() : "";
  const status = VALID_MAP_STATUSES.has(body.status) ? body.status : "Draft";
  const units = Array.isArray(body.units) ? body.units : existingData.units || [];
  const unitsCount = typeof body.unitsCount === "number" ? body.unitsCount : units.length;
  const createdByName =
    existingData.createdByName ||
    body.createdByName ||
    user?.name ||
    user?.school_name ||
    user?.email ||
    user?.role ||
    "Admin";

  return {
    title,
    classIds,
    classNames,
    classId,
    className,
    subjectId,
    subjectName,
    frameworkId,
    frameworkName,
    sectionIds,
    sectionNames,
    description,
    goals,
    scopeAndSequence,
    status,
    units,
    unitsCount,
    createdByName,
  };
};

const VALID_RESOURCE_TYPES = new Set(["Document", "Video", "Link", "Image"]);

const normalizeResourceLibraryPayload = (body = {}, user = {}, existingData = {}) => {
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const rawType = typeof body.type === "string" ? body.type.trim() : "";
  const type = VALID_RESOURCE_TYPES.has(rawType) ? rawType : "Document";
  const description = typeof body.description === "string" ? body.description.trim() : "";
  const url = typeof body.url === "string" ? body.url.trim() : "";
  const linkedTo = typeof body.linkedTo === "string" ? body.linkedTo.trim() : "";
  const uploadedByName =
    existingData.uploadedByName ||
    body.uploadedByName ||
    user?.name ||
    user?.school_name ||
    user?.email ||
    user?.role ||
    "Admin";

  return {
    title,
    type,
    description,
    url,
    linkedTo,
    uploadedByName,
    status: body.status || "Active",
  };
};

const VALID_REVIEW_STATUSES = new Set(["Pending", "Approved", "Revision Requested", "Rejected"]);

const normalizeReviewPayload = (body = {}, user = {}, existingData = {}) => {
  const planType = typeof body.planType === "string" ? body.planType.trim() : "";
  const planId = typeof body.planId === "string" ? body.planId.trim() : "";
  const reviewer =
    (typeof body.reviewer === "string" && body.reviewer.trim()) ||
    existingData.reviewer ||
    user?.name ||
    user?.school_name ||
    user?.email ||
    user?.role ||
    "Admin";
  const status = VALID_REVIEW_STATUSES.has(body.status) ? body.status : "Pending";
  const comments = typeof body.comments === "string" ? body.comments.trim() : "";
  const reviewDate = body.reviewDate || existingData.reviewDate || new Date().toISOString();

  return {
    planType,
    planId,
    reviewer,
    status,
    comments,
    reviewDate,
  };
};

module.exports = {
  getMapOptions: async (req, res) => {
    try {
      const school = schoolId(req);
      const [classes, sections, subjects, frameworks] = await Promise.all([
        Class.find({ school, active: { $ne: false } })
          .select("_id class_text class_num section")
          .sort({ class_num: 1, class_text: 1 })
          .lean(),
        Section.find({ school, active: { $ne: false } })
          .select("_id name position")
          .sort({ position: 1, name: 1 })
          .lean(),
        Subject.find({ school, active: { $ne: false } })
          .select("_id subject_name subject_codename")
          .sort({ subject_name: 1 })
          .lean(),
        CurriculumPlanning.find({
          school,
          resource: "frameworks",
          status: { $ne: "Inactive" },
        })
          .sort({ createdAt: -1 })
          .lean(),
      ]);

      return res.json({
        success: true,
        data: { classes, sections, subjects, frameworks },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to load curriculum map options",
        error: error.message,
      });
    }
  },

  list: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid curriculum resource" });
      }

      const query = { school: schoolId(req), resource };
      if (resource === "curriculum-maps") {
        if (req.query.classId) {
          query.$or = [{ "data.classId": req.query.classId }, { "data.classIds": req.query.classId }];
        }
        if (req.query.subjectId) query["data.subjectId"] = req.query.subjectId;
        if (req.query.status) query.status = req.query.status;
      } else if (resource === "resource-library") {
        if (req.query.type) query["data.type"] = req.query.type;
      } else if (resource === "review-dashboard") {
        if (req.query.status) query.status = req.query.status;
      }

      const records = await CurriculumPlanning.find(query).sort({ createdAt: -1 }).lean();
      let summary = {
        totalRecords: records.length,
        active: records.filter((item) => item.status === "Active").length,
        pending: records.filter((item) => item.status === "Pending").length,
      };

      if (resource === "review-dashboard") {
        const school = schoolId(req);
        const [maps, resourcesCount, allReviews] = await Promise.all([
          CurriculumPlanning.find({ school, resource: "curriculum-maps" }).select("data").lean(),
          CurriculumPlanning.countDocuments({ school, resource: "resource-library" }),
          CurriculumPlanning.find({ school, resource: "review-dashboard" }).select("status").lean(),
        ]);

        const unitPlans = maps.reduce((sum, mapItem) => {
          const units = mapItem.data?.units;
          if (Array.isArray(units)) return sum + units.length;
          return sum + Number(mapItem.data?.unitsCount || 0);
        }, 0);

        const lessonPlans = maps.reduce((sum, mapItem) => {
          const units = Array.isArray(mapItem.data?.units) ? mapItem.data.units : [];
          return (
            sum +
            units.reduce((uSum, unit) => uSum + (Array.isArray(unit?.lessons) ? unit.lessons.length : 0), 0)
          );
        }, 0);

        summary = {
          curriculumMaps: maps.length,
          unitPlans,
          lessonPlans,
          pendingReviews: allReviews.filter((item) => item.status === "Pending").length,
          resources: resourcesCount,
        };
      }

      return res.json({ success: true, data: records, summary });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load curriculum records", error: error.message });
    }
  },

  create: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid curriculum resource" });
      }

      if (!req.body || typeof req.body !== "object") {
        return res.status(400).json({ success: false, message: "Curriculum data is required" });
      }

      let payloadData = req.body;
      let status = req.body.status || "Active";

      if (resource === "frameworks") {
        const normalized = normalizeFrameworkPayload(req.body);
        if (!normalized.name) {
          return res.status(400).json({ success: false, message: "Framework name is required" });
        }

        const existing = await CurriculumPlanning.findOne({
          school: schoolId(req),
          resource: "frameworks",
          "data.name": { $regex: `^${escapeRegex(normalized.name)}$`, $options: "i" },
        }).lean();

        if (existing) {
          return res.status(409).json({ success: false, message: "A framework with this name already exists" });
        }

        payloadData = normalized;
        status = normalized.status;
      } else if (resource === "curriculum-maps") {
        const normalized = normalizeCurriculumMapPayload(req.body, req.user);
        if (!normalized.title) {
          return res.status(400).json({ success: false, message: "Curriculum map title is required" });
        }
        if (!normalized.classIds.length && !normalized.classNames.length) {
          return res.status(400).json({ success: false, message: "Class is required" });
        }
        if (!normalized.subjectId && !normalized.subjectName) {
          return res.status(400).json({ success: false, message: "Subject is required" });
        }

        payloadData = normalized;
        status = normalized.status;
      } else if (resource === "resource-library") {
        const normalized = normalizeResourceLibraryPayload(req.body, req.user);
        if (!normalized.title) {
          return res.status(400).json({ success: false, message: "Resource title is required" });
        }

        payloadData = normalized;
        status = normalized.status;
      } else if (resource === "review-dashboard") {
        const normalized = normalizeReviewPayload(req.body, req.user);
        if (!normalized.planType) {
          return res.status(400).json({ success: false, message: "Plan type is required" });
        }

        payloadData = normalized;
        status = normalized.status;
      }

      const record = await CurriculumPlanning.create({
        school: schoolId(req),
        resource,
        data: payloadData,
        status,
        createdBy: req.user?.id,
      });

      const messageByResource = {
        frameworks: "Framework created successfully",
        "curriculum-maps": "Curriculum map created successfully",
        "resource-library": "Resource added successfully",
        "review-dashboard": "Review submitted successfully",
      };

      return res.status(201).json({
        success: true,
        data: record,
        message: messageByResource[resource] || "Curriculum record created",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to create curriculum record", error: error.message });
    }
  },

  update: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid curriculum resource" });
      }

      if (!req.body || typeof req.body !== "object") {
        return res.status(400).json({ success: false, message: "Curriculum data is required" });
      }

      let updateFields = { data: req.body };
      if (req.body.status !== undefined) {
        updateFields.status = req.body.status;
      }

      if (resource === "frameworks") {
        const normalized = normalizeFrameworkPayload(req.body);
        if (!normalized.name) {
          return res.status(400).json({ success: false, message: "Framework name is required" });
        }

        const duplicate = await CurriculumPlanning.findOne({
          _id: { $ne: id },
          school: schoolId(req),
          resource: "frameworks",
          "data.name": { $regex: `^${escapeRegex(normalized.name)}$`, $options: "i" },
        }).lean();

        if (duplicate) {
          return res.status(409).json({ success: false, message: "A framework with this name already exists" });
        }

        updateFields = {
          data: normalized,
          status: normalized.status,
        };
      } else if (resource === "curriculum-maps") {
        const existingRecord = await CurriculumPlanning.findOne({
          _id: id,
          school: schoolId(req),
          resource: "curriculum-maps",
        }).lean();

        if (!existingRecord) {
          return res.status(404).json({ success: false, message: "Curriculum map not found" });
        }

        const normalized = normalizeCurriculumMapPayload(req.body, req.user, existingRecord.data || {});
        if (!normalized.title) {
          return res.status(400).json({ success: false, message: "Curriculum map title is required" });
        }
        if (!normalized.classIds.length && !normalized.classNames.length) {
          return res.status(400).json({ success: false, message: "Class is required" });
        }
        if (!normalized.subjectId && !normalized.subjectName) {
          return res.status(400).json({ success: false, message: "Subject is required" });
        }

        updateFields = {
          data: normalized,
          status: normalized.status,
        };
      } else if (resource === "resource-library") {
        const existingRecord = await CurriculumPlanning.findOne({
          _id: id,
          school: schoolId(req),
          resource: "resource-library",
        }).lean();

        if (!existingRecord) {
          return res.status(404).json({ success: false, message: "Resource not found" });
        }

        const normalized = normalizeResourceLibraryPayload(req.body, req.user, existingRecord.data || {});
        if (!normalized.title) {
          return res.status(400).json({ success: false, message: "Resource title is required" });
        }

        updateFields = {
          data: normalized,
          status: normalized.status,
        };
      } else if (resource === "review-dashboard") {
        const existingRecord = await CurriculumPlanning.findOne({
          _id: id,
          school: schoolId(req),
          resource: "review-dashboard",
        }).lean();

        if (!existingRecord) {
          return res.status(404).json({ success: false, message: "Review record not found" });
        }

        const normalized = normalizeReviewPayload(
          { ...(existingRecord.data || {}), ...req.body },
          req.user,
          existingRecord.data || {}
        );

        updateFields = {
          data: normalized,
          status: normalized.status,
        };
      }

      const record = await CurriculumPlanning.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource },
        updateFields,
        { new: true }
      );

      if (!record) {
        return res.status(404).json({ success: false, message: "Curriculum record not found" });
      }

      const messageByResource = {
        frameworks: "Framework updated successfully",
        "curriculum-maps": "Curriculum map updated successfully",
        "resource-library": "Resource updated successfully",
        "review-dashboard": "Review updated successfully",
      };

      return res.json({
        success: true,
        data: record,
        message: messageByResource[resource] || "Curriculum record updated",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update curriculum record", error: error.message });
    }
  },

  remove: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid curriculum resource" });
      }

      const record = await CurriculumPlanning.findOneAndDelete({ _id: id, school: schoolId(req), resource });
      if (!record) {
        return res.status(404).json({ success: false, message: "Curriculum record not found" });
      }

      const messageByResource = {
        frameworks: "Framework deleted successfully",
        "curriculum-maps": "Curriculum map deleted successfully",
        "resource-library": "Resource deleted successfully",
        "review-dashboard": "Review deleted successfully",
      };

      return res.json({
        success: true,
        data: record._id,
        message: messageByResource[resource] || "Curriculum record removed",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to remove curriculum record", error: error.message });
    }
  },
};
