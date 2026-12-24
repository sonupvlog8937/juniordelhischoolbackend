const mongoose = require("mongoose");

const visitorPurposeSchema = new mongoose.Schema(
  {
    school:      { type: mongoose.Schema.ObjectId, ref: "School", required: true, index: true },
    purpose:     { type: String, required: true, trim: true },
    description: { type: String, trim: true, default: "" },
    status:      { type: String, enum: ["Active", "Inactive"], default: "Active" },
  },
  { timestamps: true }
);

visitorPurposeSchema.index({ school: 1, purpose: 1 }, { unique: true });

module.exports = mongoose.model("ActivityVisitorPurpose", visitorPurposeSchema);
