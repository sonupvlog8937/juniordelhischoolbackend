const mongoose = require("mongoose");

const userRoleAssignmentSchema = new mongoose.Schema(
  {
    school: { type: mongoose.Schema.ObjectId, ref: "School", required: true, index: true },
    userId: { type: String, required: true, trim: true },
    userName: { type: String, default: "", trim: true },
    userEmail: { type: String, default: "", trim: true, lowercase: true },
    userType: { type: String, default: "Staff", trim: true },
    roles: [{ type: mongoose.Schema.ObjectId, ref: "RbacRole" }],
    roleKeys: { type: [String], default: [] },
    assignedClassIds: { type: [String], default: [] },
    assignedSections: { type: [String], default: [] },
    assignedSubjects: { type: [String], default: [] },
    studentIds: { type: [String], default: [] },
    active: { type: Boolean, default: true },
    assignedBy: { type: mongoose.Schema.ObjectId, default: null },
  },
  { timestamps: true }
);

userRoleAssignmentSchema.index({ school: 1, userId: 1 }, { unique: true });
userRoleAssignmentSchema.index({ school: 1, userEmail: 1 });

module.exports = mongoose.model("RbacUserRoleAssignment", userRoleAssignmentSchema);
