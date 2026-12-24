const mongoose = require("mongoose");

// Promote Fee Structure - fee heads carried forward to the next session
const feePromoteStructureSchema = new mongoose.Schema(
  {
    school: { type: mongoose.Schema.Types.ObjectId, ref: "School", required: true, index: true },
    fromSession: { type: String, required: true, trim: true },
    toSession: { type: String, required: true, trim: true },
    className: { type: String, default: "All Classes", trim: true },
    feeType: { type: String, default: "Full Structure", trim: true },
    amount: { type: Number, default: 0, min: 0 },
    termsPromoted: { type: Number, default: 0, min: 0 },
    groupsPromoted: { type: Number, default: 0, min: 0 },
    schedulesPromoted: { type: Number, default: 0, min: 0 },
    skippedCount: { type: Number, default: 0, min: 0 },
    percentageHike: { type: Number, default: 0 },
    overwriteExisting: { type: Boolean, default: false },
    promotedBy: { type: String, default: "", trim: true },
    summaryNote: { type: String, default: "", trim: true },
    status: {
      type: String,
      enum: ["Pending", "Applied", "Cancelled"],
      default: "Applied",
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  },
  { timestamps: true }
);

feePromoteStructureSchema.index({ school: 1, fromSession: 1, toSession: 1 });

module.exports = mongoose.model("FeePromoteStructure", feePromoteStructureSchema);
