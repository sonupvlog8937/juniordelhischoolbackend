const mongoose = require("mongoose");

const baseStudentFeeFields = {
  school: { type: mongoose.Schema.Types.ObjectId, ref: "School", required: true, index: true },
  studentId: { type: mongoose.Schema.Types.ObjectId, ref: "StudentAdmission", default: null },
  studentName: { type: String, required: true, trim: true },
  admissionNo: { type: String, default: "", trim: true },
  className: { type: String, default: "", trim: true },
  session: { type: String, default: "", trim: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, default: null },
};

// Student Back Dues - outstanding fee balances carried per student/session
const feeBackDueSchema = new mongoose.Schema(
  {
    ...baseStudentFeeFields,
    amount: { type: Number, required: true, default: 0, min: 0 },
    paidAmount: { type: Number, default: 0, min: 0 },
    balance: { type: Number, default: 0 },
    dueDate: { type: Date },
    reason: { type: String, default: "", trim: true },
    status: {
      type: String,
      enum: ["Pending", "Partial", "Recovered", "Cancelled"],
      default: "Pending",
    },
  },
  { timestamps: true }
);

feeBackDueSchema.index({ school: 1, session: 1, status: 1 });
feeBackDueSchema.index({ school: 1, studentId: 1 });

// Promote Back Due - back dues promoted from a previous session to the next
const feePromoteBackDueSchema = new mongoose.Schema(
  {
    ...baseStudentFeeFields,
    fromSession: { type: String, required: true, trim: true },
    toSession: { type: String, required: true, trim: true },
    amount: { type: Number, required: true, default: 0, min: 0 },
    status: {
      type: String,
      enum: ["Pending", "Promoted", "Cancelled"],
      default: "Pending",
    },
  },
  { timestamps: true }
);

feePromoteBackDueSchema.index({ school: 1, fromSession: 1, toSession: 1 });

module.exports = {
  FeeBackDue: mongoose.model("FeeBackDue", feeBackDueSchema),
  FeePromoteBackDue: mongoose.model("FeePromoteBackDue", feePromoteBackDueSchema),
};
