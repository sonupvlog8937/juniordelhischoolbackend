const HostelResource = require("../model/hostelResource.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const Student = require("../model/role/student.model");

const resources = new Set(["room-type", "hostels", "rooms", "assign-fee"]);

const schoolId = (req) => req.user?.schoolId || req.user?.school || null;
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const normalizeRoomTypePayload = (body = {}, existingData = {}) => {
  const roomType = typeof body.roomType === "string"
    ? body.roomType.trim()
    : typeof body.name === "string"
      ? body.name.trim()
      : existingData.roomType || "";
  const amenities = typeof body.amenities === "string" ? body.amenities.trim() : existingData.amenities || "";
  const rent = Math.max(0, Number(body.rent ?? body.cost ?? existingData.rent ?? 0) || 0);
  const status =
    body.status === "Inactive" || body.status === "Active"
      ? body.status
      : existingData.status || "Active";

  return {
    roomType,
    amenities,
    rent,
    status,
  };
};

const normalizeHostelPayload = (body = {}, existingData = {}) => {
  const hostelName = typeof body.hostelName === "string"
    ? body.hostelName.trim()
    : typeof body.name === "string"
      ? body.name.trim()
      : existingData.hostelName || "";
  const hostelType = typeof body.hostelType === "string" ? body.hostelType.trim() : existingData.hostelType || "";
  const noOfRooms = Math.max(1, Number(body.noOfRooms ?? existingData.noOfRooms ?? 1) || 1);
  const status =
    body.status === "Inactive" || body.status === "Active"
      ? body.status
      : existingData.status || "Active";

  return {
    hostelName,
    hostelType,
    noOfRooms,
    status,
  };
};

const normalizeRoomPayload = (body = {}, existingData = {}) => {
  const hostelId = body.hostelId ?? existingData.hostelId ?? "";
  const hostelName = typeof body.hostelName === "string" ? body.hostelName.trim() : existingData.hostelName || "";
  const hostelType = typeof body.hostelType === "string" ? body.hostelType.trim() : existingData.hostelType || "";
  const roomNumber = typeof body.roomNumber === "string" || typeof body.roomNumber === "number"
    ? String(body.roomNumber).trim()
    : existingData.roomNumber || "";
  const floor = typeof body.floor === "string" || typeof body.floor === "number"
    ? String(body.floor).trim()
    : existingData.floor || "";
  const roomTypeId = body.roomTypeId ?? existingData.roomTypeId ?? "";
  const roomTypeName = typeof body.roomTypeName === "string" ? body.roomTypeName.trim() : existingData.roomTypeName || "";
  const dormParentId = body.dormParentId ?? existingData.dormParentId ?? "";
  const dormParentName = typeof body.dormParentName === "string" ? body.dormParentName.trim() : existingData.dormParentName || "";
  const status =
    body.status === "Inactive" || body.status === "Active"
      ? body.status
      : existingData.status || "Active";

  return {
    hostelId,
    hostelName,
    hostelType,
    roomNumber,
    floor,
    roomTypeId,
    roomTypeName,
    dormParentId,
    dormParentName,
    status,
  };
};

module.exports = {
  list: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid hostel resource" });
      }

      const query = { school: schoolId(req), resource };
      if ((resource === "room-type" || resource === "hostels" || resource === "rooms") && (req.query.status === "Active" || req.query.status === "Inactive")) {
        query.status = req.query.status;
      }

      let records = await HostelResource.find(query).sort({ createdAt: -1 }).lean();

      if (resource === "room-type" && req.query.search && String(req.query.search).trim()) {
        const needle = String(req.query.search).trim().toLowerCase();
        records = records.filter((item) =>
          String(item.data?.roomType || "").toLowerCase().includes(needle)
        );
      }

      if (resource === "hostels" && req.query.search && String(req.query.search).trim()) {
        const needle = String(req.query.search).trim().toLowerCase();
        records = records.filter((item) =>
          String(item.data?.hostelName || "").toLowerCase().includes(needle)
        );
      }

      const summary = {
        totalRecords: records.length,
        active: records.filter((item) => (item.status || item.data?.status || "Active") === "Active").length,
      };

      return res.json({ success: true, data: records, summary });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load hostel records", error: error.message });
    }
  },

  create: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid hostel resource" });
      }

      if (!req.body || typeof req.body !== "object") {
        return res.status(400).json({ success: false, message: "Hostel data is required" });
      }

      let payloadData = req.body;
      let status = req.body.status || "Active";

      if (resource === "room-type") {
        const normalized = normalizeRoomTypePayload(req.body);
        if (!normalized.roomType) {
          return res.status(400).json({ success: false, message: "Room Type is required" });
        }
        if (!normalized.amenities) {
          return res.status(400).json({ success: false, message: "Amenities is required" });
        }
        if (req.body.rent === "" || req.body.rent === undefined || Number.isNaN(Number(req.body.rent))) {
          return res.status(400).json({ success: false, message: "Rent is required" });
        }

        const duplicate = await HostelResource.findOne({
          school: schoolId(req),
          resource: "room-type",
          "data.roomType": { $regex: `^${escapeRegex(normalized.roomType)}$`, $options: "i" },
        }).lean();

        if (duplicate) {
          return res.status(409).json({ success: false, message: "A room type with this name already exists" });
        }

        payloadData = normalized;
        status = normalized.status;
      } else if (resource === "assign-fee") {
        const studentId = String(req.body.studentId || "").trim();
        if (!studentId) {
          return res.status(400).json({ success: false, message: "Student ID is required" });
        }

        const roomTypeId = String(req.body.roomTypeId || "").trim();
        if (!roomTypeId) {
          await HostelResource.findOneAndDelete({
            school: schoolId(req),
            resource: "assign-fee",
            "data.studentId": studentId,
          });
          return res.json({
            success: true,
            data: { studentId, roomTypeId: "" },
            message: "Hostel room type unassigned",
          });
        }

        const roomTypeName = String(req.body.roomTypeName || "").trim();
        const rent = Number(req.body.rent ?? 0) || 0;
        const label = `${roomTypeName} (${rent})`;

        const assignPayload = {
          studentId,
          roomTypeId,
          roomTypeName,
          rent,
          label,
        };

        const upserted = await HostelResource.findOneAndUpdate(
          {
            school: schoolId(req),
            resource: "assign-fee",
            "data.studentId": studentId,
          },
          {
            data: assignPayload,
            status: "Active",
          },
          { new: true, upsert: true, setDefaultsOnInsert: true }
        );

        return res.json({
          success: true,
          data: upserted,
          message: `Assigned ${label} successfully`,
        });
      } else if (resource === "hostels") {
        const normalized = normalizeHostelPayload(req.body);
        if (!normalized.hostelName) {
          return res.status(400).json({ success: false, message: "Hostel Name is required" });
        }
        if (!normalized.hostelType) {
          return res.status(400).json({ success: false, message: "Hostel Type is required" });
        }
        if (req.body.noOfRooms === "" || req.body.noOfRooms === undefined || Number(req.body.noOfRooms) < 1) {
          return res.status(400).json({ success: false, message: "No. of Rooms is required" });
        }

        const duplicate = await HostelResource.findOne({
          school: schoolId(req),
          resource: "hostels",
          "data.hostelName": { $regex: `^${escapeRegex(normalized.hostelName)}$`, $options: "i" },
        }).lean();

        if (duplicate) {
          return res.status(409).json({ success: false, message: "A hostel with this name already exists" });
        }

        payloadData = normalized;
        status = normalized.status;
      } else if (resource === "assign-fee") {
        const studentId = String(req.body.studentId || "").trim();
        if (!studentId) {
          return res.status(400).json({ success: false, message: "Student ID is required" });
        }

        const roomTypeId = String(req.body.roomTypeId || "").trim();
        if (!roomTypeId) {
          await HostelResource.findOneAndDelete({
            school: schoolId(req),
            resource: "assign-fee",
            "data.studentId": studentId,
          });
          return res.json({
            success: true,
            data: { studentId, roomTypeId: "" },
            message: "Hostel room type unassigned",
          });
        }

        const roomTypeName = String(req.body.roomTypeName || "").trim();
        const rent = Number(req.body.rent ?? 0) || 0;
        const label = `${roomTypeName} (${rent})`;

        const assignPayload = {
          studentId,
          roomTypeId,
          roomTypeName,
          rent,
          label,
        };

        const upserted = await HostelResource.findOneAndUpdate(
          {
            school: schoolId(req),
            resource: "assign-fee",
            "data.studentId": studentId,
          },
          {
            data: assignPayload,
            status: "Active",
          },
          { new: true, upsert: true, setDefaultsOnInsert: true }
        );

        return res.json({
          success: true,
          data: upserted,
          message: `Assigned ${label} successfully`,
        });
      } else if (resource === "rooms") {
        const normalized = normalizeRoomPayload(req.body);
        if (!normalized.roomNumber) {
          return res.status(400).json({ success: false, message: "Room Number is required" });
        }
        if (!normalized.floor) {
          return res.status(400).json({ success: false, message: "Floor is required" });
        }

        payloadData = normalized;
        status = normalized.status;
      } else if (resource === "assign-fee") {
        const studentId = String(req.body.studentId || "").trim();
        if (!studentId) {
          return res.status(400).json({ success: false, message: "Student ID is required" });
        }

        const roomTypeId = String(req.body.roomTypeId || "").trim();
        if (!roomTypeId) {
          await HostelResource.findOneAndDelete({
            school: schoolId(req),
            resource: "assign-fee",
            "data.studentId": studentId,
          });
          return res.json({
            success: true,
            data: { studentId, roomTypeId: "" },
            message: "Hostel room type unassigned",
          });
        }

        const roomTypeName = String(req.body.roomTypeName || "").trim();
        const rent = Number(req.body.rent ?? 0) || 0;
        const label = `${roomTypeName} (${rent})`;

        const assignPayload = {
          studentId,
          roomTypeId,
          roomTypeName,
          rent,
          label,
        };

        const upserted = await HostelResource.findOneAndUpdate(
          {
            school: schoolId(req),
            resource: "assign-fee",
            "data.studentId": studentId,
          },
          {
            data: assignPayload,
            status: "Active",
          },
          { new: true, upsert: true, setDefaultsOnInsert: true }
        );

        return res.json({
          success: true,
          data: upserted,
          message: `Assigned ${label} successfully`,
        });
      }

      const record = await HostelResource.create({
        school: schoolId(req),
        resource,
        data: payloadData,
        status,
        createdBy: req.user?.id || req.user?._id || null,
      });

      const messageByResource = {
        "room-type": "Room type created successfully",
        hostels: "Hostel created successfully",
        rooms: "Hostel room created successfully",
      };

      return res.status(201).json({
        success: true,
        data: record,
        message: messageByResource[resource] || "Saved successfully",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to save hostel record", error: error.message });
    }
  },

  update: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid hostel resource" });
      }

      let updateFields = { data: req.body };
      if (req.body.status !== undefined) {
        updateFields.status = req.body.status;
      }

      if (resource === "room-type") {
        const existingRecord = await HostelResource.findOne({
          _id: id,
          school: schoolId(req),
          resource: "room-type",
        }).lean();

        if (!existingRecord) {
          return res.status(404).json({ success: false, message: "Room type not found" });
        }

        const merged = { ...(existingRecord.data || {}), ...req.body };
        const normalized = normalizeRoomTypePayload(merged, existingRecord.data || {});
        if (!normalized.roomType) {
          return res.status(400).json({ success: false, message: "Room Type is required" });
        }

        const duplicate = await HostelResource.findOne({
          _id: { $ne: id },
          school: schoolId(req),
          resource: "room-type",
          "data.roomType": { $regex: `^${escapeRegex(normalized.roomType)}$`, $options: "i" },
        }).lean();

        if (duplicate) {
          return res.status(409).json({ success: false, message: "A room type with this name already exists" });
        }

        updateFields = {
          data: normalized,
          status: normalized.status,
        };
      } else if (resource === "hostels") {
        const existingRecord = await HostelResource.findOne({
          _id: id,
          school: schoolId(req),
          resource: "hostels",
        }).lean();

        if (!existingRecord) {
          return res.status(404).json({ success: false, message: "Hostel not found" });
        }

        const merged = { ...(existingRecord.data || {}), ...req.body };
        const normalized = normalizeHostelPayload(merged, existingRecord.data || {});
        if (!normalized.hostelName) {
          return res.status(400).json({ success: false, message: "Hostel Name is required" });
        }

        const duplicate = await HostelResource.findOne({
          _id: { $ne: id },
          school: schoolId(req),
          resource: "hostels",
          "data.hostelName": { $regex: `^${escapeRegex(normalized.hostelName)}$`, $options: "i" },
        }).lean();

        if (duplicate) {
          return res.status(409).json({ success: false, message: "A hostel with this name already exists" });
        }

        updateFields = {
          data: normalized,
          status: normalized.status,
        };
      } else if (resource === "rooms") {
        const existingRecord = await HostelResource.findOne({
          _id: id,
          school: schoolId(req),
          resource: "rooms",
        }).lean();

        if (!existingRecord) {
          return res.status(404).json({ success: false, message: "Hostel room not found" });
        }

        const merged = { ...(existingRecord.data || {}), ...req.body };
        const normalized = normalizeRoomPayload(merged, existingRecord.data || {});
        if (!normalized.roomNumber) {
          return res.status(400).json({ success: false, message: "Room Number is required" });
        }
        if (!normalized.floor) {
          return res.status(400).json({ success: false, message: "Floor is required" });
        }

        updateFields = {
          data: normalized,
          status: normalized.status,
        };
      }

      const record = await HostelResource.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource },
        updateFields,
        { new: true }
      );

      if (!record) {
        return res.status(404).json({ success: false, message: "Record not found" });
      }

      const messageByResource = {
        "room-type": "Room type updated successfully",
        hostels: "Hostel updated successfully",
        rooms: "Hostel room updated successfully",
      };

      return res.json({
        success: true,
        data: record,
        message: messageByResource[resource] || "Updated successfully",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update hostel record", error: error.message });
    }
  },

  remove: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid hostel resource" });
      }

      const deleted = await HostelResource.findOneAndDelete({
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
        message: resource === "room-type" ? "Room type removed successfully" : "Deleted successfully",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to delete hostel record", error: error.message });
    }
  },

  searchAssignFeeStudents: async (req, res) => {
    try {
      const school = schoolId(req);
      const {
        username = "",
        classId = "",
        section = "",
        studentType = "",
        gender = "",
        rollNo = "",
        admissionNo = "",
        search = "",
      } = req.query || {};

      const query = { school };
      if (classId) query.class = classId;
      if (section) query.section = { $regex: `^${escapeRegex(String(section).trim())}$`, $options: "i" };
      if (studentType) query.studentType = { $regex: `^${escapeRegex(String(studentType).trim())}$`, $options: "i" };
      if (gender) query.gender = { $regex: `^${escapeRegex(String(gender).trim())}$`, $options: "i" };
      if (username) query.username = { $regex: escapeRegex(String(username).trim()), $options: "i" };
      if (rollNo) query.rollNumber = { $regex: escapeRegex(String(rollNo).trim()), $options: "i" };
      if (admissionNo) query.admissionNo = { $regex: escapeRegex(String(admissionNo).trim()), $options: "i" };

      const [admissions, legacyStudents, assignments] = await Promise.all([
        StudentAdmission.find(query).populate("class", "class_text").sort({ rollNumber: 1, firstName: 1 }).lean(),
        Student.find({ school, ...(classId ? { student_class: classId } : {}) })
          .populate("student_class", "class_text")
          .lean(),
        HostelResource.find({ school, resource: "assign-fee" }).lean(),
      ]);

      const assignmentMap = new Map(
        assignments.map((a) => [String(a.data?.studentId), a.data || {}])
      );

      let rows = admissions.map((st) => {
        const assign = assignmentMap.get(String(st._id));
        return {
          _id: String(st._id),
          username: st.username || "-",
          className: st.class?.class_text || "-",
          section: st.section || "-",
          rollNo: st.rollNumber || "-",
          name: `${st.firstName || ""} ${st.lastName || ""}`.trim() || "-",
          fatherName: st.fatherName || st.guardianName || "-",
          contactNo: st.mobileNumber || st.smsNumber || st.whatsappNumber || "-",
          admissionNo: st.admissionNo || "-",
          roomTypeId: assign?.roomTypeId || "",
          roomTypeLabel: assign?.label || "",
        };
      });

      if (rows.length === 0 && legacyStudents.length > 0) {
        rows = legacyStudents.map((st) => {
          const assign = assignmentMap.get(String(st._id));
          return {
            _id: String(st._id),
            username: st.email || "-",
            className: st.student_class?.class_text || "-",
            section: "-",
            rollNo: st.roll_number || "-",
            name: st.name || "-",
            fatherName: st.guardian || "-",
            contactNo: st.guardian_phone || "-",
            admissionNo: "-",
            roomTypeId: assign?.roomTypeId || "",
            roomTypeLabel: assign?.label || "",
          };
        });
      }

      if (String(search).trim()) {
        const needle = String(search).trim().toLowerCase();
        rows = rows.filter(
          (r) =>
            r.name.toLowerCase().includes(needle) ||
            r.username.toLowerCase().includes(needle) ||
            r.admissionNo.toLowerCase().includes(needle) ||
            r.fatherName.toLowerCase().includes(needle) ||
            r.contactNo.toLowerCase().includes(needle)
        );
      }

      return res.json({ success: true, data: rows });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to search students", error: error.message });
    }
  },
};
