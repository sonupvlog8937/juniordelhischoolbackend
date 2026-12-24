const mongoose = require("mongoose");

// Fee Adjustment - debit/credit adjustments on student fee ledger awaiting approval
const feeAdjustmentSchema = new mongoose.Schema(
  {
    school: { type: mongoose.Schema.Types.ObjectId, ref: "School", required: true, index: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: "StudentAdmission", default: null },
    studentName: { type: String, required: true, trim: true },
    admissionNo: { type: String, default: "", trim: true },
    className: { type: String, default: "", trim: true },
    section: { type: String, default: "", trim: true },
    session: { type: String, default: "", trim: true },
    feeTerm: { type: String, default: "", trim: true },
    feeType: { type: String, default: "", trim: true },
    feeCollectionId: { type: mongoose.Schema.Types.ObjectId, ref: "FeeCollection", default: null },
    actualFee: { type: Number, default: 0, min: 0 },
    amount: { type: Number, required: true, default: 0, min: 0 },
    adjustmentType: {
      type: String,
      enum: ["Debit", "Credit"],
      default: "Debit",
    },
    reason: { type: String, required: true, trim: true },
    requestedBy: { type: String, default: "", trim: true },
    status: {
      type: String,
      enum: ["Pending", "Approved", "Rejected"],
      default: "Pending",
    },
    approvedBy: { type: String, default: "", trim: true },
    reviewNote: { type: String, default: "", trim: true },
    reviewedAt: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  },
  { timestamps: true }
);

feeAdjustmentSchema.index({ school: 1, status: 1 });
feeAdjustmentSchema.index({ school: 1, studentId: 1 });

module.exports = mongoose.model("FeeAdjustment", feeAdjustmentSchema);
