const LeaveResource = require("../model/leaveResource.model");
const MasterConfiguration = require("../model/masterConfiguration.model");
const AccessControlResource = require("../model/accessControlResource.model");
const HumanResource = require("../model/humanResource.model");

const resources = new Set([
  "type",
  "define-policy",
  "apply-staff",
  "staff-requests",
  "staff-balance",
]);

const schoolId = (req) => req.user?.schoolId || req.user?.school;

module.exports = {
  list: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid leave resource" });
      }

      const query = {
        school: schoolId(req),
        resource: resource === "staff-requests" ? { $in: ["apply-staff", "staff-requests"] } : resource,
      };
      if ((resource === "type" || resource === "define-policy") && (req.query?.status === "Active" || req.query?.status === "Inactive")) {
        query.status = req.query.status;
      }
      if (resource === "staff-requests" && ["Pending", "Approved", "Rejected"].includes(req.query?.status)) {
        query.status = req.query.status;
      }

      const records = await LeaveResource.find(query).sort({ createdAt: -1 }).lean();
      const summary = {
        totalRecords: records.length,
        active: records.filter((item) => item.status === "Active").length,
        pending: records.filter((item) => item.status === "Pending").length,
      };

      return res.json({ success: true, data: records, summary });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load leave records", error: error.message });
    }
  },

  create: async (req, res) => {
    try {
      const { resource } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid leave resource" });
      }

      if (!req.body || typeof req.body !== "object") {
        return res.status(400).json({ success: false, message: "Leave data is required" });
      }

      const school = schoolId(req);

      if (resource === "type") {
        const name = String(req.body.name || "").trim();
        const shortCode = String(req.body.shortCode || "").trim().toUpperCase();
        if (!name) return res.status(400).json({ success: false, message: "Leave Type Name is required" });
        if (!shortCode) return res.status(400).json({ success: false, message: "Short Code is required" });

        const dup = await LeaveResource.findOne({
          school,
          resource: "type",
          "data.shortCode": shortCode,
        }).lean();
        if (dup) {
          return res.status(400).json({ success: false, message: `Short Code "${shortCode}" already exists` });
        }

        const record = await LeaveResource.create({
          school,
          resource,
          data: {
            name,
            shortCode,
            description: String(req.body.description || "").trim(),
            paidLeave: req.body.paidLeave === "No" ? "No" : "Yes",
          },
          status: req.body.status === "Inactive" ? "Inactive" : "Active",
          createdBy: req.user?.id,
        });
        return res.status(201).json({ success: true, data: record, message: "Leave type created" });
      }

      if (resource === "define-policy") {
        const leaveTypeId = String(req.body.leaveTypeId || "").trim();
        const leaveTypeName = String(req.body.leaveTypeName || "").trim();
        const rolesList = Array.isArray(req.body.roles)
          ? req.body.roles.map((r) => String(r).trim()).filter(Boolean)
          : String(req.body.roles || "")
              .split(",")
              .map((r) => r.trim())
              .filter(Boolean);
        const totalDaysAllowed = Number(req.body.totalDaysAllowed || 0);
        const maxConsecutiveDays = req.body.maxConsecutiveDays !== "" && req.body.maxConsecutiveDays !== undefined
          ? Number(req.body.maxConsecutiveDays)
          : "";

        if (!leaveTypeName) return res.status(400).json({ success: false, message: "Leave Type is required" });
        if (rolesList.length === 0) return res.status(400).json({ success: false, message: "At least one Role is required" });
        if (!Number.isFinite(totalDaysAllowed) || totalDaysAllowed <= 0) {
          return res.status(400).json({ success: false, message: "Total Days Allowed must be greater than 0" });
        }

        const record = await LeaveResource.create({
          school,
          resource,
          data: {
            leaveTypeId,
            leaveTypeName,
            roles: rolesList,
            totalDaysAllowed,
            maxConsecutiveDays,
            carryForward: req.body.carryForward === "Yes" ? "Yes" : "No",
          },
          status: req.body.status === "Inactive" ? "Inactive" : "Active",
          createdBy: req.user?.id,
        });
        return res.status(201).json({ success: true, data: record, message: "Leave policy created" });
      }

      if (resource === "apply-staff") {
        const leaveTypeId = String(req.body.leaveTypeId || "").trim();
        const leaveTypeName = String(req.body.leaveTypeName || "").trim();
        const fromDate = String(req.body.fromDate || "").trim();
        const toDate = String(req.body.toDate || "").trim();
        const reason = String(req.body.reason || "").trim();

        if (!leaveTypeName) return res.status(400).json({ success: false, message: "Leave Type is required" });
        if (!fromDate) return res.status(400).json({ success: false, message: "From Date is required" });
        if (!toDate) return res.status(400).json({ success: false, message: "To Date is required" });
        if (!reason) return res.status(400).json({ success: false, message: "Reason is required" });

        const fDt = new Date(fromDate);
        const tDt = new Date(toDate);
        if (Number.isNaN(fDt.getTime()) || Number.isNaN(tDt.getTime()) || tDt < fDt) {
          return res.status(400).json({ success: false, message: "To Date must be on or after From Date" });
        }
        const totalDays = Math.floor((tDt - fDt) / 86400000) + 1;

        const record = await LeaveResource.create({
          school,
          resource: "apply-staff",
          data: {
            applicantId: String(req.user?.id || ""),
            applicantName: req.body.applicantName || req.user?.name || req.user?.username || req.user?.email || "Staff",
            applicantUsername: req.body.applicantUsername || req.user?.username || "",
            applicantRole: req.body.applicantRole || req.user?.role || "",
            leaveTypeId,
            leaveTypeName,
            fromDate,
            toDate,
            totalDays,
            reason,
            appliedDate: new Date().toISOString().slice(0, 10),
          },
          status: "Pending",
          createdBy: req.user?.id,
        });

        return res.status(201).json({ success: true, data: record, message: "Leave application submitted successfully" });
      }

      const record = await LeaveResource.create({
        school,
        resource,
        data: req.body,
        status: req.body.status || "Active",
        createdBy: req.user?.id,
      });

      return res.status(201).json({ success: true, data: record, message: "Leave record created" });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to create leave record", error: error.message });
    }
  },

  update: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid leave resource" });
      }

      const record = await LeaveResource.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource },
        { data: req.body, status: req.body.status },
        { new: true }
      );

      if (!record) {
        return res.status(404).json({ success: false, message: "Leave record not found" });
      }

      return res.json({ success: true, data: record });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update leave record", error: error.message });
    }
  },

  remove: async (req, res) => {
    try {
      const { resource, id } = req.params;
      if (!resources.has(resource)) {
        return res.status(400).json({ success: false, message: "Invalid leave resource" });
      }

      const record = await LeaveResource.findOneAndDelete({ _id: id, school: schoolId(req), resource });
      if (!record) {
        return res.status(404).json({ success: false, message: "Leave record not found" });
      }

      return res.json({ success: true, data: record._id });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to remove leave record", error: error.message });
    }
  },

  updateLeaveTypeStatus: async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body || {};
      if (!["Active", "Inactive"].includes(status)) {
        return res.status(400).json({ success: false, message: "Status must be Active or Inactive" });
      }
      const record = await LeaveResource.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource: "type" },
        { $set: { status } },
        { new: true }
      ).lean();
      if (!record) {
        return res.status(404).json({ success: false, message: "Leave type not found" });
      }
      return res.json({ success: true, data: record, message: `Leave type marked as ${status}` });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update leave type status", error: error.message });
    }
  },

  getDefinePolicyOptions: async (req, res) => {
    try {
      const school = schoolId(req);
      const [typeDocs, masterRoles, accessRoles, staffDocs] = await Promise.all([
        LeaveResource.find({ school, resource: "type", status: "Active" }).sort({ createdAt: -1 }).lean(),
        MasterConfiguration.find({ school, module: "staff-role", active: { $ne: false } }).lean(),
        AccessControlResource.find({ school, resource: { $in: ["roles", "role", "user-roles"] } }).lean(),
        HumanResource.find({ school, resource: { $in: ["add-staff", "manage-staff"] } }).select("data.staffRole").lean(),
      ]);

      const leaveTypes = typeDocs.map((t) => ({
        _id: String(t._id),
        name: t.data?.name || "",
        shortCode: t.data?.shortCode || "",
      }));

      const defaultRoles = [
        "SUPERADMIN", "ADMIN", "TEACHER", "LIBRARIAN", "ACCOUNTANT",
        "EMPLOYEE", "DRIVER", "PRINCIPAL", "VICEADMIN", "RECEPTIONIST",
      ];

      const rolesSet = new Set([
        ...defaultRoles,
        ...masterRoles.map((m) => String(m.name || m.data?.name || "").trim()).filter(Boolean),
        ...accessRoles.map((r) => String(r.data?.roleName || r.data?.name || r.data?.role || "").trim()).filter(Boolean),
        ...staffDocs.map((s) => String(s.data?.staffRole || "").trim()).filter(Boolean),
      ]);

      return res.json({
        success: true,
        data: {
          leaveTypes,
          roles: Array.from(rolesSet),
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load policy options", error: error.message });
    }
  },

  updateLeavePolicyStatus: async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body || {};
      if (!["Active", "Inactive"].includes(status)) {
        return res.status(400).json({ success: false, message: "Status must be Active or Inactive" });
      }
      const record = await LeaveResource.findOneAndUpdate(
        { _id: id, school: schoolId(req), resource: "define-policy" },
        { $set: { status } },
        { new: true }
      ).lean();
      if (!record) {
        return res.status(404).json({ success: false, message: "Leave policy not found" });
      }
      return res.json({ success: true, data: record, message: `Leave policy marked as ${status}` });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update leave policy status", error: error.message });
    }
  },

  updateStaffLeaveStatus: async (req, res) => {
    try {
      const { id } = req.params;
      const { status, remark = "" } = req.body || {};
      if (!["Pending", "Approved", "Rejected"].includes(status)) {
        return res.status(400).json({ success: false, message: "Status must be Pending, Approved, or Rejected" });
      }
      const existing = await LeaveResource.findOne({
        _id: id,
        school: schoolId(req),
        resource: { $in: ["apply-staff", "staff-requests"] },
      });
      if (!existing) {
        return res.status(404).json({ success: false, message: "Leave request not found" });
      }

      const actionBy = req.user?.name || req.user?.username || req.user?.email || "Admin";
      existing.status = status;
      existing.data = {
        ...(existing.data || {}),
        remark: String(remark || existing.data?.remark || ""),
        actionBy,
        actionDate: new Date().toISOString().slice(0, 10),
      };
      existing.markModified("data");
      await existing.save();

      return res.json({ success: true, data: existing, message: `Leave request ${status}` });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to update leave request status", error: error.message });
    }
  },

  initializeStaffBalances: async (req, res) => {
    try {
      const school = schoolId(req);
      const [staffDocs, policyDocs, approvedLeaves] = await Promise.all([
        HumanResource.find({
          school,
          resource: { $in: ["add-staff", "manage-staff"] },
          status: { $ne: "Inactive" },
        }).lean(),
        LeaveResource.find({ school, resource: "define-policy", status: "Active" }).lean(),
        LeaveResource.find({
          school,
          resource: { $in: ["apply-staff", "staff-requests"] },
          status: "Approved",
        }).lean(),
      ]);

      if (policyDocs.length === 0) {
        return res.status(400).json({
          success: false,
          message: "No active Leave Policies found. Please define a Leave Policy first.",
        });
      }

      const createdOrUpdated = [];
      for (const staff of staffDocs) {
        const sData = staff.data || {};
        const staffId = String(staff._id);
        const staffName = sData.name || sData.username || "Staff";
        const staffRole = String(sData.staffRole || "").trim().toLowerCase();

        for (const policy of policyDocs) {
          const pData = policy.data || {};
          const policyRoles = Array.isArray(pData.roles)
            ? pData.roles.map((r) => String(r).trim().toLowerCase())
            : [];

          if (policyRoles.length > 0 && staffRole && !policyRoles.includes(staffRole)) {
            continue;
          }

          const leaveTypeId = String(pData.leaveTypeId || "");
          const leaveTypeName = String(pData.leaveTypeName || "").trim();
          const totalAllowed = Number(pData.totalDaysAllowed || 0);

          const used = approvedLeaves
            .filter((lv) => {
              const ld = lv.data || {};
              const matchStaff =
                String(ld.applicantId || "") === staffId ||
                String(ld.applicantUsername || "").toLowerCase() === String(sData.username || "").toLowerCase();
              const matchType =
                (leaveTypeId && String(ld.leaveTypeId || "") === leaveTypeId) ||
                String(ld.leaveTypeName || "").toLowerCase() === leaveTypeName.toLowerCase();
              return matchStaff && matchType;
            })
            .reduce((sum, lv) => sum + Number(lv.data?.totalDays || 0), 0);

          const remaining = Math.max(0, totalAllowed - used);

          const balanceDoc = await LeaveResource.findOneAndUpdate(
            {
              school,
              resource: "staff-balance",
              "data.staffId": staffId,
              "data.leaveTypeName": leaveTypeName,
            },
            {
              $set: {
                school,
                resource: "staff-balance",
                data: {
                  staffId,
                  staffName,
                  username: sData.username || "",
                  leaveTypeId,
                  leaveTypeName,
                  totalAllowed,
                  used,
                  remaining,
                },
                status: "Active",
                createdBy: req.user?.id,
              },
            },
            { upsert: true, new: true }
          ).lean();

          createdOrUpdated.push(balanceDoc);
        }
      }

      const allBalances = await LeaveResource.find({ school, resource: "staff-balance" })
        .sort({ createdAt: -1 })
        .lean();

      return res.json({
        success: true,
        data: allBalances,
        message: `Initialized ${createdOrUpdated.length} staff leave balance(s)`,
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to initialize staff leave balances",
        error: error.message,
      });
    }
  },
};
