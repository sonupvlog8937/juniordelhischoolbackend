const LibraryResource = require("../model/libraryResource.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const HumanResource = require("../model/humanResource.model");
const { sortByRollAsc } = require("../utils/studentRollSort");

const resources = new Set(["book-list", "issue-logs"]);

const schoolId = (req) => req.user?.schoolId || req.user?.school || null;
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const normalizeBookPayload = (body = {}, existingData = {}) => {
  const accessionNo = typeof body.accessionNo === "string"
    ? body.accessionNo.trim()
    : typeof body.bookNo === "string"
      ? body.bookNo.trim()
      : existingData.accessionNo || "";
  const title = typeof body.title === "string" ? body.title.trim() : existingData.title || "";
  const genre = typeof body.genre === "string" ? body.genre.trim() : existingData.genre || "";
  const subject = typeof body.subject === "string" ? body.subject.trim() : existingData.subject || "";
  const publisherName = typeof body.publisherName === "string" ? body.publisherName.trim() : existingData.publisherName || "";
  const authorName = typeof body.authorName === "string" ? body.authorName.trim() : existingData.authorName || "";
  const rackNo = typeof body.rackNo === "string" || typeof body.rackNo === "number"
    ? String(body.rackNo).trim()
    : existingData.rackNo || "";
  const price = Math.max(0, Number(body.price ?? existingData.price ?? 0) || 0);
  const status =
    body.status === "Inactive" || body.status === "Active"
      ? body.status
      : existingData.status || "Active";

  return {
    accessionNo,
    title,
    genre,
    subject,
    publisherName,
    authorName,
    rackNo,
    price,
    status,
  };
};

module.exports = {
  list: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid library resource" });
      }

      const query = { school: schoolId(req), resource };
      if (resource === "book-list" && (req.query.status === "Active" || req.query.status === "Inactive")) {
        query.status = req.query.status;
      }

      let records = await LibraryResource.find(query).sort({ createdAt: -1 }).lean();

      if (resource === "book-list" && req.query.search && String(req.query.search).trim()) {
        const needle = String(req.query.search).trim().toLowerCase();
        records = records.filter((item) => {
          const d = item.data || {};
          return (
            String(d.accessionNo || "").toLowerCase().includes(needle) ||
            String(d.title || "").toLowerCase().includes(needle) ||
            String(d.genre || "").toLowerCase().includes(needle) ||
            String(d.subject || "").toLowerCase().includes(needle) ||
            String(d.publisherName || "").toLowerCase().includes(needle) ||
            String(d.authorName || "").toLowerCase().includes(needle) ||
            String(d.rackNo || "").toLowerCase().includes(needle)
          );
        });
      }

      const summary = {
        totalRecords: records.length,
        active: records.filter((item) => (item.status || item.data?.status || "Active") === "Active").length,
      };

      return res.json({ success: true, data: records, summary });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load library records", error: error.message });
    }
  },

  create: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid library resource" });
      }

      if (!req.body || typeof req.body !== "object") {
        return res.status(400).json({ success: false, message: "Library data is required" });
      }

      let payloadData = req.body;
      let status = req.body.status || "Active";

      if (resource === "book-list") {
        const normalized = normalizeBookPayload(req.body);
        if (!normalized.accessionNo) {
          return res.status(400).json({ success: false, message: "Book No. is required" });
        }
        if (req.body.price === "" || req.body.price === undefined || Number.isNaN(Number(req.body.price))) {
          return res.status(400).json({ success: false, message: "Book Price is required" });
        }

        const duplicate = await LibraryResource.findOne({
          school: schoolId(req),
          resource: "book-list",
          "data.accessionNo": { $regex: `^${escapeRegex(normalized.accessionNo)}$`, $options: "i" },
        }).lean();

        if (duplicate) {
          return res.status(409).json({ success: false, message: "A book with this Book No. already exists" });
        }

        payloadData = normalized;
        status = normalized.status;
      } else if (resource === "issue-logs") {
        const bookId = String(req.body.bookId || "").trim();
        const bookLabel = String(req.body.bookLabel || "").trim();
        const memberId = String(req.body.memberId || "").trim();
        const memberLabel = String(req.body.memberLabel || "").trim();
        const actionType = req.body.action === "RETURNED" ? "RETURNED" : "ISSUED";

        if (!bookId && !bookLabel) {
          return res.status(400).json({ success: false, message: "Please select a Book" });
        }
        if (!memberId && !memberLabel) {
          return res.status(400).json({ success: false, message: "Please select Member!" });
        }

        const nowIso = new Date().toISOString();
        if (actionType === "RETURNED" && bookId && memberId) {
          const existingIssued = await LibraryResource.findOneAndUpdate(
            {
              school: schoolId(req),
              resource: "issue-logs",
              "data.bookId": bookId,
              "data.memberId": memberId,
              "data.action": "ISSUED",
            },
            {
              "data.action": "RETURNED",
              "data.returnedDate": nowIso,
              status: "RETURNED",
            },
            { new: true }
          );

          if (existingIssued) {
            return res.json({
              success: true,
              data: existingIssued,
              message: "Book marked as returned",
            });
          }
        }

        payloadData = {
          bookId,
          bookLabel,
          memberId,
          memberLabel,
          action: actionType,
          dateIssued: req.body.dateIssued || nowIso,
          returnedDate: actionType === "RETURNED" ? req.body.returnedDate || nowIso : "",
        };
        status = actionType;
      }

      const record = await LibraryResource.create({
        school: schoolId(req),
        resource,
        data: payloadData,
        status,
        createdBy: req.user?.id || req.user?._id || null,
      });

      const messageByResource = {
        "book-list": "Book added successfully",
        "issue-logs": `Book ${payloadData.action === "RETURNED" ? "returned" : "issued"} successfully`,
      };

      return res.status(201).json({
        success: true,
        data: record,
        message: messageByResource[resource] || "Saved successfully",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to save library record", error: error.message });
    }
  },

  update: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid library resource" });
      }

      let updateFields = { data: req.body };
      if (req.body.status !== undefined) {
        updateFields.status = req.body.status;
      }

      if (resource === "book-list") {
        const existingRecord = await LibraryResource.findOne({
          _id: id,
          school: schoolId(req),
          resource: "book-list",
        }).lean();

        if (!existingRecord) {
          return res.status(404).json({ success: false, message: "Book not found" });
        }

        const merged = { ...(existingRecord.data || {}), ...req.body };
        const normalized = normalizeBookPayload(merged, existingRecord.data || {});
        if (!normalized.accessionNo) {
          return res.status(400).json({ success: false, message: "Book No. is required" });
        }

        const duplicate = await LibraryResource.findOne({
          _id: { $ne: id },
          school: schoolId(req),
          resource: "book-list",
          "data.accessionNo": { $regex: `^${escapeRegex(normalized.accessionNo)}$`, $options: "i" },
        }).lean();

        if (duplicate) {
          return res.status(409).json({ success: false, message: "A book with this Book No. already exists" });
        }

        updateFields = {
          data: normalized,
          status: normalized.status,
        };
      } else if (resource === "issue-logs") {
        const existingRecord = await LibraryResource.findOne({
          _id: id,
          school: schoolId(req),
          resource: "issue-logs",
        }).lean();

        if (!existingRecord) {
          return res.status(404).json({ success: false, message: "Issue log not found" });
        }

        const nextAction = req.body.action === "RETURNED" ? "RETURNED" : "ISSUED";
        const merged = {
          ...(existingRecord.data || {}),
          ...req.body,
          action: nextAction,
          returnedDate:
            nextAction === "RETURNED"
              ? req.body.returnedDate || existingRecord.data?.returnedDate || new Date().toISOString()
              : "",
        };

        updateFields = {
          data: merged,
          status: nextAction,
        };
      }

      const record = await LibraryResource.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource },
        updateFields,
        { new: true }
      );

      if (!record) {
        return res.status(404).json({ success: false, message: "Record not found" });
      }

      const messageByResource = {
        "book-list": "Book updated successfully",
        "issue-logs": "Issue log updated successfully",
      };

      return res.json({
        success: true,
        data: record,
        message: messageByResource[resource] || "Updated successfully",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update library record", error: error.message });
    }
  },

  remove: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid library resource" });
      }

      const deleted = await LibraryResource.findOneAndDelete({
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
        message: resource === "book-list" ? "Book deleted successfully" : "Deleted successfully",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to delete library record", error: error.message });
    }
  },

  getIssueLogOptions: async (req, res) => {
    try {
      const school = schoolId(req);
      const [books, students, staff] = await Promise.all([
        LibraryResource.find({ school, resource: "book-list", status: "Active" }).sort({ createdAt: -1 }).lean(),
        StudentAdmission.find({ school }).select("username firstName lastName rollNumber admissionNo").lean(),
        HumanResource.find({ school, resource: { $in: ["add-staff", "manage-staff"] }, status: "Active" })
          .select("data")
          .lean(),
      ]);

      const studentMembers = sortByRollAsc(students).map((st) => {
        const username = String(st.username || "").trim();
        const name = `${st.firstName || ""} ${st.lastName || ""}`.trim();
        return {
          _id: String(st._id),
          type: "Student",
          rollNumber: st.rollNumber || "",
          label: username ? `${username}- ${name}` : name,
        };
      });

      const staffMembers = staff.map((s) => {
        const username = String(s.data?.username || "").trim();
        const name = String(s.data?.name || "").trim();
        return {
          _id: String(s._id),
          type: "Staff",
          label: username ? `${username}- ${name}` : name,
        };
      });

      return res.json({
        success: true,
        data: {
          books,
          members: [...studentMembers, ...staffMembers],
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load issue log options", error: error.message });
    }
  },
};
