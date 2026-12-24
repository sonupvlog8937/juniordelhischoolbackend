const mongoose = require("mongoose");

const auditLogSchema = new mongoose.Schema(
  {
    school: { type: mongoose.Schema.ObjectId, ref: "School", required: true, index: true },
    actorId: { type: String, default: "" },
    actorName: { type: String, default: "SYSTEM", trim: true },
    actorRole: { type: String, default: "", trim: true },
    action: {
      type: String,
      enum: ["create", "update", "delete", "approve", "reject", "copy", "reset", "assign", "seed"],
      required: true,
    },
    module: { type: String, required: true, trim: true },
    targetType: { type: String, default: "", trim: true },
    targetId: { type: String, default: "", trim: true },
    summary: { type: String, required: true, trim: true },
    details: { type: mongoose.Schema.Types.Mixed, default: {} },
    ipAddress: { type: String, default: "" },
  },
  { timestamps: true }
);

auditLogSchema.index({ school: 1, createdAt: -1 });

module.exports = mongoose.model("RbacAuditLog", auditLogSchema);
