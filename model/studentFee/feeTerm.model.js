const mongoose = require("mongoose");

// Fee Term - academic terms (e.g. Term 1, Term 2, Annual) for a session
const feeTermSchema = new mongoose.Schema(
  {
    school: { type: mongoose.Schema.Types.ObjectId, ref: "School", required: true, index: true },
    name: { type: String, required: true, trim: true },
    session: { type: String, required: true, trim: true },
    startDate: { type: Date },
    endDate: { type: Date },
    dueDate: { type: Date },
    order: { type: Number, default: 0 },
    lastDateOfAdmission: { type: Date },
    status: { type: String, enum: ["Active", "Inactive"], default: "Active" },
    lateFee: {
      enabled: { type: Boolean, default: false },
      type: { type: String, enum: ["Fixed", "PerDay", "Percentage"], default: "Fixed" },
      amount: { type: Number, default: 0, min: 0 },
      graceDays: { type: Number, default: 0, min: 0 },
      maxCap: { type: Number, default: 0, min: 0 },
      classIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Class" }],
      remarks: { type: String, default: "", trim: true },
      assignedAt: { type: Date, default: null },
      assignedCount: { type: Number, default: 0 },
    },
    transportFeePurgedAt: { type: Date, default: null },
    transportFeePurgedCount: { type: Number, default: 0 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  },
  { timestamps: true }
);

feeTermSchema.index({ school: 1, session: 1, order: 1 });

module.exports = mongoose.model("FeeTerm", feeTermSchema);
