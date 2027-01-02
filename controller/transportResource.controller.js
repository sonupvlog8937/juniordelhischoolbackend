const mongoose = require("mongoose");
const TransportResource = require("../model/transportResource.model");
const StudentAdmission = require("../model/studentInformation/studentAdmission.model");
const Student = require("../model/role/student.model");
const { sortByRollAsc } = require("../utils/studentRollSort");
const {
  stripParenSuffix,
  escapeRegex: sharedEscapeRegex,
  syncStudentUnpaidFeeCollections,
} = require("../utils/studentTransportHostelFee");

const resources = new Set([
  "routes",
  "stoppage",
  "assign-student",
  "vehicles",
  "route-student-sms",
]);

const schoolId = (req) => req.user?.schoolId || req.user?.school || null;
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const normalizeRoutePayload = (body = {}, existingData = {}) => {
  const routeName = typeof body.routeName === "string"
    ? body.routeName.trim()
    : typeof body.name === "string"
      ? body.name.trim()
      : existingData.routeName || "";
  const status =
    body.status === "Inactive" || body.status === "Active"
      ? body.status
      : existingData.status || "Active";

  return {
    routeName,
    status,
  };
};

const normalizeStoppagePayload = (body = {}, existingData = {}) => {
  const routeId = body.routeId ?? existingData.routeId ?? "";
  const routeName = typeof body.routeName === "string" ? body.routeName.trim() : existingData.routeName || "";
  const stoppageName = typeof body.stoppageName === "string" ? body.stoppageName.trim() : existingData.stoppageName || "";
  const longitude = body.longitude !== undefined ? String(body.longitude).trim() : existingData.longitude || "77.7034359";
  const latitude = body.latitude !== undefined ? String(body.latitude).trim() : existingData.latitude || "12.9567949";
  const searchPlace = typeof body.searchPlace === "string" ? body.searchPlace.trim() : existingData.searchPlace || "";
  const farePerStudent = Math.max(0, Number(body.farePerStudent ?? existingData.farePerStudent ?? 0) || 0);
  const status =
    body.status === "Inactive" || body.status === "Active"
      ? body.status
      : existingData.status || "Active";

  return {
    routeId,
    routeName,
    stoppageName,
    longitude,
    latitude,
    searchPlace,
    farePerStudent,
    status,
  };
};

const normalizeVehiclePayload = (body = {}, existingData = {}) => {
  const vehicleNo = typeof body.vehicleNo === "string" ? body.vehicleNo.trim() : existingData.vehicleNo || "";
  const modelNo = typeof body.modelNo === "string" ? body.modelNo.trim() : existingData.modelNo || "";
  const assetNo = typeof body.assetNo === "string" ? body.assetNo.trim() : existingData.assetNo || "";
  const yearMade = typeof body.yearMade === "string" || typeof body.yearMade === "number"
    ? String(body.yearMade).trim()
    : existingData.yearMade || "";
  const driverId = body.driverId ?? existingData.driverId ?? "";
  const driverName = typeof body.driverName === "string" ? body.driverName.trim() : existingData.driverName || "";
  const routeId = body.routeId ?? existingData.routeId ?? "";
  const routeName = typeof body.routeName === "string" ? body.routeName.trim() : existingData.routeName || "";
  const status =
    body.status === "Inactive" || body.status === "Active"
      ? body.status
      : existingData.status || "Active";

  return {
    vehicleNo,
    modelNo,
    assetNo,
    yearMade,
    driverId,
    driverName,
    routeId,
    routeName,
    status,
  };
};

module.exports = {
  list: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid transport resource" });
      }

      const query = { school: schoolId(req), resource };
      if ((resource === "routes" || resource === "stoppage" || resource === "vehicles") && (req.query.status === "Active" || req.query.status === "Inactive")) {
        query.status = req.query.status;
      }
      if (resource === "stoppage" && req.query.routeId) {
        query["data.routeId"] = req.query.routeId;
      }

      let records = await TransportResource.find(query).sort({ createdAt: -1 }).lean();

      if (resource === "routes" && req.query.search && String(req.query.search).trim()) {
        const needle = String(req.query.search).trim().toLowerCase();
        records = records.filter((item) =>
          String(item.data?.routeName || item.data?.name || "").toLowerCase().includes(needle)
        );
      }

      const summary = {
        totalRecords: records.length,
        active: records.filter((item) => (item.status || item.data?.status || "Active") === "Active").length,
      };

      return res.json({ success: true, data: records, summary });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load transport records", error: error.message });
    }
  },

  create: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid transport resource" });
      }

      if (!req.body || typeof req.body !== "object") {
        return res.status(400).json({ success: false, message: "Transport data is required" });
      }

      let payloadData = req.body;
      let status = req.body.status || "Active";

      if (resource === "routes") {
        const normalized = normalizeRoutePayload(req.body);
        if (!normalized.routeName) {
          return res.status(400).json({ success: false, message: "Route Name is required" });
        }

        const duplicate = await TransportResource.findOne({
          school: schoolId(req),
          resource: "routes",
          "data.routeName": { $regex: `^${escapeRegex(normalized.routeName)}$`, $options: "i" },
        }).lean();

        if (duplicate) {
          return res.status(409).json({ success: false, message: "A route with this name already exists" });
        }

        payloadData = normalized;
        status = normalized.status;
      } else if (resource === "assign-student") {
        const school = schoolId(req);
        const studentId = String(req.body.studentId || "").trim();
        if (!studentId) {
          return res.status(400).json({ success: false, message: "Student ID is required" });
        }

        const stoppageId = String(req.body.stoppageId || "").trim();
        if (!stoppageId) {
          await TransportResource.findOneAndDelete({
            school,
            resource: "assign-student",
            "data.studentId": studentId,
          });
          if (mongoose.Types.ObjectId.isValid(studentId)) {
            await StudentAdmission.findOneAndUpdate(
              { _id: studentId, school },
              { $set: { transportEnabled: false, pickupPoint: "", modeOfTransport: "Self" } }
            ).catch(() => {});
            await syncStudentUnpaidFeeCollections(school, studentId).catch(() => {});
          }
          return res.json({
            success: true,
            data: { studentId, stoppageId: "", currentStoppage: "" },
            message: "Student stoppage unassigned",
          });
        }

        const stoppageName = String(req.body.stoppageName || "").trim();
        const farePerStudent = Number(req.body.farePerStudent ?? 0) || 0;
        const label = `${stoppageName} (${farePerStudent})`;

        const assignPayload = {
          studentId,
          routeId: String(req.body.routeId || ""),
          routeName: String(req.body.routeName || ""),
          stoppageId,
          stoppageName,
          farePerStudent,
          label,
        };

        const upserted = await TransportResource.findOneAndUpdate(
          {
            school,
            resource: "assign-student",
            "data.studentId": studentId,
          },
          {
            data: assignPayload,
            status: "Active",
          },
          { new: true, upsert: true, setDefaultsOnInsert: true }
        );

        if (mongoose.Types.ObjectId.isValid(studentId)) {
          const admDoc = await StudentAdmission.findOne({ _id: studentId, school }).select("modeOfTransport").lean();
          if (admDoc) {
            const nextSet = { transportEnabled: true, pickupPoint: stoppageName };
            if (!admDoc.modeOfTransport || ["Self", "Walking", "Parent Drop"].includes(admDoc.modeOfTransport)) {
              nextSet.modeOfTransport = "School Bus";
            }
            await StudentAdmission.updateOne({ _id: studentId, school }, { $set: nextSet }).catch(() => {});
          }
          await syncStudentUnpaidFeeCollections(school, studentId).catch(() => {});
        }

        return res.json({
          success: true,
          data: upserted,
          message: `Assigned ${label} successfully`,
        });
      } else if (resource === "stoppage") {
        const normalized = normalizeStoppagePayload(req.body);
        if (!normalized.routeId && !normalized.routeName) {
          return res.status(400).json({ success: false, message: "Route Name is required" });
        }
        if (!normalized.stoppageName) {
          return res.status(400).json({ success: false, message: "Stoppage Name is required" });
        }
        if (req.body.farePerStudent === "" || req.body.farePerStudent === undefined || Number.isNaN(Number(req.body.farePerStudent))) {
          return res.status(400).json({ success: false, message: "Fare Per Student is required" });
        }

        payloadData = normalized;
        status = normalized.status;
      } else if (resource === "vehicles") {
        const normalized = normalizeVehiclePayload(req.body);
        if (!normalized.vehicleNo) {
          return res.status(400).json({ success: false, message: "Vehicle No is required" });
        }
        if (!normalized.modelNo) {
          return res.status(400).json({ success: false, message: "Model No is required" });
        }
        if (!normalized.driverId && !normalized.driverName) {
          return res.status(400).json({ success: false, message: "Driver Name is required" });
        }
        if (!normalized.routeId && !normalized.routeName) {
          return res.status(400).json({ success: false, message: "Route Name is required" });
        }

        const duplicate = await TransportResource.findOne({
          school: schoolId(req),
          resource: "vehicles",
          "data.vehicleNo": { $regex: `^${escapeRegex(normalized.vehicleNo)}$`, $options: "i" },
        }).lean();

        if (duplicate) {
          return res.status(409).json({ success: false, message: "A vehicle with this number already exists" });
        }

        payloadData = normalized;
        status = normalized.status;
      } else if (resource === "route-student-sms") {
        const message = typeof req.body.message === "string" ? req.body.message.trim() : "";
        const recipients = Array.isArray(req.body.recipients) ? req.body.recipients : [];
        if (!message) {
          return res.status(400).json({ success: false, message: "Message is required" });
        }
        if (!recipients.length) {
          return res.status(400).json({ success: false, message: "Please select at least one student" });
        }

        payloadData = {
          routeId: req.body.routeId || "",
          stoppageId: req.body.stoppageId || "",
          studentStatus: req.body.studentStatus || "CURRENTLY STUDYING",
          message,
          recipients,
          sentCount: recipients.length,
          sentAt: new Date().toISOString(),
        };
        status = "Active";
      }

      const record = await TransportResource.create({
        school: schoolId(req),
        resource,
        data: payloadData,
        status,
        createdBy: req.user?.id || req.user?._id || null,
      });

      const messageByResource = {
        routes: "Route created successfully",
        stoppage: "Stoppage created successfully",
        vehicles: "Vehicle added successfully",
        "route-student-sms": `Message sent to ${payloadData.sentCount || 0} student(s) successfully`,
      };

      return res.status(201).json({
        success: true,
        data: record,
        message: messageByResource[resource] || "Saved successfully",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to save transport record", error: error.message });
    }
  },

  update: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid transport resource" });
      }

      let updateFields = { data: req.body };
      if (req.body.status !== undefined) {
        updateFields.status = req.body.status;
      }

      if (resource === "routes") {
        const existingRecord = await TransportResource.findOne({
          _id: id,
          school: schoolId(req),
          resource: "routes",
        }).lean();

        if (!existingRecord) {
          return res.status(404).json({ success: false, message: "Route not found" });
        }

        const merged = { ...(existingRecord.data || {}), ...req.body };
        const normalized = normalizeRoutePayload(merged, existingRecord.data || {});
        if (!normalized.routeName) {
          return res.status(400).json({ success: false, message: "Route Name is required" });
        }

        const duplicate = await TransportResource.findOne({
          _id: { $ne: id },
          school: schoolId(req),
          resource: "routes",
          "data.routeName": { $regex: `^${escapeRegex(normalized.routeName)}$`, $options: "i" },
        }).lean();

        if (duplicate) {
          return res.status(409).json({ success: false, message: "A route with this name already exists" });
        }

        updateFields = {
          data: normalized,
          status: normalized.status,
        };
      } else if (resource === "stoppage") {
        const existingRecord = await TransportResource.findOne({
          _id: id,
          school: schoolId(req),
          resource: "stoppage",
        }).lean();

        if (!existingRecord) {
          return res.status(404).json({ success: false, message: "Stoppage not found" });
        }

        const merged = { ...(existingRecord.data || {}), ...req.body };
        const normalized = normalizeStoppagePayload(merged, existingRecord.data || {});
        if (!normalized.stoppageName) {
          return res.status(400).json({ success: false, message: "Stoppage Name is required" });
        }

        updateFields = {
          data: normalized,
          status: normalized.status,
        };
      } else if (resource === "vehicles") {
        const existingRecord = await TransportResource.findOne({
          _id: id,
          school: schoolId(req),
          resource: "vehicles",
        }).lean();

        if (!existingRecord) {
          return res.status(404).json({ success: false, message: "Vehicle not found" });
        }

        const merged = { ...(existingRecord.data || {}), ...req.body };
        const normalized = normalizeVehiclePayload(merged, existingRecord.data || {});
        if (!normalized.vehicleNo) {
          return res.status(400).json({ success: false, message: "Vehicle No is required" });
        }

        updateFields = {
          data: normalized,
          status: normalized.status,
        };
      }

      const record = await TransportResource.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource },
        updateFields,
        { new: true }
      );

      if (!record) {
        return res.status(404).json({ success: false, message: "Record not found" });
      }

      if (resource === "stoppage") {
        try {
          const school = schoolId(req);
          const updatedStopName = String(record.data?.stoppageName || "").trim();
          const updatedFare = Number(record.data?.farePerStudent ?? 0) || 0;
          const updatedLabel = `${updatedStopName} (${updatedFare})`;

          const linkedAssignments = await TransportResource.find({
            school,
            resource: "assign-student",
            "data.stoppageId": String(record._id),
          }).lean();

          const affectedStudentIds = new Set();
          for (const asg of linkedAssignments) {
            if (asg.data?.studentId) affectedStudentIds.add(String(asg.data.studentId));
            await TransportResource.updateOne(
              { _id: asg._id },
              {
                $set: {
                  "data.stoppageName": updatedStopName,
                  "data.farePerStudent": updatedFare,
                  "data.label": updatedLabel,
                },
              }
            );
          }

          if (updatedStopName) {
            const admMatches = await StudentAdmission.find({
              school,
              pickupPoint: new RegExp(`^${sharedEscapeRegex(stripParenSuffix(updatedStopName))}$`, "i"),
            })
              .select("_id")
              .lean();
            for (const adm of admMatches) affectedStudentIds.add(String(adm._id));
          }

          for (const sid of affectedStudentIds) {
            await syncStudentUnpaidFeeCollections(school, sid).catch(() => {});
          }
        } catch (syncErr) {
          console.error("[transportResource.controller] stoppage fee sync error:", syncErr?.message);
        }
      }

      const messageByResource = {
        routes: "Route updated successfully",
        stoppage: "Stoppage updated successfully",
        vehicles: "Vehicle updated successfully",
      };

      return res.json({
        success: true,
        data: record,
        message: messageByResource[resource] || "Updated successfully",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update transport record", error: error.message });
    }
  },

  remove: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid transport resource" });
      }

      const deleted = await TransportResource.findOneAndDelete({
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
        message: resource === "routes" ? "Route removed successfully" : "Deleted successfully",
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to delete transport record", error: error.message });
    }
  },

  searchAssignStudents: async (req, res) => {
    try {
      const school = schoolId(req);
      const {
        username = "",
        classId = "",
        section = "",
        rollNo = "",
        admissionNo = "",
        search = "",
      } = req.query || {};

      const query = { school };
      if (classId) query.class = classId;
      if (section) query.section = { $regex: `^${escapeRegex(String(section).trim())}$`, $options: "i" };
      if (username) query.username = { $regex: escapeRegex(String(username).trim()), $options: "i" };
      if (rollNo) query.rollNumber = { $regex: escapeRegex(String(rollNo).trim()), $options: "i" };
      if (admissionNo) query.admissionNo = { $regex: escapeRegex(String(admissionNo).trim()), $options: "i" };

      const [admissions, legacyStudents, assignments] = await Promise.all([
        StudentAdmission.find(query).populate("class", "class_text").lean(),
        Student.find({ school, ...(classId ? { student_class: classId } : {}) })
          .populate("student_class", "class_text")
          .lean(),
        TransportResource.find({ school, resource: "assign-student" }).lean(),
      ]);

      const assignmentMap = new Map(
        assignments.map((a) => [String(a.data?.studentId), a.data || {}])
      );

      let rows = admissions.map((st) => {
        const assign = assignmentMap.get(String(st._id));
        const fullName = `${st.firstName || ""} ${st.lastName || ""}`.trim();
        return {
          _id: String(st._id),
          username: st.username || "-",
          className: st.class?.class_text || "-",
          classId: String(st.class?._id || st.class || ""),
          section: st.section || "-",
          rollNo: st.rollNumber || "-",
          name: fullName || "-",
          fatherName: st.fatherName || st.guardianName || "-",
          contactNo: st.mobileNumber || st.smsNumber || st.whatsappNumber || "-",
          admissionNo: st.admissionNo || "-",
          currentStoppage: assign?.label || "",
          stoppageId: assign?.stoppageId || "",
          routeId: assign?.routeId || "",
        };
      });

      if (rows.length === 0 && legacyStudents.length > 0) {
        rows = legacyStudents.map((st) => {
          const assign = assignmentMap.get(String(st._id));
          return {
            _id: String(st._id),
            username: st.email || "-",
            className: st.student_class?.class_text || "-",
            classId: String(st.student_class?._id || st.student_class || ""),
            section: "-",
            rollNo: st.roll_number || "-",
            name: st.name || "-",
            fatherName: st.guardian || "-",
            contactNo: st.guardian_phone || "-",
            admissionNo: "-",
            currentStoppage: assign?.label || "",
            stoppageId: assign?.stoppageId || "",
            routeId: assign?.routeId || "",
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

      return res.json({ success: true, data: sortByRollAsc(rows) });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to search students", error: error.message });
    }
  },

  searchRouteSmsStudents: async (req, res) => {
    try {
      const school = schoolId(req);
      const { routeId = "", stoppageId = "", studentStatus = "CURRENTLY STUDYING" } = req.query || {};

      const assignQuery = { school, resource: "assign-student" };
      if (routeId) assignQuery["data.routeId"] = String(routeId);
      if (stoppageId) assignQuery["data.stoppageId"] = String(stoppageId);

      const assignments = await TransportResource.find(assignQuery).lean();
      if (!assignments.length) {
        return res.json({ success: true, data: [] });
      }

      const studentIds = assignments.map((a) => a.data?.studentId).filter(Boolean);
      const assignmentMap = new Map(assignments.map((a) => [String(a.data?.studentId), a.data || {}]));

      const admissionQuery = { school, _id: { $in: studentIds } };
      if (studentStatus) {
        admissionQuery.studentStatus = studentStatus;
      }

      const admissions = await StudentAdmission.find(admissionQuery)
        .populate("class", "class_text")
        .lean();

      const rows = admissions.map((st) => {
        const assign = assignmentMap.get(String(st._id)) || {};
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
          stoppageName: assign.label || assign.stoppageName || "-",
          routeId: assign.routeId || "",
          stoppageId: assign.stoppageId || "",
        };
      });

      return res.json({ success: true, data: sortByRollAsc(rows) });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load route students", error: error.message });
    }
  },
};
