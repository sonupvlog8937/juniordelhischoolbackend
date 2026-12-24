const mongoose = require("mongoose");

const roleSchema = new mongoose.Schema(
  {
    school: { type: mongoose.Schema.ObjectId, ref: "School", required: true, index: true },
    key: { type: String, required: true, trim: true, lowercase: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: "", trim: true },
    category: {
      type: String,
      enum: ["Management", "Academic", "Finance & Admission", "HR & Operational", "Support", "Portal", "Custom"],
      default: "Custom",
    },
    isSystem: { type: Boolean, default: false },
    isSuperAdmin: { type: Boolean, default: false },
    active: { type: Boolean, default: true },
    createdBy: { type: mongoose.Schema.ObjectId, default: null },
  },
  { timestamps: true }
);

roleSchema.index({ school: 1, key: 1 }, { unique: true });

module.exports = mongoose.model("RbacRole", roleSchema);
