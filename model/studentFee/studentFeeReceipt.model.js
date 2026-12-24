const mongoose = require("mongoose");

const receiptAllocationSchema = new mongoose.Schema(
  {
    feeCollectionId: { type: mongoose.Schema.Types.ObjectId, ref: "FeeCollection", required: true },
    groupName: { type: String, default: "", trim: true },
    term: { type: String, default: "", trim: true },
    paidAmount: { type: Number, default: 0, min: 0 },
    discountAmount: { type: Number, default: 0, min: 0 },
    fineAmount: { type: Number, default: 0, min: 0 },
  },
  { _id: false }
);

const studentFeeReceiptSchema = new mongoose.Schema(
  {
    school: { type: mongoose.Schema.Types.ObjectId, ref: "School", required: true, index: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    studentName: { type: String, default: "", trim: true },
    username: { type: String, default: "", trim: true },
    admissionNo: { type: String, default: "", trim: true },
    className: { type: String, default: "", trim: true },
    section: { type: String, default: "", trim: true },
    session: { type: String, required: true, trim: true },
    receiptNo: { type: String, required: true, trim: true },
    collectedBy: { type: mongoose.Schema.Types.ObjectId, default: null },
    collectedByUser: { type: String, default: "ADMIN", trim: true },
    amountPaid: { type: Number, required: true, default: 0, min: 0 },
    feeDiscount: { type: Number, default: 0, min: 0 },
    fineAmount: { type: Number, default: 0, min: 0 },
    paymentMode: {
      type: String,
      enum: ["Cash", "UPI", "Bank Transfer", "Cheque", "Card", "DD"],
      default: "Cash",
    },
    transactionId: { type: String, default: "", trim: true },
    datePaid: { type: Date, required: true, default: Date.now },
    remarks: { type: String, default: "", trim: true },
    allocations: { type: [receiptAllocationSchema], default: [] },
    status: { type: String, enum: ["Active", "Cancelled"], default: "Active" },
  },
  { timestamps: true }
);

studentFeeReceiptSchema.index({ school: 1, studentId: 1, session: 1, datePaid: -1 });
studentFeeReceiptSchema.index({ school: 1, receiptNo: 1 }, { unique: true });

module.exports = mongoose.model("StudentFeeReceipt", studentFeeReceiptSchema);
