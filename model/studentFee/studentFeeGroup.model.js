const mongoose = require("mongoose");

const feeGroupItemSchema = new mongoose.Schema(
  {
    feeTypeId: { type: mongoose.Schema.Types.ObjectId, ref: "FeeType", default: null },
    feeType: { type: String, required: true, trim: true },
    amount: { type: Number, required: true, default: 0, min: 0 },
  },
  { _id: false }
);

const studentFeeGroupSchema = new mongoose.Schema(
  {
    school: { type: mongoose.Schema.Types.ObjectId, ref: "School", required: true, index: true },
    session: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true },
    classId: { type: mongoose.Schema.Types.ObjectId, ref: "Class", required: true },
    className: { type: String, required: true, trim: true },
    feeTermId: { type: mongoose.Schema.Types.ObjectId, ref: "FeeTerm", default: null },
    feeTerm: { type: String, required: true, trim: true },
    termOrder: { type: Number, default: 0 },
    dueDate: { type: Date, default: null },
    items: { type: [feeGroupItemSchema], default: [] },
    totalAmount: { type: Number, required: true, default: 0, min: 0 },
    status: { type: String, enum: ["Active", "Inactive"], default: "Active" },
    assignedStudentIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "StudentAdmission" }],
    assignedCount: { type: Number, default: 0 },
    lastAssignedAt: { type: Date, default: null },
    lateFee: {
      enabled: { type: Boolean, default: false },
      type: { type: String, enum: ["Fixed", "PerDay", "Percentage"], default: "Fixed" },
      amount: { type: Number, default: 0, min: 0 },
      graceDays: { type: Number, default: 0, min: 0 },
      maxCap: { type: Number, default: 0, min: 0 },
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

studentFeeGroupSchema.index({ school: 1, session: 1, classId: 1, feeTerm: 1 });
studentFeeGroupSchema.index({ school: 1, session: 1, status: 1 });

module.exports = mongoose.model("StudentFeeGroup", studentFeeGroupSchema);
