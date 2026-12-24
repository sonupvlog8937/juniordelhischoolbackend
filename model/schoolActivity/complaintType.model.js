const mongoose = require("mongoose");

const complaintTypeSchema = new mongoose.Schema(
  {
    school:      { type: mongoose.Schema.ObjectId, ref: "School", required: true, index: true },
    name:        { type: String, required: true, trim: true },
    description: { type: String, trim: true, default: "" },
    status:      { type: String, enum: ["Active", "Inactive"], default: "Active" },
  },
  { timestamps: true }
);

complaintTypeSchema.index({ school: 1, name: 1 }, { unique: true });

module.exports = mongoose.model("ActivityComplaintType", complaintTypeSchema);
